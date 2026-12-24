# Boomtown

A local, playable property-trading board game. Its mechanics and turn flow follow what we documented in
`../analysis/notes/rules.md`. All code, names, card text and visuals are our own.

## Run

```sh
cd game
npm start          # http://127.0.0.1:5173/  (this computer only)
npm run start:lan  # also reachable from phones/laptops on your network: http://<this-computer's-IP>:5173/
```

It needs Node 18 or newer (22+ recommended) and has no dependencies. Open it through the server, not from `file://`.

### Deploy as a static site (peer-to-peer online play)

The game, including online rooms, works from any static host (Vercel, Netlify, Cloudflare Pages, GitHub Pages):
publish the `game/` folder as-is, with no build step. On Vercel set the root directory to `game` and the framework to "Other".
Security headers ship with it: `vercel.json` (Vercel), `_headers` (Netlify, Cloudflare Pages) and `security-headers.json` (the Node server).
Online play then runs peer-to-peer (see below); the Node server is optional.

## Test

```sh
npm test            # everything
npm run test:rules  # rules engine, statistics, bot simulations (fast)
npm run test:ui     # browser UI checks (needs Edge or Chrome; set BROWSER_PATH if it isn't found)
```

- `tests/engine.test.mjs`: rule-by-rule tests covering movement, Launch rewards, rent, taxes, doubles, Lockup, Holiday, building, mortgages, debt, auctions, cards, trades and the turn timer.
- `tests/simulation.test.mjs`: plays 12 full bot-only games with different house rules and checks that each one finishes cleanly.
- `tests/stats.test.mjs`: rent/lap/purchase statistics, the set-complete event, net worth and final standings.
- `tests/multiplayer.test.mjs`: the online rooms: joining, host-only actions, turn enforcement, input cleaning (no forced dice), hidden RNG seed/deck order, that server files are not served, and the peer-to-peer host lobby (fixed code, joiners can't create rooms).
- `tests/security.test.mjs`: a fake host sending booby-trapped game data (script/markup injection, CSS injection, prototype pollution, bad ids), security headers, malformed requests, cross-site WebSocket connections.
- `tests/ui.test.mjs`: starts the server and a headless Edge/Chrome (DevTools protocol, no dependencies) and checks every preview screen at desktop and phone size for script errors, clipped text, content spilling off-screen and unreadably small text.

## Features

- Lobby with 2–8 players: any mix of hot-seat humans and bots, colours, and all house rules (starting cash, double rent on full sets, Holiday jackpot, auctions, no rent from Lockup, mortgages, even building, random order, turn timer).
- 40-tile **India board** priced in ₹:
  - 22 cities in 8 state sets: Bihar, Madhya Pradesh, Rajasthan, Uttar Pradesh, Gujarat, Tamil Nadu, Karnataka and Maharashtra, ending with Pune and Mumbai.
  - 4 airports (DEL, CCU, HYD, COK) and 2 utilities (Power Grid, Water Board).
  - Fortune and Mystery decks with 17 India-flavoured cards each, shuffled every game.
  - Income Tax (10%) and GST (₹75).
  - Each state has its own original three-stripe flag with an emblem (Indian states have no official flags), and each city tile has a state-tinted background with a landmark icon.
  - The strip on the inner edge of a property is neutral until someone buys it, then shows the owner's colour.
  - The currency symbol is a single constant in `src/board.js`.
- Turn flow:
  - Doubles give an extra roll; three doubles send you to Lockup.
  - Lockup: roll for doubles, pay $50 bail or use a pardon card. You're released after 3 attempts.
  - Holiday skips your next turn.
  - Passing Launch pays $200; landing exactly on it pays $300.
- Properties: buy, auction, build houses and hotels (evenly), sell buildings for half, mortgage (50%, lifting costs 110%), sell to the bank for half.
- Debt: unpaid rent sends later income to the creditor. You can raise money or declare bankruptcy.
- Trades between any players (properties, cash, pardon cards). Bots evaluate offers and propose set-completing deals.
- Turn timer: 20 s grace plus a 60 s personal bank (max 180 s, refilled each turn). After two auto-played turns the player is removed.
- The game autosaves to `localStorage`, and "Continue saved game" appears in the lobby.

## Look and feel

The visual design, wording and sounds are original: a midnight-navy theme with mint and amber accents, gem-shaped player
pieces, an emblem for each set, and sound effects synthesised with Web Audio (no audio files).
- **Animations:** 3D tumbling dice, tokens hopping tile by tile (or "teleporting" for cards and Lockup), Fortune and Mystery card flips, a purchase flash, houses popping in, money floating up on player cards, a turn-timer ring with tick sounds, an auction countdown bar, and confetti on a win.
- **Accessibility:** keyboard shortcuts (Space roll or end turn, B buy, Esc close), mute toggle, a rules dialog, a confirmation dialog instead of `confirm()`, a responsive layout down to phone width, and `prefers-reduced-motion` support.
- The engine emits animation events (`state.fx`), which the UI plays in order before handing control back to players or bots.

## Layout

```
src/board.js    board tiles, colour groups, card decks (our own names)
src/engine.js   pure rules engine: createGame / act / tick (no DOM)
src/bots.js     bot decisions (turn, auction bids, trade replies and offers)
src/main.js     UI: lobby, board, animation queue, controls, tile card, trades
src/effects.js  3D dice, confetti, floating labels
src/sound.js    synthesised sound effects
serve.mjs       static server + optional server-hosted rooms (WebSocket /ws)
src/rooms.js    rooms, bots, input cleaning (runs in the host's browser tab or in Node)
src/p2p.js      peer-to-peer online play (PeerJS / WebRTC): HostNet and JoinNet
src/net-config.js  relay (TURN) and matchmaking server settings for online play
src/validate.js checks every message a screen receives from the room owner
themes/fonts/   self-hosted fonts (SIL OFL, see LICENSES.txt)
src/net.js      server-hosted online play over WebSocket (?net=server)
src/vendor/     peerjs.min.js 1.5.5 (MIT, see peerjs.LICENSE.txt)
server/         ws.mjs (WebSocket), rooms.mjs (re-exports src/rooms.js)
themes/         ps5.css, arcade*.css (look), mobile.css (phone layout)
```

The engine is a deterministic state machine (seeded RNG, explicit `now`), so a networked multiplayer
server can reuse it as-is later.

## Console theme (`ps5-theme` branch)

`themes/ps5.css` and `src/ps5.js` add a console-dashboard look:
- a deep-blue ambient background with light waves and drifting particles, and frosted-glass panels;
- thin Mukta type (a free font close to the console UI look; the original system font is proprietary), white focus rings that scale the hovered item, and pill buttons that turn white on focus;
- a status-bar clock in the lobby, a soft synthesised blip when moving between items, and a light-flash transition between screens.

Everything is original styling, with no console maker logos, fonts, icons or sounds. To go back to the original look, remove the two `ps5` lines in `index.html`.


## Arcade theme

`themes/arcade.css` (loaded after `themes/ps5.css`) gives the interface a mobile-game look: chunky outlined buttons that press down,
Lilita One / Nunito type, ribbon headers, HUD counters, coin money pills, a turn tag and pop-in dialogs. The board tiles and the
property card are deliberately left as they were. Remove its `<link>` in `index.html` to go back to the plain console theme.

## UI previews

Open a demo game straight into one screen (live, never saved over your game):
`?preview=auction`, `?preview=trade`, `?preview=offers`, `?preview=property`, `?preview=card`, `?preview=results`
(for example http://127.0.0.1:5173/?preview=auction). A bar at the bottom switches between them, and "Exit" returns to the lobby.

## Online multiplayer

Click **Create room** in the lobby to get a 5-letter code; friends open the same address and **Join** with it.
The host adds bots, sets the house rules and starts the game; a crown marks the host.

### Peer-to-peer (default)

- The host's browser tab owns the room: it runs `src/rooms.js` (the same code the Node server uses) with the rules engine,
  bots, turn clock and auctions. Other players connect straight to the host over a WebRTC data channel (PeerJS, vendored).
- The room code is the host's peer id (`boomtown-v1-<CODE>`) on PeerJS's free public signalling service, which only
  introduces the browsers; game traffic goes browser to browser (encrypted by WebRTC). A public STUN server finds the route.
  PeerJS's old default relays (eu-0/us-0.turn.peerjs.com) no longer exist, so without your own relay a few very strict
  networks can't connect. Add one in `src/net-config.js`; that also enables **Hide my IP address** (relay-only connections).
- Both sides ping every 3 s. If the host closes the tab, players are told at once ("The host closed the room");
  if the host's tab crashes or loses its connection, players are told after about 40 s. Players who drop reconnect to the same seat.
- **The game ends if the host leaves.** The host gets a "leave this page?" warning, and the lobby reminds them to keep the tab open.
  A host tab in the background is slowed down by the browser, so bots and timers can lag a little.
- Players never receive the seed or deck order, but the host's own browser holds them, so a determined host could cheat.
- To use your own relay or PeerServer, edit `src/net-config.js` (and connect-src in the security headers for a PeerServer).

### Server-hosted (`?net=server`)

Open the game with `?net=server` while it is served by `npm start` / `npm run start:lan` (or a Node host such as Render) to have
the server own the rooms instead. Games then survive the host leaving and nobody can see the seed.

- The server (`src/rooms.js` via `server/rooms.mjs`) owns the game: it runs the same rules engine and bots as the browser, the turn clock and auctions.
  Browsers only send intents (`{t:'act', action}`); every action is cleaned (e.g. forced dice are dropped) and validated by the engine.
- Clients never receive the RNG seed or the deck order, so upcoming dice and cards can't be peeked at.
- Bots wait for the clients' animations before moving. A reload rejoins the same seat (per-tab id in `sessionStorage`).
- WebSocket handling is a small dependency-free implementation in `server/ws.mjs`. Only the game files (`index.html`, `style.css`, `src/`, `themes/`) are served.
- `npm start` listens on 127.0.0.1 only; use `npm run start:lan` to let other devices on your network join.

## Rewards, sounds and results

- Reward moments: coins burst from your card when you pass or land on Launch, coins fly to the owner when rent is paid, a **SOLD!** stamp on purchases,
  and a **SET COMPLETE!** banner with confetti when a state set is finished.
- Sounds are synthesised arcade effects (coin pickups, ka-ching, stamp, rent "wah", set jingle, fanfare, button clicks); still no audio files.
- The results screen shows a podium (net worth), highlights (top earning place, landlord, big spender, most laps, jailbird), a full per-player
  statistics table, and Rematch / Lobby buttons. The engine records the statistics (`state.stats`, `state.tileRent`).

## Phone layout

Below 760px wide (`themes/mobile.css`): the board fills the width, the turn line and action buttons (including auctions) live in a fixed bottom bar,
the log sits under the board, the property card opens as a bottom sheet, and the lobby, trade window and results stack into one column.

## Security

Threats considered: a modified host attacking players, players attacking the host or the server, other websites, and
network eavesdroppers. What protects against each:

- **Untrusted room owner.** Every message a screen receives from the room owner goes through `src/validate.js`. That covers peer-to-peer
  hosts, the Node server and the host's own screen. Only known message types get through. Strings lose `< > " ` \` and control characters.
  Colours must be `#rrggbb`, ids must be `p1`..`p8`, numbers must be finite, object keys must be plain (no `__proto__`), and sizes and nesting
  are capped. Board facts (names, prices, groups) always come from the player's own copy of the game. If a state still can't be shown,
  the player leaves the room instead.
- **No script injection.** A Content-Security-Policy allows only the site's own scripts (no inline scripts, inline event handlers
  or `javascript:` links), its own styles and fonts, images from the site or `data:`, and network connections only to the site
  and the PeerJS matchmaker. The UI also escapes all text. Fonts are self-hosted, so no third-party CSS is loaded.
- **Untrusted players.** Players can only send intents. They are cleaned (`cleanAction`, no forced dice) and checked by the
  rules engine. Seats are tied to a secret per-tab id. Messages are size-capped and rate-limited. The host accepts only
  plain-JSON connections, at most 12 at once. A connection that doesn't take a seat within 20 s, goes silent for 12 s, or floods
  messages is dropped.
- **Node server.** It serves only the game files, with security headers. It rejects non-GET methods, malformed paths and NUL bytes.
  WebSocket connections from other websites (Origin check), more than 16 per address or 1000 in total, oversized or flooding frames,
  and idle sockets are all refused or closed.
- **Other websites.** `frame-ancestors 'none'` and `X-Frame-Options: DENY` block clickjacking, and `Referrer-Policy: no-referrer` is set.
  Camera, microphone, location and payment permissions are switched off.

What can't be removed in a peer-to-peer game (use server mode, `?net=server`, when this matters):
- **The host can cheat.** The host's browser holds the dice seed and card order. Only a server you control can prevent that.
- **The game ends if the host leaves.**
- **Players can see each other's IP addresses** unless a relay is configured in `src/net-config.js` and **Hide my IP address** is on.
  The relay and the PeerJS matchmaker still see IP addresses (like any website), but not the game content.
- **Availability depends on third parties:** the public PeerJS matchmaker and STUN server.
