import {
  DEFAULT_PLACE, SOURCES, SOURCE_LABEL, loadRealtime, loadOSM, cachedOSM, combine,
  distanceMeters, formatStand, formatDistance, formatNumber, formatOpeningHours,
} from './data.js';
import { clamp } from './geo.js';
import { estimateAll, percent } from './estimator.js';
import { stateCode, loadSchoolHolidays, schoolHolidaysLoaded } from './holidays.js';
import { times as routeTimes, walkFallback, route as fetchRoute, formatMinutes } from './routing.js';

const REFRESH_MS = 3 * 60 * 1000;

// Städte mit öffentlichen Echtzeitdaten (Vorschläge in der Suche).
const LIVE_CITIES = [
  ['Stuttgart', 48.7758, 9.1800, 'Baden-Württemberg', 5000],
  ['Hamburg', 53.5511, 9.9937, 'Hamburg', 5000],
  ['Karlsruhe', 49.0094, 8.4044, 'Baden-Württemberg', 4000],
  ['Freiburg im Breisgau', 47.9959, 7.8522, 'Baden-Württemberg', 4000],
  ['Heidelberg', 49.4093, 8.6937, 'Baden-Württemberg', 4000],
  ['Mannheim', 49.4875, 8.4660, 'Baden-Württemberg', 4000],
  ['Ulm', 48.3984, 9.9916, 'Baden-Württemberg', 3000],
  ['Konstanz', 47.6603, 9.1758, 'Baden-Württemberg', 3000],
  ['Heilbronn', 49.1427, 9.2109, 'Baden-Württemberg', 3000],
  ['Dresden', 51.0504, 13.7373, 'Sachsen', 5000],
  ['Magdeburg', 52.1205, 11.6276, 'Sachsen-Anhalt', 4000],
  ['Kaiserslautern', 49.4447, 7.7690, 'Rheinland-Pfalz', 3000],
].map(([name, lat, lon, st, radius]) => ({ name, label: st, state: st, lat, lon, radius, kind: 'area' }));

// ---------- Zustand ----------

const store = {
  get(key, fallback) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* privat/blockiert */ } },
  json(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
};

function initialPlace() {
  const saved = store.json('place', null);
  if (saved?.lat && saved?.lon) return saved;
  if (store.get('city', null) === 'nagold') { // aus der früheren Version mit Stadtauswahl
    return { name: 'Nagold', label: 'Baden-Württemberg', state: 'Baden-Württemberg', lat: 48.5517, lon: 8.7247, radius: 2500 };
  }
  return DEFAULT_PLACE;
}

const state = {
  place: initialPlace(),
  sort: store.get('sort', 'free'),
  showStatic: store.get('showStatic', '1') === '1',
  tab: 'list',
  realtime: [],
  failed: [],
  osm: null, osmKey: null, osmStatus: 'idle',
  sites: [],
  estimates: new Map(),
  lastFetch: null,
  loading: false,
  error: null,
  location: null,
  requestId: 0,
  drive: new Map(), walk: new Map(), timesKey: null, // Fahrzeit ab Standort / Fußweg zum Ziel je Parkhaus
  route: null,
  navApp: store.get('navApp', /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 'apple' : 'google'),
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const placeKey = (p) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)},${p.radius}`;
const placeTitle = (p) => p.title || p.name;
/** Ziel (Geschäft, Club, Adresse …) statt Stadt/Gebiet: dann zählen Entfernung und Fußweg ab dem Ziel. */
const isDestination = (p = state.place) => p.kind === 'poi';

// ---------- Laden ----------

function recompute() {
  state.sites = combine(state.place, state.realtime, state.osm);
  state.estimates = estimateAll(state.sites, stateCode(state.place.state));
  updateTimes();
}

// ---------- Fahr- und Gehzeiten ----------

let timesBusy = false, timesAgain = false;

async function updateTimes() {
  const place = state.place, loc = state.location;
  const ctxKey = `${placeKey(place)}|${loc ? `${loc.lat.toFixed(3)},${loc.lon.toFixed(3)}` : '-'}`;
  if (state.timesKey !== ctxKey) {
    if (state.timesKey?.split('|')[0] !== ctxKey.split('|')[0]) state.walk = new Map();
    state.drive = new Map();
    state.timesKey = ctxKey;
  }
  const needWalk = isDestination(place) ? state.sites.filter((s) => !state.walk.has(s.id) && distanceMeters(s, place) < 3000) : [];
  const needDrive = loc && distanceMeters(loc, place) < 400000 ? state.sites.filter((s) => !state.drive.has(s.id)) : [];
  if (!needWalk.length && !needDrive.length) return;
  if (timesBusy) { timesAgain = true; return; }
  timesBusy = true;
  try {
    const [w, d] = await Promise.allSettled([
      needWalk.length ? routeTimes('foot', place, needWalk, 'to') : new Map(),
      needDrive.length ? routeTimes('car', loc, needDrive, 'from') : new Map(),
    ]);
    if (state.timesKey !== ctxKey) return;
    for (const s of needWalk) state.walk.set(s.id, (w.status === 'fulfilled' && w.value.get(s.id)) || walkFallback(s, place));
    for (const s of needDrive) state.drive.set(s.id, (d.status === 'fulfilled' && d.value.get(s.id)) || null);
    render();
  } finally {
    timesBusy = false;
    if (timesAgain) { timesAgain = false; updateTimes(); }
  }
}

/** Gesamtzeit Fahrt + Fußweg in Sekunden (fehlende Teile zählen nicht), null wenn nichts bekannt. */
function totalSeconds(site) {
  const d = state.drive.get(site.id), w = isDestination() ? state.walk.get(site.id) : null;
  if (!d && !w) return null;
  return (d?.s ?? 0) + (w?.s ?? 0);
}

// ---------- Navigation (Übergabe an Apple Karten / Google Maps) ----------

const driveUrl = (site, app = state.navApp) => (app === 'google'
  ? `https://www.google.com/maps/dir/?api=1&destination=${site.lat},${site.lon}&travelmode=driving&dir_action=navigate`
  : `https://maps.apple.com/?daddr=${site.lat},${site.lon}&dirflg=d&q=${encodeURIComponent(site.displayName)}`);
