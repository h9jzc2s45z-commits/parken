// Aufbereitung der OpenStreetMap-Rohdaten (läuft nur beim Erzeugen der Dateien in data/osm, nicht in der App).

import { distanceMeters, polygonArea, gridIndex } from '../geo.js';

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

const STREET = ['street_side', 'lane', 'layby', 'on_kerb', 'half_on_kerb'];
const BAD_ACCESS = ['private', 'no', 'permissive_customers', 'delivery', 'employees', 'residents', 'permit', 'agricultural', 'forestry'];

/** Werksparkplätze großer Firmen: oft als „geduldet“ eingetragen, gedacht aber für Beschäftigte. */
const PLANT_OPERATOR = /^(daimler|mercedes[- ]benz|porsche|audi|robert bosch|bosch|sap|zf friedrichshafen)( group)?( truck)?( ag| se| gmbh)?$/i;
const STAFF_NAME = /kein öffentlich|nicht öffentlich|werksangeh|werksparkplatz|mitarbeiter|personalpark|betriebsangeh|beschäftigte/i;
function isStaffOnly(t) {
  if (STAFF_NAME.test(t.name || '')) return true;
  return PLANT_OPERATOR.test((t.operator || '').trim()) && !['yes', 'public'].includes(t.access) && t.fee !== 'yes'
    && !/museum|arena|besucher|kunden/i.test(t.name || '');
}

/** Kapazität aus Grundfläche × Etagen (ca. 27 m² je Stellplatz im Parkhaus, 25 m² auf Parkplätzen). */
function estimateCapacity(e, t, garage) {
  let area = 0;
  if (e.area != null) area = e.area; // genauer Umriss aus osm_outlines.py
  else if (e.type === 'way' && e.geometry) area = polygonArea(e.geometry.filter(Boolean));
  else if (e.type === 'relation' && STREET.includes(t.parking)) return null; // verteilte Streifen: Rechteck sagt nichts aus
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
  // Kundenparkhäuser (Einkaufszentren) und Kundenparkplätze (Supermärkte) werden gekennzeichnet; Hotelgaragen fallen weg.
  const customers = /customers/.test(`${t.access} ${t['access:motor_vehicle']}`);
  if (customers && /hotel/i.test(t.name || '')) return null;
  if (t.disused || t['disused:amenity'] || t.abandoned || t.construction) return null;
  const c = centerOf(e);
  if (!c) return null;
  const underground = t.parking === 'underground';
  const street = STREET.includes(t.parking);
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
    if (customers && !t.name && (cap || 0) < 15) return null;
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

const GARAGE_WORD = /parkhaus|parkgarage|tiefgarage|garage|parkdeck/i;
const CIVIC_WORD = /rathaus|markt|bahnhof|stadt|zentrum|tor\b|platz|halle|theater|klinik|kurhaus|schloss/i;
const PRIVATE_WORD = /anwohner|bewohner|mieter|privat|wohn|hotel|schule(?!.*parkhaus)/i;
const words = (s) => String(s || '').toLowerCase().split(/[^a-zäöüß0-9]+/).filter((w) => w.length > 3 && !GARAGE_WORD.test(w));

/**
 * Viele Tiefgaragen sind in OSM nur über ihre Einfahrt erfasst. Einfahrten zu bekannten Anlagen ergänzen deren
 * Namen und Einfahrtshöhe; öffentliche Einfahrten ohne bekannte Anlage werden selbst zur Parkmöglichkeit.
 */
function addEntrances(parks, entrances, privateGarages) {
  const garages = parks.filter((p) => p.type === 'CAR_PARK' || p.type === 'UNDERGROUND');
  const list = entrances.map((e) => {
    const t = { ...e.tags };
    if (!/[a-zäöü]{3}/i.test(t.name || '')) delete t.name; // reine Nummern („3“) sind kein Name
    if (!t.parking || /tiefgarage/i.test(t.name || '')) t.parking = 'underground';
    return { ...e, tags: t };
  }).filter((e) => ['underground', 'multi-storey', 'rooftop'].includes(e.tags.parking) && !/^parkpl/i.test(e.tags.name || ''))
    .sort((a, b) => !!b.tags.name - !!a.tags.name);
  for (const e of list) {
    const t = e.tags, w = words(t.name);
    const raw = parkToRaw(e, true);
    let match = null, best = Infinity;
    for (const g of garages) {
      const d = distanceMeters(e, g);
      const same = t.name && !g.unnamed && words(g.name).some((x) => w.includes(x));
      if (d < best && (d < 40 || (d < 100 && g.unnamed) || (d < 150 && !t.name) || (d < 300 && same))) { match = g; best = d; }
    }
    if (match) {
      if (match.unnamed && raw && !raw.unnamed) { match.name = raw.name; match.unnamed = false; }
      match.max_height ??= raw?.max_height ?? null;
      match.has_fee ??= raw?.has_fee ?? null;
      continue;
    }
    if (!raw) continue;
    const open = t.access === 'yes' || t.access === 'public' || t.fee === 'yes';
    const likely = t.name && !PRIVATE_WORD.test(t.name) && (GARAGE_WORD.test(t.name) || CIVIC_WORD.test(t.name) || t.fee || t.opening_hours || raw.customers);
    if (!open && !(likely && !privateGarages.some((p) => distanceMeters(p, e) < 60))) continue;
    parks.push(raw); garages.push(raw);
  }
}

/** Unbenannte Kundenparkplätze nach dem nächsten Markt benennen („Kundenparkplatz REWE“). */
function nameCustomerLots(parks, markets) {
  const ix = gridIndex(markets, 150);
  for (const p of parks) {
    if (!p.customers || !p.unnamed) continue;
    const m = ix.near(p, 110).sort((a, b) => distanceMeters(p, a) - distanceMeters(p, b))[0];
    if (m) { p.name = `${p.type === 'OFF_STREET_PARKING_GROUND' ? 'Kundenparkplatz' : p.name} ${m.n}`; p.unnamed = false; }
  }
}

/** Bereitet die Overpass-Antwort kompakt auf: Parkmöglichkeiten, Orte und Umgebung (für die Schätzung). */
export function process(json) {
  let section = 'parking';
  const staff = []; // Werksparkhäuser sind teils doppelt erfasst (Umriss + Anlage), der zweite Eintrag ohne Betreiber
  const entrances = [], markets = [], privateGarages = [];
  const parks = [], places = [], shops = [], food = [], pois = [], construction = [];
  for (const e of json.elements || []) {
    if (e.type === 'sep') { section = e.tags?.name; continue; }
    if (section === 'parking' || section === 'lots') {
      const r = parkToRaw(e, section === 'parking');
      if (r) parks.push(r);
      else if (section === 'parking') {
        const c = centerOf(e);
        if (c && e.tags?.name && isStaffOnly(e.tags)) staff.push({ name: e.tags.name, ...c });
        if (c && BAD_ACCESS.includes(e.tags?.access)) privateGarages.push(c);
      }
    } else if (section === 'entrances') entrances.push(e);
    else if (section === 'markets') { const c = centerOf(e); if (c) markets.push({ n: e.tags.name, ...c }); }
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
  addEntrances(parks, entrances, privateGarages);
  nameCustomerLots(parks, markets);
  parks.sort((a, b) => a.customers - b.customers); // öffentliche Anlagen haben beim Zusammenlegen Vorrang
  const open = parks.filter((p) => !staff.some((s) => s.name === p.name && distanceMeters(s, p) < 300));
  return { parks: open, places, env: { shops, food, pois, construction } };
}

