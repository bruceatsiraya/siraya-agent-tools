-- Hide the built-in account source through the existing source controls.
-- Its offers, scans, and snapshots stay in their original tables.
INSERT INTO market_source_controls(source,status,updated)
VALUES('alibaba','deleted',strftime('%Y-%m-%dT%H:%M:%fZ','now'))
ON CONFLICT(source) DO UPDATE SET status=excluded.status,updated=excluded.updated;

UPDATE market_source_requests
SET definition=json_set(definition,'$.name',
  CASE json_extract(definition,'$.name')
    WHEN 'dev.meta.ai' THEN 'Meta'
    WHEN 'Playground · Sand AI Platform' THEN 'Sand.AI'
  END)
WHERE json_extract(definition,'$.name') IN ('dev.meta.ai','Playground · Sand AI Platform');
