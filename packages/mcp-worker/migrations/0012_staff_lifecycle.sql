ALTER TABLE admin_users ADD COLUMN email TEXT;
ALTER TABLE admin_users ADD COLUMN archived_at TEXT;
ALTER TABLE admin_users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0 CHECK(must_change_password IN (0,1));
ALTER TABLE staff_access_events ADD COLUMN action TEXT NOT NULL DEFAULT 'account_updated';

CREATE TABLE staff_login_events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES admin_users(id),
  username TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('success','failure','logout','sessions_revoked')),
  created_at TEXT NOT NULL,
  ip TEXT,
  client TEXT
);
CREATE INDEX staff_login_events_time ON staff_login_events(created_at DESC, id DESC);

CREATE TRIGGER revoke_staff_sessions_on_password_change AFTER UPDATE OF password_hash ON admin_users
WHEN NEW.password_hash<>OLD.password_hash
BEGIN
  DELETE FROM admin_sessions WHERE user_id=NEW.id;
END;
