CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  tier INTEGER NOT NULL DEFAULT 1,
  save TEXT NOT NULL,              -- XP・わんこ缶・所持キャラ・編成・進行状況などのJSON
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stage_sessions (
  player_id TEXT PRIMARY KEY REFERENCES players(id),
  id TEXT NOT NULL,
  setup TEXT NOT NULL,
  started_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS gacha_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL REFERENCES players(id),
  type TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  player_left TEXT NOT NULL,
  player_right TEXT NOT NULL,
  winner TEXT,                     -- NULL は引き分け
  reason TEXT NOT NULL,
  seconds INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dpr_codes (
  hash TEXT PRIMARY KEY,
  hint TEXT NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  used_by TEXT,
  used_at TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS gifts (
  id TEXT PRIMARY KEY,
  cans INTEGER NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS transfer_codes (
  player_id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS play_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL REFERENCES players(id),
  started_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  paused INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS play_clears (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL REFERENCES players(id),
  stage_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
