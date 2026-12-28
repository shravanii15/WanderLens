"use strict";
// The map under "Walk with me". A tilted map that turns with you (MapLibre with OpenFreeMap),
// or the flat Leaflet map when that cannot run. Both offer the same few actions.

const GL = "https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl";
let glLibrary; // fetched on the first walk only

// Looks for the map: our own colours over the OpenFreeMap "liberty" style. Classic leaves it as it is.
// Looks drawn like a picture book: pastel toy-town buildings, trees in the parks, waves on the water.
// The first three keys are what people's phones have saved, so keep them.
const LOOKS = {
  sunset: { label: "Candy", land: "#fff5ee", water: "#bfe6f7", park: "#cfefc6", building: "#ffdbe3",
    houses: ["#ffb9cc", "#ffd3a8", "#ffeb99", "#d5c6ff", "#bfeadb"], leaf: "#8fd19a", bloom: "#ff8fb1", wave: "#ffffff",
    minor: "#ffffff", middle: "#ffffff", major: "#ffd784", casing: "#f4b4c6", text: "#6d3a5c", sky: "#c9ddff", horizon: "#ffe0ea",
    route: ["#ff6f91", "#f0427c", "#b83fc4"] },
  matcha: { label: "Garden", land: "#f6f8e4", water: "#b3e2dd", park: "#c3e4a3", building: "#f8e3c4",
    houses: ["#ffdcb5", "#f7bfae", "#d8e8a8", "#fff0bd", "#c3e3cc"], leaf: "#6fae62", bloom: "#fff7c2", wave: "#eefffc",
    minor: "#ffffff", middle: "#fffdf0", major: "#ffdd7e", casing: "#b9cd8f", text: "#3d5430", sky: "#c4ecf0", horizon: "#f7f6d8",
    route: ["#f77f4f", "#e4476f", "#96397a"] },
  night: { label: "Dreamy night", land: "#2b2454", water: "#3b4c93", park: "#2f5f68", building: "#584a8f",
    houses: ["#8571cf", "#c47db9", "#5f88cc", "#e3a0bd", "#8f86dc"], leaf: "#7fd6b8", bloom: "#ffe9a8", wave: "#a9c4ff",
    minor: "#564c92", middle: "#7266ad", major: "#ffce7a", casing: "#1d1842", text: "#fff0fa", sky: "#15123a", horizon: "#8a5f9e",
    route: ["#fff3a3", "#ffb0d2", "#a4f1ff"], dark: true },
  classic: { label: "Classic", sky: "#a8d0f0", horizon: "#eef4fa" },
};
const ROUTE = ["#f08a5d", "#c0497a", "#54295a"]; // where a look does not name its own

// A small repeating drawing, on its own background colour, to fill water, parks and ground with.
function tile(background, draw) {
  const canvas = el("canvas", { width: 96, height: 96 });
  const brush = canvas.getContext("2d");
  brush.fillStyle = background;
  brush.fillRect(0, 0, 96, 96);
  draw(brush);
  return brush.getImageData(0, 0, 96, 96);
}
const blob = (brush, colour, x, y, r) => { brush.fillStyle = colour; brush.beginPath(); brush.arc(x, y, r, 0, 7); brush.fill(); };
function drawings(look) {
  return {
    water: tile(look.water, (brush) => {
      brush.strokeStyle = look.wave; brush.lineWidth = 3; brush.lineCap = "round";
      for (const [x, y] of [[10, 24], [56, 70]]) {
        brush.beginPath(); brush.arc(x + 7, y, 7, Math.PI, 0, true); brush.arc(x + 21, y, 7, Math.PI, 0); brush.stroke();
      }
    }),
    park: tile(look.park, (brush) => {
      for (const [x, y] of [[24, 28], [70, 72]]) { // a little round tree
        brush.fillStyle = "#a9745b"; brush.fillRect(x - 2, y + 6, 4, 12);
        blob(brush, look.leaf, x, y, 12); blob(brush, look.leaf, x - 8, y + 6, 8); blob(brush, look.leaf, x + 8, y + 6, 8);
      }
      for (const [x, y] of [[68, 24], [22, 72]]) { // and a flower
        for (let i = 0; i < 5; i++) blob(brush, look.bloom, x + 5 * Math.cos(i * 1.257), y + 5 * Math.sin(i * 1.257), 3.6);
        blob(brush, "#ffc94d", x, y, 2.6);
      }
    }),
    ground: tile(look.land, (brush) => {
      for (const [x, y] of [[20, 20], [68, 44], [34, 76]]) blob(brush, look.casing + "55", x, y, 2.5);
    }),
  };
}
const PAINT = [
  [/^background$/, "background-color", "land"],
  [/^water$/, "fill-color", "water"],
  [/^(park|landcover_grass|landcover_wood)$/, "fill-color", "park"],
  [/^(building|road_area_pattern|landuse_(residential|pitch|track|cemetery|hospital|school))$/, "fill-color", "building"],
  [/^building-3d$/, "fill-extrusion-color", "tall"],
  [/^(road|bridge)_(minor|street|service_track|link|path_pedestrian)$/, "line-color", "minor"],
  [/^(road|bridge)_secondary_tertiary$/, "line-color", "middle"],
  [/^(road|bridge)_(trunk_primary|motorway)$/, "line-color", "major"],
  [/_casing$/, "line-color", "casing"],
];

