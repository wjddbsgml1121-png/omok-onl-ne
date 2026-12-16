/*
 * 오목당 — 대국방 관리자 (v2)
 *
 * 3개의 고정 대국방(1 노을 · 2 달빛 · 3 새벽)을 관리하고, 방 상태/입장/관전/착수/
 * 무르기/채팅/기권/재대국/나가기를 모두 서버 권한으로 처리한다. 소켓(ws)에 의존하지
 * 않는 순수 로직이라 Node 서버와 브라우저 테스트 하네스에서 동일하게 돌 수 있다.
 *
 * 이벤트
 *   onState(room)                 방 상태가 바뀜 → 방에 있는 사람에게 state 전송
 *   onLobby()                     방 요약이 바뀜 → 로비 전체에 lobby 전송
 *   onNotice(room, kind, payload) 사람에게 알릴 일이 생김(입장/퇴장/재접속/무르기/기권 등)
 *                                 payload.to 가 있으면 그 토큰에게만 보낸다.
 *   onChat(room, message)         새 채팅 메시지 → 방에 있는 모든 사람에게 전송
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./omok.js'));
  } else {
    root.OmokRooms = factory(root.OmokRules);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (rules) {
  'use strict';

  var COLORS = ['black', 'white'];
  var ROOM_NAMES = { 1: '노을', 2: '달빛', 3: '새벽' };
  // 방마다 흑돌(방 주인)은 방 이름, 백돌(도전자)은 다른 방 이름을 빌려 쓴다.
  var BLACK_NAMES = { 1: '노을', 2: '달빛', 3: '새벽' };
  var WHITE_NAMES = { 1: '달빛', 2: '노을', 3: '상대방' };
  var CHAT_MAX = 120;      // 글자 수 상한
  var CHAT_KEEP = 40;      // 방에 보관하는 최근 메시지 수
  var SPECTATOR_NAME = '관전자';

  function roomName(id) {
    return ROOM_NAMES[id] || ('대국방 0' + id);
  }

  function playerName(roomId, color) {
    var table = color === 'white' ? WHITE_NAMES : BLACK_NAMES;
    return table[roomId] || (color === 'white' ? '상대방' : roomName(roomId));
  }

  function createRoomManager(options) {
    var o = options || {};
    var roomCount = o.roomCount || 3;
    var graceMs = o.graceMs === undefined ? 20000 : o.graceMs;
    var turnTimeoutMs = o.turnTimeoutMs === undefined ? 9000 : o.turnTimeoutMs;
    var onState = o.onState || function () {};
    var onLobby = o.onLobby || function () {};
    var onNotice = o.onNotice || function () {};
    var onChat = o.onChat || function () {};
    var schedule = o.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
    var unschedule = o.clearTimeout || function (id) { clearTimeout(id); };

    var rooms = new Map();
    for (var i = 1; i <= roomCount; i++) rooms.set(i, makeRoom(i));

    function makeRoom(id) {
      return {
        id: id,
        name: roomName(id),
        board: rules.createBoard(),
        history: [],          // [{x, y, color}] — 무르기용 착수 기록
        moveCount: 0,
        turn: 'black',
        status: 'empty', // 'empty' | 'waiting' | 'playing' | 'finished'
        winner: null, // 'black' | 'white' | 'draw' | null
        finishReason: null, // 'five' | 'draw' | 'resign' | null
        winLine: [],
        lastMove: null,
        seats: { black: null, white: null },
        spectators: new Map(), // token → { token, connected, joinedAt }
        undoRequest: null,     // { by: 'black' | 'white' } | null
        chat: [],              // [{ id, from, name, text, ts }]
        chatSeq: 0,
        rematch: { requestedBy: null },
        turnTimer: null,
        turnDeadline: null
      };
    }

    function clearTurnTimer(room) {
      if (room.turnTimer) {
        unschedule(room.turnTimer);
        room.turnTimer = null;
      }
      room.turnDeadline = null;
    }

    function armTurnTimer(room) {
      clearTurnTimer(room);
      if (turnTimeoutMs <= 0 || room.status !== 'playing' || seatCount(room) !== 2) return;
      room.turnDeadline = Date.now() + turnTimeoutMs;
      room.turnTimer = schedule(function () {
        room.turnTimer = null;
        if (room.status !== 'playing' || seatCount(room) !== 2) {
          room.turnDeadline = null;
          return;
        }
        // 무르기 협의 중이었다면 시간 초과로 정리한다.
        room.undoRequest = null;
        var prevTurn = room.turn;
        room.turn = rules.otherColor(prevTurn);
        armTurnTimer(room);
        changed(room);
        notice(room, 'turn_timeout', { prevTurn: prevTurn, nextTurn: room.turn });
      }, turnTimeoutMs);
    }

    function makeSeat(token) {
      return { token: token, connected: true, graceTimer: null, joinedAt: Date.now() };
    }

    function seatColors(room) {
      return COLORS.filter(function (c) { return !!room.seats[c]; });
    }

    function seatCount(room) {
      return seatColors(room).length;
    }

    function colorOf(room, token) {
      if (!token) return null;
      for (var i = 0; i < COLORS.length; i++) {
        var seat = room.seats[COLORS[i]];
        if (seat && seat.token === token) return COLORS[i];
      }
      return null;
    }

    function isSpectator(room, token) {
      return !!(token && room.spectators && room.spectators.has(token));
    }

    function findRoomWithToken(token) {
      var found = null;
      rooms.forEach(function (room) {
        if (!found && colorOf(room, token)) found = room;
      });
      return found;
    }

    function findSpectatingRoom(token) {
      var found = null;
      rooms.forEach(function (room) {
        if (!found && isSpectator(room, token)) found = room;
      });
      return found;
    }

    function removeSpectator(room, token) {
      if (!room.spectators.has(token)) return false;
      room.spectators.delete(token);
      return true;
    }

    /* 판을 비우고 새 대국을 준비한다. 양쪽 자리가 다 차 있으면 바로 시작. */
    function resetBoard(room) {
      room.board = rules.createBoard();
      room.history = [];
      room.moveCount = 0;
      room.turn = 'black';
      room.winner = null;
      room.finishReason = null;
      room.winLine = [];
      room.lastMove = null;
      room.undoRequest = null;
      room.chat = [];
      room.rematch = { requestedBy: null };
      var count = seatCount(room);
      room.status = count === 2 ? 'playing' : count === 1 ? 'waiting' : 'empty';
      armTurnTimer(room);
    }

    function syncStatus(room) {
      var count = seatCount(room);
      if (room.status === 'finished') {
        clearTurnTimer(room);
        return;
      }
      var nextStatus = count === 2 ? 'playing' : count === 1 ? 'waiting' : 'empty';
      var wasPlaying = room.status === 'playing';
      room.status = nextStatus;
      if (nextStatus === 'playing' && (!wasPlaying || !room.turnTimer)) {
        armTurnTimer(room);
      } else if (nextStatus !== 'playing') {
        clearTurnTimer(room);
      }
    }

    function summary(room) {
      return {
        id: room.id,
        name: room.name,
        count: seatCount(room),
        spectators: room.spectators.size,
        status: room.status,
        turn: room.turn,
        moveCount: room.moveCount,
        winner: room.winner,
        stones: rules.serializeStones(room.board)
      };
    }

    function summaries() {
      return Array.from(rooms.values())
        .sort(function (a, b) { return a.id - b.id; })
        .map(summary);
    }

    function stateFor(room, token) {
      var seats = {};
      COLORS.forEach(function (c) {
        seats[c] = room.seats[c] ? { connected: room.seats[c].connected } : null;
      });
      var color = colorOf(room, token);
      var you = color || (isSpectator(room, token) ? 'spectator' : null);
      return {
        t: 'state',
        room: room.id,
        name: room.name,
        names: { black: playerName(room.id, 'black'), white: playerName(room.id, 'white') },
        you: you,
        count: seatCount(room),
        spectators: room.spectators.size,
        status: room.status,
        turn: room.turn,
        stones: rules.serializeStones(room.board),
        moveCount: room.moveCount,
        lastMove: room.lastMove,
        winner: room.winner,
        finishReason: room.finishReason,
        winLine: room.winLine,
        undoRequest: room.undoRequest ? { by: room.undoRequest.by } : null,
        chat: room.chat.slice(),
        rematch: { requestedBy: room.rematch.requestedBy },
        seats: seats,
        turnDeadline: room.turnDeadline,
        turnTimeoutMs: turnTimeoutMs,
        serverNow: Date.now()
      };
    }

    function changed(room) {
      onState(room);
      onLobby();
    }

    function notice(room, kind, payload) {
      onNotice(room, kind, payload || {});
    }

    /* ── 입장 (자리가 없으면 관전) ─────────────────────────────────── */
    function join(roomId, token) {
      var room = rooms.get(Number(roomId));
      if (!room) return { ok: false, code: 'bad_room' };
      if (!token || typeof token !== 'string') return { ok: false, code: 'bad_token' };

      // 같은 사람이 다른 방에 남아 있으면 정리한다.
      rooms.forEach(function (other) {
        if (other === room) return;
        if (colorOf(other, token)) removeSeat(other, token, { quiet: true });
        else if (isSpectator(other, token)) { removeSpectator(other, token); changed(other); }
      });

      var existing = colorOf(room, token);
      if (existing) {
        var seat = room.seats[existing];
        var wasConnected = seat.connected;
        if (seat.graceTimer) { unschedule(seat.graceTimer); seat.graceTimer = null; }
        seat.connected = true;
        syncStatus(room);
        changed(room);
        if (!wasConnected) notice(room, 'reconnected', { color: existing });
        return { ok: true, color: existing, resumed: true, room: room.id };
      }

      var free = !room.seats.black ? 'black' : (!room.seats.white ? 'white' : null);
      if (!free) {
        // 2/2 인 방에는 관전자로 들어간다. (대국 중·대국 종료 모두)
        var wasSpectating = isSpectator(room, token);
        room.spectators.set(token, { token: token, connected: true, joinedAt: Date.now() });
        if (!wasSpectating) notice(room, 'spectator_joined', { token: token });
        changed(room);
        return { ok: true, color: 'spectator', spectator: true, resumed: wasSpectating, room: room.id };
      }

      room.seats[free] = makeSeat(token);
      if (room.status === 'finished') {
        // 끝난 판에 새로 들어온 경우: 결과를 지우고 새로 시작할 수 있게 비운다.
        resetBoard(room);
      } else {
        syncStatus(room);
      }
      changed(room);
      notice(room, 'joined', { color: free });
      return { ok: true, color: free, resumed: false, room: room.id };
    }

    /* ── 나가기 / 연결 끊김 ────────────────────────────────────────── */
    function removeSeat(room, token, opts) {
      opts = opts || {};
      var color = colorOf(room, token);
      if (!color) return false;
      var seat = room.seats[color];
      if (seat.graceTimer) { unschedule(seat.graceTimer); seat.graceTimer = null; }
      room.seats[color] = null;

      // 남은 사람이 있으면 판을 비워 새 상대와 처음부터 둘 수 있게 한다.
      resetBoard(room);

      // 마지막 사람이 나가 방이 비면 관전자도 모두 내보낸다.
      if (seatCount(room) === 0 && room.spectators.size) {
        var closed = Array.from(room.spectators.keys());
        room.spectators.clear();
        closed.forEach(function (tok) { notice(room, 'room_closed', { to: tok }); });
      }

      changed(room);
      if (!opts.quiet) notice(room, opts.expired ? 'expired' : 'left', { color: color });
      return true;
    }

    function leave(roomId, token) {
      var room = roomId ? rooms.get(Number(roomId)) : null;
      if (room && isSpectator(room, token)) {
        removeSpectator(room, token);
        changed(room);
        return { ok: true, spectator: true };
      }
      if (!room || !colorOf(room, token)) room = findRoomWithToken(token);
      if (room) {
        removeSeat(room, token, {});
        return { ok: true };
      }
      var watching = findSpectatingRoom(token);
      if (watching) {
        removeSpectator(watching, token);
        changed(watching);
        return { ok: true, spectator: true };
      }
      return { ok: false, code: 'not_in_room' };
    }

    function disconnect(roomId, token) {
      var room = rooms.get(Number(roomId));
      if (!room) return;
      if (isSpectator(room, token)) {
        removeSpectator(room, token);
        changed(room);
        return;
      }
      var color = colorOf(room, token);
      if (!color) {
        var watching = findSpectatingRoom(token);
        if (watching) { removeSpectator(watching, token); changed(watching); }
        return;
      }
      var seat = room.seats[color];
      if (!seat.connected) return;
      seat.connected = false;
      changed(room);
      notice(room, 'disconnected', { color: color, graceMs: graceMs });
      if (seat.graceTimer) unschedule(seat.graceTimer);
      seat.graceTimer = schedule(function () {
        seat.graceTimer = null;
        if (room.seats[color] === seat) removeSeat(room, token, { expired: true });
      }, graceMs);
    }

    /* ── 착수 ───────────────────────────────────────────────────────── */
    function move(roomId, token, x, y) {
      var room = rooms.get(Number(roomId));
      if (!room) return { ok: false, code: 'bad_room' };
      var color = colorOf(room, token);
      if (!color) return { ok: false, code: 'not_in_room' };
      if (room.status !== 'playing' || seatCount(room) !== 2) {
        return { ok: false, code: 'not_playing' };
      }
      if (room.undoRequest) return { ok: false, code: 'undo_pending' };
      if (room.turn !== color) return { ok: false, code: 'not_your_turn' };

      x = Number(x);
      y = Number(y);
      if (!Number.isInteger(x) || !Number.isInteger(y) || !rules.inside(x, y)) {
        return { ok: false, code: 'out_of_range' };
      }
      if (!rules.isEmpty(room.board, x, y)) return { ok: false, code: 'occupied' };

      rules.setStone(room.board, x, y, rules.colorValue(color));
      room.history.push({ x: x, y: y, color: color });
      room.moveCount += 1;
      room.lastMove = { x: x, y: y, c: color };

      var line = rules.winningLine(room.board, x, y, color);
      if (line) {
        room.winner = color;
        room.finishReason = 'five';
        room.winLine = line;
        room.status = 'finished';
        clearTurnTimer(room);
      } else if (room.moveCount >= rules.CELLS) {
        room.winner = 'draw';
        room.finishReason = 'draw';
        room.winLine = [];
        room.status = 'finished';
        clearTurnTimer(room);
      } else {
        room.turn = rules.otherColor(color);
        armTurnTimer(room);
      }

      changed(room);
      return { ok: true, winner: room.winner, room: room.id };
    }

    /* ── 무르기 ─────────────────────────────────────────────────────── */
    /* 되돌릴 돌 수: 내 차례이면(상대가 방금 둠) 2개, 상대 차례이면(내가 방금 둠) 1개 */
    function undoPopCount(room, color) {
      return room.turn === color ? 2 : 1;
    }

    function popMoves(room, n) {
      var popped = 0;
      for (var k = 0; k < n; k++) {
        var last = room.history.pop();
        if (!last) break;
        room.board[rules.index(last.x, last.y)] = 0;
        room.moveCount -= 1;
        popped += 1;
      }
      if (room.history.length) {
        var top = room.history[room.history.length - 1];
        room.lastMove = { x: top.x, y: top.y, c: top.color };
      } else {
        room.lastMove = null;
      }
      return popped;
    }

    function requestUndo(roomId, token) {
      var room = rooms.get(Number(roomId));
      if (!room) return { ok: false, code: 'bad_room' };
      var color = colorOf(room, token);
      if (!color) return { ok: false, code: 'not_in_room' };
      if (room.status !== 'playing' || seatCount(room) !== 2) {
        return { ok: false, code: 'not_playing' };
      }
      if (room.undoRequest) {
        if (room.undoRequest.by === color) {
          // 같은 사람이 다시 누르면 요청 취소
          room.undoRequest = null;
          armTurnTimer(room);
          changed(room);
          notice(room, 'undo_cancelled', { color: color });
          return { ok: true, cancelled: true };
        }
        return { ok: false, code: 'undo_pending' };
      }
      var n = undoPopCount(room, color);
      if (room.history.length < n) return { ok: false, code: 'nothing_to_undo' };

      room.undoRequest = { by: color };
      clearTurnTimer(room); // 협의하는 동안 9초 시계는 멈춘다
      changed(room);
      notice(room, 'undo_request', { color: color });
      return { ok: true, requested: true, pop: n };
    }

    function respondUndo(roomId, token, accept) {
      var room = rooms.get(Number(roomId));
      if (!room) return { ok: false, code: 'bad_room' };
      var color = colorOf(room, token);
      if (!color) return { ok: false, code: 'not_in_room' };
      if (!room.undoRequest) return { ok: false, code: 'no_request' };
      if (room.undoRequest.by === color) return { ok: false, code: 'self' };
      if (room.status !== 'playing') {
        room.undoRequest = null;
        changed(room);
        return { ok: false, code: 'not_playing' };
      }

      var requester = room.undoRequest.by;
      room.undoRequest = null;

      if (accept) {
        var n = undoPopCount(room, requester);
        var popped = popMoves(room, n);
        room.turn = requester;
        armTurnTimer(room); // 9초 시계를 새로 준다
        changed(room);
        notice(room, 'undo_response', { color: requester, accept: true, popped: popped });
        return { ok: true, accepted: true, popped: popped };
      }

      armTurnTimer(room); // 거절하면 원래 차례 그대로, 9초 시계 새로
      changed(room);
      notice(room, 'undo_response', { color: requester, accept: false });
      return { ok: true, accepted: false };
    }

    /* ── 채팅 ───────────────────────────────────────────────────────── */
    var PROFANITY_RE = /(시발|씨발|씨팔|시팔|ㅅㅂ|ㅆㅂ|병신|ㅂㅅ|지랄|ㅈㄹ|개새끼|개새|개색|느금마|ㄴㄱㅁ|미친놈|미친년|썅|존나|ㅈㄴ|존맛제외안됨|좆|뻐큐|꺼져|죽어버려|닥쳐|fuck|shit|bitch|asshole|bastard)/i;

    function hasProfanity(text) {
      if (!text) return false;
      if (PROFANITY_RE.test(text)) return true;
      var compact = text.replace(/[\s`~!@#$%^&*()\-_=+\[\]{}\\|;:'",.<>/?0-9]/g, '');
      return PROFANITY_RE.test(compact);
    }

    function sanitizeChat(text) {
      if (typeof text !== 'string') return null;
      var clean = text
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) return null;
      if (clean.length > CHAT_MAX) clean = clean.slice(0, CHAT_MAX);
      return clean;
    }

    function chat(roomId, token, text) {
      var room = rooms.get(Number(roomId));
      if (!room) return { ok: false, code: 'bad_room' };
      var color = colorOf(room, token);
      var watching = isSpectator(room, token);
      if (!color && !watching) return { ok: false, code: 'not_in_room' };
      var clean = sanitizeChat(text);
      if (clean === null) return { ok: false, code: 'empty' };
      if (hasProfanity(clean)) return { ok: false, code: 'profanity' };

      room.chatSeq += 1;
      var message = {
        id: room.chatSeq,
        from: color || 'spectator',
        name: color ? playerName(room.id, color) : SPECTATOR_NAME,
        text: clean,
        ts: Date.now()
      };
      room.chat.push(message);
      if (room.chat.length > CHAT_KEEP) room.chat.shift();
      onChat(room, message);
      return { ok: true, message: message };
    }

    /* ── 기권 ───────────────────────────────────────────────────────── */
    function resign(roomId, token) {
      var room = rooms.get(Number(roomId));
      if (!room) return { ok: false, code: 'bad_room' };
      var color = colorOf(room, token);
      if (!color) return { ok: false, code: 'not_in_room' };
      if (room.status !== 'playing') return { ok: false, code: 'not_playing' };

      room.winner = rules.otherColor(color);
      room.finishReason = 'resign';
      room.winLine = [];
      room.undoRequest = null;
      room.status = 'finished';
      clearTurnTimer(room);
      changed(room);
      notice(room, 'resigned', { color: color });
      return { ok: true, winner: room.winner };
    }

    /* ── 새 대국 ────────────────────────────────────────────────────── */
    function startNewGame(room) {
      // 양쪽 자리가 있으면 흑/백을 바꿔 선공을 번갈아 가져간다.
      if (room.seats.black && room.seats.white) {
        var tmp = room.seats.black;
        room.seats.black = room.seats.white;
        room.seats.white = tmp;
      }
      resetBoard(room);
      changed(room);
    }

    function rematch(roomId, token, action) {
      var room = rooms.get(Number(roomId));
      if (!room) return { ok: false, code: 'bad_room' };
      var color = colorOf(room, token);
      if (!color) return { ok: false, code: 'not_in_room' };
      if (room.status === 'playing') return { ok: false, code: 'in_progress' };
      action = action || 'request';

      var requested = room.rematch.requestedBy;

      if (action === 'decline') {
        if (!requested) return { ok: false, code: 'no_request' };
        room.rematch.requestedBy = null;
        changed(room);
        notice(room, 'rematch_declined', { color: color });
        return { ok: true, declined: true };
      }

      // 혼자 있는 방은 바로 판을 비운다.
      if (seatCount(room) < 2) {
        resetBoard(room);
        changed(room);
        return { ok: true, reset: true };
      }

      if (action === 'accept') {
        if (!requested || requested === color) return { ok: false, code: 'no_request' };
        startNewGame(room);
        notice(room, 'rematch_started', { color: color });
        return { ok: true, reset: true };
      }

      // request: 이미 상대가 요청해 두었다면 곧 수락으로 본다.
      if (requested && requested !== color) {
        startNewGame(room);
        notice(room, 'rematch_started', { color: color });
        return { ok: true, reset: true };
      }
      if (requested === color) {
        room.rematch.requestedBy = null;
        changed(room);
        return { ok: true, cancelled: true };
      }

      room.rematch.requestedBy = color;
      changed(room);
      notice(room, 'rematch_request', { color: color });
      return { ok: true, requested: true };
    }

    function getRoom(roomId) {
      return rooms.get(Number(roomId)) || null;
    }

    function stats() {
      var total = 0;
      var playing = 0;
      var spectators = 0;
      rooms.forEach(function (room) {
        var n = seatCount(room);
        total += n;
        spectators += room.spectators.size;
        if (room.status === 'playing') playing += 1;
      });
      return { rooms: rooms.size, players: total, playing: playing, spectators: spectators };
    }

    return {
      roomCount: roomCount,
      summaries: summaries,
      summary: function (id) { var r = getRoom(id); return r ? summary(r) : null; },
      stateFor: stateFor,
      getRoom: getRoom,
      join: join,
      leave: leave,
      disconnect: disconnect,
      move: move,
      requestUndo: requestUndo,
      respondUndo: respondUndo,
      chat: chat,
      resign: resign,
      rematch: rematch,
      stats: stats,
      colorOf: colorOf,
      isSpectator: isSpectator
    };
  }

  return {
    createRoomManager: createRoomManager,
    COLORS: COLORS,
    ROOM_NAMES: ROOM_NAMES,
    BLACK_NAMES: BLACK_NAMES,
    WHITE_NAMES: WHITE_NAMES,
    CHAT_MAX: CHAT_MAX,
    CHAT_KEEP: CHAT_KEEP,
    roomName: roomName,
    playerName: playerName
  };
});
