import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, act, tick, currentPlayer, rentFor, canRoll, canEndTurn, inJail, onHoliday,
  RULES, CLOCK, GameError,
} from '../src/engine.js';

const T0 = 1_000_000;
function game(settings = {}, n = 3) {
  const players = Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, color: '#000' }));
  return createGame({ players, settings: { shuffleOrder: false, turnTimer: false, ...settings }, seed: 42, now: T0 });
}
const roll = (s, dice) => act(s, currentPlayer(s).id, { type: 'roll', dice }, T0);
const end = (s) => act(s, currentPlayer(s).id, { type: 'endTurn' }, T0);
const own = (s, index, id) => { s.blocks[index].ownerId = id; };

test('rolling moves the player and passing Launch pays 200', () => {
  const s = game();
  const p = currentPlayer(s);
  p.position = 38;
  roll(s, [2, 1]); // 38 -> 1
  assert.equal(p.position, 1);
  assert.equal(p.money, 1500 + RULES.passReward);
});

test('landing exactly on Launch pays 300 (not 200)', () => {
  const s = game();
  const p = currentPlayer(s);
  p.position = 36;
  roll(s, [3, 1]);
  assert.equal(p.position, 0);
  assert.equal(p.money, 1500 + RULES.landReward);
});

test('buying a property and paying city rent', () => {
  const s = game();
  const [a, b] = s.players;
  roll(s, [1, 2]); // index 3 Bramble End
  act(s, a.id, { type: 'buy' }, T0);
  assert.equal(s.blocks[3].ownerId, a.id);
  assert.equal(a.money, 1440);
  end(s);
  roll(s, [2, 1]);
  assert.equal(b.money, 1496);
  assert.equal(a.money, 1444);
});

test('x2 rent on a full set only applies when the setting is on and the city has no buildings', () => {
  const s = game({ doubleRentOnFullSet: true });
  const a = s.players[0];
  own(s, 1, a.id); own(s, 3, a.id);
  assert.equal(rentFor(s, s.blocks[3]), 8);
  s.blocks[3].level = 1; s.blocks[1].level = 1;
  assert.equal(rentFor(s, s.blocks[3]), 20);
  s.settings.doubleRentOnFullSet = false; s.blocks[3].level = 0;
  assert.equal(rentFor(s, s.blocks[3]), 4);
});

test('station rent scales with stations owned; utility rent is dice x 4/10', () => {
  const s = game();
  const a = s.players[0];
  own(s, 5, a.id);
  assert.equal(rentFor(s, s.blocks[5]), 25);
  own(s, 15, a.id); own(s, 25, a.id);
  assert.equal(rentFor(s, s.blocks[5]), 100);
  own(s, 12, a.id);
  s.dice = [3, 4];
  assert.equal(rentFor(s, s.blocks[12]), 28);
  own(s, 27, a.id);
  assert.equal(rentFor(s, s.blocks[12]), 70);
});

test('income tax is 10% of cash, luxury tax is flat 75', () => {
  const s = game();
  const p = currentPlayer(s);
  roll(s, [1, 3]); // index 4
  assert.equal(p.money, 1350);
  end(s);
  const q = currentPlayer(s);
  q.position = 34;
  roll(s, [1, 3]); // 38
  assert.equal(q.money, 1425);
});

test('doubles give another roll; three doubles send you to Lockup', () => {
  const s = game();
  const p = currentPlayer(s);
  roll(s, [1, 1]);
  assert.ok(canRoll(s, p.id));
  assert.ok(!canEndTurn(s, p.id));
  roll(s, [2, 2]);
  roll(s, [3, 3]);
  assert.ok(inJail(s, p.id));
  assert.equal(p.position, s.jailIndex);
  assert.notEqual(currentPlayer(s).id, p.id, 'turn passes after being sent to Lockup');
});

