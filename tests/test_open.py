import datetime as dt

from fastapi.testclient import TestClient

from wanderlens.api import create_app
from wanderlens.planner import open_now

NOON = dt.datetime(2027, 1, 4, 12, 0)


def test_open_closed_and_unknown():
    assert open_now("Mo-Su 11:00-22:00", NOON).text == "Open until 22:00"
    assert open_now("Mo-Su 17:00-22:00", NOON).text == "Closed, opens 17:00"
    assert open_now("Mo-Su 06:00-09:00", NOON).text == "Closed for today"
    assert open_now("24/7", NOON).text == "Open until late"
    assert open_now("whenever", NOON).open is None and open_now("", NOON).open is None


def test_the_endpoint_answers_in_order():
    body = {"hours": ["24/7", ""], "at": "2027-01-04T12:00"}
    reply = TestClient(create_app()).post("/api/open", json=body).json()
    assert [r["open"] for r in reply] == [True, None]
