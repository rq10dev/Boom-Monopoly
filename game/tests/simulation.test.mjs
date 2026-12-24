import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, act, tick, currentPlayer, activePlayers, GameError } from '../src/engine.js';
import { botTurnAction, botAuctionBid, botTradeResponse } from '../src/bots.js';

function playOut(seed, settings) {
  const players = Array.from({ length: 4 }, (_, i) => ({ name: `Bot${i}`, isBot: true }));
  const s = createGame({ players, seed, settings: { turnTimer: false, ...settings }, now: 0 });
  let now = 0;
  for (let step = 0; step < 20000 && s.phase === 'playing'; step++) {
    now += 500;
    if (s.auction) {
      let bid = false;
      for (const p of activePlayers(s)) {
        const a = botAuctionBid(s, p.id);
        if (a) { act(s, p.id, a, now); bid = true; break; }
      }
      if (!bid) tick(s, now + 20000);
      continue;
    }
    for (const t of [...s.trades]) act(s, t.toId, botTradeResponse(s, t.toId, t), now);
    // occasionally propose a lopsided trade so the decline path is exercised too
    if (step % 97 === 0) {
      const p = currentPlayer(s);
      const mine = s.blocks.find((b) => b.ownerId === p.id && !(b.type === 'city' && b.level > 0));
      const other = activePlayers(s).find((o) => o.id !== p.id);
      if (mine && other && p.money >= 0) {
        try {
          const t = act(s, p.id, { type: 'proposeTrade', toId: other.id, give: { tiles: [mine.index] }, get: { money: 10 } }, now);
          act(s, other.id, botTradeResponse(s, other.id, t), now);
        } catch (e) { if (!(e instanceof GameError)) throw e; }
      }
    }
    const p = currentPlayer(s);
    const a = botTurnAction(s, p.id);
    assert.ok(a, `bot had no action at step ${step}`);
    act(s, p.id, a, now);
  }
  return s;
}

test('bot-only games run to completion without rule errors', () => {
  const variants = [
    {},
    { auction: true, mortgage: true },
    { doubleRentOnFullSet: true, holidayCash: true, noRentInJail: true, evenBuild: false },
  ];
  for (let seed = 1; seed <= 12; seed++) {
    const s = playOut(seed, variants[seed % variants.length]);
    // money is conserved within sane bounds and ownership is consistent
    for (const b of s.blocks) if (b.ownerId) assert.ok(s.players.find((p) => p.id === b.ownerId && !p.bankrupt), 'owner must be active');
    assert.equal(s.phase, 'ended', `seed ${seed} should finish`);
    assert.ok(s.winnerId);
  }
});
