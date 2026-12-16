/*
 * 오목당 — 서버 연결
 *  · config.js의 SERVER_URL(없으면 현재 페이지 서버)을 ws(s):// 로 바꿔 /ws 에 붙는다.
 *  · 연결이 끊기면 자동으로 다시 시도하고, 무료 서버가 잠들어 있으면 안내 상태를 보여 준다.
 *  · 토큰은 탭마다 하나(sessionStorage) — 새로고침해도 같은 자리로 돌아온다.
 */

const CFG = window.OMOK_CONFIG || {};

function normalizeBase(base) {
  let value = String(base || '').trim();
  if (!value) return '';
  value = value.replace(/\/+$/, '');
  if (!/^[a-z]+:\/\//i.test(value)) value = 'https://' + value;
  return value;
}

export function resolveEndpoints() {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('server');
  let base = normalizeBase(fromQuery) || normalizeBase(CFG.SERVER_URL);
  if (!base) {
    base = window.location.protocol === 'file:'
      ? normalizeBase(CFG.LOCAL_SERVER_URL || 'http://localhost:8080')
      : window.location.origin;
  }
  let wsBase = base.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  if (!/^wss?:/i.test(wsBase)) wsBase = 'ws://' + wsBase;
  const path = CFG.WS_PATH || '/ws';
  return { http: base, ws: wsBase.replace(/\/+$/, '') + (path.startsWith('/') ? path : '/' + path) };
}

function readToken() {
  try {
    let token = window.sessionStorage.getItem('omok-token');
    if (!token) {
      token = (window.crypto && window.crypto.randomUUID)
        ? window.crypto.randomUUID()
        : 't-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
      window.sessionStorage.setItem('omok-token', token);
    }
    return token;
  } catch (err) {
    return 't-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
}

const RETRY_DELAYS = [700, 1400, 2600, 4200, 6000, 8000];

export class Net {
  constructor() {
    this.handlers = new Map();
    this.socket = null;
    this.status = 'idle';
    this.attempts = 0;
    this.token = readToken();
    this.endpoints = resolveEndpoints();
    this.retryTimer = null;
    this.hintTimer = null;
    this.pingTimer = null;
    this.manualClose = false;
    this.lastError = null;
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
    return this;
  }

  emit(type, payload) {
    const list = this.handlers.get(type);
    if (!list) return;
    list.forEach((fn) => {
      try { fn(payload); } catch (err) { console.error('[omok] handler error', type, err); }
    });
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.emit('status', { status, attempts: this.attempts });
  }

  get isOpen() {
    return !!this.socket && this.socket.readyState === WebSocket.OPEN && this.status === 'online';
  }

  connect() {
    if (this.socket && (this.socket.readyState === WebSocket.CONNECTING || this.socket.readyState === WebSocket.OPEN)) {
      return;
    }
    this.manualClose = false;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.endpoints = resolveEndpoints();

    this.setStatus(this.attempts > 0 ? 'retry' : 'connecting');
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => {
      if (this.socket && this.socket.readyState === WebSocket.CONNECTING) this.setStatus('slow');
    }, CFG.CONNECT_HINT_MS || 6000);

    let socket;
    try {
      socket = new WebSocket(this.endpoints.ws);
    } catch (err) {
      this.lastError = err;
      this.scheduleRetry();
      return;
    }
    this.socket = socket;

    socket.addEventListener('open', () => {
      clearTimeout(this.hintTimer);
      this.attempts = 0;
      this.lastError = null;
      this.setStatus('online');
      this.startPing();
      this.emit('open', {});
    });

    socket.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch (err) { return; }
      if (!msg || typeof msg.t !== 'string') return;
      this.emit('message', msg);
      this.emit(msg.t, msg);
    });

    socket.addEventListener('close', (event) => {
      clearTimeout(this.hintTimer);
      this.stopPing();
      this.socket = null;
      if (this.manualClose || event.code === 4001) {
        this.setStatus('idle');
        return;
      }
      this.emit('close', { code: event.code, reason: event.reason });
      this.scheduleRetry();
    });

    socket.addEventListener('error', () => {
      this.lastError = new Error('websocket error');
    });
  }

  scheduleRetry() {
    const delay = RETRY_DELAYS[Math.min(this.attempts, RETRY_DELAYS.length - 1)];
    this.attempts += 1;
    this.setStatus(this.attempts > 3 ? 'offline' : 'retry');
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => this.send({ t: 'ping' }), 25000);
  }

  stopPing() {
    clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  send(message) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    try {
      this.socket.send(JSON.stringify(message));
      return true;
    } catch (err) {
      return false;
    }
  }

  reconnectNow() {
    this.attempts = 0;
    clearTimeout(this.retryTimer);
    if (this.socket) {
      try { this.socket.close(); } catch (err) { /* ignore */ }
      this.socket = null;
    }
    this.connect();
  }
}
