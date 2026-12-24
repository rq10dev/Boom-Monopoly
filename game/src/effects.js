// Visual effects: 3D dice, confetti, floating money labels. Pure DOM helpers, no game logic.

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const wait = (ms) => new Promise((r) => setTimeout(r, reducedMotion() ? Math.min(ms, 60) : ms));

// ---------- 3D dice ----------
// Face layout on the cube: front 1, back 6, right 3, left 4, top 5, bottom 2.
const FACE_ROT = { 1: [0, 0], 6: [0, 180], 3: [0, -90], 4: [0, 90], 5: [-90, 0], 2: [90, 0] };
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const FACES = [['front', 1], ['back', 6], ['right', 3], ['left', 4], ['top', 5], ['bottom', 2]];

export function diceMarkup() {
  const face = ([cls, n]) => `<div class="face ${cls}">${Array.from({ length: 9 }, (_, k) => `<i class="${PIPS[n].includes(k) ? 'on' : ''}"></i>`).join('')}</div>`;
  const cube = (k) => `<div class="cube-wrap"><div class="cube" data-die="${k}">${FACES.map(face).join('')}</div><div class="cube-shadow"></div></div>`;
  return cube(0) + cube(1);
}

const spins = [0, 0];
export function setDice(root, dice, animate) {
  root.querySelectorAll('.cube').forEach((cube, k) => {
    const [x, y] = FACE_ROT[dice[k]] || [0, 0];
    if (animate && !reducedMotion()) {
      spins[k] += 2 + Math.floor(Math.random() * 2);
      cube.style.transition = 'transform 0.95s cubic-bezier(.2,.8,.25,1.05)';
      cube.parentElement.classList.remove('toss');
      void cube.parentElement.offsetWidth; // restart the toss keyframes
      cube.parentElement.classList.add('toss');
    } else cube.style.transition = 'none';
    const tilt = 0;
    cube.style.transform = `rotateX(${x + spins[k] * 360}deg) rotateY(${y + spins[k] * 360 + tilt}deg)`;
  });
}

// ---------- floating labels ----------
export function floatText(anchor, text, kind) {
  if (!anchor) return;
  const el = document.createElement('span');
  el.className = `float-text ${kind}`;
  el.textContent = text;
  anchor.appendChild(el);
  el.addEventListener('animationend', () => el.remove());
  setTimeout(() => el.remove(), 2500);
}

