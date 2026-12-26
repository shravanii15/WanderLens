"use strict";
// Day card: everything needed to get through one day, as a picture that works offline.
// Every line comes from the plan, the season data, the hotel and the sourced fare pages.

const NYC_RIDE = 3; // https://www.mta.info/fares-tolls/subway-bus
const EMOJI = { museum: "🖼️", gallery: "🎨", park: "🌳", garden: "🌷", zoo: "🦒", aquarium: "🐠", restaurant: "🍽️", cafe: "☕", bakery: "🥐",
  fast_food: "🥪", bar: "🍸", pub: "🍺", viewpoint: "🌆", marketplace: "🛍️", theatre: "🎭", bridge: "🌉", station: "🚉", beach: "🏖️" };

// Stamps are collected on this phone, one for each stop on each date.
function stamps() {
  try { return new Set(JSON.parse(localStorage.getItem("wanderlens-stamps")) || []); } catch { return new Set(); }
}

function toggleStamp(key) {
  const all = stamps();
  if (!all.delete(key)) all.add(key);
  try { localStorage.setItem("wanderlens-stamps", JSON.stringify([...all])); } catch { /* storage full or blocked */ }
}

// The first stop with a free photo heads the card, with its credit.
async function headerPhoto(stops) {
  for (const { place } of stops) {
    if (!place.wikidata) continue;
    const found = await fetchPhoto(place.wikidata).catch(() => null);
    if (!found) continue;
    const image = await new Promise((done) => {
      const img = Object.assign(new Image(), { crossOrigin: "anonymous", onload: () => done(img), onerror: () => done(null) });
      img.src = found.url;
    });
    if (image) return { image, credit: `${place.name}: ${found.credit}` };
  }
  return null;
}

function ticketButton(d) {
  const node = el("button", { className: "ghost ticket", textContent: "Day card and stamps" });
  node.onclick = () => busy(node, () => showTicket(d));
  return node;
}

// "Name, 11, West 53rd Street, Midtown East, ..." becomes "11 West 53rd Street, Midtown East"
function streetAddress(place) {
  // county and board names help nobody find a door
  let parts = place.address.split(", ").filter((part) => !/County|Community Board|^\d{5,6}$/.test(part));
  if (parts.length > 1 && (parts[0] === place.name || place.name.includes(parts[0]))) parts = parts.slice(1);
  if (/^\d+[A-Za-z]?$/.test(parts[0]) && parts[1]) parts = [`${parts[0]} ${parts[1]}`, ...parts.slice(2)];
  return parts.slice(0, 2).join(", ");
}

function closing(note) {
  const until = note.match(/–(\d\d:\d\d)/)?.[1];
  if (!until) return "check opening hours";
  return until === "00:00" || until === "24:00" ? "open till midnight" : `closes ${until}`;
}

async function ticketFacts(d) {
  const day = state.plan.days[d];
  const about = season.days.find((s) => s.date === day.date);
  const key = (state.trip.city || "").trim().toLowerCase();
  const newYork = key === "new york";
  const numbers = await readJson("/static/guides/emergency.json");
  const rides = day.stops.filter((s) => s.travel_mode && s.travel_mode !== "walk").length;
  const stops = day.stops.map((s) => ({
    time: s.arrive,
    icon: EMOJI[s.place.category] ?? "📍",
    key: `${day.date}|${s.place.place_id}`,
    name: s.place.name,
    how: !s.travel_mode ? "" : s.travel_mode === "walk" ? `Walk about ${s.travel_minutes} min`
      : `About ${s.travel_minutes} min by transit${newYork ? `, $${NYC_RIDE}` : ""}`,
    detail: `${streetAddress(s.place)} · ${closing(s.hours_note)}`,
    warning: s.warning,
  }));
  const watch = [
    ...(about?.events ?? []).map((e) => `${e.name}. ${e.note}`),
    ...(about?.notes ?? []),
  ];
  return {
    day, about, stops, watch, photo: await headerPhoto(day.stops),
    fares: newYork && rides ? `Subway or bus today: about $${rides * NYC_RIDE} for ${plural(rides, "ride")}. Entry tickets and tips are extra.` : "",
    hotel: state.hotel ? `${state.hotel.name}, ${streetAddress(state.hotel)}` : "",
    sos: COUNTRY[key] ? numbers[COUNTRY[key]].number : "",
  };
}

