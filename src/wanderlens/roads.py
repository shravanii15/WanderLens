"""Road distance from the public OSRM demo server, with a straight-line fallback.

The demo server has no guarantees: https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy
At most one request a second for the whole app, and results are cached.
"""

import asyncio
import math
import time

import httpx

from wanderlens.fares import Point, straight_km
from wanderlens.places import USER_AGENT

BASE_URL = "https://router.project-osrm.org"
CACHE_LIMIT = 500


class RoadService:
    def __init__(self, client: httpx.AsyncClient | None = None, min_interval: float = 1.0):
        self.client = client or httpx.AsyncClient(
            base_url=BASE_URL, headers={"User-Agent": USER_AGENT}, timeout=8
        )
        self.min_interval = min_interval
        self._lock = asyncio.Lock()
        self._last = 0.0
        self._cache: dict[str, tuple[float, int]] = {}

    async def drive(self, start: Point, end: Point) -> tuple[float, int, bool]:
        """Kilometres, minutes without traffic, and whether these came from real roads."""
        # about ten metres: enough for a fare, and less precise than the phone's reading
        path = ";".join(f"{lon:.4f},{lat:.4f}" for lat, lon in (start, end))
        if path not in self._cache:
            async with self._lock:
                wait = self._last + self.min_interval - time.monotonic()
                if wait > 0:
                    await asyncio.sleep(wait)
                try:
                    response = await self.client.get(
                        f"/route/v1/driving/{path}", params={"overview": "false"}
                    )
                    response.raise_for_status()
                    route = response.json()["routes"][0]
                    found = (route["distance"] / 1000, math.ceil(route["duration"] / 60))
                except (httpx.HTTPError, KeyError, IndexError, ValueError):
                    km = straight_km(start, end) * 1.3
                    return km, math.ceil(km / 25 * 60), False
                finally:
                    self._last = time.monotonic()
            if len(self._cache) >= CACHE_LIMIT:
                self._cache.pop(next(iter(self._cache)))
            self._cache[path] = found
        km, minutes = self._cache[path]
        return km, minutes, True
