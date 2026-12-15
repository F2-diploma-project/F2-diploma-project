-- Up Migration

-- Snap & Sell: photo recognition jobs, their items and the category pairs used to suggest bundles
-- (design doc, tables 2.38, 2.40, 2.41). Jobs and items are kept for history, never deleted by the app;
-- only the photo in object storage is removed (image_deleted_at).

CREATE TYPE job_status AS ENUM ('queued', 'processing', 'completed', 'failed', 'needs_review');

CREATE TYPE job_error_code AS ENUM (
  'TENANT_MISMATCH',
  'IMAGE_MISSING',
  'IMAGE_CORRUPT',
  'VISION_REJECTED',
  'SCHEMA_INVALID',
  'EMPTY_RESULT',
  'RETRIES_EXHAUSTED',
  'DAILY_LIMIT_REACHED'
);

CREATE TYPE item_review_status AS ENUM ('auto_accepted', 'pending_review', 'accepted', 'rejected');

CREATE TABLE recognition_jobs (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  venue_id uuid NOT NULL REFERENCES venues (id),
  created_by uuid NOT NULL,
  -- venues/{venue_id}/jobs/{job_id}.jpg; checked against venue_id by the worker (TenantGuard).
  image_key varchar(300) NOT NULL,
  status job_status NOT NULL DEFAULT 'queued',
  error_code job_error_code NULL,
  -- 0 before the first call to the Vision API, then 1 call plus up to 3 retries.
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Last time the job was put into the queue; maintenance re-queues stale 'queued' jobs by it.
  enqueued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz NULL,
  -- Set when the photo is removed from the storage (final state, or 30 days old).
  image_deleted_at timestamptz NULL,
  CONSTRAINT recognition_jobs_error_code_check CHECK ((status = 'failed') = (error_code IS NOT NULL)),
  CONSTRAINT recognition_jobs_created_by_fkey FOREIGN KEY (venue_id, created_by) REFERENCES users (venue_id, id),
  UNIQUE (venue_id, id)
);

-- Maintenance: jobs still waiting or running.
CREATE INDEX recognition_jobs_open_idx ON recognition_jobs (enqueued_at) WHERE status IN ('queued', 'processing');
-- Maintenance: photos still in the storage.
CREATE INDEX recognition_jobs_image_idx ON recognition_jobs (created_at) WHERE image_deleted_at IS NULL;

CREATE TABLE recognition_items (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  job_id uuid NOT NULL,
  venue_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 1),
  name varchar(200) NOT NULL CHECK (char_length(name) >= 1),
  quantity integer NOT NULL CHECK (quantity >= 1),
  confidence numeric(4, 3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  review_status item_review_status NOT NULL,
  -- Where the item is on the photo, as fractions of its width and height: {x, y, width, height}; NULL if unknown.
  box jsonb NULL,
  -- Menu item the name was matched to; the category is derived from it, so it is not stored here.
  menu_item_id uuid NULL,
  -- Draft lot made from the item; NULL until the item is accepted.
  lot_id uuid NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Composite keys rule out a job, menu item or lot of another venue.
  CONSTRAINT recognition_items_job_fkey FOREIGN KEY (venue_id, job_id)
    REFERENCES recognition_jobs (venue_id, id) ON DELETE CASCADE,
  CONSTRAINT recognition_items_menu_item_fkey FOREIGN KEY (venue_id, menu_item_id)
    REFERENCES menu_items (venue_id, id) ON DELETE SET NULL (menu_item_id),
  CONSTRAINT recognition_items_lot_fkey FOREIGN KEY (venue_id, lot_id) REFERENCES lots (venue_id, id),
  CONSTRAINT recognition_items_job_position_key UNIQUE (job_id, position)
);

CREATE INDEX recognition_items_menu_item_idx ON recognition_items (menu_item_id) WHERE menu_item_id IS NOT NULL;

-- Which categories go well together in a bundle. One row per unordered pair: category_a_id < category_b_id.
CREATE TABLE category_pairs (
  venue_id uuid NOT NULL,
  category_a_id uuid NOT NULL,
  category_b_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (venue_id, category_a_id, category_b_id),
  CONSTRAINT category_pairs_order_check CHECK (category_a_id < category_b_id),
  CONSTRAINT category_pairs_a_fkey FOREIGN KEY (venue_id, category_a_id)
    REFERENCES categories (venue_id, id) ON DELETE CASCADE,
  CONSTRAINT category_pairs_b_fkey FOREIGN KEY (venue_id, category_b_id)
    REFERENCES categories (venue_id, id) ON DELETE CASCADE
);

CREATE INDEX category_pairs_b_idx ON category_pairs (venue_id, category_b_id);

-- Down Migration

DROP TABLE category_pairs;
DROP TABLE recognition_items;
DROP TABLE recognition_jobs;
DROP TYPE item_review_status;
DROP TYPE job_error_code;
DROP TYPE job_status;
