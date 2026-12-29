-- Up Migration

-- «Знижка до закриття» (PRD 6, Maria 2026-12-28): the venue's evening schedule of discounts off the menu price.
-- A separate table, so a future venue chain can copy a schedule.
ALTER TABLE venues ADD COLUMN closing_discount_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE closing_discount_steps (
  venue_id uuid NOT NULL REFERENCES venues (id) ON DELETE CASCADE,
  -- Venue wall-clock time (venues.timezone).
  starts_at time NOT NULL,
  percent smallint NOT NULL CHECK (percent BETWEEN 10 AND 70),
  PRIMARY KEY (venue_id, starts_at)
);

ALTER TABLE lots
  -- The menu price the steps are taken off (menu item, full bundle price or the lot's own first price); NULL: no steps.
  ADD COLUMN reference_price_minor integer NULL CONSTRAINT lots_reference_price_check CHECK (reference_price_minor > 0),
  -- The lot's own switch (cashier or admin); on by default.
  ADD COLUMN closing_discount boolean NOT NULL DEFAULT true,
  -- The step applied by the closing-discount job; NULL until one is applied.
  ADD COLUMN closing_discount_percent smallint NULL
    CONSTRAINT lots_closing_discount_percent_check CHECK (closing_discount_percent BETWEEN 10 AND 70);

-- Existing lots: the linked menu price, or their own price; a surprise has none (FR-CD-05).
-- Not a change for buyers, so the feed cursor (updated_at) is left alone.
ALTER TABLE lots DISABLE TRIGGER lots_touch;
UPDATE lots l SET reference_price_minor = COALESCE(
    (SELECT GREATEST(m.base_price_minor, l.base_price_minor) FROM menu_items m WHERE m.venue_id = l.venue_id AND m.id = l.menu_item_id),
    l.base_price_minor)
  WHERE NOT l.is_surprise;
ALTER TABLE lots ENABLE TRIGGER lots_touch;

-- Down Migration

ALTER TABLE lots
  DROP COLUMN closing_discount_percent,
  DROP COLUMN closing_discount,
  DROP COLUMN reference_price_minor;

DROP TABLE closing_discount_steps;

ALTER TABLE venues DROP COLUMN closing_discount_enabled;
