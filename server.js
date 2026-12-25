import http from 'http';
import { WebSocketServer } from 'ws';
import { TikTokLiveConnection } from 'tiktok-live-connector';

const PORT = process.env.PORT || 8080;
const SIGN_API_KEY = (process.env.SIGN_API_KEY || '').trim();
const MAX_VOICE_USERS = 5;

const VOICE_HTML = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Ruang Suara Penonton - Balap Lari LIVE</title>
<style>
  * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; background: #0b0f19; color: #f8fafc; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 16px; }
  .card { width: 100%; max-width: 420px; background: #131a2a; border: 1px solid #26324d; border-radius: 16px; padding: 24px; box-shadow: 0 20px 50px rgba(0,0,0,0.5); }
  h1 { margin: 0 0 6px; font-size: 20px; display: flex; align-items: center; gap: 8px; }
  .sub { margin: 0 0 20px; font-size: 13px; color: #94a3b8; }
  .badge { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #1e293b; color: #cbd5e1; margin-bottom: 16px; }
  .badge.ok { background: rgba(34,197,94,0.15); color: #4ade80; border: 1px solid rgba(34,197,94,0.4); }
  .badge.err { background: rgba(239,68,68,0.15); color: #f87171; border: 1px solid rgba(239,68,68,0.4); }
  .badge.warn { background: rgba(234,179,8,0.15); color: #facc15; border: 1px solid rgba(234,179,8,0.4); }
  label { display: block; font-size: 13px; color: #cbd5e1; margin-bottom: 6px; font-weight: 500; }
  input { width: 100%; padding: 12px 14px; border-radius: 10px; border: 1px solid #334155; background: #0b0f19; color: #fff; font-size: 15px; outline: none; margin-bottom: 16px; }
  input:focus { border-color: #22c55e; }
  button { width: 100%; padding: 13px; border: none; border-radius: 10px; font-size: 15px; font-weight: 700; cursor: pointer; transition: 0.15s; margin-bottom: 10px; }
  .btn-join { background: #22c55e; color: #052e16; }
  .btn-join:hover { background: #16a34a; }
  .btn-mute { background: #f59e0b; color: #0f172a; }
  .btn-leave { background: #ef4444; color: #fff; }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .hidden { display: none; }
</style>
</head>
<body>
<div class="card">
  <h1>🎙️ Ruang Suara Penonton</h1>
  <p class="sub">Balap Lari LIVE • Maksimal ${MAX_VOICE_USERS} pembicara</p>
  <div id="statusBadge" class="badge">Menunggu koneksi...</div>

  <div id="joinBox">
    <label for="username">Username TikTok Kamu</label>
    <input id="username" type="text" placeholder="contoh: @budi123" autocomplete="off" />
    <button id="joinBtn" class="btn-join">🎙️ Masuk Ngobrol</button>
  </div>

  <div id="activeBox" class="hidden">
    <button id="muteBtn" class="btn-mute">🔇 Mute Mic Saya</button>
    <button id="leaveBtn" class="btn-leave">Keluar</button>
  </div>
</div>

<script>
(() => {
  const statusBadge = document.getElementById('statusBadge');
  const joinBox = document.getElementById('joinBox');
  const activeBox = document.getElementById('activeBox');
  const usernameInput = document.getElementById('username');
  const joinBtn = document.getElementById('joinBtn');
  const muteBtn = document.getElementById('muteBtn');
  const leaveBtn = document.getElementById('leaveBtn');

  let ws = null;
  let pc = null;
  let localStream = null;
  let isMuted = false;
  let hostMuted = false;

  function setStatus(text, type = '') {
    statusBadge.textContent = text;
    statusBadge.className = 'badge ' + type;
  }

  function cleanup() {
    if (pc) { try { pc.close(); } catch {} pc = null; }
    if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
    if (ws) { try { ws.close(); } catch {} ws = null; }
    isMuted = false;
    hostMuted = false;
    joinBox.classList.remove('hidden');
    activeBox.classList.add('hidden');
    joinBtn.disabled = false;
  }

  joinBtn.addEventListener('click', async () => {
    const raw = usernameInput.value.trim().replace(/^@/, '');
    if (!raw) {
      setStatus('Username TikTok wajib diisi', 'warn');
      return;
    }
    joinBtn.disabled = true;
    setStatus('Meminta izin mikrofon...', 'warn');

    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (e) {
      setStatus('Izin mikrofon ditolak browser', 'err');
      joinBtn.disabled = false;
      return;
    }

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(proto + '//' + location.host + '/voice-ws');

    ws.onopen = () => {
      setStatus('Menghubungkan ke Host...', 'warn');
      ws.send(JSON.stringify({ type: 'join', role: 'viewer', username: raw }));
    };

    ws.onmessage = async (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }

      if (msg.type === 'room_full') {
        setStatus('Ruangan Penuh (maks ' + (msg.max || 5) + ' orang)', 'err');
        cleanup();
        return;
      }
      if (msg.type === 'room_closed') {
        setStatus('Ruang suara sedang ditutup Host', 'warn');
        cleanup();
        return;
      }
      if (msg.type === 'joined') {
        setStatus('Terhubung sebagai @' + raw, 'ok');
        joinBox.classList.add('hidden');
        activeBox.classList.remove('hidden');
        await startWebRTC();
      }
      if (msg.type === 'answer' && pc && msg.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: msg.sdp }));
      }
      if (msg.type === 'ice' && pc && msg.candidate) {
        try { await pc.addIceCandidate(msg.candidate); } catch {}
      }
      if (msg.type === 'host_mute') {
        hostMuted = !!msg.muted;
        if (localStream) localStream.getAudioTracks().forEach(t => t.enabled = !isMuted && !hostMuted);
        setStatus(hostMuted ? 'Dibisukan Host' : 'Terhubung sebagai @' + raw, hostMuted ? 'warn' : 'ok');
      }
      if (msg.type === 'kicked') {
        setStatus('Kamu dikeluarkan oleh Host', 'err');
        cleanup();
      }
    };

    ws.onclose = () => {
      if (activeBox.classList.contains('hidden')) return;
      setStatus('Koneksi terputus', 'err');
      cleanup();
    };
  });

  async function startWebRTC() {
    pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    });
    localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
    pc.onicecandidate = (e) => {
      if (e.candidate && ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'ice', candidate: e.candidate }));
      }
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'offer', sdp: offer.sdp }));
    }
  }

  muteBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    if (localStream) localStream.getAudioTracks().forEach(t => t.enabled = !isMuted && !hostMuted);
    muteBtn.textContent = isMuted ? '🔊 Nyalakan Mic Saya' : '🔇 Mute Mic Saya';
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'viewer_mute', muted: isMuted }));
  });

  leaveBtn.addEventListener('click', () => {
    setStatus('Kamu keluar dari ruang suara', '');
    cleanup();
  });
})();
</script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/voice') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(VOICE_HTML);
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      status: 'ok',
      service: 'tiktok-ws-bridge',
      signApiKeyLoaded: SIGN_API_KEY.length > 0,
            voiceRoom: '/voice',
      voiceWs: '/voice-ws'
    })
  );
});

