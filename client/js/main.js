/* 오목당 v2 — 앱 시작 · 화면 전환 · 서버 메시지 연결 */

import { Net } from './net.js';
import { Lobby } from './lobby.js';
import { GameView } from './gameview.js';
import { toast, ROOM_NAME, COLOR_NAME } from './ui.js';
import * as audio from './audio.js';

const CFG = window.OMOK_CONFIG || {};
const ROOM_COUNT = CFG.ROOM_COUNT || 3;

const net = new Net();
let currentRoom = null;
let myColor = null;     // 'black' | 'white' | 'spectator'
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
  // 다시 연결됐을 때: 방에 들어와 있었다면 그 자리(관전 포함)로 돌아간다.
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
  else if (msg.spectator) toast(`${ROOM_NAME(msg.room)} · 관전으로 들어왔어요`, 2000);
});

net.on('state', (msg) => {
  if (msg.room !== currentRoom) return;
  if (msg.you) myColor = msg.you;
  game.applyState(msg);
});

net.on('chat', (msg) => {
  if (msg.room !== currentRoom) return;
  game.onChat(msg.message);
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
  const seat = (myColor === 'black' || myColor === 'white') ? myColor : null;
  const other = seat === 'black' ? 'white' : seat === 'white' ? 'black' : null;
  const payload = msg.payload || {};
  const fromOther = seat ? payload.color === other : true;

  switch (msg.kind) {
    case 'joined':
      if (fromOther) toast('상대가 들어왔어요 · 대국을 시작합니다', 2200);
      break;
    case 'left':
    case 'expired':
      if (fromOther && seat) toast('상대가 나갔어요 · 새 상대를 기다릴게요', 3200);
      break;
    case 'disconnected':
      if (fromOther && seat) toast('상대 연결이 끊겼어요 · 잠시 기다려 볼게요', 3200);
      break;
    case 'reconnected':
      if (fromOther && seat) toast('상대가 다시 들어왔어요', 2000);
      break;
    case 'rematch_request':
      if (fromOther && seat) toast('상대가 새 대국을 요청했어요', 2600);
      break;
    case 'rematch_declined':
      if (fromOther && seat) toast('상대가 새 대국 요청을 거절했어요', 2400);
      break;
    case 'rematch_started':
      if (seat) {
        toast(`새 대국을 시작해요 · ${COLOR_NAME[payload.color === seat ? other : seat]} 선공`, 2200);
      } else {
        toast('새 대국을 시작해요', 1800);
      }
      break;
    case 'turn_timeout':
      if (!seat) toast('9초가 지나 차례가 넘어갔어요', 1800);
      else toast(payload.nextTurn === seat ? '상대 시간 초과! 내 차례예요' : '9초가 지나 차례가 넘어갔어요', 2200);
      break;
    case 'undo_request':
      if (seat && payload.color !== seat) toast('상대가 무르기를 요청했어요', 1800);
      break;
    case 'undo_response':
      if (seat && payload.color === seat) {
        if (payload.accept) toast('무르기를 수락했어요', 1800);
        else toast('무르기 요청이 거절됐어요', 2000);
      }
      break;
    case 'undo_cancelled':
      if (seat && payload.color !== seat) toast('상대가 무르기 요청을 취소했어요', 1600);
      break;
    case 'resigned':
      if (seat) toast(payload.color === seat ? '기권했어요' : '상대가 기권했어요', 2200);
      else toast('기권으로 대국이 끝났어요', 2000);
      break;
    case 'room_closed':
      if (msg.room === currentRoom) {
        leaveRoom();
        toast('대국방이 닫혔어요', 1800);
      }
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
  else if (msg.code === 'undo_pending') toast('무르기 요청을 처리하는 중이에요', 1800);
});

net.on('undo_rejected', (msg) => {
  if (msg.code === 'nothing_to_undo') toast('아직 무를 수 없어요', 1800);
  else if (msg.code === 'undo_pending') toast('상대의 무르기 요청에 먼저 답해 주세요', 1800);
  else if (msg.code === 'no_request') toast('요청이 이미 정리됐어요', 1800);
  else if (msg.code === 'not_playing') toast('대국 중일 때만 무를 수 있어요', 1800);
});

net.on('resign_failed', (msg) => {
  if (msg.code === 'not_playing') toast('지금은 기권할 수 없어요', 1800);
});

net.on('chat_rejected', (msg) => {
  if (msg.code === 'profanity') toast('욕설·비속어는 보낼 수 없어요', 2200);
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
if (pendingRoom) lobby.setConn('connecting');
net.connect();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !net.isOpen) net.connect();
});

window.addEventListener('online', () => {
  if (!net.isOpen) net.connect();
});

// 디버깅용 (콘솔에서 확인)
window.__omok = { net, lobby, game, get room() { return currentRoom; }, get color() { return myColor; } };
