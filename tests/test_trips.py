"""Run against a real Postgres that pgserver starts inside .cache."""

import datetime as dt
from pathlib import Path

import httpx
import pgserver
import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.conninfo import make_conninfo
from test_core import MONDAY, osm, place

from wanderlens.api import create_app
from wanderlens.db.store import TripStore
from wanderlens.places import PlaceService
from wanderlens.planner import schedule

ALICE = {"X-Device-Key": "a" * 40}
BOB = {"X-Device-Key": "b" * 40}
TRIP = {"city": "New York", "start_date": "2027-01-04", "days": [["N1", "N2"], []]}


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


@pytest.fixture
def client(store):
    def handler(request):
        ids = request.url.params.get("osm_ids", "").split(",")
        return httpx.Response(200, json=[osm(int(i[1:]), f"Cafe {i}") for i in ids if i != "N99"])

    fake = httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="https://osm.test")
    return TestClient(create_app(PlaceService(fake, min_interval=0, store=store), store))


def test_save_reload_update_delete(client):
    trip_id = client.post("/api/trips", json=TRIP, headers=ALICE).json()["trip_id"]
    loaded = client.get(f"/api/trips/{trip_id}", headers=ALICE).json()
    assert [s["place"]["place_id"] for s in loaded["plan"]["days"][0]["stops"]] == ["N1", "N2"]
    assert client.get("/api/trips", headers=ALICE).json()[0]["stops"] == 2

    moved = {**TRIP, "days": [["N2"], ["N1"]]}
    assert client.put(f"/api/trips/{trip_id}", json=moved, headers=ALICE).status_code == 200
    loaded = client.get(f"/api/trips/{trip_id}", headers=ALICE).json()
    assert loaded["trip"]["days"] == [["N2"], ["N1"]]

    assert client.delete(f"/api/trips/{trip_id}", headers=ALICE).status_code == 204
    assert client.get(f"/api/trips/{trip_id}", headers=ALICE).status_code == 404


def test_users_cannot_touch_each_others_trips(client):
    trip_id = client.post("/api/trips", json=TRIP, headers=ALICE).json()["trip_id"]
    url = f"/api/trips/{trip_id}"
    assert client.get(url, headers=BOB).status_code == 404
    assert client.put(url, json=TRIP, headers=BOB).status_code == 404
    assert client.delete(url, headers=BOB).status_code == 404
    assert client.post(f"{url}/share", headers=BOB).status_code == 404
    assert client.get("/api/trips", headers=BOB).json() == []
    assert client.get(url, headers=ALICE).status_code == 200


def test_row_level_security_holds_without_a_where_clause(client, store):
    client.post("/api/trips", json=TRIP, headers=ALICE)
    with store._session("someone-else") as conn:
        assert conn.execute("SELECT * FROM trips").fetchall() == []
        assert conn.execute("SELECT * FROM plan_stops").fetchall() == []


def test_share_link_is_read_only_and_needs_no_key(client):
    trip_id = client.post("/api/trips", json=TRIP, headers=ALICE).json()["trip_id"]
    share_id = client.post(f"/api/trips/{trip_id}/share", headers=ALICE).json()["share_id"]
    again = client.post(f"/api/trips/{trip_id}/share", headers=ALICE).json()["share_id"]
    assert share_id == again
    assert client.get(f"/api/shared/{share_id}").json()["trip"]["city"] == "New York"
    assert client.get("/api/shared/" + "x" * 16).status_code == 404


def test_unknown_ids_are_not_saved(client):
    body = {**TRIP, "days": [["N99"]]}
    assert client.post("/api/trips", json=body, headers=ALICE).status_code == 422


def test_without_a_database_planning_still_works(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    client = TestClient(create_app(PlaceService(min_interval=0)))
    assert client.get("/api/config").json() == {"saving": False}
    assert client.get("/api/trips", headers=ALICE).status_code == 503


def test_reordered_days_keep_order_and_warn_about_clashes():
    evening = place(1, "Evening", hours="Mo-Su 18:00-23:00")
    morning = place(2, "Morning", hours="Mo-Su 08:00-12:00")
    stops = schedule([[evening, morning]], MONDAY).days[0].stops
    assert [s.place.name for s in stops] == ["Evening", "Morning"]
    assert stops[0].arrive == "18:00" and stops[0].warning is None
    assert stops[1].warning == "Closed at this time"
    assert schedule([[morning]], MONDAY + dt.timedelta(1)).days[0].stops[0].warning is None
