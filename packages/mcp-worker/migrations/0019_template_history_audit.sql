ALTER TABLE sales_templates ADD COLUMN published_at TEXT;
ALTER TABLE sales_templates ADD COLUMN operation TEXT CHECK(operation IN ('created','edited','renamed','renamed_and_edited','restored'));
ALTER TABLE sales_templates ADD COLUMN restored_from_id INTEGER REFERENCES sales_templates(id);

CREATE TABLE sales_template_retirements (
  template_id INTEGER PRIMARY KEY REFERENCES sales_templates(id),
  actor TEXT NOT NULL,
  retired_at TEXT NOT NULL
);
