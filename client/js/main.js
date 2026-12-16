/* 오목당 — 앱 시작 · 화면 전환 · 서버 메시지 연결 */

import { Net } from './net.js';
import { Lobby } from './lobby.js';
import { GameView } from './gameview.js';
import { toast, ROOM_NAME, COLOR_NAME } from './ui.js';
import * as audio from './audio.js';

const CFG = window.OMOK_CONFIG || {};
const ROOM_COUNT = CFG.ROOM_COUNT || 3;

const net = new Net();
let currentRoom = null;
let myColor = null;
let pendingRoom = null;

const lobby = new Lobby({
  roomCount: ROOM_COUNT,
  onJoin: (id) => joinRoom(id),
  onRetry: () => net.reconnectNow()
});

const game = new GameView({
  net,
  onLeave: () => leaveRoom()
});

/* ── 방 번호(?room=1) ─────────────────────────────────────────── */
function roomFromUrl() {
  const raw = new URLSearchParams(window.location.search).get('room');
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= ROOM_COUNT ? value : null;
}

function setUrlRoom(room) {
  try {
    const url = new URL(window.location.href);
    if (room) url.searchParams.set('room', String(room));
    else url.searchParams.delete('room');
    url.hash = '';
    const query = url.searchParams.toString();
    window.history.replaceState(null, '', url.pathname + (query ? '?' + query : ''));
  } catch (err) { /* ignore */ }
}

/* ── 입장 / 퇴장 ──────────────────────────────────────────────── */
function joinRoom(id) {
  audio.primeAudio();
  if (currentRoom === id) return;
  if (!net.isOpen) {
    pendingRoom = id;
    toast('서버에 연결하는 중이에요…', 2200);
    net.connect();
    return;
  }
  net.send({ t: 'join', room: id, token: net.token });
}

function leaveRoom() {
  const wasInRoom = currentRoom;
  currentRoom = null;
  myColor = null;
  pendingRoom = null;
  game.close();
  lobby.show();
  setUrlRoom(null);
  if (wasInRoom) toast('로비로 나왔어요', 1500);
}

/* ── 서버 이벤트 ──────────────────────────────────────────────── */
net.on('status', ({ status }) => {
  lobby.setConn(status);
  game.setConn(status);
});

net.on('hello', (msg) => {
  lobby.update(msg.rooms);
  if (pendingRoom && !currentRoom) {
    const room = pendingRoom;
    pendingRoom = null;
    joinRoom(room);
  }
});

net.on('open', () => {
  // 다시 연결됐을 때: 방에 들어와 있었다면 그 자리로 돌아간다.
  if (currentRoom) {
    net.send({ t: 'join', room: currentRoom, token: net.token });
  } else if (pendingRoom) {
    const room = pendingRoom;
    pendingRoom = null;
    joinRoom(room);
  }
});

net.on('lobby', (msg) => {
  lobby.update(msg.rooms);
});

net.on('joined', (msg) => {
  currentRoom = msg.room;
  myColor = msg.you;
  pendingRoom = null;
  lobby.hide();
  setUrlRoom(msg.room);
  game.open(msg.room, msg.you);
  if (msg.resumed) toast(`${ROOM_NAME(msg.room)}로 돌아왔어요`, 1800);
});

net.on('state', (msg) => {
  if (msg.room !== currentRoom) return;
  if (msg.you) myColor = msg.you;
  game.applyState(msg);
});

net.on('join_failed', (msg) => {
  pendingRoom = null;
  setUrlRoom(null);
  if (lobby.last && msg.rooms) lobby.update(msg.rooms);
  if (msg.code === 'full') {
    toast(`${ROOM_NAME(msg.room)}은 이미 대국 중이에요 · 다른 방을 골라 주세요`, 3200);
  } else if (msg.code === 'bad_room') {
    toast('없는 대국방이에요', 2200);
  } else {
    toast('입장하지 못했어요 · 잠시 뒤 다시 시도해 주세요', 2600);
  }
  lobby.show();
});

net.on('notice', (msg) => {
  if (!myColor || msg.room !== currentRoom) return;
  const other = myColor === 'black' ? 'white' : 'black';
  const payload = msg.payload || {};
  const fromOther = payload.color === other;

  switch (msg.kind) {
    case 'joined':
      if (fromOther) toast('상대가 들어왔어요 · 대국을 시작합니다', 2200);
      break;
    case 'left':
    case 'expired':
      if (fromOther) toast('상대가 나갔어요 · 새 상대를 기다릴게요', 3200);
      break;
    case 'disconnected':
      if (fromOther) toast('상대 연결이 끊겼어요 · 잠시 기다려 볼게요', 3200);
      break;
    case 'reconnected':
      if (fromOther) toast('상대가 다시 들어왔어요', 2000);
      break;
    case 'rematch_request':
      if (fromOther) toast('상대가 새 대국을 요청했어요', 2600);
      break;
    case 'rematch_declined':
      if (fromOther) toast('상대가 새 대국 요청을 거절했어요', 2400);
      break;
    case 'rematch_started':
      toast(`새 대국을 시작해요 · ${COLOR_NAME[msg.payload && msg.payload.color === myColor ? other : myColor]} 선공`, 2200);
      break;
    case 'turn_timeout':
      toast(payload.nextTurn === myColor ? '상대 시간 초과! 내 차례예요' : '9초가 지나 차례가 넘어갔어요', 2400);
      break;
    case 'taken_over':
      toast('다른 탭에서 접속했어요', 3000);
      break;
    default:
      break;
  }
});

net.on('move_rejected', (msg) => {
  if (msg.code === 'not_your_turn') toast('상대 차례예요', 1600);
  else if (msg.code === 'not_playing') toast('아직 대국 중이 아니에요', 1800);
});

net.on('error', (msg) => {
  if (msg.code === 'rate_limit') toast('너무 빠르게 눌렀어요 · 잠깐만요', 2000);
});

net.on('rematch_failed', (msg) => {
  if (msg.code === 'no_request') toast('요청이 이미 정리됐어요', 1800);
});

net.on('close', () => {
  if (currentRoom) toast('연결이 끊겼어요 · 다시 연결하는 중', 2600);
});

/* ── 시작 ─────────────────────────────────────────────────────── */
pendingRoom = roomFromUrl();
if (pendingRoom) {
  // 주소에 방 번호가 있으면 로비는 잠깐만 보이고 곧장 입장한다.
  lobby.setConn('connecting');
}
net.connect();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !net.isOpen) net.connect();
});

window.addEventListener('online', () => {
  if (!net.isOpen) net.connect();
});

// 디버깅용 (콘솔에서 확인)
window.__omok = { net, lobby, game, get room() { return currentRoom; }, get color() { return myColor; } };
