import {
  createGame, act, tick, GameError, DEFAULT_SETTINGS, RULES,
  currentPlayer, player, activePlayers, isProperty, inJail, onHoliday, canRoll, canRollAgain, canBuy, canEndTurn,
  rentFor, ownsFullSet, groupHasBuildings, buildCost, mortgageValue, unmortgageCost, pardonCards, clockDeadline,
  netWorth, standings,
} from './engine.js';
import { GROUPS, PLAYER_COLORS, CURRENCY as CUR } from './board.js';
import { botTurnAction, botAuctionBid, botTradeResponse } from './bots.js';
import { Net } from './net.js';
import { HostNet, JoinNet, canHideIp } from './p2p.js';
import { sfx, unlockAudio, isMuted, setMuted } from './sound.js';
import { diceMarkup, setDice, floatText, confetti, wait, reducedMotion, coinBurst, coinFly, stamp, banner } from './effects.js';

const SAVE_KEY = 'boomtown.save.v2';
// ?preview=<screen> opens a demo game straight into one UI screen (see setupPreview at the end).
const PREVIEW = new URLSearchParams(location.search).get('preview');
const LOBBY_KEY = 'boomtown.lobby.v2';
const BOT_NAMES = ['Penny Pincher', 'Rusty Rivets', 'Mabel Money', 'Ziggy Zoning', 'Otto Ledger', 'Juno Gold', 'Barney Brick', 'Clara Coin'];
const TILE_ICON = { start: '🚀', jail: '🔒', holiday: '🏝️', gotojail: '🚓', station: '✈️', fortune: '🎁', mystery: '❓', tax: '🧾' };
const flagHtml = (g, cls = '') => { const f = GROUPS[g].flag; return `<span class="flag ${cls}" title="${GROUPS[g].name}" style="--f1:${f.stripes[0]};--f2:${f.stripes[1]};--f3:${f.stripes[2]}"><span>${f.symbol}</span></span>`; };
const tileIcon = (b) => b.type === 'corner' ? TILE_ICON[b.kind] : b.type === 'city' ? GROUPS[b.group].code : b.type === 'card' ? TILE_ICON[b.deck] : b.type === 'utility' ? b.icon : TILE_ICON[b.type];

const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Amounts use Indian digit grouping: ₹1,500 · ₹1,00,000
const NUM = new Intl.NumberFormat('en-IN');
const money = (n) => `${n < 0 ? '-' : ''}${CUR}${NUM.format(Math.abs(n))}`;
// Text colour for a player marker: dark on light colours, white on dark ones (WCAG relative luminance).
const ink = (hex) => {
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#0b1020' : '#ffffff';
};
const initial = (name) => esc((name.trim()[0] || '?').toUpperCase());

let state = null;
// Online play: null for local games. Otherwise { net, code, pid, host, seats, settings, game, offset }.
let online = null;
// Peer-to-peer (the host's tab runs the room, works on any static host) unless ?net=server asks for the Node server.
const NET_MODE = new URLSearchParams(location.search).get('net') === 'server' ? 'server' : 'p2p';
/** Can this screen act for player p? Online: only your own seat. Local: any human (hot-seat). */
const canControl = (p) => (online ? !!p && p.id === online.pid : !!p && !p.isBot);
/** Clock time aligned with the server in online games (turn timer, auction bar). */
const serverNow = () => Date.now() + (online?.offset || 0);
let selected = null;
let botTimer = null;
let animating = false;
let fxCursor = 0;
let tokenAt = {};
let prevMoney = {};
let prevTurnKey = null;
let tileEls = [];
let tradeDraft = null;

// ================= storage =================
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  del(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

// ================= lobby =================
const SETTING_META = [
  ['startingCash', 'Starting cash', 'Money each player starts with.', [500, 1000, 1500, 2000, 2500, 3000]],
  ['doubleRentOnFullSet', 'Double rent on full sets', 'Owning a whole set doubles the base rent of its empty cities.'],
  ['holidayCash', 'Holiday jackpot', 'Taxes and fees fill a pot that whoever lands on Holiday collects.'],
  ['auction', 'Auctions', 'Skipped properties go to the highest bidder.'],
  ['noRentInJail', 'No rent from Lockup', 'Owners sitting in Lockup collect no rent.'],
  ['mortgage', 'Mortgages', 'Borrow half a property\'s price. No rent while mortgaged.'],
  ['evenBuild', 'Even building', 'Build and sell houses evenly across a set.'],
  ['shuffleOrder', 'Random turn order', 'Shuffle who goes first.'],
  ['turnTimer', 'Turn timer', '20 s per turn plus a time bank. Idle players get auto-played.'],
];

let lobby = store.get(LOBBY_KEY) || {
  players: [
    { name: 'You', color: PLAYER_COLORS[0], isBot: false },
    { name: BOT_NAMES[0], color: PLAYER_COLORS[1], isBot: true },
    { name: BOT_NAMES[1], color: PLAYER_COLORS[2], isBot: true },
    { name: BOT_NAMES[2], color: PLAYER_COLORS[3], isBot: true },
  ],
  settings: { ...DEFAULT_SETTINGS },
};
lobby.settings = { ...DEFAULT_SETTINGS, ...lobby.settings };
if (typeof lobby.hideIp !== 'boolean') lobby.hideIp = true; // online: connect through a relay so other players never see your IP

const nextColor = () => PLAYER_COLORS.find((c) => !lobby.players.some((p) => p.color === c)) || PLAYER_COLORS[0];

function renderLobby() {
  $('#player-list').innerHTML = lobby.players.map((p, i) => `
    <li>
      <button class="gem" style="--c:${p.color};--t:${ink(p.color)}" data-lobby="color" data-i="${i}" aria-label="Change colour of ${esc(p.name)}"><b>${initial(p.name)}</b></button>
      <input type="text" name="player-${i + 1}" autocomplete="off" spellcheck="false" maxlength="18" value="${esc(p.name)}" data-lobby-name="${i}" aria-label="Player ${i + 1} name">
      <span class="chip">${p.isBot ? '🤖 Bot' : '🙂 Human'}</span>
      <button class="icon-btn" data-lobby="remove" data-i="${i}" aria-label="Remove player" ${lobby.players.length <= 2 ? 'disabled' : ''}>✕</button>
    </li>`).join('');
  const cfg = online?.code ? online.settings : lobby.settings;
  const locked = online?.code && !online.host ? 'disabled' : '';
  $('#settings').innerHTML = SETTING_META.map(([key, label, help, options]) => `
    <div class="setting">
      <div><b>${label}</b><small>${help}</small></div>
      ${options
        ? `<select data-setting="${key}" aria-label="${label}" ${locked}>${options.map((o) => `<option value="${o}" ${cfg[key] === o ? 'selected' : ''}>${money(o)}</option>`).join('')}</select>`
        : `<label class="switch"><input type="checkbox" data-setting="${key}" aria-label="${label}" ${cfg[key] ? 'checked' : ''} ${locked}><span></span></label>`}
    </div>`).join('');
  const saved = store.get(SAVE_KEY);
  $('#resume').innerHTML = saved && saved.phase === 'playing'
    ? `<button class="btn amber" data-lobby="resume">▶ Continue saved game · turn ${saved.turnCount}</button>` : '';
  store.set(LOBBY_KEY, lobby);
  const hide = $('#hide-ip');
  if (hide) {
    hide.checked = lobby.hideIp;
    $('#privacy-on').hidden = NET_MODE !== 'p2p' || !canHideIp;
    $('#privacy-off').hidden = NET_MODE !== 'p2p' || canHideIp;
  }
  renderOnlineRoom();
}

document.addEventListener('input', (e) => {
  const i = e.target.dataset.lobbyName;
  if (i !== undefined) {
    lobby.players[i].name = e.target.value;
    const gem = e.target.parentElement.querySelector('.gem b');
    if (gem) gem.textContent = (e.target.value.trim()[0] || '?').toUpperCase();
    store.set(LOBBY_KEY, lobby);
  }
  if (e.target.id === 'hide-ip') { lobby.hideIp = e.target.checked; store.set(LOBBY_KEY, lobby); }
  const key = e.target.dataset.setting;
  if (key) {
    lobby.settings[key] = e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value);
    store.set(LOBBY_KEY, lobby);
    if (online?.code && online.host) online.net.send({ t: 'settings', settings: { ...online.settings, [key]: lobby.settings[key] } });
  }
});

