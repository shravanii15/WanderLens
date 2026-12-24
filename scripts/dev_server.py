"""Run the app with a throwaway local Postgres kept in .cache (needs the dev extras)."""

import os
from pathlib import Path

import pgserver
import uvicorn

database = pgserver.get_server(Path(".cache/pgdev").resolve())
os.environ.setdefault("DATABASE_URL", database.get_uri())
uvicorn.run("wanderlens.api:app", app_dir="src", port=int(os.getenv("PORT", "8765")))
