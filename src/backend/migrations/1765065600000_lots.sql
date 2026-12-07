-- Up Migration

-- Lots, smart-bundle items, lot status history and B2C API keys (design doc, tables 2.36, 2.42–2.44).
-- lots.menu_item_id gets its foreign key to menu_items in the catalog migration; until then it stays NULL.

CREATE TYPE lot_status AS ENUM ('draft', 'active', 'sold_out', 'withdrawn');

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  name varchar(100) NOT NULL CHECK (char_length(name) >= 1),
  key_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL,
  CONSTRAINT api_keys_key_hash_key UNIQUE (key_hash)
);

CREATE TABLE lots (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  venue_id uuid NOT NULL REFERENCES venues (id),
  menu_item_id uuid NULL,
  name varchar(200) NOT NULL CHECK (char_length(name) >= 1),
  description varchar(1000) NULL,
  base_price_minor integer NOT NULL CHECK (base_price_minor > 0),
  currency char(3) NOT NULL DEFAULT 'UAH' CHECK (currency = 'UAH'),
  quantity integer NOT NULL CHECK (quantity >= 0),
  pickup_from timestamptz NOT NULL,
  pickup_to timestamptz NOT NULL,
  allergens text[] NOT NULL DEFAULT '{}',
  is_bundle boolean NOT NULL DEFAULT false,
  status lot_status NOT NULL DEFAULT 'draft',
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  published_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT lots_pickup_window_check CHECK (pickup_to > pickup_from),
  CONSTRAINT lots_published_at_check CHECK (status = 'draft' OR published_at IS NOT NULL),
  UNIQUE (venue_id, id)
);

-- Staff list: newest change first, optionally by status.
CREATE INDEX lots_venue_updated_idx ON lots (venue_id, updated_at DESC, id DESC);
CREATE INDEX lots_venue_status_updated_idx ON lots (venue_id, status, updated_at DESC, id DESC);
-- B2C feed: everything but drafts, oldest change first (cursor on updated_at, id).
CREATE INDEX lots_feed_idx ON lots (updated_at, id) WHERE status <> 'draft';

-- updated_at is the feed cursor, so the database sets it on every change (clock_timestamp, not the
-- transaction start, keeps changes inside one transaction ordered).
CREATE FUNCTION lots_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TRIGGER lots_touch BEFORE UPDATE ON lots FOR EACH ROW EXECUTE FUNCTION lots_touch();

CREATE TABLE lot_bundle_items (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  lot_id uuid NOT NULL REFERENCES lots (id) ON DELETE CASCADE,
  position smallint NOT NULL CHECK (position >= 1),
  name varchar(200) NOT NULL CHECK (char_length(name) >= 1),
  quantity integer NOT NULL CHECK (quantity >= 1),
  UNIQUE (lot_id, position)
);

CREATE TABLE lot_status_history (
  id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  lot_id uuid NOT NULL REFERENCES lots (id),
  from_status lot_status NULL,
  to_status lot_status NOT NULL,
  changed_by uuid NULL REFERENCES users (id),
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX lot_status_history_lot_idx ON lot_status_history (lot_id);
-- "Published by me today" counter (GET /v1/venue/me/today).
CREATE INDEX lot_status_history_published_idx ON lot_status_history (changed_by, changed_at)
  WHERE from_status = 'draft' AND to_status = 'active';

-- Down Migration

DROP TABLE lot_status_history;
DROP TABLE lot_bundle_items;
DROP TRIGGER lots_touch ON lots;
DROP FUNCTION lots_touch();
DROP TABLE lots;
DROP TABLE api_keys;
DROP TYPE lot_status;
