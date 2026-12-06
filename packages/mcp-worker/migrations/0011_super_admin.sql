ALTER TABLE admin_users ADD COLUMN is_super_admin INTEGER NOT NULL DEFAULT 0 CHECK(is_super_admin IN (0,1));
CREATE UNIQUE INDEX admin_users_one_super_admin ON admin_users(is_super_admin) WHERE is_super_admin=1;
UPDATE admin_users SET is_super_admin=1 WHERE username='bruce' COLLATE NOCASE;
