"use strict";
// The map under "Walk with me". A tilted map that turns with you (MapLibre with OpenFreeMap),
// or the flat Leaflet map when that cannot run. Both offer the same few actions.

const GL = "https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl";
let glLibrary; // fetched on the first walk only

// our own colours over the OpenFreeMap "liberty" style
const PAINT = [
  [/^background$/, "background-color", "#f7f1e8"],
  [/^water$/, "fill-color", "#a9cfd6"],
  [/^(park|landcover_grass|landcover_wood)$/, "fill-color", "#cfe0bd"],
  [/^building$/, "fill-color", "#eadfd0"],
  [/^building-3d$/, "fill-extrusion-color", "#efe4d4"],
  [/^(road|bridge)_(minor|street|service_track|link)$/, "line-color", "#ffffff"],
  [/^(road|bridge)_secondary_tertiary$/, "line-color", "#fbe3ae"],
  [/^(road|bridge)_(trunk_primary|motorway)$/, "line-color", "#f6cd8b"],
];

const lngLat = ([lat, lon]) => [lon, lat];

function pin(className, text = "") {
  return el("div", { className, textContent: text });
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
  await new Promise((done, failed) => {
    const slow = setTimeout(() => failed(new Error("The map took too long.")), 12000);
    map.once("load", () => { clearTimeout(slow); done(); });
  }).catch((error) => { map.remove(); throw error; });

  for (const layer of map.getStyle().layers) {
    for (const [ids, property, colour] of PAINT) if (ids.test(layer.id)) map.setPaintProperty(layer.id, property, colour);
  }
  // shops and offices bury the route, and midtown towers would fill the screen
  for (const id of ["poi_r20", "poi_r7", "label_other"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  if (map.getLayer("building-3d")) {
    map.setPaintProperty("building-3d", "fill-extrusion-height", ["min", ["*", ["coalesce", ["get", "render_height"], 6], 0.25], 24]);
    map.setPaintProperty("building-3d", "fill-extrusion-base", 0);
    map.setPaintProperty("building-3d", "fill-extrusion-opacity", 0.75);
  }
  const line = (coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
  map.addSource("walk", { type: "geojson", data: line([]) });
  const round = { "line-cap": "round", "line-join": "round" };
  map.addLayer({ id: "walk-casing", type: "line", source: "walk", layout: round, paint: { "line-color": "#fff", "line-width": 13 } });
  map.addLayer({ id: "walk-line", type: "line", source: "walk", layout: round, paint: { "line-color": "#c0533a", "line-width": 8 } });

  new gl.Marker({ element: pin("walk-goal", "📍"), anchor: "bottom" }).setLngLat(lngLat(goal)).addTo(map);
  const dot = new gl.Marker({ element: pin("walk-dot"), rotationAlignment: "map" });
  let found = [];
  map.on("dragstart", onDrag);

  return {
    turns: true,
    route(points, solid) {
      map.getSource("walk").setData(line(points.map(lngLat)));
      map.setPaintProperty("walk-line", "line-dasharray", solid ? [1] : [1, 1.6]);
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
    places(spots, onTap) {
      found.forEach((marker) => marker.remove());
      found = spots.map((spot) => {
        const element = pin("walk-spot", spot.icon);
        element.onclick = () => onTap(spot);
        return new gl.Marker({ element }).setLngLat([spot.lon, spot.lat]).addTo(map);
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
  const found = L.layerGroup().addTo(map);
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
    places(spots, onTap) {
      found.clearLayers();
      spots.forEach((spot) => L.marker([spot.lat, spot.lon], icon("walk-spot", spot.icon, [36, 36], [18, 18])).on("click", () => onTap(spot)).addTo(found));
    },
    streetAt: () => "",
    resize: () => map.invalidateSize(),
    remove: () => map.remove(),
  };
}
