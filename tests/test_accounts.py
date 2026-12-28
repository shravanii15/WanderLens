"""Accounts, against the same real Postgres as the trip tests."""

import uuid

import jwt
from fastapi.testclient import TestClient
from test_trips import TRIP
from test_trips import client as trip_client  # noqa: F401

from wanderlens.account import Accounts
from wanderlens.api import create_app
from wanderlens.db.accounts import AccountStore

PHONE = {"X-Device-Key": "p" * 40}
OTHER = {"X-Device-Key": "q" * 40}


def email() -> str:
    return f"{uuid.uuid4().hex}@example.com"


def sign_up(client, address, password="correct horse", headers=PHONE):
    body = {"email": address, "password": password, "name": "Sam"}
    return client.post("/api/account/register", json=body, headers=headers)


def second(client) -> TestClient:
    return TestClient(client.app)


def test_trips_follow_the_account_to_another_phone(trip_client):  # noqa: F811
    trip_client.post("/api/trips", json=TRIP, headers=PHONE)
    address = email()
    reply = sign_up(trip_client, address)
    assert reply.status_code == 200 and reply.json()["recovery_code"]
    assert "httponly" in reply.headers["set-cookie"].lower()
    assert len(trip_client.get("/api/trips", headers=PHONE).json()) == 1

    other = second(trip_client)
    assert other.get("/api/trips", headers=OTHER).json() == []
    body = {"email": address.upper(), "password": "correct horse"}
    assert other.post("/api/account/login", json=body, headers=OTHER).status_code == 200
    assert len(other.get("/api/trips", headers=OTHER).json()) == 1

    # signed out, the phone no longer shows the account's trips
    trip_client.post("/api/account/logout")
    assert trip_client.get("/api/trips", headers=PHONE).json() == []


def test_wrong_password_and_guessing_limit(trip_client):  # noqa: F811
    address = email()
    sign_up(trip_client, address)
    assert sign_up(second(trip_client), address).status_code == 409
    body = {"email": address, "password": "wrong"}
    codes = [
        second(trip_client).post("/api/account/login", json=body, headers=OTHER).status_code
        for _ in range(10)
    ]
    assert codes[0] == 401 and codes[-1] == 429


def test_recovery_code_resets_once_and_ends_old_sessions(trip_client):  # noqa: F811
    address = email()
    code = sign_up(trip_client, address).json()["recovery_code"]
    body = {"email": address, "code": code.lower(), "password": "a new password"}
    other = second(trip_client)
    assert other.post("/api/account/reset", json=body, headers=OTHER).status_code == 200
    assert trip_client.get("/api/account").json()["account"] is None
    assert other.post("/api/account/reset", json=body, headers=OTHER).status_code == 401


def test_settings_password_and_delete(trip_client):  # noqa: F811
    assert trip_client.patch("/api/account", json={"name": "x"}).status_code == 401
    address = email()
    sign_up(trip_client, address)
    spots = {"wanderlens-spots": "{}"}
    assert trip_client.patch("/api/account", json={"data": spots}).status_code == 204
    assert trip_client.get("/api/account").json()["account"]["data"] == spots
    too_big = {"data": {"k": "x" * 60_000}}
    assert trip_client.patch("/api/account", json=too_big).status_code == 422

    bad = {"current": "nope", "password": "another one"}
    assert trip_client.post("/api/account/password", json=bad).status_code == 401
    trip_client.post("/api/trips", json=TRIP, headers=PHONE)
    assert trip_client.delete("/api/account").status_code == 204
    assert trip_client.get("/api/account").json()["account"] is None
    body = {"email": address, "password": "correct horse"}
    assert trip_client.post("/api/account/login", json=body, headers=PHONE).status_code == 401


def test_google_takes_over_an_unproven_password(store, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client")
    address = email()

    def verify(credential, client_id):
        if not credential.startswith("good"):
            raise jwt.InvalidTokenError("bad")
        return {"sub": address, "email": address, "given_name": "Real"}

    people = Accounts(AccountStore(store.pool), verify_google=verify)
    app = create_app(store=store, accounts=people)
    squatter, owner = TestClient(app), TestClient(app)
    sign_up(squatter, address, headers=OTHER)
    bad = {"credential": "forged" * 5}
    assert owner.post("/api/account/google", json=bad, headers=PHONE).status_code == 401
    good = {"credential": "good" * 8}
    reply = owner.post("/api/account/google", json=good, headers=PHONE)
    assert reply.json()["account"]["has_password"] is False
    assert squatter.get("/api/account").json()["account"] is None
    body = {"email": address, "password": "correct horse"}
    assert squatter.post("/api/account/login", json=body, headers=OTHER).status_code == 401


def test_itinerary_times_and_flights_are_saved(trip_client):  # noqa: F811
    headers = {"X-Device-Key": "t" * 40}
    event = {"day": 0, "time": "06:05", "text": "Flight AA 2451 departs 6:05 AM"}
    body = {**TRIP, "times": {"N1": "15:00"}, "events": [event]}
    trip_id = trip_client.post("/api/trips", json=body, headers=headers).json()["trip_id"]
    out = trip_client.get(f"/api/trips/{trip_id}", headers=headers).json()
    assert out["plan"]["days"][0]["stops"][0]["arrive"] == "15:00"
    assert out["plan"]["days"][0]["events"] == [event] and out["trip"]["times"] == {"N1": "15:00"}