// Fußweg ab dem aktuellen Standort – nach dem Parken also ab dem Parkhaus.
const walkUrl = (to, app = state.navApp) => (app === 'google'
  ? `https://www.google.com/maps/dir/?api=1&destination=${to.lat},${to.lon}&travelmode=walking&dir_action=navigate`
  : `https://maps.apple.com/?daddr=${to.lat},${to.lon}&dirflg=w&q=${encodeURIComponent(to.name)}`);

const TRIP_MS = 4 * 60 * 60 * 1000;

/** Merkt sich Parkhaus + Ziel, damit nach dem Parken der Fußweg oben angeboten wird. */
function startTrip(siteId) {
  const site = state.sites.find((s) => s.id === siteId);
  if (!site || !isDestination()) return;
  const p = state.place;
  store.set('trip', JSON.stringify({
    site: { name: site.displayName, lat: site.lat, lon: site.lon },
    dest: { name: p.name, lat: p.lat, lon: p.lon },
    walk: state.walk.get(site.id) || walkFallback(site, p), t: Date.now(),
  }));
  setTimeout(render, 300);
}

function activeTrip() {
  const trip = store.json('trip', null);
  return trip && Date.now() - trip.t < TRIP_MS ? trip : null;
}

function tripBanner() {
  const trip = activeTrip();
  if (!trip) return '';
  const w = trip.walk;
  return `<div class="trip">
    <div class="trip-text"><strong>Nach dem Parken</strong>
      <span>🚶 Fußweg von ${esc(trip.site.name)} zu ${esc(trip.dest.name)}: ${w.rough ? 'ca. ' : ''}${formatMinutes(w.s)} (${formatDistance(w.m)})</span></div>
    <div class="trip-actions">
      <a class="nav-chip" href="${esc(walkUrl(trip.dest))}" target="_blank" rel="noopener" data-trip-walk>Zu Fuß navigieren</a>
      <button class="trip-close" data-trip-close aria-label="Hinweis schließen">×</button>
    </div>
  </div>`;
}

/** OSM-Parkhäuser und Umgebung: aus dem Zwischenspeicher oder im Hintergrund laden. */
function ensureOSM(place) {
  const key = placeKey(place);
  if (state.osmKey === key && (state.osmStatus === 'ok' || state.osmStatus === 'loading')) return;
  state.osmKey = key;
  state.osm = cachedOSM(place);
  if (state.osm) { state.osmStatus = 'ok'; return; }
  state.osmStatus = 'loading';
  loadOSM(place)
    .then((osm) => { if (state.osmKey !== key) return; state.osm = osm; state.osmStatus = 'ok'; })
    .catch((e) => { console.warn('OSM', e); if (state.osmKey === key) state.osmStatus = 'error'; })
    .finally(() => { if (state.osmKey === key) { recompute(); render(); } });
}

async function refresh() {
  const id = ++state.requestId;
  const place = state.place;
  state.loading = true;
  ensureOSM(place);
  const st = stateCode(place.state);
  if (st && !schoolHolidaysLoaded(st)) {
    loadSchoolHolidays(st).then(() => { if (state.place === place) { recompute(); render(); } }).catch(() => {});
  }
  recompute();
  render();
  try {
    const { raws, failed } = await loadRealtime(place);
    if (id !== state.requestId) return;
    state.realtime = raws;
    state.failed = failed;
    state.lastFetch = new Date();
    state.error = null;
    recompute();
  } catch (e) {
    if (id !== state.requestId) return;
    console.error(e);
    state.error = 'Echtzeitdaten konnten nicht geladen werden. Bitte später erneut versuchen.';
  } finally {
    if (id === state.requestId) { state.loading = false; render(); }
  }
}

function setPlace(place) {
  state.place = place;
  store.set('place', JSON.stringify(place));
  if (!place.isLocation) {
    const recents = store.json('recentPlaces', []).filter((p) => placeKey(p) !== placeKey(place));
    store.set('recentPlaces', JSON.stringify([place, ...recents].slice(0, 6)));
  }
  state.realtime = [];
  state.failed = [];
  state.sites = [];
  state.estimates = new Map();
  state.lastFetch = null;
  state.error = null;
  state.route = null;
  mapPlaceKey = null;
  if (isDestination(place) && !state.location) requestLocation();
  window.scrollTo(0, 0);
  refresh();
}

