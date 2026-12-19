CREATE TABLE market_launch_briefs (
  model_key TEXT PRIMARY KEY,
  retry_at TEXT NOT NULL,
  updated TEXT,
  payload TEXT
);