function lobbyClick(btn) {
  const i = Number(btn.dataset.i);
  const myName = () => (lobby.players.find((p) => !p.isBot)?.name || 'Player').trim();
  switch (btn.dataset.lobby) {
    case 'online-create':
      if (online) return;
      toast(NET_MODE === 'p2p' ? 'Opening a room…' : 'Creating a room…', 'info');
      goOnline('host').net.send({ t: 'create', name: myName(), settings: lobby.settings });
      return;
    case 'online-join': {
      const code = $('#join-code').value.trim().toUpperCase();
      if (!/^[A-Z2-9]{5}$/.test(code)) { toast('Enter the 5-letter room code.'); $('#join-code').focus(); return; }
      if (online) return;
      toast('Connecting to room ' + code + '…', 'info');
      goOnline('join', code).net.send({ t: 'join', code, name: myName() });
      return;
    }
    case 'online-bot': online?.net.send({ t: 'addBot' }); return;
    case 'online-kick': online?.net.send({ t: 'removeSeat', seat: i }); return;
    case 'online-start': online?.net.send({ t: 'start' }); return;
    case 'online-leave': leaveOnline(); return;
    case 'copy-code':
      navigator.clipboard?.writeText(online?.code ?? '').then(() => toast('Room code copied.', 'info'), () => toast('Room code: ' + (online?.code ?? ''), 'info'));
      return;
    case 'add-human':
    case 'add-bot': {
      if (lobby.players.length >= 8) return toast('Eight players maximum.');
      const isBot = btn.dataset.lobby === 'add-bot';
      const name = isBot ? BOT_NAMES.find((n) => !lobby.players.some((p) => p.name === n)) || 'Bot' : `Player ${lobby.players.length + 1}`;
      lobby.players.push({ name, color: nextColor(), isBot });
      break;
    }
    case 'remove': if (lobby.players.length > 2) lobby.players.splice(i, 1); break;
    case 'color': {
      const p = lobby.players[i];
      const taken = new Set(lobby.players.filter((x) => x !== p).map((x) => x.color));
      let idx = PLAYER_COLORS.indexOf(p.color);
      for (let k = 0; k < PLAYER_COLORS.length; k++) { idx = (idx + 1) % PLAYER_COLORS.length; if (!taken.has(PLAYER_COLORS[idx])) break; }
      p.color = PLAYER_COLORS[idx];
      break;
    }
    case 'start': {
      const players = lobby.players.map((p, k) => ({ ...p, name: p.name.trim() || `Player ${k + 1}` }));
      try {
        state = createGame({ players, settings: lobby.settings, seed: Math.floor(Math.random() * 2 ** 31), now: Date.now() });
      } catch (err) { return toast(err.message); }
      selected = null;
      showGame();
      return;
    }
    case 'resume': {
      state = store.get(SAVE_KEY);
      if (!state) return;
      state.fx ??= []; state.fxSeq ??= 0;
      if (state.clock) state.clock.startedAt = Date.now(); // time away doesn't count
      if (state.auction) state.auction.endsAt = Date.now() + RULES.auctionStartMs;
      showGame();
      return;
    }
  }
  renderLobby();
}

function showLobby() {
  hideResults();
  document.body.classList.remove('in-game');
  clearTimeout(botTimer); botTimer = null;
  state = null;
  hideTileCard();
  $('#game').classList.add('hidden');
  $('#lobby').classList.remove('hidden');
  renderLobby();
}

function showGame() {
  document.body.classList.add('in-game');
  $('#feed').innerHTML = ''; // fresh feed for a new or resumed game
  $('#lobby').classList.add('hidden');
  $('#game').classList.remove('hidden');
  buildBoard();
  fxCursor = state.fxSeq;
  prevMoney = Object.fromEntries(state.players.map((p) => [p.id, p.money]));
  prevTurnKey = null;
  setDice($('#dice'), state.dice, false);
  requestAnimationFrame(() => { syncTokens(); render(); });
  hideResults();
  if (state.phase === 'ended') { confetti(2500); setTimeout(showResults, 600); }
}

// ================= online play =================
/** role: 'host' (create a room) or 'join' (with code). */
function goOnline(role, code) {
  if (online) return online;
  online = { code: null, pid: null, host: false, seats: [], settings: lobby.settings, game: 0, offset: 0 };
  const mine = online;
  const handlers = {
    room: onRoom,
    state: onState,
    error: (m) => { sfx.error(); toast(m.msg); },
    kicked: () => { toast('The host removed you from the room.'); leaveOnline(false); },
    closed: () => { if (online?.code) toast('Connection lost. Reconnecting…', 'info'); },
    failed: (m) => { if (online !== mine) return; sfx.error(); toast(m.msg); leaveOnline(false); },
    hostLeft: () => { if (online !== mine) return; toast('The host closed the room.'); leaveOnline(false); },
  };
  if (NET_MODE === 'server') online.net = new Net(handlers);
  else {
    const opts = { relayOnly: lobby.hideIp };
    online.net = role === 'host' ? new HostNet(handlers, opts) : new JoinNet(handlers, code, opts);
  }
  return online;
}
// A peer-to-peer host's tab *is* the room: warn before closing or reloading it.
addEventListener('beforeunload', (e) => {
  if (online?.code && online.net.isHost && online.seats.some((s) => !s.isBot && !s.host)) e.preventDefault();
});
function leaveOnline(tell = true) {
  if (!online) return;
  if (tell) online.net.send({ t: 'leave' });
  const net = online.net;
  setTimeout(() => net.stop(), 200);
  online = null;
  document.body.classList.remove('online', 'hosting');
  state = null;
  showLobby();
}
function onRoom(m) {
  if (!online) return; // a late message after leaving
  Object.assign(online, { code: m.code, pid: m.you.pid, host: m.you.host, seats: m.seats, settings: m.settings });
  document.body.classList.add('online');
  document.body.classList.toggle('hosting', !!online.net.isHost);
  if (!m.started && !$('#lobby').classList.contains('hidden')) renderLobby();
  if (state) renderTrades();
}
function onState(m) {
  if (!online) return;
  online.offset = m.now - Date.now();
  const fresh = m.game !== online.game;
  online.game = m.game;
  state = m.state;
  try {
    if (fresh || $('#game').classList.contains('hidden')) { selected = null; showGame(); } else commit();
  } catch (err) {
    // the room owner sent a game this screen can't show (e.g. a modified host): leave instead of half-working
    console.error(err);
    toast('The host sent game data this screen cannot show. You left the room.');
    leaveOnline(false);
  }
}
function renderOnlineRoom() {
  const box = $('#online-room');
  const inRoom = !!online?.code;
  document.body.classList.toggle('in-room', inRoom);
  if (!inRoom) { box.innerHTML = ''; return; }
  const seat = (s, i) => `<li>
      <span class="gem" style="--c:${s.color};--t:${ink(s.color)}"><b>${initial(s.name)}</b></span>
      <span class="seat-name">${esc(s.name)}${s.host ? ' <span class="crown" title="Host">👑</span>' : ''}</span>
      <span class="chip">${s.isBot ? '🤖 Bot' : s.online ? '🟢 Online' : '⚪ Away'}</span>
      ${online.host && !s.host ? `<button class="icon-btn" data-lobby="online-kick" data-i="${i}" aria-label="Remove ${esc(s.name)}">✕</button>` : ''}</li>`;
  box.innerHTML = `<h2>Online room</h2>
    <div class="room-code"><span class="k">Room code</span><span class="v">${esc(online.code)}</span><button class="btn small" data-lobby="copy-code">Copy</button></div>
    <ul class="player-list">${online.seats.map(seat).join('')}</ul>
    <div class="row">${online.host ? '<button class="btn ghost" data-lobby="online-bot">+ Bot</button>' : ''}<button class="btn ghost" data-lobby="online-leave">Leave room</button></div>
    ${online.host
      ? `<button class="btn primary big" data-lobby="online-start" ${online.seats.length < 2 ? 'disabled' : ''}>Start online game <span aria-hidden="true">→</span></button>`
      : '<p class="hint">Waiting for the host to start the game…</p>'}
    ${online.net.isHost ? '<p class="hint">You are hosting: the game runs in this tab. Keep it open until the game ends.</p>' : ''}`;
}

