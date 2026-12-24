import http from 'http';
import { WebSocketServer } from 'ws';
import { TikTokLiveConnection } from 'tiktok-live-connector';

const PORT = process.env.PORT || 8080;
const SIGN_API_KEY = (process.env.SIGN_API_KEY || '').trim();

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      status: 'ok',
      service: 'tiktok-ws-bridge',
      signApiKeyLoaded: SIGN_API_KEY.length > 0
    })
  );
});

const wss = new WebSocketServer({ server });

function sendJson(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

wss.on('connection', (ws) => {
  console.log('Klien terhubung ke WebSocket Bridge');
  let tiktokConnection = null;

  const cleanupTikTok = () => {
    if (tiktokConnection) {
      try {
        tiktokConnection.disconnect();
      } catch (err) {
        // abaikan error saat disconnect
      }
      tiktokConnection = null;
    }
  };

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (e) {
      sendJson(ws, { type: 'error', message: 'Format JSON tidak valid' });
      return;
    }

    // Menangani perintah disconnect
    if (msg.type === 'disconnect' || msg.action === 'disconnect') {
      cleanupTikTok();
      sendJson(ws, { type: 'status', status: 'disconnected', message: 'Koneksi TikTok diputus' });
      return;
    }

    // Menangani perintah connect
    const rawUsername = msg.username || msg.uniqueId || '';
    const username = rawUsername.replace(/^@/, '').trim();

    if (!username) {
      sendJson(ws, { type: 'error', message: 'Username TikTok kosong' });
      return;
    }

    cleanupTikTok();
    console.log(`Mencoba terhubung ke live @${username} | SIGN_API_KEY: ${SIGN_API_KEY ? 'TERPASANG' : 'KOSONG'}`);
    sendJson(ws, { type: 'status', status: 'connecting', message: `Menghubungkan ke @${username}...` });

    const options = {
      processInitialData: false,
      enableExtendedGiftInfo: true
    };

    if (SIGN_API_KEY) {
      options.signApiKey = SIGN_API_KEY;
    }

    tiktokConnection = new TikTokLiveConnection(username, options);

    tiktokConnection.on('chat', (data) => {
      sendJson(ws, {
        type: 'chat',
        username: data.uniqueId,
        nickname: data.nickname,
        comment: data.comment,
        profilePictureUrl: data.profilePictureUrl
      });
    });

    tiktokConnection.on('gift', (data) => {
      sendJson(ws, {
        type: 'gift',
        username: data.uniqueId,
        nickname: data.nickname,
        giftId: data.giftId,
        giftName: data.giftName,
        diamondCount: data.diamondCount,
        repeatCount: data.repeatCount,
        repeatEnd: data.repeatEnd
      });
    });

    tiktokConnection.on('like', (data) => {
      sendJson(ws, {
        type: 'like',
        username: data.uniqueId,
        nickname: data.nickname,
        likeCount: data.likeCount,
        totalLikeCount: data.totalLikeCount
      });
    });

    tiktokConnection.on('member', (data) => {
      sendJson(ws, {
        type: 'member',
        username: data.uniqueId,
        nickname: data.nickname
      });
    });

    tiktokConnection.on('disconnected', () => {
      sendJson(ws, { type: 'status', status: 'disconnected', message: `Terputus dari live @${username}` });
    });

    tiktokConnection.on('error', (err) => {
      console.error('TikTok error:', err?.message || err);
      sendJson(ws, { type: 'error', message: err?.message || String(err) });
    });

    try {
      const state = await tiktokConnection.connect();
      console.log(`Terhubung ke live @${username} (roomId: ${state.roomId})`);
      sendJson(ws, {
        type: 'connected',
        status: 'connected',
        username,
        roomId: state.roomId,
        message: `Terhubung ke live @${username} (roomId: ${state.roomId})`
      });
    } catch (err) {
      const errMsg = err?.message || String(err);
      console.error(`Gagal terhubung ke TikTok (@${username}):`, errMsg);
      sendJson(ws, {
        type: 'error',
        status: 'error',
        message: errMsg
      });
    }
  });

  ws.on('close', () => {
    console.log('Klien terputus dari WebSocket Bridge');
    cleanupTikTok();
  });
});

server.listen(PORT, () => {
  console.log(`Server berjalan di port ${PORT}`);
  console.log(`Status SIGN_API_KEY: ${SIGN_API_KEY ? 'TERPASANG (' + SIGN_API_KEY.slice(0, 10) + '...)' : 'TIDAK ADA'}`);
});
