"use strict";
// Place photos from Wikimedia Commons, only for the item OpenStreetMap links to the place,
// so a photo is never guessed from a name. Every photo carries its author and licence.

const photoCache = new Map();

async function fetchPhoto(id) {
  const ask = async (host, params) => (await fetch(`https://${host}/w/api.php?${new URLSearchParams({ ...params, format: "json", origin: "*" })}`)).json();
  const claims = await ask("www.wikidata.org", { action: "wbgetclaims", entity: id, property: "P18" });
  const file = claims.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
  if (!file) return null;
  const reply = await ask("commons.wikimedia.org", { action: "query", titles: `File:${file}`, prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: "960" });
  const info = Object.values(reply.query.pages)[0].imageinfo?.[0];
  if (!info) return null;
  const plain = (html = "") => new DOMParser().parseFromString(html, "text/html").body.textContent.trim();
  const meta = info.extmetadata ?? {};
  return {
    url: info.thumburl, source: info.descriptionurl,
    credit: [plain(meta.Artist?.value).slice(0, 40), meta.LicenseShortName?.value].filter(Boolean).join(" · ") || "Wikimedia Commons",
  };
}

// A picture frame: the photo if the place has one, otherwise its initial on a quiet tone.
function cover(place, name = place?.name ?? "?") {
  const frame = el("figure", { className: "cover" }, el("span", { className: "cover-icon", textContent: name.charAt(0).toUpperCase(), ariaHidden: "true" }));
  frame.style.setProperty("--tint", tone(name));
  const id = place?.photo ? `ready:${place.photo.url}` : place?.wikidata;
  if (!id) return frame;
  if (place.photo) photoCache.set(id, Promise.resolve(place.photo));
  if (!photoCache.has(id)) photoCache.set(id, fetchPhoto(id).catch(() => { photoCache.delete(id); return null; }));
  photoCache.get(id).then((photo) => {
    if (!photo) return;
    const image = el("img", { src: photo.url, alt: place.name, loading: "lazy" });
    image.onload = () => frame.classList.add("loaded");
    const credit = link(photo.source, photo.credit);
    credit.className = "credit";
    frame.append(image, credit);
  });
  return frame;
}