// ================= results screen =================
const ZERO_STATS = { rentPaid: 0, rentEarned: 0, bought: 0, spent: 0, laps: 0, taxes: 0, cards: 0, jailed: 0, built: 0, trades: 0, auctionsWon: 0, peakCash: 0 };
function showResults() {
  if (!state || state.phase !== 'ended') return;
  const s = state;
  const st = (id) => ({ ...ZERO_STATS, ...(s.stats?.[id] || {}) });
  const order = standings(s);
  const worth = (p) => (p.bankrupt ? 0 : netWorth(s, p.id));
  const gem = (p, cls = 'avatar') => `<span class="${cls}" style="--c:${p.color};--t:${ink(p.color)}">${initial(p.name)}</span>`;
  const place = (p, rank) => p ? `<div class="place p${rank}">
      ${rank === 1 ? '<span class="crown" aria-hidden="true">👑</span>' : ''}${gem(p)}
      <span class="pname">${esc(p.name)}</span>
      ${p.bankrupt ? `<span class="out">Out on turn ${p.outTurn ?? '?'}</span>` : `<span class="worth"><i class="coin" aria-hidden="true"></i>${money(worth(p))}</span>`}
      <div class="step">${rank}</div></div>` : '<div></div>';
  // highlights
  const best = (fn) => order.reduce((a, p) => (fn(p) > fn(a) ? p : a), order[0]);
  const hl = [];
  const tileRent = Object.entries(s.tileRent || {}).sort((a, b) => b[1] - a[1])[0];
  if (tileRent) hl.push(['💎', 'Top earning place', `${esc(s.blocks[tileRent[0]].name)} · ${money(tileRent[1])}`]);
  const landlord = best((p) => st(p.id).rentEarned);
  if (st(landlord.id).rentEarned) hl.push(['🏦', 'Landlord', `${esc(landlord.name)} · ${money(st(landlord.id).rentEarned)} rent`]);
  const spender = best((p) => st(p.id).spent);
  if (st(spender.id).spent) hl.push(['🛍️', 'Big spender', `${esc(spender.name)} · ${money(st(spender.id).spent)}`]);
  const traveller = best((p) => st(p.id).laps);
  if (st(traveller.id).laps) hl.push(['🚀', 'Most laps', `${esc(traveller.name)} · ${st(traveller.id).laps}`]);
  const jailbird = best((p) => st(p.id).jailed);
  if (st(jailbird.id).jailed) hl.push(['🔒', 'Jailbird', `${esc(jailbird.name)} · ${st(jailbird.id).jailed}×`]);
  const cols = [['Worth', (p) => money(worth(p))], ['Rent in', (p) => money(st(p.id).rentEarned)], ['Rent out', (p) => money(st(p.id).rentPaid)],
    ['Bought', (p) => st(p.id).bought], ['Built', (p) => st(p.id).built], ['Laps', (p) => st(p.id).laps], ['Tax', (p) => money(st(p.id).taxes)],
    ['Trades', (p) => st(p.id).trades], ['Lockup', (p) => st(p.id).jailed], ['Peak cash', (p) => money(Math.max(st(p.id).peakCash, s.settings.startingCash))]];
  let el = document.getElementById('results');
  if (!el) { el = document.createElement('div'); el.id = 'results'; el.className = 'results'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'results-title'); document.body.appendChild(el); }
  el.innerHTML = `<div class="results-card">
    <h2 id="results-title">Game over</h2>
    <div class="sub">${esc(order[0]?.name ?? 'Nobody')} ${/^you$/i.test(order[0]?.name?.trim() ?? '') ? 'win' : 'wins'} after ${s.turnCount} turns</div>
    <div class="podium">${place(order[1], 2)}${place(order[0], 1)}${place(order[2], 3)}</div>
    ${hl.length ? `<div class="highlights">${hl.map(([i, k, v]) => `<div class="highlight"><span class="hi-icon" aria-hidden="true">${i}</span><span class="hi-k">${k}</span><span class="hi-v">${v}</span></div>`).join('')}</div>` : ''}
    <div class="stats-wrap"><table class="stats-table"><thead><tr><th>Player</th>${cols.map(([h]) => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${order.map((p) => `<tr><td><span class="who"><i style="--c:${p.color}"></i>${esc(p.name)}</span></td>${cols.map(([, f]) => `<td>${f(p)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="actions">${!online || online.host ? '<button class="btn primary big" data-act="rematch">Rematch</button>' : '<span class="hint">Waiting for the host to start a rematch…</span>'}<button class="btn" data-act="new-game">Lobby</button><button class="btn ghost" data-act="close-results">View board</button></div>
  </div>`;
  el.classList.remove('hidden');
  el.querySelector('[data-act="rematch"]')?.focus({ preventScroll: true });
}
function hideResults() { document.getElementById('results')?.classList.add('hidden'); }

// ================= board construction =================
function gridPos(i) {
  if (i <= 10) return { row: 1, col: i + 1, side: 'top' };
  if (i < 20) return { row: i - 9, col: 11, side: 'right' };
  if (i <= 30) return { row: 11, col: 11 - (i - 20), side: 'bottom' };
  return { row: 11 - (i - 30), col: 1, side: 'left' };
}

function buildBoard() {
  const board = $('#board');
  board.querySelectorAll('.tile').forEach((t) => t.remove());
  $('#dice').innerHTML = diceMarkup();
  tileEls = state.blocks.map((b) => {
    const { row, col, side } = gridPos(b.index);
    const el = document.createElement('button');
    el.className = `tile ${side} ${b.type === 'corner' ? `corner ${b.kind}` : b.type}`;
    el.style.gridRow = row;
    el.style.gridColumn = col;
    el.dataset.tile = b.index;
    if (b.type === 'city') {
      el.style.setProperty('--g', GROUPS[b.group].color);
      el.classList.add('city');
    }
    const icon = tileIcon(b);
    // The strip on the inner edge stays neutral until someone buys the property, then takes the owner's colour.
    const band = b.type === 'city' ? ''
      : b.type === 'station' ? `<span class="band"><span class="code">${b.short}</span></span>`
      : b.type === 'utility' ? '<span class="band"></span>' : '';
    // Glass background on city tiles only: a large, blurred copy of the state icon.
    const art = b.type === 'city' ? `<span class="art" aria-hidden="true"><i>${GROUPS[b.group].flag.symbol}</i></span>` : '';
    el.style.setProperty('--len', Math.max(5, ...b.name.split(' ').map((w) => w.length)));
    // City avatar: a circle with the city's icon, straddling the tile's inner edge (half on the tile, half outside).
    const flag = b.type === 'city' ? `<span class="avatar" style="--ib:${GROUPS[b.group].iconBg}" title="${esc(b.name)}, ${GROUPS[b.group].name}" aria-hidden="true"><span>${GROUPS[b.group].flag.symbol}</span></span>` : '';
    el.style.setProperty('--i', b.index);
    el.innerHTML = `${art}${flag}${band}<span class="content">${b.type === 'city' ? '' : `<span class="emblem" aria-hidden="true">${icon}</span>`}<span class="name">${esc(b.name)}</span></span><span class="price"></span><span class="houses"></span>`;
    board.insertBefore(el, $('#center'));
    return el;
  });
  $('#tokens').innerHTML = '';
  tokenAt = {};
}

function updateTiles() {
  for (const b of state.blocks) {
    const el = tileEls[b.index];
    if (!el) continue;
    const owner = b.ownerId ? player(state, b.ownerId) : null;
    el.classList.toggle('owned', !!owner);
    el.classList.toggle('mortgaged', !!b.mortgaged);
    if (owner) el.style.setProperty('--o', owner.color); else el.style.removeProperty('--o');
    let price = '';
    // Once bought, the price tag turns into the owner's colour swatch (with their initial) instead of a price.
    if (isProperty(b)) price = owner ? (owner.name.trim()[0] || '?').toUpperCase() : `${money(b.price)}`;
    else if (b.type === 'tax') price = b.percent != null ? `${b.percent}%` : `${money(b.amount)}`;
    else if (b.kind === 'holiday' && state.settings.holidayCash && state.holidayPot) price = `💰 ${money(state.holidayPot)}`;
    else if (b.kind === 'jail') { const n = Object.keys(state.jail).length; price = n ? `${n} inside` : ''; }
    el.querySelector('.price').textContent = price;
    el.classList.toggle('has-houses', b.type === 'city' && b.level > 0);
    const houses = el.querySelector('.houses');
    const want = b.type === 'city' && b.level > 0 ? (b.level === 5 ? '🏨' : '🏠'.repeat(b.level)) : '';
    if (houses.dataset.v !== want) {
      houses.dataset.v = want;
      houses.innerHTML = [...want].filter((c) => c.trim()).map((c) => `<span>${c}</span>`).join('');
    }
    const av = el.querySelector('.avatar');
    if (av) av.dataset.h = b.level === 5 ? '🏨' : b.level > 0 ? `🏠${b.level}` : '';
    el.querySelector('.price').classList.toggle('owner-tag', !!owner && isProperty(b));
    el.setAttribute('aria-label', `${b.name}${owner ? `, owned by ${owner.name}` : price ? `, ${price}` : ''}`);
  }
}

// ================= tokens =================
function tokenEl(p) {
  let el = document.querySelector(`.token[data-pid="${p.id}"]`);
  if (!el) {
    el = document.createElement('div');
    el.className = 'token';
    el.dataset.pid = p.id;
    el.title = p.name;
    el.innerHTML = `<div class="gem" style="--c:${p.color}"></div>`;
    $('#tokens').appendChild(el);
  }
  return el;
}

function tilePoint(index, pid) {
  const el = tileEls[index];
  const board = $('#board');
  if (!el || !board) return { x: 0, y: 0 };
  const cx = el.offsetLeft + el.offsetWidth / 2;
  const cy = el.offsetTop + el.offsetHeight / 2;
  // a piece in motion travels through tile centres and doesn't push the others around
  const moving = new Set([...document.querySelectorAll('.token.moving')].map((t) => t.dataset.pid));
  if (moving.has(pid)) return { x: cx, y: cy, z: 50 };
  const here = state.players.filter((p) => !p.bankrupt && !moving.has(p.id) && tokenAt[p.id] === index);
  const rank = Math.max(0, here.findIndex((p) => p.id === pid));
  const n = here.length;
  if (n <= 1) return { x: cx, y: cy, z: 1 };
  // Several pieces on one tile: fan them out as an overlapping stack along the tile's long side,
  // so every piece stays partly visible. Later pieces sit on top.
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const size = board.offsetWidth * 0.04;
  const along = h > w * 1.15 ? 'y' : w > h * 1.15 ? 'x' : 'xy';
  const long = along === 'y' ? h : along === 'x' ? w : Math.min(w, h) * 1.2;
  const step = Math.max(size * 0.22, Math.min(size * 0.5, (long * 0.82 - size) / (n - 1)));
  const off = (rank - (n - 1) / 2) * step;
  if (along === 'y') return { x: cx, y: cy + off, z: rank + 1 };
  if (along === 'x') return { x: cx + off, y: cy, z: rank + 1 };
  return { x: cx + off * 0.7, y: cy + off * 0.7, z: rank + 1 };
}

const xy = ({ x, y }) => `translate(${x}px, ${y}px)`;
const posOf = (el, fallback) => {
  const mt = /translate\(([-\d.e]+)px, ([-\d.e]+)px\)/.exec(el.style.transform || '');
  return mt ? { x: +mt[1], y: +mt[2] } : fallback;
};

function placeAll() {
  const cur = state.phase === 'playing' ? currentPlayer(state).id : null;
  for (const p of state.players) {
    const el = tokenEl(p);
    el.classList.toggle('out', p.bankrupt);
    el.classList.toggle('current', p.id === cur);
    if (el.classList.contains('moving')) continue; // hop/fly own its position while it travels
    const pt = tilePoint(tokenAt[p.id] ?? p.position, p.id);
    const next = xy(pt);
    const prev = el.style.transform;
    // pieces that shift to make room on a shared tile glide into place
    if (prev && prev !== next && !reducedMotion()) el.animate([{ transform: prev }, { transform: next }], { duration: 320, easing: 'cubic-bezier(.2, .9, .25, 1)' });
    el.style.transform = next;
    el.style.zIndex = pt.z;
  }
}

function syncTokens() {
  for (const p of state.players) tokenAt[p.id] = p.position;
  placeAll();
}

// While a piece moves it is flagged 'moving'; when it lands, everyone on the tile re-stacks.
function startMove(p) { const el = tokenEl(p); el.getAnimations().forEach((a) => a.cancel()); el.classList.add('moving'); el.style.zIndex = 50; placeAll(); }
function endMove(p) { tokenEl(p).classList.remove('moving'); placeAll(); }

async function hop(p, toIndex) {
  const el = tokenEl(p);
  const from = posOf(el, tilePoint(tokenAt[p.id], p.id));
  tokenAt[p.id] = toIndex;
  const to = tilePoint(toIndex, p.id);
  const lift = Math.max(10, tileEls[toIndex].offsetHeight * 0.35);
  if (!reducedMotion()) {
    await el.animate([
      { transform: xy(from) },
      { transform: `translate(${(from.x + to.x) / 2}px, ${(from.y + to.y) / 2 - lift}px) scale(1.15)` },
      { transform: xy(to) },
    ], { duration: 190, easing: 'ease-in-out' }).finished.catch(() => {});
  }
  el.style.transform = xy(to);
  placeAll();
}

async function fly(p, toIndex) {
  const el = tokenEl(p);
  startMove(p);
  const from = posOf(el, tilePoint(tokenAt[p.id], p.id));
  tokenAt[p.id] = toIndex;
  const to = tilePoint(toIndex, p.id);
  if (!reducedMotion()) {
    await el.animate([
      { transform: `${xy(from)} scale(1)`, opacity: 1 },
      { transform: `${xy(from)} scale(.2)`, opacity: 0, offset: 0.4 },
      { transform: `${xy(to)} scale(.2)`, opacity: 0, offset: 0.6 },
      { transform: `${xy(to)} scale(1)`, opacity: 1 },
    ], { duration: 650, easing: 'ease-in-out' }).finished.catch(() => {});
  }
  el.style.transform = xy(to);
  endMove(p);
}

function flashTile(index, cls) {
  const el = tileEls[index];
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), 1000);
}

