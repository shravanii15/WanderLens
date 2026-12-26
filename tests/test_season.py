"""Weather is labelled forecast or typical, and holidays carry a source."""

import asyncio
import datetime as dt

import httpx

from wanderlens.places import Place
from wanderlens.planner import build_plan
from wanderlens.season import WeatherService, events_on

NYC = (40.758, -73.9855)
MUMBAI = (18.922, 72.8347)


def table(dates, **fields):
    return {"daily": {"time": dates, **{k: [v] * len(dates) for k, v in fields.items()}}}


def handler(request):
    query = request.url.params
    fields = {"temperature_2m_max": 5.0, "temperature_2m_min": -1.0, "snowfall_sum": 0.0}
    if "forecast_days" in query:
        return httpx.Response(200, json=table(
            ["2027-01-04"], precipitation_sum=8.0, precipitation_probability_max=90, **fields
        ))  # fmt: skip
    first = dt.date.fromisoformat(query["start_date"])
    last = dt.date.fromisoformat(query["end_date"])
    dates = [(first + dt.timedelta(days=i)).isoformat() for i in range((last - first).days + 1)]
    return httpx.Response(200, json=table(dates, precipitation_sum=0.0, **fields))


def ask(start, count, at=NYC, serve=handler):
    service = WeatherService(httpx.AsyncClient(transport=httpx.MockTransport(serve)))
    return asyncio.run(service.days(at, start, count))


def test_forecast_then_typical():
    near, later = ask(dt.date(2027, 1, 4), 2)
    assert near.kind == "forecast" and near.wet and "Rain likely" in near.notes[0]
    assert later.kind == "typical" and not later.wet and later.rain_chance == 0


def test_weather_server_down():
    (day,) = ask(dt.date(2027, 1, 2), 1, serve=lambda _r: httpx.Response(500))
    assert day.kind == "none" and day.high is None and any("Weekend" in n for n in day.notes)


def test_holidays_are_local_and_sourced():
    names = [e.name for e in events_on(dt.date(2027, 1, 1), NYC)]
    assert names == ["New Year's Day"] and events_on(dt.date(2027, 1, 1), MUMBAI) == []
    assert [e.name for e in events_on(dt.date(2027, 10, 29), MUMBAI)] == ["Diwali"]
    assert events_on(dt.date(2027, 10, 29), (51.5, -0.1)) == []
    assert events_on(dt.date(2028, 12, 31), NYC)[0].source.startswith("https://")


def place(n, category):
    return Place(place_id=f"N{n}", name=category, address="", lat=40.77, lon=-73.97 + n / 1000,
                 category=category, source_url="https://www.openstreetmap.org/")  # fmt: skip


def test_outdoor_places_avoid_the_wet_day():
    places = [place(1, "park"), place(2, "museum")]
    for wet_day in (0, 1):
        plan = build_plan(places, dt.date(2027, 1, 4), 2, seconds=1, wet=frozenset({wet_day}))
        assert [s.place.category for s in plan.days[wet_day].stops] == ["museum"]


def test_a_far_hotel_does_not_empty_a_day():
    hotel = Place(place_id="N99", name="Far hotel", address="", lat=40.60, lon=-74.17,
                  category="hotel", source_url="https://www.openstreetmap.org/")  # fmt: skip
    places = [place(n, "museum") for n in range(1, 7)]
    plan = build_plan(places, dt.date(2027, 1, 4), 3, hotel=hotel, seconds=1)
    assert [len(day.stops) for day in plan.days] == [2, 2, 2]