function mapChoice() {
  try { return { look: "sunset", flat: false, ...JSON.parse(localStorage.getItem("wanderlens-map")) }; } catch { return { look: "sunset", flat: false }; }
}

const lngLat = ([lat, lon]) => [lon, lat];

function pin(className, text = "") {
  return el("div", { className, textContent: text });
}

// A round photo or icon with the name under it. Photos are the free ones Wikidata links to the place.
function spotPin(spot) {
  const face = el("i", { textContent: spot.icon });
  if (spot.photo) {
    if (!photoCache.has(spot.photo)) photoCache.set(spot.photo, fetchPhoto(spot.photo).catch(() => { photoCache.delete(spot.photo); return null; }));
    photoCache.get(spot.photo).then((found) => {
      if (!found) return;
      face.textContent = "";
      face.style.backgroundImage = `url("${found.url}")`;
    });
  }
  return el("div", { className: spot.photo ? "walk-spot sight" : "walk-spot" }, face, el("span", { textContent: spot.name }));
}

async function glMap(box, goal, onDrag) {
  if (!glLibrary) {
    document.head.append(el("link", { rel: "stylesheet", href: `${GL}.css` }));
    glLibrary = import(`${GL}.mjs`).catch((error) => { glLibrary = null; throw error; });
  }
  const gl = await glLibrary;
  const map = new gl.Map({ container: box, style: "https://tiles.openfreemap.org/styles/liberty",
    center: lngLat(goal), zoom: 16, pitch: 55, maxZoom: 19, attributionControl: false });
  // top right, where the cards never cover the credit
  map.addControl(new gl.AttributionControl({ compact: true }), "top-right");
  // shown first, then folded behind its (i) button
  setTimeout(() => box.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"), 6000);
  await new Promise((done, failed) => {
    const slow = setTimeout(() => failed(new Error("The map took too long.")), 12000);
    map.once("load", () => { clearTimeout(slow); done(); });
  }).catch((error) => { map.remove(); throw error; });

  const styleLayers = map.getStyle().layers;
  const original = new Map(); // the style's own values, to come back to
  const set = (id, property, value) => {
    const key = `${id}|${property}`;
    if (!original.has(key)) original.set(key, map.getPaintProperty(id, property));
    map.setPaintProperty(id, property, value);
  };
  let choice = mapChoice();
  const dress = () => {
    for (const [key, value] of original) map.setPaintProperty(...key.split("|"), value);
    const look = LOOKS[choice.look] ?? LOOKS.sunset;
    for (const layer of styleLayers) {
      for (const [ids, property, part] of PAINT) if (look[part] && ids.test(layer.id)) set(layer.id, property, look[part]);
      if (look.text && layer.type === "symbol" && !layer.id.includes("shield")) { // road numbers keep their own badge
        set(layer.id, "text-color", look.text);
        set(layer.id, "text-halo-color", look.land);
        set(layer.id, "text-halo-width", 1.6);
      }
    }
    if (look.houses) {
      for (const [name, image] of Object.entries(drawings(look))) {
        const id = `${choice.look}-${name}`;
        if (!map.hasImage(id)) map.addImage(id, image, { pixelRatio: 2 });
      }
      for (const { id } of styleLayers) {
        if (id === "background") set(id, "background-pattern", `${choice.look}-ground`);
        if (id === "water") set(id, "fill-pattern", `${choice.look}-water`);
        if (/^(park|landcover_grass|landcover_wood)$/.test(id)) { set(id, "fill-pattern", `${choice.look}-park`); set(id, "fill-opacity", 1); }
      }
      // each building takes one of the pastels, the same one every time
      const which = ["%", ["floor", ["+", ["to-number", ["id"], 0], ["to-number", ["get", "render_height"], 0]]], 5];
      if (map.getLayer("building-3d")) set("building-3d", "fill-extrusion-color",
        ["match", which, 0, look.houses[0], 1, look.houses[1], 2, look.houses[2], 3, look.houses[3], look.houses[4]]);
    }
    if (map.getLayer("walk-line")) {
      const [from, middle, to] = look.route ?? ROUTE;
      map.setPaintProperty("walk-line", "line-gradient", ["interpolate", ["linear"], ["line-progress"], 0, from, 0.5, middle, 1, to]);
      map.setPaintProperty("walk-glow", "line-color", middle);
      // dark edge under a pale route, white edge under a dark one
      map.setPaintProperty("walk-casing", "line-color", look.dark ? look.casing : "#ffffff");
    }
    // warm sky at the horizon and soft light, so the building sides are not grey
    map.setSky({ "sky-color": look.sky, "horizon-color": look.horizon, "fog-color": look.land ?? "#ffffff", "sky-horizon-blend": 0.8, "horizon-fog-blend": 0.8, "fog-ground-blend": 0.6 });
    if (map.getLayer("building-3d")) map.setLayoutProperty("building-3d", "visibility", choice.flat ? "none" : "visible");
  };
  // shops and offices bury the route, and midtown towers would fill the screen
  map.setLight({ anchor: "viewport", color: "#fff1e2", intensity: 0.2 });
  const clutter = ["poi_r20", "poi_r7", "poi_r1", "poi_transit", "label_other", "road_area_pattern", "road_one_way_arrow", "road_one_way_arrow_opposite",
    ...styleLayers.map((layer) => layer.id).filter((id) => /_(major|transit)_rail/.test(id))]; // tracks, subway ones too
  // hidden from afar, but shown close up, where an empty screen would help nobody
  for (const id of clutter) {
    if (!map.getLayer(id)) continue;
    if (id.startsWith("poi")) map.setLayerZoomRange(id, 17.8, 24);
    else map.setLayoutProperty(id, "visibility", "none");
  }
  if (map.getLayer("building-3d")) {
    map.setPaintProperty("building-3d", "fill-extrusion-height", ["min", ["+", 5, ["*", ["coalesce", ["get", "render_height"], 6], 0.1]], 14]);
    map.setPaintProperty("building-3d", "fill-extrusion-base", 0);
    map.setPaintProperty("building-3d", "fill-extrusion-opacity", 0.95);
  }
  // footpaths stay, but quietly, and street names are a size up
  for (const { id } of styleLayers) {
    if (/_path_pedestrian$/.test(id)) map.setPaintProperty(id, "line-opacity", 0.45);
    if (id.startsWith("highway-name")) map.setLayoutProperty(id, "text-size", ["interpolate", ["linear"], ["zoom"], 13, 12, 16, 15, 19, 18]);
  }
  const line = (coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
  map.addSource("walk", { type: "geojson", lineMetrics: true, data: line([]) });
  const round = { "line-cap": "round", "line-join": "round" };
  map.addLayer({ id: "walk-glow", type: "line", source: "walk", layout: round, paint: { "line-color": "#e8798f", "line-width": 26, "line-blur": 14, "line-opacity": 0.55 } });
  map.addLayer({ id: "walk-casing", type: "line", source: "walk", layout: round, paint: { "line-color": "#fff", "line-width": 13 } });
  map.addLayer({ id: "walk-line", type: "line", source: "walk", layout: round, paint: { "line-width": 8,
    "line-gradient": ["interpolate", ["linear"], ["line-progress"], 0, "#f08a5d", 0.5, "#c0497a", 1, "#54295a"] } });

  // house numbers close up, so the right door can be found
  map.addLayer({ id: "house-numbers", type: "symbol", source: "openmaptiles", "source-layer": "housenumber", minzoom: 17.8,
    layout: { "text-field": ["get", "housenumber"], "text-font": ["Noto Sans Regular"], "text-size": 11 },
    paint: { "text-color": "#6b5f66", "text-halo-color": "#ffffff", "text-halo-width": 1.4 } });
  dress(); // after the route layers exist, so they are coloured too
  new gl.Marker({ element: pin("walk-goal", "📍"), anchor: "bottom" }).setLngLat(lngLat(goal)).addTo(map);
  const dot = new gl.Marker({ element: pin("walk-dot"), rotationAlignment: "map" });
  const layers = {};
  map.on("dragstart", onDrag);

  return {
    turns: true,
    // change the look or the type while walking, and remember it
    wear(next) {
      choice = { ...choice, ...next };
      try { localStorage.setItem("wanderlens-map", JSON.stringify(choice)); } catch { /* private mode */ }
      dress();
      map.easeTo({ pitch: choice.flat ? 0 : 55, duration: 500 });
    },
    route(points, solid) {
      map.getSource("walk").setData(line(points.map(lngLat)));
      map.setPaintProperty("walk-line", "line-opacity", solid ? 1 : 0.45); // faint while it only points the way
    },
    me(at, heading) {
      dot.setLngLat(lngLat(at)).setRotation(heading ?? 0).addTo(map);
      dot.getElement().classList.toggle("facing", heading != null);
    },
    // you sit in the lower part of the screen, looking ahead
    follow(at, bearing, time = 600) {
      map.easeTo({ center: lngLat(at), bearing, pitch: choice.flat ? 0 : 55, zoom: 17.6, duration: time,
        padding: { top: box.clientHeight * 0.3, bottom: 90, left: 0, right: 0 } });
    },
    overview(points) {
      const bounds = new gl.LngLatBounds();
      points.forEach((p) => bounds.extend(lngLat(p)));
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); // or it adds to the one below and nothing fits
      map.fitBounds(bounds, { padding: { top: 150, bottom: 260, left: 50, right: 50 }, pitch: 0, bearing: 0, duration: 800 });
    },
    places(spots, onTap, layer = "chip") {
      layers[layer]?.forEach((marker) => marker.remove());
      layers[layer] = spots.map((spot) => {
        const element = spotPin(spot);
        element.onclick = () => onTap(spot);
        return new gl.Marker({ element, anchor: "top", offset: [0, -24] }).setLngLat([spot.lon, spot.lat]).addTo(map);
      });
    },
    // the name the map itself has for the street at this spot
    streetAt(point) {
      let best = { off: 18, name: "" };
      for (const { geometry, properties } of map.querySourceFeatures("openmaptiles", { sourceLayer: "transportation_name" })) {
        const name = properties["name:latin"] ?? properties.name;
        if (!name) continue;
        const parts = geometry.type === "LineString" ? [geometry.coordinates] : geometry.type === "MultiLineString" ? geometry.coordinates : [];
        for (const part of parts) {
          const { off } = onRoute(part.map(([lon, lat]) => [lat, lon]), point);
          if (off < best.off) best = { off, name };
        }
      }
      return best.name;
    },
    resize: () => map.resize(),
    remove: () => map.remove(),
  };
}

// The flat map: north stays up, and there are no street names to read.
function flatMap(box, goal, onDrag) {
  const map = L.map(box, { zoomControl: false, attributionControl: false, maxZoom: 19 }).setView(goal, 16);
  L.control.attribution({ position: "topright" }).addTo(map);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);
  const icon = (className, html, size, anchor) => ({ icon: L.divIcon({ className, html, iconSize: size, iconAnchor: anchor }) });
  L.marker(goal, icon("walk-goal", "📍", [34, 34], [17, 32])).addTo(map);
  const dot = L.marker(goal, icon("walk-dot", "", [22, 22]));
  const layers = {};
  let line;
  map.on("dragstart", onDrag);
  return {
    turns: false,
    route(points, solid) {
      line?.remove();
      line = L.polyline(points, { className: "walk-route", weight: 7, color: "#c0533a", dashArray: solid ? null : "4 10" }).addTo(map);
    },
    me: (at) => dot.setLatLng(at).addTo(map),
    follow: (at) => map.setView(at, 17),
    overview: (points) => map.fitBounds(points, { padding: [50, 120], maxZoom: 17 }),
    places(spots, onTap, layer = "chip") {
      layers[layer] ??= L.layerGroup().addTo(map);
      layers[layer].clearLayers();
      spots.forEach((spot) => L.marker([spot.lat, spot.lon], icon("walk-flat", spotPin(spot), [80, 70], [40, 24]))
        .on("click", () => onTap(spot)).addTo(layers[layer]));
    },
    streetAt: () => "",
    resize: () => map.invalidateSize(),
    remove: () => map.remove(),
  };
}