const pcardEl = (id) => document.querySelector(`.pcard[data-pid="${id}"]`);

// ================= animation queue =================
async function playFx(f) {
  const p = f.playerId ? player(state, f.playerId) : null;
  switch (f.type) {
    case 'dice':
      sfx.dice();
      setDice($('#dice'), f.dice, true);
      await wait(1000);
      break;
    case 'move': {
      if (!p) break;
      const n = Math.abs(f.steps);
      if (n > 12) { await fly(p, f.to); break; }
      const dir = Math.sign(f.steps);
      startMove(p);
      for (let i = 1; i <= n; i++) {
        const idx = (((f.from + dir * i) % 40) + 40) % 40;
        sfx.step();
        await hop(p, idx);
      }
      endMove(p);
      flashTile(f.to, 'landing');
      await wait(120);
      break;
    }
    case 'teleport':
      if (p) await fly(p, f.to);
      break;
    case 'card':
      sfx.card();
      await showCard(f);
      break;
    case 'buy':
      sfx.stamp();
      updateTiles();
      flashTile(f.index, 'flash');
      stamp(tileEls[f.index], 'SOLD!');
      setTimeout(() => sfx.buy(), 120);
      await wait(650);
      break;
    case 'collect': {
      // Launch money: coins burst out of the player's card
      sfx.collect();
      coinBurst(pcardEl(f.playerId), f.reason === 'land' ? 14 : 9);
      await wait(380);
      break;
    }
    case 'rent': {
      // coins fly from the payer to the owner; the payer's card flashes red
      sfx.rent();
      const from = pcardEl(f.playerId);
      from?.classList.remove('hit'); void from?.offsetWidth; from?.classList.add('hit');
      await coinFly(from, pcardEl(f.toId), Math.min(10, 3 + Math.round(f.amount / 60)));
      break;
    }
    case 'pay': {
      sfx.pay();
      const from = pcardEl(f.playerId);
      from?.classList.remove('hit'); void from?.offsetWidth; from?.classList.add('hit');
      await coinFly(from, $('#center'), 5);
      break;
    }
    case 'set': {
      const g = GROUPS[f.group];
      sfx.setDone();
      confetti(1600);
      await banner('Set complete!', `${esc(p?.name ?? '')} owns all of ${esc(g?.name ?? '')}`, g?.flag.symbol ?? '★', g?.color);
      break;
    }
    case 'build': {
      sfx.build();
      updateTiles();
      const h = tileEls[f.index]?.querySelector('.houses');
      if (h) { h.classList.remove('pop'); void h.offsetWidth; h.classList.add('pop'); }
      await wait(260);
      break;
    }
    case 'jail': sfx.jail(); await wait(150); break;
    case 'bankrupt':
      sfx.bankrupt();
      document.querySelector(`.pcard[data-pid="${f.playerId}"]`)?.classList.add('shake');
      await wait(500);
      break;
    case 'win': sfx.win(); confetti(); await wait(900); showResults(); break;
  }
}

async function pumpFx() {
  if (animating || !state) return;
  animating = true;
  renderCenter();
  try {
    while (state) {
      const pending = state.fx.filter((f) => f.id > fxCursor);
      if (!pending.length) break;
      if (pending.length > 30) { fxCursor = pending[pending.length - 1].id; break; } // too far behind: skip ahead
      const next = pending[0];
      fxCursor = next.id;
      try { await playFx(next); } catch (err) { console.warn('animation failed', err); }
    }
  } finally {
    animating = false;
    if (state) { syncTokens(); setDice($('#dice'), state.dice, false); render(); }
  }
}

function showCard(f) {
  return new Promise((resolve) => {
    const el = $('#card-reveal');
    el.className = `card-reveal ${f.deck}`;
    el.innerHTML = `<div class="inner"><div class="deck">${f.deck === 'fortune' ? 'Fortune' : 'Mystery'}</div><div class="icon">${TILE_ICON[f.deck]}</div><p>${esc(f.text)}</p></div>`;
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      el.classList.add('leaving');
      setTimeout(() => { el.classList.add('hidden'); resolve(); }, 280);
    };
    el.onclick = close;
    el.onkeydown = (e) => { if (['Enter', ' ', 'Escape'].includes(e.key)) { e.preventDefault(); close(); } };
    el.focus({ preventScroll: true });
    setTimeout(close, reducedMotion() ? 1500 : 3600);
  });
}

// ================= actions =================
function commit() {
  if (!state) return;
  if (!PREVIEW && !online) store.set(SAVE_KEY, state); // preview games never overwrite your saved game
  if (state.fx.some((f) => f.id > fxCursor)) pumpFx();
  else if (!animating) render();
}

function perform(playerId, action) {
  unlockAudio();
  if (online) { online.net.send({ t: 'act', action }); return true; } // the server validates and broadcasts
  try {
    const result = act(state, playerId, action, Date.now());
    commit();
    return result ?? true;
  } catch (err) {
    sfx.error();
    if (err instanceof GameError) toast(err.message);
    else { console.error(err); toast('Unexpected error: ' + err.message); }
    return null;
  }
}

function runBot(id, chooser) {
  if (!state) return;
  try {
    const action = chooser();
    if (action) {
      if (action.type === 'bid') sfx.bid();
      act(state, id, action, Date.now());
    }
  } catch (err) {
    console.warn('bot action failed', err);
    try { act(state, id, { type: canEndTurn(state, id) ? 'endTurn' : 'bankrupt' }, Date.now()); } catch { /* retry next tick */ }
  }
  commit();
}

