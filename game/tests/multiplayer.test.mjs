import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../serve.mjs';
import { cleanAction } from '../server/rooms.mjs';

const server = await startServer({ port: 0, host: '127.0.0.1' });
const { port } = server.address();
after(() => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }));

/** A tiny test client: collects messages and lets a test wait for one matching a predicate. */
function client() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    inbox.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.ok(m); }
  };
  const opened = new Promise((ok) => { ws.onopen = ok; });
  return {
    async send(m) { await opened; ws.send(JSON.stringify(m)); },
    next(pred, ms = 4000) {
      const hit = inbox.find(pred);
      if (hit) { inbox.splice(inbox.indexOf(hit), 1); return Promise.resolve(hit); }
      return new Promise((ok, no) => {
        const w = { pred, ok: (m) => { inbox.splice(inbox.indexOf(m), 1); clearTimeout(t); ok(m); } };
        const t = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); no(new Error('timed out waiting for message')); }, ms);
        waiters.push(w);
      });
    },
    close() { ws.close(); },
  };
}
const ID_A = 'a'.repeat(32);
const ID_B = 'b'.repeat(32);

test('static server only exposes the browser game', async () => {
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/src/engine.js`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/serve.mjs`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${port}/server/rooms.mjs`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${port}/package.json`)).status, 404);
});

test('cleanAction strips forced dice and unknown actions', () => {
  assert.deepEqual(cleanAction({ type: 'roll', dice: [6, 6] }), { type: 'roll' });
  assert.equal(cleanAction({ type: 'hack' }), null);
  assert.equal(cleanAction({ type: 'build', index: 99 }), null);
  assert.deepEqual(cleanAction({ type: 'proposeTrade', toId: 'p2', give: { money: -5, tiles: [1, 1, 'x'] }, get: {} }),
    { type: 'proposeTrade', toId: 'p2', give: { money: 0, tiles: [1], pardons: [] }, get: { money: 0, tiles: [], pardons: [] } });
});

test('create, join, add a bot, start and play over WebSocket', async () => {
  const a = client();
  const b = client();
  await a.send({ t: 'create', clientId: ID_A, name: 'Asha', settings: { shuffleOrder: false, turnTimer: false } });
  const room = await a.next((m) => m.t === 'room');
  assert.match(room.code, /^[A-Z2-9]{5}$/);
  assert.equal(room.you.host, true);

  await b.send({ t: 'join', clientId: ID_B, code: room.code.toLowerCase(), name: 'Bilal<script>' });
  const joined = await b.next((m) => m.t === 'room' && m.seats.length === 2);
  assert.equal(joined.seats[1].name, 'Bilalscript'); // markup characters stripped
  assert.equal(joined.you.host, false);

  // only the host can add bots / start
  await b.send({ t: 'addBot' });
  await a.send({ t: 'addBot' });
  const withBot = await a.next((m) => m.t === 'room' && m.seats.length === 3);
  assert.equal(withBot.seats[2].isBot, true);

  await a.send({ t: 'start' });
  const started = await a.next((m) => m.t === 'room' && m.started);
  assert.equal(started.you.pid, 'p1');
  const s0 = await a.next((m) => m.t === 'state');
  assert.equal(s0.state.players.length, 3);
  assert.equal(s0.state.rng, undefined, 'RNG seed is never sent');
  assert.equal(s0.state.decks.fortune.cards, undefined, 'deck order is never sent');
  await b.next((m) => m.t === 'state');

  // Bilal (p2) cannot move on Asha's turn
  await b.send({ t: 'act', action: { type: 'roll' } });
  assert.match((await b.next((m) => m.t === 'error')).msg, /turn/i);

  // Asha rolls; forced dice are ignored; both clients get the new state
  await a.send({ t: 'act', action: { type: 'roll', dice: [6, 6] } });
  const s1 = await a.next((m) => m.t === 'state' && m.state.rolled);
  const d = s1.state.fx.filter((f) => f.type === 'dice');
  assert.ok(d.length >= 1);
  await b.next((m) => m.t === 'state' && m.state.rolled);
  a.close(); b.close();
});

test('joining an unknown room fails cleanly', async () => {
  const c = client();
  await c.send({ t: 'join', clientId: 'c'.repeat(32), code: 'ZZZZZ', name: 'X' });
  assert.match((await c.next((m) => m.t === 'error')).msg, /no room/i);
  c.close();
});

// Peer-to-peer hosting runs the same Lobby in the host's tab with in-memory/data-channel connections.
test('p2p host lobby: fixed room code, joiners cannot create rooms', async () => {
  const { Lobby } = await import('../src/rooms.js');
  const lobby = new Lobby({ maxRooms: 1, newCode: () => 'HOST7' });
  const conns = [];
  const conn = () => { const box = []; const c = { box, send: (m) => box.push(structuredClone(m)), close() {}, onmessage: null, onclose: null }; conns.push(c); return c; };
  try {
    const host = conn();
    lobby.connect(host);
    host.onmessage({ t: 'create', clientId: ID_A, name: 'Host' });
    assert.equal(host.box.at(-1).code, 'HOST7');
    const guest = conn();
    lobby.connect(guest, { canCreate: false });
    guest.onmessage({ t: 'create', clientId: ID_B, name: 'Sneaky' });
    assert.equal(guest.box.at(-1).t, 'error');
    guest.onmessage({ t: 'join', clientId: ID_B, code: 'host7', name: 'Guest' });
    const view = guest.box.at(-1);
    assert.equal(view.t, 'room');
    assert.equal(view.seats.length, 2);
    assert.equal(view.you.host, false);
    guest.onmessage({ t: 'start', clientId: ID_B });
    assert.ok(!guest.box.some((m) => m.t === 'state'), 'only the host can start');
    host.onmessage({ t: 'start', clientId: ID_A });
    const st = guest.box.find((m) => m.t === 'state');
    assert.ok(st && !('rng' in st.state), 'players never see the seed');
  } finally { for (const c of conns) c.onclose?.(); lobby.close(); }
});
