#!/usr/bin/env node
/*
 * 오목당 v2 — 대국방 로직 단위 테스트 (서버 없이 rooms.js 만으로)
 *   /workspace/tools/node-v22.14.0-linux-x64/bin/node tests/unit.test.js
 */
'use strict';

const path = require('path');
const assert = require('assert');
const rules = require(path.join(__dirname, '..', 'server', 'src', 'omok.js'));
const M = require(path.join(__dirname, '..', 'server', 'src', 'rooms.js'));

let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✔ ' + name); }
  else {
    fail += 1;
    failures.push(name + (detail ? ' → ' + detail : ''));
    console.log('  ✘ ' + name + (detail ? ' → ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  ok(name, actual === expected, `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}
function section(title) { console.log('\n[' + title + ']'); }

/* 결정적 시계 — 타이머 테스트가 느린 기계에서도 흔들리지 않게 */
function makeClock() {
  let now = 1000000;
  let seq = 0;
  const timers = new Map();
  return {
    setTimeout(fn, ms) { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let nextId = null;
        let next = null;
        for (const [id, t] of timers) {
          if (t.at <= target && (!next || t.at < next.at)) { next = t; nextId = id; }
        }
        if (!next) break;
        timers.delete(nextId);
        now = next.at;
        next.fn();
      }
      now = target;
    }
  };
}

function makeManager(opts) {
  const events = [];
  const chats = [];
  const clock = makeClock();
  const manager = M.createRoomManager(Object.assign({
    roomCount: 3,
    graceMs: 40,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    onState: () => events.push('state'),
    onLobby: () => events.push('lobby'),
    onNotice: (room, kind, payload) => events.push('notice:' + kind + (payload && payload.color ? ':' + payload.color : '')),
    onChat: (room, message) => chats.push(message)
  }, opts || {}));
  return { manager, events, chats, clock };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  /* ── 방 이름 ─────────────────────────────────────────────── */
  section('방 이름');
  {
    const { manager } = makeManager();
    const sums = manager.summaries();
    eq('방 3개', sums.length, 3);
    eq('1번 이름 노을', sums[0].name, '노을');
    eq('2번 이름 달빛', sums[1].name, '달빛');
    eq('3번 이름 새벽', sums[2].name, '새벽');
    const st = manager.stateFor(manager.getRoom(1), null);
    eq('state.room', st.room, 1);
    eq('state.name', st.name, '노을');
    eq('state.names.black', st.names.black, '노을');
    eq('state.names.white', st.names.white, '달빛');
    eq('방2 백돌 이름 노을', manager.stateFor(manager.getRoom(2), null).names.white, '노을');
    eq('방3 백돌 이름 상대방', manager.stateFor(manager.getRoom(3), null).names.white, '상대방');
    eq('기본 차례 시계 9초', st.turnTimeoutMs, 9000);
  }

  /* ── 입장 · 관전 ─────────────────────────────────────────── */
  section('입장 · 관전자');
  {
    const { manager, events } = makeManager();
    const a = manager.join(1, 'A');
    eq('첫 입장 흑', a.color, 'black');
    eq('1/2 대기', manager.summary(1).status, 'waiting');
    const b = manager.join(1, 'B');
    eq('두 번째 입장 백', b.color, 'white');
    eq('2/2 대국 중', manager.summary(1).status, 'playing');
    const c = manager.join(1, 'C');
    eq('세 번째 입장은 관전', c.color, 'spectator');
    eq('관전 spectator 플래그', c.spectator, true);
    const stC = manager.stateFor(manager.getRoom(1), 'C');
    eq('관전자 you = spectator', stC.you, 'spectator');
    eq('관전자 수도 상태에', stC.spectators, 1);
    eq('로비 요약에 관전자 수', manager.summary(1).spectators, 1);

    // 관전자는 둘 수 없다
    const mv = manager.move(1, 'C', 7, 7);
    eq('관전자 착수 거절', mv.ok, false);
    eq('관전자 착수 사유', mv.code, 'not_in_room');

    // 실제 경기는 정상 진행
    ok('A 착수 성공', manager.move(1, 'A', 7, 7).ok);
    const stC2 = manager.stateFor(manager.getRoom(1), 'C');
    eq('관전자에게 돌 반영', stC2.stones.length, 1);
    eq('관전자에게 차례 반영', stC2.turn, 'white');
    ok('관전자에게 turnDeadline 전달', typeof stC2.turnDeadline === 'number');

    // 관전자도 채팅 가능
    const chat = manager.chat(1, 'C', '멋진 한 수!');
    ok('관전자 채팅 성공', chat.ok);
    eq('관전자 채팅 이름', chat.message.name, '관전자');
    eq('관전자 채팅 from', chat.message.from, 'spectator');

    // 관전 중 나가기
    const lv = manager.leave(1, 'C');
    eq('관전 나가기 ok', lv.ok, true);
    eq('관전자 수 0', manager.summary(1).spectators, 0);
    eq('사람 수는 그대로 2', manager.summary(1).count, 2);

    // 관전자는 무르기·기권 불가
    manager.join(1, 'D');
    eq('관전자 무르기 거절', manager.requestUndo(1, 'D').code, 'not_in_room');
    eq('관전자 기권 거절', manager.resign(1, 'D').code, 'not_in_room');
    eq('관전자 undo_response 거절', manager.respondUndo(1, 'D', true).code, 'not_in_room');

    // 관전자 연결 끊김 → 즉시 정리
    manager.disconnect(1, 'D');
    eq('관전자 연결 끊기면 관전자 수 0', manager.summary(1).spectators, 0);

    // 관전자 다시 join(같은 토큰) — resumed
    manager.join(1, 'C');
    const again = manager.join(1, 'C');
    eq('관전자 재입장 spectator', again.color, 'spectator');
    eq('관전자 재입장 resumed', again.resumed, true);
    manager.leave(1, 'C');
    // 다시 들어오면 새 관전자
    eq('나갔다 다시 들어오면 resumed false', manager.join(1, 'C').resumed, false);

    // 마지막 사람이 나가면 관전자 정리(room_closed)
    manager.leave(1, 'A');
    manager.leave(1, 'B');
    ok('방이 비면 room_closed 알림', events.includes('notice:room_closed'));
    eq('방 비면 관전자 0', manager.summary(1).spectators, 0);
    eq('방 비면 empty', manager.summary(1).status, 'empty');
  }

  /* ── 무르기 ──────────────────────────────────────────────── */
  section('무르기');
  {
    const { manager } = makeManager({ turnTimeoutMs: 0 });
    manager.join(1, 'A'); // black
    manager.join(1, 'B'); // white
    manager.move(1, 'A', 7, 7); // 1: black
    manager.move(1, 'B', 7, 8); // 2: white
    // 지금은 흑 차례 — 흑이 무르기 요청하면 2개를 되돌린다
    const r1 = manager.requestUndo(1, 'A');
    eq('흑 무르기 요청 접수', r1.ok, true);
    eq('되돌릴 돌 수 2', r1.pop, 2);
    eq('상대에게 요청 표시', manager.stateFor(manager.getRoom(1), 'B').undoRequest.by, 'black');
    // 협의 중에는 착수 불가
    eq('협의 중 착수 거절', manager.move(1, 'A', 3, 3).code, 'undo_pending');
    eq('상대는 수락/거절 가능', manager.respondUndo(1, 'B', true).accepted, true);
    let st = manager.stateFor(manager.getRoom(1), 'A');
    eq('2개 되돌림 — 돌 0개', st.stones.length, 0);
    eq('2개 되돌림 — 흑 차례 유지', st.turn, 'black');
    eq('2개 되돌림 — 마지막 수 없음', st.lastMove, null);
    eq('2개 되돌림 — moveCount 0', st.moveCount, 0);
    eq('무르기 후 요청 정리', st.undoRequest, null);

    // 흑이 다시 두고, 이번에는 백 차례에 흑이 무르기 요청(상대 차례 = 1개만 되돌림)
    manager.move(1, 'A', 5, 5);
    const r2 = manager.requestUndo(1, 'A');
    eq('상대 차례에는 1개', r2.pop, 1);
    manager.respondUndo(1, 'B', true);
    st = manager.stateFor(manager.getRoom(1), 'A');
    eq('1개 되돌림 — 돌 0개', st.stones.length, 0);
    eq('1개 되돌림 — 흑 차례', st.turn, 'black');

    // 둔 돌이 없는 백이 무르기를 요청하면 거절
    eq('둔 돌 없으면 무르기 거절', manager.requestUndo(1, 'B').code, 'nothing_to_undo');
    st = manager.stateFor(manager.getRoom(1), 'A');
    eq('거절 뒤 요청 없음', st.undoRequest, null);

    // 요청 취소(같은 사람이 한 번 더)
    manager.move(1, 'A', 6, 6);
    manager.move(1, 'B', 6, 7);
    manager.requestUndo(1, 'A');
    const cancel = manager.requestUndo(1, 'A');
    eq('같은 사람이 다시 누르면 취소', cancel.cancelled, true);
    eq('취소 후 요청 없음', manager.stateFor(manager.getRoom(1), 'A').undoRequest, null);

    // 실전: 백이 한 수 둔 뒤 백 차례(흑이 방금 둠)에 백이 무르기 요청 → 2개
    manager.move(1, 'A', 2, 2);
    const r3 = manager.requestUndo(1, 'B');
    eq('백 무르기 2개', r3.pop, 2);
    // 거절하면 그대로
    manager.respondUndo(1, 'A', false);
    st = manager.stateFor(manager.getRoom(1), 'B');
    eq('거절 후 돌 유지', st.stones.length, 3);
    eq('거절 후 차례 유지', st.turn, 'white');
    manager.move(1, 'B', 2, 3); // 이제 흑 차례
    // 요청자는 자기 요청에 응답할 수 없다
    manager.requestUndo(1, 'A');
    eq('본인은 자기 요청에 응답 불가', manager.respondUndo(1, 'A', true).code, 'self');
    manager.requestUndo(1, 'A'); // 같은 사람이 다시 누르면 취소
  }

  /* ── 무르기 후 9초 시계 재설정 ─────────────────────────────── */
  section('무르기 · 9초 시계');
  {
    const { manager, clock } = makeManager({ turnTimeoutMs: 80 });
    manager.join(1, 'A');
    manager.join(1, 'B');
    manager.move(1, 'A', 7, 7);
    manager.move(1, 'B', 7, 8);
    const before = manager.stateFor(manager.getRoom(1), 'B').turnDeadline;
    ok('착수 후 마감 시각 있음', typeof before === 'number');
    clock.advance(25);
    manager.requestUndo(1, 'A');
    eq('협의 중에는 시계 멈춤', manager.stateFor(manager.getRoom(1), 'B').turnDeadline, null);
    clock.advance(500);
    let st = manager.stateFor(manager.getRoom(1), 'B');
    eq('협의 중에는 시간 초과로 넘어가지 않음', st.turn, 'black');
    eq('협의 중에는 요청 유지', st.undoRequest && st.undoRequest.by, 'black');
    const accepted = manager.respondUndo(1, 'B', true);
    eq('수락 ok', accepted.accepted, true);
    st = manager.stateFor(manager.getRoom(1), 'B');
    eq('수락 후 돌 0개로 복귀', st.stones.length, 0);
    eq('수락 후 차례 = 흑(요청자)', st.turn, 'black');
    ok('수락 후 9초 시계 새로', typeof st.turnDeadline === 'number');
    clock.advance(79);
    eq('새 시계 79ms — 아직 흑', manager.stateFor(manager.getRoom(1), 'B').turn, 'black');
    clock.advance(2);
    eq('새 시계 81ms — 차례 넘어감', manager.stateFor(manager.getRoom(1), 'B').turn, 'white');
  }

  /* ── 9초 차례 시간 초과 ────────────────────────────────────── */
  section('9초 차례 시계');
  {
    const { manager, events, clock } = makeManager(); // 기본 9000ms
    manager.join(2, 'A');
    manager.join(2, 'B');
    let st = manager.stateFor(manager.getRoom(2), 'A');
    eq('기본 차례 시계는 9초', st.turnTimeoutMs, 9000);
    eq('마감 시각 = 지금 + 9000', st.turnDeadline - st.serverNow, 9000);
    clock.advance(8999);
    eq('8999ms — 아직 흑 차례', manager.stateFor(manager.getRoom(2), 'A').turn, 'black');
    clock.advance(1);
    st = manager.stateFor(manager.getRoom(2), 'A');
    eq('9000ms — 시간 초과로 흑→백', st.turn, 'white');
    ok('turn_timeout 알림', events.some((e) => e.startsWith('notice:turn_timeout')));
    clock.advance(9000);
    st = manager.stateFor(manager.getRoom(2), 'A');
    eq('다시 시간 초과로 백→흑', st.turn, 'black');
    // 무르기 협의 중에는 시계가 멈춰 있으므로 시간 초과로 넘어가지 않는다
    manager.move(2, 'A', 7, 7);
    manager.move(2, 'B', 7, 8);
    manager.requestUndo(2, 'A');
    clock.advance(9500);
    st = manager.stateFor(manager.getRoom(2), 'A');
    eq('협의 중 9500ms — 차례 유지', st.turn, 'black');
    eq('협의 중 9500ms — 요청 유지', st.undoRequest && st.undoRequest.by, 'black');
    // 요청을 취소하면 9초 시계가 새로 돌아간다
    manager.requestUndo(2, 'A');
    clock.advance(8999);
    eq('취소 후 8999ms — 흑 차례', manager.stateFor(manager.getRoom(2), 'B').turn, 'black');
    clock.advance(1);
    eq('취소 후 9000ms — 차례 넘어감', manager.stateFor(manager.getRoom(2), 'B').turn, 'white');
    manager.leave(2, 'A');
    manager.leave(2, 'B');
    clock.advance(20000);
    eq('대국 중이 아니면 시계 없음', manager.stateFor(manager.getRoom(2), null).turn, 'black');
  }

  /* ── 채팅 ─────────────────────────────────────────────────── */
  section('채팅');
  {
    const { manager, chats } = makeManager({ turnTimeoutMs: 0 });
    manager.join(1, 'A'); // 흑
    manager.join(1, 'B'); // 백
    const c1 = manager.chat(1, 'A', '좋은 승부!');
    ok('흑 채팅 성공', c1.ok);
    eq('흑 채팅 이름 = 노을', c1.message.name, '노을');
    eq('흑 채팅 from = black', c1.message.from, 'black');
    eq('onChat 콜백 호출', chats.length, 1);
    const c2 = manager.chat(1, 'B', '  하이라이트   각오해  ');
    eq('공백 정리', c2.message.text, '하이라이트 각오해');
    eq('백 채팅 이름 = 달빛', c2.message.name, '달빛');
    const long = '가'.repeat(200);
    const c3 = manager.chat(1, 'A', long);
    eq('120자 상한', c3.message.text.length, 120);
    const empty = manager.chat(1, 'A', '   ');
    eq('빈 메시지 거절', empty.code, 'empty');
    const ctrl = manager.chat(1, 'A', 'a\u0007b\u0000c');
    eq('제어문자 제거', ctrl.message.text, 'abc');
    const xss = manager.chat(1, 'B', '<img src=x onerror=alert(1)>');
    eq('HTML 도 문자열 그대로(클라이언트에서 textContent)', xss.message.text, '<img src=x onerror=alert(1)>');
    const outsider = manager.chat(1, 'Z', 'hi');
    eq('방에 없는 사람은 거절', outsider.code, 'not_in_room');
    const st = manager.stateFor(manager.getRoom(1), 'A');
    ok('state.chat 에 기록', st.chat.length >= 5);
    eq('최근 메시지 id', st.chat[st.chat.length - 1].id, 5);
  }

  /* ── 기권 ─────────────────────────────────────────────────── */
  section('기권');
  {
    const { manager, events } = makeManager({ turnTimeoutMs: 0 });
    manager.join(1, 'A');
    manager.join(1, 'B');
    manager.move(1, 'A', 7, 7);
    manager.move(1, 'B', 7, 8);
    const r = manager.resign(1, 'B');
    eq('백 기권 성공', r.ok, true);
    let st = manager.stateFor(manager.getRoom(1), 'A');
    eq('흑 승', st.winner, 'black');
    eq('finished', st.status, 'finished');
    eq('finishReason = resign', st.finishReason, 'resign');
    eq('기권 승리 줄 없음', st.winLine.length, 0);
    eq('기권 시 시계 없음', st.turnDeadline, null);
    ok('resigned 알림', events.includes('notice:resigned:white'));
    // 끝난 판에서는 기권 불가
    eq('이미 끝났으면 기권 거절', manager.resign(1, 'A').code, 'not_playing');
    // 대기 중(1명)에도 불가
    manager.join(2, 'P');
    eq('대기 중 남의 기권 거절', manager.resign(2, 'Q').code, 'not_in_room');
    eq('대기 중 본인 기권 거절', manager.resign(2, 'P').code, 'not_playing');
    // 관전자는 결과를 본다
    const s = manager.join(1, 'S');
    eq('끝난 판 관전 입장', s.color, 'spectator');
    eq('관전자에게 승자 전달', manager.stateFor(manager.getRoom(1), 'S').winner, 'black');
    // 새 대국: 흑/백 교대
    manager.rematch(1, 'A', 'request');
    manager.rematch(1, 'B', 'accept');
    st = manager.stateFor(manager.getRoom(1), 'A');
    eq('재대국 후 A는 백', st.you, 'white');
    eq('재대국 후 돌 없음', st.stones.length, 0);
    eq('재대국 후 finishReason 없음', st.finishReason, null);
    eq('재대국 후 채팅 비움', st.chat.length, 0);
  }

  /* ── 5목 승리 finishReason ─────────────────────────────────── */
  section('5목 · 무르기 기록');
  {
    const { manager } = makeManager({ turnTimeoutMs: 0 });
    manager.join(1, 'A'); manager.join(1, 'B');
    const seq = [[0, 0], [10, 10], [1, 0], [11, 10], [2, 0], [12, 10], [3, 0], [13, 10], [4, 0]];
    seq.forEach(([x, y], i) => manager.move(1, i % 2 === 0 ? 'A' : 'B', x, y));
    const st = manager.stateFor(manager.getRoom(1), 'A');
    eq('5목 승리', st.winner, 'black');
    eq('finishReason five', st.finishReason, 'five');
    eq('winLine 5개', st.winLine.length, 5);
    eq('대국 끝난 뒤 무르기 불가', manager.requestUndo(1, 'A').code, 'not_playing');
  }

  /* ── 연결 끊김 유예 20초 기본값 ───────────────────────────── */
  section('연결 끊김 유예');
  {
    const { manager, clock } = makeManager({ graceMs: 40 });
    manager.join(3, 'A'); manager.join(3, 'B');
    manager.disconnect(3, 'B');
    eq('끊겨도 자리 유지', manager.summary(3).count, 2);
    eq('끊김 표시', manager.stateFor(manager.getRoom(3), 'A').seats.white.connected, false);
    clock.advance(39);
    eq('39ms — 아직 자리 유지', manager.summary(3).count, 2);
    clock.advance(1);
    eq('40ms 유예 지나면 자리 해제', manager.summary(3).count, 1);
    eq('판 초기화', manager.summary(3).stones.length, 0);

    const c2 = makeClock();
    const m2 = M.createRoomManager({
      roomCount: 3, setTimeout: c2.setTimeout, clearTimeout: c2.clearTimeout,
      onState() {}, onLobby() {}, onNotice() {}
    });
    m2.join(3, 'A'); m2.join(3, 'B');
    m2.disconnect(3, 'B');
    c2.advance(19999);
    eq('기본 유예 20초 — 19999ms 에는 유지', m2.summary(3).count, 2);
    c2.advance(1);
    eq('기본 유예 20초 — 20000ms 에 해제', m2.summary(3).count, 1);
  }

  console.log(`\n=== 단위 테스트: ${pass} 통과 · ${fail} 실패 ===`);
  if (fail) {
    console.log('실패: ' + failures.join(' / '));
    process.exit(1);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
