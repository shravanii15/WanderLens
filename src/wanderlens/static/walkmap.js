"use strict";
// The map under "Walk with me". A tilted map that turns with you (MapLibre with OpenFreeMap),
// or the flat Leaflet map when that cannot run. Both offer the same few actions.

const GL = "https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl";
let glLibrary; // fetched on the first walk only

// our own colours over the OpenFreeMap "liberty" style
const PAINT = [
  [/^background$/, "background-color", "#f7f1e8"],
  [/^water$/, "fill-color", "#b5d8dc"],
  [/^(park|landcover_grass|landcover_wood)$/, "fill-color", "#d3e4c2"],
  [/^building$/, "fill-color", "#eadfd0"],
  [/^building-3d$/, "fill-extrusion-color", "#f6e3d8"],
  [/^(road|bridge)_(minor|street|service_track|link)$/, "line-color", "#ffffff"],
  [/^(road|bridge)_secondary_tertiary$/, "line-color", "#fde9c8"],
  [/^(road|bridge)_(trunk_primary|motorway)$/, "line-color", "#f9d9b5"],
];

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

  for (const layer of map.getStyle().layers) {
    for (const [ids, property, colour] of PAINT) if (ids.test(layer.id)) map.setPaintProperty(layer.id, property, colour);
  }
  // shops and offices bury the route, and midtown towers would fill the screen
  // warm sky at the horizon and soft light, so the building sides are not grey
  map.setSky({ "sky-color": "#f3b9a6", "horizon-color": "#fde6d2", "fog-color": "#fbf6ee", "sky-horizon-blend": 0.8, "horizon-fog-blend": 0.8, "fog-ground-blend": 0.6 });
  map.setLight({ anchor: "viewport", color: "#fff1e2", intensity: 0.2 });
  const clutter = ["poi_r20", "poi_r7", "poi_r1", "poi_transit", "label_other", "road_major_rail", "road_major_rail_hatching",
    "road_transit_rail", "road_transit_rail_hatching", "road_one_way_arrow", "road_one_way_arrow_opposite"];
  for (const id of clutter) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  if (map.getLayer("building-3d")) {
    map.setPaintProperty("building-3d", "fill-extrusion-height", ["min", ["*", ["coalesce", ["get", "render_height"], 6], 0.25], 24]);
    map.setPaintProperty("building-3d", "fill-extrusion-base", 0);
    map.setPaintProperty("building-3d", "fill-extrusion-opacity", 0.75);
  }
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
      map.easeTo({ center: lngLat(at), bearing, pitch: 55, zoom: 17.6, duration: time,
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
