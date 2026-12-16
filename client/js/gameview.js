/* 오목당 v2 — 대국 화면 (Match.png: 상대·나 카드, 3D 판, 무르기 · 채팅 · 기권) */

import * as audio from './audio.js';
import { toast, ROOM_NAME, COLOR_NAME, COLOR_STONE, otherColor, setConnBadge } from './ui.js';

const EMPTY_STATE = {
  status: 'waiting',
  count: 0,
  turn: 'black',
  stones: [],
  winner: null,
  finishReason: null,
  moveCount: 0,
  lastMove: null,
  winLine: [],
  undoRequest: null,
  chat: [],
  rematch: { requestedBy: null },
  seats: { black: null, white: null },
  names: { black: '', white: '' }
};

const CHAT_MAX = 120;

export class GameView {
  constructor({ net, onLeave }) {
    this.net = net;
    this.onLeave = onLeave || function () {};

    this.screen = document.getElementById('screen-game');
    this.lobbyScreen = document.getElementById('screen-lobby');
    this.host = document.getElementById('board-host');
    this.roomTitleEl = document.getElementById('game-room');
    this.badge = document.getElementById('conn-lobby');

    this.btnLeave = document.getElementById('btn-leave');
    this.btnMenu = document.getElementById('btn-menu');
    this.menuPop = document.getElementById('menu-pop');
    this.menuInvite = document.getElementById('menu-invite');
    this.menuView = document.getElementById('menu-view');
    this.menuSound = document.getElementById('menu-sound');

    this.oppStone = document.getElementById('opp-stone');
    this.oppName = document.getElementById('opp-name');
    this.oppColor = document.getElementById('opp-color');
    this.oppTimer = document.getElementById('opp-timer');
    this.meStone = document.getElementById('me-stone');
    this.meName = document.getElementById('me-name');
    this.meColor = document.getElementById('me-color');
    this.meTimer = document.getElementById('me-timer');
    this.turnEl = document.getElementById('turn-text');

    this.btnUndo = document.getElementById('btn-undo');
    this.btnChat = document.getElementById('btn-chat');
    this.btnResign = document.getElementById('btn-resign');
    this.chatDot = document.getElementById('chat-dot');

    this.chatDrawer = document.getElementById('chat-drawer');
    this.chatList = document.getElementById('chat-list');
    this.chatForm = document.getElementById('chat-form');
    this.chatInput = document.getElementById('chat-input');
    this.chatClose = document.getElementById('chat-close');

    this.overlay = document.getElementById('overlay');
    this.dialogTitle = document.getElementById('dialog-title');
    this.dialogSub = document.getElementById('dialog-sub');
    this.dialogPrimary = document.getElementById('dialog-primary');
    this.dialogSecondary = document.getElementById('dialog-secondary');
    this.dialogHandlers = { primary: null, secondary: null };

    this.board = null;
    this.view3d = false;
    this.force2d = new URLSearchParams(window.location.search).get('fallback') === '1';
    this.state = null;
    this.room = null;
    this.me = null;
    this.serverOffset = 0;
    this.timerInterval = null;

    this.chatMessages = [];
    this.chatOpen = false;
    this.unread = 0;
    this.confirmResign = false;
    this.dialogKey = null;

    this.bind();
    this.updateSoundLabel(audio.isMuted());
  }

