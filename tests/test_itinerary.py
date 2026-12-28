import datetime as dt

from wanderlens.extract import split_itinerary, time_in
from wanderlens.places import Place
from wanderlens.planner import Event, schedule

TEXT = """My New York Trip
Prepared for Sam

Day 1 - Monday, January 4
9:00 AM - Visit Central Park
12:30 PM Lunch at Katz's Delicatessen
Flight AA 100 arrives 3:00 PM

Day 2
10am - 12pm: Museum of Modern Art
- Brooklyn Bridge
"""


def test_days_keep_their_order_and_lose_the_times():
    days = split_itinerary(TEXT, dt.date(2026, 12, 27))
    assert [d["places"] for d in days] == [
        ["Central Park", "Katz's Delicatessen"],
        ["Museum of Modern Art", "Brooklyn Bridge"],
    ]
    assert days[0]["date"] == dt.date(2027, 1, 4) and days[1]["date"] is None


def test_a_plain_list_is_one_day():
    (day,) = split_itinerary("Central Park\nLevain Bakery", dt.date(2026, 12, 27))
    assert day["places"] == ["Central Park", "Levain Bakery"] and day["title"] == ""


FLIGHTS = """Day 1 - Monday, December 28
Flight AA 2451 PHX to JFK departs 6:05 AM, arrives 1:40 PM
3:30 PM Check in at Pod Hotel
5pm Visit Central Park
Day 2 - Tuesday, December 29
19:45 Dinner at Katz's Delicatessen
"""


def test_flights_are_word_for_word_and_times_are_kept():
    first, second = split_itinerary(FLIGHTS, dt.date(2026, 12, 27))
    assert first["events"] == [
        {"time": "06:05", "text": "Flight AA 2451 PHX to JFK departs 6:05 AM, arrives 1:40 PM"},
        {"time": "15:30", "text": "3:30 PM Check in at Pod Hotel"},
    ]
    assert (first["places"], first["times"]) == (["Central Park"], ["17:00"])
    assert (second["places"], second["times"]) == (["Katz's Delicatessen"], ["19:45"])
    assert "5pm Visit Central Park" in first["written"]


def test_times_are_never_invented():
    assert time_in("Central Park, 12 acres, built 1858") is None
    assert time_in("12:00 am") == "00:00" and time_in("12 p.m.") == "12:00"


def test_a_given_time_is_never_moved():
    spot = Place(
        place_id="N1",
        name="Cafe",
        address="x",
        lat=40.7,
        lon=-74,
        category="cafe",
        opening_hours="Mo-Su 09:00-17:00",
        source_url="https://osm.test",
    )
    event = Event(day=0, time="06:05", text="Flight departs 6:05")
    plan = schedule([[spot]], dt.date(2026, 12, 28), times={"N1": "19:45"}, events=[event])
    stop = plan.days[0].stops[0]
    assert stop.arrive == "19:45" and stop.fixed and "closed" in stop.warning
    assert plan.days[0].events == [event]
