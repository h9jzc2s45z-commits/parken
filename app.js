import {
  DEFAULT_PLACE, REGION, inRegion, SOURCES, SOURCE_LABEL, loadRealtime, loadOSM, cachedOSM, loadStreets, cachedStreets, combine,
  distanceMeters, formatStand, formatDistance, formatNumber, formatOpeningHours, PRICES_CHECKED,
} from './data.js';
import { clamp } from './geo.js';
import { estimateAll, percent, hourlyPrice } from './estimator.js';
import { stateCode, loadSchoolHolidays, schoolHolidaysLoaded } from './holidays.js';
import { times as routeTimes, walkFallback, route as fetchRoute, formatMinutes } from './routing.js';

const REFRESH_MS = 3 * 60 * 1000;

// Orte in Baden-Württemberg mit öffentlichen Echtzeitdaten (Vorschläge in der Suche).
const LIVE_CITIES = [
  ['Stuttgart', 48.7758, 9.1800, 5000],
  ['Mannheim', 49.4875, 8.4660, 4000],
  ['Karlsruhe', 49.0094, 8.4044, 4000],
  ['Freiburg im Breisgau', 47.9959, 7.8522, 4000],
  ['Heilbronn', 49.1427, 9.2109, 3000],
  ['Baden-Baden', 48.7606, 8.2398, 3000],
  ['Bietigheim-Bissingen', 48.9640, 9.1300, 2500],
  ['Aalen', 48.8378, 10.0933, 2500],
  ['Tübingen', 48.5216, 9.0576, 3000],
  ['Konstanz', 47.6603, 9.1758, 3000],
  ['Ulm', 48.3984, 9.9916, 3000],
  ['Ludwigsburg', 48.8975, 9.1919, 3000],
  ['Ettlingen', 48.9406, 8.4075, 2500],
  ['Rastatt', 48.8584, 8.2033, 2500],
  ['Heidelberg', 49.4093, 8.6937, 4000],
].map(([name, lat, lon, radius]) => ({ name, label: REGION.name, state: REGION.name, lat, lon, radius, kind: 'area' }));

const KINDS = {
  all: 'Alle', garage: 'Parkhäuser & Tiefgaragen', lot: 'Parkplätze', street: 'Straßenrand', pr: 'Park & Ride', customer: 'Kundenparkplätze',
};
const LIST_PAGE = 120; // Einträge je Abschnitt, mehr auf Wunsch

// ---------- Zustand ----------

const store = {
  get(key, fallback) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* privat/blockiert */ } },
  json(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
};

function initialPlace() {
  const saved = store.json('place', null);
  if (saved?.lat && saved?.lon && inRegion(saved)) return saved;
  if (store.get('city', null) === 'nagold') { // aus der früheren Version mit Stadtauswahl
    return { name: 'Nagold', label: 'Baden-Württemberg', state: 'Baden-Württemberg', lat: 48.5517, lon: 8.7247, radius: 2500 };
  }
  return DEFAULT_PLACE;
}

const state = {
  place: initialPlace(),
  sort: store.get('sort', 'free'),
  showStatic: store.get('showStatic', '1') === '1',
  kind: KINDS[store.get('kind', 'all')] ? store.get('kind', 'all') : 'all',
  listLimit: LIST_PAGE,
  streets: [], streetKey: null, streetStatus: 'idle',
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
  state.sites = combine(state.place, state.realtime, state.osm, state.streets);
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
  // Nur für die sichtbaren und nächstgelegenen Einträge rechnen (bei Straßenparken können es Tausende sein).
  const candidates = filtered(state.sites).sort((a, b) => distanceMeters(a, place) - distanceMeters(b, place)).slice(0, 240);
  const needWalk = isDestination(place) ? candidates.filter((s) => !state.walk.has(s.id) && distanceMeters(s, place) < 3000) : [];
  const needDrive = loc && distanceMeters(loc, place) < 400000 ? candidates.filter((s) => !state.drive.has(s.id)) : [];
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
  : `https://maps.apple.com/?daddr=${site.lat},${site.lon}&dirflg=d&q=${encodeURIComponent(nameOf(site))}`);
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
    site: { name: nameOf(site), lat: site.lat, lon: site.lon },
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

