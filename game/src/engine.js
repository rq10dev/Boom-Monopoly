// Boomtown rules engine. Pure state machine: no DOM, no timers.
// Every action takes `now` (ms) so the turn clock and auctions are deterministic in tests.

import { TILES, DECKS, CURRENCY as CUR } from './board.js';
const NUM = new Intl.NumberFormat('en-IN');
const fmt = (n) => `${n < 0 ? '-' : ''}${CUR}${NUM.format(Math.abs(n))}`; // ₹1,500

export const DEFAULT_SETTINGS = {
  startingCash: 1500,
  doubleRentOnFullSet: false,
  holidayCash: false,
  auction: false,
  noRentInJail: false,
  mortgage: false,
  evenBuild: true,
  shuffleOrder: true,
  turnTimer: true,
};

export const RULES = {
  passReward: 200,
  landReward: 300,
  jailFee: 50,
  jailTurns: 3,
  holidayTurns: 1,
  utilityMultipliers: [4, 10, 20],
  auctionSteps: [2, 10, 100],
  auctionStartMs: 10000,
  auctionBidMs: 6000,
  maxLevel: 5,
};

export const CLOCK = {
  graceMs: 20000,
  bankStartMs: 60000,
  bankMaxMs: 180000,
  refillMs: 10000,
  debtGraceMs: 60000,
  maxAutoTurns: 2,
};

export class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