// Draws the card from the top and returns its height, so it can be measured before it is made.
function paintTicket(pen, W, d, facts) {
  const serif = "Georgia, ui-serif, serif", mono = "ui-monospace, Menlo, Consolas, monospace";
  const left = 70, right = W - 70, ink = "#2a2420", soft = "#6f655b", accent = "#a8432a";
  let y = 0;
  const write = (text, x, at, font, colour = ink, align = "left") => {
    Object.assign(pen, { font, fillStyle: colour, textAlign: align });
    pen.fillText(text, x, at);
  };
  // wraps long text onto as many lines as it needs
  const paragraph = (text, x, font, colour = ink, gap = 44, edge = right) => {
    pen.font = font;
    let line = "";
    for (const word of text.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && pen.measureText(next).width > edge - x) {
        write(line, x, y, font, colour);
        y += gap;
        line = word;
      } else line = next;
    }
    write(line, x, y, font, colour);
    y += gap;
  };
  const rule = (label) => {
    y += 16;
    pen.setLineDash([12, 12]);
    pen.strokeStyle = "#c9bfb2";
    pen.lineWidth = 3;
    pen.beginPath();
    pen.moveTo(left, y);
    pen.lineTo(right, y);
    pen.stroke();
    pen.setLineDash([]);
    y += 58;
    if (label) {
      write(label, left, y, `600 28px ${mono}`, soft);
      y += 54;
    }
  };

  // an inked circle, slightly crooked like a real passport stamp
  const stamp = (x, at, radius, top, bottom, tilt) => {
    pen.save();
    pen.translate(x, at);
    pen.rotate(tilt);
    pen.globalAlpha = 0.88;
    pen.strokeStyle = accent;
    for (const [r, width] of [[radius, 6], [radius - 12, 2]]) {
      pen.lineWidth = width;
      pen.beginPath();
      pen.arc(0, 0, r, 0, 7);
      pen.stroke();
    }
    write(top, 0, -4, `700 ${Math.round(radius * 0.36)}px ${mono}`, accent, "center");
    write(bottom, 0, radius * 0.36, `700 ${Math.round(radius * 0.24)}px ${mono}`, accent, "center");
    pen.restore();
  };

  const tall = facts.photo ? 520 : 250;
  if (facts.photo) {
    const { image } = facts.photo;
    const scale = Math.max(W / image.width, tall / image.height);
    // the photo fills the header and is cut off at its edges
    pen.save();
    pen.beginPath();
    pen.rect(0, 0, W, tall);
    pen.clip();
    pen.drawImage(image, (W - image.width * scale) / 2, (tall - image.height * scale) / 2, image.width * scale, image.height * scale);
    pen.restore();
    const shade = pen.createLinearGradient(0, 0, 0, tall);
    shade.addColorStop(0, "rgb(30 15 30 / .15)");
    shade.addColorStop(1, "rgb(30 15 30 / .85)");
    pen.fillStyle = shade;
  } else {
    const sky = pen.createLinearGradient(0, 0, W, 0);
    sky.addColorStop(0, "#c96f55");
    sky.addColorStop(1, "#54295a");
    pen.fillStyle = sky;
  }
  pen.fillRect(0, 0, W, tall);
  write(`DAY ${d + 1} · ${dayName(facts.day.date).toUpperCase()}`, left, tall - 160, `600 32px ${mono}`, "#fff");
  write(state.trip.city || "Your trip", left, tall - 65, `700 76px ${serif}`, "#fff");
  if (facts.about?.high != null) {
    write(degrees(facts.about.high), right, tall - 85, `600 44px ${serif}`, "#fff", "right");
    write(facts.about.kind === "forecast" ? "forecast" : "usual", right, tall - 45, `28px ${mono}`, "#fff", "right");
  }
  if (facts.photo) write(facts.photo.credit.slice(0, 70), right, tall - 14, `20px ${mono}`, "#ddd", "right");
  y = tall + 75;

  const got = stamps();
  const collected = facts.stops.filter((stop) => got.has(stop.key)).length;
  write(`${collected} of ${facts.stops.length} stamps collected`, left, y, `600 30px ${mono}`, soft);
  y += 70;
  const narrow = right - 180;
  for (const [n, stop] of facts.stops.entries()) {
    if (stop.how) paragraph(`↓ ${stop.how}`, 250, `28px ${mono}`, soft, 52, narrow);
    const top = y;
    write(stop.time, left, y, `600 36px ${mono}`, accent);
    write(stop.icon, left + 25, y + 70, `52px ${serif}`);
    paragraph(stop.name, 250, `600 42px ${serif}`, ink, 48, narrow);
    paragraph(stop.detail, 250, `30px ${serif}`, soft, 40, narrow);
    if (stop.warning) paragraph(stop.warning, 250, `600 30px ${serif}`, accent, 40, narrow);
    y = Math.max(y, top + 120);
    if (got.has(stop.key)) stamp(right - 70, top + 30, 74, "BEEN", "HERE ✓", n % 2 ? 0.22 : -0.2);
    else {
      pen.setLineDash([8, 10]);
      pen.strokeStyle = "#c9bfb2";
      pen.lineWidth = 3;
      pen.beginPath();
      pen.arc(right - 70, top + 30, 66, 0, 7);
      pen.stroke();
      pen.setLineDash([]);
      write("stamp", right - 70, top + 39, `24px ${mono}`, soft, "center");
    }
    y += 40;
  }
  if (facts.stops.length && collected === facts.stops.length) {
    stamp(W / 2, y + 70, 120, "DAY", "COMPLETE", -0.14);
    y += 230;
  }
  if (facts.fares) paragraph(facts.fares, left, `32px ${serif}`);
  if (facts.watch.length) {
    rule("WATCH OUT FOR");
    for (const line of facts.watch) paragraph(line, left, `32px ${serif}`);
  }
  rule("GETTING BACK");
  paragraph(facts.hotel || "Add your hotel to your trip to have its address here.", left, `600 36px ${serif}`, ink, 48);
  if (facts.sos) {
    y += 14;
    paragraph(`Emergency: ${facts.sos}`, left, `700 40px ${serif}`, accent);
  }
  rule();
  paragraph("Times are estimates. Places and hours © OpenStreetMap contributors. Weather by Open-Meteo.com.", left, `24px ${mono}`, soft, 34);
  return y + 30;
}

