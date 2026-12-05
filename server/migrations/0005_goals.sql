-- Something to save up for (a bike, a trip). Progress comes from a linked account's
-- spendable balance when account_id is set, otherwise from saved_poisha, which the
-- owner updates by hand.
-- Never edit this file once applied; add a new numbered migration instead.

CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  target_poisha INTEGER NOT NULL CHECK (target_poisha > 0),
  target_date TEXT CHECK (target_date IS NULL OR target_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  saved_poisha INTEGER NOT NULL DEFAULT 0 CHECK (saved_poisha >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX goals_user_idx ON goals (user_id, status, created_at);
