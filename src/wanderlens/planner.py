"""Choose days and visiting order with OR-Tools.

Each (place, day) pair is its own node, so opening hours can differ by weekday.
Travel times and visit lengths are estimates and are labelled as such.
"""

import datetime as dt
import math

from opening_hours import OpeningHours
from ortools.constraint_solver import pywrapcp, routing_enums_pb2
from pydantic import BaseModel, Field

from wanderlens.agenda import Item
from wanderlens.places import Place

PACE = {"relaxed": (600, 1080), "balanced": (570, 1170), "packed": (540, 1260)}
VISIT_MINUTES = {
    "museum": 150,
    "gallery": 90,
    "park": 90,
    "zoo": 180,
    "aquarium": 120,
    "restaurant": 75,
    "cafe": 45,
    "bakery": 30,
    "fast_food": 30,
    "bar": 60,
    "pub": 60,
    "attraction": 75,
    "viewpoint": 45,
    "market": 60,
    "marketplace": 60,
    "theatre": 150,
}
DEFAULT_VISIT = 60
OUTDOOR = {"park", "garden", "viewpoint", "zoo", "beach", "bridge", "marketplace"}
# cost, in travel minutes, of putting an outdoor place on a wet day
WET_DAY_PENALTY = 90
SKIP_PENALTY = 100_000
# cost, in travel minutes, of each stop above an even share of the trip
CROWDED_DAY_PENALTY = 45


class Stop(BaseModel):
    place: Place
    arrive: str
    leave: str
    travel_minutes: int
    travel_mode: str | None
    hours_note: str
    warning: str | None = None
    # the time came from the traveller's own itinerary
    fixed: bool = False


class Event(BaseModel):
    """A flight, train or check-in, word for word from the itinerary."""

    day: int = Field(ge=0, le=6)
    time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    text: str = Field(max_length=200)


class Day(BaseModel):
    date: dt.date
    stops: list[Stop]
    events: list[Event] = []


class Skipped(BaseModel):
    place: Place
    reason: str


class Plan(BaseModel):
    days: list[Day]
    skipped: list[Skipped]


def travel(a: tuple[float, float], b: tuple[float, float]) -> tuple[int, str]:
    """Estimated minutes: straight line plus 30% detour; walk when short, else transit."""
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    km = 2 * 6371 * math.asin(math.sqrt(h)) * 1.3
    if km <= 1.6:
        return math.ceil(km / 4.8 * 60), "walk"
    # long trips use express lines and trains, so only the first part moves at city speed
    return math.ceil(8 + min(km, 8) / 16 * 60 + max(km - 8, 0) / 30 * 60), "transit or taxi"


