# Deepti

A macOS-first, local-first, agent-native developer browser. Electron + Chrome DevTools Protocol + MCP.
Your coding agent (Claude Code, Codex, Gemini…) gets a real browser it can read and drive; you get a Studio for the
project it is working on: code, a project graph, replayable flows and restore points.

```bash
npm install        # also vendors Monaco into ui/vendor/ (git-ignored, regenerated)
npm run dev        # build + launch
npm run build      # tsc → dist/
npm test           # unit tests (vitest)
npm run e2e        # builds, launches the real app and exercises every feature (uses its own port and a throwaway profile)
npm run dist:standard   # Deepti.dmg: Glass, Manga and Claw free; the rest need a licence key (release/)
npm run dist:beta       # "Deepti (beta)".dmg: every theme open, own app id and data folder (release-beta/)
npm run mcp        # MCP stdio bridge (see .mcp.json)
npm run vendor     # re-copy xterm + Monaco into ui/vendor/
```

## What is in it

**Browser**
- Tabs with isolated sessions, history, favicons, error page, new-tab page with small games
- Omnibox for URLs, localhost and search. Only http/https/about are navigable
- Privacy Shield (tracker/ad lists, heuristics, parameter stripping, per-site learning). Incognito tabs use
  non-persistent partitions that are wiped on close
- **Glass** is the default theme: a transparent window with the macOS blur behind it and floating glass capsules on top (WebGL
  water + refraction; the pointer stirs ripples and moves the light), on the chrome and the New Tab page. Websites are never
  re-skinned in Glass: they always show exactly as their authors made them. Light or dark follows the system setting; private tabs
  are always dark; Reduce Transparency gives an opaque frosted mode. Settings → Appearance has a Glass frost slider and a choice of
  macOS blur materials. Engine: `ui/glass-engine.js`; scene: `ui/scenes/glass.js`; styles: `ui/themes/glass/`
- Other themes: **Manga**, **Claw**, **Dada** (chrome, new tab, error page, optional page theming) plus nine *collector themes* (see Editions) —
  **Oryzo** (thermal heat grid), **Abduction** (UFO beam lifts a crowd), **A Day** (real-clock sky), **Atelier** (self-drawing
  floor plan), **Geode** (crystals grow along the pointer), **Lenticular** (spring-following lenticular card), **Spec** (live DOM
  inspector overlay), **Glyph** (ASCII sunset, pencil spotlight), **Atlas** (orbitable exploded wireframe motor). Each theme has its own folder
  in `ui/themes/` (tokens + CSS) on top of a shared structural layer, and the collector themes add a lazily loaded canvas scene in
  `ui/scenes/` hosted by `ui/fx2.js`; incognito flips them to dark variants. Web pages get only a light font/selection skin in the
  non-Glass themes. The download ships four themes (Glass, Manga, Claw, Dada); the nine collector themes are not released yet (`PREMIUM_THEMES` in `src/main/licensing.ts`)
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

**Ship-loop features (0.4)**
- *Background verification on save*: turn on **Verify on save** (⌘K) and every save replays up to five flows that touch the
  changed files or routes, in a hidden tab with the project's recorded network fixtures. Failures come back to the agent
  with the route, the source component and the failing request (`verify_watch`, `.agent-browser/APP_MEMORY.md`)
- *Visual QA*: `browser_visual_qa` and the `browser.visual_qa` flow step find overlapping elements, clipped or overflowing
  content, WCAG contrast failures and dead clicks (no listener on the element, its ancestors or window), each mapped to
  its source file and line
- *Time-travel state*: checkpoints also save the tab's cookies, localStorage, sessionStorage, URL and a DOM summary
  (encrypted with the macOS keychain). Restore a checkpoint with its browser state, or rewind a flow to step N (`flow_rewind`)
- *Freeze & Mock Network*: record a tab's XHR/fetch traffic into a fixture (`.agent-browser/fixtures/*.json`, secrets
  scrubbed), then replay it with the CDP Fetch domain; strict mode fails anything not in the fixture
  (`browser_network_record`, `browser_network_mock`, `browser_network_status`)
- *App Memory*: one markdown brief built from the knowledge graph, the flows and recent verification results, shared by
  every agent (`app_memory`, which MCP clients are told to call first)
- *IDE Companion*: finds dev servers already running (lsof) and the editors that have the repo open (VS Code, Cursor,
  Windsurf, Zed, Neovim), adopts the server without restarting it, and opens source locations in your editor
