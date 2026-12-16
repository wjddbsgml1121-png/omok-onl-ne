/*
 * 오목당 — 대국방 관리자
 *
 * 3개의 고정 대국방(1·2·3)을 관리하고, 방 상태/입장/착수/재대국/나가기를 모두
 * 서버 권한으로 처리한다. 소켓(ws)에 의존하지 않는 순수 로직이라 Node 서버와
 * 브라우저 테스트 하네스에서 동일하게 돌릴 수 있다.
 *
 * 이벤트
 *   onState(room)                 방 상태가 바뀜 → 방에 있는 사람에게 state 전송
 *   onLobby()                     방 요약이 바뀜 → 로비 전체에 lobby 전송
 *   onNotice(room, kind, payload) 사람에게 알릴 일이 생김(입장/퇴장/재접속/재대국 요청 등)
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

  function createRoomManager(options) {
    var o = options || {};
    var roomCount = o.roomCount || 3;
    var graceMs = o.graceMs === undefined ? 20000 : o.graceMs;
    var turnTimeoutMs = o.turnTimeoutMs === undefined ? 9000 : o.turnTimeoutMs;
    var onState = o.onState || function () {};
    var onLobby = o.onLobby || function () {};
    var onNotice = o.onNotice || function () {};
    var schedule = o.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
    var unschedule = o.clearTimeout || function (id) { clearTimeout(id); };

    var rooms = new Map();
    for (var i = 1; i <= roomCount; i++) rooms.set(i, makeRoom(i));

    function makeRoom(id) {
      return {
        id: id,
        board: rules.createBoard(),
        moveCount: 0,
        turn: 'black',
        status: 'empty', // 'empty' | 'waiting' | 'playing' | 'finished'
        winner: null, // 'black' | 'white' | 'draw' | null
        winLine: [],
        lastMove: null,
        seats: { black: null, white: null },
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

    function findRoomWithToken(token) {
      var found = null;
      rooms.forEach(function (room) {
        if (!found && colorOf(room, token)) found = room;
      });
      return found;
    }

    /* 판을 비우고 새 대국을 준비한다. 양쪽 자리가 다 차 있으면 바로 시작. */
    function resetBoard(room) {
      room.board = rules.createBoard();
      room.moveCount = 0;
      room.turn = 'black';
      room.winner = null;
      room.winLine = [];
      room.lastMove = null;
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
        count: seatCount(room),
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
      return {
        t: 'state',
        room: room.id,
        you: colorOf(room, token),
        count: seatCount(room),
        status: room.status,
        turn: room.turn,
        stones: rules.serializeStones(room.board),
        moveCount: room.moveCount,
        lastMove: room.lastMove,
        winner: room.winner,
        winLine: room.winLine,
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

    /* ── 입장 ───────────────────────────────────────────────────────── */
    function join(roomId, token) {
      var room = rooms.get(Number(roomId));
      if (!room) return { ok: false, code: 'bad_room' };
      if (!token || typeof token !== 'string') return { ok: false, code: 'bad_token' };

      // 같은 사람이 다른 방에 남아 있으면 정리한다.
      rooms.forEach(function (other) {
        if (other !== room && colorOf(other, token)) removeSeat(other, token, { quiet: true });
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
      if (!free) return { ok: false, code: 'full', room: room.id };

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
      changed(room);
      if (!opts.quiet) notice(room, opts.expired ? 'expired' : 'left', { color: color });
      return true;
    }

    function leave(roomId, token) {
      var room = roomId ? rooms.get(Number(roomId)) : null;
      if (!room || !colorOf(room, token)) room = findRoomWithToken(token);
      if (!room) return { ok: false, code: 'not_in_room' };
      removeSeat(room, token, {});
      return { ok: true };
    }

    function disconnect(roomId, token) {
      var room = rooms.get(Number(roomId));
      if (!room) return;
      var color = colorOf(room, token);
      if (!color) return;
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
      if (room.turn !== color) return { ok: false, code: 'not_your_turn' };

      x = Number(x);
      y = Number(y);
      if (!Number.isInteger(x) || !Number.isInteger(y) || !rules.inside(x, y)) {
        return { ok: false, code: 'out_of_range' };
      }
      if (!rules.isEmpty(room.board, x, y)) return { ok: false, code: 'occupied' };

      rules.setStone(room.board, x, y, rules.colorValue(color));
      room.moveCount += 1;
      room.lastMove = { x: x, y: y, c: color };

      var line = rules.winningLine(room.board, x, y, color);
      if (line) {
        room.winner = color;
        room.winLine = line;
        room.status = 'finished';
        clearTurnTimer(room);
      } else if (room.moveCount >= rules.CELLS) {
        room.winner = 'draw';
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
      rooms.forEach(function (room) {
        var n = seatCount(room);
        total += n;
        if (room.status === 'playing') playing += 1;
      });
      return { rooms: rooms.size, players: total, playing: playing };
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
      rematch: rematch,
      stats: stats,
      colorOf: colorOf
    };
  }

  return { createRoomManager: createRoomManager, COLORS: COLORS };
});
