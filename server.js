const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { TikTokLiveConnection } = require('tiktok-live-connector');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 8080;

app.get('/', (req, res) => {
  res.send('TikTok WebSocket Bridge aktif!');
});

wss.on('connection', (ws) => {
  console.log('Klien terhubung ke WebSocket Bridge');
  let tiktokConnection = null;

  const sendToClient = (payload) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const connectToTikTok = async (rawUsername) => {
    const username = String(rawUsername || '').replace(/^@/, '').trim();
    if (!username) {
      sendToClient({ type: 'error', message: 'Username TikTok kosong' });
      return;
    }

    if (tiktokConnection) {
      try {
        tiktokConnection.disconnect();
      } catch (e) {}
      tiktokConnection = null;
    }

    try {
      tiktokConnection = new TikTokLiveConnection(username, {
        processInitialData: false,
        enableExtendedGiftInfo: true,
        enableWebsocketUpgrade: true,
        requestPollingIntervalMs: 2000,
        signApiKey: process.env.SIGN_API_KEY || undefined
      });

      const state = await tiktokConnection.connect();
      console.log(`Terhubung ke live @${username} (roomId: ${state.roomId})`);
      sendToClient({
        type: 'status',
        connected: true,
        username,
        roomId: state.roomId
      });

      tiktokConnection.on('chat', (data) => {
        sendToClient({
          type: 'chat',
          uniqueId: data.uniqueId,
          nickname: data.nickname,
          comment: data.comment,
          profilePictureUrl: data.profilePictureUrl
        });
      });

      tiktokConnection.on('member', (data) => {
        sendToClient({
          type: 'member',
          uniqueId: data.uniqueId,
          nickname: data.nickname,
          profilePictureUrl: data.profilePictureUrl
        });
      });

      tiktokConnection.on('gift', (data) => {
        if (data.giftType === 1 && !data.repeatEnd) return;
        sendToClient({
          type: 'gift',
          uniqueId: data.uniqueId,
          nickname: data.nickname,
          giftId: data.giftId,
          giftName: data.giftName,
          diamondCount: data.diamondCount,
          repeatCount: data.repeatCount,
          profilePictureUrl: data.profilePictureUrl
        });
      });

      tiktokConnection.on('like', (data) => {
        sendToClient({
          type: 'like',
          uniqueId: data.uniqueId,
          nickname: data.nickname,
          likeCount: data.likeCount,
          totalLikeCount: data.totalLikeCount
        });
      });

      tiktokConnection.on('streamEnd', () => {
        console.log(`Live @${username} berakhir`);
        sendToClient({ type: 'streamEnd', username });
      });

      tiktokConnection.on('disconnected', () => {
        console.log(`Terputus dari live @${username}`);
        sendToClient({ type: 'status', connected: false, username });
      });

      tiktokConnection.on('error', (err) => {
        console.error('Error TikTok:', err?.message || err);
      });
    } catch (err) {
      console.error('Gagal terhubung ke TikTok:', err);
      sendToClient({
        type: 'error',
        message: err?.message || String(err)
      });
    }
  };

  ws.on('message', (message) => {
    try {
      const msg = JSON.parse(message.toString());
      if (msg.type === 'connect' || msg.action === 'connect' || msg.username) {
        connectToTikTok(msg.username || msg.uniqueId);
      } else if (msg.type === 'disconnect' || msg.action === 'disconnect') {
        if (tiktokConnection) {
          tiktokConnection.disconnect();
          tiktokConnection = null;
        }
        sendToClient({ type:        sendToClient({ type: 'status', connected: false });
      }
    } catch (err) {
      console.error('Pesan tidak valid:', err);
    }
  });

  ws.on('close', () => {
    console.log('Klien terputus dari WebSocket Bridge');
    if (tiktokConnection) {
      try {
        tiktokConnection.disconnect();
      } catch (e) {}
      tiktokConnection = null;
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server berjalan di port ${PORT}`);
});
