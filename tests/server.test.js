#!/usr/bin/env node
/*
 * 오목당 v2 — 실제 서버 + WebSocket 통합 테스트
 *   /workspace/tools/node-v22.14.0-linux-x64/bin/node tests/server.test.js
 *
 * 로컬 서버를 랜덤 포트로 띄우고 A(흑) · B(백) · C(관전자) 세 소켓으로
 * 방 이름 / 관전 / 무르기 / 채팅 / 기권 / 9초 시계 / 재접속 유예 / health 를 확인한다.
 */
'use strict';

const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const WebSocket = require(path.join(__dirname, '..', 'server', 'node_modules', 'ws'));

const ROOT = path.join(__dirname, '..');
const NODE = process.execPath;
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✔ ' + name); }
  else { fail += 1; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✘ ' + name + (detail ? ' → ' + detail : '')); }
}
function eq(name, actual, expected) {
  ok(name, actual === expected, `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getHealth() {
  return new Promise((resolve, reject) => {
    http.get(BASE + '/health', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(body) }); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

class Client {
  constructor(label) {
    this.label = label;
    this.messages = [];
    this.waiters = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      this.messages.push(msg);
      this.waiters = this.waiters.filter((w) => {
        if (w.match(msg)) { w.resolve(msg); return false; }
        return true;
      });
    });
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  wait(match, timeout = 2500, label = '') {
    const fn = typeof match === 'string' ? (m) => m.t === match : match;
    const found = this.messages.find(fn);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.label}: wait timeout ${label || match}`)), timeout);
      this.waiters.push({ match: fn, resolve: (m) => { clearTimeout(timer); resolve(m); } });
    });
  }
  clear() { this.messages = []; }
  lastState(room) {
    const list = this.messages.filter((m) => m.t === 'state' && (room === undefined || m.room === room));
    return list[list.length - 1];
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

async function waitServer() {
  for (let i = 0; i < 100; i++) {
    try {
      const h = await getHealth();
      if (h.status === 200) return h;
    } catch (e) { /* not up yet */ }
    await sleep(100);
  }
  throw new Error('서버가 뜨지 않았습니다');
}

async function main() {
  const server = spawn(NODE, [path.join(ROOT, 'server', 'src', 'index.js')], {
    cwd: path.join(ROOT, 'server'),
    env: Object.assign({}, process.env, {
      PORT: String(PORT),
      GRACE_MS: '400',
      TURN_TIMEOUT_MS: '700' // 통합 테스트에서는 9초 대신 0.7초로 빠르게 확인(기본값은 단위 테스트에서 9000 확인)
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += String(d); });
  server.stderr.on('data', (d) => { serverLog += String(d); });

  const clients = [];
  try {
    console.log('[health]');
    const h = await waitServer();
    eq('health 200', h.json.ok, true);
    eq('service', h.json.service, 'omok-online');
    eq('version 2', h.json.version, 2);
    eq('방 3개', h.json.rooms.length, 3);
    eq('방 이름 1', h.json.rooms[0].name, '노을');
    eq('방 이름 2', h.json.rooms[1].name, '달빛');
    eq('방 이름 3', h.json.rooms[2].name, '새벽');

    /* ── 입장 ───────────────────────────────────────────── */
    console.log('\n[입장 · 관전]');
    const A = new Client('A'); clients.push(A);
    const B = new Client('B'); clients.push(B);
    const C = new Client('C'); clients.push(C);
    await Promise.all([A.open(), B.open(), C.open()]);
    A.send({ t: 'join', room: 1, token: 'tok-A' });
    const ja = await A.wait('joined');
    eq('A 는 흑', ja.you, 'black');
    eq('joined 에 방 이름', ja.name, '노을');
    B.send({ t: 'join', room: 1, token: 'tok-B' });
    const jb = await B.wait('joined');
    eq('B 는 백', jb.you, 'white');
    C.send({ t: 'join', room: 1, token: 'tok-C' });
    const jc = await C.wait('joined');
    eq('C 는 관전자', jc.you, 'spectator');
    eq('C spectator 플래그', jc.spectator, true);

    let h2 = (await getHealth()).json;
    eq('health: 방1 2명', h2.rooms[0].count, 2);
    eq('health: 방1 관전자 1', h2.rooms[0].spectators, 1);
    eq('health: 방1 대국 중', h2.rooms[0].status, 'playing');

    /* ── 착수 · 관전 중계 ──────────────────────────────── */
    console.log('\n[착수 · 관전 중계]');
    await sleep(80);
    C.clear();
    A.send({ t: 'move', x: 7, y: 7 });
    await sleep(120);
    let cs = C.lastState(1);
    ok('관전자 C 가 state 수신', !!cs, 'state 없음');
    eq('관전자에게 돌 1개', cs.stones.length, 1);
    eq('관전자 you = spectator', cs.you, 'spectator');
    eq('관전자에게 차례 white', cs.turn, 'white');
    ok('관전자에게 시계', typeof cs.turnDeadline === 'number');
    eq('관전자에게 방 이름', cs.name, '노을');
    eq('관전자에게 선수 이름', cs.names.white, '달빛');

    C.clear();
    C.send({ t: 'move', x: 8, y: 8 });
    const rej = await C.wait('move_rejected');
    eq('관전자 착수 거절', rej.code, 'not_in_room');
    // 관전자 돌을 둔 뒤에도 판은 그대로 (다음 상태 브로드캐스트에서 확인)
    await sleep(60);

    B.send({ t: 'move', x: 7, y: 8 });
    await sleep(120);
    cs = C.lastState(1);
    eq('관전자에게 돌 2개', cs.stones.length, 2);
    eq('관전자에게 차례 black', cs.turn, 'black');

    /* ── 무르기 ─────────────────────────────────────────── */
    console.log('\n[무르기]');
    A.clear(); B.clear(); C.clear();
    A.send({ t: 'undo_request' });
    const stUndo = await A.wait((m) => m.t === 'state' && m.undoRequest && m.undoRequest.by === 'black');
    ok('A 에게 무르기 요청 상태', true);
    eq('요청 중 시계 멈춤', stUndo.turnDeadline, null);
    await B.wait((m) => m.t === 'notice' && m.kind === 'undo_request');
    ok('B 에게 undo_request 알림', true);
    await C.wait((m) => m.t === 'state' && m.undoRequest && m.undoRequest.by === 'black');
    ok('관전자 C 에게도 요청 상태', true);

    A.clear(); B.clear(); C.clear();
    B.send({ t: 'undo_response', accept: true });
    const stAfterUndo = await A.wait((m) => m.t === 'state' && !m.undoRequest && m.stones.length === 0);
    eq('무르기 수락 후 돌 0개', stAfterUndo.stones.length, 0);
    eq('무르기 수락 후 흑 차례', stAfterUndo.turn, 'black');
    ok('무르기 수락 후 9초 시계 재설정', typeof stAfterUndo.turnDeadline === 'number');
    const csUndo = await C.wait((m) => m.t === 'state' && m.stones.length === 0);
    eq('관전자에게도 되돌림 반영', csUndo.stones.length, 0);
    await A.wait((m) => m.t === 'notice' && m.kind === 'undo_response');

    // 거절 흐름
    A.clear(); B.clear();
    A.send({ t: 'move', x: 3, y: 3 });
    await sleep(80);
    B.send({ t: 'move', x: 3, y: 4 });
    await sleep(80);
    A.clear(); B.clear();
    A.send({ t: 'undo_request' });
    await B.wait((m) => m.t === 'notice' && m.kind === 'undo_request');
    B.send({ t: 'undo_response', accept: false });
    const stDeclined = await A.wait((m) => m.t === 'state' && !m.undoRequest && m.stones.length === 2);
    eq('거절 시 돌 유지', stDeclined.stones.length, 2);
    const declinedNotice = await A.wait((m) => m.t === 'notice' && m.kind === 'undo_response');
    eq('거절 알림 accept=false', declinedNotice.payload.accept, false);

    /* ── 채팅 ───────────────────────────────────────────── */
    console.log('\n[채팅]');
    A.clear(); B.clear(); C.clear();
    B.send({ t: 'chat', text: '  좋은 수네요!  ' });
    const ca = await A.wait('chat');
    eq('A 가 B 채팅 수신', ca.message.text, '좋은 수네요!');
    eq('채팅 이름 달빛', ca.message.name, '달빛');
    eq('채팅 from white', ca.message.from, 'white');
    const cc = await C.wait('chat');
    eq('관전자 C 도 채팅 수신', cc.message.text, '좋은 수네요!');

    C.clear(); A.clear();
    C.send({ t: 'chat', text: '<script>alert(1)</script>' });
    const csChat = await A.wait('chat');
    eq('관전자 채팅 이름', csChat.message.name, '관전자');
    eq('HTML 문자열 그대로', csChat.message.text, '<script>alert(1)</script>');
    eq('관전자 본인에게도 수신', (await C.wait('chat')).message.from, 'spectator');

    A.clear();
    const longText = '나'.repeat(150);
    B.send({ t: 'chat', text: longText });
    const clong = await A.wait('chat');
    eq('120자 상한', clong.message.text.length, 120);
    // 상태 브로드캐스트에 최근 채팅이 함께 실린다
    A.clear();
    A.send({ t: 'move', x: 5, y: 5 });
    const stChat = await A.wait((m) => m.t === 'state' && m.stones.length === 3);
    ok('state.chat 에 최근 메시지', Array.isArray(stChat.chat) && stChat.chat.length >= 3);
    eq('state.chat 최근 메시지가 120자로 잘림', stChat.chat[stChat.chat.length - 1].text.length, 120);

    /* ── 9초 시계(테스트에선 0.7초) ─────────────────────── */
    console.log('\n[차례 시계]');
    eq('상태의 turnTimeoutMs', stChat.turnTimeoutMs, 700);
    eq('A 착수 후 차례 white', stChat.turn, 'white');
    A.clear();
    await sleep(800);
    const stTimeout = A.lastState(1);
    ok('시간 초과 알림 수신', A.messages.some((m) => m.t === 'notice' && m.kind === 'turn_timeout'));
    eq('시간 초과로 차례 넘어감(백→흑)', stTimeout.turn, 'black');

    /* ── 기권 ───────────────────────────────────────────── */
    console.log('\n[기권]');
    A.clear(); B.clear(); C.clear();
    const turnNow = stTimeout.turn;
    const resigner = turnNow === 'black' ? B : A; // 차례인 사람이 기권
    ok('기권 전 대국 중', stTimeout.status === 'playing');
    resigner.send({ t: 'resign' });
    const stResign = await A.wait((m) => m.t === 'state' && m.status === 'finished');
    eq('기권 승자는 맞은편', stResign.winner, resigner === A ? 'white' : 'black');
    eq('finishReason resign', stResign.finishReason, 'resign');
    const csResign = await C.wait((m) => m.t === 'state' && m.status === 'finished');
    eq('관전자에게도 결과', csResign.winner, stResign.winner);
    const noticeResign = await A.wait((m) => m.t === 'notice' && m.kind === 'resigned');
    ok('resigned 알림', !!noticeResign);

    /* ── 끝난 판 관전 & 나가기 ──────────────────────────── */
    console.log('\n[끝난 판 · 관전자 퇴장]');
    const D = new Client('D'); clients.push(D);
    await D.open();
    D.send({ t: 'join', room: 1, token: 'tok-D' });
    const jd = await D.wait('joined');
    eq('끝난 판에 관전 입장', jd.you, 'spectator');
    const dState = await D.wait('state');
    ok('관전자에게 결과 상태', dState.status === 'finished' || dState.status === 'playing');

    // 남은 관전자(C, D)에게 room_closed 가 가도록 선수 둘 다 나간다
    C.clear(); D.clear();
    A.send({ t: 'leave' });
    B.send({ t: 'leave' });
    await C.wait((m) => m.t === 'notice' && m.kind === 'room_closed');
    ok('C: 방이 닫히면 room_closed', true);
    await D.wait((m) => m.t === 'notice' && m.kind === 'room_closed');
    ok('D: 방이 닫히면 room_closed', true);
    await sleep(80);
    const h3 = (await getHealth()).json;
    eq('방1 비었음', h3.rooms[0].count, 0);
    eq('방1 관전자 0', h3.rooms[0].spectators, 0);

    /* ── 연결 끊김 20초 유예(테스트 0.4초) ─────────────── */
    console.log('\n[연결 끊김 유예]');
    A.clear(); B.clear();
    A.send({ t: 'join', room: 2, token: 'tok-A' });
    await A.wait('joined');
    B.send({ t: 'join', room: 2, token: 'tok-B' });
    await B.wait('joined');
    await A.wait((m) => m.t === 'state' && m.status === 'playing');
    A.clear();
    B.close();
    const disc = await A.wait((m) => m.t === 'notice' && m.kind === 'disconnected');
    eq('연결 끊김 알림', disc.payload.color, 'white');
    ok('끊긴 상대 표시', A.lastState(2).seats.white.connected === false);
    await sleep(650);
    const afterGrace = A.lastState(2);
    eq('유예 지나면 자리 해제', afterGrace.count, 1);
    eq('남은 사람은 대기 상태', afterGrace.status, 'waiting');

    /* ── 알 수 없는 메시지 · 없는 방 ───────────────────── */
    console.log('\n[오류 처리]');
    C.clear();
    C.send({ t: 'nope' });
    const err = await C.wait('error');
    eq('unknown_type', err.code, 'unknown_type');
    const F = new Client('F'); clients.push(F);
    await F.open();
    F.send({ t: 'join', room: 99, token: 'tok-F' });
    const jf = await F.wait('join_failed');
    eq('없는 방', jf.code, 'bad_room');

  } catch (err) {
    fail += 1;
    failures.push(String(err && err.stack || err));
    console.error(err);
  } finally {
    clients.forEach((c) => c.close());
    await sleep(60);
    server.kill();
    await sleep(120);
  }

  console.log(`\n=== 통합 테스트: ${pass} 통과 · ${fail} 실패 ===`);
  if (fail) {
    console.log('실패: ' + failures.join(' / '));
    if (serverLog) console.log('--- server log ---\n' + serverLog.slice(-1200));
    process.exit(1);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
