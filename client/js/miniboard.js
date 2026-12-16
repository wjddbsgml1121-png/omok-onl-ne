/* 오목당 — 로비 카드 안의 미니 오목판 (실시간 돌 반영) */

const SIZE = 15;

export function drawMiniBoard(canvas, stones) {
  const cssWidth = canvas.clientWidth;
  if (!cssWidth) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const px = Math.max(80, Math.round(cssWidth * dpr));
  if (canvas.width !== px || canvas.height !== px) {
    canvas.width = px;
    canvas.height = px;
  }
  const g = canvas.getContext('2d');
  const S = canvas.width;
  g.clearRect(0, 0, S, S);

  // 나무 바탕
  const wood = g.createLinearGradient(0, 0, S, S);
  wood.addColorStop(0, '#ddc7a9');
  wood.addColorStop(0.45, '#d1ba9b');
  wood.addColorStop(1, '#c4ab89');
  g.fillStyle = wood;
  g.fillRect(0, 0, S, S);

  // 결 (매번 같은 무늬 — 다시 그려도 흔들리지 않게 사인 곡선 사용)
  g.save();
  for (let i = 0; i < 18; i++) {
    const y = ((i + 0.5) / 18) * S;
    g.strokeStyle = i % 2 ? 'rgba(150,116,78,.07)' : 'rgba(255,246,226,.07)';
    g.lineWidth = S * 0.005;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= S; x += S / 8) {
      g.lineTo(x, y + Math.sin((x / S) * 5.2 + i) * S * 0.004);
    }
    g.stroke();
  }
  g.restore();

  const margin = S * 0.055;
  const cell = (S - margin * 2) / (SIZE - 1);

  // 격자
  g.strokeStyle = 'rgba(96, 70, 46, .36)';
  g.lineWidth = Math.max(1, S * 0.0026);
  for (let i = 0; i < SIZE; i++) {
    const p = margin + i * cell;
    g.beginPath();
    g.moveTo(p, margin);
    g.lineTo(p, S - margin);
    g.stroke();
    g.beginPath();
    g.moveTo(margin, p);
    g.lineTo(S - margin, p);
    g.stroke();
  }
  // 바깥 테두리
  g.lineWidth = Math.max(1.1, S * 0.0044);
  g.strokeRect(margin, margin, cell * (SIZE - 1), cell * (SIZE - 1));

  // 화점
  g.fillStyle = 'rgba(70, 44, 22, .85)';
  [[0, 0], [-4, -4], [4, -4], [-4, 4], [4, 4]].forEach(([dx, dy]) => {
    g.beginPath();
    g.arc(margin + (7 + dx) * cell, margin + (7 + dy) * cell, Math.max(1, cell * 0.1), 0, Math.PI * 2);
    g.fill();
  });

  // 돌
  const r = cell * 0.52;
  (stones || []).forEach((stone) => {
    const x = margin + stone.x * cell;
    const y = margin + stone.y * cell;
    g.save();
    g.fillStyle = 'rgba(66, 42, 18, .26)';
    g.beginPath();
    g.arc(x + r * 0.1, y + r * 0.16, r * 0.98, 0, Math.PI * 2);
    g.fill();
    g.restore();

    const grad = g.createRadialGradient(x - r * 0.34, y - r * 0.4, r * 0.08, x, y, r);
    if (stone.c === 'white') {
      grad.addColorStop(0, '#fffdf6');
      grad.addColorStop(0.55, '#f3ecdb');
      grad.addColorStop(1, '#c6b9a4');
    } else {
      grad.addColorStop(0, '#7d8894');
      grad.addColorStop(0.42, '#3a444e');
      grad.addColorStop(1, '#0a1015');
    }
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  });
}
