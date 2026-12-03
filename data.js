// Datenquellen und Datenmodell.
// Echtzeit: MobiData BW (Baden-Württemberg), Freie und Hansestadt Hamburg, ParkenDD (einige Städte).
// Ergänzend: Parkhäuser aus OpenStreetMap (ohne Belegung → Schätzung).

import { clamp, distanceMeters } from './geo.js';
import { loadOSM, cachedOSM } from './osm.js';

export { clamp, distanceMeters };

const MOBIDATA = 'https://api.mobidata-bw.de/park-api/api/public/v3/parking-sites';
const HAMBURG = 'https://api.hamburg.de/datasets/v1/parkhaeuser/collections/parkhaeuser/items';
const PARKENDD = 'https://api.parkendd.de';
const STALE_MS = 3 * 60 * 60 * 1000;

export const SOURCES = {
  mobidata: 'Echtzeit: MobiData BW – Datenlizenz Deutschland – Namensnennung 2.0',
  hamburg: 'Echtzeit Hamburg: Freie und Hansestadt Hamburg (LGV) – Datenlizenz Deutschland – Namensnennung 2.0',
  parkendd: 'Echtzeit: ParkenDD (OK Lab Dresden) mit Daten der jeweiligen Städte',
  osm: 'Parkhäuser und Umgebung: © OpenStreetMap-Mitwirkende (ODbL)',
};
export const SOURCE_LABEL = {
  mobidata: 'MobiData BW', hamburg: 'Freie und Hansestadt Hamburg', parkendd: 'ParkenDD', osm: 'OpenStreetMap',
};

export const DEFAULT_PLACE = {
  name: 'Stuttgart', label: 'Baden-Württemberg', state: 'Baden-Württemberg',
  lat: 48.7758, lon: 9.1800, radius: 5000,
};

// ---------- Echtzeitquellen ----------

async function getJSON(url, timeoutMs = 20000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

const MOBIDATA_TYPES = new Set(['CAR_PARK', 'UNDERGROUND']);

async function fromMobiData(place) {
  const url = new URL(MOBIDATA);
  url.search = new URLSearchParams({
    purpose: 'CAR', limit: '1000', lat: String(place.lat), lon: String(place.lon), radius: String(place.radius),
  });
  const json = await getJSON(url);
  return (json.items || []).filter((s) => s.lat && s.lon).filter((s) => {
    const pr = Array.isArray(s.park_and_ride_type) && s.park_and_ride_type.some((x) => x !== 'NO');
    return MOBIDATA_TYPES.has(s.type) || (s.type === 'OFF_STREET_PARKING_GROUND' && (s.has_realtime_data || pr));
  }).map((s) => ({ ...s, id: `mb:${s.id}`, source: 'mobidata', sub: s.source_id, lat: +s.lat, lon: +s.lon }));
}

const inHamburg = (p) => p.lat > 53.35 && p.lat < 53.78 && p.lon > 9.65 && p.lon < 10.4;

/** „03.12.2026, 06:05“ (deutsche Ortszeit) → Date. */
function parseGermanTime(s) {
  const m = /^(\d{2})\.(\d{2})\.(\d{4}),\s*(\d{2}):(\d{2})/.exec(s || '');
  if (!m) return null;
  const guess = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]));
  const berlin = new Date(guess.toLocaleString('en-US', { timeZone: 'Europe/Berlin' }));
  const utc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess.getTime() - (berlin - utc));
}

async function fromHamburg(place) {
  if (!inHamburg(place)) return [];
  const dLat = place.radius / 111000, dLon = place.radius / (111000 * Math.cos(place.lat * Math.PI / 180));
  const bbox = [place.lon - dLon, place.lat - dLat, place.lon + dLon, place.lat + dLat].map((v) => v.toFixed(5)).join(',');
  const json = await getJSON(`${HAMBURG}?f=json&limit=500&bbox=${bbox}`);
  return (json.features || []).filter((f) => f.geometry?.coordinates).map((f) => {
    const p = f.properties || {};
    const [lon, lat] = f.geometry.coordinates;
    const received = parseGermanTime(p.received);
    const total = p.gesamt ?? p.stellplaetze_gesamt ?? null;
    return {
      id: `hh:${f.id}`, source: 'hamburg', name: p.name,
      address: [[p.strasse, p.hausnr].filter(Boolean).join(' '), 'Hamburg'].filter(Boolean).join(', '),
      type: /tiefgarage/i.test(p.art || '') ? 'UNDERGROUND' : 'CAR_PARK',
      lat, lon, capacity: p.stellplaetze_gesamt ?? null,
      has_realtime_data: p.frei != null,
      realtime_free_capacity: p.frei ?? null, realtime_capacity: total,
      realtime_data_updated_at: received?.toISOString() ?? null,
      fee_description: p.preise || null,
      max_height: p.einfahrtshoehe_in_meter ? Math.round(p.einfahrtshoehe_in_meter * 100) : null,
      opening_hours: /24 Stunden/.test(p.oeffnungszeit || '') ? '24/7' : null,
      opening_text: p.oeffnungszeit || null,
      public_url: p.link || null, operator_name: p.betreiber || null,
      park_and_ride: p.pur === 'ja',
    };
  });
}

