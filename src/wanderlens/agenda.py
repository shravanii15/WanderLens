"""Read a fully written itinerary: timed entries with an end time, notes and an address.

The input is the text of a PDF, one visual line per row, a tab between columns and a form feed
between pages. Everything kept is the traveller's own wording; nothing is looked up or invented.
"""

import datetime as dt
import re

from pydantic import BaseModel, Field

from wanderlens.extract import date_in, time_in

MAX_ITEMS = 80


class Item(BaseModel):
    day: int = Field(ge=0, le=6)
    time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    end: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    title: str = Field(min_length=1, max_length=160)
    where: str = Field(default="", max_length=160)
    place_id: str | None = Field(default=None, pattern=r"^[NWR]\d{1,15}$")
    details: str = Field(default="", max_length=2000)
    then: str = Field(default="", max_length=300)
    warning: str = Field(default="", max_length=200)  # set by the planner, never by the reader


class Extra(BaseModel):
    """A page of guides, timetables or checklists, kept as written."""

    title: str = Field(max_length=120)
    text: str = Field(max_length=5000)


class Agenda(BaseModel):
    start_date: dt.date | None = None
    items: list[Item] = []
    about: list[str] = []  # per day: its heading and warnings
    extras: list[Extra] = []


_CLOCK = r"\d{1,2}:\d\d\s*[AaPp]\.?[Mm]\.?"
_START = re.compile(rf"^({_CLOCK}) ?(?:\t ?(.*))?$")
_END = re.compile(rf"^(?:to|until|[-\u2013\u2014])\s*({_CLOCK})\s*(.*)$")
_HEADER = re.compile(
    r"^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day|sday|nesday|rsday|urday)?\.?,?\s+(\d{1,2})\b(?![:/])"
)
_MAP = re.compile(r"^(.*?)\s*[\u00b7|\u2022]\s*Map\b")
_THEN = re.compile(r"^(?:\u2192|->|\u279c|\u27a1\ufe0f?)\s*(.+)$")
_BOX = re.compile(r"^[\u2610\u2611\u25a1\u25a2\u274f\u2751]\s*")
_PAGE = re.compile(r"\b\d{1,3}\s*/\s*\d{1,3}$")


def _rows(page: str) -> list[str]:
    """Lines with their spacing tidied; a tab still marks where a column ends."""
    rows = [
        "\t".join(" ".join(part.split()) for part in row.split("\t")) for row in page.splitlines()
    ]
    return [row.strip() for row in rows if row.strip() and not _PAGE.search(row)]


def _day_date(number: int, first: dt.date) -> int | None:
    """How many days after the first one the given day of the month falls."""
    for offset in range(31):
        if (first + dt.timedelta(days=offset)).day == number:
            return offset
    return None


# Some fonts draw their colon and arrow with symbols of their own, which carry no meaning as text.
_DIGIT_COLON = re.compile(r"(?<=\d)[\ue000-\uf8ff\ua789\u2236](?=\d\d)")
_OWN_ARROW = re.compile(r"(?<![^\s])[\ue000-\uf8ff](?=\s)")


def plain_symbols(text: str) -> str:
    return _OWN_ARROW.sub("\u2192", _DIGIT_COLON.sub(":", text))


def read_agenda(text: str, today: dt.date) -> Agenda | None:
    """None when the text is not written this way, so the simple reader can have it."""
    pages = plain_symbols(text).split("\f")
    first = next((date for row in _rows(pages[0]) if (date := date_in(row, today))), None)

    found: list[dict] = []
    about: dict[int, list[str]] = {}
    used_pages: set[int] = set()
    day: int | None = None
    heading: list[str] = []  # a day's title and warnings, until its first entry
    item: dict | None = None
    closing = False  # past the address line: only "how to get there" may follow

    for number, page in enumerate(pages):
        above = ""
        for row in _rows(page):
            line = row.replace("\t", " ")
            if header := _HEADER.match(line):
                if first is None:
                    first = today
                offset = _day_date(int(header[2]), first)
                if offset is None or offset > 6:
                    continue
                day, item = offset, None
                # the day's title is often set a touch higher than its date
                heading = [above, line] if above else [line]
                continue
            above = line
            if day is None:
                continue
            if start := _START.match(row):
                item = {
                    "day": day,
                    "time": time_in(start[1]),
                    "end": None,
                    "title": "",
                    "where": "",
                    "details": [],
                    "then": "",
                    "page": number,
                }
                found.append(item)
                closing = False
                # the title is the first column; a tag set beside it is kept as a note
                parts = [
                    part
                    for raw in (start[2] or "").split("\t")
                    if (part := _BOX.sub("", raw.strip()).strip())
                ]
                if parts:
                    item["title"], item["details"] = parts[0], parts[1:]
                continue
            if item is None:
                if heading and len(heading) < 6:
                    heading.append(line)
                continue
            if not item["end"] and (end := _END.match(line)):
                item["end"] = time_in(end[1])
                if heading:
                    about[item["day"]], heading = heading, []
                if not (line := _BOX.sub("", end[2]).strip()):
                    continue
            line = _BOX.sub("", line)
            if then := _THEN.match(line):
                item["then"] = then[1]
                closing = True
            elif closing:
                # a wrapped "how to get there" line; anything else belongs to no entry
                if item["then"] and not item["then"].endswith((".", "!", "?")):
                    item["then"] += f" {line}"
                else:
                    item = None
            elif not item["title"]:
                item["title"] = line
            elif address := _MAP.match(line):
                item["where"], closing = address[1], True
            else:
                item["details"].append(line)

    timed = [i for i in found if i["end"] and i["title"]]
    # entries with a start and an end are what mark this kind of document
    if len(timed) < 3:
        return None
    used_pages = {i["page"] for i in timed}
    items = [
        Item(
            day=i["day"],
            time=i["time"],
            end=i["end"],
            title=i["title"][:160],
            where=i["where"][:160],
            details="\n".join(i["details"])[:2000],
            then=i["then"][:300],
        )
        for i in timed[:MAX_ITEMS]
    ]
    days = max(i.day for i in items) + 1
    extras = []
    for number, page in enumerate(pages[1:], start=1):
        rows = [row.replace("\t", "   ") for row in _rows(page)]
        if number not in used_pages and len(rows) > 3 and len(extras) < 10:
            extras.append(Extra(title=rows[0][:120], text="\n".join(rows[1:])[:5000]))
    return Agenda(
        start_date=first,
        items=items,
        about=["\n".join(about.get(d, []))[:600] for d in range(days)],
        extras=extras,
    )
