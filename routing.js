// Fahr- und Gehzeiten über den OSRM-Routingdienst der FOSSGIS (routing.openstreetmap.de, Daten © OSM).
// Ohne Verkehrslage – die Zeiten sind Richtwerte.

import { distanceMeters } from './geo.js';

const BASE = {
  car: 'https://routing.openstreetmap.de/routed-car/{svc}/v1/driving/',
  foot: 'https://routing.openstreetmap.de/routed-foot/{svc}/v1/foot/',
};
const MAX_PER_REQUEST = 80;
const memo = new Map();

const coord = (p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;
const key = (profile, a, b) => `${profile}|${a.lat.toFixed(4)},${a.lon.toFixed(4)}|${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;

async function getJSON(url) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.code !== 'Ok') throw new Error(json.code);
    return json;
  } finally { clearTimeout(t); }
}

/**
 * Zeiten zwischen einem festen Punkt und vielen Zielen (eine Tabellenabfrage je 80 Ziele).
 * direction 'from': fixed → site (Fahrt), 'to': site → fixed (Fußweg). Ergebnis: Map siteId → { s, m }.
 */
export async function times(profile, fixed, sites, direction) {
  const result = new Map();
  const todo = [];
  for (const s of sites) {
    const k = direction === 'from' ? key(profile, fixed, s) : key(profile, s, fixed).replace(/^(\w+)\|/, '$1|r|');
    if (memo.has(k)) result.set(s.id, memo.get(k)); else todo.push([s, k]);
  }
  for (let i = 0; i < todo.length; i += MAX_PER_REQUEST) {
    const chunk = todo.slice(i, i + MAX_PER_REQUEST);
    const coords = [fixed, ...chunk.map(([s]) => s)].map(coord).join(';');
    const others = chunk.map((_, j) => j + 1).join(';');
    const params = direction === 'from' ? `sources=0&destinations=${others}` : `sources=${others}&destinations=0`;
    const url = `${BASE[profile].replace('{svc}', 'table')}${coords}?${params}&annotations=duration,distance`;
    const json = await getJSON(url);
    chunk.forEach(([s, k], j) => {
      const sec = direction === 'from' ? json.durations[0][j] : json.durations[j][0];
      const m = direction === 'from' ? json.distances[0][j] : json.distances[j][0];
      if (sec == null) return;
      const v = { s: Math.round(sec), m: Math.round(m) };
      memo.set(k, v);
      result.set(s.id, v);
    });
  }
  return result;
}

/** Fußweg grob geschätzt, falls der Routingdienst nicht antwortet (Umwegfaktor 1,3, 4,7 km/h). */
export function walkFallback(a, b) {
  const m = Math.round(distanceMeters(a, b) * 1.3);
  return { s: Math.round(m / 1.3), m, rough: true };
}

/** Linienführung einer Route als [[lon, lat], …]. */
export async function route(profile, a, b) {
  const url = `${BASE[profile].replace('{svc}', 'route')}${coord(a)};${coord(b)}?overview=full&geometries=geojson`;
  const json = await getJSON(url);
  const r = json.routes?.[0];
  return r ? { coords: r.geometry.coordinates, s: Math.round(r.duration), m: Math.round(r.distance) } : null;
}

export function formatMinutes(sec) {
  const min = Math.max(1, Math.round(sec / 60));
  if (min < 60) return `${min} Min.`;
  const h = Math.floor(min / 60), r = min % 60;
  return r ? `${h} Std. ${r} Min.` : `${h} Std.`;
}
