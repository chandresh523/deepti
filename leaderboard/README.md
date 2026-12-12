# Agent Browser leaderboard (Cloudflare Workers + D1)

```sh
cd leaderboard
npx wrangler d1 create agent-browser-leaderboard      # paste the id into wrangler.toml
npx wrangler d1 execute agent-browser-leaderboard --remote --file=schema.sql
npx wrangler secret put RUN_SECRET                    # long random string
npx wrangler deploy
```

Then point the app at it: `AGENT_BROWSER_LEADERBOARD_URL=https://<your-worker>.workers.dev`
(or `"remoteUrl"` in `~/.agent-browser/leaderboard.json`). Without it the app keeps a private local board.

Endpoints: `POST /api/run/start`, `POST /api/run/submit`, `GET /api/leaderboard?game=kage-slash&mode=human`.
Scores are checked for a signed single-use seed, time window, plausible rate and a checksum. A client can never be
proven honest, so treat the board as a game, not a source of truth. `mode` is self-declared and boards are separate.
