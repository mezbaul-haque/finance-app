-- Credit card terms, used only when accounts.kind = 'credit_card'. All optional:
-- a card without them still tracks what you owe.
-- statement_day / payment_due_day: day of the month (a short month uses its last day).
-- minimum_payment_bps: the minimum payment as a share of the statement, in basis points (500 = 5%).
-- minimum_payment_floor_poisha: the minimum payment is at least this (e.g. ৳500), capped at the statement.
-- due_reminder_days: remind this many days before the due date; NULL for no reminder.
-- Never edit this file once applied; add a new numbered migration instead.

ALTER TABLE accounts ADD COLUMN credit_limit_poisha INTEGER CHECK (credit_limit_poisha IS NULL OR credit_limit_poisha > 0);
ALTER TABLE accounts ADD COLUMN statement_day INTEGER CHECK (statement_day IS NULL OR statement_day BETWEEN 1 AND 31);
ALTER TABLE accounts ADD COLUMN payment_due_day INTEGER CHECK (payment_due_day IS NULL OR payment_due_day BETWEEN 1 AND 31);
ALTER TABLE accounts ADD COLUMN minimum_payment_bps INTEGER CHECK (minimum_payment_bps IS NULL OR minimum_payment_bps BETWEEN 0 AND 10000);
ALTER TABLE accounts ADD COLUMN minimum_payment_floor_poisha INTEGER CHECK (minimum_payment_floor_poisha IS NULL OR minimum_payment_floor_poisha >= 0);
ALTER TABLE accounts ADD COLUMN due_reminder_days INTEGER CHECK (due_reminder_days IS NULL OR due_reminder_days BETWEEN 0 AND 30);
