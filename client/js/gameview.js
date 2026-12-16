/* 오목당 — 대국 화면 (보드 · 차례 · 결과 시트 · 초대) */

import * as audio from './audio.js';
import { toast, ROOM_NAME, COLOR_NAME, setConnBadge } from './ui.js';

const EMPTY_STATE = {
  status: 'waiting',
  turn: 'black',
  stones: [],
  count: 0,
  winner: null,
  moveCount: 0,
  lastMove: null,
  winLine: [],
  rematch: { requestedBy: null },
  seats: { black: null, white: null }
};

export class GameView {
  constructor({ net, onLeave }) {
    this.net = net;
    this.onLeave = onLeave || function () {};

    this.screen = document.getElementById('screen-game');
    this.lobbyScreen = document.getElementById('screen-lobby');
    this.host = document.getElementById('board-host');
    this.hint = document.getElementById('board-hint');
    this.roomNameEl = document.getElementById('game-room');
    this.chipBlack = document.getElementById('chip-black');
    this.chipWhite = document.getElementById('chip-white');
    this.turnEl = document.getElementById('turn-text');
    this.timerEl = document.getElementById('turn-timer');
    this.badge = document.getElementById('conn-game');

    this.btnLeave = document.getElementById('btn-leave');
    this.btnView = document.getElementById('btn-view');
    this.btnInvite = document.getElementById('btn-invite');
    this.btnSound = document.getElementById('btn-sound');
    this.btnRematch = document.getElementById('btn-rematch');

    this.sheetEl = document.getElementById('sheet');
    this.sheetTitle = document.getElementById('sheet-title');
    this.sheetSub = document.getElementById('sheet-sub');
    this.sheetPrimary = document.getElementById('sheet-primary');
    this.sheetSecondary = document.getElementById('sheet-secondary');
    this.sheetAction = { primary: null, secondary: null };

    this.board = null;
    this.view3d = false;
    this.force2d = new URLSearchParams(window.location.search).get('fallback') === '1';
    this.state = null;
    this.room = null;
    this.me = null;
    this.serverOffset = 0;
    this.timerInterval = null;

    this.bind();
    this.updateSoundButton(audio.isMuted());
  }

  bind() {
    this.btnLeave.addEventListener('click', () => this.leave());
    this.btnView.addEventListener('click', () => this.toggleView());
    this.btnInvite.addEventListener('click', () => this.invite());
    this.btnSound.addEventListener('click', () => this.toggleSound());
    this.btnRematch.addEventListener('click', () => this.net.send({ t: 'rematch', action: 'request' }));
    this.badge.addEventListener('click', () => this.net.reconnectNow());

    this.sheetPrimary.addEventListener('click', () => {
      const action = this.sheetAction.primary;
      if (action === 'accept') this.net.send({ t: 'rematch', action: 'accept' });
      else if (action === 'request') this.net.send({ t: 'rematch', action: 'request' });
      else if (action === 'leave') this.leave();
    });
    this.sheetSecondary.addEventListener('click', () => {
      const action = this.sheetAction.secondary;
      if (action === 'decline') this.net.send({ t: 'rematch', action: 'decline' });
      else if (action === 'leave') this.leave();
    });
  }

  /* ── 열기 / 닫기 ─────────────────────────────────────────────── */
  async open(room, you) {
    this.room = room;
    this.me = you;
    this.state = null;
    this.roomNameEl.textContent = ROOM_NAME(room);
    this.hideSheet();
    this.lobbyScreen.hidden = true;
    this.screen.hidden = false;
    this.render();
    await this.ensureBoard();
  }

  close() {
    this.state = null;
    this.room = null;
    this.me = null;
    this.stopTimerLoop();
    this.hideSheet();
    if (this.hint) this.hint.hidden = true;
    this.screen.hidden = true;
  }

  /* ── 보드 ───────────────────────────────────────────────────── */
  async ensureBoard() {
    if (this.board) {
      this.board.resize();
      return;
    }
    const forced2d = this.force2d;
    this.host.classList.add('is-loading');
    try {
      if (forced2d) throw new Error('2D 강제');
      const mod = await import('./board3d.js');
      this.board = await mod.createBoard3D(this.host, {
        onPlace: (x, y) => this.tryPlace(x, y),
        onViewChange: (view) => this.updateViewButton(view)
      });
      this.view3d = true;
    } catch (err) {
      console.warn('[오목당] 3D 보드를 불러오지 못해 2D 판으로 대체합니다.', err);
      try {
        const mod2 = await import('./board2d.js');
        this.board = mod2.createBoard2D(this.host, { onPlace: (x, y) => this.tryPlace(x, y) });
        this.view3d = false;
        toast('3D 보드를 불러오지 못해 간단한 판으로 보여 드려요', 3200);
      } catch (err2) {
        console.error('[오목당] 보드를 만들지 못했습니다.', err2);
        toast('오목판을 그리지 못했어요 · 새로고침해 주세요', 4000);
      }
    } finally {
      this.host.classList.remove('is-loading');
    }
    if (this.board) {
      if (this.state) this.board.setState(this.state, this.me);
      this.updateViewButton(this.board.getView());
    }
  }

