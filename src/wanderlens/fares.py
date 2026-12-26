"""Ways to get from A to B, priced only from official fare pages.

Outside the covered area no price is given. Taxi prices are a range: the meter depends on
traffic, which is not known here. Area outlines are approximate.
"""

import math

from pydantic import BaseModel

CHECKED = "2026-12-25"
TAXI = "https://www.nyc.gov/site/tlc/passengers/taxi-fare.page"
SUBWAY = "https://www.mta.info/fares-tolls/subway-bus"
JFK_GUIDE = "https://www.mta.info/guides/airports/jfk"
LGA_GUIDE = "https://www.mta.info/guides/airports/laguardia"
EWR_GUIDE = "https://www.newarkairport.com/transportation/public-transport"

Point = tuple[float, float]

NYC = [
    [(40.915, -73.915), (40.875, -73.765), (40.80, -73.78), (40.75, -73.70), (40.66, -73.725),
     (40.59, -73.735), (40.54, -73.94), (40.57, -74.045), (40.65, -74.02), (40.70, -74.019),
     (40.76, -74.012), (40.85, -73.955), (40.915, -73.918)],
    [(40.65, -74.19), (40.65, -74.07), (40.60, -74.05), (40.495, -74.25), (40.56, -74.25)],
]  # fmt: skip
SOUTH_OF_96TH = [
    (40.7968, -73.9760), (40.7830, -73.9425), (40.7750, -73.9420), (40.7570, -73.9590),
    (40.7400, -73.9710), (40.7100, -73.9750), (40.7000, -74.0130), (40.7060, -74.0190),
    (40.7550, -74.0100),
]  # fmt: skip
SOUTH_OF_60TH = [
    (40.7727, -73.9945), (40.7585, -73.9580), (40.7400, -73.9710), (40.7100, -73.9750),
    (40.7000, -74.0130), (40.7060, -74.0190), (40.7550, -74.0100),
]  # fmt: skip
# south, north, west, east
AIRPORTS = {
    "JFK": (40.620, 40.668, -73.830, -73.745),
    "LGA": (40.765, 40.785, -73.890, -73.855),
    "EWR": (40.670, 40.712, -74.200, -74.150),
}


class Option(BaseModel):
    mode: str
    title: str
    price: str | None = None
    minutes: int | None = None
    notes: list[str] = []
    source: str | None = None


def inside(point: Point, outline: list[Point]) -> bool:
    lat, lon = point
    odd = False
    for (lat1, lon1), (lat2, lon2) in zip(outline, outline[1:] + outline[:1], strict=True):
        crosses = (lat1 > lat) != (lat2 > lat)
        if crosses and lon < lon1 + (lat - lat1) / (lat2 - lat1) * (lon2 - lon1):
            odd = not odd
    return odd


def airport(point: Point) -> str | None:
    lat, lon = point
    for code, (south, north, west, east) in AIRPORTS.items():
        if south <= lat <= north and west <= lon <= east:
            return code
    return None


def in_nyc(point: Point) -> bool:
    return any(inside(point, part) for part in NYC)


def straight_km(a: Point, b: Point) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * 6371 * math.asin(math.sqrt(h))


def money(value: float) -> str:
    return f"${value:,.2f}".removesuffix(".00")


