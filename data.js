// Datenquellen und Datenmodell.
// Vorerst nur Baden-Württemberg: MobiData BW (Parkhäuser, Parkplätze, Straßenparken) + OpenStreetMap.
// Hamburg und ParkenDD bleiben für eine spätere Ausweitung im Code, sind aber abgeschaltet.

import { clamp, distanceMeters, gridIndex, cache } from './geo.js';
import { loadOSM, cachedOSM, contextFor } from './osm.js';
import { PRICES, PRICES_CHECKED } from './prices.js';

export { PRICES_CHECKED };

export { clamp, distanceMeters };

const MOBIDATA = 'https://api.mobidata-bw.de/park-api/api/public/v3/parking-sites';
const HAMBURG = 'https://api.hamburg.de/datasets/v1/parkhaeuser/collections/parkhaeuser/items';
const PARKENDD = 'https://api.parkendd.de';
const STALE_MS = 3 * 60 * 60 * 1000;

export const SOURCES = {
  mobidata: 'Echtzeit: MobiData BW – Datenlizenz Deutschland – Namensnennung 2.0',
  hamburg: 'Echtzeit Hamburg: Freie und Hansestadt Hamburg (LGV) – Datenlizenz Deutschland – Namensnennung 2.0',
  parkendd: 'Echtzeit: ParkenDD (OK Lab Dresden) mit Daten der jeweiligen Städte',
  osm: 'Parkhäuser, Parkplätze und Umgebung: © OpenStreetMap-Mitwirkende (ODbL)',
};
export const SOURCE_LABEL = {
  mobidata: 'MobiData BW', hamburg: 'Freie und Hansestadt Hamburg', parkendd: 'ParkenDD', osm: 'OpenStreetMap',
};

/** Abgedecktes Gebiet. Für ganz Deutschland: OTHER_REGIONS = true und Suche/Hinweise in app.js anpassen. */
export const REGION = { name: 'Baden-Württemberg', code: '08', bbox: [7.5, 47.5, 10.5, 49.8] };
const OTHER_REGIONS = false;

/** Liegt ein Ort (laut Bundesland bzw. Koordinaten) in Baden-Württemberg? */
export function inRegion(p) {
  if (p?.state) return p.state === REGION.name;
  const [w, s, e, n] = REGION.bbox;
  return p?.lat > s && p?.lat < n && p?.lon > w && p?.lon < e;
}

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

/** Alle Seiten einer MobiData-Abfrage (je 1000 Einträge, über next_path). */
async function mobiPages(params, maxPages) {
  const url = new URL(MOBIDATA);
  url.search = new URLSearchParams({ purpose: 'CAR', limit: '1000', ...params });
  const items = [];
  for (let page = 0; page < maxPages; page++) {
    const json = await getJSON(url);
    items.push(...(json.items || []));
    if (!json.next_id || !(json.items || []).length) break;
    url.searchParams.set('start', String(json.next_id));
  }
  return items;
}

const ONLY_FOR = new Set(['RESIDENT', 'DISABLED', 'CHARGING', 'CARSHARING', 'TAXI', 'DELIVERY', 'TRUCK', 'BUS']);

/** Für normale Autofahrer nutzbar? Lkw-Parkplätze, reine Bewohner-, Behinderten-, Lade- und Carsharing-Plätze sowie Orte außerhalb BW fallen weg. */
function usable(s) {
  if (!s.lat || !s.lon) return false;
  if (s.official_region_code && !s.official_region_code.startsWith(REGION.code)) return false;
  if (!s.official_region_code && !inRegion({ lat: +s.lat, lon: +s.lon })) return false;
  const limits = (s.restrictions || []).filter((r) => r.type);
  const types = limits.map((r) => r.type);
  if (types.includes('TRUCK') || types.includes('BUS')) return false;
  // Mit Anzahl („davon 2 Behindertenplätze“) ist es nur ein Teil der Anlage – der Rest bleibt für alle nutzbar.
  const partial = limits.every((r) => r.capacity != null) && limits.reduce((n, r) => n + r.capacity, 0) < (s.capacity || 1);
  if (types.length && !partial && types.every((t) => ONLY_FOR.has(t)) && !/öffentlichkeit|parkschein/i.test(s.name || '')) return false;
  return true;
}