def open_windows(hours: str | None, date: dt.date) -> list[tuple[int, int]] | None:
    """Open intervals in minutes after midnight; None when hours are unknown."""
    if not hours:
        return None
    start = dt.datetime.combine(date, dt.time())
    end = start + dt.timedelta(days=1)
    try:
        intervals = list(OpeningHours(hours).intervals(start, end))
    except Exception:  # noqa: BLE001 - unreadable tag: treat as unknown, never guess
        return None
    windows = []
    for begin, finish, state, _comment in intervals:
        state_name = str(state).lower()
        if "unknown" in state_name:
            return None
        if "open" in state_name:
            windows.append(
                (
                    int((max(begin, start) - start).total_seconds() // 60),
                    int((min(finish, end) - start).total_seconds() // 60),
                )
            )
    return windows


def build_plan(
    places: list[Place],
    start_date: dt.date,
    days: int,
    pace: str = "balanced",
    hotel: Place | None = None,
    seconds: int = 2,
    wet: frozenset[int] = frozenset(),
) -> Plan:
    day_start, day_end = PACE[pace]
    dates = [start_date + dt.timedelta(days=i) for i in range(days)]

    # One node per place and distinct opening window, allowed on every day that shares it.
    # Node 0 is the depot: the hotel, or a free start and end when there is none.
    options: dict[tuple[int, int, int, str], list[int]] = {}
    for p, place in enumerate(places):
        visit = VISIT_MINUTES.get(place.category, DEFAULT_VISIT)
        for d, date in enumerate(dates):
            windows = open_windows(place.opening_hours, date)
            if windows is None:
                options.setdefault(
                    (p, day_start, day_end - visit, "Hours not verified"), []
                ).append(d)
                continue
            for opens, closes in windows:
                lo, hi = max(opens, day_start), min(closes, day_end) - visit
                if lo <= hi:
                    note = f"Open {_clock(opens)}–{_clock(closes)} (OpenStreetMap)"
                    options.setdefault((p, lo, hi, note), []).append(d)
    nodes = [
        None,
        *((p, days_open, lo, hi, note) for (p, lo, hi, note), days_open in options.items()),
    ]

    def coords(i: int):
        if nodes[i] is None:
            return (hotel.lat, hotel.lon) if hotel else None
        place = places[nodes[i][0]]
        return place.lat, place.lon

    def leg(i: int, j: int) -> tuple[int, str | None]:
        a, b = coords(i), coords(j)
        return travel(a, b) if a and b else (0, None)

    def visit_of(i: int) -> int:
        if nodes[i] is None:
            return 0
        return VISIT_MINUTES.get(places[nodes[i][0]].category, DEFAULT_VISIT)

    manager = pywrapcp.RoutingIndexManager(len(nodes), days, 0)
    routing = pywrapcp.RoutingModel(manager)

    def travel_cost(i, j):
        return leg(manager.IndexToNode(i), manager.IndexToNode(j))[0]

    def elapsed(i, j):
        return visit_of(manager.IndexToNode(i)) + travel_cost(i, j)

    def cost_on(day):
        def cost(i, j):
            node = nodes[manager.IndexToNode(j)]
            outdoors = node and places[node[0]].category in OUTDOOR
            return travel_cost(i, j) + (WET_DAY_PENALTY if outdoors and day in wet else 0)

        return cost

    for d in range(days):
        routing.SetArcCostEvaluatorOfVehicle(routing.RegisterTransitCallback(cost_on(d)), d)
    routing.AddDimension(routing.RegisterTransitCallback(elapsed), 1440, 1440, False, "Time")
    time = routing.GetDimensionOrDie("Time")
    for d in range(days):
        time.CumulVar(routing.Start(d)).SetRange(day_start, day_end)
        time.CumulVar(routing.End(d)).SetRange(day_start, day_end)

    # without this, one-stop days look cheapest because they need no travel
    routing.AddDimension(
        routing.RegisterUnaryTransitCallback(lambda i: int(manager.IndexToNode(i) != 0)),
        0,
        len(places),
        True,
        "Stops",
    )
    stop_count = routing.GetDimensionOrDie("Stops")
    share = math.ceil(len(places) / days)
    # a far-off hotel makes every extra day out look costly, so crowding has to cost as much
    round_trips = [leg(0, n)[0] + leg(n, 0)[0] for n in range(1, len(nodes))]
    crowded = CROWDED_DAY_PENALTY + (sum(round_trips) // len(round_trips) if round_trips else 0)
    for d in range(days):
        stop_count.SetCumulVarSoftUpperBound(routing.End(d), share, crowded)

    copies: dict[int, list[int]] = {}
    for n, node in enumerate(nodes[1:], start=1):
        p, days_open, lo, hi, _ = node
        index = manager.NodeToIndex(n)
        time.CumulVar(index).SetRange(lo, hi)
        routing.VehicleVar(index).SetValues([-1, *days_open])
        copies.setdefault(p, []).append(index)
    for indices in copies.values():
        routing.AddDisjunction(indices, SKIP_PENALTY, 1)

    params = pywrapcp.DefaultRoutingSearchParameters()
    params.first_solution_strategy = (
        routing_enums_pb2.FirstSolutionStrategy.PARALLEL_CHEAPEST_INSERTION
    )
    params.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    )
    params.time_limit.seconds = seconds
    solution = routing.SolveWithParameters(params)

    planned: set[int] = set()
    result: list[Day] = []
    for d, date in enumerate(dates):
        stops: list[Stop] = []
        previous = 0
        index = routing.Start(d)
        while solution and not routing.IsEnd(index):
            n = manager.IndexToNode(index)
            if n:
                p, _, _, _, note = nodes[n]
                arrive = solution.Min(time.CumulVar(index))
                minutes, mode = leg(previous, n)
                stops.append(
                    Stop(
                        place=places[p],
                        arrive=_clock(arrive),
                        leave=_clock(arrive + visit_of(n)),
                        travel_minutes=minutes,
                        travel_mode=mode,
                        hours_note=note,
                    )
                )
                planned.add(p)
                previous = n
            index = solution.Value(routing.NextVar(index))
        result.append(Day(date=date, stops=stops))

    skipped = [
        Skipped(
            place=place,
            reason="Did not fit in the time available"
            if p in copies
            else "Closed, or not open long enough, during your trip hours",
        )
        for p, place in enumerate(places)
        if p not in planned
    ]
    return Plan(days=result, skipped=skipped)


def schedule(
    ordered: list[list[Place]],
    start_date: dt.date,
    pace: str = "balanced",
    hotel: Place | None = None,
    times: dict[str, str] | None = None,
    events: list[Event] | None = None,
) -> Plan:
    """Time the stops in the order the user chose, warning about anything that clashes.

    A stop with a time of its own is never moved; a clash is reported instead.
    """
    day_start, day_end = PACE[pace]
    result = []
    for d, places in enumerate(ordered):
        date = start_date + dt.timedelta(days=d)
        now = day_start
        here = (hotel.lat, hotel.lon) if hotel else None
        stops = []
        for place in places:
            minutes, mode = travel(here, (place.lat, place.lon)) if here else (0, None)
            arrive = now + minutes
            visit = VISIT_MINUTES.get(place.category, DEFAULT_VISIT)
            windows = open_windows(place.opening_hours, date)
            note, warning = "Hours not verified", None
            given = (times or {}).get(place.place_id)
            if given:
                wanted = int(given[:2]) * 60 + int(given[3:])
                if stops and wanted < arrive:
                    warning = "Tight: you may arrive late for this"
                arrive = wanted
                if windows is not None:
                    note = "OpenStreetMap hours"
                    if not any(o <= arrive < c for o, c in windows):
                        warning = "May be closed at your time. Check before you go"
            elif windows is not None:
                fits = next(((o, c) for o, c in windows if max(arrive, o) + visit <= c), None)
                if fits:
                    arrive = max(arrive, fits[0])
                    note = f"Open {_clock(fits[0])}–{_clock(fits[1])} (OpenStreetMap)"
                else:
                    note = "OpenStreetMap hours"
                    warning = "Closed at this time" if windows else "Closed on this day"
            if not given and not warning and arrive + visit > day_end:
                warning = "Runs past the end of your day"
            stops.append(
                Stop(
                    place=place,
                    arrive=_clock(arrive),
                    leave=_clock(arrive + visit),
                    travel_minutes=minutes,
                    travel_mode=mode,
                    hours_note=note,
                    warning=warning,
                    fixed=bool(given),
                )
            )
            now = arrive + visit
            here = (place.lat, place.lon)
        today = sorted((e for e in events or [] if e.day == d), key=lambda e: e.time or "")
        result.append(Day(date=date, stops=stops, events=today))
    return Plan(days=result, skipped=[])


def _clock(minutes: int) -> str:
    return f"{minutes // 60 % 24:02d}:{minutes % 60:02d}"


def minute_of(clock: str) -> int:
    """Minutes into the day. Before 3 AM counts as the end of the night, not the morning."""
    minutes = int(clock[:2]) * 60 + int(clock[3:])
    return minutes + 24 * 60 if minutes < 3 * 60 else minutes


def follow_agenda(
    items: list[Item], start_date: dt.date, days: int, places: dict[str, Place]
) -> tuple[list[Item], Plan]:
    """The traveller's own timetable: put in time order, with clashes pointed out.

    Nothing is moved or re-timed here.
    """
    ordered: list[Item] = []
    result = []
    for d in range(days):
        today = sorted(
            (i for i in items if i.day == d),
            key=lambda i: minute_of(i.time) if i.time else 10_000,
        )
        stops: list[Stop] = []
        before: Item | None = None
        free = 9 * 60
        here: Place | None = None
        for item in today:
            start = minute_of(item.time) if item.time else free
            end = minute_of(item.end) if item.end else start + 60
            end += 24 * 60 if end < start else 0
            place = places.get(item.place_id) if item.place_id else None
            minutes, mode = (
                travel((here.lat, here.lon), (place.lat, place.lon))
                if here and place and place.place_id != here.place_id
                else (0, None)
            )
            warning = ""
            if before and item.time and start < free:
                warning = f"Overlaps with {before.title}"[:200]
            elif before and item.time and minutes > start - free + 10:
                warning = f"About {minutes} min to get here, but only {start - free} min free"
            ordered.append(item.model_copy(update={"warning": warning}))
            if place:
                stops.append(
                    Stop(
                        place=place,
                        arrive=_clock(start),
                        leave=_clock(end),
                        travel_minutes=minutes,
                        travel_mode=mode,
                        hours_note="From your itinerary",
                        warning=warning or None,
                        fixed=bool(item.time),
                    )
                )
                here = place
            before, free = item, end
        result.append(Day(date=start_date + dt.timedelta(days=d), stops=stops))
    return ordered, Plan(days=result, skipped=[])


class OpenNow(BaseModel):
    # None when the hours cannot be read: never guessed
    open: bool | None = None
    text: str = ""


def open_now(hours: str, at: dt.datetime) -> OpenNow:
    windows = open_windows(hours, at.date()) if hours else None
    if windows is None:
        return OpenNow()
    minute = at.hour * 60 + at.minute
    for opens, closes in windows:
        if opens <= minute < closes:
            until = "late" if closes >= 1440 else _clock(closes)
            return OpenNow(open=True, text=f"Open until {until}")
    later = next((opens for opens, _ in windows if opens > minute), None)
    text = f"Closed, opens {_clock(later)}" if later is not None else "Closed for today"
    return OpenNow(open=False, text=text)
