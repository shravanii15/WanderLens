"""What the time of year does to a trip: weather, holidays and weekends.

Weather comes from Open-Meteo (https://open-meteo.com, CC BY 4.0, free for non-commercial
use). Near dates use the forecast; later dates use what the same week looked like over the
last five years, which says nothing about any particular day.
"""

import asyncio
import datetime as dt
import json
import time
from pathlib import Path

import httpx
from pydantic import BaseModel

from wanderlens.fares import Point, in_nyc
from wanderlens.places import USER_AGENT

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
GUIDES = Path(__file__).parent / "static" / "guides"
# south, north, west, east: only the Indian cities the app covers
INDIAN_CITIES = [(28.40, 28.89, 76.84, 77.35), (18.89, 19.28, 72.77, 72.99)]
YEARS = 5
FRESH_SECONDS = 3 * 3600
CACHE_LIMIT = 300


class Event(BaseModel):
    name: str
    note: str
    source: str


class SeasonDay(BaseModel):
    date: dt.date
    kind: str = "none"  # forecast, typical or none
    high: float | None = None
    low: float | None = None
    rain_chance: int | None = None
    wet: bool = False
    notes: list[str] = []
    events: list[Event] = []


def events_on(date: dt.date, at: Point) -> list[Event]:
    lat, lon = at
    if in_nyc(at):
        name = "season-new-york.json"
    elif any(s <= lat <= n and w <= lon <= e for s, n, w, e in INDIAN_CITIES):
        name = "season-india.json"
    else:
        return []
    calendar = json.loads((GUIDES / name).read_text(encoding="utf-8"))
    keys = (date.isoformat(), date.strftime("%m-%d"))
    return [Event(**item) for item in calendar["dates"] if item["date"] in keys]


def advice(day: SeasonDay, snow: float) -> list[str]:
    notes = []
    if snow >= 1:
        notes.append("Snow expected. Wear shoes with grip and allow extra travel time.")
    elif day.wet:
        notes.append("Rain likely. Indoor places are the better choice.")
    if day.high is not None and day.high >= 32:
        notes.append("Very hot. Carry water and keep midday for indoor places.")
    elif day.high is not None and day.high <= 3:
        notes.append("Very cold. Dress in layers and keep time outdoors short.")
    if day.date.weekday() >= 5:
        notes.append("Weekend: popular sights are usually busier, so go early.")
    return notes


def mean(values: list) -> float | None:
    known = [v for v in values if v is not None]
    return round(sum(known) / len(known), 1) if known else None


class WeatherService:
    def __init__(self, client: httpx.AsyncClient | None = None):
        self.client = client or httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, timeout=6)
        self._cache: dict[tuple, tuple[float, dict]] = {}

    async def _daily(self, url: str, params: dict) -> dict:
        """Open-Meteo's daily table, turned into {date: {field: value}}."""
        key = (url, *sorted(params.items()))
        kept = self._cache.get(key)
        if kept and time.monotonic() - kept[0] < FRESH_SECONDS:
            return kept[1]
        response = await self.client.get(url, params={**params, "timezone": "auto"})
        response.raise_for_status()
        daily = response.json()["daily"]
        table = {
            date: {field: values[i] for field, values in daily.items() if field != "time"}
            for i, date in enumerate(daily["time"])
        }
        if len(self._cache) >= CACHE_LIMIT:
            self._cache.pop(next(iter(self._cache)))
        self._cache[key] = (time.monotonic(), table)
        return table

    async def days(self, at: Point, start: dt.date, count: int) -> list[SeasonDay]:
        # about a kilometre: the same weather, and no exact position sent on
        where = {"latitude": round(at[0], 2), "longitude": round(at[1], 2)}
        dates = [start + dt.timedelta(days=i) for i in range(count)]
        forecast, past = {}, []
        fields = "temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum"
        try:
            forecast = await self._daily(
                FORECAST_URL,
                {**where, "daily": f"{fields},precipitation_probability_max", "forecast_days": 16},
            )
        except (httpx.HTTPError, KeyError, ValueError):
            pass
        if any(d.isoformat() not in forecast for d in dates):
            past = await self._past(where, fields, dates)

        result = []
        for i, date in enumerate(dates):
            day, snow = SeasonDay(date=date), 0.0
            if now := forecast.get(date.isoformat()):
                chance = now.get("precipitation_probability_max")
                snow = now.get("snowfall_sum") or 0.0
                day.kind = "forecast"
                day.high, day.low = now["temperature_2m_max"], now["temperature_2m_min"]
                day.rain_chance = chance
                day.wet = (chance or 0) >= 60 and (now.get("precipitation_sum") or 0) >= 1
            elif sample := [year[j] for year in past for j in range(i, i + 7) if j < len(year)]:
                day.kind = "typical"
                day.high = mean([s["temperature_2m_max"] for s in sample])
                day.low = mean([s["temperature_2m_min"] for s in sample])
                rainy = [(s["precipitation_sum"] or 0) >= 1 for s in sample]
                day.rain_chance = round(100 * sum(rainy) / len(rainy))
            day.notes = advice(day, snow)
            day.events = events_on(date, at)
            result.append(day)
        return result

    async def _past(self, where: dict, fields: str, dates: list[dt.date]) -> list[list[dict]]:
        """The same dates, three days either side, in each of the last five years."""
        this_year = dt.date.today().year

        def window(back: int) -> dict:
            day = dates[0]
            if (day.month, day.day) == (2, 29):
                day = day.replace(day=28)
            first = day.replace(year=this_year - back)
            last = first + dt.timedelta(days=len(dates) - 1)
            return {
                **where,
                "daily": fields,
                "start_date": (first - dt.timedelta(days=3)).isoformat(),
                "end_date": (last + dt.timedelta(days=3)).isoformat(),
            }

        found = await asyncio.gather(
            *(self._daily(ARCHIVE_URL, window(back)) for back in range(1, YEARS + 1)),
            return_exceptions=True,
        )
        return [list(table.values()) for table in found if isinstance(table, dict)]