  updateViewButton(view) {
    if (!this.btnView) return;
    if (!this.view3d) {
      this.btnView.textContent = '2D 시점';
      this.btnView.disabled = true;
      return;
    }
    this.btnView.disabled = false;
    this.btnView.textContent = view === 'iso' ? '위에서 보기' : '입체 시점';
  }

  toggleView() {
    if (!this.board || !this.view3d) {
      toast('이 기기에서는 위에서 보는 시점만 쓸 수 있어요', 2200);
      return;
    }
    const next = this.board.getView() === 'iso' ? 'top' : 'iso';
    this.board.setView(next);
  }

  /* ── 상태 ───────────────────────────────────────────────────── */
  applyState(state) {
    const prev = this.state;
    this.state = state;
    if (state.you) this.me = state.you;
    if (typeof state.serverNow === 'number') {
      this.serverOffset = state.serverNow - Date.now();
    }

    const prevLast = prev && prev.lastMove;
    if (state.lastMove && (!prevLast || prevLast.x !== state.lastMove.x || prevLast.y !== state.lastMove.y)) {
      if (state.lastMove.c === this.me) audio.playMyStone();
      else audio.playOpponentStone();
    }
    if (state.status === 'finished' && prev && prev.status !== 'finished' && state.winner === this.me) {
      audio.playWin();
    }

    if (this.board) this.board.setState(state, this.me);
    this.render();
  }

  render() {
    const s = this.state || EMPTY_STATE;
    const me = this.me;

    this.setChip(this.chipBlack, 'black', s, me);
    this.setChip(this.chipWhite, 'white', s, me);

    let turnText;
    if (s.status === 'finished') {
      turnText = s.winner === 'draw' ? '무승부' : `${COLOR_NAME[s.winner]} 승`;
    } else if (s.status === 'waiting' || s.count < 2) {
      turnText = '상대를 기다리는 중';
    } else {
      turnText = s.turn === me ? '내 차례' : '상대 차례';
    }
    this.turnEl.textContent = turnText;
    this.turnEl.classList.toggle('is-mine', s.status === 'playing' && s.turn === me);
    this.syncTimerDisplay(s);

    if (this.hint) {
      const waiting = s.status === 'waiting' || s.count < 2;
      const emptyBoard = !s.stones || s.stones.length === 0;
      if (waiting) {
        this.hint.hidden = false;
        this.hint.textContent = '상대를 기다리는 중이에요 · 초대 링크를 보내 보세요';
      } else if (s.status === 'playing' && emptyBoard && s.turn === me) {
        this.hint.hidden = false;
        this.hint.textContent = '흑 선공 — 첫 수를 두세요';
      } else if (s.status === 'playing' && emptyBoard) {
        this.hint.hidden = false;
        this.hint.textContent = '상대가 첫 수를 두는 중…';
      } else {
        this.hint.hidden = true;
      }
    }

    this.updateSheet(s, me);
  }

  syncTimerDisplay(s) {
    if (!this.timerEl) return;
    if (!s || s.status !== 'playing' || s.count < 2 || !s.turnDeadline) {
      this.timerEl.hidden = true;
      this.timerEl.classList.remove('is-urgent');
      this.stopTimerLoop();
      return;
    }
    this.timerEl.hidden = false;
    this.renderTimerTick();
    if (!this.timerInterval) {
      this.timerInterval = setInterval(() => this.renderTimerTick(), 200);
    }
  }

  renderTimerTick() {
    if (!this.timerEl || !this.state || !this.state.turnDeadline) return;
    const msLeft = this.state.turnDeadline - (Date.now() + this.serverOffset);
    const secLeft = Math.max(0, Math.min(9, Math.ceil(msLeft / 1000)));
    this.timerEl.textContent = `${secLeft}초`;
    this.timerEl.classList.toggle('is-urgent', secLeft <= 3);
  }

