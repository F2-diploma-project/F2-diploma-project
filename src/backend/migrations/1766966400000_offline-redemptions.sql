-- Up Migration

-- Offline mode (PRD 8): the staff app's action key, so a resent give-out counts once (FR-8.17), whether the
-- give-out was recorded on the phone without a connection, and when the server received it (FR-8.20).
-- Old rows keep their meaning: received_at = redeemed_at, offline = false, no key.

ALTER TABLE redemption_log
  ADD COLUMN client_action_id uuid NULL,
  ADD COLUMN offline boolean NOT NULL DEFAULT false,
  ADD COLUMN received_at timestamptz NULL;

-- The log is append-only; the one-time fill of the new column is the only change of existing rows.
ALTER TABLE redemption_log DISABLE TRIGGER redemption_log_immutable;
UPDATE redemption_log SET received_at = redeemed_at;
ALTER TABLE redemption_log ENABLE TRIGGER redemption_log_immutable;

ALTER TABLE redemption_log
  ALTER COLUMN received_at SET NOT NULL,
  ALTER COLUMN received_at SET DEFAULT now(),
  -- Named, so the service tells a resent action (this key) from a second give-out (redemption_log_order_id_key).
  ADD CONSTRAINT redemption_log_client_action_id_key UNIQUE (client_action_id),
  ADD CONSTRAINT redemption_log_received_after_redeemed_ck CHECK (redeemed_at <= received_at);

-- Down Migration

ALTER TABLE redemption_log
  DROP COLUMN received_at,
  DROP COLUMN offline,
  DROP COLUMN client_action_id;