function drawTicket(d, facts) {
  const W = 1080;
  const height = paintTicket(el("canvas").getContext("2d"), W, d, facts);
  const canvas = el("canvas", { width: W, height });
  const pen = canvas.getContext("2d");
  pen.fillStyle = "#fbf6ee";
  pen.fillRect(0, 0, W, height);
  paintTicket(pen, W, d, facts);
  return canvas;
}

async function showTicket(d, facts) {
  facts ??= await ticketFacts(d);
  const canvas = drawTicket(d, facts);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
  const file = new File([blob], `wanderlens-day-${d + 1}.png`, { type: "image/png" });
  const box = openSheet("Your day card");
  const save = el("button", { textContent: "Save to photos or share" });
  save.onclick = () => {
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
    el("a", { href: canvas.toDataURL("image/png"), download: file.name }).click();
  };
  const got = stamps();
  const collect = facts.stops.map((stop) => {
    const tap = el("button", { className: got.has(stop.key) ? "stamp-button on" : "stamp-button",
      textContent: `${stop.icon} ${got.has(stop.key) ? "Stamped" : "I'm here"}: ${stop.name}` });
    tap.onclick = () => {
      toggleStamp(stop.key);
      const now = stamps();
      // sound must start inside the tap, so this comes before the card is redrawn
      if (now.has(stop.key)) celebrate(stop.name, facts.stops.every((s) => now.has(s.key)));
      navigator.vibrate?.(40);
      busy(tap, () => showTicket(d, facts));
    };
    return tap;
  });
  box.replaceChildren(el("img", { className: "ticket-image", src: canvas.toDataURL("image/png"), alt: `Day card for day ${d + 1}` }),
    ...collect, save);
}
