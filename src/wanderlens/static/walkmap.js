"use strict";
// The map under "Walk with me". A tilted map that turns with you (MapLibre with OpenFreeMap),
// or the flat Leaflet map when that cannot run. Both offer the same few actions.

const GL = "https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl";
let glLibrary; // fetched on the first walk only

// Looks for the map: our own colours over the OpenFreeMap "liberty" style. Classic leaves it as it is.
const LOOKS = {
  sunset: { label: "Sunset", land: "#f7f1e8", water: "#b5d8dc", park: "#d3e4c2", building: "#eadfd0", tall: "#f6e3d8",
    minor: "#ffffff", middle: "#fde9c8", major: "#f9d9b5", sky: "#f3b9a6", horizon: "#fde6d2" },
  matcha: { label: "Matcha", land: "#f1f4e8", water: "#a9d3cf", park: "#bcd9a4", building: "#e1e6d2", tall: "#e4ead2",
    minor: "#ffffff", middle: "#e9efc4", major: "#d6e3a8", sky: "#bfe0d6", horizon: "#eef5df" },
  night: { label: "Night", land: "#1f1b2e", water: "#14263f", park: "#213b35", building: "#2c2640", tall: "#3a3357",
    minor: "#4a4368", middle: "#6b5a80", major: "#8d6680", sky: "#0f0c22", horizon: "#3d2b56", casing: "#171325", text: "#efe8fb" },
  classic: { label: "Classic", sky: "#a8d0f0", horizon: "#eef4fa" },
};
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
    center: lngLat(goal), zoom: 16, pitch: 55, attributionControl: false });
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
      if (look.text && layer.type === "symbol") {
        set(layer.id, "text-color", look.text);
        set(layer.id, "text-halo-color", look.land);
      }
    }
    // warm sky at the horizon and soft light, so the building sides are not grey
    map.setSky({ "sky-color": look.sky, "horizon-color": look.horizon, "fog-color": look.land ?? "#ffffff", "sky-horizon-blend": 0.8, "horizon-fog-blend": 0.8, "fog-ground-blend": 0.6 });
    if (map.getLayer("building-3d")) map.setLayoutProperty("building-3d", "visibility", choice.flat ? "none" : "visible");
  };
  // shops and offices bury the route, and midtown towers would fill the screen
  map.setLight({ anchor: "viewport", color: "#fff1e2", intensity: 0.2 });
  const clutter = ["poi_r20", "poi_r7", "poi_r1", "poi_transit", "label_other", "road_major_rail", "road_major_rail_hatching",
    "road_transit_rail", "road_transit_rail_hatching", "road_one_way_arrow", "road_one_way_arrow_opposite"];
  for (const id of clutter) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  if (map.getLayer("building-3d")) {
    map.setPaintProperty("building-3d", "fill-extrusion-height", ["min", ["*", ["coalesce", ["get", "render_height"], 6], 0.25], 24]);
    map.setPaintProperty("building-3d", "fill-extrusion-base", 0);
    map.setPaintProperty("building-3d", "fill-extrusion-opacity", 0.75);
  }
  dress();
  const line = (coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
  map.addSource("walk", { type: "geojson", lineMetrics: true, data: line([]) });
  const round = { "line-cap": "round", "line-join": "round" };
  map.addLayer({ id: "walk-glow", type: "line", source: "walk", layout: round, paint: { "line-color": "#e8798f", "line-width": 26, "line-blur": 14, "line-opacity": 0.55 } });
  map.addLayer({ id: "walk-casing", type: "line", source: "walk", layout: round, paint: { "line-color": "#fff", "line-width": 13 } });
  map.addLayer({ id: "walk-line", type: "line", source: "walk", layout: round, paint: { "line-width": 8,
    "line-gradient": ["interpolate", ["linear"], ["line-progress"], 0, "#f08a5d", 0.5, "#c0497a", 1, "#54295a"] } });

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
  const map = L.map(box, { zoomControl: false, attributionControl: false }).setView(goal, 16);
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
