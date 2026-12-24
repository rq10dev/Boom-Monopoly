import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, act, currentPlayer, netWorth, standings, RULES } from '../src/engine.js';

const T0 = 1_000_000;
function game(n = 3) {
  const players = Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, color: '#000' }));
  return createGame({ players, settings: { shuffleOrder: false, turnTimer: false }, seed: 42, now: T0 });
}
const roll = (s, dice) => act(s, currentPlayer(s).id, { type: 'roll', dice }, T0);
const fxOf = (s, type) => s.fx.filter((f) => f.type === type);

test('rent is recorded for payer, owner and tile, with a rent event', () => {
  const s = game();
  const [a, b] = s.players;
  s.blocks[3].ownerId = b.id;
  roll(s, [1, 2]); // a lands on 3
  const rent = s.blocks[3].rents[0];
  assert.equal(s.stats[a.id].rentPaid, rent);
  assert.equal(s.stats[b.id].rentEarned, rent);
  assert.equal(s.tileRent[3], rent);
  assert.deepEqual(fxOf(s, 'rent').at(-1), { ...fxOf(s, 'rent').at(-1), playerId: a.id, toId: b.id, amount: rent, index: 3 });
});

test('passing Launch counts a lap and emits a collect event', () => {
  const s = game();
  const p = currentPlayer(s);
  p.position = 38;
  roll(s, [2, 1]);
  assert.equal(s.stats[p.id].laps, 1);
  assert.equal(fxOf(s, 'collect').at(-1).amount, RULES.passReward);
});

test('buying the last city of a state emits a set event; buying stats tracked', () => {
  const s = game();
  const p = currentPlayer(s);
  s.blocks[1].ownerId = p.id; // Gaya (Bihar has Gaya + Patna)
  roll(s, [1, 2]); // lands on 3 = Patna
  act(s, p.id, { type: 'buy' }, T0);
  const set = fxOf(s, 'set').at(-1);
  assert.ok(set, 'set event');
  assert.equal(set.group, 'bihar');
  assert.equal(s.stats[p.id].bought, 1);
  assert.equal(s.stats[p.id].spent, s.blocks[3].price);
});

test('net worth counts cash, property and buildings; standings rank survivors then last-out first', () => {
  const s = game(3);
  const [a, b, c] = s.players;
  s.blocks[1].ownerId = a.id;
  s.blocks[3].ownerId = a.id;
  s.blocks[3].level = 2;
  assert.equal(netWorth(s, a.id), a.money + s.blocks[1].price + s.blocks[3].price + 2 * s.blocks[3].housePrice);
  act(s, c.id, { type: 'bankrupt' }, T0);
  act(s, b.id, { type: 'bankrupt' }, T0);
  assert.equal(s.phase, 'ended');
  assert.deepEqual(standings(s).map((p) => p.id), [a.id, b.id, c.id]);
});