// ParkenDD: nur deutsche Städte außerhalb Baden-Württembergs (BW deckt MobiData ab).
const PARKENDD_SKIP = new Set(['Aarhus', 'Basel', 'Zuerich', 'Freiburg', 'Heidelberg', 'Heilbronn', 'Karlsruhe', 'Konstanz', 'Mannheim', 'Ulm']);
let parkenddIndex = null;

async function fromParkenDD(place) {
  if (!parkenddIndex) parkenddIndex = getJSON(`${PARKENDD}/`).then((j) => j.cities || {});
  const cities = Object.entries(await parkenddIndex)
    .filter(([id, c]) => !PARKENDD_SKIP.has(id) && c.coords &&
      distanceMeters(place, { lat: c.coords.lat, lon: c.coords.lng }) < place.radius + 25000);
  const lists = await Promise.all(cities.map(async ([id]) => {
    const json = await getJSON(`${PARKENDD}/${id}`).catch(() => null);
    if (!json) return [];
    const updated = json.last_updated ? new Date(`${json.last_updated}Z`) : null;
    return (json.lots || []).filter((l) => l.coords?.lat && distanceMeters(place, { lat: l.coords.lat, lon: l.coords.lng }) < place.radius)
      .map((l) => {
        const hasData = ['open', 'closed'].includes(l.state) && l.free >= 0;
        return {
          id: `pd:${id}:${l.id}`, source: 'parkendd', name: l.name, address: l.address || null,
          type: /tiefgarage/i.test(l.lot_type || '') ? 'UNDERGROUND' : /parkplatz/i.test(l.lot_type || '') ? 'OFF_STREET_PARKING_GROUND' : 'CAR_PARK',
          lat: l.coords.lat, lon: l.coords.lng, capacity: l.total > 0 ? l.total : null,
          has_realtime_data: hasData, realtime_free_capacity: hasData ? l.free : null,
          realtime_capacity: l.total > 0 ? l.total : null,
          realtime_data_updated_at: updated?.toISOString() ?? null,
          realtime_opening_status: l.state === 'closed' ? 'CLOSED' : null,
        };
      });
  }));
  return lists.flat();
}

/** Alle Echtzeitquellen parallel; einzelne Ausfälle werden gemeldet, aber nicht als Gesamtfehler. */
export async function loadRealtime(place) {
  const results = await Promise.allSettled([fromMobiData(place), fromHamburg(place), fromParkenDD(place)]);
  const raws = [], failed = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') raws.push(...r.value);
    else failed.push(['MobiData BW', 'Hamburg', 'ParkenDD'][i]);
  });
  // Doppelte Einträge verschiedener (Teil-)Quellen verwerfen; Einträge mit Echtzeitdaten haben Vorrang.
  const hasLive = (r) => r.has_realtime_data === true && r.realtime_free_capacity != null;
  raws.sort((a, b) => hasLive(b) - hasLive(a));
  const unique = [];
  for (const r of raws) {
    if (!unique.some((u) => (u.source !== r.source || u.sub !== r.sub) && isSame(u, r))) unique.push(r);
  }
  return { raws: unique, failed };
}

export { loadOSM, cachedOSM };

// ---------- Zusammenführen ----------

const STOP = new Set(['parkhaus', 'tiefgarage', 'garage', 'parkplatz', 'parken', 'park', 'center', 'zentrum', 'stuttgart', 'hamburg']);
const tokens = (s) => new Set(String(s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)));

/** Gleiche Anlage? < 60 m, oder < 250 m mit ähnlicher Kapazität bzw. gemeinsamem Namensbestandteil. */
function isSame(a, b) {
  const d = distanceMeters(a, b);
  if (d < 60) return true;
  if (d >= 250) return false;
  if (a.capacity > 0 && b.capacity > 0 && !a.capacity_estimated && !b.capacity_estimated &&
    Math.abs(a.capacity - b.capacity) / Math.max(a.capacity, b.capacity) <= 0.1) return true;
  const ta = tokens(a.name);
  for (const w of tokens(b.name)) if (ta.has(w)) return true;
  return false;
}

/** Echtzeit + OSM zu einer Liste; OSM-Umgebungsdaten werden an passende Echtzeit-Einträge gehängt. */
export function combine(place, realtimeRaws, osm, now = new Date()) {
  const raws = realtimeRaws.map((r) => ({ ...r }));
  for (const o of osm?.parks || []) {
    const match = raws.find((r) => r.source !== 'osm' && isSame(r, o));
    if (match) {
      match.ctx = o.ctx;
      if (!(match.capacity > 0) && o.capacity) { match.capacity = o.capacity; match.capacity_estimated = o.capacity_estimated; }
      match.opening_hours ??= o.opening_hours;
      match.fee_description ??= o.fee_description;
      match.has_fee ??= o.has_fee;
      match.max_height ??= o.max_height;
      match.osm_url = o.osm_url;
    } else if (!raws.some((r) => r.source === 'osm' && distanceMeters(r, o) < 40)) {
      raws.push({ ...o });
    }
  }
  const places = osm?.places?.length ? osm.places : [];
  return raws.map((r) => makeSite(r, place, places, now));
}

