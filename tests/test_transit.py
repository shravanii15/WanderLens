"""Directions are read correctly, identified, limited, and failures are honest."""

import datetime as dt
import itertools

import httpx
from fastapi.testclient import TestClient

from wanderlens.api import create_app
from wanderlens.transit import (
    USER_AGENT,
    TransitService,
    decode_line,
    nearest_weekday,
    turns_in,
    zone_for,
)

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


# Google's published example of the encoding
LINE = "_p~iF~ps|U_ulLnnqC_mqNvxq`@"


def test_route_lines_are_decoded():
    assert decode_line(LINE, 5) == [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]


def test_walk_returns_the_line():
    shape = {"points": LINE, "precision": 5}
    data = {"direct": [{"legs": [{"legGeometry": shape, "distance": 420.4, "duration": 360}]}]}
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json=data)

    out = client(handler).post("/api/walk", json={"start": JFK, "end": MIDTOWN}).json()["walk"]
    assert seen[0].url.params["directModes"] == "WALK"
    assert out["metres"] == 420 and out["minutes"] == 6 and len(out["points"]) == 3


def test_turns_come_from_the_shape_of_the_route():
    # north 100 m, then east 100 m, then north again
    step = 0.0009
    line = [
        (40.0, -74.0),
        (40.0 + step, -74.0),
        (40.0 + step, -74.0 + step),
        (40.0 + 2 * step, -74.0 + step),
    ]
    assert [t.direction for t in turns_in(line)] == ["RIGHT", "LEFT"]
    assert turns_in([(40.0, -74.0), (40.0 + step, -74.0), (40.0 + 2 * step, -74.0)]) == []


def test_a_small_jog_is_not_a_turn():
    # north, a few metres east, then north again
    line = [(40.0, -74.0), (40.0009, -74.0), (40.0009, -73.99984), (40.0018, -73.99984)]
    assert turns_in(line) == []
    # real routes put several points around each corner
    dense = []
    for (a, b), (c, d) in itertools.pairwise(line):
        dense += [(a + (c - a) * k / 30, b + (d - b) * k / 30) for k in range(30)]
    assert turns_in([*dense, line[-1]]) == []


def test_phone_zone_only_counts_inside_the_us():
    tempe, paris = (33.42, -111.94), (48.86, 2.35)
    assert str(zone_for(tempe, "America/Phoenix")) == "America/Phoenix"
    assert zone_for(tempe, "America/Nowhere") is None
    assert zone_for(tempe) is None
    assert zone_for(paris, "America/Phoenix") is None
