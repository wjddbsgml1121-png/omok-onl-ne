/*
 * 오목당 — 2D 대체 오목판
 *  WebGL/Three.js를 쓸 수 없을 때(구형 기기·CDN 차단·?fallback=1) 같은 조작으로 둘 수 있는 판.
 *  공개 API는 board3d.js 와 동일하다.
 */

const SIZE = 15;

export function createBoard2D(host, options = {}) {
  const onPlace = options.onPlace || function () {};

  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  let state = { stones: [], lastMove: null, winLine: [], status: 'waiting', turn: 'black', you: null };
  let geometry = { side: 0, margin: 0, cell: 0, ox: 0, oy: 0 };
  let hover = null;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function layout() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    const side = Math.min(w, h) * 0.98;
    const margin = side * 0.055;
    geometry = {
      side,
      margin,
      cell: (side - margin * 2) / (SIZE - 1),
      ox: (w - side) / 2,
      oy: (h - side) / 2
    };
    draw();
  }

  function toScreen(x, y) {
    return {
      x: geometry.ox + geometry.margin + x * geometry.cell,
      y: geometry.oy + geometry.margin + y * geometry.cell
    };
  }

  function draw() {
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const { side, margin, cell, ox, oy } = geometry;

    // 판 그림자
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.5)';
    ctx.shadowBlur = side * 0.03;
    ctx.shadowOffsetY = side * 0.012;
    ctx.fillStyle = '#241208';
    roundRect(ox + side * 0.012, oy + side * 0.02, side * 0.976, side * 0.976, side * 0.012);
    ctx.fill();
    ctx.restore();

    // 금색 테두리
    ctx.fillStyle = '#c99646';
    roundRect(ox + side * 0.006, oy + side * 0.008, side * 0.988, side * 0.984, side * 0.01);
    ctx.fill();

    // 나무판
    const wood = ctx.createLinearGradient(ox, oy, ox + side, oy + side);
    wood.addColorStop(0, '#f0d3a7');
    wood.addColorStop(0.5, '#e6c294');
    wood.addColorStop(1, '#d5aa7a');
    ctx.fillStyle = wood;
    ctx.fillRect(ox + side * 0.014, oy + side * 0.016, side * 0.972, side * 0.966);

    // 결
    ctx.save();
    for (let i = 0; i < 26; i++) {
      const y = oy + side * 0.016 + (i + 0.5) * (side * 0.966) / 26;
      ctx.strokeStyle = i % 2 ? 'rgba(160,120,74,.10)' : 'rgba(255,242,216,.12)';
      ctx.lineWidth = side * 0.006;
      ctx.beginPath();
      ctx.moveTo(ox + side * 0.014, y);
      for (let gx = 0; gx <= 8; gx++) {
        ctx.lineTo(ox + side * 0.014 + (gx / 8) * side * 0.972, y + Math.sin(gx * 0.9 + i) * side * 0.0035);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 격자
    ctx.strokeStyle = 'rgba(74,44,26,.82)';
    ctx.lineWidth = Math.max(1, side * 0.0035);
    for (let i = 0; i < SIZE; i++) {
      const a = toScreen(i, 0);
      const b = toScreen(i, SIZE - 1);
      const c = toScreen(0, i);
      const d = toScreen(SIZE - 1, i);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
      if (i === 0 || i === SIZE - 1) {
        ctx.save();
        ctx.lineWidth = Math.max(1.4, side * 0.005);
        ctx.strokeRect(geometry.ox + margin, geometry.oy + margin, cell * (SIZE - 1), cell * (SIZE - 1));
        ctx.restore();
      }
    }

    // 화점
    ctx.fillStyle = 'rgba(60,36,19,.9)';
    [[0, 0], [-4, -4], [4, -4], [-4, 4], [4, 4]].forEach(([dx, dy]) => {
      const p = toScreen(7 + dx, 7 + dy);
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.6, cell * 0.11), 0, Math.PI * 2); ctx.fill();
    });

    // 고스트
    if (hover && state.status === 'playing' && state.turn === state.you) {
      const occupied = state.stones.some((s) => s.x === hover.x && s.y === hover.y);
      if (!occupied) {
        const p = toScreen(hover.x, hover.y);
        ctx.save();
        ctx.globalAlpha = 0.35;
        drawStone(p.x, p.y, state.you === 'white' ? 'white' : 'black', cell);
        ctx.restore();
      }
    }

    // 돌
    state.stones.forEach((s) => {
      const p = toScreen(s.x, s.y);
      drawStone(p.x, p.y, s.c, cell);
    });

    // 마지막 돌
    if (state.lastMove) {
      const p = toScreen(state.lastMove.x, state.lastMove.y);
      ctx.fillStyle = '#ff5533';
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(2, cell * 0.11), 0, Math.PI * 2); ctx.fill();
    }

    // 승리 줄
    if (state.winLine && state.winLine.length) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,208,120,.95)';
      ctx.lineWidth = Math.max(2, cell * 0.12);
      state.winLine.forEach((c) => {
        const p = toScreen(c.x, c.y);
        ctx.beginPath(); ctx.arc(p.x, p.y, cell * 0.46, 0, Math.PI * 2); ctx.stroke();
      });
      ctx.restore();
    }
  }

  function drawStone(x, y, color, cell) {
    const r = cell * 0.46;
    ctx.save();
    ctx.shadowColor = 'rgba(40,24,10,.45)';
    ctx.shadowBlur = r * 0.5;
    ctx.shadowOffsetY = r * 0.22;
    const grad = ctx.createRadialGradient(x - r * 0.34, y - r * 0.4, r * 0.1, x, y, r);
    if (color === 'white') {
      grad.addColorStop(0, '#fffdf6');
      grad.addColorStop(0.55, '#f3ecdb');
      grad.addColorStop(1, '#cabda8');
    } else {
      grad.addColorStop(0, '#7c8794');
      grad.addColorStop(0.45, '#39434d');
      grad.addColorStop(1, '#080d12');
    }
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function cellFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const gx = Math.round((x - geometry.ox - geometry.margin) / geometry.cell);
    const gy = Math.round((y - geometry.oy - geometry.margin) / geometry.cell);
    if (gx < 0 || gx >= SIZE || gy < 0 || gy >= SIZE) return null;
    return { x: gx, y: gy };
  }

  let downPoint = null;
  canvas.addEventListener('pointerdown', (e) => { downPoint = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointermove', (e) => {
    const cell = cellFromEvent(e);
    if (!cell || !hover || cell.x !== hover.x || cell.y !== hover.y) {
      hover = cell;
      draw();
    }
  });
  canvas.addEventListener('pointerleave', () => { hover = null; draw(); });
  canvas.addEventListener('pointerup', (e) => {
    if (!downPoint) return;
    const moved = Math.hypot(e.clientX - downPoint.x, e.clientY - downPoint.y);
    downPoint = null;
    if (moved > 14) return;
    const cell = cellFromEvent(e);
    if (cell) onPlace(cell.x, cell.y);
  });

  const ro = new ResizeObserver(() => layout());
  ro.observe(host);
  layout();

  return {
    kind: '2d',
    setState(next, you) {
      state = {
        stones: next.stones || [],
        lastMove: next.lastMove || null,
        winLine: next.winLine || [],
        status: next.status,
        turn: next.turn,
        you: you || next.you || null
      };
      draw();
    },
    setView() { /* 2D는 위에서 보는 시점 하나 */ },
    getView() { return 'top'; },
    resize: layout,
    destroy() {
      ro.disconnect();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
  };
}