function scheduleBots() {
  if (online || !state || state.phase !== 'playing' || botTimer || animating) return;
  const botTrade = state.trades.find((t) => player(state, t.toId)?.isBot);
  if (botTrade) {
    botTimer = setTimeout(() => { botTimer = null; if (state) runBot(botTrade.toId, () => botTradeResponse(state, botTrade.toId, botTrade)); }, 1200);
    return;
  }
  if (state.auction) {
    const bidder = activePlayers(state).find((p) => p.isBot && botAuctionBid(state, p.id));
    if (bidder) botTimer = setTimeout(() => { botTimer = null; if (state?.auction) runBot(bidder.id, () => botAuctionBid(state, bidder.id)); }, 700 + Math.random() * 900);
    return;
  }
  const p = currentPlayer(state);
  if (!p.isBot) return;
  botTimer = setTimeout(() => {
    botTimer = null;
    if (state && !animating && currentPlayer(state).id === p.id) runBot(p.id, () => botTurnAction(state, p.id));
  }, state.rolled ? 650 : 900);
}

setInterval(() => {
  if (!state) return;
  if (!animating && !online && tick(state, Date.now())) commit();
  else { updateClock(); updateAuctionTimer(); }
  scheduleBots();
}, 250);

// ================= rendering =================
function render() {
  if (!state) return;
  updateTiles();
  placeAll();
  renderCenter();
  renderPlayers();
  renderPortfolio();
  renderRoom();
  renderTrades();
  if (selected != null) renderTileCard();
  updateClock();
  $('#sound-btn').textContent = isMuted() ? '🔇' : '🔊';
}

function renderCenter() {
  const s = state;
  const status = $('#status');
  const controls = $('#controls');
  if (s.phase === 'ended') {
    const w = player(s, s.winnerId);
    status.innerHTML = '';
    controls.innerHTML = `<div class="winner-screen"><div class="trophy">🏆</div><h2>${esc(w?.name ?? 'Nobody')} ${/^you$/i.test(w?.name?.trim() ?? '') ? 'win' : 'wins'}!</h2>
      <div class="hint">after ${s.turnCount} turns</div><div class="row" style="justify-content:center">
      <button class="btn primary big" data-act="show-results">🏆 Results</button><button class="btn" data-act="rematch">Rematch</button></div></div>`;
    renderFeed();
    return;
  }
  const p = currentPlayer(s);
  const turnKey = `${s.turnCount}:${p.id}`;
  if (turnKey !== prevTurnKey) {
    if (prevTurnKey !== null && canControl(p)) sfx.turn();
    prevTurnKey = turnKey;
  }
  const you = /^you$/i.test(p.name.trim());
  status.innerHTML = `<span class="gem" style="--c:${p.color};--t:${ink(p.color)};width:2.8cqw;height:2.8cqw"><b style="font-size:1.4cqw">${initial(p.name)}</b></span>
    <span><span class="who">${you ? 'Your' : esc(p.name) + "'s"}</span> turn</span>
    <span class="timer hidden" id="timer" role="timer"><svg viewBox="0 0 44 44" aria-hidden="true"><circle class="track" cx="22" cy="22" r="19"/><circle class="bar" cx="22" cy="22" r="19" stroke-dasharray="119.4" stroke-dashoffset="0"/></svg><span id="timer-text"></span></span>`;
  if (animating) controls.innerHTML = '';
  else if (s.auction) controls.innerHTML = auctionHtml();
  else if (!canControl(p)) controls.innerHTML = `<div class="thinking">${p.isBot ? '🤖' : '⏳'} ${esc(p.name)} is ${p.isBot ? 'thinking' : 'playing'}<span class="dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span></div>`;
  else controls.innerHTML = humanActions(p);
  renderFeed();
}

// The feed is updated incrementally: existing lines stay put, only new entries are added (newest on top),
// so the log never flickers or re-animates when the rest of the UI re-renders.
const FEED_MAX = 60;
function renderFeed() {
  const feed = $('#feed');
  const key = (l, k) => String(l.id ?? `i${k}`);
  const entries = state.log.slice(-FEED_MAX);
  const base = state.log.length - entries.length;
  // ids only grow within a game; if the newest shown line is newer than the log, a different game was loaded
  const top = feed.firstElementChild?.dataset.k;
  const latest = state.log.length ? key(state.log.at(-1), state.log.length - 1) : null;
  if (top && (!latest || (Number(top) > Number(latest)))) feed.innerHTML = '';
  const have = new Set([...feed.children].map((li) => li.dataset.k));
  const initial = have.size === 0;
  // entries from old saves have no id; show them only on the first draw so they never reappear as "new"
  const fresh = entries.map((l, k) => [l, key(l, base + k)]).filter(([l, k]) => !have.has(k) && (initial || l.id != null));
  for (const [l, k] of fresh) {
    const li = document.createElement('li');
    li.dataset.k = k;
    li.innerHTML = `<span>${highlightNames(esc(l.text))}</span>`;
    if (initial) li.classList.add('quiet');
    feed.prepend(li);
  }
  while (feed.children.length > FEED_MAX) feed.lastElementChild.remove();
  if (fresh.length && !initial) feed.scrollTop = 0;
}
function highlightNames(text) {
  let out = text;
  for (const p of state.players) {
    const n = esc(p.name);
    if (n) out = out.split(n).join(`<b style="color:${p.color}">${n}</b>`);
  }
  return out;
}

function humanActions(p) {
  const s = state;
  const out = [];
  if (inJail(s, p.id) && !s.rolled) {
    out.push(`<button class="btn amber" data-act="payJail" ${p.money < RULES.jailFee ? 'disabled' : ''}>Pay ${money(RULES.jailFee)} bail</button>`);
    if (pardonCards(s, p.id).length) out.push(`<button class="btn amber" data-act="usePardon">🎟️ Use pardon</button>`);
  }
  if (canRoll(s, p.id)) {
    const label = canRollAgain(s) ? 'Roll again' : inJail(s, p.id) ? 'Roll for doubles' : 'Roll the dice';
    out.push(`<button class="btn primary big pulse" data-act="roll">🎲 ${label}<span class="key">Space</span></button>`);
  }
  const tile = s.blocks[p.position];
  if (s.canAct && isProperty(tile) && !tile.ownerId) {
    out.push(`<button class="btn primary" data-act="buy" ${canBuy(s, p.id) ? '' : 'disabled'}>Buy for ${money(tile.price)}<span class="key">B</span></button>`);
    if (s.settings.auction && !s.auctionHeld) out.push(`<button class="btn" data-act="auction">🔨 Auction</button>`);
  }
  if (canEndTurn(s, p.id)) out.push(`<button class="btn" data-act="endTurn">End turn<span class="key">Space</span></button>`);
  if (p.money < 0) {
    out.push(`<div class="debt-note">You owe ${money(-p.money)}. Tap one of your properties to sell houses, mortgage it or sell it.</div>`);
    out.push(`<button class="btn danger" data-act="bankrupt">Declare bankruptcy</button>`);
  }
  return out.join('') || '<div class="thinking">…</div>';
}

function auctionHtml() {
  const a = state.auction;
  const tile = state.blocks[a.index];
  const leader = a.bidderId ? player(state, a.bidderId) : null;
  const humans = activePlayers(state).filter(canControl);
  return `<div class="auction">
    <div class="a-head"><span class="a-label">Auction</span><span class="a-tile">${esc(tile.name)}</span><span class="a-list">List price ${money(tile.price)}</span></div>
    <div class="amount" id="auction-amount" aria-live="polite">${a.bid ? money(a.bid) : '—'}</div>
    <div class="a-leader">${leader ? `Highest bid · <span class="who" style="color:${leader.color}">${esc(leader.name)}</span>` : 'No bids yet'}</div>
    <div class="progress"><span id="auction-bar"></span></div>
    <div class="bidders">${humans.map((h) => `<div class="bidder"><span class="who" style="color:${h.color}">${esc(h.name)}</span>
      <span class="steps">${RULES.auctionSteps.map((step) => `<button class="btn small amber" data-bid="${a.bid + step}" data-pid="${h.id}" ${h.money < a.bid + step || a.bidderId === h.id ? 'disabled' : ''}>+${money(step)}</button>`).join('')}</span></div>`).join('')}</div>
  </div>`;
}

function updateAuctionTimer() {
  const bar = $('#auction-bar');
  if (!bar || !state?.auction) return;
  const left = Math.max(0, state.auction.endsAt - serverNow());
  bar.style.width = `${Math.min(100, (left / RULES.auctionStartMs) * 100)}%`;
}

function updateClock() {
  const el = $('#timer');
  if (!el || !state) return;
  const deadline = clockDeadline(state);
  if (deadline == null || state.auction || state.phase !== 'playing') { el.classList.add('hidden'); return; }
  const total = Math.max(1, deadline - state.clock.startedAt);
  const leftMs = Math.max(0, deadline - serverNow());
  const left = Math.ceil(leftMs / 1000);
  el.classList.remove('hidden');
  el.classList.toggle('low', left <= 10);
  el.querySelector('.bar').style.strokeDashoffset = String(119.4 * (1 - leftMs / total));
  el.setAttribute('aria-label', `${left} seconds left this turn`);
  $('#timer-text').textContent = left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : String(left);
  if (left <= 5 && left > 0 && el.dataset.last !== String(left)) { el.dataset.last = String(left); sfx.tick(); }
}