let timer = null;
function scheduleRefresh() {
  clearInterval(timer);
  timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, REFRESH_MS);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (!state.lastFetch || Date.now() - state.lastFetch > 60_000)) refresh();
});

// ---------- Hilfen für die Anzeige ----------

const live = () => state.sites.filter((s) => s.isLive);
const nonLive = () => state.sites.filter((s) => !s.isLive);
const effectiveFree = (s) => s.freeSpaces ?? state.estimates.get(s.id)?.freeSpaces ?? -1;

/** Bezugspunkt für Entfernungen: eigener Standort, wenn er im Suchgebiet liegt, sonst der gesuchte Ort. */
function reference() {
  const p = state.place;
  if (isDestination(p)) return p;
  if (state.location && distanceMeters(state.location, p) < p.radius + 15000) return state.location;
  return p;
}
const distanceOf = (s) => distanceMeters(reference(), s);

function sorted(sites) {
  const byName = (a, b) => a.displayName.localeCompare(b.displayName, 'de');
  const list = [...sites];
  if (state.sort === 'name') return list.sort(byName);
  if (state.sort === 'distance') return list.sort((a, b) => distanceOf(a) - distanceOf(b));
  if (state.sort === 'time') {
    const t = (s) => totalSeconds(s) ?? 1e9 + distanceOf(s);
    return list.sort((a, b) => t(a) - t(b) || byName(a, b));
  }
  return list.sort((a, b) => effectiveFree(b) - effectiveFree(a) || byName(a, b));
}

/** Freie Plätze / Schätzung als HTML (Liste und Details). */
function freeBlock(site, large = false) {
  const est = site.isLive ? null : state.estimates.get(site.id);
  if (site.isClosed || est?.closed) {
    return `<div class="num lvl-closed" style="font-size:${large ? 22 : 16}px">geschlossen</div>
      ${est?.closed ? '<div class="cap">laut Öffnungszeiten</div>' : ''}`;
  }
  if (site.freeSpaces != null) {
    return `<div class="num lvl-${site.level}">${formatNumber(site.freeSpaces)}</div>
      ${site.totalCapacity ? `<div class="cap">frei von ${formatNumber(site.totalCapacity)}</div>` : ''}`;
  }
  if (est) {
    const text = est.freeSpaces != null ? `≈ ${formatNumber(est.freeSpaces)}` : `≈ ${percent(est.occupancy)}`;
    const cap = site.totalCapacity
      ? `geschätzt frei von ${site.capacityEstimated ? 'ca. ' : ''}${formatNumber(site.totalCapacity)}` : 'geschätzt belegt';
    return `<div class="num est lvl-${est.level}">${text}</div><div class="cap">${cap}</div>`;
  }
  return `<div class="num lvl-unknown">–</div>${site.totalCapacity ? `<div class="cap">${formatNumber(site.totalCapacity)} Plätze</div>` : ''}`;
}

function barBlock(site) {
  const est = site.isLive ? null : state.estimates.get(site.id);
  if (site.isLive && site.occupancy != null) {
    return `<div class="bar" role="img" aria-label="Auslastung ${percent(site.occupancy)}"><div class="fill lvl-${site.level}" style="width:${site.occupancy * 100}%"></div></div>`;
  }
  if (est && !est.closed) {
    return `<div class="bar" role="img" aria-label="Geschätzte Auslastung ${percent(est.occupancy)}"><div class="fill est lvl-${est.level}" style="width:${est.occupancy * 100}%"></div></div>`;
  }
  return '<div class="bar"></div>';
}

const badge = '<span class="badge">? Schätzung</span>';

