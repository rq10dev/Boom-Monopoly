// Console-dashboard theme extras (ps5-theme branch): ambient light, drifting particles,
// a status-bar clock, a soft focus "blip" when moving between items, and a light flash
// when switching screens. Original code and synthesised sound only.
import { isMuted } from './sound.js';

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- ambient background ----------
const ambient = document.createElement('div');
ambient.className = 'ps-ambient';
ambient.setAttribute('aria-hidden', 'true');
ambient.innerHTML = '<div class="wave w1"></div><div class="wave w2"></div><div class="wave w3"></div><canvas></canvas>';
document.body.prepend(ambient);

const canvas = ambient.querySelector('canvas');
const ctx = canvas.getContext('2d');
let dots = [];
function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  dots = Array.from({ length: Math.round(innerWidth / 18) }, () => ({
    x: Math.random() * canvas.width, y: Math.random() * canvas.height,
    r: (0.6 + Math.random() * 1.8) * devicePixelRatio,
    vy: -(0.08 + Math.random() * 0.25) * devicePixelRatio, vx: (Math.random() - 0.5) * 0.12 * devicePixelRatio,
    a: 0.15 + Math.random() * 0.45, tw: Math.random() * Math.PI * 2,
  }));
}
resize();
addEventListener('resize', resize);
(function frame() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const d of dots) {
    if (!reduced()) { d.x += d.vx; d.y += d.vy; d.tw += 0.02; }
    if (d.y < -10) { d.y = canvas.height + 10; d.x = Math.random() * canvas.width; }
    ctx.globalAlpha = d.a * (0.6 + 0.4 * Math.sin(d.tw));
    ctx.fillStyle = '#bcd6ff';
    ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
  }
  requestAnimationFrame(frame);
})();

// ---------- status bar clock (lobby) ----------
const bar = document.createElement('div');
bar.className = 'ps-statusbar';
bar.innerHTML = '<span class="dot"></span><span class="clock"></span>';
document.body.appendChild(bar);
const clock = () => { bar.querySelector('.clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
clock();
setInterval(clock, 15000);

// ---------- soft focus blip ----------
let ac = null;
let lastBlip = 0;
function blip(freq = 1320) {
  if (isMuted()) return;
  const now = performance.now();
  if (now - lastBlip < 70) return;
  lastBlip = now;
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') return; // only after the page has been interacted with
    const t = ac.currentTime;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 1.5, t + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g).connect(ac.destination);
    o.start(t); o.stop(t + 0.1);
  } catch { /* audio unavailable */ }
}
addEventListener('pointerdown', () => { try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch { /* ignore */ } }, { once: true });
document.addEventListener('pointerover', (e) => {
  const el = e.target.closest('.btn, .icon-btn, .tile, .pcard');
  if (el && !el.contains(e.relatedTarget)) blip(el.classList.contains('tile') ? 1180 : 1420);
});
document.addEventListener('focusin', (e) => { if (e.target.matches('.btn, .icon-btn, .tile, input, select')) blip(); });

// ---------- screen switch flash ----------
for (const id of ['lobby', 'game']) {
  const el = document.getElementById(id);
  if (!el) continue;
  let hidden = el.classList.contains('hidden');
  new MutationObserver(() => {
    const now = el.classList.contains('hidden');
    if (hidden && !now && !reduced()) {
      const f = document.createElement('div');
      f.className = 'ps-flash';
      document.body.appendChild(f);
      f.addEventListener('animationend', () => f.remove());
      blip(880);
    }
    hidden = now;
  }).observe(el, { attributes: true, attributeFilter: ['class'] });
}
