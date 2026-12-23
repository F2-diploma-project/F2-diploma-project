-- Up Migration

-- POS integration with Poster (PRD section 4, architecture review D3): the venue's pricing rule shared with
-- Snap & Sell, menu items imported from the POS, the day key of imported lots, the encrypted POS connection
-- and the import journal. Every new column has a default or is NULL, so existing rows stay as they are.

CREATE TYPE menu_item_source AS ENUM ('manual', 'pos');
CREATE TYPE pos_provider AS ENUM ('poster');
CREATE TYPE pos_connection_status AS ENUM ('connected', 'error');
CREATE TYPE pos_import_kind AS ENUM ('menu', 'stock', 'webhook');
CREATE TYPE pos_import_trigger AS ENUM ('connect', 'schedule', 'manual', 'webhook');
CREATE TYPE pos_import_status AS ENUM ('queued', 'running', 'succeeded', 'failed', 'skipped');

-- "Не в збиток" (PRD 4.12): the venue discount and the minimum markup over the prime cost. Kept on the venue,
-- not on the POS connection: Snap & Sell drafts use the same rule, and disconnecting the POS keeps them.
ALTER TABLE venues
  ADD COLUMN lot_discount_percent smallint NOT NULL DEFAULT 50
    CONSTRAINT venues_lot_discount_percent_check CHECK (lot_discount_percent BETWEEN 10 AND 90),
  ADD COLUMN min_markup_percent smallint NOT NULL DEFAULT 0
    CONSTRAINT venues_min_markup_percent_check CHECK (min_markup_percent BETWEEN 0 AND 100);

-- A POS item keeps its Poster id after a disconnect (source back to 'manual'), so reconnecting the same account
-- matches the items again instead of duplicating them. external_stock_id is the key of the item in Poster's stock
-- leftovers (ingredient_id of goods), which differs from product_id.
ALTER TABLE menu_items
  ADD COLUMN source menu_item_source NOT NULL DEFAULT 'manual',
  ADD COLUMN external_id varchar(64) NULL,
  ADD COLUMN external_stock_id varchar(64) NULL,
  ADD COLUMN discount_percent smallint NULL
    CONSTRAINT menu_items_discount_percent_check CHECK (discount_percent BETWEEN 10 AND 90),
  ADD COLUMN cost_price_minor integer NULL
    CONSTRAINT menu_items_cost_price_minor_check CHECK (cost_price_minor >= 0),
  ADD CONSTRAINT menu_items_pos_external_id_check CHECK (source = 'manual' OR external_id IS NOT NULL);

CREATE UNIQUE INDEX menu_items_venue_external_id_key ON menu_items (venue_id, external_id) WHERE external_id IS NOT NULL;

-- The venue's local day of a POS import: one lot per menu item and day (idempotent re-import, FR-POS-10).
-- Snap & Sell lots keep it NULL and are never touched by the POS.
ALTER TABLE lots ADD COLUMN pos_import_date date NULL;

CREATE UNIQUE INDEX lots_pos_import_day_key ON lots (venue_id, menu_item_id, pos_import_date)
  WHERE pos_import_date IS NOT NULL;

-- Import journal. error_code holds only codes from a fixed list, so no provider text (which could carry the token)
-- reaches it; payload holds only the parsed data of a stock webhook.
CREATE TABLE pos_import_runs (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  venue_id uuid NOT NULL REFERENCES venues (id),
  kind pos_import_kind NOT NULL,
  trigger pos_import_trigger NOT NULL,
  status pos_import_status NOT NULL DEFAULT 'queued',
  warning_code text NULL,
  created integer NOT NULL DEFAULT 0 CHECK (created >= 0),
  updated integer NOT NULL DEFAULT 0 CHECK (updated >= 0),
  skipped integer NOT NULL DEFAULT 0 CHECK (skipped >= 0),
  floor_applied integer NOT NULL DEFAULT 0 CHECK (floor_applied >= 0),
  error_code text NULL,
  idempotency_key text NOT NULL,
  payload jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz NULL,
  finished_at timestamptz NULL,
  CONSTRAINT pos_import_runs_idempotency_key UNIQUE (venue_id, idempotency_key)
);

