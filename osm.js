// Parkhäuser, Parkplätze und Umgebung aus OpenStreetMap (Overpass API), aufbereitet und zwischengespeichert.

import { cache, distanceMeters, polygonArea, gridIndex } from './geo.js';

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
  const env = r + 500; // Umgebung etwas weiter als das Suchgebiet, damit auch Randlagen Nachbarn haben
  const sep = (name) => `make sep name="${name}"; out;`;
  return `[out:json][timeout:90];
nwr["amenity"="parking"]["parking"~"^(multi-storey|underground|rooftop)$"](around:${r},${c});
out geom qt;
${sep('lots')}
nwr["amenity"="parking"]["parking"!~"^(multi-storey|underground|rooftop)$"](around:${r},${c});
out bb qt;
${sep('places')}
node["place"~"^(city|town|village)$"](around:${Math.max(r + 8000, 15000)},${c});
out qt;
${sep('shops')}
node["shop"](around:${env},${c});
out skel qt;
${sep('food')}
node["amenity"~"^(restaurant|cafe|bar|pub|fast_food|biergarten|ice_cream)$"](around:${env},${c});
out skel qt;
${sep('poi')}
(
  nwr["shop"~"^(mall|department_store)$"](around:${env},${c});
  nwr["railway"="station"](around:${env},${c});
  nwr["amenity"~"^(hospital|university|college|theatre|cinema|arts_centre|townhall|marketplace|exhibition_centre|conference_centre|events_venue)$"](around:${env},${c});
  nwr["leisure"="stadium"](around:${r + 1000},${c});
  nwr["tourism"~"^(attraction|museum|zoo|theme_park)$"](around:${env},${c});
);
out center qt;
${sep('construction')}
way["highway"="construction"](around:${r + 250},${c});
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

const BAD_ACCESS = ['private', 'no', 'permissive_customers', 'delivery', 'employees', 'residents', 'permit', 'agricultural', 'forestry'];

/** Werksparkplätze großer Firmen: oft als „geduldet“ eingetragen, gedacht aber für Beschäftigte. */
const PLANT_OPERATOR = /^(daimler|mercedes[- ]benz|porsche|audi|robert bosch|bosch|sap|zf friedrichshafen)( group)?( truck)?( ag| se| gmbh)?$/i;
const STAFF_NAME = /werksangeh|werksparkplatz|mitarbeiter|personalpark|betriebsangeh|beschäftigte/i;
function isStaffOnly(t) {
  if (STAFF_NAME.test(t.name || '')) return true;
  return PLANT_OPERATOR.test((t.operator || '').trim()) && !['yes', 'public'].includes(t.access) && t.fee !== 'yes'
    && !/museum|arena|besucher|kunden/i.test(t.name || '');
}

/** Kapazität aus Grundfläche × Etagen (ca. 27 m² je Stellplatz im Parkhaus, 25 m² auf Parkplätzen). */
function estimateCapacity(e, t, garage) {
  let area = 0;
  if (e.type === 'way' && e.geometry) area = polygonArea(e.geometry.filter(Boolean));
  else if (e.bounds) { // nur Umriss bekannt: Rechteck × 0,7
    const b = e.bounds, kx = 111320 * Math.cos(b.minlat * Math.PI / 180);
    area = 0.7 * Math.abs(b.maxlon - b.minlon) * kx * Math.abs(b.maxlat - b.minlat) * 110540;
  }
  if (area < (garage ? 300 : 120)) return null;
  if (!garage) return Math.max(Math.round(area / 25 / 5) * 5, 5);
  const levelsTag = parseInt(t['parking:levels'] || t['building:levels'] || t.levels, 10);
  const levels = Number.isFinite(levelsTag) && levelsTag > 0 && levelsTag < 20 ? levelsTag
    : t.parking === 'multi-storey' ? 3 : 1;
  const raw = area * levels / 27;
  return Math.max(Math.round(raw / 10) * 10, 10);
}

function parkToRaw(e, garage) {
  const t = e.tags || {};
  if (BAD_ACCESS.includes(t.access) || BAD_ACCESS.includes(t['access:motor_vehicle'])) return null;
  if (isStaffOnly(t)) return null;
  // Kundenparkhäuser (Einkaufszentren) sind meist für alle offen und werden gekennzeichnet; Kundenparkplätze und Hotelgaragen fallen weg.
  const customers = t.access === 'customers' || t['access:motor_vehicle'] === 'customers';
  if (customers && (!garage || /hotel/i.test(t.name || ''))) return null;
  if (t.disused || t['disused:amenity'] || t.abandoned || t.construction) return null;
  const c = centerOf(e);
  if (!c) return null;
  const underground = t.parking === 'underground';
  const street = ['street_side', 'lane', 'layby', 'on_kerb', 'half_on_kerb'].includes(t.parking);
  // Unbenannte Anlagen ohne Hinweis auf öffentliche Nutzung sind oft privat (Wohnhäuser, Firmen).
  const publicHint = ['yes', 'public', 'permissive', 'destination'].includes(t.access) || t.fee || t.operator || t.charge || t.opening_hours || t.park_ride;
  const kind = underground ? 'Tiefgarage' : garage ? 'Parkhaus' : street ? 'Parkstreifen' : t.park_ride && t.park_ride !== 'no' ? 'P+R-Parkplatz' : 'Parkplatz';
  const name = t.name ? (/park|garage|p\s*\+\s*r/i.test(t.name) ? t.name : `${kind} ${t.name}`)
    : t.operator ? `${kind} ${t.operator}` : null;
  const streetAddr = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  const town = [t['addr:postcode'], t['addr:city']].filter(Boolean).join(' ');
  const height = t.maxheight ? parseFloat(t.maxheight.replace(',', '.')) : NaN;
  const capTag = parseInt(t.capacity, 10);
  const capEstimate = Number.isFinite(capTag) && capTag > 0 ? null : estimateCapacity(e, t, garage);
  const cap = Number.isFinite(capTag) && capTag > 0 ? capTag : capEstimate;
  if (garage) {
    if (customers && !t.name && t.fee !== 'yes' && (cap || 0) < 60) return null;
    if (!t.name && !publicHint && (underground || ((cap || 0) < 60))) return null;
  } else {
    // Parkplätze: kleine und unbekannte Flächen ohne Namen weglassen (meist Hof- oder Garagenstellplätze).
    if (!t.name && !publicHint && (cap || 0) < 12) return null;
    if ((cap || 0) < 3 && !t.name) return null;
  }
  return {
    id: `osm:${e.type}/${e.id}`, source: 'osm',
    name: name || kind, unnamed: !name, address: streetAddr ? (town ? `${streetAddr}, ${town}` : streetAddr) : null,
    type: underground ? 'UNDERGROUND' : garage ? 'CAR_PARK' : street ? 'ON_STREET' : 'OFF_STREET_PARKING_GROUND',
    lat: c.lat, lon: c.lon,
    capacity: cap,
    capacity_estimated: capEstimate != null,
    has_realtime_data: false,
    fee_description: t.charge || null,
    max_height: Number.isFinite(height) ? Math.round(height * 100) : null,
    max_stay: t.maxstay || null,
    opening_hours: t.opening_hours || null,
    public_url: t.website || t['contact:website'] || null,
    operator_name: t.operator || null,
    has_fee: t.fee ? t.fee !== 'no' : null,
    customers,
    park_and_ride: !!t.park_ride && t.park_ride !== 'no',
    osm_url: `https://www.openstreetmap.org/${e.type}/${e.id}`,
  };
}

