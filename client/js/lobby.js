/* 오목당 v2 — 로비 (대국방 3개 · 3D 판 실시간 반영) */

import { setConnBadge, ROOM_NAME } from './ui.js';

/* 로비 판이 비어 있을 때 보여 주는 기본 배치 — build.py(Blender) Lobby 씬과 같은 수순 */
const ATTRACT_STONES = (() => {
  const layout = [[0, 0], [1, 1], [-1, 1], [2, 0], [-2, 2], [3, -1], [4, -2], [-3, 3],
    [0, -2], [-1, -1], [-2, -2], [1, -3], [-3, -2], [2, 2]];
  return layout.map(([i, j], k) => ({ x: i + 7, y: 7 - j, c: k % 2 ? 'white' : 'black' }));
})();

const DISPLAY = {
  empty: { label: '빈 방', cta: '방 만들기' },
  waiting: { label: '대기 중', cta: '참가하기' },
  playing: { label: '대국 중', cta: '관전하기' }
};

export class Lobby {
  constructor({ roomCount = 3, onJoin, onRetry }) {
    this.onJoin = onJoin || function () {};
    this.onRetry = onRetry || function () {};
    this.host = document.getElementById('rooms');
    this.badge = document.getElementById('conn-lobby');
    this.stage = document.getElementById('lobby-stage');
    this.screen = document.getElementById('screen-lobby');
    this.cards = new Map();
    this.board = null;
    this.boardLoading = null;
    this.last = null;
    this.build(roomCount);
    if (this.badge) this.badge.addEventListener('click', () => this.onRetry());
    this.ensureBoard();
  }

  /* 로비 3D 판 — Three.js 는 천천히 불러온다(로비 글자는 먼저 보이게) */
  ensureBoard() {
    if (this.board || this.boardLoading) return this.boardLoading;
    if (new URLSearchParams(window.location.search).get('fallback') === '1') return null;
    this.stage.classList.add('is-loading');
    this.boardLoading = import('./board3d.js')
      .then((mod) => mod.createLobbyBoard3D(this.stage))
      .then((board) => {
        this.board = board;
        this.stage.classList.remove('is-loading');
        if (this.last) this.syncBoard(this.last);
      })
      .catch((err) => {
        console.warn('[오목당] 로비 3D 판을 불러오지 못했습니다.', err);
        this.stage.classList.remove('is-loading');
      });
    return this.boardLoading;
  }

  build(count) {
    if (!this.host) return;
    this.host.innerHTML = '';
    for (let id = 1; id <= count; id++) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'room-row';
      row.dataset.room = String(id);
      row.dataset.status = 'empty';
      row.innerHTML = [
        `<span class="no">${String(id).padStart(2, '0')}</span>`,
        '<span class="info">',
        `<span class="name">${ROOM_NAME(id)}</span>`,
        '<span class="status"><span class="st-label">빈 방</span><span class="st-count">0 / 2</span></span>',
        '</span>',
        '<span class="cta">방 만들기</span>'
      ].join('');
      row.addEventListener('click', () => this.onJoin(id));
      this.host.appendChild(row);
      this.cards.set(id, {
        row,
        label: row.querySelector('.st-label'),
        count: row.querySelector('.st-count'),
        cta: row.querySelector('.cta')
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
      const n = Number(room.count) || 0;
      const status = n >= 2 ? 'playing' : n === 1 ? 'waiting' : 'empty';
      const info = DISPLAY[status];
      const name = room.name || ROOM_NAME(room.id);

      entry.row.dataset.status = status;
      entry.label.textContent = info.label;
      entry.count.textContent = `${n} / 2`;
      entry.cta.textContent = info.cta;
      entry.row.setAttribute('aria-label', `${name} · ${info.label} ${n}/2 · ${info.cta}`);
    });
    this.syncBoard(rooms);
  }

  /* 가장 활발한 방(돌이 가장 많은 방)의 판을 로비 3D 판에 비춘다 */
  syncBoard(rooms) {
    if (!this.board) return;
    let active = null;
    rooms.forEach((room) => {
      const stones = room.stones || [];
      if (!stones.length) return;
      if (!active || stones.length > (active.stones || []).length) active = room;
    });
    if (active) {
      this.board.setStones(active.stones || [], null);
    } else {
      this.board.setStones(ATTRACT_STONES, null);
    }
  }

  show() {
    this.screen.hidden = false;
    document.getElementById('screen-game').hidden = true;
    if (this.board) this.board.resize();
    if (this.last) this.syncBoard(this.last);
  }

  hide() {
    this.screen.hidden = true;
  }
}
