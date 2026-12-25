"""A small in-memory rate limit. Enough for one server process, which is what the app runs."""

import time
from collections import deque


class RateLimiter:
    def __init__(self, window: float = 60.0, clock=time.monotonic, max_keys: int = 5000):
        self.window, self.clock, self.max_keys = window, clock, max_keys
        self.hits: dict[str, deque[float]] = {}

    def allow(self, key: str, limit: int) -> bool:
        now = self.clock()
        if key not in self.hits and len(self.hits) >= self.max_keys:
            self.hits.pop(next(iter(self.hits)))
        hits = self.hits.setdefault(key, deque())
        while hits and now - hits[0] >= self.window:
            hits.popleft()
        if len(hits) >= limit:
            return False
        hits.append(now)
        return True
