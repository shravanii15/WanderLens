"""Every fact on the Help screen must carry a link to an official or named source."""

import json
from pathlib import Path
from urllib.parse import urlparse

GUIDES = Path(__file__).parents[1] / "src" / "wanderlens" / "static" / "guides"
ALLOWED = {
    "www.mta.info",
    "portal.311.nyc.gov",
    "www.newarkairport.com",
    "www.siferry.com",
    "www.ferry.nyc",
    "www.pib.gov.in",
    "www.opm.gov",
    "www.nyrr.org",
    "www.nyctourism.com",
    "cdnbbsr.s3waas.gov.in",
    "www.timessquarenyc.org",
}


def trusted(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme == "https" and parsed.hostname in ALLOWED


def test_every_city_card_line_has_a_trusted_source():
    guide = json.loads((GUIDES / "new-york.json").read_text(encoding="utf-8"))
    items = [item for section in guide["sections"] for item in section["items"]]
    assert items and all(item["text"] and trusted(item["source"]) for item in items)


def test_emergency_numbers_have_sources():
    numbers = json.loads((GUIDES / "emergency.json").read_text(encoding="utf-8"))
    assert {k: v["number"] for k, v in numbers.items()} == {
        "US": "911",
        "India": "112",
    }
    assert all(trusted(v["source"]) for v in numbers.values())


def test_every_holiday_has_a_trusted_source():
    for name in ("season-new-york.json", "season-india.json"):
        calendar = json.loads((GUIDES / name).read_text(encoding="utf-8"))
        assert calendar["dates"] and all(trusted(d["source"]) for d in calendar["dates"])
