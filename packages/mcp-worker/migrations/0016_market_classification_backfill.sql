CREATE TABLE market_classification_backfill (
  source TEXT NOT NULL,
  model_id TEXT NOT NULL COLLATE NOCASE,
  result TEXT NOT NULL DEFAULT '',
  lease_until TEXT NOT NULL DEFAULT '',
  claim TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(source,model_id)
);
CREATE INDEX market_classification_backfill_pending ON market_classification_backfill(result,lease_until,source);
