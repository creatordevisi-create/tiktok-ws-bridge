const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { WebcastPushConnection } = require('tiktok-live-connector');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.get('/', (req, res) => {
  res.send('TikTok WebSocket Bridge Online!');
});

function broadcast(data) {
  const payload = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}

let tiktokConnection = null;

function connectToTikTok(username) {
  if (!username) return;
  const cleanUser = username.replace('@', '').trim();
  if (tiktokConnection) {
    tiktokConnection.disconnect();
  }

  tiktokConnection = new WebcastPushConnection(cleanUser);

  tiktokConnection.connect()
    .then((state) => {
      console.log(`Terhubung ke @${cleanUser} (Room ID: ${state.roomId})`);
      broadcast({ event: 'status', connected: true, user: cleanUser });
    })
    .catch((err) => {
      console.error('Gagal terhubung ke TikTok:', err);
      broadcast({ event: 'status', connected: false, error: err.message });
    });

  tiktokConnection.on('chat', (data) => {
    broadcast({
      event: 'chat',
      user: data.nickname,
      avatar: data.profilePictureUrl,
      comment: data.comment
    });
  });

  tiktokConnection.on('gift', (data) => {
    if (data.giftType === 1 && !data.repeatEnd) return;
    broadcast({
      event: 'gift',
      user: data.nickname,
      avatar: data.profilePictureUrl,
      name: data.giftName,
      giftName: data.giftName
    });
  });

  tiktokConnection.on('member', (data) => {
    broadcast({
      event: 'join',
      user: data.nickname
    });
  });

  tiktokConnection.on('like', (data) => {
    broadcast({
      event: 'like',
      user: data.nickname,
      likeCount: data.likeCount,
      totalLikeCount: data.totalLikeCount
    });
  });

  tiktokConnection.on('roomUser', (data) => {
    broadcast({
      event: 'roomUser',
      viewerCount: data.viewerCount
    });
  });
}

wss.on('connection', (ws) => {
  console.log('Aplikasi DenzLiveStudio terhubung ke WebSocket.');

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());
      if (data.action === 'connect' && data.username) {
        connectToTikTok(data.username);
      } else if (data.action === 'disconnect' && tiktokConnection) {
        tiktokConnection.disconnect();
        tiktokConnection = null;
      }
    } catch (e) {
      console.error('Format pesan tidak valid:', e);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server berjalan di port ${PORT}`);
});