- *Take the wheel*: `browser_request_handoff` pauses the agent on a CAPTCHA, one-time code, password or passkey prompt,
  shows a status-bar prompt and waits (up to 280 s) until you hand control back. Agent input is refused (409) meanwhile
- *Repro bundle*: `browser_export_repro` writes one JSON with the minimal flow, storage seed, network fixture, DOM
  summary and the console errors and failed requests to expect. `npx deepti-repro <bundle>` replays it in headless Chrome
  (exit 1 = reproduced, 0 = not, 2 = error), so a bundle can go in a PR or CI

## Security model

| Boundary | Rule |
| --- | --- |
| Control server | `127.0.0.1:3210` only; `Origin` header refused; per-launch bearer token in `~/.agent-browser/control-token` (0600); no CORS |
| Reachable over HTTP | Tab/agent tools and `/graph/query`, `/graph/note`. **Not** the terminal, editor, flows, shell or macro recorder (404) |
| Human approval | Destructive clicks, every `shell` flow step, every `http` flow step: UI dialog only. The gate reads the real target under the pointer or focus, so mouse clicks, Enter/Space and type-and-submit are gated too |
| Project files | `ProjectFiles`: realpath containment, no `..`, no symlink escapes, `.git` refused |
| Repo-local binaries | LSP servers run only after you Trust the project |
| Secrets | Redacted in logs, graph notes and flow output. Flow JSON rejects literal secrets; HTTP steps use `${ENV_VAR}` resolved at run time and scrubbed from results. API keys are never stored |
| Private data files | `agents.json`, `license.json`, `leaderboard.json`, `shield*.json`, `projects.json`, graph files: mode 0600 |
| Incognito | Nothing written to disk: no Shield learning, no knowledge-graph runtime data, no flow recording, no state snapshots, fixtures or repro bundles |
| Network lab, rewind | Only on non-incognito `localhost` tabs; fixtures and bundles are scrubbed of tokens, cookies and secret-looking values |

## Files on disk

- Workflows: `<project>/.agent-browser/workflows/*.json` (shareable), or `~/.agent-browser/workflows/` with no project
- Knowledge graph: `~/.agent-browser/graphs/<project-hash>.json`
- Browser state snapshots: `~/.agent-browser/states/<project-hash>/` (0600, keychain-encrypted)
- Network fixtures and repro bundles: `<project>/.agent-browser/fixtures/`, `<project>/.agent-browser/repros/`
- Verification history: `~/.agent-browser/verify/<project-hash>.json`; App Memory: `<project>/.agent-browser/APP_MEMORY.md`
- Everything else lives in `~/.agent-browser/` (override with `AGENT_BROWSER_HOME`)

## Layout

```
src/domain   pure logic (workflow DAG, redaction, rules)       src/main      Electron main: tabs, IPC, servers
src/cdp      Agent View extraction and diffing                 src/mcp       MCP tool schemas + stdio bridge
ui/          chrome renderer (plain ES modules, no bundler)    scripts/      e2e + vendoring
test/        vitest                                            leaderboard/  optional Cloudflare worker
```

## Editions

One source tree can make two builds.

| | Deepti | Deepti (beta) |
|---|---|---|
| Build | `npm run dist:standard` → `release/Deepti-<version>-arm64.dmg` | `npm run dist:beta` → `release-beta/Deepti-beta-<version>-arm64.dmg` |
| Themes open | Glass (default), Manga, Claw, Dada. The nine collector themes show as coming soon | All of them, no key |
| App id | `dev.agentbrowser.app` | `dev.agentbrowser.app.beta` (own data folder) |

Both are unsigned arm64 builds. They share the control port (3210) and `~/.agent-browser`, so run one at a time (or set
`AB_CONTROL_PORT` / `AB_CONTROL_TOKEN_DIR`). The public build and running from source (`npm run dev`) set no edition: the four themes are free, the collector pack locked.

## Supporter plumbing

`LicenseManager` verifies `ABTP-1.*` keys (Ed25519) from `~/.agent-browser/license.json`, shows the Supporter badge and
the Donate / Unlock dialog. The private signing key stays with the seller (`scripts/license-tool.mjs`, default
`~/.agent-browser/license-signing-key.pem`); only the public key is in `src/main/licensing.ts`. To ship another paid theme:
add its folder under `ui/themes/`, an entry with `premium: true` in `ui/themes.js`, and its id in `PREMIUM_THEMES`.