  stopTimerLoop() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.timerEl) {
      this.timerEl.hidden = true;
      this.timerEl.classList.remove('is-urgent');
    }
  }

  setChip(node, color, s, me) {
    if (!node) return;
    const seat = s.seats ? s.seats[color] : null;
    const present = !!seat;
    const connected = seat ? seat.connected !== false : false;
    node.classList.toggle('is-me', me === color);
    node.classList.toggle('is-turn', s.status === 'playing' && s.turn === color);
    node.classList.toggle('is-away', present && !connected);
    node.style.opacity = present || s.count === 0 ? '' : '.5';
    const em = node.querySelector('em');
    if (em) {
      if (present && !connected) em.textContent = '연결 끊김';
      else em.textContent = me === color ? '나' : '';
    }
  }

  updateSheet(s, me) {
    const requestedBy = (s.rematch && s.rematch.requestedBy) || null;

    if (requestedBy && requestedBy !== me) {
      this.sheetEl.hidden = false;
      this.sheetTitle.className = 'sheet-title';
      this.sheetTitle.textContent = '상대가 새 대국을 요청했어요';
      this.sheetSub.textContent = s.winner
        ? `직전 대국 · ${this.resultLabel(s)}`
        : '수락하면 흑/백을 바꿔 새로 시작해요';
      this.sheetPrimary.textContent = '수락';
      this.sheetSecondary.textContent = '거절';
      this.sheetAction = { primary: 'accept', secondary: 'decline' };
      return;
    }

    if (s.status === 'finished') {
      const draw = s.winner === 'draw';
      const win = s.winner === me;
      this.sheetEl.hidden = false;
      this.sheetTitle.className = 'sheet-title ' + (draw ? '' : win ? 'is-win' : 'is-lose');
      this.sheetTitle.textContent = draw ? '무승부' : win ? '승리!' : '패배';
      const waitingAccept = requestedBy === me ? ' · 상대 수락을 기다리는 중…' : '';
      this.sheetSub.textContent = `${this.resultLabel(s)}${waitingAccept}`;
      this.sheetPrimary.textContent = requestedBy === me ? '요청 취소' : '새 대국';
      this.sheetSecondary.textContent = '로비로';
      this.sheetAction = { primary: 'request', secondary: 'leave' };
      return;
    }

    this.hideSheet();
  }

  resultLabel(s) {
    if (s.winner === 'draw') return '225수 무승부';
    const who = s.winner === 'black' ? '흑' : '백';
    return `${who} 승 · ${s.moveCount}수`;
  }

  hideSheet() {
    if (this.sheetEl) this.sheetEl.hidden = true;
    this.sheetAction = { primary: null, secondary: null };
  }

  /* ── 착수 ───────────────────────────────────────────────────── */
  tryPlace(x, y) {
    const s = this.state;
    audio.primeAudio();
    if (!s) return;
    if (s.status === 'finished') {
      toast('대국이 끝났어요 · 새 대국을 눌러 주세요', 2200);
      audio.playInvalid();
      return;
    }
    if (s.status !== 'playing' || s.count < 2) {
      toast('상대를 기다리는 중이에요', 2000);
      audio.playInvalid();
      return;
    }
    if (s.turn !== this.me) {
      toast('상대 차례예요', 1800);
      audio.playInvalid();
      return;
    }
    if (s.stones.some((st) => st.x === x && st.y === y)) {
      audio.playInvalid();
      return;
    }
    this.net.send({ t: 'move', x, y });
  }

  /* ── 초대 ───────────────────────────────────────────────────── */
  async invite() {
    const url = new URL(window.location.href);
    url.search = '?room=' + this.room;
    url.hash = '';
    const roomLabel = ROOM_NAME(this.room);
    const shareData = {
      title: '오목당',
      text: `${roomLabel}에서 한 판 어때요?`,
      url: url.href
    };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url.href);
      toast(`${roomLabel} 초대 링크를 복사했어요`, 2600);
      return;
    } catch (err) { /* 아래 fallback */ }
    if (legacyCopy(url.href)) toast(`${roomLabel} 초대 링크를 복사했어요`, 2600);
    else toast(`이 링크를 보내 주세요 · ${url.href}`, 5200);
  }

  /* ── 소리 · 연결 ────────────────────────────────────────────── */
  toggleSound() {
    const muted = audio.toggleMuted();
    this.updateSoundButton(muted);
    toast(muted ? '소리를 껐어요' : '소리를 켰어요', 1400);
  }

  updateSoundButton(muted) {
    if (!this.btnSound) return;
    this.btnSound.textContent = muted ? '🔇' : '🔊';
    this.btnSound.setAttribute('aria-label', muted ? '소리 켜기' : '소리 끄기');
  }

  setConn(status) {
    setConnBadge(this.badge, status);
  }

  leave() {
    if (this.net.isOpen) this.net.send({ t: 'leave' });
    this.onLeave();
  }
}

function legacyCopy(text) {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch (err) {
    return false;
  }
}
