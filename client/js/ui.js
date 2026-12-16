/* 오목당 v2 — 작은 UI 도구들 */

const toastEl = document.getElementById('toast');
let toastTimer = null;

export function toast(message, ms = 2600) {
  if (!toastEl || !message) return;
  toastEl.textContent = message;
  toastEl.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), ms);
}

export function $(selector, root = document) {
  return root.querySelector(selector);
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (v == null) return;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  });
  (Array.isArray(children) ? children : [children]).forEach((c) => {
    if (c == null) return;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return node;
}

/* 연결 상태 → 배지 문구 */
export function connLabel(status) {
  switch (status) {
    case 'online': return '온라인 연결됨';
    case 'connecting': return '서버 연결 중…';
    case 'slow': return '서버 깨우는 중…';
    case 'retry': return '다시 연결 중…';
    case 'offline': return '연결할 수 없어요 · 눌러서 재시도';
    default: return '서버 연결 중…';
  }
}

export function setConnBadge(node, status) {
  if (!node) return;
  node.dataset.status = status;
  node.textContent = connLabel(status);
  node.title = status === 'online' ? '서버와 연결되어 있습니다' : '서버 연결 상태 — 눌러서 다시 연결';
}

/* 대국방 이름 — 1 노을 · 2 달빛 · 3 새벽 */
export const ROOM_NAMES = { 1: '노을', 2: '달빛', 3: '새벽' };
export const ROOM_NAME = (id) => ROOM_NAMES[id] || `대국방 0${id}`;
export const roomTitle = (id) => `대국방 0${id}`;
export const COLOR_NAME = { black: '흑', white: '백' };
export const COLOR_STONE = { black: '흑돌', white: '백돌' };
export const otherColor = (c) => (c === 'black' ? 'white' : 'black');
