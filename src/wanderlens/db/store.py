"""Trip storage in Postgres. Only the order of stops is stored; times are recomputed."""

import datetime as dt
import secrets
from contextlib import contextmanager
from pathlib import Path
from uuid import UUID

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool
from pydantic import BaseModel

from wanderlens.agenda import Extra, Item
from wanderlens.places import Place
from wanderlens.planner import Event

MAX_TRIPS_PER_USER = 50


class TripRecord(BaseModel):
    city: str
    start_date: dt.date
    pace: str
    hotel_id: str | None = None
    days: list[list[str]]
    times: dict[str, str] = {}
    events: list[Event] = []
    # a fully written itinerary, when the trip came from one
    agenda: list[Item] = []
    about: list[str] = []
    extras: list[Extra] = []


class TooManyTrips(Exception):
    pass


class TripStore:
    def __init__(self, url: str):
        # Neon closes idle connections, so each one is checked before use.
        self.pool = ConnectionPool(
            url,
            min_size=0,
            max_size=4,
            # no prepared statements, so a pooled (PgBouncer) connection string works too
            kwargs={"row_factory": dict_row, "prepare_threshold": None},
            check=ConnectionPool.check_connection,
            open=True,
        )
        with self.pool.connection() as conn:
            conn.execute(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))

    def close(self) -> None:
        self.pool.close()

    @contextmanager
    def _session(self, user_id: str = "", share_id: str = ""):
        with self.pool.connection() as conn, conn.transaction():
            conn.execute("SET LOCAL ROLE wanderlens_app")
            conn.execute(
                "SELECT set_config('app.user_id', %s, true), set_config('app.share_id', %s, true)",
                (user_id, share_id),
            )
            yield conn

    def save_places(self, places: list[Place]) -> None:
        with self._session() as conn:
            for place in places:
                conn.execute(
                    "INSERT INTO places (place_id, data) VALUES (%s, %s) "
                    "ON CONFLICT (place_id) DO UPDATE SET data = excluded.data, fetched_at = now()",
                    (place.place_id, Jsonb(place.model_dump(exclude={"confidence"}))),
                )

    def save_search(self, key: str, ids: list[str]) -> None:
        with self._session() as conn:
            conn.execute(
                "INSERT INTO searches (key, ids) VALUES (%s, %s) "
                "ON CONFLICT (key) DO UPDATE SET ids = excluded.ids, found_at = now()",
                (key, ids),
            )

    def load_search(self, key: str) -> list[str]:
        with self._session() as conn:
            row = conn.execute(
                "SELECT ids FROM searches WHERE key = %s AND found_at > now() - interval '14 days'",
                (key,),
            ).fetchone()
        return row["ids"] if row else []

    def load_places(self, ids: list[str]) -> list[Place]:
        with self._session() as conn:
            rows = conn.execute(
                "SELECT data FROM places WHERE place_id = ANY(%s) "
                "AND fetched_at > now() - interval '14 days' AND data ? 'wikidata'",
                (ids,),
            ).fetchall()
        return [Place(**row["data"]) for row in rows]

    def save_trip(self, user_id: str, trip: TripRecord, trip_id: UUID | None = None) -> UUID | None:
        """Create or replace a trip. Returns None when it is not this user's trip."""
        values = (trip.city, trip.start_date, len(trip.days), trip.pace, trip.hotel_id)
        with self._session(user_id) as conn:
            if trip_id is None:
                count = conn.execute(
                    "SELECT count(*) AS n FROM trips WHERE user_id = %s", (user_id,)
                ).fetchone()["n"]
                if count >= MAX_TRIPS_PER_USER:
                    raise TooManyTrips
                trip_id = conn.execute(
                    "INSERT INTO trips (city, start_date, day_count, pace, hotel_id, user_id) "
                    "VALUES (%s, %s, %s, %s, %s, %s) RETURNING trip_id",
                    (*values, user_id),
                ).fetchone()["trip_id"]
            else:
                updated = conn.execute(
                    "UPDATE trips SET city=%s, start_date=%s, day_count=%s, pace=%s, "
                    "hotel_id=%s, updated_at=now() WHERE trip_id=%s AND user_id=%s",
                    (*values, trip_id, user_id),
                )
                if not updated.rowcount:
                    return None
                conn.execute("DELETE FROM plan_stops WHERE trip_id = %s", (trip_id,))
            notes = trip.model_dump(include={"times", "events", "agenda", "about", "extras"})
            conn.execute("UPDATE trips SET notes = %s WHERE trip_id = %s", (Jsonb(notes), trip_id))
            for day, ids in enumerate(trip.days):
                for position, place_id in enumerate(ids):
                    conn.execute(
                        "INSERT INTO plan_stops VALUES (%s, %s, %s, %s)",
                        (trip_id, day, position, place_id),
                    )
        return trip_id

    def list_trips(self, user_id: str) -> list[dict]:
        with self._session(user_id) as conn:
            return conn.execute(
                "SELECT trip_id, city, start_date, day_count, "
                "(SELECT count(*) FROM plan_stops s WHERE s.trip_id = t.trip_id) AS stops "
                "FROM trips t WHERE user_id = %s ORDER BY updated_at DESC",
                (user_id,),
            ).fetchall()

    def _read(self, conn, where: str, value) -> tuple[TripRecord, list[Place]] | None:
        row = conn.execute(f"SELECT * FROM trips WHERE {where} = %s", (value,)).fetchone()
        if not row:
            return None
        stops = conn.execute(
            "SELECT day, place_id FROM plan_stops WHERE trip_id = %s ORDER BY day, position",
            (row["trip_id"],),
        ).fetchall()
        days: list[list[str]] = [[] for _ in range(row["day_count"])]
        for stop in stops:
            days[stop["day"]].append(stop["place_id"])
        ids = [s["place_id"] for s in stops] + ([row["hotel_id"]] if row["hotel_id"] else [])
        places = conn.execute("SELECT data FROM places WHERE place_id = ANY(%s)", (ids,)).fetchall()
        record = TripRecord(
            city=row["city"],
            start_date=row["start_date"],
            pace=row["pace"],
            hotel_id=row["hotel_id"],
            days=days,
            **row["notes"],
        )
        return record, [Place(**p["data"]) for p in places]

    def get_trip(self, user_id: str, trip_id: UUID):
        with self._session(user_id) as conn:
            return self._read(conn, "trip_id", trip_id)

    def get_shared(self, share_id: str):
        with self._session(share_id=share_id) as conn:
            return self._read(conn, "share_id", share_id)

    def delete_trip(self, user_id: str, trip_id: UUID) -> bool:
        with self._session(user_id) as conn:
            return bool(conn.execute("DELETE FROM trips WHERE trip_id = %s", (trip_id,)).rowcount)

    def share(self, user_id: str, trip_id: UUID) -> str | None:
        with self._session(user_id) as conn:
            row = conn.execute(
                "UPDATE trips SET share_id = coalesce(share_id, %s) WHERE trip_id = %s "
                "RETURNING share_id",
                (secrets.token_urlsafe(12), trip_id),
            ).fetchone()
        return row["share_id"] if row else None
