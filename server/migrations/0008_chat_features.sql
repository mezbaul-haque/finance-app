-- Replies, edits, reactions and "seen" in chat. Additive only.

-- Not a foreign key: a reply stays when the message it answers is deleted.
ALTER TABLE chat_messages ADD COLUMN reply_to_id INTEGER;
ALTER TABLE chat_messages ADD COLUMN edited_at TEXT;

CREATE TABLE chat_reactions (
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('member', 'manager')),
  emoji TEXT NOT NULL,
  PRIMARY KEY (message_id, sender, emoji)
);

-- How far each side has read a member's conversation.
CREATE TABLE chat_reads (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('member', 'manager')),
  last_read_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, sender)
);
