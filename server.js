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
      uniqueId: data.uniqueId,
      avatar: data.profilePictureUrl,
      comment: data.comment
    });
  });

  tiktokConnection.on('gift', (data) => {
    if (data.giftType === 1 && !data.repeatEnd) return;
    broadcast({
      event: 'gift',
      user: data.nickname,
      uniqueId: data.uniqueId,
      avatar: data.profilePictureUrl,
      name: data.giftName,
      giftName: data.giftName
    });
  });

  tiktokConnection.on('member', (data) => {
    broadcast({
      event: 'join',
      user: data.nickname,
      uniqueId: data.uniqueId,
      avatar: data.profilePictureUrl
    });
  });

  tiktokConnection.on('follow', (data) => {
    broadcast({
      event: 'follow',
      user: data.nickname,
      uniqueId: data.uniqueId,
      avatar: data.profilePictureUrl
    });
  });

  tiktokConnection.on('like', (data) => {
    broadcast({
      event: 'like',
      user: data.nickname,
      uniqueId: data.uniqueId,
      avatar: data.profilePictureUrl,
      likeCount: data.likeCount
    });
  });
}

wss.on('connection', (ws) => {
  console.log('Klien terhubung ke WebSocket Bridge');
  ws.on('message', (message) => {
    try {
      const msg = JSON.parse(message);
      if (msg.action === 'connect' && msg.username) {
        connectToTikTok(msg.username);
      }
    } catch (e) {
      console.error('Pesan tidak valid:', e);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server berjalan di port ${PORT}`);
});
