// Browser UI checks (no dependencies): starts the game server, drives a headless Edge/Chrome over the
// DevTools protocol and checks every preview screen at desktop and phone sizes for script errors,
// clipped text, things spilling off-screen, unreadably small text and the expected panel being visible.
// Skips itself when no Chromium browser is found (set BROWSER_PATH to point at one).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../serve.mjs';

const CANDIDATES = [
  process.env.BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const browserPath = CANDIDATES.find((p) => existsSync(p));

const SCREENS = [
  { name: 'lobby', path: '/', expect: '#player-list li' },
  { name: 'auction', path: '/?preview=auction', expect: '.auction' },
  { name: 'trade', path: '/?preview=trade', expect: '#trade-dialog[open] .t-item' },
  { name: 'offers', path: '/?preview=offers', expect: '.trade .t-who' },
  { name: 'property', path: '/?preview=property', expect: '#tile-card:not(.hidden) table' },
  { name: 'card', path: '/?preview=card', expect: '#card-reveal:not(.hidden) p' },
  { name: 'results', path: '/?preview=results', expect: '#results:not(.hidden) .podium' },
];
const VIEWPORTS = [{ name: 'desktop', width: 1400, height: 900, mobile: false }, { name: 'phone', width: 390, height: 844, mobile: true }];

// Runs inside the page; returns a list of problems.
const AUDIT = `(() => {
  const out = [];
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const label = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '') + ' "' + (el.textContent || '').trim().slice(0, 30) + '"';
  // 1. text that is cut off inside buttons, names and labels
  for (const el of document.querySelectorAll('.btn, .pcard .name, .set-name, .deed, .hud-stat, .room-code .v, .podium .pname, .tile-card h4, .tile-card td, .a-tile, .chip, .turn-tag')) {
    if (!vis(el)) continue;
    const cs = getComputedStyle(el);
    if (cs.textOverflow === 'ellipsis') continue; // deliberate truncation
    if (el.scrollWidth > el.clientWidth + 2) out.push('clipped text: ' + label(el));
  }
  // 2. key containers must stay inside the viewport horizontally
  for (const el of document.querySelectorAll('.panel, .lobby-card, .tile-card, .results-card, .mobile-bar, .dialog[open], .auction, .card-reveal')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.left < -2 || r.right > innerWidth + 2) out.push('off-screen: ' + label(el) + ' (' + Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + innerWidth + ')');
  }
  if (document.documentElement.scrollWidth > innerWidth + 2) out.push('page scrolls sideways: ' + document.documentElement.scrollWidth + ' > ' + innerWidth);
  // 3. readable text in the interface (board tiles are dense by design and excluded)
  for (const el of document.querySelectorAll('.btn, .pcard .name, .pcard .money, .tile-card td, .trade, .t-item, .setting b, .feed li, .stats-table td')) {
    if (!vis(el)) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (size < 10.5) out.push('tiny text (' + size.toFixed(1) + 'px): ' + label(el));
  }
  return out;
})()`;

let browser = null;
let server = null;
let profile = null;
after(() => {
  try { browser?.kill(); } catch { /* already gone */ }
  server?.closeAllConnections?.();
  server?.close();
  if (profile) setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* locked; temp dir */ } }, 500);
});

/** Minimal DevTools protocol client over the built-in WebSocket. */
async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.no(new Error(m.error.message)) : p.ok(m.result); }
    else for (const l of listeners) l(m);
  };
  return {
    send: (method, params = {}, sessionId) => new Promise((ok, no) => { const i = ++id; pending.set(i, { ok, no }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); }),
    on: (fn) => listeners.push(fn),
    close: () => ws.close(),
  };
}

test('UI screens render cleanly at desktop and phone sizes', { skip: !browserPath && 'no Chromium browser found (set BROWSER_PATH)', timeout: 180_000 }, async () => {
  server = await startServer({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${server.address().port}`;
  profile = mkdtempSync(join(tmpdir(), 'boomtown-ui-'));
  browser = spawn(browserPath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions', '--mute-audio', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((ok, no) => {
    let buf = '';
    const t = setTimeout(() => no(new Error('browser did not start')), 20000);
    browser.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); ok(m[1]); } });
  });
  const c = await cdp(wsUrl);
  const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => c.send(method, params, sessionId);
  const errors = [];
  c.on((m) => {
    if (m.sessionId !== sessionId) return;
    // only errors from the game itself (browser extensions can inject their own scripts)
    const ours = (u) => !u || String(u).startsWith(base);
    if (m.method === 'Runtime.exceptionThrown' && ours(m.params.exceptionDetails?.url)) errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && ours(m.params.entry.url) && !/favicon|AudioContext/i.test(m.params.entry.text)) errors.push(m.params.entry.text);
  });
  await s('Runtime.enable');
  await s('Log.enable');
  await s('Page.enable');

  const problems = [];
  for (const vp of VIEWPORTS) {
    await s('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile });
    for (const screen of SCREENS) {
      errors.length = 0;
      await s('Page.navigate', { url: base + screen.path });
      // wait for the screen to appear (up to 10 s), then give animations a moment to settle
      let present = null;
      for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
        present = await s('Runtime.evaluate', { expression: `!!document.querySelector(${JSON.stringify(screen.expect)})`, returnByValue: true });
        if (present.result.value) break;
        await new Promise((ok) => setTimeout(ok, 200));
      }
      await new Promise((ok) => setTimeout(ok, 1000));
      if (!present.result.value) problems.push(`[${vp.name}/${screen.name}] expected element missing: ${screen.expect}`);
      const audit = await s('Runtime.evaluate', { expression: AUDIT, returnByValue: true });
      for (const p of audit.result.value || []) problems.push(`[${vp.name}/${screen.name}] ${p}`);
      for (const e of errors) problems.push(`[${vp.name}/${screen.name}] script error: ${e}`);
    }
  }
  c.close();
  assert.deepEqual(problems, [], `UI problems:\n${problems.join('\n')}`);
});
