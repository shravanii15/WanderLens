"""Drive the running app as an iPhone user. Uses the real OpenStreetMap service.

Run the server first, then: python scripts/e2e.py http://127.0.0.1:8765
"""

import base64
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1]
OUT = Path(".cache/e2e")
OUT.mkdir(parents=True, exist_ok=True)
# keeps the welcome tour from covering the pages under test
SEEN = "localStorage.setItem('wanderlens-tour', '1')"
SHOT = """<body style="font:32px sans-serif;padding:30px;background:#fff;color:#000">
<p>&bull; Central Park</p><p>&bull; Levain Bakery</p><p>&bull; Grand Central Terminal</p></body>"""

with sync_playwright() as p:
    browser = p.webkit.launch()
    fake = browser.new_page(viewport={"width": 600, "height": 400})
    fake.set_content(SHOT)
    fake.screenshot(path=OUT / "input.png")

    newcomer = browser.new_context(**p.devices["iPhone 13"]).new_page()
    newcomer.goto(BASE)
    newcomer.wait_for_selector("#opener")
    newcomer.screenshot(path=OUT / "opener.png")
    newcomer.click("#opener >> text=Get started")
    newcomer.screenshot(path=OUT / "opener-form.png")
    newcomer.click("#opener >> text=Continue without an account")
    newcomer.wait_for_selector("#tour")
    for _ in range(5):
        newcomer.click("#tour >> text=Next")
    newcomer.screenshot(path=OUT / "tour.png")
    newcomer.click("#tour >> text=Later")
    newcomer.wait_for_selector("#tour", state="detached")
    print("tour: ok")
    newcomer.close()

    page = browser.new_context(**p.devices["iPhone 13"]).new_page()
    page.add_init_script(SEEN)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE)
    page.click("nav button[data-view=new]")
    page.wait_for_timeout(600)
    page.screenshot(path=OUT / "step1.png")

    page.set_input_files("#photos", str(OUT / "input.png"))
    page.wait_for_selector("#work .scan img")
    page.wait_for_timeout(300)
    page.screenshot(path=OUT / "scanning.png")
    page.wait_for_selector("#mentions li", timeout=90_000)
    ocr = page.eval_on_selector_all("#mentions input", "els => els.map(e => e.value)")
    print("read from screenshot:", ocr)

    page.click("summary >> text=Paste text")
    page.fill("#text", "📍 Museum of Modern Art\n📍 Katz's Delicatessen\n📍 Brooklyn Bridge")
    page.click("#read")
    page.wait_for_function("document.querySelectorAll('#mentions li').length >= 6")
    page.click("#find")
    page.wait_for_selector("#next", timeout=60_000)
    for box in page.query_selector_all(".match"):
        print("match:", box.inner_text().replace("\n", " | "))
    page.wait_for_timeout(5000)
    print("photos on check screen:", page.locator("#matches .cover.loaded").count())
    page.screenshot(path=OUT / "step2.png")
    page.click("#next")
    page.fill("#start", "2027-01-04")
    page.wait_for_timeout(600)
    page.screenshot(path=OUT / "step3.png")

    page.click("summary >> text=Add your hotel")
    page.fill("#hotel", "Hilton Garden Inn Staten Island")
    page.click("#hotel-find")
    page.click("#hotel-result button.result >> nth=0", timeout=60_000)
    page.click("#make")
    page.wait_for_selector("#work .route")
    page.wait_for_timeout(600)
    page.screenshot(path=OUT / "planning.png")
    page.wait_for_selector("#plan h3", timeout=60_000)
    page.wait_for_timeout(2500)
    print(page.inner_text("#plan"))
    overflow = "document.documentElement.scrollWidth - window.innerWidth"
    page.wait_for_selector("#plan .season", timeout=60_000)
    print("season:", page.inner_text(".season >> nth=0").replace("\n", " | "))
    print("horizontal overflow px:", page.evaluate(overflow))
    print("get-there buttons:", page.locator("button.go").count())
    page.wait_for_timeout(2500)
    page.screenshot(path=OUT / "plan.png")
    page.screenshot(path=OUT / "full.png", full_page=True)

    page.click("#written")
    page.wait_for_selector("#sheet .written .tl")
    print("itinerary:", page.inner_text("#sheet .written >> nth=0").replace("\n", " | ")[:500])
    page.wait_for_timeout(2500)
    page.screenshot(path=OUT / "written.png")
    page.locator("#sheet .tl-stop").first.scroll_into_view_if_needed()
    page.wait_for_timeout(2500)
    page.screenshot(path=OUT / "written2.png")
    (OUT / "written.txt").write_text(page.inner_text("#results"), encoding="utf-8")
    page.click("#sheet button.steps >> nth=0")
    page.wait_for_selector("#sheet .journey li", timeout=60_000)
    page.locator("#sheet .journey").first.scroll_into_view_if_needed()
    page.wait_for_timeout(1500)
    page.screenshot(path=OUT / "steps.png")
    page.locator("#sheet .journey").first.screenshot(path=OUT / "journey.png")
    page.click("#sheet .day-tabs button >> nth=1")
    page.click("#sheet >> text=Close")
    page.click("#help-tab")
    page.fill("#landing", "2027-01-04T14:00")
    page.click("#arrive")
    page.wait_for_selector("#sheet .journey li", timeout=60_000)
    page.wait_for_timeout(1500)
    page.screenshot(path=OUT / "arrival.png")
    print("arrival:", page.inner_text("#results").replace("\n", " | ")[:1500])
    page.click("#sheet >> text=Close")
    page.click("nav button[data-view=plan]")
    page.click("#play-day")
    page.wait_for_selector("#player")
    page.wait_for_function(
        "document.querySelector('#player p')?.textContent.includes('First')", timeout=60_000
    )
    page.wait_for_timeout(2500)
    page.screenshot(path=OUT / "playing.png")
    page.click("#player >> text=Stop")
    page.wait_for_selector("#player", state="detached")
    print("play my day: ok")

    page.click("button.ticket >> nth=0")
    page.wait_for_selector("#sheet img.ticket-image")
    page.wait_for_timeout(500)
    page.locator("#sheet img.ticket-image").screenshot(path=OUT / "ticket.png")
    page.click("#sheet .stamp-button >> nth=0")
    page.wait_for_selector("#sheet .stamp-button.on")
    page.wait_for_selector(".slam")
    page.wait_for_timeout(400)
    page.screenshot(path=OUT / "slam.png")
    page.click("#sheet .stamp-button >> nth=1")
    page.wait_for_function("document.querySelectorAll('#sheet .stamp-button.on').length === 2")
    page.wait_for_timeout(1500)
    card = page.get_attribute("#sheet img.ticket-image", "src")
    (OUT / "stamped.png").write_bytes(base64.b64decode(card.split(",")[1]))
    page.click("#sheet >> text=Close")
    page.once("dialog", lambda d: d.accept())
    page.click("#replan")
    page.wait_for_selector("#status:has-text('Plan updated')", timeout=60_000)
    print("re-planned: True")

    # change the trip: reorder, fix a time, add a flight and a day, one save
    page.click("#edit")
    first = page.inner_text(".stop strong >> nth=0")
    page.click("#sheet button[aria-label$=later] >> nth=0")
    page.fill("#sheet input[aria-label^='Time for'] >> nth=0", "11:15")
    page.locator("#sheet input[aria-label^='Time for']").first.dispatch_event("change")
    page.click("#sheet >> text=+ Flight or note >> nth=0")
    page.fill("#sheet input[aria-label='Flight or note'] >> nth=0", "Flight AA 100 lands")
    page.click("#sheet >> text=+ Add a day")
    page.screenshot(path=OUT / "change.png")
    page.click("#sheet >> text=Save changes")
    page.wait_for_function("document.querySelector('#save').textContent.includes('Saved')")
    assert page.inner_text(".stop strong >> nth=0") != first
    page.click("#day-chips >> text=All")
    text = page.inner_text("#plan")
    assert "Flight AA 100 lands" in text and "11:15" in text and "Your time" in text
    print("changed and saved: True")
    page.reload()
    page.click("nav button[data-view=plan]")
    page.wait_for_selector("#plan h3")
    print("plan kept after reload: True")

    page.click("#trips-tab")
    page.wait_for_selector(".trip .open")
    print("saved trips:", page.inner_text("#trips").replace("\n", " | "))
    page.screenshot(path=OUT / "trips.png")

    # share: a different browser with no saved data opens the link
    page.click(".trip .open")
    page.wait_for_selector("#plan h3")
    page.evaluate("() => { navigator.share = async data => { window.shared = data.url } }")
    page.click("#share")
    page.wait_for_function("window.shared")
    friend = browser.new_context(**p.devices["iPhone 13"]).new_page()
    friend.add_init_script(SEEN)
    friend.on("pageerror", lambda e: errors.append(str(e)))
    friend.goto(page.evaluate("window.shared"))
    friend.wait_for_selector("#plan h3")
    print(
        "friend sees:",
        friend.inner_text("#plan-title"),
        "| edit buttons:",
        friend.locator(".tools").count(),
    )
    helper = browser.new_context(
        **p.devices["iPhone 13"],
        geolocation={"latitude": 40.758, "longitude": -73.9855},
        permissions=["geolocation"],
    ).new_page()
    helper.add_init_script(SEEN)
    helper.on("pageerror", lambda e: errors.append(str(e)))
    helper.goto(BASE)
    helper.click("#help-tab")
    helper.wait_for_selector("#guide details")
    print("emergency:", helper.inner_text("a.sos"))
    helper.click("#nearby button >> text=Pharmacy")
    helper.wait_for_selector("#sheet a.go")  # usable at once
    helper.wait_for_selector("#results .spot, #results p:has-text('not answering')", timeout=60_000)
    helper.screenshot(path=OUT / "sheet.png")
    print("nearby:", helper.inner_text("#results").replace("\n", " | ")[:300])
    helper.click("#sheet >> text=Close")
    helper.click("#guide summary >> nth=0")
    helper.wait_for_timeout(600)
    helper.screenshot(path=OUT / "help.png", full_page=True)
    helper.fill("#where", "JFK Airport")
    helper.click("#where-find")
    helper.click("#where-results button >> nth=0", timeout=60_000)
    helper.wait_for_selector("#sheet .way", timeout=60_000)
    helper.wait_for_selector("#sheet .compare")
    print("compare:", helper.inner_text("#sheet .compare").replace("\n", " | "))
    helper.screenshot(path=OUT / "get-there.png")
    print("get there:", helper.inner_text("#results").replace("\n", " | ")[:700])
    # walk with me: stand a few blocks away, then arrive
    walker = browser.new_context(
        **p.devices["iPhone 13"],
        geolocation={"latitude": 40.758, "longitude": -73.9855},
        permissions=["geolocation"],
    )
    walker.add_init_script(SEEN)
    on_foot = walker.new_page()
    on_foot.on("pageerror", lambda e: errors.append(str(e)))
    on_foot.goto(BASE)
    on_foot.wait_for_timeout(1500)
    on_foot.evaluate(
        "() => walkWith({ name: 'MoMA', lat: 40.7614, lon: -73.9776, place_id: 'N1', wikidata: 'Q188740' })"
    )
    on_foot.wait_for_selector("#walk .walk-dot", timeout=60_000)
    on_foot.wait_for_selector("#walk .walk-eta strong:not(:empty)", timeout=60_000)
    on_foot.wait_for_timeout(16000)  # overview, then down to the walker, and the sight photos
    print("map:", on_foot.get_attribute("#walk .walk-map", "data-kind"))
    on_foot.screenshot(path=OUT / "walk.png")
    print("walking:", on_foot.inner_text("#walk .walk-top").replace("\n", " | "))
    on_foot.click("#walk >> text=Steps")
    print("steps:", on_foot.inner_text("#walk .walk-panel").replace("\n", " | "))
    on_foot.screenshot(path=OUT / "steps.png")
    on_foot.click("#walk >> text=Steps")
    on_foot.click("#walk >> text=Food")
    on_foot.wait_for_timeout(9000)
    on_foot.screenshot(path=OUT / "food.png")
    spots = on_foot.locator("#walk .walk-spot")
    print("food along the way:", spots.count())
    if spots.count():
        spots.first.dispatch_event("click")
        print("spot:", on_foot.inner_text("#walk .walk-panel").replace("\n", " | ")[:200])
    on_foot.click("#walk >> text=Food")
    on_foot.click("#walk .walk-style")
    on_foot.click("#walk .looks >> text=Night")
    on_foot.wait_for_timeout(2500)
    on_foot.screenshot(path=OUT / "night.png")
    on_foot.click("#walk .looks >> text=Garden")
    on_foot.wait_for_timeout(1500)
    on_foot.screenshot(path=OUT / "garden.png")
    on_foot.click("#walk .looks >> text=Candy")
    on_foot.click("#walk .walk-style")
    on_foot.click("#walk >> text=Camera")
    on_foot.wait_for_selector("#walk.lens")
    on_foot.evaluate(
        "() => { const e = new Event('deviceorientation'); "
        "Object.defineProperty(e, 'webkitCompassHeading', { value: 0 }); dispatchEvent(e); }"
    )
    on_foot.wait_for_timeout(600)
    on_foot.screenshot(path=OUT / "lens.png")
    print("lens:", on_foot.inner_text("#walk").replace("\n", " | "))
    walker.set_geolocation({"latitude": 40.76139, "longitude": -73.97761})
    on_foot.wait_for_selector("#walk .arrival")
    on_foot.wait_for_timeout(4500)  # photo in, confetti gone
    print("arrived:", on_foot.inner_text("#walk .arrival").replace("\n", " | "))
    on_foot.screenshot(path=OUT / "arrived.png")
    on_foot.click("#walk >> text=Done")
    on_foot.wait_for_selector("#walk", state="detached")
    print("walk: ok")
    extra = walker.new_page()
    extra.on("pageerror", lambda e: errors.append(str(e)))
    extra.goto(BASE)
    extra.wait_for_timeout(1500)
    extra.click("#today-tab")
    extra.click("#view-today .avatar")
    extra.click("#me >> text=New here?")
    extra.fill("#me input[aria-label='Your name']", "Sam")
    extra.fill("#me input[aria-label='Email']", f"e2e{time.time_ns()}@example.com")
    extra.fill("#me input[aria-label='Password']", "correct horse")
    extra.screenshot(path=OUT / "signup.png")
    extra.click("#me >> text=Create account")
    extra.wait_for_selector("#me .recovery")
    print(
        "account:",
        extra.inner_text("#me-title"),
        "| code length:",
        len(extra.inner_text("#me .recovery")),
    )
    extra.screenshot(path=OUT / "me.png", full_page=True)
    extra.reload()
    extra.click("#view-today .avatar")
    extra.wait_for_selector("#me >> text=Sign out")
    print("still signed in after reload: True")
    extra.click("#me >> text=Sign out")
    extra.wait_for_selector("#view-today .avatar:has-text('👤')")
    print("signed out: True")
    extra.click("#help-tab")
    extra.click("#ask")
    extra.fill("#sheet input", "how do I set my home address?")
    extra.click("#sheet .ask-row button")
    print("ask:", extra.inner_text("#sheet .ask-answer >> nth=0").replace("\n", " | "))
    extra.fill("#sheet input", "who won the cricket")
    extra.press("#sheet input", "Enter")
    print("ask unknown:", extra.inner_text("#sheet .ask-answer >> nth=0").replace("\n", " | "))
    extra.fill("#sheet input", "can I use it for driving?")
    extra.press("#sheet input", "Enter")
    extra.screenshot(path=OUT / "ask.png")
    extra.click("#sheet >> text=Close")
    extra.click("#today-tab")
    extra.click("#safety")
    extra.click("#sheet >> text=Now")
    extra.wait_for_selector("#call .answer")
    extra.screenshot(path=OUT / "call.png")
    extra.click("#call .answer")
    extra.wait_for_timeout(1500)
    print("call:", extra.inner_text("#call").replace("\n", " | "))
    extra.click("#call .decline")
    extra.wait_for_selector("#call", state="detached")
    extra.evaluate(
        "() => { state.trip = { city: 'New York' }; state.plan = { days: [{ date: '2026-12-28', stops: ["
        "{ arrive: '10:00', place: { place_id: 'N1', name: 'Central Park', lat: 40.7812, lon: -73.9665, wikidata: 'Q160409', category: 'park' } },"
        "{ arrive: '13:00', place: { place_id: 'N2', name: 'MoMA', lat: 40.7614, lon: -73.9776, wikidata: 'Q188740', category: 'museum' } }] }] };"
        "localStorage.setItem('wanderlens-stamps', JSON.stringify(['2026-12-28|N1'])); }"
    )
    extra.click("#movie")
    extra.set_input_files("#sheet .shots li >> nth=1 >> input", str(OUT / "call.png"))
    extra.wait_for_selector("#sheet .shots >> text=Added")
    extra.screenshot(path=OUT / "shots.png")
    extra.click("#sheet >> text=Film my day")
    extra.wait_for_timeout(5500)
    extra.screenshot(path=OUT / "movie.png")
    extra.wait_for_selector(
        "#sheet video, #sheet p:has-text('cannot'), #sheet p:has-text('can play')", timeout=60_000
    )
    print(
        "movie:",
        extra.evaluate(
            "async () => { const v = document.querySelector('#sheet video'); if (!v) return document.querySelector('#sheet p').textContent;"
            "const b = await (await fetch(v.src)).blob(); return b.type + ' ' + b.size + ' bytes'; }"
        ),
    )
    on_foot.click("#today-tab")
    on_foot.click("#regulars button >> text=Home")
    on_foot.fill("#sheet input", "Katz's Delicatessen")
    on_foot.click("#sheet >> text=Find it")
    on_foot.click("#sheet button.result >> nth=0", timeout=60_000)
    print("today:", on_foot.inner_text("#regulars").replace("\n", " | "))
    on_foot.wait_for_selector("#pop")
    on_foot.wait_for_timeout(700)
    on_foot.screenshot(path=OUT / "popup.png")
    print("pop-up:", on_foot.inner_text("#pop").replace("\n", " | "))
    on_foot.click("#pop")
    on_foot.wait_for_selector("#pop", state="detached")
    on_foot.click("#decide >> text=I'm hungry")
    on_foot.wait_for_selector(
        "#today-pick .pick, #today-pick .hint:has-text('not')", timeout=60_000
    )
    on_foot.wait_for_timeout(2000)
    print("pick:", on_foot.inner_text("#today-pick").replace("\n", " | ")[:200])
    on_foot.screenshot(path=OUT / "today.png")
    on_foot.evaluate(
        "() => { window.scrollTo(0, 0); document.querySelector('#today-pick').replaceChildren(); }"
    )
    on_foot.wait_for_timeout(2000)
    on_foot.screenshot(path=OUT / "today-top.png")
    on_foot.click("#magic")
    on_foot.evaluate(
        "() => { window.turn = setInterval(() => { const e = new Event('deviceorientation'); "
        "Object.defineProperty(e, 'webkitCompassHeading', { value: 30 }); dispatchEvent(e); }, 200); }"
    )
    on_foot.wait_for_selector("#lens .lens-label:visible", timeout=60_000)
    on_foot.wait_for_timeout(4000)
    on_foot.screenshot(path=OUT / "magic.png")
    print("magic:", on_foot.inner_text("#lens").replace("\n", " | ")[:300])
    on_foot.locator("#lens .lens-label:visible").last.click()
    on_foot.wait_for_selector(
        "#lens .lens-story a, #lens .lens-story p:has-text('No story')", timeout=60_000
    )
    on_foot.wait_for_timeout(2500)
    on_foot.screenshot(path=OUT / "story.png")
    print("story:", on_foot.inner_text("#lens .lens-card").replace("\n", " | ")[:300])
    on_foot.click("#lens .lens-end")
    print("hero:", on_foot.inner_text("#today-hero").replace("\n", " | "))
    # I'm lost: a text with the place already written
    on_foot.evaluate(
        "() => localStorage.setItem('wanderlens-family', JSON.stringify({name: 'Sam', phone: '+15550100'}))"
    )
    on_foot.click("#view-today .lost-button")
    on_foot.wait_for_function(
        "document.querySelector('#sheet a[href^=\"sms:\"]')?.href.includes('maps')", timeout=30_000
    )
    print("lost:", on_foot.inner_text("#results").replace("\n", " | ")[:200])
    on_foot.screenshot(path=OUT / "lost.png")
    on_foot.click("#sheet >> text=Close")
    # talk to me: the same answers without a microphone
    on_foot.evaluate("() => openVoice()")
    on_foot.click("#sheet >> text=Read my day")
    on_foot.wait_for_function("document.querySelector('.voice-reply').textContent.length > 3")
    print("voice:", on_foot.inner_text(".voice-reply")[:160])
    on_foot.screenshot(path=OUT / "voice.png")
    on_foot.click("#sheet >> text=Close")
    # simple mode: few big buttons
    on_foot.evaluate("() => openSimple()")
    print("simple:", on_foot.inner_text("#simple").replace("\n", " | ")[:200])
    on_foot.screenshot(path=OUT / "simple.png")
    on_foot.click("#simple >> text=Take me somewhere")
    on_foot.fill("#sheet .simple-input", "Bryant Park")
    on_foot.click("#sheet >> text=Find it")
    on_foot.wait_for_selector("#sheet .big-result", timeout=60_000)
    on_foot.screenshot(path=OUT / "simple-find.png")
    on_foot.click("#sheet >> text=Close")
    on_foot.once("dialog", lambda d: d.accept())
    on_foot.click("#simple >> text=For family")
    on_foot.click("#simple >> text=Leave simple mode")
    assert not on_foot.locator("#simple").count()
    print("page errors:", errors)
    browser.close()
