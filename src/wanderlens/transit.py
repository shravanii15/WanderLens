"""Step-by-step public transport from Transitous (https://transitous.org).

Its rules: open-source and non-commercial apps only, an identifying User-Agent with a way to
reach the project, credit shown, and fewer than 720 route requests a day.
"""

import datetime as dt
import time
from zoneinfo import ZoneInfo

import httpx
from pydantic import BaseModel

from wanderlens.fares import Point, airport, in_nyc

BASE_URL = "https://api.transitous.org"
USER_AGENT = "WanderLens/0.1 (https://github.com/shravanii15/WanderLens)"
DAILY_LIMIT = 600
CACHE_LIMIT = 300
# south, north, west, east
INDIA = (6.5, 35.7, 68.0, 97.5)


class Unavailable(Exception):
    pass


class Step(BaseModel):
    mode: str
    line: str | None = None
    towards: str | None = None
    origin: str
    destination: str
    depart: str
    arrive: str
    minutes: int
    stops: int = 0


class Journey(BaseModel):
    depart: str
    arrive: str
    minutes: int
    steps: list[Step]
    # set when the trip date has no timetable yet and a nearer day of the same kind was used
    timetable_of: dt.date | None = None


def zone_for(point: Point) -> ZoneInfo | None:
    """Local clock for the areas covered; the timetable service works in UTC."""
    if in_nyc(point) or airport(point):
        return ZoneInfo("America/New_York")
    south, north, west, east = INDIA
    if south <= point[0] <= north and west <= point[1] <= east:
        return ZoneInfo("Asia/Kolkata")
    return None


def nearest_weekday(day: dt.date, today: dt.date) -> dt.date:
    """The first day from today that falls on the same weekday."""
    return today + dt.timedelta(days=(day.weekday() - today.weekday()) % 7)


def read_journey(data: dict, zone: ZoneInfo) -> Journey | None:
    def clock(stamp: str) -> str:
        return dt.datetime.fromisoformat(stamp).astimezone(zone).strftime("%H:%M")

    routes = data.get("itineraries") or []
    if not routes:
        return None
    best = min(routes, key=lambda r: r["endTime"])
    ends = {"START": "your start", "END": "your destination"}
    steps = [
        Step(
            mode=leg["mode"],
            line=leg.get("routeShortName") or None,
            towards=leg.get("headsign") or None,
            origin=ends.get(leg["from"]["name"], leg["from"]["name"]),
            destination=ends.get(leg["to"]["name"], leg["to"]["name"]),
            depart=clock(leg["startTime"]),
            arrive=clock(leg["endTime"]),
            minutes=round(leg["duration"] / 60),
            stops=len(leg.get("intermediateStops") or []) + 1,
        )
        for leg in best["legs"]
    ]
    return Journey(
        depart=clock(best["startTime"]),
        arrive=clock(best["endTime"]),
        minutes=round(best["duration"] / 60),
        steps=[s for s in steps if s.minutes > 0 or s.mode != "WALK"],
    )


class TransitService:
    def __init__(self, client: httpx.AsyncClient | None = None, daily_limit: int = DAILY_LIMIT):
        self.client = client or httpx.AsyncClient(
            base_url=BASE_URL, headers={"User-Agent": USER_AGENT}, timeout=25
        )
        self.daily_limit = daily_limit
        self._sent: list[float] = []
        self._cache: dict[tuple, Journey | None] = {}

    async def journey(self, start: Point, end: Point, when: dt.datetime) -> Journey | None:
        zone = zone_for(start)
        if not zone:
            raise Unavailable("Step-by-step directions cover New York and India for now.")
        local = when.replace(tzinfo=zone, second=0, microsecond=0)
        found = await self._lookup(start, end, local, zone)
        if found:
            return found
        # operators publish only a few weeks ahead
        sooner = nearest_weekday(local.date(), dt.datetime.now(zone).date())
        if sooner >= local.date():
            return None
        found = await self._lookup(start, end, dt.datetime.combine(sooner, local.timetz()), zone)
        return found.model_copy(update={"timetable_of": sooner}) if found else None

    async def _lookup(
        self, start: Point, end: Point, local: dt.datetime, zone: ZoneInfo
    ) -> Journey | None:
        places = [f"{lat:.4f},{lon:.4f}" for lat, lon in (start, end)]
        stamp = local.astimezone(dt.UTC)
        key = (*places, stamp)
        if key in self._cache:
            return self._cache[key]
        now = time.monotonic()
        self._sent = [t for t in self._sent if now - t < 86400]
        if len(self._sent) >= self.daily_limit:
            raise Unavailable("Today's free direction lookups are used up. Use Google Maps.")
        self._sent.append(now)
        try:
            response = await self.client.get(
                "/api/v1/plan",
                params={
                    "fromPlace": places[0],
                    "toPlace": places[1],
                    "time": stamp.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "numItineraries": 3,
                    # allow a longer walk to the first stop than the default 15 minutes
                    "maxPreTransitTime": 1800,
                    "maxPostTransitTime": 1800,
                },
            )
            response.raise_for_status()
            found = read_journey(response.json(), zone)
        except (httpx.HTTPError, KeyError, ValueError) as error:
            raise Unavailable("The direction service is not answering. Use Google Maps.") from error
        if len(self._cache) >= CACHE_LIMIT:
            self._cache.pop(next(iter(self._cache)))
        self._cache[key] = found
        return found