function footer() {
  const used = new Set(state.sites.map((s) => s.source));
  if (state.osm) used.add('osm');
  const lines = ['mobidata', 'hamburg', 'parkendd', 'osm'].filter((k) => used.has(k)).map((k) => SOURCES[k]);
  const st = stateCode(state.place.state);
  if (st && schoolHolidaysLoaded(st)) lines.push('Schulferien: OpenHolidays API');
  if (state.drive.size || state.walk.size) lines.push('Fahr- und Gehzeiten: OSRM (FOSSGIS, routing.openstreetmap.de), ohne Verkehrslage');
  lines.push('Werte mit ≈ sind eigene Schätzungen.');
  return `<div class="footer">
    ${state.lastFetch ? `<p>Abgerufen ${state.lastFetch.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr · aktualisiert alle 3 Min.</p>` : ''}
    ${lines.map((l) => `<p>${esc(l)}</p>`).join('')}
  </div>`;
}

// ---------- Liste ----------

function timesText(site) {
  const d = state.drive.get(site.id), w = isDestination() ? state.walk.get(site.id) : null;
  return [d ? `🚗 ${formatMinutes(d.s)}` : null, w ? `🚶 ${w.rough ? 'ca. ' : ''}${formatMinutes(w.s)}` : null].filter(Boolean).join(' · ');
}

function row(site) {
  const est = site.isLive ? null : state.estimates.get(site.id);
  const dist = formatDistance(distanceOf(site));
  const sub = [site.typeLabel, isDestination() ? `${dist} zum Ziel` : dist].filter(Boolean).join(' · ');
  const meta = site.isLive || !est ? `<div class="meta">${esc(formatStand(site.isLive ? site.updated : null))}</div>` : badge;
  return `<div class="row">
    <button class="row-open" data-id="${esc(site.id)}">
      <div class="row-main">
        <div class="row-text"><div class="name">${esc(site.displayName)}</div><div class="sub">${esc(sub)}</div>${meta}</div>
        <div class="free">${freeBlock(site)}</div>
      </div>
      ${barBlock(site)}
    </button>
    <div class="row-foot">
      <span class="times">${esc(timesText(site))}</span>
      <a class="nav-chip" href="${esc(driveUrl(site))}" target="_blank" rel="noopener" data-nav="${esc(site.id)}">Navigieren</a>
    </div>
  </div>`;
}

function renderList() {
  const p = state.place;
  const parts = [];
  const km = (p.radius / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  const where = p.isLocation ? 'Rund um deinen Standort' : isDestination(p) ? `Ziel: ${[p.name, p.label].filter(Boolean).join(', ')}` : [p.name, p.label].filter(Boolean).join(' · ');
  parts.push(tripBanner());
  parts.push(`<p class="summary">${esc(where)} · Umkreis ${km} km</p>`);
  if (isDestination(p) && !state.location) parts.push('<div class="notice">ⓘ <span>Gib deinen Standort frei, um die Fahrzeit zu jedem Parkhaus zu sehen.</span></div>');
  if (state.error) parts.push(`<div class="error">⚠︎ ${esc(state.error)}</div>`);
  if (state.failed.length) parts.push(`<div class="notice">ⓘ <span>Gerade nicht erreichbar: ${esc(state.failed.join(', '))}.</span></div>`);
  if (state.osmStatus === 'loading') {
    parts.push('<div class="notice">⏳ <span>Suche weitere Parkhäuser und Umgebungsdaten in OpenStreetMap … Das kann beim ersten Mal bis zu einer Minute dauern.</span></div>');
  } else if (state.osmStatus === 'error') {
    parts.push('<div class="notice">ⓘ <span>OpenStreetMap ist gerade überlastet – Parkhäuser ohne Echtzeitdaten fehlen evtl. Tippe später auf Aktualisieren.</span></div>');
  }
  const liveSites = live(), staticSites = nonLive();
  if (!liveSites.length && staticSites.length && !state.loading) {
    parts.push(`<div class="notice">ⓘ <span>Für ${esc(placeTitle(p))} gibt es keine öffentlichen Echtzeitdaten. Alle Werte sind Schätzungen.</span></div>`);
  }
  if (!state.sites.length && (state.loading || state.osmStatus === 'loading')) parts.push('<div class="empty">Lade Parkhäuser …</div>');
  else if (!state.sites.length && state.osmStatus === 'ok' && !state.loading) {
    parts.push(`<div class="empty">Keine Parkhäuser oder Tiefgaragen im Umkreis von ${km} km gefunden.</div>`);
  }

  if (liveSites.length) {
    parts.push(`<h2 class="section-title">Echtzeit (${liveSites.length})</h2><div class="card">${sorted(liveSites).map(row).join('')}</div>`);
  }
  if (state.showStatic && staticSites.length) {
    parts.push(`<h2 class="section-title">Ohne Echtzeitdaten – geschätzt (${staticSites.length})</h2>
      <div class="card">${sorted(staticSites).map(row).join('')}</div>
      <p class="footer">Schätzungen sind Annahmen aus Tageszeit, Wochentag, Feiertagen und Schulferien, Lage zum Zentrum, Ortsgröße, Geschäften und Zielen in der Nähe, Preisen, Baustellen und Parkhäusern mit Echtzeitdaten – das Parkhaus kann voller oder leerer sein.</p>`);
  }
  if (state.sites.length && !liveSites.length && !state.showStatic) {
    parts.push('<div class="empty">Keine Echtzeitdaten. Schalte „Ohne Echtzeit zeigen“ ein, um Schätzungen zu sehen.</div>');
  }
  if (state.sites.length) parts.push(footer());
  $('#list-view').innerHTML = parts.join('');
}

$('#list-view').addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) { startTrip(nav.dataset.nav); return; }
  if (e.target.closest('[data-trip-close]')) { store.set('trip', 'null'); render(); return; }
  if (e.target.closest('[data-trip-walk]')) { setTimeout(() => { store.set('trip', 'null'); render(); }, 500); return; }
  const btn = e.target.closest('.row-open');
  if (btn) openDetail(btn.dataset.id);
});

// ---------- Karte ----------

let map = null, markers = [], meMarker = null, destMarker = null, mapPlaceKey = null;

// Kostenlose Vektorkarte von OpenFreeMap (ohne API-Schlüssel), folgt dem Hell-/Dunkelmodus.
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const mapStyle = () => `https://tiles.openfreemap.org/styles/${darkQuery.matches ? 'dark' : 'liberty'}`;
const zoomFor = (radius) => clamp(15 - Math.log2(radius / 1500), 12, 15);

