CREATE TABLE market_runs (
  source TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL,
  status TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (source,kind,at)
);
CREATE INDEX market_runs_time ON market_runs(at DESC);
CREATE TABLE market_router_snapshots (
  at TEXT PRIMARY KEY, model_ids TEXT NOT NULL
);
CREATE TABLE market_offers (
  source TEXT NOT NULL, id TEXT NOT NULL COLLATE NOCASE, model_key TEXT NOT NULL,
  payload TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, baseline INTEGER NOT NULL,
  PRIMARY KEY(source,id)
);
CREATE INDEX market_offers_key ON market_offers(model_key);
CREATE TABLE market_revisions (
  source TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(source,id,at)
);
CREATE TRIGGER market_offer_insert AFTER INSERT ON market_offers BEGIN
  INSERT INTO market_revisions VALUES(NEW.source,NEW.id,NEW.last_seen,NEW.payload);
END;
CREATE TRIGGER market_offer_update AFTER UPDATE OF payload ON market_offers WHEN OLD.payload <> NEW.payload BEGIN
  INSERT INTO market_revisions VALUES(NEW.source,NEW.id,NEW.last_seen,NEW.payload);
END;
CREATE TABLE market_documents (
  source TEXT NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL, url TEXT NOT NULL,
  digest TEXT NOT NULL, PRIMARY KEY(source,kind,at)
);
CREATE TABLE market_reviews (
  model_key TEXT PRIMARY KEY, decision TEXT NOT NULL, note TEXT NOT NULL,
  actor TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE TABLE market_source_requests (
  name TEXT PRIMARY KEY COLLATE NOCASE, actor TEXT NOT NULL, requested TEXT NOT NULL,
  definition TEXT, detail TEXT NOT NULL DEFAULT '等待探索'
);
