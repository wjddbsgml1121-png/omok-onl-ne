/* 오목당 — 돌 놓는 소리 (Web Audio, 외부 파일 없음) */

let ctx = null;
let noise = null;
let muted = false;

try {
  muted = window.localStorage.getItem('omok-muted') === '1';
} catch (err) { /* storage 없는 환경 */ }

function ensureContext() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  try { ctx = new AudioCtx(); } catch (err) { return null; }
  return ctx;
}

/* 나무판에 돌이 닿는 짧은 클릭 — 노이즈 + 낮은 몸통 소리 */
function noiseBuffer(audio) {
  if (noise) return noise;
  const length = Math.floor(audio.sampleRate * 0.09);
  const buffer = audio.createBuffer(1, length, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const t = i / length;
    data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2);
  }
  noise = buffer;
  return buffer;
}

export function isMuted() {
  return muted;
}

export function setMuted(value) {
  muted = !!value;
  try { window.localStorage.setItem('omok-muted', muted ? '1' : '0'); } catch (err) { /* ignore */ }
  return muted;
}

export function toggleMuted() {
  setMuted(!muted);
  if (!muted) playStone(0.8);
  return muted;
}

export function primeAudio() {
  const audio = ensureContext();
  if (audio && audio.state === 'suspended') audio.resume().catch(() => {});
}

export function playStone(gain = 1) {
  if (muted) return;
  const audio = ensureContext();
  if (!audio) return;
  const now = audio.currentTime;

  const source = audio.createBufferSource();
  source.buffer = noiseBuffer(audio);
  const band = audio.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 1250 + Math.random() * 500;
  band.Q.value = 1.1;
  const clickGain = audio.createGain();
  clickGain.gain.setValueAtTime(0.0001, now);
  clickGain.gain.exponentialRampToValueAtTime(0.34 * gain, now + 0.005);
  clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
  source.connect(band).connect(clickGain).connect(audio.destination);
  source.start(now);
  source.stop(now + 0.12);

  const osc = audio.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(186, now);
  osc.frequency.exponentialRampToValueAtTime(96, now + 0.09);
  const body = audio.createGain();
  body.gain.setValueAtTime(0.0001, now);
  body.gain.exponentialRampToValueAtTime(0.22 * gain, now + 0.006);
  body.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
  osc.connect(body).connect(audio.destination);
  osc.start(now);
  osc.stop(now + 0.14);
}

/* 내 돌은 조금 더 낮고 또렷하게 */
export function playMyStone() {
  playStone(1);
}

export function playOpponentStone() {
  playStone(0.72);
}

export function playWin() {
  if (muted) return;
  const audio = ensureContext();
  if (!audio) return;
  const now = audio.currentTime;
  [523.25, 659.25, 783.99].forEach((freq, i) => {
    const osc = audio.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = audio.createGain();
    const start = now + i * 0.08;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
    osc.connect(g).connect(audio.destination);
    osc.start(start);
    osc.stop(start + 0.46);
  });
}

export function playInvalid() {
  if (muted) return;
  const audio = ensureContext();
  if (!audio) return;
  const now = audio.currentTime;
  const osc = audio.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(320, now);
  osc.frequency.exponentialRampToValueAtTime(180, now + 0.12);
  const g = audio.createGain();
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(0.1, now + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
  osc.connect(g).connect(audio.destination);
  osc.start(now);
  osc.stop(now + 0.16);
}