  bind() {
    this.btnLeave.addEventListener('click', () => this.leave());
    this.btnMenu.addEventListener('click', (e) => { e.stopPropagation(); this.toggleMenu(); });
    this.menuInvite.addEventListener('click', () => { this.closeMenu(); this.invite(); });
    this.menuView.addEventListener('click', () => { this.closeMenu(); this.toggleView(); });
    this.menuSound.addEventListener('click', () => { this.toggleSound(); this.updateSoundLabel(audio.isMuted()); });

    document.addEventListener('pointerdown', (e) => {
      if (this.menuPop.hidden) return;
      if (e.target.closest && (e.target.closest('#menu-pop') || e.target.closest('#btn-menu'))) return;
      this.closeMenu();
    });

    this.btnUndo.addEventListener('click', () => this.requestUndo());
    this.btnResign.addEventListener('click', () => {
      if (!this.canAct()) return;
      this.confirmResign = true;
      this.renderDialog();
    });
    this.btnChat.addEventListener('click', () => this.toggleChat());
    this.chatClose.addEventListener('click', () => this.closeChat());
    this.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.sendChat();
    });

    this.dialogPrimary.addEventListener('click', () => {
      const fn = this.dialogHandlers.primary;
      if (fn) fn();
    });
    this.dialogSecondary.addEventListener('click', () => {
      const fn = this.dialogHandlers.secondary;
      if (fn) fn();
    });
  }

  /* ── 열기 / 닫기 ─────────────────────────────────────────────── */
  async open(room, you) {
    this.room = room;
    this.me = you;
    this.state = null;
    this.chatMessages = [];
    this.unread = 0;
    this.chatOpen = false;
    this.confirmResign = false;
    this.closeMenu();
    this.chatDrawer.classList.remove('is-open');
    this.chatDrawer.setAttribute('aria-hidden', 'true');
    this.updateChatDot();
    this.renderChat();

    this.roomTitleEl.textContent = `${ROOM_NAME(room)} · 대국방 0${room}`;
    this.hideDialog();
    this.lobbyScreen.hidden = true;
    this.screen.hidden = false;
    this.render();
    await this.ensureBoard();
  }

  close() {
    this.state = null;
    this.room = null;
    this.me = null;
    this.confirmResign = false;
    this.stopTimerLoop();
    this.closeMenu();
    this.closeChat();
    this.hideDialog();
    this.screen.hidden = true;
  }

  /* ── 보드 ───────────────────────────────────────────────────── */
  async ensureBoard() {
    if (this.board) {
      this.board.resize();
      return;
    }
    this.host.classList.add('is-loading');
    try {
      if (this.force2d) throw new Error('2D 강제');
      const mod = await import('./board3d.js');
      this.board = await mod.createBoard3D(this.host, {
        onPlace: (x, y) => this.tryPlace(x, y),
        onViewChange: () => this.updateViewButton()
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
      this.updateViewButton();
    }
  }

  updateViewButton() {
    if (!this.menuView) return;
    if (!this.view3d) {
      this.menuView.textContent = '2D 시점';
      this.menuView.disabled = true;
      return;
    }
    this.menuView.disabled = false;
    const view = this.board ? this.board.getView() : 'top';
    this.menuView.textContent = view === 'top' ? '입체 시점' : '위에서 보기';
  }

  toggleView() {
    if (!this.board || !this.view3d) {
      toast('이 기기에서는 위에서 보는 시점만 쓸 수 있어요', 2200);
      return;
    }
    const next = this.board.getView() === 'top' ? 'iso' : 'top';
    this.board.setView(next);
    this.updateViewButton();
    toast(next === 'iso' ? '입체 시점으로 보여 드려요' : '위에서 보기', 1400);
  }

  toggleMenu() {
    const open = this.menuPop.hidden;
    this.menuPop.hidden = !open;
    this.btnMenu.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  closeMenu() {
    if (this.menuPop) this.menuPop.hidden = true;
    if (this.btnMenu) this.btnMenu.setAttribute('aria-expanded', 'false');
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
    if (state.lastMove && (!prevLast || prevLast.x !== state.lastMove.x || prevLast.y !== state.lastMove.y || prev.moveCount !== state.moveCount)) {
      // 새로 놓인 돌이 있으면 소리 (무르기로 되돌릴 때는 조용히)
      if (state.moveCount > (prev ? prev.moveCount : 0)) {
        if (state.lastMove.c === this.me) audio.playMyStone();
        else audio.playOpponentStone();
      }
    }
    if (state.status === 'finished' && prev && prev.status !== 'finished' && state.winner === this.me) {
      audio.playWin();
    }

    this.syncChatFromState(state);
    if (this.board) this.board.setState(state, this.me);
    this.render();
  }

  syncChatFromState(state) {
    const list = Array.isArray(state.chat) ? state.chat : [];
    if (!list.length) {
      if (this.chatMessages.length) {
        this.chatMessages = [];
        this.unread = 0;
        this.updateChatDot();
        this.renderChat();
      }
      return;
    }
    const byId = new Map(this.chatMessages.map((m) => [m.id, m]));
    let added = false;
    list.forEach((m) => {
      if (!byId.has(m.id)) { byId.set(m.id, m); added = true; }
    });
    if (added) {
      this.chatMessages = Array.from(byId.values()).sort((a, b) => a.id - b.id);
      this.renderChat();
    }
  }

  onChat(message) {
    if (!message || this.chatMessages.some((m) => m.id === message.id)) return;
    this.chatMessages.push(message);
    this.chatMessages.sort((a, b) => a.id - b.id);
    this.renderChat();
    if (!this.chatOpen && message.from !== this.me) {
      this.unread += 1;
      this.updateChatDot();
    }
  }

  /* ── 그리기 ─────────────────────────────────────────────────── */
  render() {
    const s = this.state || EMPTY_STATE;
    const me = this.me;
    const isSpec = me === 'spectator';

    let topColor, bottomColor;
    if (isSpec) { topColor = 'white'; bottomColor = 'black'; }
    else { topColor = me === 'white' ? 'black' : 'white'; bottomColor = me === 'white' ? 'white' : 'black'; }

    this.renderCard({
      stone: this.oppStone, nameEl: this.oppName, colorEl: this.oppColor, timerEl: this.oppTimer
    }, topColor, s, me, isSpec);
    this.renderCard({
      stone: this.meStone, nameEl: this.meName, colorEl: this.meColor, timerEl: this.meTimer
    }, bottomColor, s, me, isSpec);

    // 차례 배너
    let banner;
    if (isSpec) banner = '관전 중입니다';
    else if (s.status === 'finished') banner = '대국이 끝났습니다';
    else if (s.count < 2 || s.status === 'waiting' || !me) banner = '상대 입장 대기 중';
    else if (s.turn === me) banner = '내 차례입니다';
    else banner = '상대 차례입니다';
    this.turnEl.textContent = banner;

    // 행동 버튼
    const canPlay = !isSpec && !!me && s.status === 'playing' && s.count === 2;
    const pendingByMe = !!(s.undoRequest && s.undoRequest.by === me);
    const pendingOther = !!(s.undoRequest && s.undoRequest.by !== me);
    const needPop = s.turn === me ? 2 : 1;
    const canUndo = canPlay && !pendingOther && s.moveCount >= needPop;
    this.btnUndo.disabled = !canUndo && !pendingByMe;
    this.btnUndo.textContent = pendingByMe ? '무르기 요청 중' : '무르기';
    this.btnUndo.classList.toggle('is-pending', pendingByMe);
    this.btnResign.disabled = !canPlay;

    this.syncTimerDisplay(s);

    if (this.confirmResign && s.status !== 'playing') {
      this.confirmResign = false;
    }
    this.renderDialog();
  }

  renderCard(els, color, s, me, isSpec) {
    if (!els.stone) return;
    const seat = s.seats ? s.seats[color] : null;
    const present = !!seat;
    const connected = seat ? seat.connected !== false : false;
    const isMeCard = !isSpec && color === me;

    els.stone.classList.toggle('stone-badge--white', color === 'white');
    els.stone.classList.toggle('stone-badge--black', color === 'black');

    let name;
    if (isMeCard) name = '나';
    else if (!present) name = '대기 중...';
    else name = (s.names && s.names[color]) || (color === 'white' ? '상대방' : ROOM_NAME(this.room));

    els.nameEl.textContent = name;
    els.colorEl.textContent = COLOR_STONE[color] + (present && !connected ? ' · 연결 끊김' : '');
    els.timerEl.dataset.color = color;
  }

  /* ── 9초 차례 시계 (00:09) ──────────────────────────────────── */
  syncTimerDisplay(s) {
    const playing = s && s.status === 'playing' && s.count === 2 && !!turnDeadlineOf(s);
    const activeColor = playing ? s.turn : null;

    [this.oppTimer, this.meTimer].forEach((el) => {
      if (!el) return;
      const active = activeColor && el.dataset.color === activeColor;
      el.classList.toggle('is-idle', !active);
      el.classList.remove('is-urgent');
      if (!active) el.textContent = '--:--';
    });

    if (!playing) {
      this.stopTimerLoop();
      return;
    }
    this.renderTimerTick();
    if (!this.timerInterval) {
      this.timerInterval = setInterval(() => this.renderTimerTick(), 150);
    }
  }

  renderTimerTick() {
    const s = this.state;
    if (!s || s.status !== 'playing') return;
    const deadline = turnDeadlineOf(s);
    if (!deadline) return;
    const msLeft = deadline - (Date.now() + this.serverOffset);
    const secLeft = Math.max(0, Math.min(9, Math.ceil(msLeft / 1000)));
    const text = `00:0${secLeft}`;
    [this.oppTimer, this.meTimer].forEach((el) => {
      if (!el) return;
      if (el.dataset.color === s.turn) {
        el.textContent = text;
        el.classList.toggle('is-urgent', secLeft <= 3);
      }
    });
  }

  stopTimerLoop() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  /* ── 대화상자 (결과 · 무르기 요청 · 기권 확인) ─────────────────── */
  showDialog({ key, title, titleClass, sub, primary, secondary }) {
    this.dialogKey = key;
    this.dialogTitle.textContent = title;
    this.dialogTitle.className = 'dialog-title' + (titleClass ? ' ' + titleClass : '');
    this.dialogSub.textContent = sub || '';
    if (primary) {
      this.dialogPrimary.hidden = false;
      this.dialogPrimary.textContent = primary.label;
      this.dialogPrimary.className = primary.className || 'btn-primary';
      this.dialogHandlers.primary = primary.action;
    } else {
      this.dialogPrimary.hidden = true;
      this.dialogHandlers.primary = null;
    }
    if (secondary) {
      this.dialogSecondary.hidden = false;
      this.dialogSecondary.textContent = secondary.label;
      this.dialogSecondary.className = secondary.className || 'btn-secondary';
      this.dialogHandlers.secondary = secondary.action;
    } else {
      this.dialogSecondary.hidden = true;
      this.dialogHandlers.secondary = null;
    }
    this.overlay.hidden = false;
  }

  hideDialog() {
    this.overlay.hidden = true;
    this.dialogKey = null;
    this.dialogHandlers = { primary: null, secondary: null };
  }

  renderDialog() {
    const s = this.state;
    const me = this.me;
    if (!s || !me) { this.hideDialog(); return; }
    const isSpec = me === 'spectator';

    // 1) 기권 확인 (내가 방금 누른 것)
    if (this.confirmResign && s.status === 'playing' && !isSpec) {
      if (this.dialogKey !== 'resign') {
        this.showDialog({
          key: 'resign',
          title: '기권하시겠어요?',
          sub: '기권하면 상대가 승리해요.',
          primary: {
            label: '기권하기',
            className: 'btn-primary is-danger',
            action: () => {
              this.confirmResign = false;
              this.net.send({ t: 'resign' });
            }
          },
          secondary: {
            label: '취소',
            action: () => { this.confirmResign = false; this.hideDialog(); this.renderDialog(); }
          }
        });
      }
      return;
    }

    // 2) 상대의 무르기 요청
    if (s.undoRequest && !isSpec && s.undoRequest.by !== me) {
      if (this.dialogKey !== 'undo') {
        this.showDialog({
          key: 'undo',
          title: '무르기 요청',
          sub: '상대가 마지막 수를 무르려고 해요.',
          primary: { label: '수락', action: () => this.net.send({ t: 'undo_response', accept: true }) },
          secondary: { label: '거절', action: () => this.net.send({ t: 'undo_response', accept: false }) }
        });
      }
      return;
    }

    // 3) 대국 결과 / 재대국
    if (s.status === 'finished') {
      const requestedBy = (s.rematch && s.rematch.requestedBy) || null;
      if (isSpec) {
        const title = s.winner === 'draw' ? '무승부' : `${COLOR_NAME[s.winner]} 승`;
        if (this.dialogKey !== 'result-spec') {
          this.showDialog({
            key: 'result-spec',
            title,
            sub: this.resultLabel(s),
            primary: null,
            secondary: { label: '로비로', action: () => this.leave() }
          });
        }
        return;
      }
      if (requestedBy && requestedBy !== me) {
        if (this.dialogKey !== 'rematch-req') {
          this.showDialog({
            key: 'rematch-req',
            title: '상대가 새 대국을 요청했어요',
            sub: '수락하면 흑/백을 바꿔 새로 시작해요',
            primary: { label: '수락', action: () => this.net.send({ t: 'rematch', action: 'accept' }) },
            secondary: { label: '거절', action: () => this.net.send({ t: 'rematch', action: 'decline' }) }
          });
        }
        return;
      }
      const draw = s.winner === 'draw';
      const win = s.winner === me;
      const waitingAccept = requestedBy === me ? ' · 상대 수락을 기다리는 중…' : '';
      const key = 'result-' + (requestedBy === me ? 'wait' : 'plain');
      if (this.dialogKey !== key) {
        this.showDialog({
          key,
          title: draw ? '무승부' : win ? '승리!' : '패배',
          titleClass: draw ? '' : win ? 'is-win' : 'is-lose',
          sub: `${this.resultLabel(s)}${waitingAccept}`,
          primary: {
            label: requestedBy === me ? '요청 취소' : '새 대국',
            action: () => this.net.send({ t: 'rematch', action: 'request' })
          },
          secondary: { label: '로비로', action: () => this.leave() }
        });
      }
      return;
    }

    this.hideDialog();
  }

  resultLabel(s) {
    if (s.winner === 'draw') return `${s.moveCount}수 무승부`;
    const who = s.winner === 'black' ? '흑' : '백';
    if (s.finishReason === 'resign') return `${who} 승 · 기권`;
    return `${who} 승 · ${s.moveCount}수`;
  }

  /* ── 무르기 ─────────────────────────────────────────────────── */
  requestUndo() {
    const s = this.state;
    if (!s || this.me === 'spectator') return;
    if (s.status !== 'playing' || s.count < 2) { toast('대국 중일 때만 무를 수 있어요', 1800); return; }
    if (s.undoRequest && s.undoRequest.by === this.me) {
      this.net.send({ t: 'undo_request' });
      toast('무르기 요청을 취소했어요', 1600);
      return;
    }
    if (s.undoRequest) { toast('상대의 무르기 요청에 답해 주세요', 1800); return; }
    if (s.moveCount < (s.turn === this.me ? 2 : 1)) {
      toast('아직 무를 수 없어요', 1600);
      return;
    }
    this.net.send({ t: 'undo_request' });
    toast('상대에게 무르기를 요청했어요', 1800);
  }

  /* ── 착수 ───────────────────────────────────────────────────── */
  tryPlace(x, y) {
    const s = this.state;
    audio.primeAudio();
    if (!s) return;
    if (this.me === 'spectator') {
      toast('관전 중에는 둘 수 없어요', 1700);
      return;
    }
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
    if (s.undoRequest) {
      toast(s.undoRequest.by === this.me ? '무르기 응답을 기다리는 중이에요' : '무르기 요청에 먼저 답해 주세요', 1800);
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

  /* ── 채팅 ───────────────────────────────────────────────────── */
  toggleChat() {
    if (this.chatOpen) this.closeChat();
    else this.openChat();
  }

  openChat() {
    this.chatOpen = true;
    this.unread = 0;
    this.updateChatDot();
    this.renderChat();
    this.chatDrawer.classList.add('is-open');
    this.chatDrawer.setAttribute('aria-hidden', 'false');
    this.scrollChatToEnd();
    setTimeout(() => { if (this.chatOpen) this.chatInput.focus(); }, 220);
  }

  closeChat() {
    this.chatOpen = false;
    this.chatDrawer.classList.remove('is-open');
    this.chatDrawer.setAttribute('aria-hidden', 'true');
    if (document.activeElement === this.chatInput) this.chatInput.blur();
  }

  updateChatDot() {
    if (!this.chatDot) return;
    this.chatDot.hidden = this.unread <= 0 || this.chatOpen;
  }

  renderChat() {
    if (!this.chatList) return;
    this.chatList.textContent = '';
    if (!this.chatMessages.length) {
      const empty = document.createElement('div');
      empty.className = 'chat-empty';
      empty.textContent = '첫 메시지를 보내 보세요';
      this.chatList.appendChild(empty);
      return;
    }
    this.chatMessages.forEach((m) => {
      const wrap = document.createElement('div');
      wrap.className = 'chat-msg';
      if (m.from === this.me) wrap.classList.add('is-mine');
      if (m.from === 'spectator') wrap.classList.add('is-spec');
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = m.from === this.me ? '나' : (m.from === 'spectator' ? '관전자' : (m.name || '상대'));
      const body = document.createElement('span');
      body.className = 'txt';
      body.textContent = m.text; // XSS 방지: 항상 textContent
      wrap.appendChild(who);
      wrap.appendChild(body);
      this.chatList.appendChild(wrap);
    });
    this.scrollChatToEnd();
  }

  scrollChatToEnd() {
    if (!this.chatList) return;
    requestAnimationFrame(() => { this.chatList.scrollTop = this.chatList.scrollHeight; });
  }

  sendChat() {
    const raw = this.chatInput.value;
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
    if (!text) return;
    if (!this.net.isOpen) { toast('연결이 끊겨 메시지를 보내지 못했어요', 2000); return; }
    this.net.send({ t: 'chat', text });
    this.chatInput.value = '';
  }

  /* ── 초대 ───────────────────────────────────────────────────── */
  async invite() {
    const url = new URL(window.location.href);
    url.search = '?room=' + this.room;
    url.hash = '';
    const roomLabel = ROOM_NAME(this.room);
    try {
      await navigator.clipboard.writeText(url.href);
      toast(`${roomLabel} 초대 링크를 복사했어요`, 2400);
      return;
    } catch (err) { /* 아래 fallback */ }
    if (legacyCopy(url.href)) {
      toast(`${roomLabel} 초대 링크를 복사했어요`, 2400);
      return;
    }
    toast(`이 링크를 보내 주세요 · ${url.href}`, 5200);
  }

  /* ── 소리 · 연결 ────────────────────────────────────────────── */
  toggleSound() {
    const muted = audio.toggleMuted();
    this.updateSoundLabel(muted);
    toast(muted ? '효과음을 껐어요' : '효과음을 켰어요', 1400);
  }

  updateSoundLabel(muted) {
    if (!this.menuSound) return;
    this.menuSound.textContent = muted ? '효과음 켜기' : '효과음 끄기';
  }

  setConn(status) {
    setConnBadge(this.badge, status);
  }

  canAct() {
    const s = this.state;
    return !!s && !!this.me && this.me !== 'spectator' && s.status === 'playing' && s.count === 2;
  }

  leave() {
    if (this.net.isOpen) this.net.send({ t: 'leave' });
    this.onLeave();
  }
}

function turnDeadlineOf(s) {
  if (!s || s.status !== 'playing' || s.count < 2) return null;
  if (s.undoRequest) return null; // 무르기 협의 중에는 시계를 멈춘다
  return typeof s.turnDeadline === 'number' ? s.turnDeadline : null;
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