const tiktokWss = new WebSocketServer({ noServer: true });
const voiceWss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const urlPath = (request.url || '/').split('?')[0];
  if (urlPath === '/voice-ws') {
    voiceWss.handleUpgrade(request, socket, head, (ws) => {
      voiceWss.emit('connection', ws, request);
    });
  } else {
    tiktokWss.handleUpgrade(request, socket, head, (ws) => {
      tiktokWss.emit('connection', ws, request);
    });
  }
});

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

let hostWs = null;
let voiceRoomOpen = true;
const viewers = new Map();
let nextViewerId = 1;

function broadcastViewerList() {
  const list = Array.from(viewers.values()).map((v) => ({
    id: v.id,
    username: v.username,
    muted: v.muted
  }));
  sendJson(hostWs, {
    type: 'viewer_list',
    open: voiceRoomOpen,
    count: list.length,
    max: MAX_VOICE_USERS,
    viewers: list
  });
}

voiceWss.on('connection', (ws) => {
  let role = null;
  let viewerId = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.role === 'host' && (msg.type === 'join' || msg.type === 'host_hello')) {
      role = 'host';
      hostWs = ws;
      sendJson(ws, { type: 'host_ready', open: voiceRoomOpen, max: MAX_VOICE_USERS });
      broadcastViewerList();
      return;
    }

    if (role === 'host') {
      if (msg.type === 'set_open') {
        voiceRoomOpen = !!msg.open;
        if (!voiceRoomOpen) {
          for (const v of viewers.values()) {
            sendJson(v.ws, { type: 'room_closed' });
            v.ws.close();
          }
          viewers.clear();
        }
        broadcastViewerList();
      } else if (msg.type === 'mute' && msg.id && viewers.has(msg.id)) {
        const v = viewers.get(msg.id);
        v.muted = !!msg.muted;
        sendJson(v.ws, { type: 'host_mute', muted: v.muted });
        broadcastViewerList();
      } else if (msg.type === 'kick' && msg.id && viewers.has(msg.id)) {
        const v = viewers.get(msg.id);
        sendJson(v.ws, { type: 'kicked' });
        v.ws.close();
        viewers.delete(msg.id);
        broadcastViewerList();
      } else if ((msg.type === 'answer' || msg.type === 'ice') && msg.id && viewers.has(msg.id)) {
        sendJson(viewers.get(msg.id).ws, msg);
      }
      return;
    }

    if (msg.type === 'join' && msg.role === 'viewer') {
      if (!voiceRoomOpen) {
        sendJson(ws, { type: 'room_closed' });
        ws.close();
        return;
      }
      if (viewers.size >= MAX_VOICE_USERS) {
        sendJson(ws, { type: 'room_full', max: MAX_VOICE_USERS });
        ws.close();
        return;
      }
      role = 'viewer';
      viewerId = String(nextViewerId++);
      const username = String(msg.username || 'penonton').replace(/^@/, '').trim().slice(0, 32);
      viewers.set(viewerId, { id: viewerId, username, ws, muted: false });
      sendJson(ws, { type: 'joined', id: viewerId, username });
      sendJson(hostWs, { type: 'viewer_joined', id: viewerId, username });
      broadcastViewerList();
      return;
    }

    if (role === 'viewer' && viewerId && viewers.has(viewerId)) {
      const v = viewers.get(viewerId);
      if (msg.type === 'offer' || msg.type === 'ice') {
        sendJson(hostWs, { ...msg, id: viewerId, username: v.username });
      } else if (msg.type === 'viewer_mute') {
        v.muted = !!msg.muted;
        broadcastViewerList();
      }
    }
  });

  ws.on('close', () => {
    if (role === 'host' && hostWs === ws) {
      hostWs = null;
    } else if (role === 'viewer' && viewerId && viewers.has(viewerId)) {
      viewers.delete(viewerId);
      sendJson(hostWs, { type: 'viewer_left', id: viewerId });
      broadcastViewerList();
    }
  });
});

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