function ensureMap() {
  if (map || !window.maplibregl) return;
  map = new maplibregl.Map({
    container: 'map', style: mapStyle(),
    center: [state.place.lon, state.place.lat], zoom: zoomFor(state.place.radius),
    attributionControl: false, pitchWithRotate: false, dragRotate: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.AttributionControl({
    compact: false, customAttribution: 'Parkdaten: MobiData BW · Hamburg (DL-DE/BY-2.0) · ParkenDD · OSM',
  }), 'bottom-left');
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  mapPlaceKey = placeKey(state.place);
  darkQuery.addEventListener?.('change', () => { map.setStyle(mapStyle()); map.once('idle', drawRoute); });
}

/** Route als Linien: Fahrt (blau) und Fußweg (grün gepunktet). */
function drawRoute() {
  if (!map) return;
  const apply = () => {
    const layers = [['route-drive', state.route?.drive, '#0a84ff', null], ['route-walk', state.route?.walk, '#1f9d4c', [0.1, 1.8]]];
    for (const [id, coords, color, dash] of layers) {
      const data = coords?.length > 1
        ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }
        : { type: 'FeatureCollection', features: [] };
      if (map.getSource(id)) { map.getSource(id).setData(data); continue; }
      map.addSource(id, { type: 'geojson', data });
      map.addLayer({
        id, type: 'line', source: id, layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': color, 'line-width': dash ? 5 : 6, 'line-opacity': 0.9, ...(dash ? { 'line-dasharray': dash } : {}) },
      });
    }
  };
  if (map.isStyleLoaded()) apply(); else map.once('idle', apply);
}

async function showRoute(site) {
  const route = { siteId: site.id, drive: null, walk: null };
  state.route = route;
  const [d, w] = await Promise.allSettled([
    state.location ? fetchRoute('car', state.location, site) : null,
    isDestination() ? fetchRoute('foot', site, state.place) : null,
  ]);
  if (state.route !== route) return;
  route.drive = d.value?.coords || null;
  route.walk = w.value?.coords || null;
  drawRoute();
  const pts = [[site.lon, site.lat], ...(route.drive || []), ...(route.walk || [])];
  if (isDestination()) pts.push([state.place.lon, state.place.lat]);
  if (map && pts.length > 1) {
    const lons = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 70, maxZoom: 17, duration: 600 });
  }
}

function renderMap() {
  if (state.tab !== 'map') return;
  ensureMap();
  if (!map) return;
  map.resize();
  if (mapPlaceKey !== placeKey(state.place)) {
    map.jumpTo({ center: [state.place.lon, state.place.lat], zoom: zoomFor(state.place.radius) });
    mapPlaceKey = placeKey(state.place);
  }
  markers.forEach((m) => m.remove());
  markers = [];
  const sites = state.showStatic ? state.sites : live();
  for (const site of sites) {
    const est = site.isLive ? null : state.estimates.get(site.id);
    let text = 'P', level = site.level;
    if (site.isClosed || est?.closed) { text = '×'; level = 'closed'; }
    else if (site.freeSpaces != null) text = formatNumber(site.freeSpaces);
    else if (est) { text = est.freeSpaces != null ? `~${formatNumber(est.freeSpaces)}` : `~${percent(est.occupancy)}`; level = est.level; }
    const el = document.createElement('button');
    el.className = 'pin-wrap';
    el.setAttribute('aria-label', `${site.displayName}: ${text}`);
    el.innerHTML = `<span class="pin lvl-${level}${est ? ' est' : ''}">${esc(text)}</span>`;
    el.addEventListener('click', (e) => { e.stopPropagation(); openDetail(site.id); });
    markers.push(new maplibregl.Marker({ element: el }).setLngLat([site.lon, site.lat]).addTo(map));
  }
  if (isDestination()) {
    const pos = [state.place.lon, state.place.lat];
    if (!destMarker) {
      const el = document.createElement('div');
      el.className = 'dest';
      destMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(pos).addTo(map);
    }
    destMarker.setLngLat(pos);
    destMarker.getElement().innerHTML = `<span class="dest-label">${esc(state.place.name)}</span><span class="dest-pin"></span>`;
  } else if (destMarker) { destMarker.remove(); destMarker = null; }
  if (!state.route || !state.sites.some((s) => s.id === state.route.siteId)) { if (state.route) { state.route = null; } drawRoute(); }
  if (state.location) {
    const pos = [state.location.lon, state.location.lat];
    if (!meMarker) {
      const el = document.createElement('span'); el.className = 'me';
      meMarker = new maplibregl.Marker({ element: el }).setLngLat(pos).addTo(map);
    } else meMarker.setLngLat(pos);
  }
}

$('#locate').addEventListener('click', () => {
  requestLocation(() => { if (map && state.location) map.flyTo({ center: [state.location.lon, state.location.lat], zoom: 15 }); });
});

// ---------- Standort ----------

function requestLocation(then, fail) {
  if (!navigator.geolocation) { fail?.(); return; }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.location = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      render();
      updateTimes();
      then?.();
    },
    () => fail?.(),
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 },
  );
}

// ---------- Suche ----------

const PHOTON = 'https://photon.komoot.io';
const GENERIC_WORDS = /(?<![\p{L}])(club|klub|bar|disco|diskothek|restaurant|café|cafe|kneipe|hotel|kino|theater|laden|geschäft|kaufhaus|shop|lokal)(?![\p{L}])/giu;
const searchDlg = $('#search');
const searchInput = $('#search-input');
const searchResults = $('#search-results');
let searchItems = [], searchCtl = null, searchTimer = null;