/** Straßenparken (MobiData): einmal am Tag je Ort laden, im Hintergrund. */
function ensureStreets(place) {
  const key = placeKey(place);
  if (state.streetKey === key && (state.streetStatus === 'ok' || state.streetStatus === 'loading')) return;
  state.streetKey = key;
  const cached = cachedStreets(place);
  if (cached) { state.streets = cached; state.streetStatus = 'ok'; return; }
  state.streets = [];
  state.streetStatus = 'loading';
  loadStreets(place)
    .then((list) => { if (state.streetKey !== key) return; state.streets = list; state.streetStatus = 'ok'; })
    .catch((e) => { console.warn('Straßenparken', e); if (state.streetKey === key) state.streetStatus = 'error'; })
    .finally(() => { if (state.streetKey === key) { recompute(); render(); } });
}

async function refresh() {
  const id = ++state.requestId;
  const place = state.place;
  state.loading = true;
  ensureOSM(place);
  ensureStreets(place);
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
  state.listLimit = LIST_PAGE;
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

/** Filter „Art“: Parkhäuser, Parkplätze, Straßenrand, P+R. */
function filtered(sites) {
  const k = state.kind;
  // Kundenparkplätze (Supermärkte usw.) nur auf Wunsch: Wer dort nicht einkauft, riskiert eine Vertragsstrafe.
  const customerLot = (s) => s.customersOnly && s.group === 'lot';
  if (k === 'customer') return sites.filter(customerLot);
  sites = sites.filter((s) => !customerLot(s));
  if (k === 'all') return sites;
  if (k === 'pr') return sites.filter((s) => s.isParkAndRide);
  return sites.filter((s) => s.group === k);
}
const live = () => filtered(state.sites).filter((s) => s.isLive);
const nonLive = () => filtered(state.sites).filter((s) => !s.isLive);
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
  if (state.sites.some((s) => s.priceSource)) lines.push(`Preise teils von den Websites der Betreiber und Städte (Stand ${new Date(PRICES_CHECKED).toLocaleDateString('de-DE')})`);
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

const perHour = (s) => { const p = hourlyPrice(s.feeDescription); return p != null && s.hasFee !== false ? `${p.toLocaleString('de-DE', { minimumFractionDigits: 2 })} €/Std.` : null; };
const feeText = (s) => perHour(s) || (s.feeMixed ? 'teils kostenpflichtig' : s.hasFee == null ? null : s.hasFee ? 'kostenpflichtig' : 'kostenlos');

function row(site) {
  const est = site.isLive ? null : state.estimates.get(site.id);
  const dist = formatDistance(distanceOf(site));
  const typeText = site.segments > 1 ? `${site.typeLabel} (${site.segments} Abschnitte)` : site.typeLabel;
  const sub = [typeText, isDestination() ? `${dist} zum Ziel` : dist, feeText(site)].filter(Boolean).join(' · ');
  const meta = site.isLive || !est ? `<div class="meta">${esc(formatStand(site.isLive ? site.updated : null))}</div>` : badge;
  const customers = site.customersOnly ? `<span class="badge neutral">${site.group === 'lot' ? 'Nur für Kunden' : 'Laut OSM nur für Kunden'}</span>` : '';
  return `<div class="row">
    <button class="row-open" data-id="${esc(site.id)}">
      <div class="row-main">
        <div class="row-text"><div class="name">${esc(nameOf(site))}</div><div class="sub">${esc(sub)}</div>${meta}${customers}</div>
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
  if (state.osmStatus === 'loading' || state.streetStatus === 'loading') {
    const what = [state.osmStatus === 'loading' ? 'Parkplätze aus OpenStreetMap' : null, state.streetStatus === 'loading' ? 'Straßenparkplätze von MobiData BW' : null].filter(Boolean).join(' und ');
    parts.push(`<div class="notice">⏳ <span>Lade ${what} … Das kann beim ersten Mal bis zu einer Minute dauern.</span></div>`);
  } else if (state.osmStatus === 'error') {
    parts.push('<div class="notice">ⓘ <span>Die Parkplatzdaten aus OpenStreetMap ließen sich nicht laden – Parkmöglichkeiten ohne Echtzeitdaten fehlen. Prüfe die Verbindung und tippe auf Aktualisieren.</span></div>');
  }
  const liveSites = live(), staticSites = nonLive();
  if (!inRegion(p)) {
    parts.push(`<div class="notice">ⓘ <span>Die App deckt vorerst nur ${REGION.name} ab – außerhalb fehlen Echtzeitdaten und Straßenparkplätze.</span></div>`);
  } else if (!liveSites.length && staticSites.length && !state.loading) {
    parts.push(`<div class="notice">ⓘ <span>Für ${esc(placeTitle(p))} gibt es${state.kind !== 'all' ? ` bei „${KINDS[state.kind]}“` : ''} keine öffentlichen Echtzeitdaten. Alle Werte sind Schätzungen.</span></div>`);
  }
  const shown = filtered(state.sites);
  if (!shown.length && (state.loading || state.osmStatus === 'loading' || state.streetStatus === 'loading')) parts.push('<div class="empty">Lade Parkmöglichkeiten …</div>');
  else if (!shown.length && state.osmStatus === 'ok' && !state.loading) {
    parts.push(`<div class="empty">Keine Parkmöglichkeiten${state.kind !== 'all' ? ` der Art „${KINDS[state.kind]}“` : ''} im Umkreis von ${km} km gefunden.</div>`);
  }

  if (liveSites.length) {
    parts.push(`<h2 class="section-title">Echtzeit (${liveSites.length})</h2><div class="card">${sorted(liveSites).map(row).join('')}</div>`);
  }
  if (state.showStatic && staticSites.length) {
    const list = sorted(staticSites);
    const more = list.length - state.listLimit;
    parts.push(`<h2 class="section-title">Ohne Echtzeitdaten – geschätzt (${formatNumber(staticSites.length)})</h2>
      <div class="card">${list.slice(0, state.listLimit).map(row).join('')}</div>
      ${more > 0 ? `<button class="btn plain more" data-more>Weitere ${formatNumber(Math.min(more, LIST_PAGE))} von ${formatNumber(more)} anzeigen</button>` : ''}
      <p class="footer">Schätzungen sind Annahmen aus Tageszeit, Wochentag, Feiertagen und Schulferien, Lage zum Zentrum, Ortsgröße, Geschäften und Zielen in der Nähe, Preisen, Baustellen und Parkhäusern mit Echtzeitdaten – die Parkmöglichkeit kann voller oder leerer sein.</p>`);
  }
  if (shown.length && !liveSites.length && !state.showStatic) {
    parts.push('<div class="empty">Keine Echtzeitdaten. Schalte „Ohne Echtzeit zeigen“ ein, um Schätzungen zu sehen.</div>');
  }
  if (state.sites.length) parts.push(footer());
  $('#list-view').innerHTML = parts.join('');
}

$('#list-view').addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) { startTrip(nav.dataset.nav); return; }
  if (e.target.closest('[data-trip-close]')) { store.set('trip', 'null'); render(); return; }
  if (e.target.closest('[data-more]')) { state.listLimit += LIST_PAGE; render(); return; }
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
    compact: false, customAttribution: 'Parkdaten: MobiData BW (DL-DE/BY-2.0) · OSM',
  }), 'bottom-left');
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  mapPlaceKey = placeKey(state.place);
  darkQuery.addEventListener?.('change', () => { map.setStyle(mapStyle()); map.once('idle', () => { drawRoute(); drawDots(); }); });
  map.on('click', 'site-dots', (e) => { const id = e.features?.[0]?.properties?.id; if (id) openDetail(id); });
  map.on('mouseenter', 'site-dots', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'site-dots', () => { map.getCanvas().style.cursor = ''; });
}

/** Anzeige eines Eintrags auf der Karte: Text und Ampelstufe. */
function pinInfo(site) {
  const est = site.isLive ? null : state.estimates.get(site.id);
  if (site.isClosed || est?.closed) return { text: '×', level: 'closed', est: !!est };
  if (site.freeSpaces != null) return { text: formatNumber(site.freeSpaces), level: site.level, est: false };
  if (est) return { text: est.freeSpaces != null ? `~${formatNumber(est.freeSpaces)}` : `~${percent(est.occupancy)}`, level: est.level, est: true };
  return { text: 'P', level: site.level, est: false };
}

// Parkplätze und Straßenrand als Punkte (eine Kartenebene statt Tausender Einzelelemente).
let dotData = { type: 'FeatureCollection', features: [] };
function drawDots() {
  if (!map) return;
  const apply = () => {
    const css = getComputedStyle(document.documentElement);
    const color = (v) => css.getPropertyValue(v).trim() || '#888';
    if (map.getSource('site-dots')) { map.getSource('site-dots').setData(dotData); return; }
    map.addSource('site-dots', { type: 'geojson', data: dotData });
    map.addLayer({
      id: 'site-dots', type: 'circle', source: 'site-dots',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3.5, 14, 6, 17, 10],
        'circle-color': ['match', ['get', 'level'], 'low', color('--low'), 'medium', color('--medium'), 'high', color('--high'), 'closed', color('--unknown'), color('--unknown')],
        'circle-stroke-color': ['case', ['==', ['get', 'street'], 1], '#ffffff', color('--est')],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 15, 2],
        'circle-opacity': 0.92,
      },
    });
    map.addLayer({
      id: 'site-dot-labels', type: 'symbol', source: 'site-dots', minzoom: 15,
      layout: {
        'text-field': ['get', 'text'], 'text-font': ['Noto Sans Bold'], 'text-size': 11,
        'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-allow-overlap': false,
      },
      paint: { 'text-color': color('--text'), 'text-halo-color': color('--card'), 'text-halo-width': 1.5 },
    });
  };
  if (map.isStyleLoaded()) apply(); else map.once('idle', apply);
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
  const sites = state.showStatic ? filtered(state.sites) : live();
  // Parkhäuser und alles mit Echtzeitdaten als beschriftete Stecknadeln, der Rest als Punkte.
  const pins = sites.filter((s) => s.isLive || s.group === 'garage');
  const dots = sites.filter((s) => !s.isLive && s.group !== 'garage');
  dotData = {
    type: 'FeatureCollection',
    features: dots.map((site) => {
      const { text, level } = pinInfo(site);
      return { type: 'Feature', geometry: { type: 'Point', coordinates: [site.lon, site.lat] }, properties: { id: site.id, level, text, street: site.group === 'street' ? 1 : 0 } };
    }),
  };
  drawDots();
  for (const site of pins) {
    const { text, level, est } = pinInfo(site);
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
  if (p.state !== REGION.name) return null; // vorerst nur Baden-Württemberg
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
  const parts = [group('<button class="search-row" data-loc><span class="search-icon" aria-hidden="true">➤</span><span><span class="search-name">Aktueller Standort</span><span class="search-sub">Parkmöglichkeiten rund um dich</span></span></button>')];
  if (q.length < 2) {
    const recents = store.json('recentPlaces', []);
    searchItems = [...recents, ...LIVE_CITIES];
    if (recents.length) parts.push(`<h3 class="search-title">Zuletzt gesucht</h3>${group(recents.map((p, i) => searchRow(p, i, '🕘')).join(''))}`);
    parts.push(`<h3 class="search-title">Städte mit Echtzeitdaten</h3>${group(LIVE_CITIES.map((p, i) => searchRow(p, recents.length + i, '●')).join(''))}`);
  } else if (status) {
    parts.push(`<p class="search-status">${esc(status)}</p>`);
  } else {
    parts.push(searchItems.length ? `<h3 class="search-title">Orte</h3>${group(searchItems.map((p, i) => searchRow(p, i)).join(''))}`
      : `<p class="search-status">Kein Ort in ${REGION.name} gefunden.</p>`);
  }
  parts.push('<p class="search-credit">Ortssuche: Photon (komoot), ersatzweise Nominatim · Daten © OpenStreetMap-Mitwirkende</p>');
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
      const url = `${PHOTON}/api/?q=${encodeURIComponent(x)}&lang=de&limit=15&bbox=${REGION.bbox.join(',')}&lat=${bias.lat.toFixed(4)}&lon=${bias.lon.toFixed(4)}`;
      const res = await fetch(url, { signal: searchCtl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }));
    photonDown = false;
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
    if (e.name !== 'AbortError') {
      photonDown = true;
      renderSearch('Die Schnellsuche ist gerade nicht erreichbar. Drücke Enter bzw. „Suchen“, um über Nominatim zu suchen.');
    }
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
  if (e.key !== 'Enter' || searchInput.value.trim().length < 2) return;
  e.preventDefault();
  if (photonDown) { nominatimSearch(searchInput.value.trim()); return; }
  if (searchItems.length) {
    searchDlg.close();
    setPlace(searchItems[0]);
  }
});

// ---------- Ersatz, falls Photon ausfällt: Nominatim (nur auf ausdrücklichen Wunsch, keine Live-Suche) ----------

const NOMINATIM = 'https://nominatim.openstreetmap.org';
let photonDown = false;

function placeFromNominatim(r) {
  const a = r.address || {};
  if (a.state !== REGION.name) return null;
  const lat = +r.lat, lon = +r.lon;
  const isArea = r.category === 'boundary' || r.category === 'place' ||
    ['city', 'town', 'village', 'suburb', 'hamlet', 'municipality', 'county', 'city_district', 'quarter'].includes(r.addresstype);
  let radius = isArea ? 2500 : 1500;
  if (isArea && r.boundingbox) {
    const [south, north, west, east] = r.boundingbox.map(Number);
    const wm = Math.abs(east - west) * 111000 * Math.cos(lat * Math.PI / 180), hm = Math.abs(north - south) * 111000;
    radius = Math.round(clamp(0.25 * Math.min(wm, hm), 1500, 5000) / 100) * 100;
  }
  const town = a.city || a.town || a.village || a.municipality;
  const name = r.name || [a.road, a.house_number].filter(Boolean).join(' ') || town;
  const label = isArea ? [a.county, a.state].filter(Boolean).join(', ')
    : [[a.postcode, town].filter(Boolean).join(' '), a.state].filter(Boolean).join(', ');
  return { name, title: isArea ? name : (town || name), label, state: a.state, lat, lon, radius, kind: isArea ? 'area' : 'poi' };
}

async function nominatimSearch(q) {
  renderSearch('Suche über Nominatim …');
  try {
    const [w, south, e, n] = REGION.bbox;
    const url = `${NOMINATIM}/search?format=jsonv2&addressdetails=1&limit=8&countrycodes=de&bounded=1&viewbox=${w},${n},${e},${south}&accept-language=de&q=${encodeURIComponent(q)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    searchItems = (await res.json()).map(placeFromNominatim).filter(Boolean);
    if (searchInput.value.trim() === q) renderSearch();
  } catch {
    renderSearch('Ortssuche gerade nicht möglich. Bitte später erneut versuchen.');
  }
}

/** Ort und Bundesland zu Koordinaten: Photon, ersatzweise Nominatim. */
async function reverseGeocode(lat, lon) {
  try {
    const p = (await (await fetch(`${PHOTON}/reverse?lat=${lat}&lon=${lon}&lang=de`)).json()).features?.[0]?.properties;
    if (p) return { city: p.city || p.name || null, state: p.state || null };
  } catch { /* weiter mit Nominatim */ }
  try {
    const a = (await (await fetch(`${NOMINATIM}/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=de&zoom=14`)).json()).address || {};
    return { city: a.city || a.town || a.village || a.municipality || null, state: a.state || null };
  } catch { return { city: null, state: null }; }
}

searchResults.addEventListener('click', (e) => {
  const loc = e.target.closest('[data-loc]');
  if (loc) {
    loc.querySelector('.search-sub').textContent = 'Standort wird ermittelt …';
    requestLocation(async () => {
      const { lat, lon } = state.location;
      const props = await reverseGeocode(lat, lon);
      if (!inRegion({ state: props.state, lat, lon })) {
        loc.querySelector('.search-sub').textContent = `Dein Standort liegt außerhalb von ${REGION.name} – die App deckt vorerst nur ${REGION.name} ab.`;
        return;
      }
      searchDlg.close();
      setPlace({ name: 'Mein Standort', title: props.city || 'meinem Standort', label: props.city || null, state: props.state || null, lat, lon, radius: 2000, isLocation: true, kind: 'location' });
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
  const site = state.sites.find((s) => s.id === id);
  if (site) lookupStreet(site);
  renderDetail();
  const dlg = $('#detail');
  if (!dlg.open) dlg.showModal();
}

/** ISO-Dauer (PT2H, PT30M) → „2 Std.“ */
function formatStay(iso) {
  // MobiData liefert teils Sekunden (86400) statt ISO-Dauer (PT24H).
  if (/^\d+$/.test(String(iso))) {
    const min = Math.round(Number(iso) / 60);
    return min >= 60 ? `${(min / 60).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Std.` : `${min} Min.`;
  }
  const m =/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec(iso || '');
  if (!m || !(m[1] || m[2] || m[3])) return iso;
  return [m[1] && `${m[1]} Tag${m[1] > 1 ? 'e' : ''}`, m[2] && `${m[2]} Std.`, m[3] && `${m[3]} Min.`].filter(Boolean).join(' ');
}

// ---------- Straßenname für unbenannte Parkplätze (nur beim Öffnen eines Eintrags, gespeichert) ----------

const NAMES_KEY = 'names:v1';
const streetNames = new Map(Object.entries(store.json(NAMES_KEY, {})));
const coordKey = (s) => `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`;
const nameOf = (site) => (site.unnamed && streetNames.get(coordKey(site)) ? `${site.typeLabel} ${streetNames.get(coordKey(site))}` : site.displayName);

// Eine einzelne Abfrage je geöffnetem Eintrag – Massenabfragen würden den kostenlosen Dienst überlasten.
async function lookupStreet(site) {
  const k = coordKey(site);
  if (!site.unnamed || streetNames.has(k)) return;
  try {
    const res = await fetch(`${PHOTON}/reverse?lat=${site.lat.toFixed(6)}&lon=${site.lon.toFixed(6)}&lang=de&limit=1`);
    if (!res.ok) return;
    const p = (await res.json()).features?.[0]?.properties || {};
    streetNames.set(k, p.street || (p.osm_key === 'highway' ? p.name : null) || '');
    store.set(NAMES_KEY, JSON.stringify(Object.fromEntries([...streetNames.entries()].slice(-2000))));
    render();
  } catch { /* Name bleibt allgemein */ }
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
      <div><div class="step-title">${dest ? '1. ' : ''}Fahrt ${site.group === 'street' ? 'zur Straße' : site.group === 'lot' ? 'zum Parkplatz' : 'zum Parkhaus'}</div><div class="small">${esc(driveInfo)}</div></div></div>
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
      <p style="margin:8px 0">Hierfür gibt es keine Echtzeitdaten. Die Werte sind eine <strong>Annahme</strong> – es kann deutlich voller oder leerer sein.</p>
      <div class="label">Berücksichtigt</div>
      <ul>${est.factors.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <div class="small">Nicht berücksichtigt: einzelne Konzerte, Spiele und Messen, Wetter, Baustellen und Sperrungen, die nicht in OpenStreetMap eingetragen sind.</div>
    </div>` : '';

  const info = [];
  if (site.openingHours) info.push(infoRow('Öffnungszeiten', formatOpeningHours(site.openingHours)));
  else if (site.openingText) info.push(infoRow('Öffnungszeiten', site.openingText));
  if (site.capacityEstimated && site.totalCapacity) info.push(infoRow('Kapazität', `ca. ${formatNumber(site.totalCapacity)} Plätze (geschätzt aus Grundfläche und Etagen)`));
  if (site.feeDescription) info.push(infoRow('Gebühren', site.feeDescription));
  else if (site.feeMixed) info.push(infoRow('Gebühren', 'teils kostenpflichtig (Parkschein/Parkuhr)'));
  else if (site.hasFee != null) info.push(infoRow('Gebühren', site.hasFee ? 'kostenpflichtig' : 'kostenlos'));
  if (site.priceSource) {
    const ps = site.priceSource;
    info.push(infoRow('Preise laut', `${ps.label}, abgerufen am ${new Date(PRICES_CHECKED).toLocaleDateString('de-DE')} – vor Ort können andere Preise gelten`));
    if (ps.note) info.push(infoRow('Hinweis', ps.note));
  }
  if (site.customersOnly) info.push(infoRow('Zufahrt', site.group === 'lot' ? 'Nur für Kunden während des Einkaufs – sonst drohen Vertragsstrafe oder Abschleppen.' : 'Laut OpenStreetMap nur für Kunden – Parkhäuser von Einkaufszentren stehen aber oft allen offen. Bitte Schild vor Ort beachten.'));
  if (site.maxStay) info.push(infoRow('Höchstparkdauer', formatStay(site.maxStay)));
  if (site.segments) info.push(infoRow('Umfang', `${site.segments} Abschnitt${site.segments > 1 ? 'e' : ''}${site.totalCapacity ? ` mit zusammen ca. ${formatNumber(site.totalCapacity)} Plätzen` : ''}`));
  if (site.rule) info.push(infoRow('Regeln (häufigste)', site.rule));
  if (site.residentShare >= 0.3) info.push(infoRow('Hinweis', `${Math.round(site.residentShare * 100)} % der Abschnitte sind (auch) für Bewohner ausgewiesen.`));
  if (site.maxHeight) info.push(infoRow('Max. Einfahrtshöhe', `${(site.maxHeight / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} m`));
  if (site.operatorName) info.push(infoRow('Betreiber', site.operatorName));
  info.push(infoRow('Quelle', site.source === 'osm' ? 'OpenStreetMap – nur Lage und Stammdaten, keine Belegung'
    : site.group === 'street' ? `${SOURCE_LABEL[site.source]} – Straßenabschnitte, je Straße zusammengefasst` : SOURCE_LABEL[site.source] || site.source));
  if (site.osmUrl) info.push(`<a href="${esc(site.osmUrl)}" target="_blank" rel="noopener">Eintrag in OpenStreetMap</a>`);
  if (site.priceSource) info.push(`<a href="${esc(site.priceSource.url)}" target="_blank" rel="noopener">Preise bei ${esc(site.priceSource.label)} prüfen</a>`);
  if (site.publicUrl && site.publicUrl !== site.priceSource?.url) info.push(`<a href="${esc(site.publicUrl)}" target="_blank" rel="noopener">Website des Betreibers</a>`);

  dlg.innerHTML = `
    <div class="sheet-head"><h2 id="detail-title">${esc(nameOf(site))}</h2><button class="done" data-close>Fertig</button></div>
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

const kindSelect = $('#kind');
kindSelect.value = state.kind;
kindSelect.addEventListener('change', () => {
  state.kind = kindSelect.value;
  state.listLimit = LIST_PAGE;
  store.set('kind', state.kind);
  updateTimes();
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

// Zwischenspeicher früherer Versionen aufräumen.
try { Object.keys(localStorage).filter((k) => /^osm:|^street:v1:|^city$/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch { /* egal */ }

updateTopHeight();
refresh();
navigator.permissions?.query({ name: 'geolocation' }).then((r) => { if (r.state === 'granted') requestLocation(); }).catch(() => {});
scheduleRefresh();
if (state.sort === 'distance') requestLocation();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
