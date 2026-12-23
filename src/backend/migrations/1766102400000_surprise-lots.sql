-- Up Migration

-- Surprise lots (PRD 4, Maria 2026-12-22): a pack of the venue's leftovers at a fixed price, contents unknown to the buyer.
-- The timestamp is provisional: once the POS integration is merged it is renamed to run after its migrations.

ALTER TABLE lots
  ADD COLUMN is_surprise boolean NOT NULL DEFAULT false,
  ADD COLUMN estimated_value_minor integer NULL,
  ADD COLUMN surprise_hint varchar(100) NULL CHECK (char_length(surprise_hint) >= 1),
  -- Object key of the venue's own photo of the lot (lot-photos/...), never a path from the client.
  ADD COLUMN photo_key varchar(300) NULL,
  -- Whether the venue typed the value / price itself; a system suggestion is recalculated on edit (PRD 4.13.7).
  ADD COLUMN estimated_value_manual boolean NOT NULL DEFAULT false,
  ADD COLUMN price_manual boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT lots_surprise_not_bundle_check CHECK (NOT (is_surprise AND is_bundle)),
  ADD CONSTRAINT lots_surprise_fields_check CHECK (
    is_surprise OR (estimated_value_minor IS NULL AND surprise_hint IS NULL AND NOT estimated_value_manual AND NOT price_manual)
  ),
  -- A surprise has a value and a hint, is not one menu item, and costs from 1 hryvnia strictly below its value (PRD 4.13.8).
  ADD CONSTRAINT lots_surprise_value_check CHECK (
    NOT is_surprise OR (
      estimated_value_minor IS NOT NULL
      AND surprise_hint IS NOT NULL
      AND menu_item_id IS NULL
      AND base_price_minor >= 100
      AND estimated_value_minor > base_price_minor
    )
  );

-- Menu items that may end up in a surprise; only allergens and the value are derived from them, the buyer never sees them.
-- Composite keys keep the lot and the item in one venue. Deleting a menu item drops only the link: the lot keeps the
-- allergens and value it was saved with (PRD 4.13.3).
CREATE TABLE lot_surprise_items (
  venue_id uuid NOT NULL,
  lot_id uuid NOT NULL,
  menu_item_id uuid NOT NULL,
  PRIMARY KEY (lot_id, menu_item_id),
  CONSTRAINT lot_surprise_items_lot_fkey FOREIGN KEY (venue_id, lot_id) REFERENCES lots (venue_id, id) ON DELETE CASCADE,
  CONSTRAINT lot_surprise_items_menu_item_fkey FOREIGN KEY (venue_id, menu_item_id)
    REFERENCES menu_items (venue_id, id) ON DELETE CASCADE
);

CREATE INDEX lot_surprise_items_menu_item_idx ON lot_surprise_items (venue_id, menu_item_id);

-- Down Migration

DROP TABLE lot_surprise_items;

ALTER TABLE lots
  DROP CONSTRAINT lots_surprise_value_check,
  DROP CONSTRAINT lots_surprise_fields_check,
  DROP CONSTRAINT lots_surprise_not_bundle_check,
  DROP COLUMN price_manual,
  DROP COLUMN estimated_value_manual,
  DROP COLUMN photo_key,
  DROP COLUMN surprise_hint,
  DROP COLUMN estimated_value_minor,
  DROP COLUMN is_surprise;
