"""Find likely place names in caption or OCR text, with no model.

These are only suggestions: the user edits them, and nothing becomes a place until
OpenStreetMap returns a match for it.
"""

import datetime as dt
import re

MAX_MENTIONS = 20

_URL = re.compile(r"https?://\S+")
_BULLET = re.compile(r"^\s*(?:📍|📌|➡️|👉|✅|•|·|\*|-|–|\d{1,2}[.):](?!\d)|\d️⃣)\s*")
# Text recognition often turns bullets into stray symbols or a lone "e" or "o".
_OCR_BULLET = re.compile(r"^(?:[+¢«»°®©¤>~=]+|[eo](?=\s+[A-Z]))\s+")
_PIN = re.compile(r"(?:📍|📌)\s*([^📍📌\n|•#]+)")
_CUT = re.compile(r"\s[-–—|]\s|:\s|\(|,|\.\s|!|\?")
_AT = re.compile(
    r"\b(?:at|visit|try|to)\s+((?:[A-Z0-9][\w'’&.]*)(?:\s+(?:of|the|de|and|&|[A-Z0-9][\w'’&.]*)){0,5})"
)
_NOISE = re.compile(
    r"^(?:follow|save|share|like|comment|link|tag|day \d|part \d|things|places|top \d|best|"
    r"where|how|what|this|here|my|the best|must|nyc$|new york$)",
    re.IGNORECASE,
)


def is_link_only(text: str) -> bool:
    return bool(_URL.search(text)) and not _URL.sub("", text).strip()


def _clean(raw: str) -> str:
    name = _CUT.split(raw.strip(), maxsplit=1)[0]
    name = re.sub(r"[#@]\w+", "", name)
    name = re.sub(r"[^\w\s'’&.\-]", "", name)
    name = re.sub(r"\s+", " ", name).strip(" .-'’")
    return re.sub(r"(?:\s+(?:and|of|the|de|&))+$", "", name)


def extract_mentions(text: str) -> list[str]:
    text = _URL.sub("", text)
    found: list[str] = []
    for line in text.splitlines():
        line = _OCR_BULLET.sub("• ", line.strip())
        if not line:
            continue
        pins = _PIN.findall(line)
        if pins:
            found += pins
        elif _BULLET.match(line):
            found.append(_BULLET.sub("", line))
        else:
            inline = _AT.findall(line)
            if inline:
                found += inline
            elif len(line.split()) <= 6 and line[:1].isupper():
                found.append(line)

    mentions: list[str] = []
    seen: set[str] = set()
    for raw in found:
        name = _clean(raw)
        if not 3 <= len(name) <= 60 or _NOISE.match(name) or name.lower() in seen:
            continue
        seen.add(name.lower())
        mentions.append(name)
    return mentions[:MAX_MENTIONS]


_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
_MONTH = r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?"
_DATE = re.compile(
    rf"\b(?:{_MONTH}\s+(\d{{1,2}})|(\d{{1,2}})\s+{_MONTH})(?:,?\s+(20\d\d))?\b", re.IGNORECASE
)
_DAY = re.compile(
    r"^\s*(?:day\s*\d{1,2}\b|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b,)",
    re.IGNORECASE,
)
_TIME = re.compile(
    r"^\s*(?:\d{1,2}(?::\d\d)?\s*(?:[ap]\.?m\.?)?\s*(?:[-\u2013\u2014]|to)?\s*)*"
    r"(?:\d{1,2}(?::\d\d\s*(?:[ap]\.?m\.?)?|\s*[ap]\.?m\.?))\s*[-\u2013\u2014:|]?\s*",
    re.IGNORECASE,
)
_DOING = re.compile(
    r"^(?:(?:morning|afternoon|evening|night|breakfast|brunch|lunch|dinner|drinks|stop)\s*[:\-\u2013]\s*)?"
    r"(?:(?:visit|explore|see|walk (?:around|through|across|to)|head (?:over )?to|go to|stroll (?:through|in)|"
    r"breakfast at|brunch at|lunch at|dinner at|drinks at|check ?in (?:at|to))\s+(?:the\s+)?)?",
    re.IGNORECASE,
)


def date_in(line: str, today: dt.date) -> dt.date | None:
    if not (found := _DATE.search(line)):
        return None
    month = _MONTHS.index((found[1] or found[4]).lower()) + 1
    day = int(found[2] or found[3])
    try:
        if found[5]:
            return dt.date(int(found[5]), month, day)
        # no year written: the next time that date comes round
        date = dt.date(today.year, month, day)
        return date if date >= today else date.replace(year=today.year + 1)
    except ValueError:
        return None


# flights, trains and check-ins happen when they happen: kept word for word
_FIXED = re.compile(
    r"\b(?:flight|departs?|departure|arrives?|arrival|boarding|check[ -]?(?:in|out)|train|amtrak|"
    r"shuttle|pick[ -]?up|drop[ -]?off|reservation|booking|confirmation|terminal|gate)\b"
    r"|\b[A-Z]{3}\s*(?:\u2192|->|\u2013|-|to)\s*[A-Z]{3}\b",
    re.IGNORECASE,
)
_CLOCK = re.compile(
    r"\b(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b\.?|\b([01]?\d|2[0-3]):([0-5]\d)\b", re.IGNORECASE
)


def time_in(line: str) -> str | None:
    """The first time written on the line, as HH:MM. Nothing is guessed."""
    if not (found := _CLOCK.search(line)):
        return None
    if found[4]:
        return f"{int(found[4]):02d}:{found[5]}"
    hour, minute = int(found[1]), int(found[2] or 0)
    if not 1 <= hour <= 12 or minute > 59:
        return None
    return f"{hour % 12 + (12 if found[3].lower() == 'p' else 0):02d}:{minute:02d}"


def split_itinerary(text: str, today: dt.date) -> list[dict]:
    """Days in the order written: place names with their times, and the fixed events."""

    def new_day(title: str, date: dt.date | None) -> dict:
        return {
            "title": title,
            "date": date,
            "places": [],
            "times": [],
            "events": [],
            "written": [],
        }

    days = [new_day("", None)]
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        date = date_in(line, today)
        fixed = _FIXED.search(line)
        # a heading is short and starts a day, by number, weekday or date
        heading = len(line) <= 60 and (
            _DAY.match(line) or (date and len(line.split()) <= 6 and not fixed)
        )
        if heading and not time_in(line):
            days.append(new_day(line, date))
            continue
        day = days[-1]
        day["written"].append(line[:200])
        if fixed:
            # a flight with its own date belongs to that day, wherever it is written
            if date and day["date"] != date:
                day = next((d for d in days if d["date"] == date), None)
                if not day:
                    day = new_day("", date)
                    days.append(day)
            day["events"].append({"time": time_in(line), "text": line[:200]})
            continue
        name = _DOING.sub("", _TIME.sub("", _BULLET.sub("", line)))
        for place in extract_mentions(f"- {name}" if name != line else line)[:1]:
            if place not in day["places"]:
                day["places"].append(place)
                day["times"].append(time_in(line))
    found = [d for d in days if d["places"] or d["events"]]
    # text before the first heading is a title page, not a day
    if len(found) > 1 and not found[0]["title"] and not found[0]["date"]:
        if found[0]["events"]:
            found[1]["events"] = found[0]["events"] + found[1]["events"]
        found = found[1:]
    if all(d["date"] for d in found):
        found.sort(key=lambda d: d["date"])
    for day in found:
        day["places"], day["times"] = day["places"][:12], day["times"][:12]
    return found[:7]
