ALTER TABLE admin_users ADD COLUMN staff_role TEXT CHECK(staff_role IN ('sales','product','technical'));
ALTER TABLE sales_quotes ADD COLUMN discount_reason TEXT;
ALTER TABLE sales_quotes ADD COLUMN review_note TEXT;
ALTER TABLE sales_quotes ADD COLUMN pricing_snapshot TEXT;
CREATE TABLE staff_access_events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES admin_users(id),
  actor TEXT NOT NULL,
  previous_role TEXT NOT NULL,
  new_role TEXT NOT NULL,
  previous_active INTEGER NOT NULL,
  new_active INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TRIGGER revoke_disabled_staff_sessions AFTER UPDATE OF active ON admin_users
WHEN NEW.active=0 AND OLD.active=1
BEGIN
  DELETE FROM admin_sessions WHERE user_id=NEW.id;
END;
CREATE TABLE model_release_baseline (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  model_ids TEXT NOT NULL
);
CREATE TABLE model_release_events (
  id INTEGER PRIMARY KEY,
  model_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('verified','published','paused','retired')),
  note TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX model_release_latest ON model_release_events(model_id, id DESC);
CREATE TABLE price_policies (
  id INTEGER PRIMARY KEY,
  items_json TEXT NOT NULL,
  effective_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','returned')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  review_note TEXT
);
