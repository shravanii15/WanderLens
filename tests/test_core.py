import datetime as dt

import httpx
import pytest
from fastapi.testclient import TestClient

from wanderlens.api import create_app
from wanderlens.extract import extract_mentions, is_link_only
from wanderlens.places import Place, PlaceService, parse_place, similarity
from wanderlens.planner import build_plan, open_windows

MONDAY = dt.date(2027, 1, 4)


def place(number, name="Spot", lat=40.75, lon=-73.99, hours=None, category="attraction"):
    return Place(
        place_id=f"N{number}",
        name=name,
        address=f"{name}, New York",
        lat=lat,
        lon=lon,
        category=category,
        opening_hours=hours,
        source_url=f"https://www.openstreetmap.org/node/{number}",
    )


def osm(number, name, **extratags):
    return {
        "osm_type": "node",
        "osm_id": number,
        "name": name,
        "lat": "40.75",
        "lon": "-73.99",
        "display_name": f"{name}, New York",
        "type": "cafe",
        "extratags": extratags,
    }


def test_extracts_pins_bullets_and_inline_mentions():
    text = (
        "Save this!\n📍 Joe's Pizza - Carmine St\n2. Levain Bakery (get the cookie)\n"
        "We had brunch at Jack's Wife Freda and loved it\n#nyc https://example.com/x"
    )
    assert extract_mentions(text) == ["Joe's Pizza", "Levain Bakery", "Jack's Wife Freda"]


def test_extracts_bullets_misread_by_ocr():
    text = "+ Central Park\n* Levain Bakery\ne Grand Central Terminal\n"
    assert extract_mentions(text) == ["Central Park", "Levain Bakery", "Grand Central Terminal"]


def test_link_only_input_is_recognised():
    assert is_link_only(" https://www.instagram.com/reel/abc/ ")
    assert not is_link_only("Katz's Deli https://example.com")


def test_similarity():
    assert similarity("Katz's Deli", "Katz's Delicatessen") > 0.6
    assert similarity("Levain", "Levain Bakery") >= 0.85
    assert similarity("Levain Bakery", "Times Square") < 0.6


def test_parse_place_rejects_unsafe_website_and_unknown_type():
    assert parse_place(osm(1, "A", website="javascript:alert(1)")).website is None
    assert parse_place({"osm_type": "x", "osm_id": 1}) is None


def test_open_windows():
    assert open_windows("Mo-Fr 10:00-18:00", MONDAY) == [(600, 1080)]
    assert open_windows("Tu-Su 10:00-18:00", MONDAY) == []
    assert open_windows(None, MONDAY) is None
    assert open_windows("whenever we like", MONDAY) is None


def test_plan_respects_closed_day():
    museum = place(1, "Museum", hours="Tu-Su 10:00-18:00", category="museum")
    plan = build_plan([museum], MONDAY, days=2, seconds=1)
    assert plan.days[0].stops == []
    assert plan.days[1].stops[0].place.name == "Museum"


def test_plan_respects_opening_time_and_reports_closed_places():
    late = place(1, "Late bar", hours="Mo-Su 17:00-23:00")
    night = place(2, "Night only", hours="Mo-Su 23:00-02:00")
    plan = build_plan([late, night], MONDAY, days=1, seconds=1)
    assert plan.days[0].stops[0].arrive >= "17:00"
    assert [s.place.name for s in plan.skipped] == ["Night only"]
    assert "Closed" in plan.skipped[0].reason


def test_plan_visits_each_place_once_and_drops_what_does_not_fit():
    places = [place(i, f"Museum {i}", category="museum") for i in range(1, 9)]
    plan = build_plan(places, MONDAY, days=2, pace="relaxed", seconds=1)
    visited = [s.place.place_id for d in plan.days for s in d.stops]
    assert len(visited) == len(set(visited))
    assert len(visited) + len(plan.skipped) == 8
    assert plan.skipped
    assert all(s.leave <= "18:00" for d in plan.days for s in d.stops)


def test_plan_groups_nearby_places_on_the_same_day():
    south = [place(i, f"S{i}", lat=40.70 + i / 1000, category="museum") for i in (1, 2, 3)]
    north = [place(i, f"N{i}", lat=40.85 + i / 1000, category="museum") for i in (4, 5, 6)]
    mixed = [south[0], north[0], south[1], north[1], south[2], north[2]]
    plan = build_plan(mixed, MONDAY, days=2, seconds=2)
    groups = {frozenset(s.place.name[0] for s in d.stops) for d in plan.days}
    assert groups == {frozenset("S"), frozenset("N")}


def test_plan_spreads_stops_evenly_and_keeps_neighbours_together():
    spots = [(40.700, 1), (40.701, 2), (40.770, 3), (40.771, 4), (40.850, 5), (40.851, 6)]
    places = [place(n, f"P{n}", lat=lat) for lat, n in spots]
    plan = build_plan(places, MONDAY, days=3, seconds=2)
    groups = {frozenset(s.place.name for s in d.stops) for d in plan.days}
    assert groups == {frozenset({"P1", "P2"}), frozenset({"P3", "P4"}), frozenset({"P5", "P6"})}


def test_match_uses_alternate_names():
    item = {**osm(3, "MoMA"), "namedetails": {"alt_name": "Museum of Modern Art"}}
    fake = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda r: httpx.Response(200, json=[item])),
        base_url="https://osm.test",
    )
    client = TestClient(create_app(PlaceService(fake, min_interval=0)))
    found = client.post("/api/places/search", json={"query": "Museum of Modern Art"}).json()
    assert found[0]["confidence"] == 1.0


@pytest.fixture
def client():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.path == "/search":
            return httpx.Response(200, json=[osm(7, "Levain Bakery", opening_hours="24/7")])
        ids = request.url.params["osm_ids"]
        return httpx.Response(200, json=[osm(7, "Levain Bakery")] if "N7" in ids else [])

    fake = httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="https://osm.test")
    test_client = TestClient(create_app(PlaceService(fake, min_interval=0)))
    test_client.calls = calls
    return test_client


def test_search_is_cached_and_cites_a_source(client):
    for _ in range(2):
        found = client.post("/api/places/search", json={"query": "Levain", "city": "New York"})
    assert found.json()[0]["source_url"] == "https://www.openstreetmap.org/node/7"
    assert len(client.calls) == 1


def test_plan_accepts_only_real_ids(client):
    body = {"place_ids": ["N7"], "start_date": "2027-01-04", "days": 1}
    assert client.post("/api/plan", json=body).json()["days"][0]["stops"][0]["place"]["name"]
    for bad in ("N999", "made-up"):
        response = client.post("/api/plan", json={**body, "place_ids": [bad]})
        assert response.status_code == 422


def test_upstream_failure_is_reported():
    fake = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda r: httpx.Response(429)), base_url="https://osm.test"
    )
    client = TestClient(create_app(PlaceService(fake, min_interval=0)))
    assert client.post("/api/places/search", json={"query": "Levain"}).status_code == 502


def test_shell_is_served(client):
    for path in ("/", "/sw.js", "/static/plan.js", "/static/manifest.webmanifest", "/api/health"):
        assert client.get(path).status_code == 200


def test_only_a_valid_wikidata_id_is_kept_for_photos():
    item = {"osm_type": "way", "osm_id": 1, "display_name": "A, B", "lat": "1", "lon": "2"}
    good = parse_place({**item, "extratags": {"wikidata": "Q160236"}})
    bad = parse_place({**item, "extratags": {"wikidata": "javascript:alert(1)"}})
    assert (good.wikidata, bad.wikidata) == ("Q160236", None)
