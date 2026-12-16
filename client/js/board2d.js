/*
 * 오목당 v2 — 2D 대체 오목판
 *  WebGL/Three.js를 쓸 수 없을 때(구형 기기·CDN 차단·?fallback=1) 같은 조작으로 둘 수 있는 판.
 *  v2 디자인(단풍나무 판 · 먹빛 격자 · 빨간 마지막 수 점 #d90b03)을 그대로 따른다.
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
    const side = Math.min(w, h);
    // build.py: 판 364 안에서 격자 여백 21, 칸 23
    const margin = side * (21 / 364);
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

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw() {
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const { side, margin, cell, ox, oy } = geometry;
    const r = side * (4 / 364);

    // 판 그림자
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.5)';
    ctx.shadowBlur = side * 0.03;
    ctx.shadowOffsetY = side * 0.012;
    ctx.fillStyle = '#2a1508';
    roundRect(ox, oy, side, side, r);
    ctx.fill();
    ctx.restore();

    // 놋쇠 띠 (얇게)
    ctx.fillStyle = '#e79a33';
    roundRect(ox + side * 0.002, oy + side * 0.002, side * 0.996, side * 0.996, r);
    ctx.fill();

    // 단풍나무 윗판
    const wood = ctx.createLinearGradient(ox, oy, ox, oy + side);
    wood.addColorStop(0, '#f6c891');
    wood.addColorStop(0.55, '#e8b57f');
    wood.addColorStop(1, '#d29e69');
    ctx.fillStyle = wood;
    roundRect(ox + side * 0.006, oy + side * 0.006, side * 0.988, side * 0.988, r);
    ctx.fill();

    // 가로 결
    ctx.save();
    roundRect(ox + side * 0.006, oy + side * 0.006, side * 0.988, side * 0.988, r);
    ctx.clip();
    for (let i = 0; i < 90; i++) {
      const y = oy + ((i + 0.5) / 90) * side;
      const light = i % 3 === 0;
      ctx.strokeStyle = light ? 'rgba(255, 224, 178, .18)' : 'rgba(150, 96, 48, .13)';
      ctx.lineWidth = Math.max(0.6, side * 0.0022);
      ctx.beginPath();
      for (let k = 0; k <= 12; k++) {
        const x = ox + (k / 12) * side;
        const yy = y + Math.sin(k * 0.7 + i * 0.9) * side * 0.0028;
        if (k === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 격자
    ctx.strokeStyle = 'rgba(62, 36, 20, .86)';
    ctx.lineWidth = Math.max(0.8, side * (0.8 / 364));
    for (let i = 0; i < SIZE; i++) {
      const a = toScreen(i, 0);
      const b = toScreen(i, SIZE - 1);
      const c = toScreen(0, i);
      const d = toScreen(SIZE - 1, i);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
    }
    // 바깥 테두리 굵게
    ctx.lineWidth = Math.max(1.2, side * (1.25 / 364));
    ctx.strokeRect(ox + margin, oy + margin, cell * (SIZE - 1), cell * (SIZE - 1));

    // 화점
    ctx.fillStyle = 'rgba(52, 30, 15, .92)';
    [[0, 0], [-4, -4], [4, -4], [-4, 4], [4, 4]].forEach(([dx, dy]) => {
      const p = toScreen(7 + dx, 7 + dy);
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.8, cell * 0.13), 0, Math.PI * 2); ctx.fill();
    });

    // 고스트
    if (hover && state.status === 'playing' && state.turn === state.you && state.you !== 'spectator') {
      const occupied = state.stones.some((s) => s.x === hover.x && s.y === hover.y);
      if (!occupied) {
        const p = toScreen(hover.x, hover.y);
        ctx.save();
        ctx.globalAlpha = 0.36;
        drawStone(p.x, p.y, state.you === 'white' ? 'white' : 'black', cell);
        ctx.restore();
      }
    }

    // 돌
    state.stones.forEach((s) => {
      const p = toScreen(s.x, s.y);
      drawStone(p.x, p.y, s.c, cell);
    });

    // 마지막 돌 빨간 점 (#d90b03)
    if (state.lastMove) {
      const p = toScreen(state.lastMove.x, state.lastMove.y);
      ctx.fillStyle = '#d90b03';
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.8, cell * 0.148), 0, Math.PI * 2); ctx.fill();
    }

    // 승리 줄
    if (state.winLine && state.winLine.length) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 203, 144, .95)';
      ctx.lineWidth = Math.max(2, cell * 0.12);
      state.winLine.forEach((c) => {
        const p = toScreen(c.x, c.y);
        ctx.beginPath(); ctx.arc(p.x, p.y, cell * 0.5, 0, Math.PI * 2); ctx.stroke();
      });
      ctx.restore();
    }
  }

  function drawStone(x, y, color, cell) {
    const r = cell * (10.9 / 23);
    ctx.save();
    ctx.shadowColor = 'rgba(30,16,6,.5)';
    ctx.shadowBlur = r * 0.45;
    ctx.shadowOffsetY = r * 0.2;
    const grad = ctx.createRadialGradient(x - r * 0.34, y - r * 0.38, r * 0.08, x, y, r);
    if (color === 'white') {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.42, '#f3f0e8');
      grad.addColorStop(0.8, '#d9d4cb');
      grad.addColorStop(1, '#b9b2a8');
    } else {
      grad.addColorStop(0, '#8b96a3');
      grad.addColorStop(0.22, '#4b5561');
      grad.addColorStop(0.55, '#222a34');
      grad.addColorStop(1, '#060a0f');
    }
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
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
    projectCell(x, y) {
      const rect = canvas.getBoundingClientRect();
      const p = toScreen(x, y);
      return { x: rect.left + p.x, y: rect.top + p.y };
    },
    destroy() {
      ro.disconnect();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
  };
}
