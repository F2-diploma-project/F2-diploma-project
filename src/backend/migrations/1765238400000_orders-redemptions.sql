-- Up Migration

-- Confirmed orders of the B2C module, QR tokens and the redemption log (design doc, tables 2.45–2.47).
-- The QR token itself is never stored: it is HMAC-SHA256(order_id) with the server key, and only its
-- SHA-256 is kept here, like the API keys. The token expires with the lot's current pickup_to, so a
-- change of the pickup window by the venue applies to orders already sold (no copied expires_at).

CREATE TYPE order_status AS ENUM ('confirmed', 'redeemed');

CREATE TABLE orders (
  order_id uuid PRIMARY KEY,
  venue_id uuid NOT NULL,
  lot_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 1),
  unit_price_minor integer NOT NULL CHECK (unit_price_minor >= 0),
  currency char(3) NOT NULL CHECK (currency = 'UAH'),
  purchased_at timestamptz NOT NULL,
  request_hash bytea NOT NULL,
  confirmation_code varchar(8) NOT NULL,
  -- Lot quantity right after this purchase: a repeated request returns the same confirmation (contract).
  remaining_quantity integer NOT NULL CHECK (remaining_quantity >= 0),
  status order_status NOT NULL DEFAULT 'confirmed',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orders_venue_lot_fkey FOREIGN KEY (venue_id, lot_id) REFERENCES lots (venue_id, id)
);

-- Analytics of revenue and saved items per period (Index Only Scan).
CREATE INDEX orders_venue_purchased_idx ON orders (venue_id, purchased_at) INCLUDE (quantity, unit_price_minor);
-- A typed code names exactly one order of the venue (manual entry by a cashier); on a clash the
-- new order gets another code, so the code is stored rather than recomputed.
ALTER TABLE orders ADD CONSTRAINT orders_venue_code_key UNIQUE (venue_id, confirmation_code);

CREATE TABLE qr_tokens (
  order_id uuid PRIMARY KEY REFERENCES orders (order_id),
  token_hash bytea NOT NULL,
  used_at timestamptz NULL,
  CONSTRAINT qr_tokens_token_hash_key UNIQUE (token_hash)
);

CREATE TABLE redemption_log (
  id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  order_id uuid NOT NULL REFERENCES orders (order_id),
  cashier_id uuid NOT NULL REFERENCES users (id),
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  -- Given out after the pickup window, on purpose (`allow_late: true`).
  late boolean NOT NULL DEFAULT false,
  CONSTRAINT redemption_log_order_id_key UNIQUE (order_id)
);

-- "Redeemed by me today" counter (GET /v1/venue/me/today).
CREATE INDEX redemption_log_cashier_idx ON redemption_log (cashier_id, redeemed_at);

-- The log is business audit: rows are never changed or removed.
CREATE FUNCTION redemption_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'redemption_log is append-only';
END;
$$;

CREATE TRIGGER redemption_log_immutable BEFORE UPDATE OR DELETE ON redemption_log
  FOR EACH ROW EXECUTE FUNCTION redemption_log_immutable();

-- Down Migration

DROP TRIGGER redemption_log_immutable ON redemption_log;
DROP FUNCTION redemption_log_immutable();
DROP TABLE redemption_log;
DROP TABLE qr_tokens;
DROP TABLE orders;
DROP TYPE order_status;
