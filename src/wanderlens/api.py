import datetime as dt
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from wanderlens.extract import extract_mentions, is_link_only
from wanderlens.places import Place, PlaceService
from wanderlens.planner import Plan, build_plan

STATIC = Path(__file__).parent / "static"


class TextIn(BaseModel):
    text: str = Field(max_length=10_000)


class MentionsOut(BaseModel):
    kind: Literal["link", "text"]
    mentions: list[str]


class SearchIn(BaseModel):
    query: str = Field(min_length=2, max_length=120)
    city: str = Field(default="", max_length=80)


class PlanIn(BaseModel):
    place_ids: list[str] = Field(min_length=1, max_length=25)
    start_date: dt.date
    days: int = Field(ge=1, le=7)
    pace: Literal["relaxed", "balanced", "packed"] = "balanced"
    hotel_id: str | None = None


def create_app(places: PlaceService | None = None) -> FastAPI:
    app = FastAPI(title="WanderLens")
    service = places or PlaceService()

    async def guard(call):
        try:
            return await call
        except httpx.HTTPError as error:
            raise HTTPException(502, "OpenStreetMap search is unavailable. Try again.") from error

    @app.middleware("http")
    async def revalidate(request: Request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-cache"
        return response

    @app.get("/api/health")
    async def health():
        return {"status": "ok"}

    @app.post("/api/mentions", response_model=MentionsOut)
    async def mentions(body: TextIn):
        if is_link_only(body.text):
            return MentionsOut(kind="link", mentions=[])
        return MentionsOut(kind="text", mentions=extract_mentions(body.text))

    @app.post("/api/places/search", response_model=list[Place])
    async def search(body: SearchIn):
        return await guard(service.search(body.query, body.city))

    @app.post("/api/plan", response_model=Plan)
    async def plan(body: PlanIn):
        ids = body.place_ids + ([body.hotel_id] if body.hotel_id else [])
        found = {p.place_id: p for p in await guard(service.lookup(ids))}
        unknown = [i for i in ids if i not in found]
        if unknown:
            raise HTTPException(422, f"Unknown place ids: {', '.join(unknown)}")
        return await run_in_threadpool(
            build_plan,
            [found[i] for i in dict.fromkeys(body.place_ids)],
            body.start_date,
            body.days,
            body.pace,
            found.get(body.hotel_id),
        )

    @app.get("/")
    async def index():
        return FileResponse(STATIC / "index.html")

    @app.get("/sw.js")
    async def service_worker():
        return FileResponse(STATIC / "sw.js", media_type="text/javascript")

    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    return app


app = create_app()