const round5 = (v) => Math.round(v * 1e5);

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

/** Bereitet die Overpass-Antwort kompakt auf: Parkmöglichkeiten, Orte und Umgebung (für die Schätzung). */
function process(json) {
  let section = 'parking';
  const staff = []; // Werksparkhäuser sind teils doppelt erfasst (Umriss + Anlage), der zweite Eintrag ohne Betreiber
  const parks = [], places = [], shops = [], food = [], pois = [], construction = [];
  for (const e of json.elements || []) {
    if (e.type === 'sep') { section = e.tags?.name; continue; }
    if (section === 'parking' || section === 'lots') {
      const r = parkToRaw(e, section === 'parking');
      if (r) parks.push(r);
      else if (e.tags?.name && isStaffOnly(e.tags)) { const c = centerOf(e); if (c) staff.push({ name: e.tags.name, ...c }); }
    }
    else if (section === 'places') {
      const pop = parseInt(String(e.tags?.population || '').replace(/[.\s]/g, ''), 10);
      if (e.tags?.name && e.lat != null) places.push({ name: e.tags.name, kind: e.tags.place, lat: e.lat, lon: e.lon, pop: Number.isFinite(pop) ? pop : null });
    } else if (section === 'shops') shops.push([round5(e.lat), round5(e.lon)]);
    else if (section === 'food') food.push([round5(e.lat), round5(e.lon)]);
    else if (section === 'poi') {
      const kind = POI_KIND(e.tags || {}), c = centerOf(e);
      if (kind && c) pois.push({ k: kind[0], label: kind[1], n: e.tags.name || null, lat: +c.lat.toFixed(5), lon: +c.lon.toFixed(5) });
    } else if (section === 'construction') {
      const c = centerOf(e);
      if (c) construction.push({ n: e.tags?.name || null, lat: +c.lat.toFixed(5), lon: +c.lon.toFixed(5) });
    }
  }
  const open = parks.filter((p) => !staff.some((s) => s.name === p.name && distanceMeters(s, p) < 300));
  return { parks: open, places, env: { shops, food, pois, construction } };
}

/** Parkhäuser, Parkplätze + Umgebung um einen Ort; 7 Tage zwischengespeichert. */
export async function loadOSM(place) {
  const key = `osm:v5:${place.lat.toFixed(3)},${place.lon.toFixed(3)},${place.radius}`;
  const cached = cache.get(key, CACHE_DAYS * 86400000);
  if (cached) return cached;
  const json = await fetchOverpass(buildQuery(place.lat, place.lon, place.radius));
  const result = process(json);
  cache.set(key, result, 'osm:', 4);
  return result;
}

export function cachedOSM(place) {
  return cache.get(`osm:v5:${place.lat.toFixed(3)},${place.lon.toFixed(3)},${place.radius}`, CACHE_DAYS * 86400000);
}