function placeFromPhoton(f) {
  const p = f.properties || {};
  if (p.countrycode !== 'DE' || ['state', 'country'].includes(p.type)) return null;
  if (p.osm_key === 'public_transport' || ['bus_stop', 'platform', 'stop_position', 'tram_stop', 'halt', 'political'].includes(p.osm_value)) return null;
  const [lon, lat] = f.geometry.coordinates;
  const isArea = p.osm_key === 'place' || p.osm_key === 'boundary' || ['city', 'district', 'locality', 'county'].includes(p.type);
  let radius = isArea ? 2500 : 1500;
  if (isArea && p.extent) {
    const [w, n, e, s] = p.extent;
    const wm = Math.abs(e - w) * 111000 * Math.cos(lat * Math.PI / 180), hm = Math.abs(n - s) * 111000;
    radius = Math.round(clamp(0.25 * Math.min(wm, hm), 1500, 5000) / 100) * 100;
  }
  if (p.type === 'county') radius = 5000;
  const name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city;
  const town = p.city || p.district;
  const label = isArea
    ? [p.county && p.county !== p.name ? p.county : null, p.state].filter(Boolean).join(', ')
    : [[p.postcode, town].filter(Boolean).join(' '), p.state].filter(Boolean).join(', ');
  return { name, title: isArea ? name : (town || name), label, state: p.state || null, lat, lon, radius, kind: isArea ? 'area' : 'poi', _key: p.osm_key };
}

/** Verwaltungsgrenze + gleichnamiger Ortsmittelpunkt → ein Eintrag mit dem Mittelpunkt (Stadtzentrum). */
function mergeAreas(items) {
  const out = [];
  for (const it of items) {
    if (it._key === 'boundary') {
      const node = items.find((o) => o._key === 'place' && o.name === it.name && distanceMeters(o, it) < 15000);
      if (node) { node.radius = Math.max(node.radius, it.radius); continue; }
    }
    out.push(it);
  }
  return out.map(({ _key, ...rest }) => rest);
}

function searchRow(p, i, icon = '📍') {
  return `<button class="search-row" data-i="${i}"><span class="search-icon" aria-hidden="true">${icon}</span>
    <span><span class="search-name">${esc(p.name)}</span>${p.label ? `<span class="search-sub">${esc(p.label)}</span>` : ''}</span></button>`;
}

function renderSearch(status) {
  const q = searchInput.value.trim();
  const group = (rows) => `<div class="card search-group">${rows}</div>`;
  const parts = [group('<button class="search-row" data-loc><span class="search-icon" aria-hidden="true">➤</span><span><span class="search-name">Aktueller Standort</span><span class="search-sub">Parkhäuser rund um dich</span></span></button>')];
  if (q.length < 2) {
    const recents = store.json('recentPlaces', []);
    searchItems = [...recents, ...LIVE_CITIES];
    if (recents.length) parts.push(`<h3 class="search-title">Zuletzt gesucht</h3>${group(recents.map((p, i) => searchRow(p, i, '🕘')).join(''))}`);
    parts.push(`<h3 class="search-title">Städte mit Echtzeitdaten</h3>${group(LIVE_CITIES.map((p, i) => searchRow(p, recents.length + i, '●')).join(''))}`);
  } else if (status) {
    parts.push(`<p class="search-status">${esc(status)}</p>`);
  } else {
    parts.push(searchItems.length ? `<h3 class="search-title">Orte</h3>${group(searchItems.map((p, i) => searchRow(p, i)).join(''))}`
      : '<p class="search-status">Kein Ort in Deutschland gefunden.</p>');
  }
  parts.push('<p class="search-credit">Ortssuche: Photon (komoot) · Daten © OpenStreetMap-Mitwirkende</p>');
  searchResults.innerHTML = parts.join('');
}

