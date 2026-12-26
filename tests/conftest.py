from pathlib import Path

import pgserver
import psycopg
import pytest
from psycopg.conninfo import make_conninfo

from wanderlens.db.store import TripStore


@pytest.fixture(autouse=True)
def no_real_weather(monkeypatch):
    """Tests never call Open-Meteo: a closed local port fails at once."""
    monkeypatch.setattr("wanderlens.season.FORECAST_URL", "http://127.0.0.1:9/forecast")
    monkeypatch.setattr("wanderlens.season.ARCHIVE_URL", "http://127.0.0.1:9/archive")


@pytest.fixture(autouse=True)
def no_real_timetables(monkeypatch):
    monkeypatch.setattr("wanderlens.transit.BASE_URL", "http://127.0.0.1:9")


@pytest.fixture(scope="session")
def database_url():
    data = Path(".cache/pgtest").resolve()
    data.parent.mkdir(exist_ok=True)  # absent in a fresh checkout
    server = pgserver.get_server(data)
    admin = server.get_uri()
    with psycopg.connect(admin, autocommit=True) as conn:
        # A non-superuser owner, as on a hosted database such as Neon.
        conn.execute("DROP DATABASE IF EXISTS wl_test")
        if not conn.execute("SELECT 1 FROM pg_roles WHERE rolname = 'wl_owner'").fetchone():
            conn.execute("CREATE ROLE wl_owner LOGIN CREATEROLE PASSWORD 'test'")
        conn.execute("CREATE DATABASE wl_test OWNER wl_owner")
        conn.execute("DROP ROLE IF EXISTS wanderlens_app")
    yield make_conninfo(admin, user="wl_owner", password="test", dbname="wl_test")
    server.cleanup()


@pytest.fixture(scope="session")
def store(database_url):
    TripStore(database_url).close()  # applying the schema twice must be safe
    trip_store = TripStore(database_url)
    yield trip_store
    trip_store.close()