def taxi(start: Point, end: Point, km: float, minutes: int, hour: int, weekday: int) -> Option:
    """Yellow taxi price range. `weekday` is 0 for Monday."""
    ports = (airport(start), airport(end))
    rush = weekday < 5 and 16 <= hour < 20
    in_96 = any(inside(p, SOUTH_OF_96TH) for p in (start, end))
    in_60 = any(inside(p, SOUTH_OF_60TH) for p in (start, end))
    congestion = (2.50 if in_96 else 0) + (0.75 if in_60 else 0)
    access = 2.00 if ports[0] in ("JFK", "LGA") else 0
    notes = ["Plus tip and any tolls."]

    other = end if ports[0] else start
    if "JFK" in ports and in_manhattan(other):
        total = 70 + 0.50 + 1.00 + (5.00 if rush else 0) + congestion + access
        notes.insert(0, "Flat fare between Manhattan and JFK.")
        if rush:
            notes.append("Rush hour charge included. It does not apply on public holidays.")
        return Option(mode="taxi", title="Yellow taxi", price=money(total), minutes=minutes,
                      notes=notes, source=TAXI)  # fmt: skip

    # 70 cents per fifth of a mile; in slow traffic, 70 cents per minute instead
    metered = 3.00 + 0.70 * math.ceil(km / 1.609344 * 5)
    slow = 0.70 * round(minutes * 0.5)
    extra = 1.00 + congestion + access
    if "EWR" in ports:
        extra += 20.00
        notes.insert(0, "Includes the $20 Newark surcharge. Tolls there are high.")
    else:
        extra += 0.50 + (2.50 if rush else 0) + (1.00 if hour >= 20 or hour < 6 else 0)
    if "LGA" in ports:
        extra += 5.00
    notes.insert(0, "Estimate: from clear roads to slow traffic half the way.")
    if rush:
        notes.append("Rush hour charge included. It does not apply on public holidays.")
    low = metered + extra
    return Option(mode="taxi", title="Yellow taxi", price=f"{money(low)} – {money(low + slow)}",
                  minutes=minutes, notes=notes, source=TAXI)  # fmt: skip


def in_manhattan(point: Point) -> bool:
    north = [
        (40.7968, -73.9760), (40.8780, -73.9270), (40.8720, -73.9110),
        (40.8350, -73.9345), (40.8010, -73.9290), (40.7830, -73.9425),
    ]  # fmt: skip
    return inside(point, SOUTH_OF_96TH) or inside(point, north)


def transit(start: Point, end: Point) -> Option:
    ports = {airport(start), airport(end)} - {None}
    if "JFK" in ports:
        return Option(mode="transit", title="AirTrain and subway", price="$11.75",
                      notes=["AirTrain $8.75 plus subway $3, for most riders."],
                      source=JFK_GUIDE)  # fmt: skip
    if "EWR" in ports:
        other = end if airport(start) else start
        if inside(other, SOUTH_OF_96TH):
            return Option(mode="transit", title="AirTrain and NJ Transit", price="$17.25",
                          notes=["Listed price to or from Midtown."], source=EWR_GUIDE)  # fmt: skip
        return Option(mode="transit", title="AirTrain and NJ Transit",
                      notes=["No official price loaded for this trip."], source=EWR_GUIDE)  # fmt: skip
    if "LGA" in ports:
        return Option(mode="transit", title="Q70 bus and subway", price="$3",
                      notes=["The Q70 airport bus is free; the subway is $3."],
                      source=LGA_GUIDE)  # fmt: skip
    return Option(mode="transit", title="Subway or bus", price="$3",
                  notes=["One free transfer within two hours. Express buses cost $7.25."],
                  source=SUBWAY)  # fmt: skip


def options(
    start: Point, end: Point, km: float, minutes: int, hour: int, weekday: int
) -> tuple[str | None, list[Option]]:
    """The covered city (or None) and the ways to make this trip."""
    newark = "EWR" in (airport(start), airport(end))
    covered = (in_nyc(start) or airport(start) == "EWR") and (in_nyc(end) or airport(end) == "EWR")
    result = []
    walk_km = straight_km(start, end) * 1.3
    if walk_km <= 5 and not newark:
        result.append(Option(mode="walk", title="Walk", price="Free",
                             minutes=math.ceil(walk_km / 4.8 * 60)))  # fmt: skip
    if covered:
        # nobody needs a fare for a few steps
        if walk_km > 0.4:
            result.append(transit(start, end))
            # yellow taxis do not pick up at Newark
            if airport(start) != "EWR":
                result.append(taxi(start, end, km, minutes, hour, weekday))
        return "New York", result
    result.append(Option(mode="transit", title="Public transport",
                         notes=["No official fares loaded for this area yet."]))  # fmt: skip
    result.append(Option(mode="taxi", title="Taxi or car", minutes=minutes,
                         notes=["No official fares loaded for this area yet."]))  # fmt: skip
    return None, result
