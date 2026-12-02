// Datenabruf (MobiData BW ParkAPI v3, OSM-Stand für Nagold) und Datenmodell.

export const API = 'https://api.mobidata-bw.de/park-api/api/public/v3/parking-sites';

export const CITIES = {
  stuttgart: {
    id: 'stuttgart', name: 'Stuttgart',
    center: [48.7758, 9.1800], zoom: 14,
    regionPrefix: '08111', searchRadius: 15000, innerCityRadius: 1500,
    dataSources: 'IVLZ Stuttgart, APCOA, Hüfner, PBW, BB Parkhaus',
    extraAttribution: null, notice: null,
  },
  nagold: {
    id: 'nagold', name: 'Nagold',
    center: [48.5517, 8.7247], zoom: 14,
    regionPrefix: '082355007046', searchRadius: 8000, innerCityRadius: 600,
    dataSources: 'NVBW – Barrierefreie Reisekette BW',
    extraAttribution: 'Parkhäuser: © OpenStreetMap-Mitwirkende (ODbL)',
    notice: 'Für Nagold gibt es keine Echtzeit-Belegung. Parkhäuser und Tiefgaragen stammen aus OpenStreetMap (nur Lage, oft ohne Kapazität), P+R-Plätze aus MobiData BW. Alle Werte sind Schätzungen.',
  },
};

// Stuttgart: Parkleitsystem der IVLZ (Echtzeit) + weitere Betreiber (meist ohne Belegung).
const PRIMARY_SOURCE = 'stuttgart_carparks';
const EXTRA_SOURCES = ['apcoa', 'huefner', 'pbw', 'bb_parkhaus'];
const EXTRA_TYPES = new Set(['CAR_PARK', 'UNDERGROUND']);
const STALE_MS = 2 * 60 * 60 * 1000;

// ---------- Hilfsfunktionen ----------

