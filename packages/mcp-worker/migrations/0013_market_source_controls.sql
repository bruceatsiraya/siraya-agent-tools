CREATE TABLE market_source_controls (
  source TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('active','disabled','deleted')),
  updated TEXT NOT NULL
);

-- Prevent scans that were queued before a source change from publishing stale data.
CREATE TRIGGER market_block_inactive_runs BEFORE INSERT ON market_runs
WHEN EXISTS (SELECT 1 FROM market_source_controls WHERE source=NEW.source AND (status<>'active' OR updated>NEW.at))
BEGIN
  SELECT RAISE(IGNORE);
END;

CREATE TRIGGER market_block_inactive_offers BEFORE INSERT ON market_offers
WHEN EXISTS (SELECT 1 FROM market_source_controls WHERE source=NEW.source AND (status<>'active' OR updated>NEW.last_seen))
BEGIN
  SELECT RAISE(IGNORE);
END;

CREATE TRIGGER market_block_inactive_documents BEFORE INSERT ON market_documents
WHEN EXISTS (SELECT 1 FROM market_source_controls WHERE source=NEW.source AND (status<>'active' OR updated>NEW.at))
BEGIN
  SELECT RAISE(IGNORE);
END;
