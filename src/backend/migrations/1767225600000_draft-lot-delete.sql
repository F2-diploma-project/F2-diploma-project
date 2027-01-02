-- Up Migration

-- Deleting a draft lot (Maria, 2026-12-31): only a draft can be deleted, a published lot stays for orders, receipts
-- and analytics. A Snap & Sell item keeps its recognition history when its draft is deleted: only the link to the
-- lot is cleared (like a deleted menu item), so the job, the item and its review status stay as they were.

ALTER TABLE recognition_items
  DROP CONSTRAINT recognition_items_lot_fkey,
  ADD CONSTRAINT recognition_items_lot_fkey FOREIGN KEY (venue_id, lot_id)
    REFERENCES lots (venue_id, id) ON DELETE SET NULL (lot_id);

-- Down Migration

ALTER TABLE recognition_items
  DROP CONSTRAINT recognition_items_lot_fkey,
  ADD CONSTRAINT recognition_items_lot_fkey FOREIGN KEY (venue_id, lot_id) REFERENCES lots (venue_id, id);