function renderPlayers() {
  const cur = state.phase === 'playing' ? currentPlayer(state).id : null;
  const host = $('#players');
  host.innerHTML = `<h3>Players</h3><div class="players">${state.players.map((p) => {
    const props = state.blocks.filter((b) => b.ownerId === p.id).length;
    const badges = [];
    if (p.isBot) badges.push('🤖 Bot');
    if (inJail(state, p.id)) badges.push(`🔒 Lockup · ${state.jail[p.id]}`);
    if (onHoliday(state, p.id)) badges.push('🏖️ Holiday');
    for (let k = 0; k < pardonCards(state, p.id).length; k++) badges.push('🎟️ Pardon');
    if (props) badges.push(`🏠 ${props}`);
    if (p.debtTo) badges.push(`💸 owes ${esc(player(state, p.debtTo)?.name ?? '')}`);
    if (p.bankrupt) badges.push('Bankrupt');
    return `<div class="pcard ${p.id === cur ? 'turn' : ''} ${p.bankrupt ? 'out' : ''}" data-pid="${p.id}">
      <span class="gem" style="--c:${p.color};--t:${ink(p.color)}"><b>${initial(p.name)}</b></span>
      <div><div class="name">${esc(p.name)}${p.id === cur ? '<span class="turn-tag">Turn</span>' : ''}</div><div class="badges">${badges.map((b) => `<span class="chip">${b}</span>`).join('')}</div></div>
      <div class="money ${p.money < 0 ? 'neg' : ''}"><i class="coin" aria-hidden="true"></i>${money(p.money)}</div>
    </div>`;
  }).join('')}</div>`;
  for (const p of state.players) {
    const before = prevMoney[p.id];
    if (before !== undefined && before !== p.money) {
      const d = p.money - before;
      const card = host.querySelector(`.pcard[data-pid="${p.id}"]`);
      floatText(card, `${d > 0 ? '+' : '-'}${money(Math.abs(d))}`, d > 0 ? 'plus' : 'minus');
    }
    prevMoney[p.id] = p.money;
  }
  const turnCard = host.querySelector('.pcard.turn');
  if (turnCard && turnCard.dataset.pid !== host.dataset.lastTurn) {
    host.dataset.lastTurn = turnCard.dataset.pid;
    turnCard.classList.add('spot');
  }
}

function viewer() {
  if (!state) return null;
  const cur = currentPlayer(state);
  if (online) return player(state, online.pid);
  if (!cur.isBot && !cur.bankrupt) return cur;
  return state.players.find((p) => !p.isBot && !p.bankrupt) || null;
}

