const WebSocket = require('/workspace/work/omok-online/server/node_modules/ws');
const rules = require('/workspace/work/omok-online/server/src/omok.js');

const URL = process.env.OMOK_WS_URL || 'wss://omok-online-lj34.onrender.com/ws';
const ROOM = Number(process.argv[2] || 1);
const TOKEN = process.env.OMOK_TOKEN || ('pickle-bot-' + Math.random().toString(36).slice(2, 10));

const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];

function scoreCell(board, x, y, myColor) {
  const oppColor = myColor === 'black' ? 'white' : 'black';
  let score = 0;

  // Test placing myColor
  rules.setStone(board, x, y, rules.colorValue(myColor));
  if (rules.winningLine(board, x, y, myColor)) {
    rules.setStone(board, x, y, 0);
    return 1000000;
  }
  const myEval = evalPatterns(board, x, y, rules.colorValue(myColor));
  rules.setStone(board, x, y, 0);

  // Test blocking oppColor
  rules.setStone(board, x, y, rules.colorValue(oppColor));
  if (rules.winningLine(board, x, y, oppColor)) {
    rules.setStone(board, x, y, 0);
    return 500000;
  }
  const oppEval = evalPatterns(board, x, y, rules.colorValue(oppColor));
  rules.setStone(board, x, y, 0);

  score += myEval * 1.1 + oppEval;
  // Center preference
  score += 14 - (Math.abs(x - 7) + Math.abs(y - 7));
  return score;
}

function evalPatterns(board, x, y, val) {
  let total = 0;
  for (const [dx, dy] of DIRS) {
    let cnt = 1;
    let openEnds = 0;
    for (const dir of [-1, 1]) {
      let nx = x + dx * dir;
      let ny = y + dy * dir;
      while (rules.inside(nx, ny) && board[ny * 15 + nx] === val) {
        cnt++;
        nx += dx * dir;
        ny += dy * dir;
      }
      if (rules.inside(nx, ny) && board[ny * 15 + nx] === 0) openEnds++;
    }
    if (cnt >= 5) total += 100000;
    else if (cnt === 4 && openEnds === 2) total += 50000;
    else if (cnt === 4 && openEnds === 1) total += 8000;
    else if (cnt === 3 && openEnds === 2) total += 5000;
    else if (cnt === 3 && openEnds === 1) total += 600;
    else if (cnt === 2 && openEnds === 2) total += 300;
    else if (cnt === 2 && openEnds === 1) total += 50;
  }
  return total;
}

function pickBestMove(stones, myColor) {
  const board = rules.createBoard();
  for (const st of stones) {
    rules.setStone(board, st.x, st.y, rules.colorValue(st.c));
  }
  if (stones.length === 0) return { x: 7, y: 7 };

  let best = null;
  let bestScore = -1;
  for (let y = 0; y < 15; y++) {
    for (let x = 0; x < 15; x++) {
      if (!rules.isEmpty(board, x, y)) continue;
      // Only consider cells within distance 2 of an existing stone
      let near = false;
      for (const st of stones) {
        if (Math.abs(st.x - x) <= 2 && Math.abs(st.y - y) <= 2) {
          near = true;
          break;
        }
      }
      if (!near) continue;
      const sc = scoreCell(board, x, y, myColor);
      if (sc > bestScore) {
        bestScore = sc;
        best = { x, y };
      }
    }
  }
  return best || { x: 7, y: 7 };
}

const ws = new WebSocket(URL);
const HOLD_IF_AWAY = process.env.OMOK_HOLD_IF_AWAY === '1';
let myColor = null;
let lastMoveKey = '';
let moveTimer = null;
let idleTimer = null;
let oppTimeouts = 0;
let held = false;

function resetIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    console.log('IDLE_TIMEOUT');
    ws.close();
    process.exit(0);
  }, 180000);
}

ws.on('open', () => {
  console.log('WS_OPEN');
  ws.send(JSON.stringify({ t: 'join', room: ROOM, token: TOKEN }));
  resetIdle();
});

ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.t === 'joined') {
    myColor = msg.you;
    console.log('JOINED', msg.room, myColor);
  }
  if (msg.t === 'join_failed') {
    console.log('JOIN_FAILED', msg.code);
    process.exit(1);
  }
  if (msg.t === 'state') {
    resetIdle();
    if (msg.you) myColor = msg.you;
    if (msg.status === 'finished') {
      console.log('GAME_FINISHED', msg.winner, 'moves=' + msg.moveCount);
      setTimeout(() => {
        ws.send(JSON.stringify({ t: 'leave' }));
        ws.close();
        process.exit(0);
      }, 1500);
      return;
    }
    if (msg.status === 'playing' && msg.count === 2 && msg.turn === myColor) {
      const key = `${msg.moveCount}:${msg.turn}:${msg.stones.length}`;
      if (key === lastMoveKey) return;
      lastMoveKey = key;
      if (moveTimer) clearTimeout(moveTimer);
      const oppStones = msg.stones.filter((st) => st.c !== myColor).length;
      if (HOLD_IF_AWAY && oppStones === 0 && oppTimeouts >= 2) {
        if (!held) console.log('HOLD_OPPONENT_AWAY timeouts=' + oppTimeouts);
        held = true;
        return;
      }
      // Wait 900ms so it feels natural and still well within 9 seconds!
      moveTimer = setTimeout(() => {
        const mv = pickBestMove(msg.stones, myColor);
        console.log('PLAY_MOVE', myColor, mv.x, mv.y, 'moveCount=' + msg.moveCount);
        ws.send(JSON.stringify({ t: 'move', x: mv.x, y: mv.y }));
      }, 900);
    }
  }
  if (msg.t === 'notice') {
    console.log('NOTICE', msg.kind, JSON.stringify(msg.payload || {}));
    if (msg.kind === 'turn_timeout' && msg.payload && msg.payload.prevTurn !== myColor) oppTimeouts += 1;
    if (msg.kind === 'left' || msg.kind === 'expired') {
      console.log('OPPONENT_LEFT');
      ws.close();
      process.exit(0);
    }
  }
});

ws.on('error', (err) => {
  console.error('WS_ERR', err.message);
  process.exit(1);
});
