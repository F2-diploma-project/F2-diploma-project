-- Up Migration

-- Fiscal receipts through a software cash register (ПРРО Checkbox), PRD section 6, architecture review D3.
-- The venue's cash register keys (encrypted), the receipts of sales and refunds, and the refunded state of an order.
-- Every new column of an existing table is NULL, so existing rows stay as they are.

-- A new enum value cannot be used in the transaction that adds it, so the checks below use status::text.
ALTER TYPE order_status ADD VALUE 'refunded';

ALTER TABLE orders
  ADD COLUMN refunded_at timestamptz NULL,
  ADD COLUMN refunded_by uuid NULL REFERENCES users (id),
  ADD CONSTRAINT orders_refunded_check CHECK ((status::text = 'refunded') = (refunded_at IS NOT NULL)),
  -- The target of the composite key of fiscal_receipts: a receipt always belongs to its order's venue.
  ADD CONSTRAINT orders_venue_order_key UNIQUE (venue_id, order_id);

-- Analytics leaves refunded sales out (PRD 6.13) and keeps its Index Only Scan.
DROP INDEX orders_venue_purchased_idx;
CREATE INDEX orders_venue_purchased_idx ON orders (venue_id, purchased_at) INCLUDE (quantity, unit_price_minor, refunded_at);

CREATE TYPE fiscal_provider AS ENUM ('checkbox', 'fake');
CREATE TYPE fiscal_connection_status AS ENUM ('connected', 'error');
CREATE TYPE fiscal_receipt_kind AS ENUM ('sale', 'refund');
CREATE TYPE fiscal_receipt_status AS ENUM ('pending', 'sending', 'issued', 'failed', 'cancelled');

-- One cash register per venue. The license key and the cashier PIN are encrypted separately (AES-256-GCM, additional
-- data `<venue id>:license_key` / `<venue id>:pin`), so neither can be copied to another venue or field.
-- last_error_code holds only codes from a fixed list: provider text could carry a key.
CREATE TABLE fiscal_connections (
  venue_id uuid PRIMARY KEY REFERENCES venues (id) ON DELETE CASCADE,
  provider fiscal_provider NOT NULL,
  license_key_ciphertext bytea NOT NULL CHECK (octet_length(license_key_ciphertext) BETWEEN 1 AND 512),
  license_key_nonce bytea NOT NULL CHECK (octet_length(license_key_nonce) = 12),
  license_key_tag bytea NOT NULL CHECK (octet_length(license_key_tag) = 16),
  pin_ciphertext bytea NOT NULL CHECK (octet_length(pin_ciphertext) BETWEEN 1 AND 64),
  pin_nonce bytea NOT NULL CHECK (octet_length(pin_nonce) = 12),
  pin_tag bytea NOT NULL CHECK (octet_length(pin_tag) = 16),
  key_id smallint NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  status fiscal_connection_status NOT NULL DEFAULT 'connected',
  last_error_code text NULL,
  last_error_at timestamptz NULL,
  -- Grows on every change of the keys: the Worker drops a cached cashier session of an older version.
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  connected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fiscal_connections_error_check CHECK ((status = 'error') = (last_error_code IS NOT NULL)),
  CONSTRAINT fiscal_connections_error_code_check CHECK (last_error_code IS NULL OR last_error_code IN (
    'credentials_rejected', 'key_mismatch', 'provider_rejected', 'internal_error'))
);

-- Receipts of sales and refunds. id is also the receipt id sent to the provider, so a resent receipt is the same one.
-- The item is a snapshot taken at the sale: a later change of the lot does not change a receipt.
CREATE TABLE fiscal_receipts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  venue_id uuid NOT NULL,
  order_id uuid NOT NULL,
  kind fiscal_receipt_kind NOT NULL,
  related_receipt_id uuid NULL REFERENCES fiscal_receipts (id),
  status fiscal_receipt_status NOT NULL DEFAULT 'pending',
  item_code varchar(64) NOT NULL,
  item_name varchar(255) NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 1),
  unit_price_minor integer NOT NULL CHECK (unit_price_minor >= 0),
  total_minor integer NOT NULL CHECK (total_minor = quantity * unit_price_minor),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claimed_at timestamptz NULL,
  -- Set before the first send: a receipt with it may already exist at the provider, so it is looked up before resending.
  submitted_at timestamptz NULL,
  fiscal_code varchar(64) NULL,
  serial integer NULL,
  tax_url text NULL,
  is_test boolean NULL,
  issued_at timestamptz NULL,
  error_code text NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fiscal_receipts_order_fkey FOREIGN KEY (venue_id, order_id) REFERENCES orders (venue_id, order_id),
  CONSTRAINT fiscal_receipts_order_kind_key UNIQUE (order_id, kind),
  CONSTRAINT fiscal_receipts_related_check CHECK ((kind = 'refund') = (related_receipt_id IS NOT NULL)),
  CONSTRAINT fiscal_receipts_issued_check CHECK ((status = 'issued') = (fiscal_code IS NOT NULL AND issued_at IS NOT NULL)),
  CONSTRAINT fiscal_receipts_failed_check CHECK ((status = 'failed') = (error_code IS NOT NULL)),
  CONSTRAINT fiscal_receipts_sending_check CHECK (status <> 'sending' OR claimed_at IS NOT NULL),
  CONSTRAINT fiscal_receipts_error_code_check CHECK (error_code IS NULL OR error_code IN (
    'not_connected', 'disabled', 'credentials_rejected', 'key_mismatch', 'shift_open_failed', 'provider_rejected',
    'provider_unavailable', 'bad_response', 'internal_error'))
);

-- The maintenance pass finds receipts still waiting for the Worker.
CREATE INDEX fiscal_receipts_waiting_idx ON fiscal_receipts (status, updated_at) WHERE status IN ('pending', 'sending');
CREATE INDEX fiscal_receipts_venue_idx ON fiscal_receipts (venue_id, created_at);

-- Down Migration

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE status::text = 'refunded') THEN
    RAISE EXCEPTION 'Refunded orders exist: the fiscal migration cannot be rolled back without losing them';
  END IF;
END $$;

DROP TABLE fiscal_receipts;
DROP TABLE fiscal_connections;
DROP TYPE fiscal_receipt_status;
DROP TYPE fiscal_receipt_kind;
DROP TYPE fiscal_connection_status;
DROP TYPE fiscal_provider;

DROP INDEX orders_venue_purchased_idx;
CREATE INDEX orders_venue_purchased_idx ON orders (venue_id, purchased_at) INCLUDE (quantity, unit_price_minor);
ALTER TABLE orders
  DROP CONSTRAINT orders_venue_order_key,
  DROP CONSTRAINT orders_refunded_check,
  DROP COLUMN refunded_by,
  DROP COLUMN refunded_at;

-- PostgreSQL cannot drop one enum value: the type is rebuilt without 'refunded'.
ALTER TYPE order_status RENAME TO order_status_with_refunded;
CREATE TYPE order_status AS ENUM ('confirmed', 'redeemed');
ALTER TABLE orders ALTER COLUMN status DROP DEFAULT;
ALTER TABLE orders ALTER COLUMN status TYPE order_status USING status::text::order_status;
ALTER TABLE orders ALTER COLUMN status SET DEFAULT 'confirmed';
DROP TYPE order_status_with_refunded;
