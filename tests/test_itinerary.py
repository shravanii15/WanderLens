import datetime as dt

from wanderlens.extract import split_itinerary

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
