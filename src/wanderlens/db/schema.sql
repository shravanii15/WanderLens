CREATE TABLE IF NOT EXISTS places (
    place_id text PRIMARY KEY,
    data jsonb NOT NULL,
    fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trips (
    trip_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id text NOT NULL,
    city text NOT NULL,
    start_date date NOT NULL,
    day_count int NOT NULL CHECK (day_count BETWEEN 1 AND 7),
    pace text NOT NULL,
    hotel_id text REFERENCES places,
    share_id text UNIQUE,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trips_user ON trips (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS plan_stops (
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    day int NOT NULL,
    position int NOT NULL,
    place_id text NOT NULL REFERENCES places,
    PRIMARY KEY (trip_id, day, position)
);

-- What a place search found, so the same question is not sent out twice.
CREATE TABLE IF NOT EXISTS searches (
    key text PRIMARY KEY,
    ids text[] NOT NULL,
    found_at timestamptz NOT NULL DEFAULT now()
);

-- Every query on user data runs as this role, so row-level security always applies,
-- even when the connecting account would be allowed to bypass it.
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wanderlens_app') THEN
        CREATE ROLE wanderlens_app NOLOGIN;
    END IF;
END $$;
GRANT wanderlens_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO wanderlens_app;
GRANT SELECT, INSERT, UPDATE ON places TO wanderlens_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON trips, plan_stops TO wanderlens_app;
GRANT SELECT, INSERT, UPDATE ON searches TO wanderlens_app;

ALTER TABLE trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_stops ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS own_trips ON trips;
CREATE POLICY own_trips ON trips
    USING (user_id = current_setting('app.user_id', true))
    WITH CHECK (user_id = current_setting('app.user_id', true));
DROP POLICY IF EXISTS shared_trips ON trips;
CREATE POLICY shared_trips ON trips FOR SELECT
    USING (share_id = current_setting('app.share_id', true));

DROP POLICY IF EXISTS own_stops ON plan_stops;
CREATE POLICY own_stops ON plan_stops
    USING (trip_id IN (SELECT trip_id FROM trips
                       WHERE user_id = current_setting('app.user_id', true)))
    WITH CHECK (trip_id IN (SELECT trip_id FROM trips
                            WHERE user_id = current_setting('app.user_id', true)));
DROP POLICY IF EXISTS shared_stops ON plan_stops;
CREATE POLICY shared_stops ON plan_stops FOR SELECT
    USING (trip_id IN (SELECT trip_id FROM trips
                       WHERE share_id = current_setting('app.share_id', true)));

-- Accounts are deliberately not granted to wanderlens_app.
CREATE TABLE IF NOT EXISTS accounts (
    account_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE,
    name text NOT NULL,
    password_hash text,
    recovery_hash text,
    google_sub text UNIQUE,
    data jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account_id);

-- times and flights taken from an uploaded itinerary
ALTER TABLE trips ADD COLUMN IF NOT EXISTS notes jsonb NOT NULL DEFAULT '{}';
