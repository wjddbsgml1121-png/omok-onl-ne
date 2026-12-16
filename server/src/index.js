/*
 * 오목당 (Omok Online) 서버
 *  - Express: /health, 클라이언트 정적 파일 서빙
 *  - ws: 대국방 실시간 프로토콜
 */
'use strict';

const http = require('http');
const path = require('path');
const fs = require('fs');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const { createRoomManager } = require('./rooms.js');

const PORT = Number(process.env.PORT || 8080);
const ROOM_COUNT = Number(process.env.ROOM_COUNT || 3);
const GRACE_MS = Number(process.env.GRACE_MS || 20000);

/* ── 정적 파일 위치 ──────────────────────────────────────────────────
 * 로컬:  work/omok-online/server/src → ../../client
 * 단독 배포(rootDir=server): 저장소 전체가 함께 내려오므로 같은 경로가 유효하다.
 * 필요하면 CLIENT_DIR 환경변수로 덮어쓴다. */
function resolveClientDir() {
  const candidates = [
    process.env.CLIENT_DIR,
    path.join(__dirname, '..', '..', 'client'),
    path.join(process.cwd(), '..', 'client'),
    path.join(process.cwd(), 'client')
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
    } catch (err) { /* ignore */ }
  }
  return null;
}

const clientDir = resolveClientDir();

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-cache');
  next();
});

/* ── 매니저 ──────────────────────────────────────────────────────── */
const sockets = new Map(); // token → ws
const clients = new Map(); // ws → { token, room }

const manager = createRoomManager({
  roomCount: ROOM_COUNT,
  graceMs: GRACE_MS,
  onState(room) { sendRoomState(room); },
  onLobby() { broadcastLobby(); },
  onNotice(room, kind, payload) { sendNotice(room, kind, payload); }
});

app.get('/health', (req, res) => {
  res.status(200).json({
    ok: true,
    status: 'ok',
    service: 'omok-online',
    uptime: Math.round(process.uptime()),
    rooms: manager.summaries(),
    stats: manager.stats()
  });
});

app.get('/api/rooms', (req, res) => {
  res.json({ rooms: manager.summaries(), stats: manager.stats() });
});

if (clientDir) {
  app.use(express.static(clientDir, { extensions: ['html'], index: 'index.html' }));
  app.get('*', (req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path === '/health') return next();
    res.sendFile(path.join(clientDir, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.type('text/plain').send('오목당 서버가 실행 중입니다. (client 폴더를 찾지 못했습니다)\n/health');
  });
}

const server = http.createServer(app);

/* ── WebSocket ───────────────────────────────────────────────────── */
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

function send(ws, message) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try { ws.send(JSON.stringify(message)); } catch (err) { /* ignore */ }
}

function broadcastLobby() {
  const message = { t: 'lobby', rooms: manager.summaries() };
  for (const ws of wss.clients) {
    if (ws.readyState === WebSocket.OPEN) send(ws, message);
  }
}

function sendRoomState(room) {
  for (const color of ['black', 'white']) {
    const seat = room.seats[color];
    if (!seat) continue;
    const ws = sockets.get(seat.token);
    if (!ws) continue;
    send(ws, manager.stateFor(room, seat.token));
  }
}

function sendNotice(room, kind, payload) {
  const message = { t: 'notice', kind, room: room.id, payload };
  for (const color of ['black', 'white']) {
    const seat = room.seats[color];
    if (!seat) continue;
    const ws = sockets.get(seat.token);
    if (!ws) continue;
    send(ws, message);
  }
}

/** 같은 토큰의 이전 연결이 남아 있으면 정리한다(새로고침/중복 탭). */
function claimToken(ws, token) {
  const prev = sockets.get(token);
  if (prev && prev !== ws) {
    const meta = clients.get(prev);
    clients.delete(prev);
    if (prev.readyState === WebSocket.OPEN) {
      send(prev, { t: 'notice', kind: 'taken_over', room: meta ? meta.room : null });
      try { prev.close(4001, 'taken over'); } catch (err) { /* ignore */ }
    }
    sockets.delete(token);
  }
  sockets.set(token, ws);
}

