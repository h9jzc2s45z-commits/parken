// Parkhäuser und Umgebung aus OpenStreetMap (Overpass API), aufbereitet und zwischengespeichert.

import { cache, distanceMeters, polygonArea } from './geo.js';

const ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const REQUEST_MS = 35000;  // je Anfrage
const TOTAL_MS = 120000;   // insgesamt, inkl. Wiederholungen
const CACHE_DAYS = 7;

function buildQuery(lat, lon, r) {
  const c = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const sep = (name) => `make sep name="${name}"; out;`;
  return `[out:json][timeout:60];
nwr["amenity"="parking"]["parking"~"^(multi-storey|underground|rooftop)$"](around:${r},${c})->.p;
.p out geom qt;
${sep('places')}
node["place"~"^(city|town|village)$"](around:${Math.max(r + 8000, 15000)},${c});
out qt;
${sep('shops')}
node["shop"](around.p:400);
out skel qt;
${sep('food')}
node["amenity"~"^(restaurant|cafe|bar|pub|fast_food|biergarten|ice_cream)$"](around.p:400);
out skel qt;
${sep('poi')}
(
  nwr["shop"~"^(mall|department_store)$"](around.p:500);
  nwr["railway"="station"](around.p:500);
  nwr["amenity"~"^(hospital|university|college|theatre|cinema|arts_centre|townhall|marketplace|exhibition_centre|conference_centre|events_venue)$"](around.p:500);
  nwr["leisure"="stadium"](around.p:1000);
  nwr["tourism"~"^(attraction|museum|zoo|theme_park)$"](around.p:500);
);
out center qt;
${sep('construction')}
way["highway"="construction"](around.p:250);
out center qt;`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tryOnce(url, query, timeoutMs) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.remark && /runtime error/i.test(json.remark)) throw new Error(json.remark);
    return json;
  } finally { clearTimeout(timer); }
}

/** Öffentliche Overpass-Server sind oft ausgelastet: der Reihe nach probieren, mit wachsender Pause. */
async function fetchOverpass(query) {
  const deadline = Date.now() + TOTAL_MS;
  let lastError = new Error('Overpass nicht erreichbar');
  for (let round = 0; Date.now() < deadline; round++) {
    for (const url of ENDPOINTS) {
      const left = deadline - Date.now();
      if (left < 3000) break;
      try { return await tryOnce(url, query, Math.min(REQUEST_MS, left)); } catch (e) { lastError = e; }
    }
    await sleep(Math.min(1500 * 2 ** round, 8000));
  }
  throw lastError;
}

const POI_KIND = (t) => {
  if (t.shop === 'mall') return ['mall', 'Einkaufszentrum'];
  if (t.shop === 'department_store') return ['mall', 'Kaufhaus'];
  if (t.railway === 'station') {
    if (['subway', 'light_rail', 'tram'].includes(t.station)) return null;
    return ['station', 'Bahnhof'];
  }
  switch (t.amenity) {
    case 'hospital': return ['hospital', 'Klinik'];
    case 'university': case 'college': return ['university', 'Hochschule'];
    case 'theatre': return ['culture', 'Theater'];
    case 'cinema': return ['culture', 'Kino'];
    case 'arts_centre': case 'events_venue': return ['culture', 'Veranstaltungsort'];
    case 'townhall': return ['townhall', 'Rathaus'];
    case 'marketplace': return ['market', 'Marktplatz'];
    case 'exhibition_centre': return ['fair', 'Messe'];
    case 'conference_centre': return ['fair', 'Kongresszentrum'];
    default: break;
  }
  if (t.leisure === 'stadium') return ['stadium', 'Stadion'];
  if (t.tourism === 'zoo') return ['sight', 'Zoo'];
  if (t.tourism === 'theme_park') return ['sight', 'Freizeitpark'];
  if (t.tourism === 'museum') return ['sight', 'Museum'];
  if (t.tourism === 'attraction') return ['sight', 'Sehenswürdigkeit'];
  return null;
};

const centerOf = (e) => {
  if (e.lat != null) return { lat: e.lat, lon: e.lon };
  if (e.center) return { lat: e.center.lat, lon: e.center.lon };
  if (e.bounds) return { lat: (e.bounds.minlat + e.bounds.maxlat) / 2, lon: (e.bounds.minlon + e.bounds.maxlon) / 2 };
  if (e.geometry?.length) {
    const g = e.geometry.filter(Boolean);
    return { lat: g.reduce((s, p) => s + p.lat, 0) / g.length, lon: g.reduce((s, p) => s + p.lon, 0) / g.length };
  }
  return null;
};

/** Kapazität aus Grundfläche × Etagen (ca. 27 m² je Stellplatz inkl. Fahrgassen und Rampen). */
function estimateCapacity(e, t) {
  if (e.type !== 'way' || !e.geometry) return null;
  const area = polygonArea(e.geometry.filter(Boolean));
  if (area < 300) return null;
  const levelsTag = parseInt(t['parking:levels'] || t['building:levels'] || t.levels, 10);
  const levels = Number.isFinite(levelsTag) && levelsTag > 0 && levelsTag < 20 ? levelsTag
    : t.parking === 'multi-storey' ? 3 : 1;
  const raw = area * levels / 27;
  return Math.max(Math.round(raw / 10) * 10, 10);
}

