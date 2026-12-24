// Checks everything a player's browser receives from the room owner before the UI touches it.
// In peer-to-peer games the room owner is another player's browser, which could be modified, so its
// messages are treated as untrusted input:
//   - only known message types get through;
//   - strings lose the characters that could break out of HTML text or attributes (< > " ` \) and control characters;
//   - colours must be #rrggbb, player ids must be p1..p8, numbers must be finite;
//   - object keys must be plain identifiers (no __proto__ / constructor), sizes and nesting are capped;
//   - the board's fixed data (names, prices, groups, icons) always comes from this copy of the game,
//     never from the host; only ownership, buildings and mortgages are taken from the message.
// The UI also escapes text and the page has a Content-Security-Policy, so this is one of several layers.
import { TILES } from './board.js';
import { isProperty } from './engine.js';

const TYPES = new Set(['room', 'state', 'error', 'kicked', 'left', 'hello']);
const HEX = /^#[0-9a-fA-F]{6}$/;
const PID = /^p[1-8]$/;
const KEY = /^[A-Za-z0-9_-]{1,40}$/;
const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const ROOM_CODE = /^[A-Z2-9]{5}$/;
const MAX_DEPTH = 10;
const MAX_ARRAY = 1000;
const MAX_KEYS = 200;
const MAX_STRING = 600;

const isIdKey = (k) => k === 'id' || /Id$/.test(k) || k === 'debtTo' || k === 'pardonHolder' || k === 'pid';
const cleanText = (v) => String(v).replace(/[\u0000-\u001f\u007f<>"`\\]/g, '').slice(0, MAX_STRING);

/** Deep-cleans any JSON value. `key` is the property name the value sits under (arrays pass theirs on). */
export function clean(v, key = '', depth = 0) {
  if (depth > MAX_DEPTH || v === null || v === undefined) return null;
  switch (typeof v) {
    case 'number': return Number.isFinite(v) ? v : 0;
    case 'boolean': return v;
    case 'string':
      if (/colou?r$/i.test(key)) return HEX.test(v) ? v : '#888888';
      if (isIdKey(key)) return PID.test(v) ? v : null;
      return cleanText(v);
    case 'object': {
      if (Array.isArray(v)) return v.slice(0, MAX_ARRAY).map((x) => clean(x, key, depth + 1));
      const out = {};
      let n = 0;
      for (const k of Object.keys(v)) {
        if (BAD_KEYS.has(k) || !KEY.test(k) || ++n > MAX_KEYS) continue;
        out[k] = clean(v[k], k, depth + 1);
      }
      return out;
    }
    default: return null;
  }
}

const int = (v, min, max, dflt) => (Number.isInteger(v) && v >= min && v <= max ? v : dflt);

function cleanState(raw) {
  const s = clean(raw);
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  // players: 2..8 objects with distinct p1..p8 ids
  if (!Array.isArray(s.players) || s.players.length < 2 || s.players.length > 8) return null;
  const ids = new Set();
  for (const p of s.players) {
    if (!p || typeof p !== 'object' || !p.id || ids.has(p.id)) return null;
    ids.add(p.id);
    p.name = typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 18) : 'Player';
    p.money = Number.isFinite(p.money) ? p.money : 0;
    p.position = int(p.position, 0, TILES.length - 1, 0);
    p.bankrupt = !!p.bankrupt;
    p.isBot = !!p.isBot;
  }
  const known = (id) => (ids.has(id) ? id : null);
  // board: fixed data from our own copy, only the changing parts from the message
  const given = Array.isArray(s.blocks) ? s.blocks : [];
  s.blocks = TILES.map((t, index) => {
    const b = { ...structuredClone(t), index };
    const g = given[index] && typeof given[index] === 'object' ? given[index] : {};
    if (isProperty(t)) { b.ownerId = known(g.ownerId); b.mortgaged = !!g.mortgaged; }
    if (t.type === 'city') b.level = int(g.level, 0, 5, 0);
    return b;
  });
  s.current = int(s.current, 0, s.players.length - 1, 0);
  s.dice = Array.isArray(s.dice) && s.dice.length === 2 ? s.dice.map((d) => int(d, 1, 6, 1)) : [1, 1];
  s.winnerId = known(s.winnerId);
  for (const k of ['trades', 'log', 'fx']) if (!Array.isArray(s[k])) s[k] = [];
  for (const k of ['jail', 'holiday', 'stats', 'tileRent', 'decks', 'settings']) if (!s[k] || typeof s[k] !== 'object' || Array.isArray(s[k])) s[k] = {};
  s.trades = s.trades.filter((t) => t && typeof t === 'object' && known(t.fromId) && known(t.toId) && Number.isInteger(t.id));
  s.log = s.log.filter((l) => l && typeof l === 'object' && typeof l.text === 'string');
  s.fx = s.fx.filter((f) => f && typeof f === 'object' && typeof f.type === 'string' && Number.isInteger(f.id));
  if (s.auction && (typeof s.auction !== 'object' || !Number.isInteger(s.auction.index) || !TILES[s.auction.index])) s.auction = null;
  return s;
}

function cleanRoom(m) {
  if (typeof m.code !== 'string' || !ROOM_CODE.test(m.code) || !Array.isArray(m.seats) || m.seats.length > 8) return null;
  const you = m.you && typeof m.you === 'object' ? m.you : {};
  return {
    t: 'room', code: m.code, started: !!m.started,
    settings: m.settings && typeof m.settings === 'object' && !Array.isArray(m.settings) ? m.settings : {},
    you: { seat: int(you.seat, -1, 7, -1), pid: you.pid ?? null, host: !!you.host },
    seats: m.seats.filter((x) => x && typeof x === 'object').map((x) => ({
      name: typeof x.name === 'string' && x.name.trim() ? x.name.slice(0, 18) : 'Player',
      color: x.color, isBot: !!x.isBot, online: !!x.online, host: !!x.host,
    })),
  };
}

/** Returns a safe copy of a message from the room owner, or null to drop it. */
export function fromHost(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !TYPES.has(raw.t)) return null;
  const m = clean(raw);
  switch (m.t) {
    case 'room': return cleanRoom(m);
    case 'state': {
      const state = cleanState(m.state);
      return state ? { t: 'state', now: Number.isFinite(m.now) ? m.now : Date.now(), game: int(m.game, 0, 1e9, 0), state } : null;
    }
    case 'error': return { t: 'error', msg: typeof m.msg === 'string' ? m.msg.slice(0, 200) : 'Something went wrong.' };
    default: return { t: m.t };
  }
}