/** Nächstgelegener Ort (Stadt/Gemeinde) mit Entfernung zum Ortszentrum. */
function townFor(site, place, places) {
  let best = null;
  for (const p of places) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    const d = distanceMeters(site, p);
    // Größere Orte „ziehen“ weiter: Entfernung relativ zur Ortsgröße bewerten.
    const reach = p.pop ? clamp(Math.sqrt(p.pop / 10000), 1, 5) : p.kind === 'city' ? 3 : p.kind === 'town' ? 1.6 : 1;
    const score = d / reach;
    if (!best || score < best.score) best = { name: p.name, kind: p.kind, pop: p.pop, d: Math.round(d), score };
  }
  if (best) { delete best.score; return best; }
  return { name: place.name, kind: null, pop: null, d: Math.round(distanceMeters(site, place)) };
}

// ---------- Modell ----------

const TYPE_LABELS = {
  CAR_PARK: 'Parkhaus', UNDERGROUND: 'Tiefgarage',
  OFF_STREET_PARKING_GROUND: 'Parkplatz', ON_STREET: 'Straßenrand',
};

export function makeSite(r, place, places = [], now = new Date()) {
  const updated = r.realtime_data_updated_at ? new Date(r.realtime_data_updated_at) : null;
  const isLive = r.has_realtime_data === true && r.realtime_free_capacity != null &&
    updated != null && now - updated < STALE_MS;
  const isClosed = r.realtime_opening_status === 'CLOSED';
  const totalCapacity = isLive && r.realtime_capacity > 0 ? r.realtime_capacity : r.capacity > 0 ? r.capacity : null;
  const freeSpaces = isLive ? Math.max(r.realtime_free_capacity, 0) : null;
  const occupancy = freeSpaces != null && totalCapacity ? clamp(1 - freeSpaces / totalCapacity, 0, 1) : null;
  const isParkAndRide = r.park_and_ride === true ||
    (Array.isArray(r.park_and_ride_type) && r.park_and_ride_type.some((x) => x !== 'NO'));

  let level = 'unknown';
  if (isClosed) level = 'closed';
  else if (occupancy != null) level = freeSpaces === 0 || occupancy >= 0.9 ? 'high' : occupancy >= 0.7 ? 'medium' : 'low';

  const site = {
    id: r.id, source: r.source, name: r.name || 'Parkhaus', type: r.type, lat: r.lat, lon: r.lon,
    displayName: displayName(r, isParkAndRide, place),
    typeLabel: TYPE_LABELS[r.type] || 'Parkplatz',
    displayAddress: r.address || null,
    capacity: r.capacity, capacityEstimated: !!r.capacity_estimated && !isLive,
    isLive, isClosed, updated, totalCapacity, freeSpaces, occupancy, level,
    feeDescription: r.fee_description || null, hasFee: r.has_fee ?? null,
    maxHeight: r.max_height || null, openingHours: r.opening_hours || null, openingText: r.opening_text || null,
    publicUrl: r.public_url || null, operatorName: r.operator_name || null,
    isParkAndRide, osmUrl: r.osm_url || null,
    ctx: r.ctx || null,
  };
  site.town = townFor(site, place, places);
  return site;
}

function displayName(r, isParkAndRide, place) {
  const name = (r.name || '').trim();
  if (name === 'Parkplatz' || name === 'Straßen-Parkplatz') {
    const kind = r.type === 'ON_STREET' ? 'Straßenparkplätze' : 'Parkplatz';
    return (isParkAndRide ? `P+R-${kind}` : kind) + (r.address ? ` ${r.address}` : '');
  }
  for (const prefix of [`${place.name}, `, `${place.name} `, 'Stuttgart, ', 'Stuttgart ']) {
    if (name.startsWith(prefix) && name.length > prefix.length + 2) return name.slice(prefix.length).trim();
  }
  return name || 'Parkhaus';
}

// ---------- Formatierung ----------

export function formatStand(date) {
  if (!date) return 'Keine Echtzeitdaten';
  const time = date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const today = new Date().toDateString() === date.toDateString();
  return today ? `Stand ${time} Uhr` : `Stand ${date.toLocaleDateString('de-DE')} ${time} Uhr`;
}

export function formatDistance(m) {
  if (m == null) return null;
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
}

export function formatNumber(n) {
  return n.toLocaleString('de-DE');
}

/** Öffnungszeiten im OSM-Format auf Deutsch. */
export function formatOpeningHours(raw) {
  if (raw === '24/7') return 'durchgehend geöffnet';
  const map = { Tu: 'Di', We: 'Mi', Th: 'Do', Su: 'So', PH: 'Feiertage', off: 'geschlossen' };
  return raw.replace(/\b(Tu|We|Th|Su|PH|off)\b/g, (m) => map[m]).split('; ').join('\n');
}
