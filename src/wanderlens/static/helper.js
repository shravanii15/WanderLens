"use strict";
// The assistant: changes and explains the trip from plain sentences. Plain rules on the phone,
// no AI service, and nothing changes until the person taps Yes.

const UNDO = "wanderlens-undo";

const HELPER_FILLER = new Set("the a an my our to at on of for and with in it please can you i we is are was be will want need move change shift push delete remove cancel skip drop add put plan reschedule time today tomorrow day when where what tell me about visit stop thing event next home near nearest".split(" "));
const nameWords = (text) => (text.toLowerCase().replace(/['’]/g, "").match(/[a-z0-9]+/g) ?? []).filter((word) => !HELPER_FILLER.has(word));

const tripDate = (d) => new Date(Date.parse(`${state.trip.start_date}T12:00Z`) + d * 864e5).toISOString().slice(0, 10);
const tripToday = () => Math.round((Date.parse(localNow().slice(0, 10)) - Date.parse(state.trip.start_date)) / 864e5);
const minutesOfDay = (clock) => (clockMinutes(clock) < 180 ? 1440 : 0) + clockMinutes(clock);
const entryLine = (item) => `${item.title}, ${dayName(tripDate(item.day))}${item.time ? ` at ${shortClock(item.time)}` : ""}`;

// "8 pm", "8:30", "noon". A bare small number is taken as afternoon or evening.
function clockIn(text) {
  if (/\bnoon\b/.test(text)) return "12:00";
  if (/\bmidnight\b/.test(text)) return "00:00";
  const found = /\b(?:to|at|for)\s+(\d{1,2})(?:[:. ](\d{2}))?\s*(a ?m|p ?m)?\b/.exec(text) ?? /\b(\d{1,2})(?:[:. ](\d{2}))?\s*(a ?m|p ?m)\b/.exec(text) ?? /\b(\d{1,2}):(\d{2})()/.exec(text);
  if (!found) return "";
  let hour = Number(found[1]);
  const half = found[3]?.[0];
  if (hour > 23 || Number(found[2] ?? 0) > 59) return "";
  if (half === "p" && hour < 12) hour += 12;
  if (half === "a" && hour === 12) hour = 0;
  if (!half && hour >= 1 && hour <= 7) hour += 12;
  return `${String(hour).padStart(2, "0")}:${found[2] ?? "00"}`;
}

// Which day of the trip is meant, or null when none is said.
function dayIn(text) {
  const count = state.trip.days.length;
  const within = (d) => (d >= 0 && d < count ? d : -1);
  if (/\btomorrow\b/.test(text)) return within(tripToday() + 1);
  if (/\btoday\b|\btonight\b/.test(text)) return within(tripToday());
  const numbered = /\bday (\d)\b/.exec(text);
  if (numbered) return within(Number(numbered[1]) - 1);
  const dated = /\b(?:dec(?:ember)?|jan(?:uary)?) (\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)\b(?! (?:street|st|ave))/.exec(text);
  if (dated) {
    const day = Number(dated[1] ?? dated[2]);
    return Array.from({ length: count }, (_, d) => d).find((d) => Number(tripDate(d).slice(8)) === day) ?? -1;
  }
  return null;
}

const withoutWhen = (text) => text
  .replace(/\b(?:on )?(?:today|tonight|tomorrow|day \d|(?:dec(?:ember)?|jan(?:uary)?) \d{1,2}|the \d{1,2}(?:st|nd|rd|th))\b/g, " ")
  .replace(/\b(?:to|at|for) (?:\d{1,2}(?:[:. ]\d{2})?\s*(?:a ?m|p ?m)?|noon|midnight)(?![a-z0-9])/g, " ")
  .replace(/\b\d{1,2}(?:[:. ]\d{2})?\s*(?:a ?m|p ?m)\b/g, " ")
  .replace(/\s+/g, " ").trim();

// The entries that best fit the words, today's and later ones first.
function entriesNamed(text) {
  const words = nameWords(text);
  if (!words.length) return [];
  const scored = state.trip.agenda.map((item) => {
    const title = nameWords(item.title), where = nameWords(item.where ?? "");
    const score = words.reduce((sum, word) => sum + (title.some((t) => t.startsWith(word) || (word.length > 3 && t.includes(word))) ? 2 : where.includes(word) ? 1 : 0), 0);
    return { item, score };
  }).filter((hit) => hit.score > 0);
  const best = Math.max(0, ...scored.map((hit) => hit.score));
  const hits = scored.filter((hit) => hit.score === best).map((hit) => hit.item);
  const ahead = hits.filter((item) => item.day >= tripToday());
  return (ahead.length ? ahead : hits).sort((a, b) => a.day - b.day || (a.time ?? "").localeCompare(b.time ?? ""));
}

async function sendTrip(changed) {
  const trip = { ...state.trip, ...changed, days: Array.from({ length: changed.count ?? state.trip.days.length }, () => []), times: {}, events: [] };
  delete trip.count;
  trip.agenda = trip.agenda.map(({ warning, ...item }) => item);
  const out = await api("POST", "/api/schedule", trip);
  season = { key: "", days: [] };
  setTrip(out, { tripId: state.tripId, dirty: true });
  show("plan");
  if (saving) await saveTrip();
  return out;
}

// Changes the list of entries, keeping the old one so it can be put back.
async function changeAgenda(agenda, done) {
  if (!agenda.length) return notify("⚠️", "Not changed", "A trip needs at least one thing in it.");
  try {
    const before = JSON.stringify({ tripId: state.tripId, agenda: state.trip.agenda });
    const out = await sendTrip({ agenda });
    localStorage.setItem(UNDO, before);
    const clashes = out.trip.agenda.filter((item) => item.warning).length;
    notify("✅", done, clashes ? `${clashes} timing clash${clashes > 1 ? "es" : ""} to look at. Say "undo" to put it back.` : `Say "undo" to put it back.`);
  } catch (error) {
    notify("⚠️", "Not changed", `${error.message} Your plan is as it was.`);
  }
}

const lastChange = () => {
  const kept = JSON.parse(localStorage.getItem(UNDO) ?? "null");
  return kept && kept.tripId === state.tripId ? kept : null;
};

const edited = (item, fields) => state.trip.agenda.map((other) => (other === item ? { ...item, ...fields } : other));

// Offers each matching entry, so the person picks when the words fit more than one.
function pickEntry(found, question, label, apply) {
  if (!found.length) return { say: "I could not tell which one you mean. Say it with a word from its name, or open Change my trip.", actions: [["✏️ Change my trip", editAgenda]] };
  const some = found.slice(0, 4);
  return {
    say: some.length > 1 ? "Which one do you mean?" : question(some[0]),
    actions: some.map((item) => [some.length > 1 ? entryLine(item) : label, () => apply(item)]),
  };
}

async function newPlace(found, wanted, rename) {
  const options = await searchPlace(wanted, state.trip.city).catch(() => []);
  const item = found[0];
  const fields = (place) => ({ ...(rename ? { title: wanted } : {}), ...(place ? { place_id: place.place_id, where: place.address.slice(0, 160) } : {}) });
  const offers = options.slice(0, 3).map((place) => [`${place.name}: ${shortAddress(place)}`, () => changeAgenda(edited(item, fields(place)), "Your plan is updated")]);
  if (rename) offers.push(["Change the name only", () => changeAgenda(edited(item, { title: wanted, place_id: null, where: "" }), "Your plan is updated")]);
  return {
    say: offers.length ? `For ${entryLine(item)}: which is right?` : `I could not find ${wanted}. Try the street address.`,
    actions: offers,
  };
}

// Returns null when the words are not about changing or explaining the trip.
async function helperAnswer(words) {
  const text = words.toLowerCase().replace(/’/g, "'").replace(/\bi'm\b/g, "im").replace(/(\d)\.(\d)/g, "$1:$2").replace(/\ba\.m\.?/g, "am").replace(/\bp\.m\.?/g, "pm")
    .replace(/[?!,]|\.(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
  const undo = /^(please )?(undo|put it back|go back to before)\b/.test(text);
  const late = /\b(running late|i ?a?m late|we ?a?re late|delayed|behind schedule|push (?:everything|all|the rest|the day))\b|\b(?:minutes?|mins?|hours?) late\b/.test(text);
  const verb = /^(?:please |can you |i want to |i need to )?(move|change|shift|reschedule|push|delete|remove|cancel|skip|drop|add|put|replace)\b/.exec(text)?.[1];
  const asking = /^(?:when is|what time is|where is|tell me about|explain|what is|what's) /.exec(text)?.[0];
  if (!undo && !late && !verb && !asking) return null;
  if (!state.trip?.agenda?.length) {
    if (asking) return null;
    return state.trip ? { say: "You can change this trip in the editor.", actions: [["✏️ Change my trip", () => openEditor()]] } : { say: "You have no trip yet. Upload your itinerary first." };
  }

  if (undo) {
    const kept = lastChange();
    if (!kept) return { say: "There is nothing to undo." };
    return { say: "Put your plan back to how it was before the last change?", actions: [["Yes, undo it", async () => { await changeAgenda(kept.agenda, "Put back"); localStorage.removeItem(UNDO); }]] };
  }

  const day = dayIn(text);
  if (day === -1) return { say: "That day is not in your trip." };

  if (late) {
    const hours = /(\d+(?:\.\d+)?|an|one|two) (?:and a half )?hours?/.exec(text)?.[1];
    let minutes = Number(/(\d+) ?(?:minutes?|mins?)/.exec(text)?.[1] ?? 0);
    if (hours) minutes += ({ an: 1, one: 1, two: 2 }[hours] ?? Number(hours)) * 60;
    if (/half an hour/.test(text)) minutes = 30;
    else if (/and a half/.test(text)) minutes += 30;
    if (!minutes) return { say: "How late are you? For example: I'm 30 minutes late." };
    const d = day ?? tripToday();
    const now = d === tripToday() ? minutesOfDay(localNow().slice(11)) : 0;
    const later = state.trip.agenda.filter((item) => item.day === d && item.time && minutesOfDay(item.time) >= now);
    if (!later.length) return { say: "Nothing with a time is left to move on that day." };
    const move = (clock) => (clock ? asClock(clockMinutes(clock) + minutes) : clock);
    const agenda = state.trip.agenda.map((item) => (later.includes(item) ? { ...item, time: move(item.time), end: move(item.end) } : item));
    return { say: `Move ${later.length} thing${later.length > 1 ? "s" : ""} ${minutes} minutes later? Check flights and bookings: their real times do not move.`, actions: [["Yes, move them", () => changeAgenda(agenda, `Moved ${minutes} minutes later`)]] };
  }

  if (asking) {
    const found = entriesNamed(text.slice(asking.length));
    if (!found.length) return null;
    const item = found[0];
    const place = voicePlace(item.place_id);
    const say = [entryLine(item), item.where, item.details?.slice(0, 300), item.then && `After that: ${item.then}`].filter(Boolean).join(". ");
    return { say, actions: place ? [[`Take me to ${item.title}`, () => simpleGo(place)]] : [] };
  }

  const rest = text.slice(text.indexOf(verb) + verb.length).trim();

  // "change the place of dinner to Joe's Pizza", "replace the Vessel with the High Line"
  const placed = /^(?:the )?(?:place|location|address) (?:of|for) (.+?) to (.+)$/.exec(rest);
  const swapped = verb === "replace" && /^(.+?) with (.+)$/.exec(rest);
  if (placed || swapped) {
    const [, which, wanted] = placed || swapped;
    const found = entriesNamed(which);
    return found.length ? newPlace(found, wanted.trim(), Boolean(swapped)) : pickEntry(found);
  }

  if (verb === "add" || verb === "put") {
    const time = clockIn(text);
    const title = withoutWhen(rest).replace(/^(?:a |an |the )/, "").replace(/ (?:on|at|to|in|for)$/, "").trim();
    if (!title) return { say: "What should I add? For example: add coffee at 10 am tomorrow." };
    const d = day ?? Math.max(0, Math.min(tripToday(), state.trip.days.length - 1));
    const name = title[0].toUpperCase() + title.slice(1);
    const item = { day: d, time: time || null, end: null, title: name, where: "", place_id: null, details: "", then: "" };
    return { say: `Add ${entryLine(item)}${time ? "" : ", with no set time"}?`, actions: [["Yes, add it", () => changeAgenda([...state.trip.agenda, item], "Added")]] };
  }

  if (["delete", "remove", "cancel", "skip", "drop"].includes(verb)) {
    let found = entriesNamed(withoutWhen(rest));
    if (day !== null) found = found.filter((item) => item.day === day);
    return pickEntry(found, (item) => `Delete ${entryLine(item)}?`, "Yes, delete it",
      (item) => changeAgenda(state.trip.agenda.filter((other) => other !== item), "Deleted"));
  }

  const time = clockIn(text);
  if (!time && day === null) return { say: "To what time or day? For example: move dinner to 8 pm." };
  return pickEntry(entriesNamed(withoutWhen(rest)),
    (item) => `Move ${entryLine(item)} to ${dayName(tripDate(day ?? item.day))}${time ? ` at ${shortClock(time)}` : ""}?`, "Yes, move it",
    (item) => {
      const by = time && item.time ? clockMinutes(time) - clockMinutes(item.time) : 0;
      return changeAgenda(edited(item, { day: day ?? item.day, time: time || item.time, end: item.end && by ? asClock(clockMinutes(item.end) + by) : item.end }), "Moved");
    });
}
