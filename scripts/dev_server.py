"""Run the app with a throwaway local Postgres kept in .cache (needs the dev extras)."""

import os
from pathlib import Path

import pgserver
import uvicorn

data = Path(".cache/pgdev").resolve()
data.parent.mkdir(exist_ok=True)
database = pgserver.get_server(data)
os.environ.setdefault("DATABASE_URL", database.get_uri())
uvicorn.run("wanderlens.api:app", app_dir="src", port=int(os.getenv("PORT", "8765")))
