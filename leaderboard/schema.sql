-- Agent Browser worldwide leaderboard (Cloudflare D1).  wrangler d1 execute agent-browser-leaderboard --file=schema.sql
CREATE TABLE IF NOT EXISTS scores (
  id          TEXT PRIMARY KEY,          -- the run seed id: one score per issued seed
  game        TEXT NOT NULL,
  mode        TEXT NOT NULL CHECK (mode IN ('human', 'agent')),
  handle      TEXT NOT NULL,
  os          TEXT NOT NULL CHECK (os IN ('macOS', 'WIN', 'LINUX')),
  score       INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS scores_board ON scores (game, mode, score DESC, created_at ASC);

-- Seeds already redeemed (replay protection). Rows past expires_at are pruned on write.
CREATE TABLE IF NOT EXISTS used_seeds (
  id         TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

-- Per-client pacing: a salted hash of the caller's IP, never the address itself.
CREATE TABLE IF NOT EXISTS pacing (
  client TEXT NOT NULL,
  at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pacing_client ON pacing (client, at);
