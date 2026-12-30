-- Up Migration

-- «Звичайна ціна» of a lot outside the menu (added by hand, e.g. after a failed recognition; audit 2026-12-30, В1):
-- shown struck through next to the lot price. A lot from the menu has the menu price, a bundle its full price
-- (reference_price_minor), a surprise none, so they leave it NULL.

ALTER TABLE lots
  ADD COLUMN regular_price_minor integer NULL CONSTRAINT lots_regular_price_check CHECK (regular_price_minor > 0);

-- Down Migration

ALTER TABLE lots DROP COLUMN regular_price_minor;
