// Security checks: what a modified host can send to players, and the hardening of the optional Node server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fromHost, clean } from '../src/validate.js';
import { createGame } from '../src/engine.js';
import { TILES, PLAYER_COLORS } from '../src/board.js';
import { startServer } from '../serve.mjs';

const XSS = '"><img src=x onerror=alert(1)><script>alert(2)</script>`${x}\\';
const realState = () => {
  const { rng, decks, ...rest } = createGame({ players: [{ name: 'Ana', color: PLAYER_COLORS[0] }, { name: 'Ben', color: PLAYER_COLORS[1] }], seed: 1, now: 0 });
  return { ...rest, decks: {} };
};
/** every string anywhere in a value */
const strings = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) { out.push(k); strings(v[k], out); }
  return out;
};

test('a genuine state passes through unchanged in shape', () => {
  const s = realState();
  const m = fromHost({ t: 'state', now: 5, game: 1, state: s });
  assert.ok(m);
  assert.equal(m.state.players.length, 2);
  assert.equal(m.state.players[0].name, 'Ana');
  assert.equal(m.state.players[0].color, PLAYER_COLORS[0]);
  assert.equal(m.state.blocks.length, TILES.length);
  assert.deepEqual(m.state.blocks.map((b) => b.name), TILES.map((t) => t.name));
});

test('a modified host cannot inject markup, scripts or styles through the state', () => {
  const s = realState();
  s.players[0].name = XSS;
  s.players[0].color = 'red;background:url(https://evil.example/x)" onmouseover="alert(1)';
  s.blocks[1].name = XSS;
  s.blocks[1].group = '__proto__';
  s.blocks[1].ownerId = '<b>';
  s.blocks[1].price = -1e9;
  s.log = [{ id: 1, text: XSS }, { id: 2, text: 'x'.repeat(100000) }];
  s.fx = [{ id: 1, type: 'card', text: XSS, playerId: 'p1' }];
  s.trades = [{ id: 1, fromId: 'p1', toId: XSS, give: {}, get: {} }];
  s.stats = { [XSS]: { rentPaid: 1 }, p1: { rentPaid: Infinity } };
  s.turnCount = NaN;
  const m = fromHost({ t: 'state', now: 1, game: 1, state: s });
  assert.ok(m, 'still usable: the bad fields are neutralised, not trusted');
  for (const str of strings(m)) assert.doesNotMatch(str, /[<>"`\\]/, `unsafe text survived: ${str.slice(0, 60)}`);
  assert.equal(m.state.players[0].color, '#888888');
  assert.equal(m.state.players.length, 2);
  // board facts come from our own copy, never from the host
  assert.equal(m.state.blocks[1].name, TILES[1].name);
  assert.equal(m.state.blocks[1].group, TILES[1].group);
  assert.equal(m.state.blocks[1].price, TILES[1].price);
  assert.equal(m.state.blocks[1].ownerId, null);
  assert.ok(m.state.log.every((l) => l.text.length <= 600));
  assert.equal(m.state.trades.length, 0, 'trade with an unknown player dropped');
  assert.equal(m.state.stats.p1.rentPaid, 0);
  assert.ok(!(XSS in m.state.stats));
  assert.equal(m.state.turnCount, 0);
});

test('a broken host id makes the state unusable rather than half-trusted', () => {
  const s = realState();
  s.players[1].id = 'p2"] , *[x="';
  assert.equal(fromHost({ t: 'state', now: 1, game: 1, state: s }), null);
  const dup = realState();
  dup.players[1].id = 'p1';
  assert.equal(fromHost({ t: 'state', now: 1, game: 1, state: dup }), null);
});

test('prototype pollution and unknown message types are dropped', () => {
  const evil = JSON.parse('{"t":"state","now":1,"game":1,"__proto__":{"polluted":1},"state":{"constructor":{"prototype":{"x":1}}}}');
  fromHost(evil);
  assert.equal({}.polluted, undefined);
  assert.equal(fromHost({ t: 'eval', code: 'x' }), null);
  assert.equal(fromHost({ t: 'constructor' }), null);
  assert.equal(fromHost([1, 2]), null);
  assert.equal(fromHost(null), null);
  const c = clean(JSON.parse('{"__proto__":{"a":1},"ok":1}'));
  assert.deepEqual(Object.keys(c), ['ok']);
});

test('room messages: bad codes, colours and names are neutralised', () => {
  assert.equal(fromHost({ t: 'room', code: '<b>', seats: [] }), null);
  const m = fromHost({ t: 'room', code: 'ABCDE', settings: {}, you: { pid: 'p9', host: 1 }, seats: [{ name: XSS, color: 'url(x)', isBot: 'yes' }] });
  assert.equal(m.you.pid, null);
  assert.equal(m.seats[0].color, '#888888');
  assert.doesNotMatch(m.seats[0].name, /[<>"]/);
  assert.equal(m.seats[0].isBot, true);
});

// ---------- Node server hardening ----------
const server = await startServer({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${server.address().port}`;
after(() => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }));

test('server sends security headers and survives malformed requests', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(base + '/%E0%A4%A')).status, 400); // bad percent-encoding used to crash the server
  assert.equal((await fetch(base + '/src/%00engine.js')).status, 400);
  assert.equal((await fetch(base + '/..%2f..%2fpackage.json')).status, 404);
  assert.equal((await fetch(base + '/', { method: 'POST', body: 'x' })).status, 405);
  assert.equal((await fetch(base + '/themes/fonts/nunito-36.woff2')).headers.get('content-type'), 'font/woff2');
  assert.equal((await fetch(base + '/')).status, 200, 'still alive');
});

test('server refuses WebSocket connections from other websites', async () => {
  const { request } = await import('node:http');
  const status = (origin) => new Promise((ok) => {
    const req = request(base + '/ws', { headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', Origin: origin } });
    req.on('upgrade', (res, socket) => { socket.destroy(); ok(101); });
    req.on('response', (res) => ok(res.statusCode));
    req.on('error', () => ok('closed'));
    req.end();
  });
  assert.equal(await status(base), 101);
  assert.notEqual(await status('https://evil.example'), 101);
});