function renderPortfolio() {
  const v = viewer();
  if (!v) { $('#portfolio').innerHTML = ''; return; }
  const mine = state.blocks.filter((b) => b.ownerId === v.id);
  const groups = new Map();
  for (const b of mine) {
    const key = b.type === 'city' ? b.group : b.type;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  // Collection view: one card per set with progress (owned / set size); each property is a tappable deed.
  const meta = (key) => GROUPS[key]
    ? { name: GROUPS[key].name, icon: GROUPS[key].flag.symbol, color: GROUPS[key].color, bg: GROUPS[key].iconBg }
    : key === 'station' ? { name: 'Airports', icon: '✈️', color: '#8fb3ff', bg: '#16245e' } : { name: 'Utilities', icon: '⚡', color: '#ffd166', bg: '#3b2a00' };
  const setSize = (key) => state.blocks.filter((b) => (GROUPS[key] ? b.group === key : b.type === key)).length;
  const title = `${/^you$/i.test(v.name.trim()) ? 'Your' : esc(v.name) + "'s"} properties`;
  $('#portfolio').innerHTML = `<div class="card portfolio"><h3>${title}</h3>
    ${mine.length ? `<div class="sets">${[...groups].map(([key, list]) => {
      const mt = meta(key);
      const size = setSize(key);
      const full = list.length === size;
      return `<div class="set ${full ? 'full' : ''}" style="--g:${mt.color};--ib:${mt.bg}">
        <div class="set-head"><span class="set-icon" aria-hidden="true">${mt.icon}</span><span class="set-name">${mt.name}</span></div>
        <div class="set-row"><div class="set-pips" aria-hidden="true">${Array.from({ length: size }, (_, k) => `<i class="${k < list.length ? 'on' : ''}"></i>`).join('')}</div>
          <span class="set-count" title="${list.length} of ${size} owned">${full ? '★ ' : ''}${list.length}/${size}</span></div>
        <div class="deeds">${list.map((b) => `<button class="deed ${b.mortgaged ? 'mortgaged' : ''}" data-tile="${b.index}" aria-label="${esc(b.name)}${b.mortgaged ? ', mortgaged' : ''}">
          <span class="d-name">${esc(b.name)}</span>${b.level ? `<span class="d-bld">${b.level === 5 ? '🏨' : '🏠' + b.level}</span>` : ''}</button>`).join('')}</div>
      </div>`;
    }).join('')}</div>` : '<div class="empty"><span class="empty-icon" aria-hidden="true">🏙️</span><p>No properties yet.<br>Land on a city and buy it!</p></div>'}</div>`;
}

function renderRoom() {
  const s = state;
  const rules = SETTING_META.filter(([k, , , opts]) => !opts && s.settings[k]).map(([, label]) => label);
  $('#room-card').innerHTML = `<div class="card hud">
    <div class="hud-stats">
      <div class="hud-stat"><span class="v">${s.turnCount}</span><span class="k">Turn</span></div>
      <div class="hud-stat"><span class="v">${activePlayers(s).length}<small>/${s.players.length}</small></span><span class="k">Players</span></div>
      ${s.settings.holidayCash ? `<div class="hud-stat"><span class="v">${money(s.holidayPot)}</span><span class="k">Jackpot</span></div>` : ''}
    </div>
    <div class="chips">${rules.map((r) => `<span class="chip">${r}</span>`).join('') || '<span class="chip">Classic rules</span>'}</div>
  </div>`;
}

const describeOffer = (o) => {
  const parts = o.tiles.map((i) => esc(state.blocks[i].name));
  if (o.money) parts.push(`${money(o.money)}`);
  for (const d of o.pardons) parts.push(`${d} pardon`);
  return parts.length ? parts.join(', ') : 'nothing';
};

function renderTrades() {
  const canPropose = state.phase === 'playing' && activePlayers(state).some(canControl) && activePlayers(state).length > 1;
  $('#trades').innerHTML = `<div class="row" style="justify-content:space-between"><h3 style="margin:0">Trades</h3>
    <button class="btn small" data-act="open-trade" ${canPropose ? '' : 'disabled'}>+ New trade</button></div>
    <div style="margin-top:10px">${state.trades.length ? state.trades.map((t) => {
      const from = player(state, t.fromId); const to = player(state, t.toId);
      return `<div class="trade"><div class="t-who"><span style="color:${from.color}">${esc(from.name)}</span> <span class="arrow">→</span> <span style="color:${to.color}">${esc(to.name)}</span></div>
        <div class="cols"><div><small>Gives</small>${describeOffer(t.give)}</div><div><small>Wants</small>${describeOffer(t.get)}</div></div>
        <div class="row t-btns">
          ${canControl(to) ? `<button class="btn small primary" data-trade="acceptTrade" data-id="${t.id}">Accept</button><button class="btn small" data-trade="declineTrade" data-id="${t.id}">Decline</button>` : (to.isBot ? '<span class="hint">🤖 considering…</span>' : `<span class="hint">Waiting for ${esc(to.name)}…</span>`)}
          ${canControl(from) ? `<button class="btn small ghost" data-trade="cancelTrade" data-id="${t.id}">Withdraw</button>` : ''}
        </div></div>`;
    }).join('') : '<p class="hint">Swap properties, cash and pardon cards with other players.</p>'}</div>`;
}

// ================= tile card =================
function renderTileCard() {
  const el = $('#tile-card');
  const b = state.blocks[selected];
  if (!b) return hideTileCard();
  const group = b.type === 'city' ? GROUPS[b.group] : null;
  const owner = b.ownerId ? player(state, b.ownerId) : null;
  const rows = [];
  if (isProperty(b)) rows.push(['Price', `${money(b.price)}`]);
  if (b.type === 'city') {
    ['Rent', '1 house', '2 houses', '3 houses', '4 houses', 'Hotel'].forEach((l, k) => rows.push([l, `${money(b.rents[k])}`, owner && b.level === k]));
    rows.push(['House / hotel cost', `${money(b.housePrice)} / ${money(b.hotelPrice)}`]);
  } else if (b.type === 'station') b.rents.forEach((r, k) => rows.push([`${k + 1} airport${k ? 's' : ''}`, `${money(r)}`]));
  else if (b.type === 'utility') rows.push(['1 utility', 'dice × 4'], ['2 utilities', 'dice × 10']);
  else if (b.type === 'tax') rows.push(['Pay', b.percent != null ? `${b.percent}% of cash` : `${money(b.amount)}`]);
  else if (b.type === 'card') rows.push(['Effect', `Draw a ${b.name} card`]);
  else if (b.kind === 'start') rows.push(['Pass', `+${money(RULES.passReward)}`], ['Land exactly', `+${money(RULES.landReward)}`]);
  else if (b.kind === 'jail') rows.push(['Bail', `${money(RULES.jailFee)}`], ['Max stay', `${RULES.jailTurns} tries`]);
  else if (b.kind === 'holiday') rows.push(['Effect', 'Skip next turn'], ...(state.settings.holidayCash ? [['Jackpot', `${money(state.holidayPot)}`]] : []));
  else if (b.kind === 'gotojail') rows.push(['Effect', 'Straight to Lockup']);
  if (isProperty(b)) {
    rows.push(['Mortgage value', `${money(mortgageValue(b))}`]);
    rows.push(['Owner', owner ? `<span style="color:${owner.color}">◆</span> ${esc(owner.name)}` : 'Bank']);
  }
  const p = state.phase === 'playing' ? currentPlayer(state) : null;
  const btns = [];
  if (p && owner && owner.id === p.id && canControl(p) && !state.auction && !animating) {
    if (b.type === 'city') {
      if (ownsFullSet(state, b.group, p.id) && b.level < 5) btns.push(`<button class="btn small primary" data-act="build" data-i="${b.index}">🏗️ Build · ${money(buildCost(b))}</button>`);
      if (b.level > 0) btns.push(`<button class="btn small" data-act="sellBuilding" data-i="${b.index}">Sell building</button>`);
    }
    if (state.settings.mortgage) {
      btns.push(b.mortgaged
        ? `<button class="btn small amber" data-act="unmortgage" data-i="${b.index}">Lift mortgage · ${money(unmortgageCost(b))}</button>`
        : `<button class="btn small" data-act="mortgage" data-i="${b.index}">Mortgage · +${money(mortgageValue(b))}</button>`);
    }
    const locked = b.type === 'city' && groupHasBuildings(state, b.group);
    btns.push(`<button class="btn small danger" data-act="sellProperty" data-i="${b.index}" ${locked ? 'disabled' : ''}>Sell · +${money(b.mortgaged ? 0 : Math.floor(b.price / 2))}</button>`);
  } else if (owner && p && owner.id !== p.id && canControl(p)) btns.push('<span class="hint">You can manage your own properties on your turn.</span>');
  const icon = tileIcon(b);
  el.style.setProperty('--g', group ? group.color : 'var(--panel-2)');
  el.style.setProperty('--hink', group ? ink(group.color) : '#ffffff'); // readable header text on light state colours
  el.style.setProperty('--ib', group ? group.iconBg : '#16245e');
  el.innerHTML = `<header><button class="close" data-act="close-card" aria-label="Close">✕</button><span class="emblem">${group ? group.flag.symbol : icon}</span>
      <h4>${esc(b.name)}</h4>${group ? `<small>${flagHtml(b.group, 'big')} ${group.name}</small>` : ''}</header>
    <table>${rows.map(([k, v, on]) => `<tr class="${on ? 'on' : ''}"><td>${k}</td><td>${v}</td></tr>`).join('')}</table>
    ${btns.length ? `<div class="actions">${btns.join('')}</div>` : ''}`;
  el.setAttribute('aria-label', `${b.name} details`);
  el.classList.remove('hidden');
}
function hideTileCard() { selected = null; $('#tile-card').classList.add('hidden'); }

// ================= trade dialog =================
function openTrade() {
  const humans = activePlayers(state).filter(canControl);
  const cur = currentPlayer(state);
  const fromId = canControl(cur) ? cur.id : humans[0].id;
  const toId = activePlayers(state).find((p) => p.id !== fromId).id;
  tradeDraft = { fromId, toId, give: { money: 0, tiles: [], pardons: [] }, get: { money: 0, tiles: [], pardons: [] } };
  renderTrade();
  $('#trade-dialog').showModal();
}

function tradeSide(p, offer, side) {
  const tiles = state.blocks.filter((b) => b.ownerId === p.id && !(b.type === 'city' && groupHasBuildings(state, b.group)));
  const pardons = pardonCards(state, p.id);
  return `<fieldset class="t-side">
    <legend><span class="who" style="color:${p.color}">${esc(p.name)}</span> ${/^you$/i.test(p.name.trim()) ? 'give' : 'gives'} <span class="has">has ${money(p.money)}</span></legend>
    <div class="t-list">
    ${tiles.map((b) => `<label class="t-item"><input type="checkbox" data-tside="${side}" data-tile-i="${b.index}" ${offer.tiles.includes(b.index) ? 'checked' : ''}>
      <i class="dot" style="background:${b.type === 'city' ? GROUPS[b.group].color : 'var(--muted)'}"></i><span class="nm">${esc(b.name)}</span>${b.mortgaged ? '<span class="tag">mortgaged</span>' : ''}<span class="pr">${money(b.price)}</span></label>`).join('') || '<p class="hint">No tradable properties.</p>'}
    ${pardons.map((d) => `<label class="t-item"><input type="checkbox" data-tside="${side}" data-pardon="${d}" ${offer.pardons.includes(d) ? 'checked' : ''}><span class="nm">🎟️ ${d} pardon card</span></label>`).join('')}
    </div>
    <label class="t-cash"><span>Cash</span><span class="cur">${CUR}</span><input type="number" name="cash-${side}" inputmode="numeric" autocomplete="off" min="0" max="${p.money}" step="10" value="${offer.money}" data-tside="${side}" data-money aria-describedby="cash-err-${side}"></label>
    <p class="t-err" id="cash-err-${side}" aria-live="polite">${offer.money > p.money ? `${esc(p.name)} only has ${money(p.money)}.` : ''}</p>
  </fieldset>`;
}

function renderTrade() {
  const d = tradeDraft;
  const humans = activePlayers(state).filter(canControl);
  $('#trade-dialog').innerHTML = `<form class="dlg" method="dialog" aria-labelledby="trade-title">
    <h2 id="trade-title">New trade</h2>
    <div class="row t-parties">
      <select data-tsel="fromId" aria-label="From">${humans.map((p) => `<option value="${p.id}" ${p.id === d.fromId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <span>offers to</span>
      <select data-tsel="toId" aria-label="To">${activePlayers(state).filter((p) => p.id !== d.fromId).map((p) => `<option value="${p.id}" ${p.id === d.toId ? 'selected' : ''}>${esc(p.name)}${p.isBot ? ' 🤖' : ''}</option>`).join('')}</select>
    </div>
    <div class="cols">${tradeSide(player(state, d.fromId), d.give, 'give')}${tradeSide(player(state, d.toId), d.get, 'get')}</div>
    <div class="row end t-actions">
      <button class="btn ghost" value="cancel">Cancel</button>
      <button class="btn primary" type="button" data-act="send-trade">Send offer</button>
    </div></form>`;
}

$('#trade-dialog').addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.tsel) {
    tradeDraft[t.dataset.tsel] = t.value;
    if (tradeDraft.fromId === tradeDraft.toId) tradeDraft.toId = activePlayers(state).find((p) => p.id !== tradeDraft.fromId).id;
    tradeDraft.give = { money: 0, tiles: [], pardons: [] };
    tradeDraft.get = { money: 0, tiles: [], pardons: [] };
    renderTrade();
    return;
  }
  const offer = tradeDraft?.[t.dataset.tside];
  if (!offer) return;
  if (t.dataset.money !== undefined) {
    offer.money = Math.max(0, Math.floor(Number(t.value) || 0));
    const who = player(state, t.dataset.tside === 'give' ? tradeDraft.fromId : tradeDraft.toId);
    const err = document.getElementById(`cash-err-${t.dataset.tside}`);
    if (err) err.textContent = offer.money > who.money ? `${who.name} only has ${money(who.money)}.` : '';
    t.setAttribute('aria-invalid', String(offer.money > who.money));
  }
  else if (t.dataset.tileI !== undefined) {
    const i = Number(t.dataset.tileI);
    offer.tiles = t.checked ? [...offer.tiles, i] : offer.tiles.filter((x) => x !== i);
  } else if (t.dataset.pardon) offer.pardons = t.checked ? [...offer.pardons, t.dataset.pardon] : offer.pardons.filter((x) => x !== t.dataset.pardon);
});

// ================= dialogs & toast =================
function confirmBox(text) {
  const dlg = $('#confirm-dialog');
  $('#confirm-text').textContent = text;
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true }));
}

let toastTimer = null;
function toast(msg, kind = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

// ================= events =================
document.addEventListener('click', async (e) => {
  const lobbyBtn = e.target.closest('[data-lobby]');
  if (lobbyBtn) { unlockAudio(); return lobbyClick(lobbyBtn); }
  if (!state) return;

  const tile = e.target.closest('[data-tile]');
  if (tile) { selected = Number(tile.dataset.tile); renderTileCard(); return; }

  const bid = e.target.closest('[data-bid]');
  if (bid) {
    if (perform(bid.dataset.pid, { type: 'bid', amount: Number(bid.dataset.bid) })) {
      sfx.bid();
      const amt = $('#auction-amount');
      if (amt) { amt.classList.remove('bump'); void amt.offsetWidth; amt.classList.add('bump'); }
    }
    return;
  }

  const tr = e.target.closest('[data-trade]');
  if (tr) {
    const t = state.trades.find((x) => x.id === Number(tr.dataset.id));
    if (!t) return;
    perform(tr.dataset.trade === 'cancelTrade' ? t.fromId : t.toId, { type: tr.dataset.trade, tradeId: t.id });
    return;
  }

  const btn = e.target.closest('[data-act]');
  if (!btn) {
    if (!e.target.closest('#tile-card') && selected != null) hideTileCard();
    return;
  }
  const a = btn.dataset.act;
  const me = state.phase === 'playing' ? currentPlayer(state) : null;
  switch (a) {
    case 'new-game':
      if (online) { leaveOnline(); return; }
      store.del(SAVE_KEY); hideResults(); showLobby(); return;
    case 'show-results': showResults(); return;
    case 'close-results': hideResults(); return;
    case 'rematch': {
      if (online) {
        if (online.host) online.net.send({ t: 'rematch' }); else toast('Only the host can start a rematch.');
        return;
      }
      const players = state.players.map(({ name, color, isBot }) => ({ name, color, isBot }));
      state = createGame({ players, settings: state.settings, seed: Math.floor(Math.random() * 2 ** 31), now: Date.now() });
      hideResults();
      selected = null;
      showGame();
      return;
    }
    case 'to-lobby':
      if (online) {
        if (state.phase === 'playing' && !(await confirmBox('Leave this online game? Your seat stays and is played by the turn timer.'))) return;
        leaveOnline(); return;
      }
      if (state.phase === 'playing' && !(await confirmBox('Leave to the lobby? Your game is saved and can be continued.'))) return;
      showLobby(); return;
    case 'toggle-sound': setMuted(!isMuted()); unlockAudio(); render(); return;
    case 'open-rules': $('#rules-dialog').showModal(); return;
    case 'close-card': hideTileCard(); return;
    case 'open-trade': openTrade(); return;
    case 'send-trade': {
      const d = tradeDraft;
      if (perform(d.fromId, { type: 'proposeTrade', toId: d.toId, give: d.give, get: d.get })) { $('#trade-dialog').close(); toast('Trade offer sent.', 'info'); }
      return;
    }
    case 'bankrupt':
      if (!(await confirmBox(`${me.name}: declare bankruptcy? Your properties go back to the bank and you leave the game.`))) return;
      perform(me.id, { type: 'bankrupt' });
      return;
    case 'sellProperty': {
      // selling to the bank can't be undone, so ask first
      const b = state.blocks[Number(btn.dataset.i)];
      if (!(await confirmBox(`Sell ${b.name} to the bank for ${money(b.mortgaged ? 0 : Math.floor(b.price / 2))}? You can't buy it back from the bank.`))) return;
      perform(me.id, { type: a, index: b.index });
      return;
    }
    case 'build': case 'sellBuilding': case 'mortgage': case 'unmortgage':
      perform(me.id, { type: a, index: Number(btn.dataset.i) });
      return;
    default:
      if (me) perform(me.id, { type: a });
  }
});

