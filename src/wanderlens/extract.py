"""Find likely place names in caption or OCR text, with no model.

These are only suggestions: the user edits them, and nothing becomes a place until
OpenStreetMap returns a match for it.
"""

import re

MAX_MENTIONS = 20

_URL = re.compile(r"https?://\S+")
_BULLET = re.compile(r"^\s*(?:📍|📌|➡️|👉|✅|•|·|\*|-|–|\d{1,2}[.):]|\d️⃣)\s*")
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