// ---------- confetti ----------
export function confetti(durationMs = 3500) {
  if (reducedMotion()) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti';
  document.body.appendChild(canvas);
  const c = canvas.getContext('2d');
  const resize = () => { canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio; };
  resize();
  const colors = ['#3ddc97', '#ffb627', '#ff5d73', '#4f8cff', '#b388ff', '#4dd0e1'];
  const parts = Array.from({ length: 180 }, () => ({
    x: Math.random() * canvas.width,
    y: -Math.random() * canvas.height * 0.5,
    vx: (Math.random() - 0.5) * 4 * devicePixelRatio,
    vy: (2 + Math.random() * 4) * devicePixelRatio,
    r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    w: (6 + Math.random() * 6) * devicePixelRatio,
    h: (3 + Math.random() * 4) * devicePixelRatio,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  (function frame(t) {
    const elapsed = t - start;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.globalAlpha = Math.max(0, 1 - Math.max(0, elapsed - durationMs + 800) / 800);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.05 * devicePixelRatio; p.r += p.vr;
      c.save(); c.translate(p.x, p.y); c.rotate(p.r); c.fillStyle = p.color; c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); c.restore();
    }
    if (elapsed < durationMs) requestAnimationFrame(frame);
    else canvas.remove();
  })(start);
}

// ---------- arcade reward effects ----------
const centerOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
function coinEl(x, y) {
  const c = document.createElement('i');
  c.className = 'fx-coin';
  c.style.left = `${x}px`;
  c.style.top = `${y}px`;
  document.body.appendChild(c);
  return c;
}

/** Coins pop out of an element and fall away (collecting money). */
export function coinBurst(anchor, count = 8) {
  if (!anchor || reducedMotion()) return;
  const { x, y } = centerOf(anchor);
  for (let i = 0; i < count; i++) {
    const c = coinEl(x, y);
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
    const dist = 50 + Math.random() * 60;
    const dx = Math.cos(ang) * dist;
    const dy = Math.sin(ang) * dist;
    c.animate([
      { transform: 'translate(-50%, -50%) scale(.4) rotateY(0deg)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1) rotateY(360deg)`, opacity: 1, offset: 0.55 },
      { transform: `translate(calc(-50% + ${dx * 1.2}px), calc(-50% + ${dy + 70}px)) scale(.8) rotateY(540deg)`, opacity: 0 },
    ], { duration: 850 + Math.random() * 250, easing: 'cubic-bezier(.2,.8,.3,1)', delay: i * 25 }).finished.then(() => c.remove(), () => c.remove());
  }
}

/** Coins fly from one element to another (paying someone). */
export function coinFly(from, to, count = 6) {
  if (!from || !to || reducedMotion()) return Promise.resolve();
  const a = centerOf(from);
  const b = centerOf(to);
  const jobs = [];
  for (let i = 0; i < count; i++) {
    const c = coinEl(a.x, a.y);
    const lift = -60 - Math.random() * 40;
    const mx = (b.x - a.x) / 2 + (Math.random() - 0.5) * 40;
    const my = (b.y - a.y) / 2 + lift;
    jobs.push(c.animate([
      { transform: 'translate(-50%, -50%) scale(.6)', opacity: 0 },
      { transform: 'translate(-50%, -50%) scale(1)', opacity: 1, offset: 0.1 },
      { transform: `translate(calc(-50% + ${mx}px), calc(-50% + ${my}px)) scale(1.15)`, offset: 0.5 },
      { transform: `translate(calc(-50% + ${b.x - a.x}px), calc(-50% + ${b.y - a.y}px)) scale(.7)`, opacity: 1 },
    ], { duration: 700, easing: 'cubic-bezier(.45,0,.35,1)', delay: i * 60 }).finished.then(() => c.remove(), () => c.remove()));
  }
  return Promise.all(jobs);
}

/** A rubber stamp slams onto an element ("SOLD!"). */
export function stamp(anchor, text = 'SOLD!') {
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  const s = document.createElement('div');
  s.className = 'fx-stamp';
  s.textContent = text;
  s.style.left = `${r.left + r.width / 2}px`;
  s.style.top = `${r.top + r.height / 2}px`;
  document.body.appendChild(s);
  const anim = reducedMotion()
    ? s.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900 })
    : s.animate([
      { transform: 'translate(-50%, -50%) rotate(-14deg) scale(2.6)', opacity: 0 },
      { transform: 'translate(-50%, -50%) rotate(-14deg) scale(.95)', opacity: 1, offset: 0.25 },
      { transform: 'translate(-50%, -50%) rotate(-14deg) scale(1)', opacity: 1, offset: 0.75 },
      { transform: 'translate(-50%, -50%) rotate(-14deg) scale(1.05)', opacity: 0 },
    ], { duration: 1100, easing: 'cubic-bezier(.3,1.4,.5,1)' });
  anim.finished.then(() => s.remove(), () => s.remove());
}

/** Big centred arcade banner ("SET COMPLETE!"). Resolves when it has gone. */
export function banner(title, sub = '', icon = '', color = '#ffcb2f') {
  return new Promise((resolve) => {
    const b = document.createElement('div');
    b.className = 'fx-banner';
    b.setAttribute('role', 'status');
    b.style.setProperty('--bc', color);
    b.innerHTML = `${icon ? `<span class="fx-banner-icon" aria-hidden="true">${icon}</span>` : ''}<span class="fx-banner-title">${title}</span>${sub ? `<span class="fx-banner-sub">${sub}</span>` : ''}`;
    document.body.appendChild(b);
    const anim = b.animate(reducedMotion() ? [{ opacity: 1 }, { opacity: 1 }, { opacity: 0 }] : [
      { transform: 'translate(-50%, -50%) scale(.3) rotate(-6deg)', opacity: 0 },
      { transform: 'translate(-50%, -50%) scale(1.12) rotate(2deg)', opacity: 1, offset: 0.14 },
      { transform: 'translate(-50%, -50%) scale(1) rotate(-2deg)', opacity: 1, offset: 0.24 },
      { transform: 'translate(-50%, -50%) scale(1) rotate(-2deg)', opacity: 1, offset: 0.82 },
      { transform: 'translate(-50%, -60%) scale(.9) rotate(-2deg)', opacity: 0 },
    ], { duration: 1900, easing: 'ease-out' });
    anim.finished.then(() => { b.remove(); resolve(); }, () => { b.remove(); resolve(); });
  });
}