document.addEventListener('keydown', (e) => {
  if (!state || state.phase !== 'playing' || animating || e.target.closest('input, select, textarea, dialog')) return;
  if (e.key === 'Escape') { hideTileCard(); return; }
  const p = currentPlayer(state);
  if (!canControl(p) || state.auction) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (canRoll(state, p.id)) perform(p.id, { type: 'roll' });
    else if (canEndTurn(state, p.id)) perform(p.id, { type: 'endTurn' });
  } else if (e.key.toLowerCase() === 'b' && canBuy(state, p.id)) perform(p.id, { type: 'buy' });
});

new ResizeObserver(() => { if (state && !animating) placeAll(); }).observe(document.body);

// ================= phone layout =================
// Below 760px the board is too small for text sized to it, so the turn line and buttons move to a fixed
// bottom bar, the log moves under the board, and the property / Fortune cards are lifted out of the board.
const phone = window.matchMedia('(max-width: 760px)');
function placeForViewport() {
  const status = $('#status'), controls = $('#controls'), feed = $('#feed');
  const tileCard = $('#tile-card'), reveal = $('#card-reveal');
  if (phone.matches) {
    // the bar lives on <body>: an animated ancestor would otherwise capture position: fixed
    if ($('#mobile-bar').parentElement !== document.body) document.body.append($('#mobile-bar'));
    $('#mobile-bar').append(status, controls);
    $('#mobile-log').append(feed);
    document.body.append(tileCard, reveal);
  } else {
    const top = document.querySelector('.center-top');
    top.prepend(status);
    top.after(controls);
    controls.after(feed);
    $('#tokens').after(tileCard, reveal);
  }
  document.body.classList.toggle('is-phone', phone.matches);
  if (state && !animating) { placeAll(); renderCenter(); }
}
phone.addEventListener('change', placeForViewport);
placeForViewport();

// arcade click on every button press
document.addEventListener('pointerdown', (e) => { if (e.target.closest('.btn:not(:disabled), .icon-btn, .deed')) sfx.click(); });

// ================= UI previews =================
// Open http://127.0.0.1:5173/?preview=auction (or trade, offers, property, card) to jump straight into a
// demo game showing that screen. Preview games are live but never saved.
const PREVIEWS = { auction: 'Auction', trade: 'Trade dialog', offers: 'Trade offers', property: 'Property card', card: 'Fortune card', results: 'Results' };
function setupPreview(kind) {
  const now = Date.now();
  state = createGame({
    players: lobby.players.slice(0, 4).map((p, k) => ({ ...p, isBot: k > 0 })),
    settings: { ...lobby.settings, auction: true, turnTimer: false, shuffleOrder: false },
    seed: 42, now,
  });
  const [you, b1, b2, b3] = state.players;
  const own = (pid, list) => list.forEach(([i, level = 0]) => { state.blocks[i].ownerId = pid; if (level) state.blocks[i].level = level; });
  own(you.id, [[37, 2], [39, 3], [5]]); // Pune and Mumbai with houses, Delhi Airport
  own(b1.id, [[6], [7], [9]]);
  own(b2.id, [[11], [14], [15]]);
  own(b3.id, [[18], [29], [27]]);
  showGame();
  if (kind === 'auction') {
    state.auction = { index: 24, bid: 120, bidderId: b1.id, endsAt: now + 15 * 60 * 1000, endTurnAfter: false };
    state.auctionHeld = true;
  }
  if (kind === 'offers') {
    for (const [from, give, get] of [[b2, { money: 150, tiles: [11], pardons: [] }, { money: 0, tiles: [5], pardons: [] }],
      [b3, { money: 0, tiles: [18, 27], pardons: [] }, { money: 400, tiles: [], pardons: [] }]]) {
      try { act(state, from.id, { type: 'proposeTrade', toId: you.id, give, get }, now); } catch (err) { console.warn(err); }
    }
  }
  commit();
  if (kind === 'trade') {
    openTrade();
    tradeDraft.toId = b2.id;
    tradeDraft.give = { money: 50, tiles: [5], pardons: [] };
    tradeDraft.get = { money: 0, tiles: [14], pardons: [] };
    renderTrade();
  }
  if (kind === 'property') { selected = 39; renderTileCard(); }
  if (kind === 'results') {
    // a finished game with some history, so the podium, highlights and table have data
    Object.assign(state.stats, {
      [you.id]: { rentPaid: 420, rentEarned: 1850, bought: 7, spent: 1690, laps: 6, taxes: 230, cards: 5, jailed: 1, built: 9, trades: 2, auctionsWon: 1, peakCash: 2480 },
      [b1.id]: { rentPaid: 980, rentEarned: 610, bought: 5, spent: 990, laps: 5, taxes: 150, cards: 4, jailed: 3, built: 2, trades: 1, auctionsWon: 0, peakCash: 1720 },
      [b2.id]: { rentPaid: 1250, rentEarned: 240, bought: 4, spent: 760, laps: 4, taxes: 75, cards: 6, jailed: 0, built: 0, trades: 1, auctionsWon: 0, peakCash: 1580 },
      [b3.id]: { rentPaid: 1400, rentEarned: 90, bought: 3, spent: 540, laps: 4, taxes: 300, cards: 3, jailed: 2, built: 0, trades: 0, auctionsWon: 0, peakCash: 1500 },
    });
    state.tileRent = { 39: 1200, 37: 650, 14: 310 };
    state.turnCount = 47;
    for (const p of [b3, b2]) act(state, p.id, { type: 'bankrupt' }, now);
    state.players[1].money = 880;
    act(state, b1.id, { type: 'bankrupt' }, now);
    fxCursor = state.fxSeq; // skip the knock-out animations in the preview
    render();
    showResults();
  }
  if (kind === 'card') showCard({ deck: 'fortune', text: 'Your startup investment pays off. Collect ₹150.' });
  const bar = document.createElement('nav');
  bar.className = 'preview-bar';
  bar.innerHTML = `<span>Preview</span>${Object.entries(PREVIEWS).map(([k, label]) => `<a href="?preview=${k}" class="${k === kind ? 'on' : ''}">${label}</a>`).join('')}<a href="./">Exit</a>`;
  document.body.appendChild(bar);
}

if (PREVIEW && PREVIEWS[PREVIEW]) setupPreview(PREVIEW);
else renderLobby();