-- At most one active import per venue (a webhook is applied on its own and does not count).
CREATE UNIQUE INDEX pos_import_runs_active_key ON pos_import_runs (venue_id)
  WHERE status IN ('queued', 'running') AND kind <> 'webhook';
-- The journal: newest first.
CREATE INDEX pos_import_runs_journal_idx ON pos_import_runs (venue_id, created_at DESC, id DESC);

-- One connection per venue (FR-POS-05), one venue per POS account (the webhook finds the venue by account).
-- The token is stored only as AES-256-GCM ciphertext with its nonce and tag (AAD = venue id); disconnecting deletes
-- the row, so no token stays in the database.
CREATE TABLE pos_connections (
  venue_id uuid PRIMARY KEY REFERENCES venues (id),
  provider pos_provider NOT NULL,
  account varchar(63) NOT NULL CHECK (account ~ '^[a-z0-9-]+$'),
  token_ciphertext bytea NOT NULL CHECK (octet_length(token_ciphertext) >= 1),
  token_nonce bytea NOT NULL CHECK (octet_length(token_nonce) = 12),
  token_tag bytea NOT NULL CHECK (octet_length(token_tag) = 16),
  token_key_id smallint NOT NULL DEFAULT 1 CHECK (token_key_id >= 1),
  status pos_connection_status NOT NULL DEFAULT 'connected',
  -- Venue local time of the daily import and of the pickup window of imported lots.
  import_time time NULL DEFAULT '21:00',
  pickup_from time NULL DEFAULT '21:30',
  pickup_to time NULL DEFAULT '22:30',
  publish_immediately boolean NOT NULL DEFAULT true,
  last_error_code text NULL,
  last_error_at timestamptz NULL,
  last_success_at timestamptz NULL,
  last_failed_run_id uuid NULL REFERENCES pos_import_runs (id) ON DELETE SET NULL,
  last_warning_run_id uuid NULL REFERENCES pos_import_runs (id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- No window across midnight.
  CONSTRAINT pos_connections_pickup_window_check CHECK (pickup_to > pickup_from),
  CONSTRAINT pos_connections_provider_account_key UNIQUE (provider, account)
);

-- Sum of what was bought per lot (stock webhook) and the "lot has orders" check; orders had no lot_id index.
CREATE INDEX orders_lot_idx ON orders (lot_id) INCLUDE (quantity);

-- Down Migration

-- Drops the POS tables with their rows; menu items and lots keep their rows and lose only the POS columns.
-- Fails while a POS item exists (source = 'pos' cannot be removed silently): delete or convert those first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM menu_items WHERE source = 'pos') THEN
    RAISE EXCEPTION 'menu_items with source = pos exist; delete them or set source = manual before rolling back';
  END IF;
END $$;
DROP INDEX orders_lot_idx;
DROP TABLE pos_connections;
DROP TABLE pos_import_runs;
DROP INDEX lots_pos_import_day_key;
ALTER TABLE lots DROP COLUMN pos_import_date;
DROP INDEX menu_items_venue_external_id_key;
ALTER TABLE menu_items
  DROP CONSTRAINT menu_items_pos_external_id_check,
  DROP COLUMN cost_price_minor,
  DROP COLUMN discount_percent,
  DROP COLUMN external_stock_id,
  DROP COLUMN external_id,
  DROP COLUMN source;
ALTER TABLE venues DROP COLUMN min_markup_percent, DROP COLUMN lot_discount_percent;
DROP TYPE pos_import_status;
DROP TYPE pos_import_trigger;
DROP TYPE pos_import_kind;
DROP TYPE pos_connection_status;
DROP TYPE pos_provider;
DROP TYPE menu_item_source;
