"""Places come only from OpenStreetMap, through the public Nominatim server.

Usage policy: https://operations.osmfoundation.org/policies/nominatim/
At most one request a second for the whole app, an identifying User-Agent,
cached results, and no search-as-you-type.
"""

import asyncio
import os
import re
import time
from difflib import SequenceMatcher

import httpx
from pydantic import BaseModel

BASE_URL = "https://nominatim.openstreetmap.org"
USER_AGENT = os.getenv("WANDERLENS_USER_AGENT", "WanderLens/0.1 (personal trip planner)")
ID_PATTERN = re.compile(r"^[NWR]\d{1,15}$")
CACHE_LIMIT = 2000


class Place(BaseModel):
    place_id: str
    name: str
    address: str
    lat: float
    lon: float
    category: str
    opening_hours: str | None = None
    website: str | None = None
    source_url: str
    other_names: list[str] = []
    wikidata: str | None = None
    confidence: float = 0.0


def similarity(query: str, name: str) -> float:
    def norm(s: str) -> str:
        return " ".join(re.sub(r"[^\w\s]", "", s.lower()).split())

    q, n = norm(query), norm(name)
    if not q or not n:
        return 0.0
    ratio = SequenceMatcher(None, q, n).ratio()
    if set(q.split()) <= set(n.split()) or set(n.split()) <= set(q.split()):
        ratio = max(ratio, 0.85)
    return round(ratio, 2)


def parse_place(item: dict) -> Place | None:
    kind, number = item.get("osm_type"), item.get("osm_id")
    if kind not in ("node", "way", "relation") or not number:
        return None
    address = item.get("display_name", "")
    extra = item.get("extratags") or {}
    website = extra.get("website") or extra.get("contact:website")
    names = item.get("namedetails") or {}
    wikidata = extra.get("wikidata", "")
    keys = ("name", "name:en", "alt_name", "official_name", "short_name", "old_name")
    other_names = [n.strip() for k in keys for n in names.get(k, "").split(";") if n.strip()]
    return Place(
        place_id=f"{kind[0].upper()}{number}",
        name=names.get("name:en") or item.get("name") or address.split(",")[0],
        other_names=list(dict.fromkeys(other_names)),
        wikidata=wikidata if re.fullmatch(r"Q\d+", wikidata) else None,
        address=address,
        lat=float(item["lat"]),
        lon=float(item["lon"]),
        category=item.get("type") or item.get("category") or "place",
        opening_hours=extra.get("opening_hours"),
        website=website if website and website.startswith(("http://", "https://")) else None,
        source_url=f"https://www.openstreetmap.org/{kind}/{number}",
    )


class PlaceService:
    def __init__(
        self, client: httpx.AsyncClient | None = None, min_interval: float = 1.1, store=None
    ):
        self.store = store  # optional database cache shared across restarts
        self.client = client or httpx.AsyncClient(
            base_url=BASE_URL, headers={"User-Agent": USER_AGENT}, timeout=15
        )
        self.min_interval = min_interval
        self._lock = asyncio.Lock()
        self._last = 0.0
        self._searches: dict[str, list[Place]] = {}
        self._places: dict[str, Place] = {}

    async def _get(self, path: str, params: dict) -> list[dict]:
        async with self._lock:
            wait = self._last + self.min_interval - time.monotonic()
            if wait > 0:
                await asyncio.sleep(wait)
            try:
                response = await self.client.get(
                    path, params={**params, "format": "jsonv2", "extratags": 1, "namedetails": 1}
                )
            finally:
                self._last = time.monotonic()
        response.raise_for_status()
        return response.json()

    def _remember(self, place: Place) -> None:
        if len(self._places) >= CACHE_LIMIT:
            self._places.pop(next(iter(self._places)))
        self._places[place.place_id] = place

    async def search(
        self, query: str, city: str, limit: int = 4, near: tuple[float, float] | None = None
    ) -> list[Place]:
        area = f"{near[0]:.1f},{near[1]:.1f}" if near else ""
        key = f"{query.strip().lower()}|{city.strip().lower()}|{area}"
        if key not in self._searches:
            items = []
            if near:
                # around the person, about 40 km
                lat, lon = near
                box = f"{lon - 0.4},{lat + 0.4},{lon + 0.4},{lat - 0.4}"
                params = {"q": query, "limit": limit, "viewbox": box, "bounded": 1}
                items = await self._get("/search", params)
            # and in the city they are asking about, which may be far from where they stand
            if city:
                found = await self._get("/search", {"q": f"{query}, {city}", "limit": limit})
                seen = {(i.get("osm_type"), i.get("osm_id")) for i in items}
                items += [i for i in found if (i.get("osm_type"), i.get("osm_id")) not in seen]
            if not items:
                items = await self._get("/search", {"q": query, "limit": limit})
            places = [p for p in map(parse_place, items) if p]
            for place in places:
                place.confidence = max(
                    similarity(query, n) for n in [place.name, *place.other_names]
                )
                self._remember(place)
            if len(self._searches) >= CACHE_LIMIT:
                self._searches.pop(next(iter(self._searches)))
            self._searches[key] = sorted(places, key=lambda p: -p.confidence)
        return self._searches[key]

    async def lookup(self, ids: list[str]) -> list[Place]:
        """Return places for OSM ids, refetching any the cache has lost."""
        ids = list(dict.fromkeys(i for i in ids if ID_PATTERN.match(i)))
        missing = [i for i in ids if i not in self._places]
        if missing and self.store:
            for place in await asyncio.to_thread(self.store.load_places, missing):
                self._remember(place)
            missing = [i for i in ids if i not in self._places]
        # OpenStreetMap takes 50 ids at a time, and a long itinerary has more
        for at in range(0, len(missing), 50):
            for item in await self._get("/lookup", {"osm_ids": ",".join(missing[at : at + 50])}):
                if place := parse_place(item):
                    self._remember(place)
        return [self._places[i] for i in ids if i in self._places]
