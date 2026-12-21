-- Up Migration

-- Platform operator (super admin, decision of 2026-12-15): an account that belongs to no venue,
-- and venue suspension. PostgreSQL 12+ allows ADD VALUE inside a transaction; the check below compares
-- role as text, so it does not use the new enum value in this transaction.

-- IF NOT EXISTS: down cannot drop the value, so up after down must not add it twice.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'operator';

ALTER TABLE users ALTER COLUMN venue_id DROP NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_operator_has_no_venue_ck
  CHECK ((role::text = 'operator') = (venue_id IS NULL));

-- Set while the venue is suspended: its staff cannot work and its lots are hidden from buyers.
ALTER TABLE venues ADD COLUMN suspended_at timestamptz NULL;

-- Optimistic locking of the operator's venue edits (decision of 2026-12-18).
ALTER TABLE venues ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1);

-- Optional venue photo (decision of 2026-12-18): the storage key of a cleaned JPEG, built from UUIDs only.
ALTER TABLE venues ADD COLUMN photo_key varchar(200) NULL;

-- Down Migration

-- Fails while operator accounts exist, on purpose. PostgreSQL cannot drop an enum value, so 'operator' stays.
ALTER TABLE venues DROP COLUMN photo_key;
ALTER TABLE venues DROP COLUMN version;
ALTER TABLE venues DROP COLUMN suspended_at;
ALTER TABLE users DROP CONSTRAINT users_operator_has_no_venue_ck;
ALTER TABLE users ALTER COLUMN venue_id SET NOT NULL;
