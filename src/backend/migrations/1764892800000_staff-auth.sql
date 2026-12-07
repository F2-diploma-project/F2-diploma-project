-- Up Migration

-- Venues, staff accounts and rotating refresh tokens (design doc, tables 2.33–2.35).
-- Objects are created in the schema node-pg-migrate puts first in search_path (b2b by default).

CREATE TYPE user_role AS ENUM ('admin', 'cashier');

CREATE TABLE venues (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  name varchar(200) NOT NULL,
  address varchar(300) NOT NULL,
  latitude numeric(9, 6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9, 6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  timezone text NOT NULL DEFAULT 'Europe/Kyiv',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  venue_id uuid NOT NULL REFERENCES venues (id),
  login varchar(100) NOT NULL,
  display_name varchar(100) NOT NULL CHECK (char_length(display_name) >= 1),
  password_hash text NOT NULL,
  role user_role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  failed_attempts smallint NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until timestamptz NULL,
  anonymized_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (venue_id, id)
);

CREATE UNIQUE INDEX users_login_uq ON users (lower(login));
CREATE INDEX users_venue_active_idx ON users (venue_id) WHERE is_active;

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz NULL,
  revoked_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT refresh_tokens_token_hash_key UNIQUE (token_hash)
);

CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX refresh_tokens_expires_idx ON refresh_tokens (expires_at);

-- Down Migration

DROP TABLE refresh_tokens;
DROP TABLE users;
DROP TABLE venues;
DROP TYPE user_role;
