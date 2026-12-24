-- Members: a copy can have invited members besides its owner (off unless FINANCE_MEMBERS=on).
-- Additive only: existing users become owners, and older code ignores the new tables.

ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'member'));

-- One-time invitation and password-reset links. Only a SHA-256 of each token is stored.
CREATE TABLE user_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('invite', 'reset')),
  email TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT,
  -- Set for a reset link; an invitation has no user yet.
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX user_links_email_idx ON user_links (email);

-- Who managed people, and from where. Kept when the member it names is removed.
CREATE TABLE admin_actions (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  target_email TEXT,
  source TEXT NOT NULL CHECK (source IN ('owner', 'remote', 'cli', 'self')),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  detail TEXT
);
