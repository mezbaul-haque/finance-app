-- What an account lets you spend, as opposed to what it holds.
-- minimum_balance_poisha: the bank won't let you go below this (e.g. ৳500 at some banks).
-- is_restricted: the balance can't be cashed out and only pays at certain places
-- (loyalty points, merchant-only wallets); restriction_note says where.
-- Never edit this file once applied; add a new numbered migration instead.

ALTER TABLE accounts ADD COLUMN minimum_balance_poisha INTEGER NOT NULL DEFAULT 0 CHECK (minimum_balance_poisha >= 0);
ALTER TABLE accounts ADD COLUMN is_restricted INTEGER NOT NULL DEFAULT 0 CHECK (is_restricted IN (0, 1));
ALTER TABLE accounts ADD COLUMN restriction_note TEXT;