function parkToRaw(e) {
  const t = e.tags || {};
  if (['private', 'customers', 'no', 'permissive_customers', 'delivery'].includes(t.access)) return null;
  if (t.disused || t['disused:amenity'] || t.abandoned) return null;
  const c = centerOf(e);
  if (!c) return null;
  const underground = t.parking === 'underground';
  // Unbenannte Anlagen ohne Hinweis auf öffentliche Nutzung sind meist privat (Wohnhäuser, Firmen).
  const publicHint = ['yes', 'public', 'permissive'].includes(t.access) || t.fee || t.operator || t.charge || t.opening_hours;
  const kind = underground ? 'Tiefgarage' : 'Parkhaus';
  const name = t.name ? (t.name.toLowerCase().includes(kind.toLowerCase()) ? t.name : `${kind} ${t.name}`)
    : t.operator ? `${kind} ${t.operator}` : `${kind} (ohne Namen in OSM)`;
  const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  const town = [t['addr:postcode'], t['addr:city']].filter(Boolean).join(' ');
  const height = t.maxheight ? parseFloat(t.maxheight.replace(',', '.')) : NaN;
  const capTag = parseInt(t.capacity, 10);
  const capEstimate = Number.isFinite(capTag) && capTag > 0 ? null : estimateCapacity(e, t);
  if (!t.name && !publicHint && (underground || ((capTag || capEstimate || 0) < 60))) return null;
  return {
    id: `osm:${e.type}/${e.id}`, source: 'osm',
    name, address: street ? (town ? `${street}, ${town}` : street) : null,
    type: underground ? 'UNDERGROUND' : 'CAR_PARK',
    lat: c.lat, lon: c.lon,
    capacity: Number.isFinite(capTag) && capTag > 0 ? capTag : capEstimate,
    capacity_estimated: capEstimate != null,
    has_realtime_data: false,
    fee_description: t.charge || null,
    max_height: Number.isFinite(height) ? Math.round(height * 100) : null,
    opening_hours: t.opening_hours || null,
    public_url: t.website || t['contact:website'] || null,
    operator_name: t.operator || null,
    has_fee: t.fee ? t.fee === 'yes' : null,
    park_and_ride: t.park_ride && t.park_ride !== 'no',
    osm_url: `https://www.openstreetmap.org/${e.type}/${e.id}`,
  };
}

/** Bereitet die Overpass-Antwort kompakt auf: Parkhäuser samt Umgebungsmerkmalen, Orte. */
function process(json) {
  let section = 'parking';
  const parks = [], places = [], shops = [], food = [], pois = [], construction = [];
  for (const e of json.elements || []) {
    if (e.type === 'sep') { section = e.tags?.name; continue; }
    if (section === 'parking') { const r = parkToRaw(e); if (r) parks.push(r); }
    else if (section === 'places') {
      const pop = parseInt(String(e.tags?.population || '').replace(/[.\s]/g, ''), 10);
      if (e.tags?.name) places.push({ name: e.tags.name, kind: e.tags.place, lat: e.lat, lon: e.lon, pop: Number.isFinite(pop) ? pop : null });
    } else if (section === 'shops') shops.push({ lat: e.lat, lon: e.lon });
    else if (section === 'food') food.push({ lat: e.lat, lon: e.lon });
    else if (section === 'poi') {
      const kind = POI_KIND(e.tags || {}), c = centerOf(e);
      if (kind && c) pois.push({ k: kind[0], label: kind[1], n: e.tags.name || null, ...c });
    } else if (section === 'construction') {
      const c = centerOf(e);
      if (c) construction.push({ n: e.tags?.name || null, ...c });
    }
  }
  const count = (list, p, r) => list.reduce((n, x) => n + (distanceMeters(p, x) <= r ? 1 : 0), 0);
  for (const p of parks) {
    const nearPois = pois.map((x) => ({ k: x.k, label: x.label, n: x.n, d: Math.round(distanceMeters(p, x)) }))
      .filter((x) => x.d <= (x.k === 'stadium' ? 1000 : x.k === 'hospital' || x.k === 'university' ? 700 : 600))
      .sort((a, b) => a.d - b.d);
    const seen = new Set();
    p.ctx = {
      shops: count(shops, p, 400),
      food: count(food, p, 400),
      pois: nearPois.filter((x) => { const k = `${x.k}:${x.n}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12),
      construction: construction.map((x) => ({ n: x.n, d: Math.round(distanceMeters(p, x)) }))
        .filter((x) => x.d <= 250).sort((a, b) => a.d - b.d).slice(0, 3),
    };
  }
  return { parks, places };
}

/** Parkhäuser + Umgebung um einen Ort; 7 Tage zwischengespeichert. */
export async function loadOSM(place) {
  const key = `osm:v3:${place.lat.toFixed(3)},${place.lon.toFixed(3)},${place.radius}`;
  const cached = cache.get(key, CACHE_DAYS * 86400000);
  if (cached) return cached;
  const json = await fetchOverpass(buildQuery(place.lat, place.lon, place.radius));
  const result = process(json);
  cache.set(key, result, 'osm:', 6);
  return result;
}

export function cachedOSM(place) {
  return cache.get(`osm:v3:${place.lat.toFixed(3)},${place.lon.toFixed(3)},${place.radius}`, CACHE_DAYS * 86400000);
}