// ---------- random ----------
function rand(s) {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle(s, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand(s) * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
const rollDie = (s) => 1 + Math.floor(rand(s) * 6);

// ---------- queries ----------
export const isProperty = (t) => t.type === 'city' || t.type === 'station' || t.type === 'utility';
export const player = (s, id) => s.players.find((p) => p.id === id) || null;
export const currentPlayer = (s) => s.players[s.current];
export const activePlayers = (s) => s.players.filter((p) => !p.bankrupt);
export const inJail = (s, id) => id in s.jail;
export const onHoliday = (s, id) => id in s.holiday;
export const isDouble = (s) => s.dice[0] === s.dice[1];
export const groupTiles = (s, group) => s.blocks.filter((b) => b.type === 'city' && b.group === group);
export const ownsFullSet = (s, group, ownerId) => groupTiles(s, group).every((b) => b.ownerId === ownerId);
export const groupHasBuildings = (s, group) => groupTiles(s, group).some((b) => b.level > 0);
export const pardonCards = (s, id) => Object.keys(s.decks).filter((d) => s.decks[d].pardonHolder === id);

export function rentFor(s, tile) {
  if (!isProperty(tile) || !tile.ownerId || tile.mortgaged) return 0;
  if (tile.type === 'city') {
    const base = tile.rents[tile.level];
    const doubled = tile.level === 0 && s.settings.doubleRentOnFullSet && ownsFullSet(s, tile.group, tile.ownerId);
    return doubled ? base * 2 : base;
  }
  const owned = s.blocks.filter((b) => b.type === tile.type && b.ownerId === tile.ownerId && !b.mortgaged).length;
  if (tile.type === 'station') return tile.rents[owned - 1] || 0;
  const mult = RULES.utilityMultipliers[owned - 1] ?? RULES.utilityMultipliers[0];
  return (s.dice[0] + s.dice[1]) * mult;
}

export const mortgageValue = (tile) => Math.floor(tile.price / 2);
export const unmortgageCost = (tile) => Math.floor(mortgageValue(tile) * 1.1);
export const buildCost = (tile) => (tile.level < 4 ? tile.housePrice : tile.hotelPrice);

/** May the current player roll now (first roll, or again after a double)? */
export function canRoll(s, id) {
  if (s.phase !== 'playing' || s.auction) return false;
  const p = currentPlayer(s);
  if (p.id !== id || p.money < 0) return false;
  return !s.rolled || canRollAgain(s);
}
export function canRollAgain(s) {
  const p = currentPlayer(s);
  return s.rolled && isDouble(s) && !s.noExtraTurn && !inJail(s, p.id) && !p.bankrupt;
}
export function canBuy(s, id) {
  const p = currentPlayer(s);
  if (s.phase !== 'playing' || s.auction || p.id !== id || !s.canAct) return false;
  const tile = s.blocks[p.position];
  return isProperty(tile) && !tile.ownerId && p.money >= tile.price;
}
export function canEndTurn(s, id) {
  const p = currentPlayer(s);
  return s.phase === 'playing' && !s.auction && p.id === id && s.rolled && !canRollAgain(s) && p.money >= 0;
}
function evenOk(s, tile, dir) {
  if (!s.settings.evenBuild) return true;
  const target = dir === 'up' ? tile.level + 1 : tile.level - 1;
  return groupTiles(s, tile.group).filter((b) => b !== tile).every((b) => b.level === tile.level || b.level === target);
}

// ---------- money ----------
function earn(s, p, amount) {
  if (amount <= 0) return;
  if (p.debtTo) {
    const creditor = player(s, p.debtTo);
    if (creditor) {
      const owed = Math.abs(p.money);
      if (p.money + amount < 0) earn(s, creditor, amount);
      else { earn(s, creditor, owed); p.debtTo = null; }
    } else p.debtTo = null;
  }
  p.money += amount;
  const st = stat(s, p.id);
  if (p.money > st.peakCash) st.peakCash = p.money;
}
function payBank(s, p, amount, toPot = false) {
  p.money -= amount;
  if (toPot && s.settings.holidayCash) s.holidayPot += amount;
}
function payPlayer(s, from, to, amount) {
  if (from.money - amount < 0) {
    from.debtTo = to.id;
    earn(s, to, Math.max(from.money, 0));
  } else earn(s, to, amount);
  from.money -= amount;
}
function requireFunds(p, amount) {
  if (p.money < amount) fail(`Not enough money: need ${fmt(amount)}, have ${fmt(p.money)}.`);
}

// ---------- animation events (consumed by the UI, ignored by rules) ----------
function fx(s, event) {
  s.fxSeq += 1;
  s.fx.push({ id: s.fxSeq, ...event });
  if (s.fx.length > 80) s.fx.splice(0, s.fx.length - 80);
}

// ---------- statistics (shown on the results screen; never affect the rules) ----------
const NEW_STATS = () => ({ rentPaid: 0, rentEarned: 0, bought: 0, spent: 0, laps: 0, taxes: 0, cards: 0, jailed: 0, built: 0, trades: 0, auctionsWon: 0, peakCash: 0 });
function stat(s, id) {
  s.stats ??= {};
  return (s.stats[id] ??= NEW_STATS());
}
// Announce sets a player has just completed (after a purchase, auction or trade).
function announceSets(s, p, before) {
  for (const g of new Set(s.blocks.filter((b) => b.type === 'city').map((b) => b.group))) {
    if (!before.has(g) && ownsFullSet(s, g, p.id)) {
      fx(s, { type: 'set', playerId: p.id, group: g });
      log(s, `${p.name} completed a set!`, 'buy');
    }
  }
}
const fullSets = (s, id) => new Set(s.blocks.filter((b) => b.type === 'city' && ownsFullSet(s, b.group, id)).map((b) => b.group));

/** Net worth: cash + property value (mortgaged at its unmortgaged equity) + buildings at cost. */
export function netWorth(s, id) {
  const p = player(s, id);
  if (!p || p.bankrupt) return 0;
  let total = p.money;
  for (const b of s.blocks) {
    if (!isProperty(b) || b.ownerId !== id) continue;
    total += b.mortgaged ? b.price - mortgageValue(b) : b.price;
    if (b.type === 'city' && b.level) total += b.level * b.housePrice;
  }
  return total;
}

/** Final order: players still in by net worth, then knocked-out players, last one out first. */
export function standings(s) {
  const alive = s.players.filter((p) => !p.bankrupt).sort((a, b) => netWorth(s, b.id) - netWorth(s, a.id));
  const out = s.players.filter((p) => p.bankrupt).sort((a, b) => (b.outOrder ?? 0) - (a.outOrder ?? 0));
  return [...alive, ...out];
}

// ---------- log ----------
function log(s, text, kind = 'info') {
  s.logSeq = (s.logSeq || s.log.length) + 1; // stable id so the UI can append entries instead of redrawing
  s.log.push({ id: s.logSeq, turn: s.turnCount, text, kind });
  if (s.log.length > 300) s.log.splice(0, s.log.length - 300);
}

// ---------- setup ----------
export function createGame({ players, settings = {}, seed = Date.now(), now = Date.now() }) {
  if (!players || players.length < 2) fail('At least two players are needed.');
  if (players.length > 8) fail('At most eight players.');
  const cfg = { ...DEFAULT_SETTINGS, ...settings };
  const s = {
    phase: 'playing',
    settings: cfg,
    rng: seed >>> 0,
    blocks: TILES.map((t, index) => ({
      ...structuredClone(t),
      index,
      ...(isProperty(t) ? { ownerId: null, mortgaged: false } : {}),
      ...(t.type === 'city' ? { level: 0 } : {}),
    })),
    players: players.map((p, i) => ({
      id: `p${i + 1}`,
      name: p.name,
      color: p.color,
      isBot: !!p.isBot,
      position: 0,
      money: cfg.startingCash,
      bankrupt: false,
      debtTo: null,
      bankMs: CLOCK.bankStartMs,
      autoTurns: 0,
    })),
    current: 0,
    dice: [1, 1],
    rolled: false,
    canAct: false,
    doubles: 0,
    noExtraTurn: false,
    jail: {},
    holiday: {},
    holidayPot: 0,
    decks: {},
    auction: null,
    auctionHeld: false,
    trades: [],
    nextTradeId: 1,
    log: [],
    turnCount: 1,
    winnerId: null,
    clock: null,
    fx: [],
    fxSeq: 0,
    stats: {},
    tileRent: {},
    outSeq: 0,
  };
  s.jailIndex = s.blocks.findIndex((b) => b.kind === 'jail');
  s.holidayIndex = s.blocks.findIndex((b) => b.kind === 'holiday');
  for (const name of Object.keys(DECKS)) {
    s.decks[name] = { cards: shuffle(s, structuredClone(DECKS[name])), index: 0, pardonHolder: null };
  }
  if (cfg.shuffleOrder) shuffle(s, s.players);
  log(s, `Game started. First up: ${currentPlayer(s).name}.`, 'system');
  startClock(s, now);
  return s;
}

// ---------- movement & landing ----------
function moveSteps(s, p, steps, collect = true) {
  const n = s.blocks.length;
  const from = p.position;
  const to = (((from + steps) % n) + n) % n;
  const laps = Math.floor((from + steps) / n);
  p.position = to;
  fx(s, { type: 'move', playerId: p.id, from, to, steps });
  if (collect && steps > 0 && laps > 0 && to !== 0) {
    for (let i = 0; i < laps; i++) earn(s, p, RULES.passReward);
    stat(s, p.id).laps += laps;
    fx(s, { type: 'collect', playerId: p.id, amount: RULES.passReward * laps, reason: 'pass' });
    log(s, `${p.name} passed Launch and collected ${fmt(RULES.passReward * laps)}.`, 'money');
  }
}

function sendToJail(s, p, reason) {
  s.jail[p.id] = RULES.jailTurns;
  stat(s, p.id).jailed += 1;
  fx(s, { type: 'teleport', playerId: p.id, from: p.position, to: s.jailIndex });
  fx(s, { type: 'jail', playerId: p.id });
  p.position = s.jailIndex;
  log(s, `${p.name} ${reason} and went to Lockup.`, 'jail');
}

function goHoliday(s, p) {
  s.holiday[p.id] = RULES.holidayTurns;
  p.position = s.holidayIndex;
  let msg = `${p.name} is on Holiday and skips the next turn.`;
  if (s.settings.holidayCash && s.holidayPot > 0) {
    earn(s, p, s.holidayPot);
    msg += ` They collect the ${fmt(s.holidayPot)} pot!`;
    s.holidayPot = 0;
  }
  log(s, msg, 'info');
}

function land(s, p) {
  const tile = s.blocks[p.position];
  switch (tile.type) {
    case 'city':
    case 'station':
    case 'utility': {
      if (!tile.ownerId || tile.ownerId === p.id || tile.mortgaged) return;
      if (s.settings.noRentInJail && inJail(s, tile.ownerId)) {
        log(s, `${p.name} pays no rent: the owner of ${tile.name} is in Lockup.`);
        return;
      }
      const owner = player(s, tile.ownerId);
      if (!owner || owner.bankrupt) return;
      const rent = rentFor(s, tile);
      payPlayer(s, p, owner, rent);
      stat(s, p.id).rentPaid += rent;
      stat(s, owner.id).rentEarned += rent;
      s.tileRent ??= {};
      s.tileRent[tile.index] = (s.tileRent[tile.index] || 0) + rent;
      fx(s, { type: 'rent', playerId: p.id, toId: owner.id, amount: rent, index: tile.index });
      log(s, `${p.name} paid ${fmt(rent)} rent to ${owner.name} for ${tile.name}.`, 'money');
      return;
    }
    case 'corner':
      if (tile.kind === 'start') {
        earn(s, p, RULES.landReward);
        fx(s, { type: 'collect', playerId: p.id, amount: RULES.landReward, reason: 'land' });
        log(s, `${p.name} landed exactly on Launch and collected ${fmt(RULES.landReward)}.`, 'money');
      } else if (tile.kind === 'gotojail') sendToJail(s, p, 'got busted');
      else if (tile.kind === 'holiday') goHoliday(s, p);
      return;
    case 'tax': {
      const amount = tile.percent != null ? Math.round(Math.max(p.money, 0) * (tile.percent / 100)) : tile.amount;
      payBank(s, p, amount, true);
      stat(s, p.id).taxes += amount;
      fx(s, { type: 'pay', playerId: p.id, amount, reason: 'tax' });
      log(s, `${p.name} paid ${fmt(amount)} ${tile.name}.`, 'money');
      return;
    }
    case 'card':
      drawCard(s, p, tile.deck);
  }
}

function drawCard(s, p, deckName) {
  const deck = s.decks[deckName];
  let card;
  do {
    card = deck.cards[deck.index % deck.cards.length];
    deck.index += 1;
  } while (deck.pardonHolder !== null && card.effect.type === 'pardon');
  log(s, `${p.name} drew ${deckName === 'fortune' ? 'Fortune' : 'Mystery'}: “${card.text}”`, 'card');
  fx(s, { type: 'card', playerId: p.id, deck: deckName, text: card.text });
  stat(s, p.id).cards += 1;
  const e = card.effect;
  switch (e.type) {
    case 'earn': earn(s, p, e.amount); break;
    case 'pay': payBank(s, p, e.amount, true); break;
    case 'moveTo': {
      const from = p.position;
      p.position = e.index;
      fx(s, { type: 'teleport', playerId: p.id, from, to: e.index });
      if (e.collect && e.index < from && e.index !== 0) {
        earn(s, p, RULES.passReward);
        log(s, `${p.name} passed Launch and collected ${fmt(RULES.passReward)}.`, 'money');
      }
      land(s, p);
      break;
    }
    case 'moveSteps': moveSteps(s, p, e.steps); land(s, p); break;
    case 'moveToNext': {
      const n = s.blocks.length;
      for (let i = 1; i <= n; i++) {
        if (s.blocks[(p.position + i) % n].type === e.kind) { moveSteps(s, p, i); land(s, p); break; }
      }
      break;
    }
    case 'jail': sendToJail(s, p, 'drew a Busted card'); s.noExtraTurn = true; break;
    case 'pardon': deck.pardonHolder = p.id; break;
    case 'collectEach':
      for (const o of activePlayers(s)) if (o.id !== p.id) { o.money -= e.amount; earn(s, p, e.amount); }
      break;
    case 'payEach':
      for (const o of activePlayers(s)) if (o.id !== p.id) { p.money -= e.amount; earn(s, o, e.amount); }
      break;
    case 'repairs': {
      let total = 0;
      for (const b of s.blocks) {
        if (b.type === 'city' && b.ownerId === p.id && b.level > 0) total += b.level === 5 ? e.perHotel : b.level * e.perHouse;
      }
      if (total > 0) { payBank(s, p, total, true); log(s, `${p.name} paid ${fmt(total)} for repairs.`, 'money'); }
      break;
    }
  }
}

// ---------- turn flow ----------
function startClock(s, now) {
  const p = currentPlayer(s);
  s.clock = s.settings.turnTimer && !p.isBot && s.phase === 'playing' ? { playerId: p.id, startedAt: now } : null;
}
export function clockDeadline(s) {
  if (!s.clock) return null;
  const p = player(s, s.clock.playerId);
  const grace = p.money < 0 ? CLOCK.debtGraceMs : CLOCK.graceMs;
  return s.clock.startedAt + grace + p.bankMs;
}
function settleClock(s, now) {
  if (!s.clock) return;
  const p = player(s, s.clock.playerId);
  if (p) {
    const used = Math.max(0, now - s.clock.startedAt - CLOCK.graceMs);
    p.bankMs = Math.min(CLOCK.bankMaxMs, Math.max(0, p.bankMs - used) + CLOCK.refillMs);
  }
  s.clock = null;
}

function advanceTurn(s, now) {
  const p = currentPlayer(s);
  settleClock(s, now);
  const sameAgain = !p.bankrupt && s.rolled && isDouble(s) && !s.noExtraTurn && !inJail(s, p.id);
  s.rolled = false;
  s.canAct = false;
  s.noExtraTurn = false;
  s.auctionHeld = false;
  if (sameAgain) {
    log(s, `${p.name} rolled doubles and goes again.`);
    startClock(s, now);
    return;
  }
  s.doubles = 0;
  const n = s.players.length;
  let idx = s.current;
  for (let guard = 0; guard < n * 10; guard++) {
    idx = (idx + 1) % n;
    const next = s.players[idx];
    if (next.bankrupt) continue;
    if (onHoliday(s, next.id)) {
      s.holiday[next.id] -= 1;
      if (s.holiday[next.id] <= 0) delete s.holiday[next.id];
      log(s, `${next.name} is on Holiday and skips this turn.`);
      continue;
    }
    break;
  }
  s.current = idx;
  s.turnCount += 1;
  startClock(s, now);
}

function rollDice(s, p, now, forced) {
  if (p.money < 0) fail('Pay off your debt before rolling.');
  if (s.rolled) {
    if (!canRollAgain(s)) fail('You already rolled this turn.');
    advanceTurn(s, now); // same player continues after doubles
  }
  const wasFree = !inJail(s, p.id);
  s.dice = forced || [rollDie(s), rollDie(s)];
  fx(s, { type: 'dice', playerId: p.id, dice: [...s.dice] });
  s.rolled = true;
  const dbl = isDouble(s);
  log(s, `${p.name} rolled ${s.dice[0]} + ${s.dice[1]}${dbl ? ' (doubles!)' : ''}.`, 'dice');

  if (!wasFree) {
    if (dbl) {
      delete s.jail[p.id];
      s.noExtraTurn = true;
      log(s, `${p.name} rolled doubles and escaped Lockup.`, 'jail');
    } else {
      const left = s.jail[p.id] - 1;
      if (left <= 0) {
        delete s.jail[p.id];
        log(s, `${p.name} has served their time and is released.`, 'jail');
      } else {
        s.jail[p.id] = left;
        log(s, `${p.name} failed to roll doubles (${left} attempt${left === 1 ? '' : 's'} left).`, 'jail');
      }
    }
  }
  if (dbl) {
    s.doubles += 1;
    if (s.doubles >= 3) {
      sendToJail(s, p, 'rolled doubles three times in a row');
      s.noExtraTurn = true;
      s.canAct = false;
    }
  }
  const nowJailed = inJail(s, p.id);
  const released = !wasFree && !nowJailed;
  const moves = (wasFree && !nowJailed) || (released && dbl);
  let endNow = false;
  if (moves) {
    moveSteps(s, p, s.dice[0] + s.dice[1]);
    land(s, p);
    if (currentPlayer(s).id === p.id && (inJail(s, p.id) || onHoliday(s, p.id))) endNow = true;
  }
  if (!endNow && currentPlayer(s).id === p.id && p.money >= 0 && (nowJailed || released)) endNow = true;
  if (endNow) {
    s.noExtraTurn = true;
    advanceTurn(s, now);
  } else s.canAct = true;
}

function requireTurn(s, id) {
  if (s.phase !== 'playing') fail('The game is over.');
  if (currentPlayer(s).id !== id) fail("It is not your turn.");
  if (s.auction) fail('Wait for the auction to finish.');
}

function startAuction(s, index, now, endTurnAfter) {
  s.auction = { index, bid: 0, bidderId: null, endsAt: now + RULES.auctionStartMs, endTurnAfter };
  s.auctionHeld = true;
  if (s.clock) s.clock.pausedAt = now;
  log(s, `${s.blocks[index].name} is up for auction!`, 'auction');
}

function finishAuction(s, now) {
  const a = s.auction;
  const tile = s.blocks[a.index];
  const winner = a.bidderId && player(s, a.bidderId);
  if (winner && !winner.bankrupt && winner.money >= a.bid && !tile.ownerId) {
    const before = fullSets(s, winner.id);
    winner.money -= a.bid;
    tile.ownerId = winner.id;
    const st = stat(s, winner.id);
    st.bought += 1; st.spent += a.bid; st.auctionsWon += 1;
    fx(s, { type: 'buy', playerId: winner.id, index: a.index });
    announceSets(s, winner, before);
    log(s, `${winner.name} won ${tile.name} at auction for ${fmt(a.bid)}.`, 'auction');
  } else log(s, `No valid bids: ${tile.name} stays with the bank.`, 'auction');
  s.auction = null;
  if (s.clock && s.clock.pausedAt) { s.clock.startedAt += now - s.clock.pausedAt; delete s.clock.pausedAt; }
  if (a.endTurnAfter) advanceTurn(s, now);
}

function bankrupt(s, p, now, reason = 'declared bankruptcy') {
  if (p.bankrupt) return;
  const wasCurrent = currentPlayer(s).id === p.id;
  p.bankrupt = true;
  s.outSeq = (s.outSeq || 0) + 1;
  p.outOrder = s.outSeq;
  p.outTurn = s.turnCount;
  p.debtTo = null;
  for (const b of s.blocks) {
    if (isProperty(b) && b.ownerId === p.id) {
      b.ownerId = null;
      b.mortgaged = false;
      if (b.type === 'city') b.level = 0;
    }
  }
  for (const d of Object.values(s.decks)) if (d.pardonHolder === p.id) d.pardonHolder = null;
  delete s.jail[p.id];
  delete s.holiday[p.id];
  s.trades = s.trades.filter((t) => t.fromId !== p.id && t.toId !== p.id);
  if (s.auction && s.auction.bidderId === p.id) { s.auction.bidderId = null; s.auction.bid = 0; }
  log(s, `${p.name} ${reason}. Their properties return to the bank.`, 'bankrupt');
  fx(s, { type: 'bankrupt', playerId: p.id });
  const left = activePlayers(s);
  if (left.length <= 1) {
    s.phase = 'ended';
    s.winnerId = left[0]?.id ?? null;
    fx(s, { type: 'win', playerId: s.winnerId });
    s.clock = null;
    s.auction = null;
    log(s, `${left[0]?.name ?? 'Nobody'} wins the game!`, 'system');
    return;
  }
  if (wasCurrent) {
    s.noExtraTurn = true;
    s.rolled = true;
    if (s.auction) s.auction.endTurnAfter = true;
    else advanceTurn(s, now);
  }
}

function ownedTile(s, p, index) {
  const tile = s.blocks[index];
  if (!tile || !isProperty(tile)) fail('That is not a property.');
  if (tile.ownerId !== p.id) fail("You don't own that property.");
  return tile;
}

// ---------- trades ----------
function validateOffer(s, p, offer) {
  if (offer.money < 0 || !Number.isInteger(offer.money)) fail('Money in a trade must be a whole, positive number.');
  if (offer.money > Math.max(p.money, 0)) fail(`${p.name} cannot afford ${fmt(offer.money)}.`);
  for (const i of offer.tiles) {
    const t = s.blocks[i];
    if (!t || t.ownerId !== p.id) fail(`${p.name} does not own ${t ? t.name : 'that tile'}.`);
    if (t.type === 'city' && groupHasBuildings(s, t.group)) fail(`Sell the buildings in ${t.name}'s set before trading it.`);
  }
  for (const d of offer.pardons) if (s.decks[d]?.pardonHolder !== p.id) fail(`${p.name} doesn't hold that pardon card.`);
}
const normOffer = (o = {}) => ({ money: Math.floor(o.money || 0), tiles: [...new Set(o.tiles || [])], pardons: [...new Set(o.pardons || [])] });
function transfer(s, from, to, offer) {
  if (offer.money) { from.money -= offer.money; earn(s, to, offer.money); }
  for (const i of offer.tiles) s.blocks[i].ownerId = to.id;
  for (const d of offer.pardons) s.decks[d].pardonHolder = to.id;
}

// ---------- public API ----------
/**
 * Apply an action for player `id`. Throws GameError when the action is not allowed.
 * Action types: roll, buy, endTurn, payJail, usePardon, build, sellBuilding, mortgage,
 * unmortgage, sellProperty, bid, proposeTrade, acceptTrade, declineTrade, cancelTrade, bankrupt.
 */
export function act(s, id, action, now = Date.now()) {
  const p = player(s, id);
  if (!p) fail('Unknown player.');
  if (p.bankrupt) fail(`${p.name} is out of the game.`);
  if (s.phase !== 'playing') fail('The game is over.');
  if (p.id === s.clock?.playerId && action.type !== 'bid') p.autoTurns = 0;

  switch (action.type) {
    case 'roll':
      requireTurn(s, id);
      rollDice(s, p, now, action.dice);
      break;

    case 'buy': {
      requireTurn(s, id);
      if (!s.canAct) fail('Roll the dice first.');
      const tile = s.blocks[p.position];
      if (!isProperty(tile)) fail('Nothing to buy here.');
      if (tile.ownerId) fail('That property is already owned.');
      requireFunds(p, tile.price);
      const before = fullSets(s, p.id);
      p.money -= tile.price;
      tile.ownerId = p.id;
      stat(s, p.id).bought += 1;
      stat(s, p.id).spent += tile.price;
      fx(s, { type: 'buy', playerId: p.id, index: tile.index });
      announceSets(s, p, before);
      log(s, `${p.name} bought ${tile.name} for ${fmt(tile.price)}.`, 'buy');
      break;
    }

    case 'auction': {
      requireTurn(s, id);
      if (!s.settings.auction) fail('Auctions are turned off.');
      const tile = s.blocks[p.position];
      if (!s.canAct || !isProperty(tile) || tile.ownerId || s.auctionHeld) fail('Nothing to auction.');
      startAuction(s, p.position, now, false);
      break;
    }

    case 'endTurn': {
      requireTurn(s, id);
      if (!s.rolled) fail('Roll the dice first.');
      if (p.money < 0) fail('You are in debt. Raise money or declare bankruptcy.');
      const tile = s.blocks[p.position];
      if (s.settings.auction && s.canAct && isProperty(tile) && !tile.ownerId && !s.auctionHeld) {
        startAuction(s, p.position, now, true);
        break;
      }
      advanceTurn(s, now);
      break;
    }

    case 'payJail':
      requireTurn(s, id);
      if (!inJail(s, id)) fail('You are not in Lockup.');
      if (s.rolled) fail('Pay before rolling.');
      requireFunds(p, RULES.jailFee);
      payBank(s, p, RULES.jailFee, true);
      delete s.jail[id];
      log(s, `${p.name} paid ${fmt(RULES.jailFee)} to leave Lockup.`, 'jail');
      break;

    case 'usePardon': {
      requireTurn(s, id);
      if (!inJail(s, id)) fail('You are not in Lockup.');
      if (s.rolled) fail('Use it before rolling.');
      const deck = pardonCards(s, id)[0];
      if (!deck) fail('You have no pardon card.');
      s.decks[deck].pardonHolder = null;
      delete s.jail[id];
      log(s, `${p.name} used a pardon card to leave Lockup.`, 'jail');
      break;
    }

    case 'build': {
      requireTurn(s, id);
      const tile = ownedTile(s, p, action.index);
      if (tile.type !== 'city') fail('You can only build on cities.');
      if (!ownsFullSet(s, tile.group, p.id)) fail('You must own the whole set to build.');
      if (groupTiles(s, tile.group).some((b) => b.mortgaged)) fail("You can't build while a property in the set is mortgaged.");
      if (tile.level >= RULES.maxLevel) fail('This city already has a hotel.');
      if (!evenOk(s, tile, 'up')) fail('Build evenly across the set.');
      const cost = buildCost(tile);
      requireFunds(p, cost);
      p.money -= cost;
      tile.level += 1;
      stat(s, p.id).built += 1;
      fx(s, { type: 'build', playerId: p.id, index: tile.index, level: tile.level });
      log(s, `${p.name} built ${tile.level === 5 ? 'a hotel' : 'a house'} on ${tile.name}.`, 'build');
      break;
    }

    case 'sellBuilding': {
      requireTurn(s, id);
      const tile = ownedTile(s, p, action.index);
      if (tile.type !== 'city' || tile.level === 0) fail('There is nothing to sell here.');
      if (!evenOk(s, tile, 'down')) fail('Sell buildings evenly across the set.');
      const refund = (tile.level === 5 ? tile.hotelPrice : tile.housePrice) / 2;
      tile.level -= 1;
      fx(s, { type: 'build', playerId: p.id, index: tile.index, level: tile.level });
      earn(s, p, refund);
      log(s, `${p.name} sold a building on ${tile.name} for ${fmt(refund)}.`, 'build');
      break;
    }

    case 'mortgage': {
      requireTurn(s, id);
      if (!s.settings.mortgage) fail('Mortgages are turned off.');
      const tile = ownedTile(s, p, action.index);
      if (tile.mortgaged) fail('Already mortgaged.');
      if (tile.type === 'city' && groupHasBuildings(s, tile.group)) fail("You can't mortgage while the set has buildings.");
      tile.mortgaged = true;
      earn(s, p, mortgageValue(tile));
      log(s, `${p.name} mortgaged ${tile.name} for ${fmt(mortgageValue(tile))}.`, 'money');
      break;
    }

    case 'unmortgage': {
      requireTurn(s, id);
      const tile = ownedTile(s, p, action.index);
      if (!tile.mortgaged) fail('That property is not mortgaged.');
      const cost = unmortgageCost(tile);
      requireFunds(p, cost);
      p.money -= cost;
      tile.mortgaged = false;
      log(s, `${p.name} lifted the mortgage on ${tile.name} for ${fmt(cost)}.`, 'money');
      break;
    }

    case 'sellProperty': {
      requireTurn(s, id);
      const tile = ownedTile(s, p, action.index);
      if (tile.type === 'city' && groupHasBuildings(s, tile.group)) fail('Sell the buildings in this set first.');
      const value = tile.mortgaged ? 0 : Math.floor(tile.price / 2);
      tile.ownerId = null;
      tile.mortgaged = false;
      if (tile.type === 'city') tile.level = 0;
      earn(s, p, value);
      log(s, `${p.name} sold ${tile.name} to the bank for ${fmt(value)}.`, 'money');
      break;
    }

    case 'bid': {
      const a = s.auction;
      if (!a) fail('There is no auction running.');
      const amount = Math.floor(action.amount);
      if (!(amount > a.bid)) fail(`Bid more than ${fmt(a.bid)}.`);
      requireFunds(p, amount);
      a.bid = amount;
      a.bidderId = p.id;
      a.endsAt = Math.max(a.endsAt, now + RULES.auctionBidMs);
      log(s, `${p.name} bid ${fmt(amount)}.`, 'auction');
      break;
    }

    case 'proposeTrade': {
      const to = player(s, action.toId);
      if (!to || to.bankrupt || to.id === p.id) fail('Pick another active player.');
      const give = normOffer(action.give);
      const get = normOffer(action.get);
      if (!give.money && !give.tiles.length && !give.pardons.length && !get.money && !get.tiles.length && !get.pardons.length) fail('The trade is empty.');
      validateOffer(s, p, give);
      validateOffer(s, to, get);
      const trade = { id: s.nextTradeId++, fromId: p.id, toId: to.id, give, get };
      s.trades.push(trade);
      log(s, `${p.name} proposed a trade to ${to.name}.`, 'trade');
      return trade;
    }

    case 'acceptTrade':
    case 'declineTrade':
    case 'cancelTrade': {
      const t = s.trades.find((x) => x.id === action.tradeId);
      if (!t) fail('That trade no longer exists.');
      const isRecipient = t.toId === p.id;
      if (action.type === 'cancelTrade' ? t.fromId !== p.id : !isRecipient) fail('You are not part of that trade.');
      s.trades = s.trades.filter((x) => x !== t);
      const from = player(s, t.fromId);
      const to = player(s, t.toId);
      if (action.type === 'acceptTrade') {
        validateOffer(s, from, t.give);
        validateOffer(s, to, t.get);
        const beforeFrom = fullSets(s, from.id);
        const beforeTo = fullSets(s, to.id);
        transfer(s, from, to, t.give);
        transfer(s, to, from, t.get);
        stat(s, from.id).trades += 1;
        stat(s, to.id).trades += 1;
        announceSets(s, from, beforeFrom);
        announceSets(s, to, beforeTo);
        log(s, `${to.name} accepted ${from.name}'s trade.`, 'trade');
      } else log(s, `${action.type === 'cancelTrade' ? from.name + ' withdrew' : to.name + ' declined'} a trade.`, 'trade');
      break;
    }

    case 'bankrupt':
      bankrupt(s, p, now);
      break;

    default:
      fail(`Unknown action ${action.type}.`);
  }
  return null;
}

/** Advance timers: auction end and turn clock. Returns true when the state changed. */
export function tick(s, now = Date.now()) {
  if (s.phase !== 'playing') return false;
  if (s.auction) {
    if (now >= s.auction.endsAt) { finishAuction(s, now); return true; }
    return false;
  }
  const deadline = clockDeadline(s);
  if (deadline == null || now < deadline) return false;
  const p = player(s, s.clock.playerId);
  p.autoTurns += 1;
  p.bankMs = 0;
  log(s, `${p.name} ran out of time. The game plays for them.`, 'system');
  if (p.autoTurns > CLOCK.maxAutoTurns || p.money < 0) {
    bankrupt(s, p, now, p.money < 0 ? 'could not pay their debt in time' : 'was removed for being idle');
    return true;
  }
  if (canRoll(s, p.id) && !s.rolled) rollDice(s, p, now);
  while (s.phase === 'playing' && currentPlayer(s).id === p.id && !s.auction) {
    if (p.money < 0) { bankrupt(s, p, now, 'could not pay their debt in time'); break; }
    if (canRollAgain(s)) { rollDice(s, p, now); continue; }
    if (!s.rolled) break;
    s.canAct = false; // timed-out players never trigger auctions
    advanceTurn(s, now);
    break;
  }
  return true;
}
