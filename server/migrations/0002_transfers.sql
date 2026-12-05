-- Money moved between two of the user's own accounts. A transfer changes both
-- balances but is neither income nor spending, so it never touches monthly totals.
-- Never edit this file once applied; add a new numbered migration instead.

CREATE TABLE transfers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  amount_poisha INTEGER NOT NULL CHECK (amount_poisha > 0),
  occurred_on TEXT NOT NULL CHECK (occurred_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  note TEXT,
  client_request_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (from_account_id <> to_account_id),
  UNIQUE (user_id, client_request_id)
);
CREATE INDEX transfers_user_date_idx ON transfers (user_id, occurred_on DESC, created_at DESC);
CREATE INDEX transfers_user_from_idx ON transfers (user_id, from_account_id);
CREATE INDEX transfers_user_to_idx ON transfers (user_id, to_account_id);
