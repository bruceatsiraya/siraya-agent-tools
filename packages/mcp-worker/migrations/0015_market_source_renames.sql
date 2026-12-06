CREATE TABLE market_source_renames (
  old_source TEXT PRIMARY KEY,
  new_source TEXT NOT NULL,
  moved_at TEXT NOT NULL
);

DROP TRIGGER market_offer_update;
CREATE TRIGGER market_offer_update AFTER UPDATE OF payload ON market_offers
WHEN OLD.payload <> NEW.payload AND OLD.last_seen <> NEW.last_seen
BEGIN
  INSERT INTO market_revisions VALUES(NEW.source,NEW.id,NEW.last_seen,NEW.payload);
END;

CREATE TRIGGER market_rename_source AFTER INSERT ON market_source_renames
BEGIN
  UPDATE market_source_requests
  SET definition=json_remove(json_set(definition,'$.id',NEW.new_source),'$.aggregator'),
      detail=replace(detail,'['||NEW.old_source||']','['||NEW.new_source||']')
  WHERE json_extract(definition,'$.id')=NEW.old_source;

  UPDATE market_runs SET source=NEW.new_source WHERE source=NEW.old_source;
  UPDATE market_documents SET source=NEW.new_source WHERE source=NEW.old_source;
  UPDATE market_source_controls SET source=NEW.new_source WHERE source=NEW.old_source;
  INSERT INTO market_source_controls(source,status,updated) VALUES(NEW.old_source,'deleted',NEW.moved_at);

  UPDATE market_offers
  SET source=CASE WHEN source=NEW.old_source THEN NEW.new_source ELSE source END,
      payload=CASE WHEN substr(model_key,1,length(NEW.old_source)+1)=NEW.old_source||'/'
        THEN json_set(payload,'$.key',NEW.new_source||substr(model_key,length(NEW.old_source)+1)) ELSE payload END,
      model_key=CASE WHEN substr(model_key,1,length(NEW.old_source)+1)=NEW.old_source||'/'
        THEN NEW.new_source||substr(model_key,length(NEW.old_source)+1) ELSE model_key END
  WHERE source=NEW.old_source OR substr(model_key,1,length(NEW.old_source)+1)=NEW.old_source||'/';

  UPDATE market_revisions
  SET source=CASE WHEN source=NEW.old_source THEN NEW.new_source ELSE source END,
      payload=CASE WHEN substr(json_extract(payload,'$.key'),1,length(NEW.old_source)+1)=NEW.old_source||'/'
        THEN json_set(payload,'$.key',NEW.new_source||substr(json_extract(payload,'$.key'),length(NEW.old_source)+1)) ELSE payload END
  WHERE source=NEW.old_source OR substr(json_extract(payload,'$.key'),1,length(NEW.old_source)+1)=NEW.old_source||'/';

  INSERT INTO market_reviews(model_key,decision,note,actor,updated)
  SELECT NEW.new_source||substr(model_key,length(NEW.old_source)+1),decision,note,actor,updated
  FROM market_reviews WHERE substr(model_key,1,length(NEW.old_source)+1)=NEW.old_source||'/'
  ON CONFLICT(model_key) DO UPDATE SET decision=excluded.decision,note=excluded.note,
    actor=excluded.actor,updated=excluded.updated WHERE excluded.updated>market_reviews.updated;

  DELETE FROM market_reviews WHERE substr(model_key,1,length(NEW.old_source)+1)=NEW.old_source||'/';
END;

INSERT INTO market_source_renames(old_source,new_source,moved_at)
SELECT DISTINCT json_extract(definition,'$.id'),
  'vendor-domain-'||substr(json_extract(definition,'$.id'),length('aggregator-domain-')+1),
  strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM market_source_requests
WHERE json_extract(definition,'$.id') GLOB 'aggregator-domain-*'
  AND COALESCE(json_extract(definition,'$.aggregator'),0)=0;