function releaseSocket(ws) {
  const meta = clients.get(ws);
  clients.delete(ws);
  if (!meta) return;
  if (meta.token && sockets.get(meta.token) === ws) sockets.delete(meta.token);
  if (meta.room) {
    manager.disconnect(meta.room, meta.token);
  }
}

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.token = null;
  ws.room = null;
  clients.set(ws, { token: null, room: null });
  ws.on('pong', () => { ws.isAlive = true; });

  send(ws, { t: 'hello', rooms: manager.summaries(), serverTime: Date.now() });

  let bucket = Date.now();
  let count = 0;

  ws.on('message', (raw) => {
    const now = Date.now();
    if (now - bucket > 5000) { bucket = now; count = 0; }
    count += 1;
    if (count > 80) { send(ws, { t: 'error', code: 'rate_limit' }); return; }

    let msg;
    try { msg = JSON.parse(String(raw)); } catch (err) {
      send(ws, { t: 'error', code: 'bad_json' });
      return;
    }
    if (!msg || typeof msg.t !== 'string') {
      send(ws, { t: 'error', code: 'bad_message' });
      return;
    }

    if (msg.t === 'ping') { send(ws, { t: 'pong', serverTime: now }); return; }

    if (msg.t === 'join') {
      const token = typeof msg.token === 'string' ? msg.token.slice(0, 64) : ws.token;
      if (!token) { send(ws, { t: 'error', code: 'bad_token' }); return; }
      // 새 소켓을 먼저 등록해야 join 직후의 state 브로드캐스트를 받을 수 있다.
      claimToken(ws, token);
      ws.token = token;
      const result = manager.join(msg.room, token);
      if (!result.ok) {
        send(ws, { t: 'join_failed', code: result.code, room: Number(msg.room), rooms: manager.summaries() });
        return;
      }
      ws.room = result.room;
      clients.set(ws, { token, room: result.room });
      send(ws, {
        t: 'joined',
        room: result.room,
        you: result.color,
        resumed: !!result.resumed,
        graceMs: GRACE_MS,
        rooms: manager.summaries()
      });
      // 입장 직후 상태를 한 번 더 확실히 보낸다.
      const room = manager.getRoom(result.room);
      if (room) send(ws, manager.stateFor(room, token));
      return;
    }

    if (msg.t === 'leave') {
      if (ws.token) manager.leave(ws.room, ws.token);
      ws.room = null;
      clients.set(ws, { token: ws.token, room: null });
      return;
    }

    if (msg.t === 'move') {
      if (!ws.room) { send(ws, { t: 'error', code: 'not_in_room' }); return; }
      const result = manager.move(ws.room, ws.token, msg.x, msg.y);
      if (!result.ok) send(ws, { t: 'move_rejected', code: result.code, x: msg.x, y: msg.y });
      return;
    }

    if (msg.t === 'rematch') {
      if (!ws.room) { send(ws, { t: 'error', code: 'not_in_room' }); return; }
      const result = manager.rematch(ws.room, ws.token, msg.action);
      if (!result.ok) send(ws, { t: 'rematch_failed', code: result.code });
      return;
    }

    send(ws, { t: 'error', code: 'unknown_type' });
  });

  ws.on('close', () => releaseSocket(ws));
  ws.on('error', () => releaseSocket(ws));
});

/* 죽은 연결 정리 (프록시가 끊긴 소켓을 남길 때) */
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (err) { /* ignore */ }
  }
}, 30000);
heartbeat.unref && heartbeat.unref();

server.listen(PORT, () => {
  console.log(`[omok] listening on :${PORT}  client=${clientDir || '(none)'}`);
});

function shutdown() {
  clearInterval(heartbeat);
  try { wss.close(); } catch (err) { /* ignore */ }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
