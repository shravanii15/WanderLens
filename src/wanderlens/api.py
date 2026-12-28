import datetime as dt
import logging
import os
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator

from wanderlens import fares
from wanderlens.account import Accounts
from wanderlens.agenda import MAX_ITEMS, Agenda, Extra, Item, plain_symbols, read_agenda
from wanderlens.db.accounts import AccountStore
from wanderlens.db.store import TooManyTrips, TripRecord, TripStore
from wanderlens.extract import extract_mentions, is_link_only, split_itinerary
from wanderlens.limits import RateLimiter
from wanderlens.places import Place, PlaceService
from wanderlens.planner import (
    Event,
    OpenNow,
    Plan,
    build_plan,
    follow_agenda,
    minute_of,
    open_now,
    schedule,
)
from wanderlens.roads import RoadService
from wanderlens.season import SeasonDay, WeatherService
from wanderlens.transit import Journey, TransitService, Unavailable, Walk

STATIC = Path(__file__).parent / "static"
log = logging.getLogger(__name__)


class TextIn(BaseModel):
    text: str = Field(max_length=10_000)


class MentionsOut(BaseModel):
    kind: Literal["link", "text"]
    mentions: list[str]


class ItineraryIn(BaseModel):
    text: str = Field(max_length=80_000)


class ItineraryEvent(BaseModel):
    time: str | None
    text: str


class ItineraryDay(BaseModel):
    title: str
    date: dt.date | None
    places: list[str]
    times: list[str | None]
    events: list[ItineraryEvent]
    written: list[str]


class ItineraryOut(BaseModel):
    days: list[ItineraryDay]
    agenda: Agenda | None = None  # set for a fully written, timed itinerary


class SearchIn(BaseModel):
    query: str = Field(min_length=2, max_length=120)
    city: str = Field(default="", max_length=80)
    # where the person is, to find places around them instead of in a named city
    near: tuple[
        Annotated[float, Field(ge=-90, le=90)], Annotated[float, Field(ge=-180, le=180)]
    ] | (None) = None


Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


class RouteIn(BaseModel):
    start: tuple[Latitude, Longitude]
    end: tuple[Latitude, Longitude]
    # the traveller's own clock, because night and rush hour charges depend on it
    when: dt.datetime
    # the phone's time zone, for places outside the built-in areas
    zone: str = Field(default="", max_length=60)


class RouteOut(BaseModel):
    city: str | None
    km: float
    from_roads: bool
    checked: str
    options: list[fares.Option]


class SeasonIn(BaseModel):
    at: tuple[Latitude, Longitude]
    start_date: dt.date
    days: int = Field(ge=1, le=7)


class TransitOut(BaseModel):
    journey: Journey | None


class OpenIn(BaseModel):
    # OpenStreetMap opening_hours strings, judged by the traveller's own clock
    hours: list[Annotated[str, Field(max_length=250)]] = Field(max_length=10)
    at: dt.datetime


class WalkIn(BaseModel):
    start: tuple[Latitude, Longitude]
    end: tuple[Latitude, Longitude]


class WalkOut(BaseModel):
    walk: Walk | None


class PlanIn(BaseModel):
    place_ids: list[str] = Field(min_length=1, max_length=25)
    start_date: dt.date
    days: int = Field(ge=1, le=7)
    pace: Literal["relaxed", "balanced", "packed"] = "balanced"
    hotel_id: str | None = None


PlaceId = Annotated[str, Field(pattern=r"^[NWR]\d{1,15}$")]


class TripIn(BaseModel):
    city: str = Field(default="", max_length=80)
    start_date: dt.date
    pace: Literal["relaxed", "balanced", "packed"] = "balanced"
    hotel_id: PlaceId | None = None
    days: list[list[PlaceId]] = Field(min_length=1, max_length=7)

    times: dict[PlaceId, Annotated[str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]] = Field(
        default={}, max_length=25
    )
    events: list[Event] = Field(default=[], max_length=60)
    agenda: list[Item] = Field(default=[], max_length=MAX_ITEMS)
    about: list[Annotated[str, Field(max_length=600)]] = Field(default=[], max_length=7)
    extras: list[Extra] = Field(default=[], max_length=10)

    @model_validator(mode="after")
    def limit_stops(self):
        if self.agenda:
            # the timetable is the one source of truth: the days follow from it
            if any(item.day >= len(self.days) for item in self.agenda):
                raise ValueError("Something is planned for a day the trip does not have.")
            ordered = sorted(
                (i for i in self.agenda if i.place_id),
                key=lambda i: (i.day, minute_of(i.time) if i.time else 10_000),
            )
            days: list[list[str]] = [[] for _ in self.days]
            for item in ordered:
                if days[item.day][-1:] != [item.place_id]:
                    days[item.day].append(item.place_id)
            self.days, self.times, self.events = days, {}, []
        if sum(map(len, self.days)) > (MAX_ITEMS if self.agenda else 25):
            raise ValueError("A trip can have at most 25 stops.")
        return self


