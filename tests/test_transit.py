"""Directions are read correctly, identified, limited, and failures are honest."""

import datetime as dt

import httpx
from fastapi.testclient import TestClient

from wanderlens.api import create_app
from wanderlens.transit import USER_AGENT, TransitService, nearest_weekday

JFK, MIDTOWN = (40.6446, -73.7797), (40.758, -73.9855)


def leg(mode, start, end, origin, destination, **extra):
    return {"mode": mode, "startTime": start, "endTime": end, "duration": 600,
            "from": {"name": origin}, "to": {"name": destination}, **extra}  # fmt: skip


ROUTE = {"itineraries": [{
    "startTime": "2027-01-04T19:00:00Z", "endTime": "2027-01-04T20:00:00Z", "duration": 3600,
    "legs": [
        leg("WALK", "2027-01-04T19:00:00Z", "2027-01-04T19:10:00Z", "START", "Howard Beach"),
        leg("SUBWAY", "2027-01-04T19:10:00Z", "2027-01-04T20:00:00Z", "Howard Beach", "END",
            routeShortName="A", headsign="Inwood", intermediateStops=[{}, {}]),
    ],
}]}  # fmt: skip


def client(handler, limit=600):
    service = TransitService(
        httpx.AsyncClient(base_url="https://transit.test", headers={"User-Agent": USER_AGENT},
                          transport=httpx.MockTransport(handler)),
        daily_limit=limit,
    )  # fmt: skip
    return TestClient(create_app(transit=service))


def ask(app, when="2027-01-04T14:00", start=JFK):
    return app.post("/api/transit", json={"start": start, "end": MIDTOWN, "when": when})


def test_steps_are_in_local_time():
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json=ROUTE)

    journey = ask(client(handler)).json()["journey"]
    assert seen[0].url.params["time"] == "2027-01-04T19:00:00Z"
    assert "github.com" in seen[0].headers["user-agent"]
    assert journey["depart"] == "14:00" and journey["arrive"] == "15:00"
    ride = journey["steps"][1]
    assert (ride["line"], ride["towards"], ride["stops"]) == ("A", "Inwood", 3)
    assert journey["steps"][0]["origin"] == "your start"


def test_daily_limit_and_cache():
    app = client(lambda _r: httpx.Response(200, json=ROUTE), limit=1)
    assert ask(app).status_code == 200 and ask(app).status_code == 200
    assert ask(app, "2027-01-04T15:00").status_code == 502


def test_service_down_and_area_not_covered():
    app = client(lambda _r: httpx.Response(500))
    assert ask(app).status_code == 502
    assert "cover" in ask(app, start=(51.5, -0.1)).json()["detail"]


def test_a_far_date_falls_back_to_the_same_weekday():
    today = dt.date.today()
    later = today + dt.timedelta(days=30)

    def handler(request):
        asked = request.url.params["time"][:10]
        soon = dt.date.fromisoformat(asked) <= today + dt.timedelta(days=8)
        return httpx.Response(200, json=ROUTE if soon else {"itineraries": []})

    journey = ask(client(handler), f"{later.isoformat()}T12:00").json()["journey"]
    used = dt.date.fromisoformat(journey["timetable_of"])
    assert used == nearest_weekday(later, used - dt.timedelta(days=0))
    assert used.weekday() == later.weekday() and used < later