async function runSearch(q) {
  searchCtl?.abort();
  searchCtl = new AbortController();
  try {
    // Gattungswörter („Club“, „Bar“ …) verwirren die Suche oft – zusätzlich ohne sie suchen.
    const variant = q.replace(GENERIC_WORDS, ' ').replace(/\s+/g, ' ').trim();
    const queries = variant.length >= 2 && variant !== q ? [variant, q] : [q];
    const bias = state.location || state.place;
    const jsons = await Promise.all(queries.map(async (x) => {
      const url = `${PHOTON}/api/?q=${encodeURIComponent(x)}&lang=de&limit=12&bbox=5.86,47.27,15.05,55.06&lat=${bias.lat.toFixed(4)}&lon=${bias.lon.toFixed(4)}`;
      const res = await fetch(url, { signal: searchCtl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }));
    const json = { features: jsons.flatMap((j) => j.features || []) };
    const seen = new Set();
    searchItems = mergeAreas((json.features || []).map(placeFromPhoton).filter(Boolean)).filter((p) => {
      const k = `${p.name}|${p.label}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 8);
    if (searchInput.value.trim() === q) renderSearch();
  } catch (e) {
    if (e.name !== 'AbortError') renderSearch('Suche gerade nicht möglich. Bitte erneut versuchen.');
  }
}

function openSearch() {
  searchInput.value = '';
  renderSearch();
  searchDlg.showModal();
  searchInput.focus();
}

searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (q.length < 2) { searchCtl?.abort(); renderSearch(); return; }
  renderSearch('Suche …');
  searchTimer = setTimeout(() => runSearch(q), 300);
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && searchItems.length && searchInput.value.trim().length >= 2) {
    e.preventDefault();
    searchDlg.close();
    setPlace(searchItems[0]);
  }
});

searchResults.addEventListener('click', (e) => {
  const loc = e.target.closest('[data-loc]');
  if (loc) {
    loc.querySelector('.search-sub').textContent = 'Standort wird ermittelt …';
    requestLocation(async () => {
      const { lat, lon } = state.location;
      let props = {};
      try { props = (await (await fetch(`${PHOTON}/reverse?lat=${lat}&lon=${lon}&lang=de`)).json()).features?.[0]?.properties || {}; } catch { /* ohne Ortsnamen */ }
      searchDlg.close();
      setPlace({ name: 'Mein Standort', title: props.city || props.name || 'meinem Standort', label: props.city || null, state: props.state || null, lat, lon, radius: 2000, isLocation: true, kind: 'location' });
    }, () => { loc.querySelector('.search-sub').textContent = 'Standort nicht verfügbar – bitte Freigabe prüfen.'; });
    return;
  }
  const btn = e.target.closest('.search-row[data-i]');
  if (btn) {
    searchDlg.close();
    setPlace(searchItems[Number(btn.dataset.i)]);
  }
});
searchDlg.addEventListener('click', (e) => {
  if (e.target === searchDlg || e.target.closest('[data-close]')) searchDlg.close();
});
$('#search-btn').addEventListener('click', openSearch);

// ---------- Details ----------

let openId = null;

function openDetail(id) {
  openId = id;
  renderDetail();
  const dlg = $('#detail');
  if (!dlg.open) dlg.showModal();
}

function infoRow(k, v) {
  return `<div class="info-row"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`;
}

/** „Dein Weg“: Etappe 1 Fahrt zum Parkhaus, Etappe 2 Fußweg zum Ziel – je mit Übergabe an die Navi-App. */
function routeSection(site) {
  const d = state.drive.get(site.id);
  const dest = isDestination() ? state.place : null;
  const w = dest ? state.walk.get(site.id) : null;
  const link = (href, label, cls, attrs = '') => `<a class="btn ${cls}" href="${esc(href)}" target="_blank" rel="noopener" ${attrs}>${label}</a>`;
  const driveInfo = d ? `ca. ${formatMinutes(d.s)} · ${formatDistance(d.m)} ab deinem Standort (ohne Verkehrslage)`
    : state.location ? (state.drive.has(site.id) ? 'Fahrzeit nicht verfügbar' : 'Fahrzeit wird berechnet …')
      : 'Standort freigeben, um die Fahrzeit zu sehen';
  const navAttr = `data-nav="${esc(site.id)}"`;
  const steps = [`
    <div class="step"><span class="step-icon" aria-hidden="true">🚗</span>
      <div><div class="step-title">${dest ? '1. ' : ''}Fahrt zum Parkhaus</div><div class="small">${esc(driveInfo)}</div></div></div>
    <div class="step-links">
      ${link(driveUrl(site, 'apple'), 'Apple Karten', state.navApp === 'apple' ? 'primary' : 'secondary', navAttr)}
      ${link(driveUrl(site, 'google'), 'Google Maps', state.navApp === 'google' ? 'primary' : 'secondary', navAttr)}
    </div>`];
  if (dest) {
    const walkInfo = w ? `ca. ${formatMinutes(w.s)} · ${formatDistance(w.m)}` : 'Gehzeit wird berechnet …';
    steps.push(`
    <div class="step"><span class="step-icon" aria-hidden="true">🚶</span>
      <div><div class="step-title">2. Fußweg zu ${esc(dest.name)}</div><div class="small">${esc(walkInfo)} – nach dem Parken starten, dann führt die Navi-App ab dem Parkhaus.</div></div></div>
    <div class="step-links">
      ${link(walkUrl(dest, 'apple'), 'Apple Karten', 'secondary')}
      ${link(walkUrl(dest, 'google'), 'Google Maps', 'secondary')}
    </div>`);
  }
  const total = totalSeconds(site);
  const totalLine = dest && d && w ? `<p class="small" style="margin:4px 0 0">Gesamt ca. ${formatMinutes(total)} plus Einparken. Der Fußweg erscheint nach dem Losfahren auch oben in der Liste.</p>` : '';
  return `<div class="route-box">
    <div class="label" style="margin-top:0">Dein Weg</div>
    ${steps.join('')}
    ${totalLine}
    <button class="btn plain" data-show-map>Route auf der Karte zeigen</button>
    <div class="navapp"><span class="small">„Navigieren“ in der Liste öffnet:</span>
      <div class="seg" role="group" aria-label="Navi-App">
        <button data-navapp="apple" aria-pressed="${state.navApp === 'apple'}">Apple Karten</button>
        <button data-navapp="google" aria-pressed="${state.navApp === 'google'}">Google Maps</button>
      </div>
    </div>
  </div>`;
}

function renderDetail() {
  const dlg = $('#detail');
  const site = state.sites.find((s) => s.id === openId);
  if (!site) { if (dlg.open) dlg.close(); return; }
  const est = site.isLive ? null : state.estimates.get(site.id);
  const routeBox = routeSection(site);

  const occText = site.isLive && site.occupancy != null ? `Auslastung ${percent(site.occupancy)}`
    : est && !est.closed ? `Geschätzte Auslastung ca. ${percent(est.occupancy)}` : '';

  const estBox = est ? `<div class="est-box">
      <div class="head">${badge}<span class="small">Verlässlichkeit: ${est.confidence}</span></div>
      <p style="margin:8px 0">Für dieses Parkhaus gibt es keine Echtzeitdaten. Die Werte sind eine <strong>Annahme</strong> – das Parkhaus kann deutlich voller oder leerer sein.</p>
      <div class="label">Berücksichtigt</div>
      <ul>${est.factors.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <div class="small">Nicht berücksichtigt: einzelne Konzerte, Spiele und Messen, Wetter, Baustellen und Sperrungen, die nicht in OpenStreetMap eingetragen sind.</div>
    </div>` : '';

  const info = [];
  if (site.openingHours) info.push(infoRow('Öffnungszeiten', formatOpeningHours(site.openingHours)));
  else if (site.openingText) info.push(infoRow('Öffnungszeiten', site.openingText));
  if (site.capacityEstimated && site.totalCapacity) info.push(infoRow('Kapazität', `ca. ${formatNumber(site.totalCapacity)} Plätze (geschätzt aus Grundfläche und Etagen)`));
  if (site.feeDescription) info.push(infoRow('Gebühren', site.feeDescription));
  if (site.maxHeight) info.push(infoRow('Max. Einfahrtshöhe', `${(site.maxHeight / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} m`));
  if (site.operatorName) info.push(infoRow('Betreiber', site.operatorName));
  info.push(infoRow('Quelle', site.source === 'osm' ? 'OpenStreetMap – nur Lage und Stammdaten, keine Belegung' : SOURCE_LABEL[site.source] || site.source));
  if (site.osmUrl) info.push(`<a href="${esc(site.osmUrl)}" target="_blank" rel="noopener">Eintrag in OpenStreetMap</a>`);
  if (site.publicUrl) info.push(`<a href="${esc(site.publicUrl)}" target="_blank" rel="noopener">Website des Betreibers</a>`);

  dlg.innerHTML = `
    <div class="sheet-head"><h2 id="detail-title">${esc(site.displayName)}</h2><button class="done" data-close>Fertig</button></div>
    <div class="sheet-body">
      <div>
        <div class="hero">
          <div class="row-text">
            <div class="sub">${esc(site.typeLabel)}</div>
            ${site.displayAddress ? `<div>${esc(site.displayAddress)}</div>` : ''}
            <div class="meta">${esc(formatStand(site.isLive ? site.updated : null))}</div>
          </div>
          <div class="free">${freeBlock(site, true)}</div>
        </div>
        ${barBlock(site)}
        ${occText ? `<div class="small" style="margin-top:6px">${occText}</div>` : ''}
      </div>
      ${routeBox}
      ${estBox}
      <div class="info">${info.join('')}</div>
      ${footer()}
    </div>`;
}

$('#detail').addEventListener('click', (e) => {
  const dlg = $('#detail');
  if (e.target === dlg || e.target.closest('[data-close]')) dlg.close();
  const nav = e.target.closest('[data-nav]');
  if (nav) startTrip(nav.dataset.nav);
  const navApp = e.target.closest('[data-navapp]');
  if (navApp) { state.navApp = navApp.dataset.navapp; store.set('navApp', state.navApp); render(); }
  if (e.target.closest('[data-show-map]')) {
    const site = state.sites.find((s) => s.id === openId);
    dlg.close();
    setTab('map');
    if (site && map) {
      map.jumpTo({ center: [site.lon, site.lat], zoom: 16 });
      showRoute(site);
    }
  }
});
$('#detail').addEventListener('close', () => { openId = null; });

// ---------- Steuerung ----------

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab').forEach((b) => {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $('#list-view').hidden = tab !== 'list';
  $('#map-view').hidden = tab !== 'map';
  $('#list-controls').hidden = tab !== 'list';
  updateTopHeight();
  if (tab === 'map' && !state.location) requestLocation();
  render();
}

function updateTopHeight() {
  document.documentElement.style.setProperty('--top-h', `${$('.topbar').offsetHeight}px`);
}

document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
window.addEventListener('resize', () => { updateTopHeight(); map?.resize(); });

const sortSelect = $('#sort');
sortSelect.value = state.sort;
sortSelect.addEventListener('change', () => {
  state.sort = sortSelect.value;
  store.set('sort', state.sort);
  if (state.sort === 'distance' && !state.location) requestLocation();
  render();
});

const staticToggle = $('#show-static');
staticToggle.checked = state.showStatic;
staticToggle.addEventListener('change', () => {
  state.showStatic = staticToggle.checked;
  store.set('showStatic', state.showStatic ? '1' : '0');
  render();
});

$('#refresh').addEventListener('click', () => {
  if (state.osmStatus === 'error') state.osmKey = null; // OSM erneut versuchen
  refresh();
});

// ---------- Rendern ----------

function render() {
  const title = `Parken ${placeTitle(state.place)}`;
  $('#title').textContent = title;
  document.title = title;
  const btn = $('#refresh');
  const busy = state.loading || state.osmStatus === 'loading';
  btn.disabled = state.loading;
  btn.classList.toggle('spinning', busy);
  renderList();
  renderMap();
  if (openId != null) renderDetail();
}

// ---------- Start ----------

updateTopHeight();
refresh();
navigator.permissions?.query({ name: 'geolocation' }).then((r) => { if (r.state === 'granted') requestLocation(); }).catch(() => {});
scheduleRefresh();
if (state.sort === 'distance') requestLocation();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
