// Synthesised sound effects (Web Audio). No audio files: everything is generated here.
let ctx = null;
let master = null;
let muted = false;
try { muted = localStorage.getItem('boomtown.muted') === '1'; } catch { /* storage unavailable */ }

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.35;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  try { localStorage.setItem('boomtown.muted', v ? '1' : '0'); } catch { /* ignore */ }
}
// Browsers only allow audio after a user gesture.
export function unlockAudio() { if (!muted) audio(); }

function tone({ freq, to = freq, dur = 0.12, type = 'sine', gain = 0.6, delay = 0 }) {
  const a = audio();
  if (!a || muted) return;
  const t = a.currentTime + delay;
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise({ dur = 0.05, gain = 0.4, delay = 0, hp = 1200 }) {
  const a = audio();
  if (!a || muted) return;
  const t = a.currentTime + delay;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = a.createBufferSource();
  src.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = hp;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(master);
  src.start(t);
}

// A bell-like note: fundamental plus soft inharmonic partials with a fast attack and long decay.
function bell(freq, { delay = 0, gain = 0.35, dur = 0.5 } = {}) {
  tone({ freq, dur, type: 'sine', gain, delay });
  tone({ freq: freq * 2.01, dur: dur * 0.6, type: 'sine', gain: gain * 0.35, delay });
  tone({ freq: freq * 3.02, dur: dur * 0.35, type: 'sine', gain: gain * 0.15, delay });
}
// Short square "chip" note, the classic arcade voice.
const chip = (freq, delay = 0, dur = 0.09, gain = 0.16) => tone({ freq, dur, type: 'square', gain, delay });

export const sfx = {
  // board
  dice() { for (let i = 0; i < 7; i++) noise({ dur: 0.04, gain: 0.5 - i * 0.05, delay: i * 0.07 + Math.random() * 0.03, hp: 1800 }); tone({ freq: 140, to: 90, dur: 0.12, type: 'sine', gain: 0.35, delay: 0.5 }); },
  step() { tone({ freq: 560, to: 760, dur: 0.05, type: 'triangle', gain: 0.22 }); },
  // money
  coin() { chip(988, 0, 0.07); chip(1319, 0.06, 0.2); },
  collect() { [1319, 1568, 1976, 2637].forEach((f, i) => chip(f, i * 0.055, 0.12, 0.13)); bell(2637, { delay: 0.22, gain: 0.2, dur: 0.6 }); },
  pay() { tone({ freq: 520, to: 260, dur: 0.22, type: 'triangle', gain: 0.32 }); chip(392, 0.12, 0.08, 0.1); },
  rent() { tone({ freq: 660, to: 330, dur: 0.18, type: 'square', gain: 0.14 }); tone({ freq: 440, to: 220, dur: 0.26, type: 'square', gain: 0.14, delay: 0.14 }); [1175, 1568].forEach((f, i) => chip(f, 0.38 + i * 0.07, 0.1, 0.12)); },
  buy() { noise({ dur: 0.05, gain: 0.35, hp: 2500 }); bell(1568, { delay: 0.05, gain: 0.3, dur: 0.45 }); bell(2093, { delay: 0.12, gain: 0.25, dur: 0.6 }); },
  stamp() { tone({ freq: 120, to: 55, dur: 0.16, type: 'sine', gain: 0.6 }); noise({ dur: 0.07, gain: 0.45, hp: 300 }); },
  build() { tone({ freq: 220, to: 440, dur: 0.12, type: 'sawtooth', gain: 0.14 }); noise({ dur: 0.06, gain: 0.3, delay: 0.1, hp: 600 }); chip(880, 0.16, 0.08, 0.1); },
  setDone() { [523, 659, 784, 1047].forEach((f, i) => chip(f, i * 0.08, 0.14, 0.15)); [1047, 1319, 1568].forEach((f) => bell(f, { delay: 0.36, gain: 0.16, dur: 0.9 })); },
  // events
  card() { noise({ dur: 0.18, gain: 0.25, hp: 3000 }); tone({ freq: 660, to: 990, dur: 0.2, type: 'sine', gain: 0.25, delay: 0.1 }); },
  jail() { chip(220, 0, 0.16, 0.2); chip(165, 0.18, 0.3, 0.2); tone({ freq: 90, dur: 0.25, type: 'sine', gain: 0.4, delay: 0.18 }); },
  turn() { chip(784, 0, 0.07, 0.12); chip(1175, 0.07, 0.12, 0.12); },
  error() { tone({ freq: 180, dur: 0.15, type: 'sawtooth', gain: 0.15 }); tone({ freq: 140, dur: 0.18, type: 'sawtooth', gain: 0.12, delay: 0.1 }); },
  bid() { chip(988, 0, 0.06, 0.14); chip(1480, 0.05, 0.08, 0.12); },
  tick() { tone({ freq: 1200, dur: 0.03, type: 'square', gain: 0.08 }); },
  click() { tone({ freq: 340, to: 220, dur: 0.05, type: 'square', gain: 0.07 }); },
  win() {
    // fanfare: rising arpeggio, held major chord, sparkle
    [523, 659, 784, 1047].forEach((f, i) => chip(f, i * 0.11, 0.16, 0.16));
    [523, 659, 784].forEach((f) => tone({ freq: f, dur: 1.1, type: 'triangle', gain: 0.2, delay: 0.48 }));
    tone({ freq: 1047, dur: 1.2, type: 'square', gain: 0.1, delay: 0.48 });
    [2093, 2637, 3136, 2637, 3520].forEach((f, i) => bell(f, { delay: 0.6 + i * 0.09, gain: 0.08, dur: 0.5 }));
  },
  bankrupt() { [392, 330, 262, 196].forEach((f, i) => tone({ freq: f, dur: 0.25, type: 'sawtooth', gain: 0.15, delay: i * 0.16 })); tone({ freq: 98, to: 49, dur: 0.6, type: 'sine', gain: 0.4, delay: 0.62 }); },
};
