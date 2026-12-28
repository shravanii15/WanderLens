import datetime as dt

from wanderlens.agenda import Item, read_agenda
from wanderlens.places import Place
from wanderlens.planner import follow_agenda

TEXT = (
    "A Test Trip\nJanuary 4, 2027 to January 5, 2027\nMon 4 Parks\tTue 5 Museums\n"
    "9:00 AM Central Park\t10:00 AM MoMA\nA Test Trip\t1 / 3\f"
    "Parks and lunch\nMon 4\tCloudy\nWear gloves.\n"
    "9:00 AM\tCentral Park\nto 10:00 AM\nCheck-in opens at\n3:00 PM. Save the password.\n"
    "Central Park, New York · Map · Website\n→ Walk about 10 minutes south.\n"
    "12:00 PM\tKatz's Delicatessen\nto 1:00 PM\n205 E Houston St, New York · Map\n"
    "→ F train uptown, then walk two blocks using the stairs on the\nnorth side.\n"
    "A Test Trip\t2 / 3\f"
    "Museums\nTue 5\n11:00 PM\tLate show\nto 12:30 AM\nBring ID.\nA Test Trip\t3 / 3\f"
    "Checklists\nTickets\nWarm coat\nPower bank\nPhoto ID"
)


def test_a_written_itinerary_keeps_every_entry_and_its_words():
    agenda = read_agenda(TEXT, dt.date(2026, 12, 27))
    assert agenda.start_date == dt.date(2027, 1, 4)
    assert [(i.day, i.time, i.end, i.title) for i in agenda.items] == [
        (0, "09:00", "10:00", "Central Park"),
        (0, "12:00", "13:00", "Katz's Delicatessen"),
        (1, "23:00", "00:30", "Late show"),
    ]
    park, lunch, _ = agenda.items
    assert park.details == "Check-in opens at\n3:00 PM. Save the password."
    assert (park.where, park.then) == ("Central Park, New York", "Walk about 10 minutes south.")
    assert lunch.then.endswith("on the north side.")
    assert agenda.about[0] == "Parks and lunch\nMon 4 Cloudy\nWear gloves."
    assert [e.title for e in agenda.extras] == ["Checklists"]


def test_a_plain_list_is_left_to_the_simple_reader():
    assert read_agenda("Day 1\n9:00 AM Central Park", dt.date(2026, 12, 27)) is None


def test_times_are_put_in_order_and_clashes_said_not_fixed():
    park = Place(
        place_id="N1",
        name="Park",
        address="a",
        lat=40.78,
        lon=-73.96,
        source_url="u",
        confidence=1,
        category="park",
    )
    items = [
        Item(day=0, time="00:30", title="Home"),
        Item(day=0, time="09:30", end="10:00", title="Coffee"),
        Item(day=0, time="09:00", end="10:00", title="Walk", place_id="N1"),
    ]
    ordered, plan = follow_agenda(items, dt.date(2027, 1, 4), 2, {"N1": park})
    assert [i.title for i in ordered] == ["Walk", "Coffee", "Home"]
    assert ordered[1].warning == "Overlaps with Walk" and ordered[1].time == "09:30"
    assert [s.arrive for s in plan.days[0].stops] == ["09:00"] and not plan.days[1].stops


def test_a_font_with_its_own_colon_and_arrow_is_still_read():
    own = TEXT.replace(":00", "\ue09200").replace(":30", "\ue09230").replace("\u2192", "\ue1d7")
    assert read_agenda(own, dt.date(2026, 12, 27)) == read_agenda(TEXT, dt.date(2026, 12, 27))
