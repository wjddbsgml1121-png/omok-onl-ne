/* 오목당 — 로비 (3개 대국방 카드) */

import { drawMiniBoard } from './miniboard.js';
import { setConnBadge, ROOM_NAME } from './ui.js';

const STATUS_LABEL = {
  empty: '방 만들기',
  waiting: '참여하기',
  playing: '대국 중'
};

export class Lobby {
  constructor({ roomCount = 3, onJoin, onRetry }) {
    this.onJoin = onJoin || function () {};
    this.onRetry = onRetry || function () {};
    this.host = document.getElementById('rooms');
    this.badge = document.getElementById('conn-lobby');
    this.cards = new Map();
    this.build(roomCount);
    if (this.badge) {
      this.badge.addEventListener('click', () => this.onRetry());
    }
    window.addEventListener('resize', () => this.redrawAll());
  }

  build(count) {
    if (!this.host) return;
    this.host.innerHTML = '';
    for (let id = 1; id <= count; id++) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'room-card';
      card.dataset.room = String(id);
      card.dataset.status = 'empty';
      card.innerHTML = [
        `<span class="room-label">${ROOM_NAME(id)}</span>`,
        '<span class="mini"><canvas></canvas></span>',
        '<span class="room-action">',
        '<span class="act-label">방 만들기</span>',
        '<span class="act-count">0 / 2</span>',
        '</span>'
      ].join('');
      card.addEventListener('click', () => this.onJoin(id));
      this.host.appendChild(card);
      this.cards.set(id, {
        card,
        canvas: card.querySelector('canvas'),
        label: card.querySelector('.act-label'),
        count: card.querySelector('.act-count'),
        signature: null,
        width: 0
      });
    }
  }

  setConn(status) {
    setConnBadge(this.badge, status);
  }

  update(rooms) {
    if (!Array.isArray(rooms)) return;
    this.last = rooms;
    rooms.forEach((room) => {
      const entry = this.cards.get(room.id);
      if (!entry) return;
      const status = room.status || (room.count >= 2 ? 'playing' : room.count === 1 ? 'waiting' : 'empty');
      const label = STATUS_LABEL[status] || STATUS_LABEL.empty;

      entry.card.dataset.status = status;
      entry.label.textContent = label;
      entry.count.textContent = `${room.count} / 2`;
      entry.card.setAttribute('aria-label', `${ROOM_NAME(room.id)} · ${label} · ${room.count}/2`);
      entry.card.title = `${ROOM_NAME(room.id)} · ${label} · ${room.count}/2`;

      const stones = room.stones || [];
      const signature = stones.map((s) => `${s.x},${s.y},${s.c[0]}`).join('|');
      const width = entry.canvas.clientWidth;
      if (signature !== entry.signature || width !== entry.width) {
        entry.signature = signature;
        entry.width = width;
        drawMiniBoard(entry.canvas, stones);
      }
    });
  }

  redrawAll() {
    this.cards.forEach((entry) => {
      entry.width = 0;
      entry.signature = null;
    });
    if (this.last) {
      this.update(this.last);
      return;
    }
    // 아직 방 정보가 없으면 빈 판이라도 크기에 맞춰 그려 둔다
    this.cards.forEach((entry) => {
      if (entry.canvas.clientWidth) drawMiniBoard(entry.canvas, []);
    });
  }

  show() {
    document.getElementById('screen-lobby').hidden = false;
    document.getElementById('screen-game').hidden = true;
    this.redrawAll();
  }

  hide() {
    document.getElementById('screen-lobby').hidden = true;
  }
}
