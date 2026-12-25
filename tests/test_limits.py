import json
from pathlib import Path
from urllib.parse import urlparse

from fastapi.testclient import TestClient

from wanderlens.api import create_app
from wanderlens.limits import RateLimiter

STATIC = Path(__file__).parents[1] / "src" / "wanderlens" / "static"


def test_limit_resets_after_the_window():
    now = [0.0]
    limiter = RateLimiter(window=60, clock=lambda: now[0])
    assert [limiter.allow("a", 2) for _ in range(3)] == [True, True, False]
    assert limiter.allow("b", 2)
    now[0] = 61
    assert limiter.allow("a", 2)


def test_too_many_requests_are_refused_and_pages_have_security_headers():
    client = TestClient(create_app())
    codes = [client.post("/api/mentions", json={"text": "x"}).status_code for _ in range(181)]
    assert codes[-2:] == [200, 429]
    assert client.get("/api/health").status_code == 200
    assert client.get("/").headers["x-content-type-options"] == "nosniff"


def test_every_suggested_photo_has_credit_and_source():
    data = json.loads((STATIC / "ideas.json").read_text(encoding="utf-8"))
    places = [p for city in data["cities"].values() for p in city] + data["themes"]
    for place in places:
        photo = place["photo"]
        assert photo["credit"]
        host = urlparse(photo["url"]).hostname
        assert photo["url"].startswith("https://") and host.endswith(".wikimedia.org")
        assert photo["source"].startswith("https://commons.wikimedia.org/")
