"""Fares must follow the official rules, and nothing is priced outside them."""

import httpx
from fastapi.testclient import TestClient

from wanderlens import fares
from wanderlens.api import create_app
from wanderlens.roads import RoadService

TIMES_SQUARE = (40.7580, -73.9855)
MET = (40.7794, -73.9632)
WILLIAMSBURG = (40.7140, -73.9610)
INWOOD = (40.8677, -73.9212)
JFK = (40.6446, -73.7797)
EWR = (40.6895, -74.1745)
JERSEY_CITY = (40.7178, -74.0431)
MUMBAI = (18.9220, 72.8347)
TUESDAY, SATURDAY = 1, 5


def test_areas():
    assert fares.in_nyc(TIMES_SQUARE) and fares.in_nyc(WILLIAMSBURG) and fares.in_nyc(JFK)
    assert not fares.in_nyc(JERSEY_CITY) and not fares.in_nyc(MUMBAI)
    assert fares.in_manhattan(INWOOD) and not fares.in_manhattan(WILLIAMSBURG)
    assert fares.inside(MET, fares.SOUTH_OF_96TH) and not fares.inside(MET, fares.SOUTH_OF_60TH)


def test_metered_taxi_adds_every_surcharge():
    # 1 mile: $3 + 5 x 70c = 6.50, plus 0.50 + 1.00 + 2.50 + 0.75 congestion
    ride = fares.taxi(TIMES_SQUARE, MET, 1.609344, 10, 12, TUESDAY)
    assert ride.price == "$11.25 – $14.75"
    assert fares.taxi(TIMES_SQUARE, MET, 1.609344, 10, 17, TUESDAY).price.startswith("$13.75")
    assert fares.taxi(TIMES_SQUARE, MET, 1.609344, 10, 17, SATURDAY).price.startswith("$11.25")
    assert fares.taxi(TIMES_SQUARE, MET, 1.609344, 10, 23, SATURDAY).price.startswith("$12.25")


def test_jfk_flat_fare():
    assert fares.taxi(TIMES_SQUARE, JFK, 28, 40, 12, TUESDAY).price == "$74.75"
    # pickup at the airport adds the $2 access fee; rush hour adds $5
    assert fares.taxi(JFK, TIMES_SQUARE, 28, 40, 17, TUESDAY).price == "$81.75"
    assert "–" in fares.taxi(WILLIAMSBURG, JFK, 22, 35, 12, TUESDAY).price


def test_options_by_place():
    city, found = fares.options(TIMES_SQUARE, JFK, 28, 40, 12, TUESDAY)
    assert city == "New York" and [o.mode for o in found] == ["transit", "taxi"]
    assert found[0].price == "$11.75"
    city, found = fares.options(EWR, TIMES_SQUARE, 26, 35, 12, TUESDAY)
    assert [o.mode for o in found] == ["transit"] and found[0].price == "$17.25"
    city, found = fares.options(MUMBAI, (18.9398, 72.8355), 2.5, 9, 12, TUESDAY)
    assert city is None and all(o.price in (None, "Free") for o in found)


def client_for(handler):
    roads = RoadService(
        httpx.AsyncClient(base_url="https://roads.test", transport=httpx.MockTransport(handler)),
        min_interval=0,
    )
    return TestClient(create_app(roads=roads))


BODY = {"start": TIMES_SQUARE, "end": MET, "when": "2026-12-29T12:00"}


def test_route_uses_road_distance():
    def handler(_request):
        return httpx.Response(200, json={"routes": [{"distance": 3218.688, "duration": 600}]})

    out = client_for(handler).post("/api/route", json=BODY).json()
    assert out["from_roads"] and out["km"] == 3.2 and out["city"] == "New York"
    assert all(o["source"] for o in out["options"] if o["mode"] != "walk")


def test_route_falls_back_when_the_road_server_is_down():
    out = client_for(lambda _r: httpx.Response(502)).post("/api/route", json=BODY).json()
    assert not out["from_roads"] and out["options"]


def test_route_rejects_bad_coordinates():
    body = {**BODY, "start": [200, 0]}
    assert (
        client_for(lambda _r: httpx.Response(502)).post("/api/route", json=body).status_code == 422
    )
