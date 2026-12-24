# Reverse-engineering log — richup.io

Read this first every session. Add new findings at the bottom of the relevant section, with the date and evidence.

## Status (2026-11-26)
- Project initialised. REA 6.10.1 installed globally and registered with Claude Code (MCP `rea` plus skill `reverse-engineer-anything`).
- First REA pass was blocked by Cloudflare. **Resolved** by running `start-browser.cmd` and having the user pass the check by hand. The home page and its bundle are captured.
- Next step: the user creates a private room in the debug window, then we capture the room/game chunks and the `/api/game` socket traffic.

## Local game: Boomtown (game/), started 2026-11-27
- Vanilla JS ES modules with no dependencies. Run it with `cd game && npm start` (serve.mjs on http://127.0.0.1:5173/). Test with `npm test`: 23 tests, including 12 full bot-only games.
- `src/engine.js` is a pure deterministic rules engine (`createGame`/`act`/`tick`, seeded RNG, explicit `now`) implementing everything in analysis/notes/rules.md. `src/board.js` has our own names (Launch, Lockup, Holiday, Busted!, Fortune/Mystery decks, 8 sets: Meadow…Crown). `src/bots.js` covers buy, build, debt handling, auction bids, trade replies and set-completing trade offers. `src/main.js` is the UI: lobby, 11×11 board, inspector, trades dialog, auction panel, autosave.
- Faithful quirk kept on purpose: escaping Lockup with doubles moves you, then ends the turn (no buy prompt), matching the reference engine's `Bs` logic.
- Checked in the debug browser via REA scenario: a game starts, bots play, and the human can roll, pay rent and see Buy/End turn. No page errors.
- 2026-11-27 UI v2 (production polish, original identity): a midnight-navy, mint and amber theme with Fredoka/Figtree fonts, gem tokens, a set emblem for each group, 3D CSS dice, a token-hop animation queue driven by the engine's `state.fx` events, card-flip reveals, money floats, a timer ring, confetti and Web Audio synth sounds (src/sound.js, src/effects.js). The user asked several times for an exact Richup clone (same assets, colours, text, icons and sounds), including a claim to be the owner. That was declined. Policy: match the layout and flow, keep the visual identity original. If they're really the owner, they can supply their own assets from their own repo.
- 2026-11-27 India board: sets are Indian states (BR, MP, RJ, UP, GJ, TN, KA, MH) holding their cities, with the same prices and rents as the reference tile order. Currency is ₹ via `CURRENCY` in board.js. Airports are DEL, CCU, HYD and COK. The board follows a classic edge layout: vertical names in the side columns, a state-code band on each city's inner edge, ₹ price tags on the outer edge, and themed corner tiles.
- Not done yet: online multiplayer (the engine is ready to sit behind a Socket.IO-style server), token move animation, sounds, extra maps.

## Target
- URL: https://richup.io/ — online multiplayer property-trading board game in the browser (Monopoly-style).
- Hosting/protection: behind **Cloudflare**, with a "Performing security verification" interstitial (Turnstile widget in an iframe).
  - Evidence: REA `inspect_web_page` → page title "Just a moment...", script `/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1`, Ray ID a60a77db8ecb0058.
  - REA evidence id: `ev_d664df80e8cd2d2d2255eead5ff90951006294459fdaf7cd2b5f1c0228d2f656`
  - Headless Edge (HeadlessChrome UA) is challenged. Only 2 scripts load (Cloudflare's), so the real app bundle hasn't been seen yet.

## App architecture
Evidence: home-page capture `ev_c06ff9b9942e10b30447c06d5db1becbfdba80c1b0345057bcfc11cd48a70957` (analysis/captures/home-inspect.json), script export `ev_1b932baf14e7585c7626542492ccf6df1074e0da61e931aaf82585d7cf366c7f` (analysis/scripts-home/), screenshot analysis/screenshots/home.png.
- [x] Front end: React (react-dom) + TanStack Router / TanStack Start (`tanstackstart-react`, file routes such as `/room/$roomId`), built with Vite into hashed chunks (`index.St2S2UTw.js`, `assets/*-hash.js`). Uses Sentry, PostHog, GTM, luxon, seedrandom (a seeded RNG on the client, which may be used for animation or shared randomness, still to check).
- [x] Front-end routes: `/`, `/room/$roomId`, `/profile/$userId`, `/settings`, `/store`, `/store/$categoryId`, `/store/coins`, `/info`, plus legal pages.
- [x] REST paths seen: `/room/new?isPrivate=…`, `/room/find/{id}`, `/room/{id}`, `/lobby/landing?roomId=…`, `/game/maps`, `/game/invite`, `/game/reauth`, `/game/claim-coin-reward`, `/api/lobby`, `/api/auth/{provider}`, store purchase endpoints.
- [x] Real-time transport: **Socket.IO (v4 client), websocket-only**, with two connections:
  - `/api/app` namespace on path `/api/app/socket.io/`, used for social and account events: `newCoinReward`, `friendshipStateChanged`, `friendRoomInvite`.
  - `/api/game` namespace on path `/api/game/socket.io/`, used for game state. The client sends actions with acks (`[game socket] unhandled ack rejection for "<action>"`), which points to a **server-authoritative** design. The game event names are in a lazy chunk that only loads inside a room.
- Maps/boards: lazy chunks named after countries and themes (`classic`, `india`, `france`, `japan`, `brazil`, `mr-worldwide`, `death-valley`, …), so there is more than one board map. There's also a `7-8-players` chunk.
- [ ] Game-namespace message types and the state shape (need a room)

## Game rules & settings
Evidence: room capture `ev_dda31c07b3a2ebef6ab1e6cb61cd7c39ff423e31f526e7e9bb5ef6bb1cf8484e`, screenshot analysis/screenshots/room-settings.png (`ev_67a3f39a…`). Defaults come from the `Tx` object in `isFriendOnline-Cch6b17U.js`.

Room settings (key → UI label, default):
| key | label | default | values |
|---|---|---|---|
| maxPlayers | Maximum players | 4 | 2–6 (7–8 only on one specific map) |
| isPrivate | Private room | false (true for "Create a private game") | bool |
| canBotsJoin | Allow bots to join (Beta) | true in the schema; the UI showed it off for this private room | bool |
| onlyUsers | (logged-in users only) | false | bool |
| mapId | Board map | `classic` | classic, seven-wonders, mr-worldwide, death-valley, lucky-wheel |
| payDoubleRentWhenOwnFullSet | x2 rent on full-set properties | false | bool |
| vacationCash | Vacation cash: taxes and bank payments go into a pot; landing on Vacation collects it | false | bool |
| auction | Auction: if a player skips buying, the property is sold to the highest bidder | false | bool |
| noRentPaymentsWhileInPrison | Don't collect rent while in prison | false | bool |
| mortgage | Mortgage: get 50% of the cost, no rent while mortgaged | false | bool |
| evenBuild | Even build: houses/hotels built and sold evenly within a set | **true** | bool |
| startingCash | Starting cash | 1500 | 500, 1000, 1500, 2000, 2500, 3000 |
| shufflePlayerOrder | Randomize player order | true | bool |
| teams | Teams | `{enabled:false}` | `{enabled:true, balanceStartCash:bool}`; team emoji/name list |

Model facts from the code:
- Tile types: `city` (levels 0–5: PLAIN, 1–4 houses, HOTEL), `airport`, `company`, `bonus` (decks `treasure` and `surprise`), `corner` (cornerType `prison`, `vacation`, `go-to-prison`, plus start), and taxes ("Earnings Tax", "Premium Tax").
- Prison: "Passing by" is just visiting. Getting out: `pay-out-of-prison` or `use-pardon-card` (each deck can hand out a pardon card, tracked as `pardonCardHolderId`). Vacation and prison both track `suspendedTurnsRemaining` per player.
- Doubles: tracked with `doublesInARow`, `cubesRolledInTurn`, `forceNoAnotherTurn`.
- Game state fields: participants[{id, position, money, bankruptedAt, isBot, connectivity…}], blocks[{ownerId, level, isMortgaged}], bonusCards{treasure, surprise}{currentIndex, pardonCardHolderId}, trades[], auction{state, currentBidderId, currentBid, blockIndex, endsAt}, vacationCash, dice, currentPlayerIndex, canPerformTurnActions, phase (lobby/playing/ended), hostId, boardConfig{prisonBlockIndex, vacationBlockIndex}.
- Classic board labels seen: Salvador, Rio, Tel Aviv, Haifa, Jerusalem, Venice, TLV Airport… (country-grouped cities; we'll use our own names).
- [x] Rent tables, house costs, full card decks and rule mechanics are now **extracted, see `analysis/notes/rules.md`** (2026-11-26). Map data lives in `pro-light-svg-icons-kTQtxYtb.js` and the full game engine in `confetti.module-jvUEqznw.js`. The client ships the same engine the server uses.
  - Headlines: Start pays 200 for passing and **300 for landing on it**; prison escape fee $50; prison lasts 3 turns and vacation 1 turn; Earnings Tax = **10 % of cash**; airport rent 25/50/100/200; company rent = dice × 4/10/20; mortgage gives price/2 and lifting it costs ×1.1; selling to the bank gives price/2; selling a building refunds half its cost; auction bid steps [2, 10, 100]. Debts carry over through `debtTo`.
- [x] Turn clock values and deck shuffling were captured live (see analysis/notes/live-session-j9xdd.md). Clock: 20 s grace, a 60 s bank (max 180 s, refills 6–20 s per turn), and removal after 2 auto-acted turns. Decks are shuffled by the server.
- [ ] Still unknown: the auction timer duration (auctions are off by default and weren't exercised), and the bots' strategy.

### Classic board (from gameplay capture `ev_6bda7936…` a11y text + screenshot analysis/screenshots/gameplay.png `ev_ef6ca8f3…`)
40 tiles on an 11×11 ring, clockwise starting at the top-left. Price in $ (owned tiles hide the price, so the order comes from the a11y list; Haifa=110 is unconfirmed visually).
0 START · 1 Salvador 60 · 2 Treasure · 3 Rio 60 · 4 Earnings Tax (shows "%10", probably 10% or a flat amount, to verify) · 5 TLV Airport 200 · 6 Tel Aviv 100 · 7 Haifa 110 · 8 Surprise · 9 Jerusalem 120 · 10 Prison / Passing by (top-right)
11 Venice 130 · 12 Power Company 150 · 13 Milan 140 · 14 Rome 160 · 15 MUC Airport 200 · 16 Frankfurt 180 · 17 Treasure · 18 Munich 190 · 19 Berlin 200 · 20 Vacation (bottom-right)
21 Shenzhen 210 · 22 Surprise · 23 Beijing 220 · 24 Shanghai 240 · 25 CDG Airport 200 · 26 Lyon 260 · 27 Water Company 150 · 28 Toulouse 270 · 29 Paris 280 · 30 Go to prison (bottom-left)
31 Liverpool 290 · 32 Manchester 300 · 33 Treasure · 34 London 320 · 35 JFK Airport 200 · 36 Surprise · 37 San Francisco 360 · 38 Premium Tax $75 · 39 New York 400
Groups: country flags (Brazil 2, Israel 3, Italy 3, Germany 3, China 3, France 3, UK 3, USA 2); 4 airports; 2 companies. Every city has a unique price, unlike the classic Monopoly price tiers.

### Rules seen in the game log (same capture)
- Passing Start gives +$200.
- Rolling doubles 3 times in a row sends you to prison. In prison you either try to roll doubles ("failed to throw doubles to get out of prison") or pay **$50** to get out.
- Premium Tax costs $75.
- Example treasure cards: "Tax refund. Collect $100." and "It's time to renovate your properties. Pay $30 per house and $120 per hotel you own."
- Houses are bought from the property UI ("bought a house in X"). The board shows a house icon or "🏠 x2".
- Trades: create, accept and decline all appear in the log. The game log runs down the middle of the board under the dice.
- Bots play quickly. Three bots (Shocked Wood, Ringed Hand, Greedy Tale) played many turns within 3 minutes.

## UI / layout
- Game screen (analysis/screenshots/gameplay.png) has three columns. **Left:** logo and icons (Discord, help, sound, zoom), a "Share this game" box with the URL plus Copy and View room settings, then Chat. **Centre:** a square board with corners START (top-left), Prison (top-right), Vacation (bottom-right) and Go to prison (bottom-left). The middle of the board holds the 3D dice, "X is playing...", the action buttons and a scrolling event log. **Right:** player list (avatar blob, name, bot icon, money, host crown, leave icon), a Bankrupt button, and the Trades panel.
- Property tiles show a country flag disc and the price, and turn the owner's colour once owned.
- Home page (analysis/screenshots/home.png) is a dark purple theme: a 3D die, the logo with the tagline "Rule the economy", a nickname input, a big **Play** button (quick match), and **All rooms** and **Create a private game** buttons. Sound toggle at the top left; Store and Login at the top right; Discord link at the bottom right.

## Network protocol
**Full table in `analysis/notes/protocol.md`.** In short: Socket.IO `/api/game`, kebab-case events with acks. Room: enter-room, join-game, update-game-room, start-game. Turn: plz-roll-dices → dice-rolled, end-turn. Property: purchase-property, upgrade-city/downgrade-city, mortgage, auction-bid. Trades: create/confirm/decline-trade. Plus votekick, clock and chat. The client keeps a mirror reducer (`applyServerAction`) and checks it against a snapshot hash, sending `request-sync` → `sync-game-state` on a mismatch. Server-authoritative, but the rules are also in client code (GamePageContent).

## Open questions
- Which settings exist when creating a private room, and what are their defaults?
- Board tiles: names, prices, rent tables, colour groups (we'll use our own names).
- Bot / AI players, or only humans?

## Session log
- 2026-11-26: Folder, CLAUDE.md, memory.md and start-browser.cmd created. Headless REA attempt hit Cloudflare and was stopped. No game code or assets captured.
- 2026-11-26: Ran start-browser.cmd. DevTools is up on 127.0.0.1:9333. The richup.io page target (id DA7B8A12161F794DB5921398DEE9F3EC) is showing "Just a moment..." with the Turnstile iframe, so we're waiting for the user to pass the check by hand.
- 2026-11-26: User passed Cloudflare. Captured the home page, all 26 same-origin scripts and a screenshot. Identified the stack and the Socket.IO transport (see App architecture). No network or WS traffic during the 5 s window (idle home page). Next step: the user creates a private room, then we capture the room/lobby chunk, the settings UI and the game socket events.
- 2026-11-26: User created private room `cqgw5` and stayed on the settings screen. Captured the room page (46 scripts, including GamePageContent 597 KB and confetti.module 209 KB) and a screenshot. Pulled out all settings and defaults, the full socket protocol (analysis/notes/protocol.md), tile types and the state shape. The live WS was already open before REA attached, so no frames were seen. Next: read the client reducer for the rules, and capture live frames during a game (attach before joining or rolling).
- 2026-11-26: Recorded 3 minutes of gameplay (`ev_6bda79363e3e7603290ef57a50b5aaec0a4ddae494efda3a0d35c18523fc79e8`, analysis/captures/gameplay-session.json). **No WS frames were captured.** The page wasn't reloaded, so the Socket.IO connection predated the attach, and REA only sees sockets opened while it's attached (it also keeps only value-free shapes). Only REST polling of `/api/features` and `/api/maintenance/maintenance-info` showed up. The page also showed a "Connection lost" toast. We still got the full classic board, prices and game-log rules from the a11y tree (analysis/notes/gameplay-a11y.txt) and a screenshot.
  - Follow-up the same day: static reading of the saved scripts gave the full map data and the engine rules (analysis/notes/rules.md). Live WS capture is now low priority, only needed for timer values.
  - 2026-11-26 (later): **Scripted live session worked** (`ev_b82ea6b5d72110d68ed78275136267a0090b4966d9348afd45dcaaa890b489b0`). REA capture_browser_scenario in connect mode does record WS payload text, unlike inspect_web_page. Lessons:
    1. Private rooms are deleted once a scenario disconnects, so create, join and play must all happen in **one** scenario.
    2. The appearance colour is remembered, so don't click it again.
    3. Button labels: "Create a private game", "Join game", switch "Allow bots to join", "Start Game", "Roll the dice" / "Roll again", "Buy for $N", "End turn".
    Full notes are in analysis/notes/live-session-j9xdd.md. Bot turns come only as dice-rolled / purchase-success / turn-ended, and clients replay everything else locally.
  - To capture WS next time: start the recording, then the **user presses F5 during the window**. Better still, use capture_browser_scenario in connect mode with a reload action.

## 2026-11-27 — Board readability pass (v3)
- Removed state colour bars on city tiles. The inner-edge strip is neutral until bought, then shows the owner's colour (stations and utilities too).
- Each state has an original flag (`GROUPS[g].flag` = 3 stripes + emblem emoji); flags appear on tiles, the property card and the portfolio. Each city has a tinted background plus a landmark watermark (`CITY_ICONS` in board.js).
- Tile names are sized per tile from the longest word (`--len`). Fortune/Mystery card ~52cqw wide with a dimmed backdrop, shown for 3.6 s or until clicked. Property card ~50cqw with larger text.
- Verified via REA scenario screenshots (no page errors). Tests 23/23.
- Price tags: larger cream pills with dark text (owner colour once bought, grey when mortgaged). Property-card amounts are shown in amber.
- Owned properties: the price tag is replaced by an owner-colour swatch with the owner's initial (class .owner-tag). Rent is shown only in the property card.
- City flags now float outside each tile on the side facing the board centre, with a gentle bob animation (.flag.float). The inner strip is a plain neutral band.
- Floating flags replaced by city avatars: a circle in the state colour holding the city icon, centred on the tile's inner edge (half in, half out). The ring turns the owner's colour once bought, and buildings show as a badge on the avatar (data-h). Flags remain on the property card and in the portfolio.
- City avatars use one icon per state (GROUPS[g].flag.symbol): BR☸️ MP🐅 RJ🐪 UP🕌 GJ🦁 TN🛕 KA🐘 MH⚔️. CITY_ICONS is now unused by the UI.
- Avatars: icon about 3.5cqw filling a 4.8cqw circle, on a contrasting background (GROUPS[g].iconBg) with a ring in the state colour.
- Owned property: a plain full-width bar in the owner's colour along the outer edge (where the price was), with no text. Tile borders, the owned-tile tint and the owner colour on the inner strip were removed.
- Board text uses Barlow Condensed (weight 500, from Google Fonts) at a larger size. Names are sized by longest word: city max 2.1cqw, other tiles 1.7cqw.

## 2026-11-27 — git + ps5-theme branch
- Ran `git init -b main` and switched to `ps5-theme` (unborn; nothing is committed, the user commits). .gitignore: .browser-profile/, node_modules/, *.log.
- The console-dashboard theme is purely additive: game/themes/ps5.css (overrides) and game/src/ps5.js (ambient waves and particles canvas, lobby clock, hover/focus blip, screen-switch flash). It is linked from index.html, along with the Mukta font (free stand-in for the proprietary console font).
- Original styling only. No console maker logos, SST font, button glyphs or system sounds.
- Game log feed is append-only: engine log entries carry an increasing id (s.logSeq), and renderFeed() prepends only new lines and keeps 60 in a scrollable list. It is cleared in showGame(). Before this, it was fully re-rendered with innerHTML on every render, so it flickered and re-animated.
- Polish: feed lines grow in (grid-template-rows 0fr to 1fr, with fade and blur). On side tiles the icon is stacked above the name (flex column in vertical-rl). Avatar emoji centred using an emoji font stack. Tile inner strips and card borders removed. Tiles are glass: .art holds a large blurred icon under a frosted sheen, on city tiles only.
- Player markers (.gem): flat solid circle in the player colour with a white ring and no gradient. The initial uses ink(color), which picks dark or white text by WCAG luminance. Tokens are 3.3cqw.
- Board pieces: 4cqw, no initial, raised (gem lifted with a drop shadow and a blurred ground shadow). Pieces sharing a tile fan out as an overlapping stack along the tile's long side (diagonal on corners), with later ranks on top. Pieces making room glide into place (WAAPI). A moving piece is flagged .moving (startMove/endMove), travels through tile centres and doesn't disturb others. hop/fly start from the piece's current on-screen spot (posOf).
- Flat pass (ps5.css end): removed borders, rings, inset highlights and gradients from all cards (tiles, panels, player cards, settings, dialogs, property and Fortune cards). Tiles use solid fills (cities tinted by state, blurred icon kept). Hover and focus show scale plus brightness instead of a ring. The active player card is shown by a brighter fill.
- Layout: at widths of 1181px or more the board is the largest square that fits (min of 100vh-16px and 100vw-482px). Side panels share the rest at .8fr/1.2fr (min 200/250px). Player names ellipsize, and the left header wraps.
- 3D dice: src/dice3d.js uses three@0.160.0 from the jsDelivr CDN (dynamic import). Each throw is pre-simulated (wall bounces inside the centre area with an 8% margin, die-to-die knock, decaying hops), and the tumble is slerped onto the target face in the last 45% of the roll. main.js: dice3d.roll on the 'dice' fx and showDice() for syncs; falls back to the CSS dice on load failure. Fixed: an rAF timestamp earlier than start gave a negative t.
- 3D dice replaced with the open-source @3d-dice/dice-box-threejs 0.0.12 (MIT; three r143 + cannon-es), vendored in game/vendor. It uses 'dpip' pip dice with forced results ('2dpip@a,b'). The centre is now a flex column (status, controls, feed max 15cqw) with #dice-tray filling the rest; the tray edges are the physics walls. Hover nudge: a projected hit-test on die meshes, then the body is set DYNAMIC with a sideways velocity and z-spin, stepped until still, and frozen KINEMATIC. assetPath is relative to the page. Verified: a 2+4 roll landed on 2 and 4.
- 2026-11-27: at the user's request, reverted ALL 3D dice work (dice3d.js, vendor/dice-box-threejs, the #dice-tray markup and CSS, the centre flex layout, the README section). Back to the original CSS 3D dice in .center-top and the previous centre grid layout.
- Auction and trade UI reworked: structured auction (label, tile, list price, large light amount, leader line, bidder rows) at 62cqw. Trade dialog is 900px with roomy rows (colour dot, name, price, selected highlight), ₹ cash field, and 'You give' grammar. Panel offers are 0.98rem. All weight 400, larger fonts with tighter padding so buttons stay the same size.
- Added ?preview=auction|trade|offers|property|card (setupPreview in main.js): a seeded demo game with set ownerships, never saved (PREVIEW flag skips store.set), plus a bottom nav bar. Removed the unfinished analysis/screenshots/ui-states folder idea; previews replace it.
- Property card made compact (ps5.css end): about 38cqw wide, 1.95cqw text, a horizontal header (icon left, name and state right) with header text in ink(state colour), tight rows, and action buttons in one grid row.

## 2026-11-28 — guidelines audit and redesign pass
- Ran the web-design-guidelines (Vercel) audit, then the redesign-existing-projects pass. No commit made: the global rule says the user commits.
- Fixes: Intl en-IN amounts everywhere (money() in main.js, fmt() in engine.js; a careless regex once made both self-recursive, now fixed). Auction amount aria-live; timer role=timer with an aria-label; tile-card aria-label; trade dialog aria-labelledby; card reveal is keyboard-dismissable (Enter/Space/Esc, focused). Selling to the bank asks for confirmation. Trade cash input has name, inputmode and inline over-budget error (aria-invalid). Lobby name inputs have autocomplete off and spellcheck off.
- CSS (end of ps5.css): color-scheme dark plus dark select options; all text weight 400 (logo 200, amounts 300, wordmark accent 600); minimum small-text sizes raised; tabular-nums on money; touch-action and tap highlight; overscroll contain; more opaque panels for contrast; buttons no longer scale on hover (rows stopped jumping); visible keyboard focus on tiles and white buttons.
- Not done: consolidating the many appended override blocks in style.css (a larger refactor, flagged to the user).

## 2026-11-28 — style.css cleanup
- style.css went from 738 to 626 lines with no visual change. A postcss merge script (kept in the scratchpad, not the repo) moved a later declaration into an earlier rule with the same selector only when no rule in between could hit the same element with an equal-specificity, equal-importance declaration of a related (shorthand/longhand) property. "Same element" was decided by element-type classes checked against the markup.
- Removed dead selectors: .band.plain, .flag.float plus @keyframes flagFloat, flags inside tiles, the trade-dialog flag, and the unused @keyframes feedIn. Removed overridden feed animations. Section comments rewritten to describe purpose.
- Verified with a temporary computed-style dump (about 3,800 elements over the lobby and 5 previews, 88 properties each): identical to the original except noise (clock, bot bids). The one intended change: pseudo-element labels are no longer bold (body *::before/::after weight 400 in ps5.css). The temporary hook (tools/dump-styles.js plus a script tag) was removed afterwards.

## 2026-11-28 — arcade game UI
- The user said the UI "looks vibe coded" and should look like a game. Offered three directions (console HUD, tabletop, arcade/mobile); the user picked Arcade/mobile, which explicitly relaxes the earlier no-bold / no-border rules for non-board UI.
- Added themes/arcade.css after ps5.css: Lilita One + Nunito (Google Fonts); outlined buttons with a pressable lip (primary yellow, amber, danger red, ghost navy; bid buttons green); chunky framed panels; yellow ribbon headers (panel h3, dialog h2, lobby h2); HUD counters (#room-card now .hud-stats); a coin money pill and a TURN tag on player cards (main.js markup); arcade auction (orange label, striped timer, green bids), trade dialog, card reveal and lobby.
- Removed the global "nothing bold" rules from ps5.css/style.css. Protected the board tiles (.board .tile … weight 400) and the property card (.tile-card … 400 !important), so those look exactly as before.
- No skill installed: no game-UI skill is available locally, and I won't install unvetted third-party skills.
- Arcade, part 2 (themes/arcade-cards.css, loaded after arcade.css): the property card is now arcade too (the user asked; the old protection was removed). It has a state-colour header, an avatar emblem, Lilita name, a red round close button, pill rows with gold values, the current-rent row in yellow, and wrapping action buttons. "Your properties" is now a set collection: per-set card with icon, name, progress pips, an x/y count (gold ★ when full) and deed buttons (cream with a state-colour top band). Custom arcade <select> with a yellow chevron and pressable lip. Board tiles remain protected.

## 2026-11-28 — rewards, results, sounds, online, phone, UI tests
- Engine: state.stats per player (rentPaid/Earned, bought, spent, laps, taxes, cards, jailed, built, trades, auctionsWon, peakCash), state.tileRent, p.outOrder/outTurn. New fx: collect, rent, pay, set. Exports netWorth() and standings(). tests/stats.test.mjs added.
- UI rewards (effects.js coinBurst/coinFly/stamp/banner + themes/arcade-fx.css). The results overlay (#results) has a podium, highlights and a stats table, plus Rematch (local: new game with the same players; online: host only). ?preview=results added.
- sound.js rewritten: chip and bell synth voices; new collect, rent, stamp, setDone, click; richer win fanfare. A click plays on every button press.
- Online: serve.mjs exports startServer({port,host}) and serves only index.html, style.css, src/, themes/. server/ws.mjs is a dependency-free RFC 6455 server. server/rooms.mjs: Lobby/Room with authoritative engine and bots; busyUntil is paced by fx durations; cleanAction drops forced dice; publicState strips the rng and deck order; host-only addBot/removeSeat/settings/start/rematch; rate-limited. Client src/net.js (per-tab clientId in sessionStorage, reconnect plus rejoin). main.js: online state, canControl(p), serverNow(), perform() sends intents, lobby room panel (#online-room). npm run start:lan = node serve.mjs --lan.
- Phone (≤760px, themes/mobile.css + placeForViewport in main.js): #status/#controls move into the fixed #mobile-bar on <body> (an animated #game would capture position:fixed); #feed goes to #mobile-log; tile-card and card-reveal move to <body> with px sizing.
- tests/ui.test.mjs: headless Edge/Chrome over the DevTools protocol (Node's built-in WebSocket), with --disable-extensions (extensions injected errors and widened the page). Checks the lobby plus 6 previews at 1400x900 and 390x844: script errors from our origin, clipped text, off-screen containers, horizontal scroll, text under 10.5px. It found and fixed: Maharashtra clipped in the portfolio, and white text on yellow primary buttons (ps5 .btn.primary color won). Full suite: 32 tests passing.
- Restarted the game server (old PID stopped; now a background node serve.mjs 5173).

## 2026-11-29 — peer-to-peer online play (PeerJS)
- The user asked where to deploy. Vercel can't hold WebSockets, so I proposed peer-to-peer on a static host; the user chose to build it with PeerJS.
- Moved server/rooms.mjs to src/rooms.js (node:crypto replaced with Web Crypto: randomInt by rejection sampling, randomHex). server/rooms.mjs re-exports it. Lobby({maxRooms,newCode}) and connect(conn,{canCreate}); kicked players' connections are now closed.
- src/p2p.js: HostNet (Peer id boomtown-v1-<CODE>; retries on unavailable-id; runs a Lobby with an in-memory loopback for the host's own UI, using structuredClone and async delivery; accepts DataConnections with canCreate:false; sends roomClosed on stop or pagehide) and JoinNet (serialization 'raw' JSON strings, 64 KB cap, rejoin plus queue, a 15 s connect timeout, retries on peer-unavailable, then fails with a message). Pings every 3 s each way; silence for 12 s drops the link.
- Vendored peerjs 1.5.5 (MIT) at src/vendor/peerjs.min.js (sourceMappingURL removed) plus its LICENSE. Loaded lazily only when going online.
- main.js: NET_MODE is p2p by default, ?net=server uses the old WebSocket Net. goOnline(role, code) with failed and hostLeft handlers; a beforeunload warning for a host with human guests; a hosting hint; onRoom ignores late messages.
- Fixed serve.mjs port regex (/^d+$/ became /^d+$/; a CLI port argument was ignored before).
- Verified: a two-tab headless Edge script (scratchpad p2p-e2e.mjs, uses the public PeerJS cloud) covered create, then join, start and a roll seen on the other tab. Closing the host's tab shows the guest "The host closed the room" instantly. A crashed host shows "Lost the connection to the host" after about 39 s. No page errors. ui.test now waits for each screen instead of a fixed 1.4 s. npm test: 33/33.
- Known limits: the game ends when the host leaves; the host could cheat; a background host tab is throttled; strict networks may need a TURN relay.

## 2026-11-29 — security hardening ("safe with strangers")
- src/validate.js fromHost() cleans every message from the room owner. It is applied in JoinNet, in Net (server mode) and on the host's own loopback (replacing structuredClone). It whitelists message types. It strips < > " backtick and backslash plus control characters from strings. It requires hex colours and p1..p8 ids, finite numbers and plain keys, and caps depth, array and key counts and string lengths. It rebuilds blocks from the local TILES and takes only ownerId, mortgaged and level from the message. It requires distinct player ids. onState in main.js catches render errors and leaves the room.
- CSP meta in index.html. Headers are in security-headers.json (used by serve.mjs), vercel.json and _headers: CSP with frame-ancestors, XFO DENY, nosniff, no-referrer, COOP, Permissions-Policy. Verified in Edge that inline handlers and javascript: URLs are blocked and outside images are blocked. Fonts are self-hosted in themes/fonts (36 woff2 files, 1.2 MB, OFL texts in LICENSES.txt), so no Google request.
- p2p host: only 'raw' serialization (avoids PeerJS's binarypack decoder on untrusted input). At most 12 links, counted while opening. A link must take a seat within 20 s. A token bucket (40 burst, 15/s) drops floods. Separate size caps: 16 KB from players, 512 KB from the host (the largest real state seen was 43 KB in an 8-player game).
- serve.mjs: GET/HEAD only; decodeURIComponent errors now return 400 (an async throw used to be an unhandled rejection that could crash the process). NUL bytes return 400. Origin check on /ws. At most 16 sockets per IP and 1000 in total. ws.mjs: 100 frames/s cap, server ping every 30 s, 75 s idle timeout, pong only for pings of 125 bytes or less.
- Found that PeerJS 1.5.5's default TURN hosts (eu-0/us-0.turn.peerjs.com) have no DNS records, so they are dead. They are replaced by src/net-config.js (RELAYS=[] by default, plus optional PEER_SERVER) with Google STUN. "Hide my IP address" (relay-only, iceTransportPolicy 'relay') is shown only when RELAYS is configured; otherwise the lobby shows an honest note that players can see each other's IPs. The window.BOOMTOWN_PEER override was removed (CSP blocks inline scripts anyway).
- tests/security.test.mjs (7 tests). npm test: 40/40. The P2P two-tab e2e (scratchpad p2p-e2e.mjs) passes under the CSP.
- Inherent P2P limits told to the user: the host can cheat, the game ends when the host leaves, IPs are visible without a relay, and it depends on the PeerJS matchmaker and STUN.

## 2026-11-29 — deployed to Netlify
- Live: https://boomtown-game-4bd841.netlify.app (site id 6801b13d-fe77-4dfa-91ad-55c3130bb622, dashboard app.netlify.com/projects/boomtown-game-4bd841). Deployed by the netlify-cli 27.20.1 via npx; the user ran `netlify login`, and the token lives in the OS keychain.
- Deploy: from game/, run `npx netlify-cli deploy --prod --no-build --dir . --site 6801b13d-fe77-4dfa-91ad-55c3130bb622`. The link state is in game/.netlify (the CLI added game/.gitignore).
- The team had "team login" visitor protection on (sso_login). At the user's request it was turned off for this site via `netlify api updateSite {sso_login:false}`, and the site now returns 200.
- Verified live: all security headers are served from _headers, /.netlify/state.json returns 404, and the two-tab P2P e2e against the live URL passes (create, join, start, roll, host-close notice) with no page errors.