test('Lockup: fail twice, then escape with doubles and move, turn ends', () => {
  const s = game({}, 2);
  const [a, b] = s.players;
  a.position = 27;
  roll(s, [1, 2]); // 30 -> busted
  assert.ok(inJail(s, a.id));
  assert.equal(currentPlayer(s).id, b.id);
  roll(s, [1, 2]); end(s);
  roll(s, [1, 2]); // a fails
  assert.equal(s.jail[a.id], 2);
  assert.equal(currentPlayer(s).id, b.id);
  roll(s, [1, 2]); end(s);
  roll(s, [4, 4]); // a escapes and moves 8 from 10 to 18
  assert.ok(!inJail(s, a.id));
  assert.equal(a.position, 18);
  assert.equal(currentPlayer(s).id, b.id);
});

test('Lockup: released after three failed attempts without moving', () => {
  const s = game({}, 2);
  const [a] = s.players;
  s.jail[a.id] = 1; a.position = s.jailIndex;
  roll(s, [1, 2]);
  assert.ok(!inJail(s, a.id));
  assert.equal(a.position, s.jailIndex);
});

test('paying the Lockup fee lets you roll normally', () => {
  const s = game();
  const a = currentPlayer(s);
  s.jail[a.id] = 3; a.position = s.jailIndex;
  act(s, a.id, { type: 'payJail' }, T0);
  assert.equal(a.money, 1450);
  roll(s, [2, 3]);
  assert.equal(a.position, 15);
  assert.equal(currentPlayer(s).id, a.id);
});

test('Holiday skips the next turn', () => {
  const s = game({}, 3);
  const [a, b, c] = s.players;
  a.position = 17;
  roll(s, [1, 2]); // 20 holiday
  assert.ok(onHoliday(s, a.id));
  assert.equal(currentPlayer(s).id, b.id);
  roll(s, [1, 2]); end(s);
  roll(s, [1, 2]); end(s); // c ends -> a skipped -> b
  assert.equal(currentPlayer(s).id, b.id);
  assert.ok(!onHoliday(s, a.id));
});

test('Holiday cash pot collects taxes and pays out on Holiday', () => {
  const s = game({ holidayCash: true }, 2);
  const [a, b] = s.players;
  roll(s, [1, 3]); // tax 150
  assert.equal(s.holidayPot, 150);
  end(s);
  b.position = 17;
  roll(s, [1, 2]);
  assert.equal(b.money, 1650);
  assert.equal(s.holidayPot, 0);
});

test('building needs the full set and must be even', () => {
  const s = game();
  const a = currentPlayer(s);
  own(s, 1, a.id);
  assert.throws(() => act(s, a.id, { type: 'build', index: 1 }, T0), GameError);
  own(s, 3, a.id);
  act(s, a.id, { type: 'build', index: 1 }, T0);
  assert.throws(() => act(s, a.id, { type: 'build', index: 1 }, T0), /evenly/);
  act(s, a.id, { type: 'build', index: 3 }, T0);
  assert.equal(a.money, 1400);
  act(s, a.id, { type: 'sellBuilding', index: 3 }, T0);
  assert.equal(a.money, 1425);
});

test('hotel uses the hotel price at level 5', () => {
  const s = game({ evenBuild: false });
  const a = currentPlayer(s);
  own(s, 1, a.id); own(s, 3, a.id);
  for (let i = 0; i < 5; i++) act(s, a.id, { type: 'build', index: 1 }, T0);
  assert.equal(s.blocks[1].level, 5);
  assert.throws(() => act(s, a.id, { type: 'build', index: 1 }, T0), /hotel/);
});

test('mortgage gives half, lifting costs 110%, mortgaged property collects no rent', () => {
  const s = game({ mortgage: true }, 2);
  const [a, b] = s.players;
  own(s, 39, a.id);
  act(s, a.id, { type: 'mortgage', index: 39 }, T0);
  assert.equal(a.money, 1700);
  assert.equal(rentFor(s, s.blocks[39]), 0);
  act(s, a.id, { type: 'unmortgage', index: 39 }, T0);
  assert.equal(a.money, 1700 - 220);
  assert.equal(b.money, 1500);
});

test('selling a property to the bank pays half its price', () => {
  const s = game();
  const a = currentPlayer(s);
  own(s, 39, a.id);
  act(s, a.id, { type: 'sellProperty', index: 39 }, T0);
  assert.equal(a.money, 1700);
  assert.equal(s.blocks[39].ownerId, null);
});

