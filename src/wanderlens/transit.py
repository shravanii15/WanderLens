"""Step-by-step public transport from Transitous (https://transitous.org).

Its rules: open-source and non-commercial apps only, an identifying User-Agent with a way to
reach the project, credit shown, and fewer than 720 route requests a day.
"""

import datetime as dt
import itertools
import math
import time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from pydantic import BaseModel

from wanderlens.fares import Point, airport, in_nyc, straight_km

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
    # the shape of this leg, for drawing it on the map
    path: list[tuple[float, float]] = []


class Journey(BaseModel):
    depart: str
    arrive: str
    minutes: int
    steps: list[Step]
    # set when the trip date has no timetable yet and a nearer day of the same kind was used
    timetable_of: dt.date | None = None


def zone_for(point: Point, phone_zone: str = "") -> ZoneInfo | None:
    """Local clock for the areas covered; the timetable service works in UTC."""
    if in_nyc(point) or airport(point):
        return ZoneInfo("America/New_York")
    south, north, west, east = INDIA
    if south <= point[0] <= north and west <= point[1] <= east:
        return ZoneInfo("Asia/Kolkata")
    # elsewhere in the US, someone standing there has a phone set to the local time
    if (
        18 <= point[0] <= 72
        and -180 <= point[1] <= -66
        and phone_zone.startswith(("America/", "US/", "Pacific/"))
    ):
        try:
            return ZoneInfo(phone_zone)
        except (ValueError, ZoneInfoNotFoundError):
            return None
    return None


def nearest_weekday(day: dt.date, today: dt.date) -> dt.date:
    """The first day from today that falls on the same weekday."""
    return today + dt.timedelta(days=(day.weekday() - today.weekday()) % 7)


class Turn(BaseModel):
    at: tuple[float, float]
    direction: str
    street: str = ""


class Walk(BaseModel):
    points: list[tuple[float, float]]
    metres: int
    minutes: int
    turns: list[Turn]


def decode_line(encoded: str, precision: int) -> list[tuple[float, float]]:
    """Google's encoded polyline format, which the service uses for route shapes."""
    points, index, position = [], 0, [0, 0]
    while index < len(encoded):
        for axis in (0, 1):
            shift = value = 0
            while True:
                byte = ord(encoded[index]) - 63
                index += 1
                value |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            position[axis] += ~(value >> 1) if value & 1 else value >> 1
        points.append((position[0] / 10**precision, position[1] / 10**precision))
    return points


def turns_in(points: list[tuple[float, float]], reach: float = 12) -> list[Turn]:
    """Left and right turns read from the shape of the route.

    The service marks almost every bend "continue", so its own directions are not used.
    """
    along = [0.0]
    for a, b in itertools.pairwise(points):
        along.append(along[-1] + straight_km(a, b) * 1000)

    def heading(a, b) -> float:
        east = (b[1] - a[1]) * math.cos(math.radians(a[0]))
        return math.degrees(math.atan2(east, b[0] - a[0]))

    found: list[tuple[float, float, int]] = []  # distance along, change, point
    settled = 0.0  # distance up to which a jog has already been dealt with
    for i in range(1, len(points) - 1):
        if along[i] < settled:
            continue
        back = next((j for j in range(i - 1, -1, -1) if along[i] - along[j] >= reach), None)
        ahead = next((j for j in range(i + 1, len(points)) if along[j] - along[i] >= reach), None)
        if back is None or ahead is None:
            continue
        change = heading(points[i], points[ahead]) - heading(points[back], points[i])
        change = (change + 180) % 360 - 180
        if abs(change) < 50:
            continue
        # one corner spans several points: keep the sharpest
        if found and along[i] - found[-1][0] < 2 * reach:
            if change * found[-1][1] < 0:  # a jog: out and straight back is not two turns
                found.pop()
                settled = along[i] + 2 * reach
                continue
            if abs(change) > abs(found[-1][1]):
                found[-1] = (along[i], change, i)
            continue
        found.append((along[i], change, i))
    return [Turn(at=points[i], direction="RIGHT" if c > 0 else "LEFT") for _, c, i in found]


def read_walk(data: dict) -> Walk | None:
    routes = data.get("direct") or []
    if not routes:
        return None
    points, metres, seconds = [], 0.0, 0
    for leg in routes[0]["legs"]:
        shape = leg["legGeometry"]
        points += decode_line(shape["points"], shape["precision"])
        metres += leg.get("distance") or 0
        seconds += leg["duration"]
    return Walk(
        points=points, metres=round(metres), minutes=round(seconds / 60), turns=turns_in(points)
    )


def leg_path(leg: dict) -> list[tuple[float, float]]:
    shape = leg.get("legGeometry")
    return decode_line(shape["points"], shape["precision"]) if shape else []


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
            path=leg_path(leg),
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
        self._cache: dict[tuple, Journey | Walk | None] = {}

    async def journey(
        self, start: Point, end: Point, when: dt.datetime, phone_zone: str = ""
    ) -> Journey | None:
        zone = zone_for(start, phone_zone)
        if not zone:
            raise Unavailable("Step-by-step directions cover the US and India.")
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
        return await self._ask(
            key,
            {
                "fromPlace": places[0],
                "toPlace": places[1],
                "time": stamp.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "numItineraries": 3,
                # allow a longer walk to the first stop than the default 15 minutes
                "maxPreTransitTime": 1800,
                "maxPostTransitTime": 1800,
            },
            lambda data: read_journey(data, zone),
        )

    async def walk(self, start: Point, end: Point) -> Walk | None:
        places = [f"{lat:.4f},{lon:.4f}" for lat, lon in (start, end)]
        params = {
            "fromPlace": places[0],
            "toPlace": places[1],
            "directModes": "WALK",
            "transitModes": "",
            "maxDirectTime": 5400,
        }
        return await self._ask(("walk", *places), params, read_walk)

    async def _ask(self, key: tuple, params: dict, read):
        if key in self._cache:
            return self._cache[key]
        now = time.monotonic()
        self._sent = [t for t in self._sent if now - t < 86400]
        if len(self._sent) >= self.daily_limit:
            raise Unavailable("Today's free direction lookups are used up. Use Google Maps.")
        self._sent.append(now)
        try:
            response = await self.client.get("/api/v1/plan", params=params)
            response.raise_for_status()
            found = read(response.json())
        except (httpx.HTTPError, KeyError, ValueError) as error:
            raise Unavailable("The direction service is not answering. Use Google Maps.") from error
        if len(self._cache) >= CACHE_LIMIT:
            self._cache.pop(next(iter(self._cache)))
        self._cache[key] = found
        return found