const mobiRaw = (s) => ({ ...s, id: `mb:${s.id}`, source: 'mobidata', sub: s.source_id, lat: +s.lat, lon: +s.lon });

/** Parkhäuser, Tiefgaragen und Parkplätze (mit Echtzeitdaten, wo vorhanden). */
async function fromMobiData(place) {
  const geo = { lat: String(place.lat), lon: String(place.lon), radius: String(place.radius) };
  const lists = await Promise.all(['CAR_PARK', 'UNDERGROUND', 'OFF_STREET_PARKING_GROUND', 'OTHER']
    .map((type) => mobiPages({ ...geo, type }, 5)));
  return lists.flat().filter(usable).map(mobiRaw);
}

// ---------- Straßenparken (MobiData, abschnittsweise → je Straße zusammengefasst) ----------

const STREET_DAYS = 1;
const GENERIC_STREET = /^(straßen-?parkplatz|straßenparkplatz|parkplatz|parkstreifen|parken|bewohner-parkplatz.*)$/i;
const streetKey = (place) => `street:v2:${place.lat.toFixed(3)},${place.lon.toFixed(3)},${place.radius}`;

/** Häufigster Wert einer Liste. */
function mode(values) {
  const n = new Map();
  for (const v of values) if (v) n.set(v, (n.get(v) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

const cleanRule = (s) => s ? s.replace(/_/g, ' ').replace(/\s+-\s+/g, ' · ').replace(/\s{2,}/g, ' ').trim() : null;

/** Abschnitte derselben Straße (bzw. ohne Straßennamen: im 200-m-Raster) zu einer Parkmöglichkeit bündeln. */
function aggregateStreets(items) {
  const groups = new Map();
  const cell = 200 / 111000;
  for (const s of items) {
    const name = (s.name || '').trim();
    const street = name && !GENERIC_STREET.test(name) ? name.replace(/,\s*\d{5}.*$/, '') : null;
    const base = street ? `${s.source_id}|${street.toLowerCase()}` : `${s.source_id}|#${Math.floor(s.lat / cell)}:${Math.floor(s.lon / (cell * 1.5))}`;
    // Lange Straßen in Stücke von max. ca. 600 m teilen.
    let list = groups.get(base);
    if (!list) groups.set(base, list = []);
    let g = list.find((x) => distanceMeters(x.first, s) < 600);
    if (!g) list.push(g = { first: s, street, items: [] });
    g.items.push(s);
  }
  const out = [];
  for (const list of groups.values()) {
    for (const g of list) {
      const xs = g.items;
      const lat = xs.reduce((a, x) => a + x.lat, 0) / xs.length, lon = xs.reduce((a, x) => a + x.lon, 0) / xs.length;
      // Navigationsziel: der Abschnitt, der der Mitte am nächsten liegt (liegt sicher auf der Straße).
      const rep = xs.reduce((best, x) => (distanceMeters(x, { lat, lon }) < distanceMeters(best, { lat, lon }) ? x : best), xs[0]);
      const cap = xs.reduce((a, x) => a + (x.capacity > 0 ? x.capacity : 0), 0);
      const fees = xs.map((x) => x.has_fee).filter((v) => v != null);
      const residents = xs.filter((x) => /bewohner|anwohner|resident/i.test(`${x.name} ${x.description || ''}`)).length;
      const stays = xs.map((x) => x.max_stay || (x.restrictions || []).find((r) => r.max_stay)?.max_stay).filter(Boolean);
      const town = rep.address?.split(',').slice(1).join(',').trim() || null;
      out.push({
        id: `mbs:${rep.id}`, source: 'mobidata', sub: rep.source_id, type: 'ON_STREET',
        name: g.street || 'Straßenparkplätze', street: g.street,
        address: g.street ? [g.street, town].filter(Boolean).join(', ') : null,
        lat: +rep.lat, lon: +rep.lon,
        capacity: cap || null, segments: xs.length,
        has_fee: fees.length ? fees.filter(Boolean).length >= fees.length / 2 : null,
        fee_mixed: fees.length > 0 && fees.some(Boolean) && !fees.every(Boolean),
        resident_share: residents / xs.length,
        max_stay: mode(stays),
        rule: cleanRule(mode(xs.map((x) => x.description))),
        has_realtime_data: false,
      });
    }
  }
  return out;
}

/** Straßenparken rund um einen Ort; einmal am Tag geladen (kann einige Tausend Abschnitte umfassen). */
export async function loadStreets(place) {
  const key = streetKey(place);
  const cached = cache.get(key, STREET_DAYS * 86400000);
  if (cached) return cached;
  const items = await mobiPages({ lat: String(place.lat), lon: String(place.lon), radius: String(place.radius), type: 'ON_STREET' }, 15);
  const result = aggregateStreets(items.filter(usable).map((s) => ({ ...s, lat: +s.lat, lon: +s.lon })));
  cache.set(key, result, 'street:', 3);
  return result;
}

export const cachedStreets = (place) => cache.get(streetKey(place), STREET_DAYS * 86400000);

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
  const results = await Promise.allSettled([
    fromMobiData(place),
    OTHER_REGIONS ? fromHamburg(place) : [],
    OTHER_REGIONS ? fromParkenDD(place) : [],
  ]);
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

/** Echtzeit + Straßenparken + OSM zu einer Liste; OSM-Daten ergänzen passende MobiData-Einträge. */
export function combine(place, realtimeRaws, osm, streets = [], now = new Date()) {
  const raws = realtimeRaws.map((r) => ({ ...r }));
  const index = gridIndex(raws, 250);
  for (const st of streets || []) {
    const r = { ...st };
    raws.push(r); index.add(r);
  }
  for (const o of osm?.parks || []) {
    const near = index.near(o, 250);
    const match = near.find((r) => r.source !== 'osm' && sameKind(r, o) && isSame(r, o));
    if (match) {
      if (!(match.capacity > 0) && o.capacity) { match.capacity = o.capacity; match.capacity_estimated = o.capacity_estimated; }
      match.opening_hours ??= o.opening_hours;
      match.fee_description ??= o.fee_description;
      match.has_fee ??= o.has_fee;
      match.max_height ??= o.max_height;
      match.osm_url ??= o.osm_url;
      if (!match.name || /^(Parkplatz|Straßen-Parkplatz)$/.test(match.name)) match.osm_name = o.name;
    } else if (!near.some((r) => r.source === 'osm' && (distanceMeters(r, o) < 40 || sameGarage(r, o)))) {
      const r = { ...o };
      raws.push(r); index.add(r);
    }
  }
  applyPrices(raws);
  const places = osm?.places?.length ? osm.places : [];
  return raws.map((r) => {
    r.ctx = r.ctx || contextFor(r, osm);
    return makeSite(r, place, places, now);
  });
}

/**
 * Preise und Öffnungszeiten der Betreiber (prices.js) übernehmen: gleiche Art, bis 100 m entfernt und
 * mit gemeinsamem Namensbestandteil – sonst nur, wenn höchstens 50 m entfernt. Betreiberangaben haben Vorrang.
 */
const priceIndex = gridIndex(PRICES, 200);
function applyPrices(raws) {
  for (const r of raws) {
    const kind = GROUP[r.type] || 'l';
    if (kind === 's') continue;
    const near = priceIndex.near(r, 100).filter((e) => e.g === kind);
    if (!near.length) continue;
    const t = tokens(r.name || r.osm_name);
    const byDist = (a, b) => distanceMeters(r, a) - distanceMeters(r, b);
    const named = near.filter((e) => distanceMeters(r, e) <= 100 && [...tokens(e.n)].some((w) => t.has(w))).sort(byDist);
    const e = named[0] || near.filter((x) => distanceMeters(r, x) <= 50).sort(byDist)[0];
    if (!e) continue;
    r.fee_description = e.fee;
    r.has_fee = true;
    r.fee_mixed = false;
    if (e.hours) { r.opening_text = e.hours; r.opening_hours = null; }
    if (e.h) r.max_height = e.h;
    if (e.closed && !r.has_realtime_data) r.realtime_opening_status = 'CLOSED';
    r.price_source = { label: e.src.label, url: e.src.url, note: e.note || null };
    // Nur „Parkhaus“ o. Ä. als Name: den Namen des Betreibers übernehmen.
    if (/^(parkhaus|tiefgarage|parkplatz|parkdeck)?$/i.test((r.osm_name || r.name || '').trim())) { r.osm_name = e.n; r.unnamed = false; }
  }
}

/** Parkhaus/Tiefgarage nur mit Parkhaus, Parkplatz nur mit Parkplatz zusammenlegen. */
const GROUP = { CAR_PARK: 'g', UNDERGROUND: 'g', OFF_STREET_PARKING_GROUND: 'l', OTHER: 'l', ON_STREET: 's' };
const sameKind = (a, b) => (GROUP[a.type] || 'l') === (GROUP[b.type] || 'l');

/** Dasselbe Parkhaus zweimal in OSM (z. B. Umriss und Einfahrt)? */
const coreName = (s) => s.toLowerCase().replace(/parkhaus|tiefgarage|einfahrt|ausfahrt|\b(am|im|an|der)\b/g, '').replace(/[^a-zäöüß0-9]/g, '');
const sameGarage = (a, b) => GROUP[a.type] === 'g' && GROUP[b.type] === 'g' && !a.unnamed && !b.unnamed
  && coreName(a.name) === coreName(b.name) && distanceMeters(a, b) < 200;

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
  OFF_STREET_PARKING_GROUND: 'Parkplatz', ON_STREET: 'Straßenrand', OTHER: 'Parkplatz',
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
    feeDescription: r.fee_description || null, hasFee: r.has_fee ?? null, customersOnly: !!r.customers,
    maxHeight: r.max_height || null, openingHours: r.opening_hours || null, openingText: r.opening_text || null,
    publicUrl: r.public_url || null, operatorName: r.operator_name || null, priceSource: r.price_source || null,
    isParkAndRide, osmUrl: r.osm_url || null,
    ctx: r.ctx || null,
    group: GROUP[r.type] === 'g' ? 'garage' : GROUP[r.type] === 's' ? 'street' : 'lot',
    segments: r.segments || null, rule: r.rule || null, feeMixed: !!r.fee_mixed,
    residentShare: r.resident_share || 0, maxStay: r.max_stay || null,
    unnamed: !!r.unnamed || (r.type === 'ON_STREET' && !r.street && !r.osm_name),
  };
  site.town = townFor(site, place, places);
  // Straßenparken ohne Straßennamen: Ortsteil dazuschreiben, damit die Einträge unterscheidbar bleiben.
  // Ohne Namen: nach einem Orientierungspunkt in der Nähe benennen (Bahnhof, Rathaus, Museum …).
  const landmark = site.unnamed && !r.address ? site.ctx?.pois?.find((p) => p.d <= 200) : null;
  if (landmark) {
    const n = landmark.n;
    const what = !n ? landmark.label
      : ['station', 'townhall', 'hospital'].includes(landmark.k) && !n.toLowerCase().includes(landmark.label.toLowerCase()) ? `${landmark.label} ${n}` : n;
    site.displayName = `${site.typeLabel} bei ${what}`;
  }
  else if (site.displayName === 'Straßenparkplätze' && site.town?.name) site.displayName = `Straßenparkplätze ${site.town.name}`;
  return site;
}

function displayName(r, isParkAndRide, place) {
  const name = (r.osm_name || r.name || '').trim();
  if (r.type === 'ON_STREET' && r.street) return r.street;
  if (name === 'Parkplatz' || name === 'Straßen-Parkplatz' || name === 'Straßenparkplätze') {
    const kind = r.type === 'ON_STREET' ? 'Straßenparkplätze' : 'Parkplatz';
    return (isParkAndRide ? `P+R-${kind}` : kind) + (r.address ? ` ${r.address}` : '');
  }
  const town = place.name.replace(/-/g, ' '); // „Villingen Schwenningen Inselhof“ bei Ort „Villingen-Schwenningen“
  for (const prefix of [`${place.name}, `, `${place.name} `, `${town} `, 'Stuttgart, ', 'Stuttgart ']) {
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
