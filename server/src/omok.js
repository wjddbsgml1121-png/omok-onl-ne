/*
 * 오목당 — 오목 규칙 (15×15, 자유룰: 5개 이상 연속이면 승리)
 *
 * Node(require)와 브라우저(window.OmokRules) 양쪽에서 같은 코드로 돌아가도록
 * UMD 형태로 작성했다. 서버가 판정의 유일한 기준이며, 브라우저 테스트 하네스도
 * 이 파일을 그대로 불러서 검증한다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmokRules = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SIZE = 15;
  var CELLS = SIZE * SIZE;
  var BLACK = 1;
  var WHITE = 2;
  var DIRECTIONS = [[1, 0], [0, 1], [1, 1], [1, -1]];

  function createBoard() {
    return new Int8Array(CELLS);
  }

  function index(x, y) {
    return y * SIZE + x;
  }

  function inside(x, y) {
    return x >= 0 && x < SIZE && y >= 0 && y < SIZE;
  }

  function cellAt(board, x, y) {
    if (!inside(x, y)) return -1;
    return board[index(x, y)];
  }

  function isEmpty(board, x, y) {
    return inside(x, y) && board[index(x, y)] === 0;
  }

  function colorValue(color) {
    return color === 'white' ? WHITE : BLACK;
  }

  function colorName(value) {
    return value === WHITE ? 'white' : 'black';
  }

  function otherColor(color) {
    return color === 'black' ? 'white' : 'black';
  }

  function setStone(board, x, y, value) {
    if (!inside(x, y)) return false;
    if (board[index(x, y)] !== 0) return false;
    board[index(x, y)] = value;
    return true;
  }

  function clearBoard(board) {
    board.fill(0);
  }

  function countStones(board) {
    var n = 0;
    for (var i = 0; i < CELLS; i++) if (board[i] !== 0) n++;
    return n;
  }

  /* (x,y)에 둔 돌이 만든 가장 긴 연속 줄(5개 이상)을 찾는다. 없으면 null. */
  function winningLine(board, x, y, color) {
    var value = typeof color === 'number' ? color : colorValue(color);
    if (cellAt(board, x, y) !== value) return null;
    for (var d = 0; d < DIRECTIONS.length; d++) {
      var dx = DIRECTIONS[d][0];
      var dy = DIRECTIONS[d][1];
      var line = [{ x: x, y: y }];
      var step, cx, cy;
      for (step = 1; step < SIZE; step++) {
        cx = x + dx * step;
        cy = y + dy * step;
        if (cellAt(board, cx, cy) !== value) break;
        line.push({ x: cx, y: cy });
      }
      for (step = 1; step < SIZE; step++) {
        cx = x - dx * step;
        cy = y - dy * step;
        if (cellAt(board, cx, cy) !== value) break;
        line.unshift({ x: cx, y: cy });
      }
      if (line.length >= 5) return line;
    }
    return null;
  }

  /* 보드 상태를 [ {x, y, c:'black'|'white'} ] 형태로 바꾼다. (좌상단 → 우하단 순) */
  function serializeStones(board) {
    var out = [];
    for (var y = 0; y < SIZE; y++) {
      for (var x = 0; x < SIZE; x++) {
        var v = board[index(x, y)];
        if (v !== 0) out.push({ x: x, y: y, c: colorName(v) });
      }
    }
    return out;
  }

  function fromStones(stones) {
    var board = createBoard();
    (stones || []).forEach(function (s) {
      if (inside(s.x, s.y)) board[index(s.x, s.y)] = colorValue(s.c);
    });
    return board;
  }

  return {
    SIZE: SIZE,
    CELLS: CELLS,
    BLACK: BLACK,
    WHITE: WHITE,
    DIRECTIONS: DIRECTIONS,
    createBoard: createBoard,
    index: index,
    inside: inside,
    cellAt: cellAt,
    isEmpty: isEmpty,
    colorValue: colorValue,
    colorName: colorName,
    otherColor: otherColor,
    setStone: setStone,
    clearBoard: clearBoard,
    countStones: countStones,
    winningLine: winningLine,
    serializeStones: serializeStones,
    fromStones: fromStones
  };
});
