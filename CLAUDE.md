# Agent Browser

When the user asks you to do something in "the browser", "this tab", or on a site they are looking at (LinkedIn, GitHub, etc.), use the `agent-browser` MCP tools (`browser_list_tabs`, `browser_get_agent_view`, `browser_find_elements`, `browser_click_ref`, `browser_type`, `browser_press_key`, `browser_scroll`, `browser_navigate`). That is the user's own signed-in browser window. Do NOT use Playwright or open a separate browser for these requests.

Workflow: `browser_list_tabs` → `browser_get_agent_view` (or `browser_find_elements` on big pages) → act with `@ref`s → re-read the view to confirm. Passwords and one-time codes are typed by the human; destructive clicks pause for human approval.

For games, canvases and charts (no clickable refs): `browser_screenshot` to see, `browser_mouse` (click/drag at screenshot coordinates) to act, then screenshot again to check the result. Take a screenshot after every action; don't guess game state.

Chess on lichess.org / chess.com: `chess_read_board` (exact position) → `chess_best_move` (local Stockfish; use `level` to weaken it) → `chess_play_move` → screenshot to confirm → wait for the opponent's reply and repeat. Only play for the user in games where an engine is allowed (vs computer / practice), never in rated games against humans.

Token-saving habits: after the first `browser_get_agent_view`, call it with `diff:true` (and `compactChrome:true` on busy pages) to get only changes; screenshot a single element with `ref` or a region with `clip` instead of the whole page; use `browser_export_bugpack` for one clean bug report (secrets are redacted); `browser_profile_rendering` and `browser_analyze_dom_complexity` return selectors for repaint/CLS/DOM hotspots; `browser_set_preset` switches strict-mobile / balanced / heavy-sandbox limits.

`browser_run_script` (fast bots inside the page) is off unless the user enables it, and they approve every script. If it returns `disabled`, ask them to turn on "Allow agents to run page scripts" in the Agent panel's Connect tab; do not try to work around it.
