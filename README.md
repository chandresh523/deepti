# Agent Browser

A macOS-first, local-first, agent-native developer browser. Electron + Chrome DevTools Protocol + MCP.
Your coding agent (Claude Code, Codex, Gemini…) gets a real browser it can read and drive; you get a Studio for the
project it is working on: code, a project graph, replayable flows and restore points.

```bash
npm install        # also vendors Monaco into ui/vendor/ (git-ignored, regenerated)
npm run dev        # build + launch
npm run build      # tsc → dist/
npm test           # unit tests (vitest)
npm run e2e        # builds, launches the real app and exercises every feature (needs port 3210 free)
npm run mcp        # MCP stdio bridge (see .mcp.json)
npm run vendor     # re-copy xterm + Monaco into ui/vendor/
```

## What is in it

**Browser**
- Tabs with isolated sessions, history, favicons, error page, new-tab page with three small games
- Omnibox for URLs, localhost and search. Only http/https/about are navigable
- Privacy Shield (tracker/ad lists, heuristics, parameter stripping, per-site learning). Incognito tabs use
  non-persistent partitions that are wiped on close
- **Glass** is the default theme: thick liquid glass over your own desktop wallpaper (WebGL water + refraction; the pointer stirs
  ripples and moves the light), on the chrome, the New Tab page and every web page. Light or dark follows the system setting;
  private tabs are always dark; Reduce Transparency gives an opaque frosted mode. The wallpaper is read locally (macOS wallpaper
  store, then System Events as a last resort), shrunk with `sips`, and never exposed to web pages (the page effect runs in an
  isolated world). Engine: `ui/glass-engine.js`; scene: `ui/scenes/glass.js`; styles: `ui/tx/glass.css`
- Other themes: **Manga**, **Claw**, **Dada** (chrome, new tab, error page, optional page theming) plus nine *collector themes* —
  **Oryzo** (thermal heat grid), **Abduction** (UFO beam lifts a crowd), **A Day** (real-clock sky), **Atelier** (self-drawing
  floor plan), **Geode** (crystals grow along the pointer), **Lenticular** (spring-following lenticular card), **Spec** (live DOM
  inspector overlay), **Glyph** (ASCII sunset, pencil spotlight), **Atlas** (orbitable exploded wireframe motor). Each is a token
  palette in `ui/tx/tokens.css`, a shared structural layer, per-theme CSS, and a lazily loaded canvas scene in `ui/scenes/`
  hosted by `ui/fx2.js`; incognito flips them to dark variants. Web pages get only a light font/selection skin. A supporter theme slot
  exists (`PREMIUM_THEMES` in `src/main/licensing.ts`, empty today)
- Resource governor: JS-heap budget with auto-pause, CPU throttle, hibernate and wake

**Agent surface (MCP + panel ⇧⌘A)**
- Agent View (accessibility-tree markdown with `@ref`s, diffs), click/type/keys/mouse/scroll, screenshot, console and
  network errors, DOM complexity and rendering profile, Bugpack export, chaos fuzzer, scripts
- Destructive clicks pause for a human approval that exists only in the UI, never over HTTP
- `browser_verify_edit`: reload, settle, and report new errors, failed requests and layout shift
- `graph_query`, `graph_add_research_note`: the project knowledge graph (below)

**Studio** (workspace rail on the left; ENG | VIBE modes)
- *Studio*: open a project folder, run its dev server, detect the URL, open it in the Side Browser, save and restore
  checkpoints (your branch is never touched), embedded terminal with agent launching
- *Code*: Monaco (vendored, works offline) over the project's files, diff against checkpoints, click-to-edit from the
  page to its source, built-in TS/JS language support, optional external LSP servers behind a Trust gate
- *Graph*: files, symbols, API routes (Express, FastAPI, Next), env var **names** (never values), plus what the
  browser saw (pages, failed requests, DOM warnings) and research notes. Indexing is incremental (mtime/size cache)
  and non-blocking
- *Flows*: a DAG of browser, agent, code, shell, HTTP and graph steps. Canvas / List / Timeline views, live status,
  Stop. **Record Flow** (Studio bar in VIBE mode, Flows pane, or ⌘K) turns what you do in a tab into an editable flow;
  password, one-time-code, card and secret-looking fields are never recorded. A step that cannot find its element can
  ask your agent to find it

## Security model

| Boundary | Rule |
| --- | --- |
| Control server | `127.0.0.1:3210` only; `Origin` header refused; per-launch bearer token in `~/.agent-browser/control-token` (0600); no CORS |
| Reachable over HTTP | Tab/agent tools and `/graph/query`, `/graph/note`. **Not** the terminal, editor, flows, shell or macro recorder (404) |
| Human approval | Destructive clicks, every `shell` flow step, every `http` flow step: UI dialog only |
| Project files | `ProjectFiles`: realpath containment, no `..`, no symlink escapes, `.git` refused |
| Repo-local binaries | LSP servers run only after you Trust the project |
| Secrets | Redacted in logs, graph notes and flow output. Flow JSON rejects literal secrets; HTTP steps use `${ENV_VAR}` resolved at run time and scrubbed from results. API keys are never stored |
| Private data files | `agents.json`, `license.json`, `leaderboard.json`, `shield*.json`, `projects.json`, graph files: mode 0600 |
| Incognito | Nothing written to disk: no Shield learning, no knowledge-graph runtime data, no flow recording |

## Files on disk

- Workflows: `<project>/.agent-browser/workflows/*.json` (shareable), or `~/.agent-browser/workflows/` with no project
- Knowledge graph: `~/.agent-browser/graphs/<project-hash>.json`
- Everything else lives in `~/.agent-browser/` (override with `AGENT_BROWSER_HOME`)

## Layout

```
src/domain   pure logic (workflow DAG, redaction, rules)       src/main      Electron main: tabs, IPC, servers
src/cdp      Agent View extraction and diffing                 src/mcp       MCP tool schemas + stdio bridge
ui/          chrome renderer (plain ES modules, no bundler)    scripts/      e2e + vendoring
test/        vitest                                            leaderboard/  optional Cloudflare worker
```

## Supporter plumbing

`LicenseManager` verifies `ABTP-1.*` keys (Ed25519) from `~/.agent-browser/license.json`, shows the Supporter badge and
the Donate / Unlock dialog. To ship a paid theme: add a `[data-theme]` block and swatch in `ui/themes-pro.css`, an entry
with `premium: true` in `ui/themes.js`, and its id in `PREMIUM_THEMES`.