tiktokWss.on('connection', (ws) => {
  console.log('Klien terhubung ke WebSocket Bridge');
  let tiktokConnection = null;
  let currentUsername = '';
  let isConnecting = false;

  const cleanupTikTok = () => {
    if (tiktokConnection) {
      try { tiktokConnection.disconnect(); } catch (err) {}
      tiktokConnection = null;
    }
    currentUsername = '';
    isConnecting = false;
  };

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (e) {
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

    if (isConnecting && currentUsername === username) return;

    cleanupTikTok();
    currentUsername = username;
    isConnecting = true;

    sendJson(ws, { type: 'status', status: 'connecting', message: `Menghubungkan ke @${username}...` });

    const options = { processInitialData: false, enableExtendedGiftInfo: true };
    if (SIGN_API_KEY) options.signApiKey = SIGN_API_KEY;

    const conn = new TikTokLiveConnection(username, options);
    tiktokConnection = conn;

    conn.on('chat', (data) => {
      const { uniqueId, nickname, profilePictureUrl } = extractUser(data);
      const comment = data.comment || data.text || data.content || '';
      sendJson(ws, { type: 'chat', uniqueId, username: uniqueId, nickname, comment, profilePictureUrl });
    });

    conn.on('member', (data) => {
      const { uniqueId, nickname, profilePictureUrl } = extractUser(data);
      sendJson(ws, { type: 'member', uniqueId, username: uniqueId, nickname, profilePictureUrl });
    });

    conn.on('gift', (data) => {
      const { uniqueId, nickname, profilePictureUrl } = extractUser(data);
      sendJson(ws, {
        type: 'gift', uniqueId, username: uniqueId, nickname, profilePictureUrl,
        giftId: data.giftId, giftName: data.giftName, diamondCount: data.diamondCount,
        repeatCount: data.repeatCount, repeatEnd: data.repeatEnd
      });
    });

    conn.on('like', (data) => {
      const { uniqueId, nickname, profilePictureUrl } = extractUser(data);
      sendJson(ws, {
        type: 'like', uniqueId, username: uniqueId, nickname, profilePictureUrl,
        likeCount: data.likeCount, totalLikeCount: data.totalLikeCount
      });
    });

    conn.on('roomUser', (data) => {
      sendJson(ws, { type: 'roomUser', viewerCount: data.viewerCount ?? data.total ?? 0 });
    });

    conn.on('disconnected', () => {
      if (tiktokConnection === conn) {
        isConnecting = false;
        sendJson(ws, { type: 'status', status: 'disconnected', message: `Terputus dari live @${username}` });
      }
    });

    conn.on('error', (err) => {
      sendJson(ws, { type: 'error', message: err?.message || String(err) });
    });

    try {
      const state = await conn.connect();
      isConnecting = false;
      const hostAvatarUrl =
        state?.roomInfo?.owner?.avatar_thumb?.url_list?.[0] ||
        state?.roomInfo?.owner?.avatar_large?.url_list?.[0] || '';
      sendJson(ws, {
        type: 'connected', status: 'connected', username,
        roomId: state.roomId, hostAvatarUrl,
        message: `Terhubung ke live @${username} (roomId: ${state.roomId})`
      });
    } catch (err) {
      isConnecting = false;
      sendJson(ws, { type: 'error', status: 'error', message: err?.message || String(err) });
    }
  });

  ws.on('close', () => cleanupTikTok());
});

server.listen(PORT, () => {
  console.log(`Server berjalan di port ${PORT}`);
  console.log(`Voice Room Web: /voice | Signaling WS: /voice-ws`);
});
