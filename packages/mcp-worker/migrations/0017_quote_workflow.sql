ALTER TABLE sales_quotes ADD COLUMN series_id TEXT REFERENCES sales_quotes(id);
ALTER TABLE sales_quotes ADD COLUMN owner TEXT;
ALTER TABLE sales_quotes ADD COLUMN validity_days INTEGER;
ALTER TABLE sales_quotes ADD COLUMN issued_at TEXT;

WITH RECURSIVE lineage(id, root_id, owner) AS (
  SELECT id, id, created_by FROM sales_quotes WHERE parent_id IS NULL
  UNION ALL
  SELECT child.id, lineage.root_id, lineage.owner
  FROM sales_quotes child JOIN lineage ON child.parent_id = lineage.id
)
UPDATE sales_quotes
SET series_id = (SELECT root_id FROM lineage WHERE lineage.id = sales_quotes.id),
    owner = (SELECT owner FROM lineage WHERE lineage.id = sales_quotes.id),
    validity_days = CAST(ROUND(julianday(expires_at) - julianday(created_at)) AS INTEGER),
    issued_at = CASE WHEN status = 'issued' THEN COALESCE(approved_at, created_at) END;

DROP INDEX sales_quote_revision;
CREATE INDEX sales_quote_parent ON sales_quotes(parent_id);
CREATE UNIQUE INDEX sales_quote_series_version ON sales_quotes(series_id, version);
CREATE INDEX sales_quote_owner_history ON sales_quotes(owner, created_at DESC, id DESC);
ALTER TABLE sales_templates ADD COLUMN description TEXT NOT NULL DEFAULT '';

CREATE TABLE sales_contracts (
  quote_id TEXT PRIMARY KEY REFERENCES sales_quotes(id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL
);
