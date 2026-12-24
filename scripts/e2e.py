"""Drive the running app as an iPhone user. Uses the real OpenStreetMap service.

Run the server first, then: python scripts/e2e.py http://127.0.0.1:8765
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1]
OUT = Path(".cache/e2e")
OUT.mkdir(parents=True, exist_ok=True)
SHOT = """<body style="font:32px sans-serif;padding:30px;background:#fff;color:#000">
<p>&bull; Central Park</p><p>&bull; Levain Bakery</p><p>&bull; Grand Central Terminal</p></body>"""

with sync_playwright() as p:
    browser = p.webkit.launch()
    fake = browser.new_page(viewport={"width": 600, "height": 400})
    fake.set_content(SHOT)
    fake.screenshot(path=OUT / "input.png")

    page = browser.new_context(**p.devices["iPhone 13"]).new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE)
    page.fill("#start", "2027-01-04")

    page.set_input_files("#photos", str(OUT / "input.png"))
    page.wait_for_selector("#mentions li", timeout=90_000)
    ocr = page.eval_on_selector_all("#mentions input", "els => els.map(e => e.value)")
    print("read from screenshot:", ocr)

    page.fill("#text", "📍 Museum of Modern Art\n📍 Katz's Delicatessen\n📍 Brooklyn Bridge")
    page.click("#read")
    page.wait_for_function("document.querySelectorAll('#mentions li').length >= 6")
    page.click("#find")
    page.wait_for_function("document.querySelectorAll('.match').length >= 6", timeout=60_000)
    page.wait_for_function("!document.querySelector('#find').disabled", timeout=60_000)
    for box in page.query_selector_all(".match"):
        select = box.query_selector("select")
        chosen = select.eval_on_selector("option:checked", "o => o.textContent") if select else None
        print(f"{box.query_selector('strong').inner_text()!r} -> {chosen}")

    page.click("#make")
    page.wait_for_selector("#plan h3", timeout=60_000)
    page.wait_for_timeout(2500)
    print(page.inner_text("#plan"))
    width = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    print("horizontal overflow px:", width)
    page.screenshot(path=OUT / "full.png", full_page=True)
    page.reload()
    print("plan kept after reload:", page.is_visible("#plan h3"))
    print("page errors:", errors)
    browser.close()
