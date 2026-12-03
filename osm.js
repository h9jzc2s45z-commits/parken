// Parkhäuser, Parkplätze und Umgebung aus OpenStreetMap: fertige Kacheln für ganz Baden-Württemberg (data/osm),
// erzeugt mit tools/osm_fetch.py und tools/osm_build.js. Dadurch hängt die App nicht an ausgelasteten OSM-Servern.

import { distanceMeters, gridIndex } from './geo.js';

const BASE = 'data/osm/';
const DLAT = 0.1, DLON = 0.15; // Kachelgröße wie in tools/osm_build.js
const ENV_MARGIN = 1000;       // Umgebung etwas weiter als das Suchgebiet, damit auch Randlagen Nachbarn haben

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

let indexPromise = null;
/** Verzeichnis: Stand, vorhandene Kacheln und alle Orte. */
export function osmIndex() {
  indexPromise ??= getJSON(`${BASE}index.json`).catch((e) => { indexPromise = null; throw e; });
  return indexPromise;
}

const tiles = new Map();
function tile(key) {
  if (!tiles.has(key)) tiles.set(key, getJSON(`${BASE}${key}.json`).catch((e) => { tiles.delete(key); throw e; }));
  return tiles.get(key);
}

/** Kompakter Eintrag → vollständiges Format wie bei den anderen Quellen. */
const toRaw = (p) => ({
  ...p, id: `osm:${p.id}`, source: 'osm', osm_url: `https://www.openstreetmap.org/${p.id}`, has_realtime_data: false,
});

/** Umgebungsmerkmale für einen Punkt (Geschäfte, Gastronomie, Ziele, Baustellen). */
const indexes = new WeakMap();
export function contextFor(p, osm) {
  if (!osm?.env) return null;
  let ix = indexes.get(osm);
  if (!ix) {
    const pts = (list) => gridIndex(list.map(([a, b]) => ({ lat: a / 1e5, lon: b / 1e5 })), 200);
    ix = { shops: pts(osm.env.shops), food: pts(osm.env.food), pois: gridIndex(osm.env.pois, 250), construction: gridIndex(osm.env.construction, 250) };
    indexes.set(osm, ix);
  }
  const seen = new Set();
  return {
    shops: ix.shops.near(p, 400).length,
    food: ix.food.near(p, 400).length,
    pois: ix.pois.near(p, 1000).map((x) => ({ k: x.k, label: x.label, n: x.n, d: Math.round(distanceMeters(p, x)) }))
      .filter((x) => x.d <= (x.k === 'stadium' ? 1000 : x.k === 'hospital' || x.k === 'university' ? 700 : 600))
      .sort((a, b) => a.d - b.d)
      .filter((x) => { const k = `${x.k}:${x.n}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12),
    construction: ix.construction.near(p, 250).map((x) => ({ n: x.n, d: Math.round(distanceMeters(p, x)) }))
      .sort((a, b) => a.d - b.d).slice(0, 3),
  };
}

const memo = new Map();
const placeKey = (p) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)},${p.radius}`;

/** Parkmöglichkeiten + Umgebung um einen Ort. */
export async function loadOSM(place) {
  const index = await osmIndex();
  const have = new Set(index.tiles);
  const r = place.radius + ENV_MARGIN;
  const dLat = r / 111000, dLon = r / (111000 * Math.cos(place.lat * Math.PI / 180));
  const keys = [];
  for (let i = Math.floor((place.lat - dLat) / DLAT); i <= Math.floor((place.lat + dLat) / DLAT); i++) {
    for (let j = Math.floor((place.lon - dLon) / DLON); j <= Math.floor((place.lon + dLon) / DLON); j++) {
      if (have.has(`${i}_${j}`)) keys.push(`${i}_${j}`);
    }
  }
  const list = await Promise.all(keys.map(tile));
  const all = (k) => list.flatMap((t) => t[k] || []);
  const within = (m) => (p) => distanceMeters(place, p) <= m;
  const nearPair = ([a, b]) => distanceMeters(place, { lat: a / 1e5, lon: b / 1e5 }) <= r;
  const result = {
    date: index.date,
    parks: all('parks').filter(within(place.radius)).map(toRaw),
    places: index.places.filter(within(Math.max(place.radius + 8000, 15000))),
    env: {
      shops: all('shops').filter(nearPair), food: all('food').filter(nearPair),
      pois: all('pois').filter(within(r)), construction: all('construction').filter(within(r)),
    },
  };
  if (memo.size > 6) memo.clear();
  memo.set(placeKey(place), result);
  return result;
}

export const cachedOSM = (place) => memo.get(placeKey(place)) || null;
