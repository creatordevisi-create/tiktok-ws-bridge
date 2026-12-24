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

function extractUser(data = {}) {
  const userObj = data.user || {};
  const uniqueId = data.uniqueId || userObj.uniqueId || data.username || '';
  const nickname = data.nickname || userObj.nickname || uniqueId || 'Penonton';
  const profilePictureUrl =
    data.profilePictureUrl ||
    userObj.profilePictureUrl ||
    data.avatarUrl ||
    (userObj.avatarThumb?.urlList && userObj.avatarThumb.urlList[0]) ||
    '';
  return { uniqueId, nickname, profilePictureUrl };
}

wss.on('connection', (ws) => {
  console.log('Klien terhubung ke WebSocket Bridge');
  let tiktokConnection = null;
  let currentUsername = '';
  let isConnecting = false;

  const cleanupTikTok = () => {
    if (tiktokConnection) {
      try {
        tiktokConnection.disconnect();
      } catch (err) {
        // abaikan error saat disconnect
      }
      tiktokConnection = null;
    }
    currentUsername = '';
    isConnecting = false;
  };

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (e) {
      sendJson(ws, { type: 'error', message: 'Format JSON tidak valid' });
      return;
    }

    if (msg.type === 'disconnect' || msg.action === 'disconnect') {
      cleanupTikTok();
      sendJson(ws, { type: 'status', status: 'disconnected', message: 'Koneksi TikTok diputus' });
      return;
    }

    const rawUsername = msg.username || msg.uniqueId || '';
    const username = rawUsername.replace(/^@/, '').trim();

    if (!username) {
      sendJson(ws, { type: 'error', message: 'Username TikTok kosong' });
      return;
    }

    if (isConnecting && currentUsername === username) {
      console.log(`Sedang menghubungkan ke @${username}, abaikan permintaan ganda.`);
      return;
    }

    cleanupTikTok();
    currentUsername = username;
    isConnecting = true;

    console.log(`Mencoba terhubung ke live @${username} | SIGN_API_KEY: ${SIGN_API_KEY ? 'TERPASANG' : 'KOSONG'}`);
    sendJson(ws, { type: 'status', status: 'connecting', message: `Menghubungkan ke @${username}...` });

    const options = {
      processInitialData: false,
      enableExtendedGiftInfo: true
    };

    if (SIGN_API_KEY) {
      options.signApiKey = SIGN_API_KEY;
    }

    const conn = new TikTokLiveConnection(username, options);
    tiktokConnection = conn;

    conn.on('chat', (data) => {
      const { uniqueId, nickname, profilePictureUrl } = extractUser(data);
      const comment = data.comment || data.text || data.content || '';
      console.log(`CHAT [@${uniqueId} / ${nickname}]: ${comment}`);
      sendJson(ws, {
        type: 'chat',
        uniqueId,
        username: uniqueId,
        nickname,
        comment,
        profilePictureUrl
      });
    });

    conn.on('member', (data) => {
      const { uniqueId, nickname, profilePictureUrl } = extractUser(data);
      console.log(`JOIN [@${uniqueId} / ${nickname}]`);
      sendJson(ws, {
        type: 'member',
        uniqueId,
        username: uniqueId,
        nickname,
        profilePictureUrl
      });
    });

    conn.on('gift', (data) => {
      const { uniqueId, nickname, profilePictureUrl } = extractUser(data);
      sendJson(ws, {
        type: 'gift',
        uniqueId,
        username: uniqueId,
        nickname,
        profilePictureUrl,
        giftId: data.giftId,
        giftName: data.giftName,
        diamondCount: data.diamondCount,
        repeatCount: data.repeatCount,
        repeatEnd: data.repeatEnd
      });
    });

    conn.on('like', (data) => {
      const { uniqueId, nickname, profilePictureUrl } = extractUser(data);
      sendJson(ws, {
        type: 'like',
        uniqueId,
        username: uniqueId,
        nickname,
        profilePictureUrl,
        likeCount: data.likeCount,
        totalLikeCount: data.totalLikeCount
      });
    });

    conn.on('roomUser', (data) => {
      const viewerCount = data.viewerCount ?? data.total ?? 0;
      sendJson(ws, {
        type: 'roomUser',
        viewerCount
      });
    });

    conn.on('disconnected', () => {
      if (tiktokConnection === conn) {
        isConnecting = false;
        sendJson(ws, { type: 'status', status: 'disconnected', message: `Terputus dari live @${username}` });
      }
    });

    conn.on('error', (err) => {
      console.error('TikTok error:', err?.message || err);
      sendJson(ws, { type: 'error', message: err?.message || String(err) });
    });

    try {
      const state = await conn.connect();
      isConnecting = false;
      const hostAvatarUrl =
        state?.roomInfo?.owner?.avatar_thumb?.url_list?.[0] ||
        state?.roomInfo?.owner?.avatar_large?.url_list?.[0] ||
        '';
      console.log(`Terhubung ke live @${username} (roomId: ${state.roomId})`);
      sendJson(ws, {
        type: 'connected',
        status: 'connected',
        username,
        roomId: state.roomId,
        hostAvatarUrl,
        message: `Terhubung ke live @${username} (roomId: ${state.roomId})`
      });
    } catch (err) {
      isConnecting = false;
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
