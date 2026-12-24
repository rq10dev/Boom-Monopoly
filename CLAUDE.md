# REA monopoloy — project rules

## Scope
- **All work for this project stays inside `C:\Users\ACER\Documents\REA monopoloy`.** Don't create files elsewhere (except the global npm `rea-agents` install, which already exists).
- **`memory.md` is the running log of everything we learn about the target.** Update it after every analysis step: what was found, the evidence (REA evidence ids / file paths), and what is still unknown.
- Never commit, amend, push or open PRs. The user commits manually.

## Goal
1. Use REA (MCP server `rea`, skill `reverse-engineer-anything`) to study how the browser board game at https://richup.io works: rules, game flow, room/lobby model, client↔server messages, UI layout and behaviour.
2. Build a **local, playable** version in `game/` that matches it in **mechanics and gameplay flow**.

### Originality boundary (agreed constraint)
The local version reproduces *how the game plays*, not the site's protected material:
- Do **not** copy Richup's JavaScript/CSS bundles, images, sounds, logo, name or branding into `game/`.
- Write our own code. Use our own art, names and board labels. The layout may follow the same functional arrangement, but the visual identity is ours.
- Captured scripts and screenshots go in `analysis/` as reference only and are never served by the game.

## Browser access (Cloudflare)
richup.io sits behind a Cloudflare "verify you are human" check that blocks headless browsers. Don't try to bypass it.
- Run `start-browser.cmd`. It opens a **visible** Edge window with its own profile (`.browser-profile/`) and DevTools on `127.0.0.1:9333`.
- The **user** completes the check in that window. After that, REA tools can attach with `cdp_endpoint: http://127.0.0.1:9333`. Pick the `type: "page"` target whose URL is richup.io (`curl -s http://127.0.0.1:9333/json/list`).
- For gameplay capture (rolling dice, buying, etc.), the user creates or joins a private room in that window, then REA observes it (`observe_web_session`, `capture_browser_scenario`, `inspect_web_page` with websocket shapes).

## Layout
- `analysis/` — REA outputs: screenshots, exported scripts, captures, notes per topic
- `game/` — our local implementation, "Boomtown" (see game/README.md; `npm start` / `npm test` inside game/)
- `memory.md` — findings log (read this first every session)
- `start-browser.cmd` — launches the debug browser
- `.browser-profile/` — browser profile for the debug browser (not project content)