export const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** Entfernung in Metern (Haversine). */
export function distanceMeters(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const cityCenter = (city) => ({ lat: city.center[0], lon: city.center[1] });

// ---------- Laden ----------

async function fetchSites(params) {
  const url = new URL(API);
  url.search = new URLSearchParams({ purpose: 'CAR', limit: '1000', ...params });
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return (json.items || []).filter((s) => s.lat && s.lon);
}

const near = (city) => ({ lat: String(city.center[0]), lon: String(city.center[1]), radius: String(city.searchRadius) });

export async function loadSites(city) {
  const now = new Date();
  let raws;
  if (city.id === 'stuttgart') {
    const primaryPromise = fetchSites({ source_uid: PRIMARY_SOURCE });
    const extras = (await Promise.all(EXTRA_SOURCES.map((s) =>
      fetchSites({ source_uid: s, ...near(city) }).catch(() => [])))).flat()
      .filter((s) => EXTRA_TYPES.has(s.type) &&
        (s.official_region_code ? s.official_region_code.startsWith(city.regionPrefix)
          : distanceMeters(s, cityCenter(city)) < 10000));
    const primary = await primaryPromise;
    raws = primary.concat(dedupe(extras, primary));
  } else {
    const mobidata = (await fetchSites(near(city)))
      .filter((s) => (s.official_region_code || '').startsWith(city.regionPrefix));
    const osm = await loadOSM(city);
    raws = mobidata.concat(osm.filter((o) => !mobidata.some((m) => distanceMeters(m, o) < 60)));
  }
  return raws.map((r) => makeSite(r, now));
}

/** Verwirft Zusatzeinträge, die ein Parkhaus doppeln: < 60 m, oder < 200 m mit ±10 % gleicher Kapazität. */
function dedupe(extras, base) {
  return extras.filter((e) => !base.some((b) => {
    const d = distanceMeters(b, e);
    if (d < 60) return true;
    if (d < 200 && b.capacity > 0 && e.capacity > 0) {
      return Math.abs(b.capacity - e.capacity) / Math.max(b.capacity, e.capacity) <= 0.1;
    }
    return false;
  }));
}

// ---------- OpenStreetMap ----------

/** Mitgelieferter OSM-Stand (Overpass-Format), damit die App ohne Overpass-Server funktioniert. */
async function loadOSM(city) {
  try {
    const res = await fetch(`osm_${city.id}.json`);
    if (!res.ok) return [];
    const json = await res.json();
    return (json.elements || []).map((e) => osmToRaw(e, city)).filter(Boolean);
  } catch {
    return [];
  }
}

function osmToRaw(e, city) {
  const t = e.tags || {};
  if (['private', 'customers', 'no', 'permissive_customers'].includes(t.access)) return null;
  const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
  if (lat == null || lon == null) return null;
  const underground = t.parking === 'underground';
  const kind = underground ? 'Tiefgarage' : 'Parkhaus';
  const name = t.name ? (t.name.toLowerCase().includes(kind.toLowerCase()) ? t.name : `${kind} ${t.name}`)
    : t.operator ? `${kind} ${t.operator}` : `${kind} (ohne Namen in OSM)`;
  const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  const typeIndex = { node: 0, way: 1, relation: 2 }[e.type] ?? 3;
  const height = t.maxheight ? parseFloat(t.maxheight.replace(',', '.')) : NaN;
  return {
    id: -(e.id * 4 + typeIndex),
    name, address: street || null,
    type: underground ? 'UNDERGROUND' : 'CAR_PARK',
    lat, lon,
    capacity: t.capacity ? parseInt(t.capacity, 10) || null : null,
    has_realtime_data: false,
    fee_description: t.charge || null,
    max_height: Number.isFinite(height) ? Math.round(height * 100) : null,
    opening_hours: t.opening_hours || null,
    public_url: t.website || null,
    operator_name: t.operator || null,
    official_region_code: city.regionPrefix,
    has_fee: t.fee ? t.fee === 'yes' : null,
    osm_url: `https://www.openstreetmap.org/${e.type}/${e.id}`,
  };
}

// ---------- Modell ----------

const TYPE_LABELS = {
  CAR_PARK: 'Parkhaus', UNDERGROUND: 'Tiefgarage',
  OFF_STREET_PARKING_GROUND: 'Parkplatz', ON_STREET: 'Straßenrand',
};

export function makeSite(r, now) {
  const updated = r.realtime_data_updated_at ? new Date(r.realtime_data_updated_at) : null;
  const isLive = r.has_realtime_data === true && r.realtime_free_capacity != null &&
    updated != null && now - updated < STALE_MS;
  const isClosed = r.realtime_opening_status === 'CLOSED';
  const totalCapacity = isLive && r.realtime_capacity > 0 ? r.realtime_capacity : r.capacity > 0 ? r.capacity : null;
  const freeSpaces = isLive ? Math.max(r.realtime_free_capacity, 0) : null;
  const occupancy = freeSpaces != null && totalCapacity ? clamp(1 - freeSpaces / totalCapacity, 0, 1) : null;
  const isParkAndRide = Array.isArray(r.park_and_ride_type) && r.park_and_ride_type.some((x) => x !== 'NO');

  let level = 'unknown';
  if (isClosed) level = 'closed';
  else if (occupancy != null) level = freeSpaces === 0 || occupancy >= 0.9 ? 'high' : occupancy >= 0.7 ? 'medium' : 'low';

  return {
    id: r.id, name: r.name, type: r.type, lat: r.lat, lon: r.lon,
    displayName: displayName(r, isParkAndRide),
    typeLabel: TYPE_LABELS[r.type] || 'Parkplatz',
    address: r.address || null,
    displayAddress: displayAddress(r),
    capacity: r.capacity, isLive, isClosed, updated, totalCapacity, freeSpaces, occupancy, level,
    feeDescription: r.fee_description || null, hasFee: r.has_fee ?? null,
    maxHeight: r.max_height || null, openingHours: r.opening_hours || null,
    publicUrl: r.public_url || null, operatorName: r.operator_name || null,
    regionCode: r.official_region_code || null, isParkAndRide, osmUrl: r.osm_url || null,
  };
}

function displayName(r, isParkAndRide) {
  const name = (r.name || '').trim();
  if (name === 'Parkplatz' || name === 'Straßen-Parkplatz') {
    const kind = r.type === 'ON_STREET' ? 'Straßenparkplätze' : 'Parkplatz';
    return (isParkAndRide ? `P+R-${kind}` : kind) + (r.address ? ` ${r.address}` : '');
  }
  for (const prefix of ['Stuttgart, ', 'Stuttgart ']) {
    if (name.startsWith(prefix)) return name.slice(prefix.length).trim();
  }
  return name;
}

function displayAddress(r) {
  const a = r.address;
  if (!a) return null;
  if (a.includes(',') || a.includes('Nagold') || /stuttgart/i.test(a)) return a;
  const city = Object.values(CITIES).find((c) => (r.official_region_code || '').startsWith(c.regionPrefix));
  return city ? `${a}, ${city.name}` : a;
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