class TripOut(BaseModel):
    trip: TripRecord
    hotel: Place | None
    plan: Plan


def timed(trip: TripRecord | TripIn, places: list[Place]) -> TripOut:
    found = {p.place_id: p for p in places}
    hotel = found.get(trip.hotel_id)
    if trip.agenda:
        items, plan = follow_agenda(trip.agenda, trip.start_date, len(trip.days), found)
        record = TripRecord(**{**trip.model_dump(), "agenda": items})
        return TripOut(trip=record, hotel=hotel, plan=plan)
    plan = schedule(
        [[found[i] for i in day] for day in trip.days],
        trip.start_date,
        trip.pace,
        hotel,
        trip.times,
        trip.events,
    )
    return TripOut(trip=TripRecord(**trip.model_dump()), hotel=hotel, plan=plan)


def open_store() -> TripStore | None:
    url = os.getenv("DATABASE_URL")
    if not url:
        return None
    try:
        return TripStore(url)
    except Exception:
        log.exception("Database unavailable; saved trips are turned off")
        return None


def create_app(
    places: PlaceService | None = None,
    store: TripStore | None = None,
    roads: RoadService | None = None,
    weather: WeatherService | None = None,
    transit: TransitService | None = None,
    accounts: Accounts | None = None,
) -> FastAPI:
    app = FastAPI(title="WanderLens")
    store = store or open_store()
    service = places or PlaceService(store=store)
    road_service = roads or RoadService()
    weather_service = weather or WeatherService()
    transit_service = transit or TransitService()
    people = accounts or Accounts(AccountStore(store.pool) if store else None)
    app.include_router(people.router())

    def db() -> TripStore:
        if not store:
            raise HTTPException(503, "Saving trips is not set up on this server.")
        return store

    def user(
        request: Request,
        x_device_key: Annotated[str, Header(min_length=32, max_length=128)],
    ) -> str:
        return people.user_id(request, x_device_key)

    Store = Annotated[TripStore, Depends(db)]
    User = Annotated[str, Depends(user)]

    async def resolve(trip: TripIn) -> list[Place]:
        """Turn ids into places from OpenStreetMap; reject any id it does not know."""
        ids = [i for day in trip.days for i in day] + ([trip.hotel_id] if trip.hotel_id else [])
        found = await guard(service.lookup(ids))
        unknown = set(ids) - {p.place_id for p in found}
        if unknown:
            raise HTTPException(422, f"Unknown place ids: {', '.join(sorted(unknown))}")
        return found

    async def guard(call):
        try:
            return await call
        except httpx.HTTPError as error:
            raise HTTPException(502, "OpenStreetMap search is unavailable. Try again.") from error

    limiter = RateLimiter()

    @app.middleware("http")
    async def guard_requests(request: Request, call_next):
        path = request.url.path
        if path.startswith("/api/") and path != "/api/health":
            forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            client = forwarded or (request.client.host if request.client else "unknown")
            # searches and routes reach shared free services, so they get a tighter limit
            bucket, limit = (
                ("search", 60)
                if path
                in (
                    "/api/places/search",
                    "/api/route",
                    "/api/season",
                    "/api/transit",
                    "/api/walk",
                    "/api/drive",
                )
                else ("api", 180)
            )
            if not limiter.allow(f"{bucket}:{client}", limit):
                return JSONResponse(
                    {"detail": "Too many requests. Wait a minute and try again."},
                    status_code=429,
                    headers={"Retry-After": "60"},
                )
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-cache"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "geolocation=(self)"
        return response

    @app.get("/api/health")
    async def health():
        return {"status": "ok"}

    @app.post("/api/mentions", response_model=MentionsOut)
    async def mentions(body: TextIn):
        if is_link_only(body.text):
            return MentionsOut(kind="link", mentions=[])
        return MentionsOut(kind="text", mentions=extract_mentions(body.text))

    @app.post("/api/itinerary", response_model=ItineraryOut)
    async def itinerary(body: ItineraryIn):
        today = dt.date.today()
        if written := read_agenda(body.text, today):
            return ItineraryOut(days=[], agenda=written)
        plain = plain_symbols(body.text).replace("\t", " ").replace("\f", "\n")
        return ItineraryOut(days=split_itinerary(plain, today))

    @app.post("/api/places/search", response_model=list[Place])
    async def search(body: SearchIn):
        return await guard(service.search(body.query, body.city, near=body.near))

    @app.post("/api/plan", response_model=Plan)
    async def plan(body: PlanIn):
        ids = body.place_ids + ([body.hotel_id] if body.hotel_id else [])
        found = {p.place_id: p for p in await guard(service.lookup(ids))}
        unknown = [i for i in ids if i not in found]
        if unknown:
            raise HTTPException(422, f"Unknown place ids: {', '.join(unknown)}")
        first = found[body.place_ids[0]]
        season = await weather_service.days((first.lat, first.lon), body.start_date, body.days)
        return await run_in_threadpool(
            build_plan,
            [found[i] for i in dict.fromkeys(body.place_ids)],
            body.start_date,
            body.days,
            body.pace,
            found.get(body.hotel_id),
            wet=frozenset(i for i, day in enumerate(season) if day.wet),
        )

    @app.post("/api/season", response_model=list[SeasonDay])
    async def season(body: SeasonIn):
        return await weather_service.days(body.at, body.start_date, body.days)

    @app.post("/api/route", response_model=RouteOut)
    async def route(body: RouteIn):
        km, minutes, from_roads = await road_service.drive(body.start, body.end)
        city, found = fares.options(
            body.start, body.end, km, minutes, body.when.hour, body.when.weekday()
        )
        return RouteOut(
            city=city,
            km=round(km, 1),
            from_roads=from_roads,
            checked=fares.CHECKED,
            options=found,
        )

    @app.post("/api/transit", response_model=TransitOut)
    async def directions(body: RouteIn):
        try:
            found = await transit_service.journey(body.start, body.end, body.when, body.zone)
        except Unavailable as error:
            raise HTTPException(502, str(error)) from error
        return TransitOut(journey=found)

    @app.post("/api/walk", response_model=WalkOut)
    async def walking(body: WalkIn):
        try:
            found = await transit_service.walk(body.start, body.end)
        except Unavailable as error:
            raise HTTPException(502, str(error)) from error
        return WalkOut(walk=found)

    @app.post("/api/drive", response_model=WalkOut)
    async def driving(body: WalkIn):
        try:
            found = await road_service.directions(body.start, body.end)
        except Unavailable as error:
            raise HTTPException(502, str(error)) from error
        return WalkOut(walk=found)

    @app.post("/api/open", response_model=list[OpenNow])
    def opened(body: OpenIn):
        return [open_now(hours, body.at) for hours in body.hours]

    @app.get("/api/config")
    async def config():
        return {"saving": store is not None}

    @app.post("/api/schedule", response_model=TripOut)
    async def reschedule(body: TripIn):
        return timed(body, await resolve(body))

    async def write(trip: TripIn, user_id: str, database: TripStore, trip_id: UUID | None):
        found = await resolve(trip)
        await run_in_threadpool(database.save_places, found)
        try:
            saved = await run_in_threadpool(
                database.save_trip, user_id, TripRecord(**trip.model_dump()), trip_id
            )
        except TooManyTrips as error:
            raise HTTPException(409, "Delete an old trip before saving a new one.") from error
        if not saved:
            raise HTTPException(404, "Trip not found.")
        return {"trip_id": saved}

    @app.post("/api/trips")
    async def create_trip(body: TripIn, user_id: User, database: Store):
        return await write(body, user_id, database, None)

    @app.put("/api/trips/{trip_id}")
    async def update_trip(trip_id: UUID, body: TripIn, user_id: User, database: Store):
        return await write(body, user_id, database, trip_id)

    @app.get("/api/trips")
    def list_trips(user_id: User, database: Store):
        return database.list_trips(user_id)

    @app.get("/api/trips/{trip_id}", response_model=TripOut)
    def get_trip(trip_id: UUID, user_id: User, database: Store):
        if not (found := database.get_trip(user_id, trip_id)):
            raise HTTPException(404, "Trip not found.")
        return timed(*found)

    @app.delete("/api/trips/{trip_id}", status_code=204)
    def delete_trip(trip_id: UUID, user_id: User, database: Store):
        if not database.delete_trip(user_id, trip_id):
            raise HTTPException(404, "Trip not found.")

    @app.post("/api/trips/{trip_id}/share")
    def share_trip(trip_id: UUID, user_id: User, database: Store):
        if not (share_id := database.share(user_id, trip_id)):
            raise HTTPException(404, "Trip not found.")
        return {"share_id": share_id}

    @app.get("/api/shared/{share_id}", response_model=TripOut)
    def shared_trip(share_id: str, database: Store):
        if len(share_id) != 16 or not (found := database.get_shared(share_id)):
            raise HTTPException(404, "This shared trip does not exist.")
        return timed(*found)

    @app.get("/")
    async def index():
        return FileResponse(STATIC / "index.html")

    @app.get("/sw.js")
    async def service_worker():
        return FileResponse(STATIC / "sw.js", media_type="text/javascript")

    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    return app


app = create_app()
