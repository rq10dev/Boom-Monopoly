// Simple heuristic bots. Each function returns the next action (or null) without mutating state.
import {
  currentPlayer, player, isProperty, inJail, canRoll, canRollAgain, ownsFullSet, groupTiles,
  groupHasBuildings, buildCost, pardonCards, mortgageValue, unmortgageCost, RULES,
} from './engine.js';

const RESERVE = 150;

const ownedBy = (s, id) => s.blocks.filter((b) => isProperty(b) && b.ownerId === id);

function cheapestBuild(s, p) {
  const options = [];
  for (const b of ownedBy(s, p.id)) {
    if (b.type !== 'city' || b.level >= 5 || !ownsFullSet(s, b.group, p.id)) continue;
    const set = groupTiles(s, b.group);
    if (set.some((x) => x.mortgaged)) continue;
    const minLevel = Math.min(...set.map((x) => x.level));
    if (s.settings.evenBuild && b.level !== minLevel) continue;
    options.push(b);
  }
  options.sort((x, y) => buildCost(x) - buildCost(y) || x.level - y.level);
  return options[0] || null;
}

/** Raise money when in debt: buildings first, then mortgages, then sales; else bankrupt. */
function debtAction(s, p) {
  const owned = ownedBy(s, p.id);
  const built = owned.filter((b) => b.type === 'city' && b.level > 0);
  if (built.length) {
    const maxLevel = Math.max(...built.map((b) => b.level));
    const pick = built.find((b) => b.level === maxLevel);
    return { type: 'sellBuilding', index: pick.index };
  }
  if (s.settings.mortgage) {
    const m = owned.filter((b) => !b.mortgaged).sort((a, b) => mortgageValue(a) - mortgageValue(b))[0];
    if (m) return { type: 'mortgage', index: m.index };
  }
  const sell = owned.filter((b) => !b.mortgaged).sort((a, b) => a.price - b.price)[0];
  if (sell) return { type: 'sellProperty', index: sell.index };
  return { type: 'bankrupt' };
}

export function botTurnAction(s, id) {
  if (s.phase !== 'playing' || s.auction) return null;
  const p = currentPlayer(s);
  if (p.id !== id) return null;
  if (p.money < 0) return debtAction(s, p);

  if (!s.rolled) {
    if (inJail(s, p.id)) {
      if (pardonCards(s, p.id).length) return { type: 'usePardon' };
      if (p.money > 600 && s.turnCount < 60) return { type: 'payJail' };
    }
    return { type: 'roll' };
  }

  const tile = s.blocks[p.position];
  if (s.canAct && isProperty(tile) && !tile.ownerId) {
    const reserve = s.turnCount < 20 ? 60 : RESERVE;
    if (p.money - tile.price >= reserve) return { type: 'buy' };
  }

  const build = cheapestBuild(s, p);
  if (build && p.money - buildCost(build) >= RESERVE * 2) return { type: 'build', index: build.index };

  if (s.settings.mortgage) {
    const lift = ownedBy(s, p.id).find((b) => b.mortgaged && p.money - unmortgageCost(b) >= RESERVE * 3);
    if (lift) return { type: 'unmortgage', index: lift.index };
  }

  const offer = tradeIdea(s, p);
  if (offer) return offer;

  if (canRollAgain(s) && canRoll(s, p.id)) return { type: 'roll' };
  return { type: 'endTurn' };
}

// One trade attempt per bot per turn: try to buy the last tile of a set.
const attempted = new Set();
function tradeIdea(s, p) {
  const key = `${s.turnCount}:${p.id}`;
  if (attempted.has(key) || s.trades.some((t) => t.fromId === p.id)) return null;
  attempted.add(key);
  if (attempted.size > 5000) attempted.clear();
  const groups = new Set(ownedBy(s, p.id).filter((b) => b.type === 'city').map((b) => b.group));
  for (const g of groups) {
    const set = groupTiles(s, g);
    const missing = set.filter((b) => b.ownerId !== p.id);
    if (missing.length !== 1) continue;
    const target = missing[0];
    if (!target.ownerId || groupHasBuildings(s, g)) continue;
    const owner = player(s, target.ownerId);
    if (!owner || owner.bankrupt) continue;
    const price = Math.floor(target.price * (1.6 + (s.turnCount % 5) * 0.15));
    if (p.money - price < RESERVE) continue;
    return { type: 'proposeTrade', toId: owner.id, give: { money: price }, get: { tiles: [target.index] } };
  }
  return null;
}

/** How much a bot is willing to pay for a tile at auction. */
function valueFor(s, p, tile) {
  let v = tile.price;
  if (tile.type === 'city') {
    const set = groupTiles(s, tile.group);
    const mine = set.filter((b) => b.ownerId === p.id).length;
    if (mine === set.length - 1) v *= 1.6;
    else if (mine > 0) v *= 1.2;
  }
  return Math.floor(v);
}

export function botAuctionBid(s, id) {
  const a = s.auction;
  if (!a) return null;
  const p = player(s, id);
  if (!p || p.bankrupt || a.bidderId === id) return null;
  const tile = s.blocks[a.index];
  const limit = Math.min(valueFor(s, p, tile), p.money - 50);
  const step = a.bid < 50 ? RULES.auctionSteps[1] : RULES.auctionSteps[0] * 5;
  const next = a.bid + step;
  return next <= limit ? { type: 'bid', amount: next } : null;
}

function offerValue(s, receiver, offer) {
  let v = offer.money;
  for (const i of offer.tiles) {
    const t = s.blocks[i];
    v += t.mortgaged ? t.price / 2 : valueFor(s, receiver, t);
  }
  v += offer.pardons.length * 50;
  return v;
}

/** Bots accept trades that clearly favour them and don't break a set they own. */
export function botTradeResponse(s, id, trade) {
  const me = player(s, id);
  const breaksSet = trade.get.tiles.some((i) => {
    const t = s.blocks[i];
    return t.type === 'city' && ownsFullSet(s, t.group, me.id);
  });
  if (breaksSet) return { type: 'declineTrade', tradeId: trade.id };
  const gain = offerValue(s, me, trade.give);
  const loss = offerValue(s, me, trade.get);
  if (trade.get.money > me.money - 50) return { type: 'declineTrade', tradeId: trade.id };
  return gain >= loss * 1.15 ? { type: 'acceptTrade', tradeId: trade.id } : { type: 'declineTrade', tradeId: trade.id };
}

export { groupHasBuildings };
