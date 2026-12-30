-- Up Migration

-- Every order belongs to the B2C API key that confirmed it: only that key may read the order and its QR code
-- (security review 2026-12-29). Old orders: if there has only ever been one key, it created them all, so they
-- get that key; otherwise the creator is unknown and the column stays NULL, which no key can read (404).

ALTER TABLE orders ADD COLUMN api_key_id uuid NULL REFERENCES api_keys (id);

UPDATE orders SET api_key_id = (SELECT id FROM api_keys)
WHERE (SELECT count(*) FROM api_keys) = 1;

-- Down Migration

ALTER TABLE orders DROP COLUMN api_key_id;