test('unpayable rent creates a debt to the creditor; later income repays them', () => {
  const s = game({}, 2);
  const [a, b] = s.players;
  own(s, 39, b.id); s.blocks[39].level = 5; own(s, 37, b.id); s.blocks[37].level = 5;
  a.money = 500; a.position = 35;
  roll(s, [2, 2]); // 39, rent 2000
  assert.equal(a.money, -1500);
  assert.equal(a.debtTo, b.id);
  assert.equal(b.money, 2000);
  assert.ok(!canRoll(s, a.id));
  assert.throws(() => end(s), /debt/);
  own(s, 5, a.id);
  act(s, a.id, { type: 'sellProperty', index: 5 }, T0); // +100 goes to creditor too
  assert.equal(b.money, 2100);
  assert.equal(a.money, -1400);
  act(s, a.id, { type: 'bankrupt' }, T0);
  assert.equal(s.phase, 'ended');
  assert.equal(s.winnerId, b.id);
});

test('auction: skipping a purchase starts an auction that the highest bidder wins', () => {
  const s = game({ auction: true }, 3);
  const [a, b, c] = s.players;
  roll(s, [1, 2]);
  end(s);
  assert.ok(s.auction);
  act(s, b.id, { type: 'bid', amount: 10 }, T0 + 1000);
  act(s, c.id, { type: 'bid', amount: 30 }, T0 + 2000);
  assert.throws(() => act(s, b.id, { type: 'bid', amount: 30 }, T0 + 2500), /Bid more/);
  assert.equal(tick(s, T0 + 9000), false);
  assert.equal(tick(s, T0 + RULES.auctionStartMs + 1), true);
  assert.equal(s.blocks[3].ownerId, c.id);
  assert.equal(c.money, 1470);
  assert.equal(currentPlayer(s).id, b.id, 'turn ends after the auction');
});

test('cards: pardon card is kept and can be used; decks are shuffled per seed', () => {
  const s = game();
  const a = currentPlayer(s);
  const deck = s.decks.fortune;
  deck.cards = [{ text: 'pardon', effect: { type: 'pardon' } }, { text: '+200', effect: { type: 'earn', amount: 200 } }];
  roll(s, [1, 1]); // index 2 fortune
  assert.equal(deck.pardonHolder, a.id);
  s.jail[a.id] = 3;
  s.rolled = false; s.canAct = false;
  act(s, a.id, { type: 'usePardon' }, T0);
  assert.equal(deck.pardonHolder, null);
  const other = createGame({ players: [{ name: 'x' }, { name: 'y' }], seed: 7 });
  const again = createGame({ players: [{ name: 'x' }, { name: 'y' }], seed: 7 });
  assert.deepEqual(other.decks.mystery.cards.map((c) => c.text), again.decks.mystery.cards.map((c) => c.text));
});

test('card: collect from every player and go back 3 spaces', () => {
  const s = game({}, 3);
  const [a, b, c] = s.players;
  s.decks.fortune.cards = [{ text: 'party', effect: { type: 'collectEach', amount: 50 } }];
  roll(s, [1, 1]);
  assert.equal(a.money, 1600);
  assert.equal(b.money, 1450);
  assert.equal(c.money, 1450);
});

test('trade swaps properties and money when accepted', () => {
  const s = game({}, 2);
  const [a, b] = s.players;
  own(s, 1, a.id); own(s, 3, b.id);
  const t = act(s, a.id, { type: 'proposeTrade', toId: b.id, give: { tiles: [1], money: 50 }, get: { tiles: [3] } }, T0);
  act(s, b.id, { type: 'acceptTrade', tradeId: t.id }, T0);
  assert.equal(s.blocks[1].ownerId, b.id);
  assert.equal(s.blocks[3].ownerId, a.id);
  assert.equal(a.money, 1450);
  assert.equal(b.money, 1550);
});

test('turn timer: an idle player is auto-played, then removed', () => {
  const s = game({ turnTimer: true }, 3);
  const a = currentPlayer(s);
  const timeout = T0 + CLOCK.graceMs + CLOCK.bankStartMs + 1;
  assert.equal(tick(s, timeout - 2), false);
  assert.equal(tick(s, timeout), true);
  assert.notEqual(currentPlayer(s).id, a.id);
  assert.equal(a.autoTurns, 1);
});
