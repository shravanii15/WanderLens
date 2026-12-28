"use strict";
// Change my trip: everything on one screen, on a copy. One Save rebuilds the whole plan.

function openEditor() {
  if (state.trip.agenda?.length) return editAgenda();
  const draft = structuredClone({ start_date: state.trip.start_date, days: state.trip.days, times: state.trip.times ?? {}, events: state.trip.events ?? [] });
  const places = new Map([...state.plan.days.flatMap((day) => day.stops.map((s) => s.place)), ...state.plan.skipped.map((s) => s.place)]
    .map((place) => [place.place_id, place]));
  const planned = new Map(state.plan.days.flatMap((day) => day.stops.map((s) => [s.place.place_id, s.arrive])));
  const before = JSON.stringify(draft);
  const box = openSheet("Change my trip");
  const sheet = $("sheet");
  const close = () => { if (JSON.stringify(draft) === before || confirm("Leave without saving your changes?")) sheet.remove(); };
  sheet.onclick = null; // a stray tap beside the sheet must not lose changes
  sheet.querySelector(".sheet-head button").onclick = close;

  const small = (text, label, run, disabled = false) => {
    const node = el("button", { className: "ghost", textContent: text, ariaLabel: label, disabled });
    node.onclick = run;
    return node;
  };
  const dateOf = (d) => new Date(Date.parse(`${draft.start_date}T12:00Z`) + d * 864e5).toISOString().slice(0, 10);

  const stopRow = (id, d, n) => {
    const name = places.get(id)?.name ?? "A place";
    const stops = draft.days[d];
    const time = el("input", { type: "time", value: draft.times[id] ?? "", ariaLabel: `Time for ${name}` });
    time.onchange = () => { if (time.value) draft.times[id] = time.value; else delete draft.times[id]; };
    const day = el("select", { ariaLabel: `Day for ${name}` },
      ...draft.days.map((_, i) => el("option", { value: i, textContent: `Day ${i + 1}`, selected: i === d })));
    day.onchange = () => { draft.days[Number(day.value)].push(...stops.splice(n, 1)); draw(); };
    const swap = (other) => { [stops[n], stops[other]] = [stops[other], stops[n]]; draw(); };
    return el("div", { className: "edit-row" }, el("strong", { textContent: name }),
      el("small", { textContent: draft.times[id] ? "Your time, never moved" : planned.has(id) ? `We picked ${planned.get(id)}. Type a time to fix it.` : "New" }),
      el("div", { className: "edit-tools" }, time, day,
        small("↑", `Move ${name} earlier`, () => swap(n - 1), n === 0),
        small("↓", `Move ${name} later`, () => swap(n + 1), n === stops.length - 1),
        small("✕", `Remove ${name}`, () => { stops.splice(n, 1); delete draft.times[id]; draw(); })));
  };

  const eventRow = (event) => {
    const time = el("input", { type: "time", value: event.time ?? "", ariaLabel: "Time of this flight or note" });
    time.onchange = () => { event.time = time.value || null; };
    const text = el("input", { value: event.text, maxLength: 200, placeholder: "Flight, train or check-in", ariaLabel: "Flight or note" });
    text.oninput = () => { event.text = text.value; };
    return el("div", { className: "edit-row" }, text, el("div", { className: "edit-tools" }, time,
      small("✕", "Remove this note", () => { draft.events.splice(draft.events.indexOf(event), 1); draw(); })));
  };

  const addPlace = (d) => {
    const input = el("input", { placeholder: "Add a place or address", ariaLabel: `Add a place to day ${d + 1}` });
    const found = el("div");
    const find = el("button", { className: "ghost", textContent: "Find" });
    find.onclick = () => busy(find, async () => {
      const query = input.value.trim();
      if (query.length < 2) throw new Error("Type the place or address.");
      const options = await api("POST", "/api/places/search", { query, city: state.trip.city });
      if (!options.length) throw new Error("Not found. Try the street address.");
      found.replaceChildren(...options.slice(0, 4).map((place) => {
        const pick = el("button", { className: "ghost result" }, el("strong", { textContent: place.name }), el("small", { textContent: place.address }));
        pick.onclick = () => {
          if (draft.days.flat().includes(place.place_id)) return status("That is already in your trip.");
          if (draft.days.flat().length >= MAX_PLACES) return status(`A trip can have at most ${MAX_PLACES} places.`);
          places.set(place.place_id, place);
          draft.days[d].push(place.place_id);
          draw();
        };
        return pick;
      }));
    });
    return el("div", { className: "edit-add" }, input, find, found);
  };

  function draw() {
    const scroll = sheet.querySelector(".sheet-body").scrollTop;
    const start = el("input", { type: "date", value: draft.start_date, ariaLabel: "First day" });
    start.onchange = () => { if (start.value) { draft.start_date = start.value; draw(); } };
    const days = draft.days.flatMap((stops, d) => [
      el("h3", { textContent: `Day ${d + 1}: ${dayName(dateOf(d))}` }),
      ...draft.events.filter((event) => event.day === d).map(eventRow),
      ...stops.map((id, n) => stopRow(id, d, n)),
      addPlace(d),
      el("div", { className: "edit-tools" },
        small("+ Flight or note", `Add a flight or note to day ${d + 1}`, () => { draft.events.push({ day: d, time: null, text: "" }); draw(); }),
        ...(draft.days.length > 1 ? [small("Remove day", `Remove day ${d + 1}`, () => {
          if ((stops.length || draft.events.some((e) => e.day === d)) && !confirm(`Remove day ${d + 1} and everything in it?`)) return;
          stops.forEach((id) => delete draft.times[id]);
          draft.days.splice(d, 1);
          draft.events = draft.events.filter((e) => e.day !== d);
          draft.events.forEach((e) => { if (e.day > d) e.day -= 1; });
          draw();
        })] : [])),
    ]);
    const more = small("+ Add a day", "Add a day", () => { draft.days.push([]); draw(); }, draft.days.length >= 7);
    // a new PDF takes this trip's place, not a second copy of it
    const file = el("input", { type: "file", accept: "application/pdf,.pdf", hidden: true });
    file.onchange = () => {
      const [chosen] = file.files;
      if (!chosen) return;
      const id = state.tripId;
      $("city").value = state.trip.city;
      sheet.remove();
      readItinerary(chosen, id).catch((error) => status(error.message));
    };
    const upload = small("📄 My itinerary changed: upload the new PDF", "Upload a new itinerary PDF", () => file.click());
    const save = el("button", { textContent: "Save changes", className: "edit-save" });
    save.onclick = () => busy(save, async () => {
      const kept = new Set(draft.days.flat());
      const trip = { ...state.trip, ...draft, events: draft.events.filter((e) => e.text.trim()) };
      const out = await api("POST", "/api/schedule", trip);
      const skipped = state.plan.skipped.filter((s) => !kept.has(s.place.place_id));
      sheet.remove();
      // nothing from the old plan is left behind: weather, map, written plan and saved copy
      season = { key: "", days: [] };
      setTrip({ ...out, plan: { ...out.plan, skipped } }, { tripId: state.tripId, dirty: true });
      show("plan");
      if (saving) await saveTrip();
      notify("✅", "Your plan is updated", "Times, map and written plan all match your changes.");
    });
    box.replaceChildren(upload, file, el("label", {}, "First day", start), ...days, more, save);
    sheet.querySelector(".sheet-body").scrollTop = scroll;
  }
  draw();
}
