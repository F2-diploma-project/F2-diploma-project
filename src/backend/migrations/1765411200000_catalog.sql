-- Up Migration

-- Venue menu: categories and menu items (design doc, tables 2.37 and 2.39). Category pairs (table 2.38) come with
-- Snap & Sell, which is their only reader. Rows are deleted physically: a category with menu items cannot be deleted
-- (ON DELETE NO ACTION), and deleting a menu item unlinks its lots, which keep their own copies of name and price.

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  venue_id uuid NOT NULL REFERENCES venues (id),
  name varchar(100) NOT NULL CHECK (char_length(name) >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categories_venue_name_key UNIQUE (venue_id, name),
  UNIQUE (venue_id, id)
);

CREATE TABLE menu_items (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  venue_id uuid NOT NULL REFERENCES venues (id),
  category_id uuid NOT NULL,
  name varchar(200) NOT NULL CHECK (char_length(name) >= 1),
  base_price_minor integer NOT NULL CHECK (base_price_minor > 0),
  allergens text[] NOT NULL DEFAULT '{}',
  -- Photo of the dish; set by photo upload (a later task), until then NULL.
  photo_url varchar(2048) NULL,
  -- Optimistic locking, as for lots: a change applies only on the version the client read.
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- The composite key rules out a category of another venue.
  CONSTRAINT menu_items_category_fkey FOREIGN KEY (venue_id, category_id) REFERENCES categories (venue_id, id),
  UNIQUE (venue_id, id)
);

CREATE INDEX menu_items_category_idx ON menu_items (venue_id, category_id);

ALTER TABLE lots
  ADD CONSTRAINT lots_menu_item_fkey FOREIGN KEY (venue_id, menu_item_id)
  REFERENCES menu_items (venue_id, id) ON DELETE SET NULL (menu_item_id);

CREATE INDEX lots_menu_item_idx ON lots (menu_item_id) WHERE menu_item_id IS NOT NULL;

-- Down Migration

DROP INDEX lots_menu_item_idx;
ALTER TABLE lots DROP CONSTRAINT lots_menu_item_fkey;
DROP TABLE menu_items;
DROP TABLE categories;
