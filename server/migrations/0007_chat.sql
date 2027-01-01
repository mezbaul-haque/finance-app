-- Messages between a member of this copy and the owner of the copy that manages it.
-- Additive only. One conversation per member, so user_id names the conversation.

CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- 'manager' is the other copy's owner, writing through the private admin listener.
  sender TEXT NOT NULL CHECK (sender IN ('member', 'manager')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  client_request_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, sender, client_request_id)
);
CREATE INDEX chat_messages_conversation_idx ON chat_messages (user_id, id);
