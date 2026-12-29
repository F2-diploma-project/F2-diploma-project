-- Up Migration

-- «Мережа закладів» (PRD 7, Maria 2026-12-29): venues of one business grouped into a network,
-- and network owners who belong to the network, not to a venue. Menus, prices, POS and staff stay per venue.

-- IF NOT EXISTS: down cannot drop the value, so up after down must not add it twice.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'owner';

CREATE TABLE networks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  name varchar(200) NOT NULL CHECK (char_length(name) >= 1),
  -- Optimistic locking of the operator's edits; also bumped when a venue joins or leaves (network cache key).
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A venue belongs to at most one network; leaving it keeps every row of the venue.
ALTER TABLE venues ADD COLUMN network_id uuid NULL REFERENCES networks (id);
CREATE INDEX venues_network_idx ON venues (network_id) WHERE network_id IS NOT NULL;

-- Owners only: the network whose venues they see.
ALTER TABLE users ADD COLUMN network_id uuid NULL REFERENCES networks (id);
CREATE INDEX users_network_idx ON users (network_id) WHERE network_id IS NOT NULL;

-- Role compared as text: the new enum value cannot be used in the transaction that adds it.
ALTER TABLE users DROP CONSTRAINT users_operator_has_no_venue_ck;
ALTER TABLE users ADD CONSTRAINT users_role_scope_ck CHECK (
  CASE role::text
    WHEN 'operator' THEN venue_id IS NULL AND network_id IS NULL
    WHEN 'owner' THEN venue_id IS NULL AND network_id IS NOT NULL
    ELSE venue_id IS NOT NULL AND network_id IS NULL
  END
);

-- The point an owner works in, kept when the session is refreshed; NULL: all points of the network.
ALTER TABLE refresh_tokens ADD COLUMN acting_venue_id uuid NULL REFERENCES venues (id) ON DELETE SET NULL;

-- An owner working in a venue starts Snap & Sell jobs but has no venue_id of their own,
-- so the creator is checked like lot_status_history.changed_by: by account. The venue comes from the token.
ALTER TABLE recognition_jobs DROP CONSTRAINT recognition_jobs_created_by_fkey;
ALTER TABLE recognition_jobs ADD CONSTRAINT recognition_jobs_created_by_fkey FOREIGN KEY (created_by) REFERENCES users (id);

-- Down Migration

-- Fails while owners or their Snap & Sell jobs exist, on purpose. PostgreSQL cannot drop an enum value, so 'owner' stays.
ALTER TABLE recognition_jobs DROP CONSTRAINT recognition_jobs_created_by_fkey;
ALTER TABLE recognition_jobs ADD CONSTRAINT recognition_jobs_created_by_fkey
  FOREIGN KEY (venue_id, created_by) REFERENCES users (venue_id, id);
ALTER TABLE refresh_tokens DROP COLUMN acting_venue_id;
ALTER TABLE users DROP CONSTRAINT users_role_scope_ck;
ALTER TABLE users ADD CONSTRAINT users_operator_has_no_venue_ck
  CHECK ((role::text = 'operator') = (venue_id IS NULL));
DROP INDEX users_network_idx;
ALTER TABLE users DROP COLUMN network_id;
DROP INDEX venues_network_idx;
ALTER TABLE venues DROP COLUMN network_id;
DROP TABLE networks;
