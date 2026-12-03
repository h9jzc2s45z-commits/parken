import {
  CITIES, loadSites, distanceMeters, formatStand, formatDistance, formatNumber, formatOpeningHours,
} from './data.js';
import { estimateAll, percent } from './estimator.js';

const REFRESH_MS = 3 * 60 * 1000;

// ---------- Zustand ----------

const store = {
  get(key, fallback) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* privat/blockiert */ } },
};

const state = {
  city: CITIES[store.get('city', 'stuttgart')] || CITIES.stuttgart,
  sort: store.get('sort', 'free'),
  showStatic: store.get('showStatic', '1') === '1',
  tab: 'list',
  sites: [],
  estimates: new Map(),
  lastFetch: null,
  loading: false,
  error: null,
  location: null,
  requestId: 0,
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Laden ----------

async function refresh() {
  const id = ++state.requestId;
  const city = state.city;
  state.loading = true;
  render();
  try {
    const sites = await loadSites(city);
    if (id !== state.requestId) return;
    state.sites = sites;
    state.estimates = estimateAll(sites, city);
    state.lastFetch = new Date();
    state.error = null;
  } catch (e) {
    if (id !== state.requestId) return;
    console.error(e);
    state.error = 'Daten konnten nicht geladen werden. Bitte später erneut versuchen.';
  } finally {
    if (id === state.requestId) { state.loading = false; render(); }
  }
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
const distanceOf = (s) => (state.location ? distanceMeters(state.location, s) : null);

function sorted(sites) {
  const byName = (a, b) => a.displayName.localeCompare(b.displayName, 'de');
  const list = [...sites];
  if (state.sort === 'name') return list.sort(byName);
  if (state.sort === 'distance' && state.location) return list.sort((a, b) => distanceOf(a) - distanceOf(b));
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
    const cap = site.totalCapacity ? `geschätzt frei von ${formatNumber(site.totalCapacity)}` : 'geschätzt belegt';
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
  const c = state.city;
  return `<div class="footer">
    ${state.lastFetch ? `<p>Abgerufen ${state.lastFetch.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr · aktualisiert alle 3 Min.</p>` : ''}
    <p>Daten: MobiData BW (${esc(c.dataSources)}) – Datenlizenz Deutschland – Namensnennung 2.0. Werte mit ≈ sind eigene Schätzungen.</p>
    ${c.extraAttribution ? `<p>${esc(c.extraAttribution)}</p>` : ''}
  </div>`;
}

// ---------- Liste ----------

function row(site) {
  const est = site.isLive ? null : state.estimates.get(site.id);
  const sub = [site.typeLabel, formatDistance(distanceOf(site))].filter(Boolean).join(' · ');
  const meta = site.isLive || !est ? `<div class="meta">${esc(formatStand(site.isLive ? site.updated : null))}</div>` : badge;
  return `<button class="row" data-id="${site.id}">
    <div class="row-main">
      <div class="row-text"><div class="name">${esc(site.displayName)}</div><div class="sub">${esc(sub)}</div>${meta}</div>
      <div class="free">${freeBlock(site)}</div>
    </div>
    ${barBlock(site)}
  </button>`;
}

function renderList() {
  const parts = [];
  if (state.error) parts.push(`<div class="error">⚠︎ ${esc(state.error)}</div>`);
  if (state.city.notice) parts.push(`<div class="notice">ⓘ <span>${esc(state.city.notice)}</span></div>`);
  if (!state.sites.length && state.loading) parts.push('<div class="empty">Lade Belegung …</div>');

  const liveSites = live(), staticSites = nonLive();
  if (liveSites.length) {
    parts.push(`<h2 class="section-title">Echtzeit (${liveSites.length})</h2><div class="card">${sorted(liveSites).map(row).join('')}</div>`);
  }
  if (state.showStatic && staticSites.length) {
    parts.push(`<h2 class="section-title">Ohne Echtzeitdaten – geschätzt (${staticSites.length})</h2>
      <div class="card">${sorted(staticSites).map(row).join('')}</div>
      <p class="footer">Schätzungen sind Annahmen aus Tageszeit, Wochentag, Feiertagen, Veranstaltungen, Preisen und Parkhäusern in der Nähe – das Parkhaus kann voller oder leerer sein.</p>`);
  }
  if (state.sites.length && !liveSites.length && !state.showStatic) {
    parts.push('<div class="empty">Keine Echtzeitdaten. Schalte „Ohne Echtzeit zeigen“ ein, um Schätzungen zu sehen.</div>');
  }
  if (state.sites.length) parts.push(footer());
  $('#list-view').innerHTML = parts.join('');
}

$('#list-view').addEventListener('click', (e) => {
  const btn = e.target.closest('.row');
  if (btn) openDetail(Number(btn.dataset.id));
});

// ---------- Karte ----------

let map = null, markers = [], meMarker = null, mapCity = null;

// Kostenlose Vektorkarte von OpenFreeMap (ohne API-Schlüssel), folgt dem Hell-/Dunkelmodus.
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const mapStyle = () => `https://tiles.openfreemap.org/styles/${darkQuery.matches ? 'dark' : 'liberty'}`;
const lngLat = ([lat, lon]) => [lon, lat];

function ensureMap() {
  if (map || !window.maplibregl) return;
  map = new maplibregl.Map({
    container: 'map', style: mapStyle(),
    center: lngLat(state.city.center), zoom: state.city.zoom - 1,
    attributionControl: false, pitchWithRotate: false, dragRotate: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.AttributionControl({
    compact: false, customAttribution: 'Parkdaten: MobiData BW (DL-DE/BY-2.0)',
  }), 'bottom-left');
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  mapCity = state.city.id;
  darkQuery.addEventListener?.('change', () => map.setStyle(mapStyle()));
}

function renderMap() {
  if (state.tab !== 'map') return;
  ensureMap();
  if (!map) return;
  map.resize();
  if (mapCity !== state.city.id) {
    map.jumpTo({ center: lngLat(state.city.center), zoom: state.city.zoom - 1 });
    mapCity = state.city.id;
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

function requestLocation(then) {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.location = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      render();
      then?.();
    },
    () => { /* abgelehnt: ohne Entfernung weiter */ },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 },
  );
}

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

function renderDetail() {
  const dlg = $('#detail');
  const site = state.sites.find((s) => s.id === openId);
  if (!site) { if (dlg.open) dlg.close(); return; }
  const est = site.isLive ? null : state.estimates.get(site.id);
  const appleUrl = `https://maps.apple.com/?daddr=${site.lat},${site.lon}&dirflg=d&q=${encodeURIComponent(site.displayName)}`;
  const googleUrl = `https://www.google.com/maps/dir/?api=1&destination=${site.lat},${site.lon}&travelmode=driving`;

  const occText = site.isLive && site.occupancy != null ? `Auslastung ${percent(site.occupancy)}`
    : est && !est.closed ? `Geschätzte Auslastung ca. ${percent(est.occupancy)}` : '';

  const estBox = est ? `<div class="est-box">
      <div class="head">${badge}<span class="small">Verlässlichkeit: ${est.confidence}</span></div>
      <p style="margin:8px 0">Für dieses Parkhaus gibt es keine Echtzeitdaten. Die Werte sind eine <strong>Annahme</strong> – das Parkhaus kann deutlich voller oder leerer sein.</p>
      <div class="label">Berücksichtigt</div>
      <ul>${est.factors.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <div class="small">Nicht berücksichtigt: einzelne Konzerte, Spiele und Messen, Wetter, Baustellen und Sperrungen.</div>
    </div>` : '';

  const info = [];
  if (site.openingHours) info.push(infoRow('Öffnungszeiten', formatOpeningHours(site.openingHours)));
  if (site.feeDescription) info.push(infoRow('Gebühren', site.feeDescription));
  if (site.maxHeight) info.push(infoRow('Max. Einfahrtshöhe', `${(site.maxHeight / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} m`));
  if (site.operatorName) info.push(infoRow('Betreiber', site.operatorName));
  if (site.osmUrl) {
    info.push(infoRow('Quelle', 'OpenStreetMap – nur Lage und Stammdaten, keine Belegung'));
    info.push(`<a href="${esc(site.osmUrl)}" target="_blank" rel="noopener">Eintrag in OpenStreetMap</a>`);
  }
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
      ${estBox}
      <div class="nav-btns">
        <a class="btn primary" href="${appleUrl}" target="_blank" rel="noopener">Route in Apple Karten</a>
        <a class="btn secondary" href="${googleUrl}" target="_blank" rel="noopener">Route in Google Maps</a>
        <button class="btn plain" data-show-map>Auf der Karte zeigen</button>
      </div>
      ${info.length ? `<div class="info">${info.join('')}</div>` : ''}
      ${footer()}
    </div>`;
}

$('#detail').addEventListener('click', (e) => {
  const dlg = $('#detail');
  if (e.target === dlg || e.target.closest('[data-close]')) dlg.close();
  if (e.target.closest('[data-show-map]')) {
    const site = state.sites.find((s) => s.id === openId);
    dlg.close();
    setTab('map');
    if (site && map) map.jumpTo({ center: [site.lon, site.lat], zoom: 17 });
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

const citySelect = $('#city');
citySelect.innerHTML = Object.values(CITIES).map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
citySelect.value = state.city.id;
citySelect.addEventListener('change', () => {
  state.city = CITIES[citySelect.value];
  store.set('city', state.city.id);
  state.sites = [];
  state.estimates = new Map();
  state.lastFetch = null;
  state.error = null;
  refresh();
});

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

$('#refresh').addEventListener('click', () => refresh());

// ---------- Rendern ----------

function render() {
  $('#title').textContent = `Parken ${state.city.name}`;
  document.title = `Parken ${state.city.name}`;
  const btn = $('#refresh');
  btn.disabled = state.loading;
  btn.classList.toggle('spinning', state.loading);
  renderList();
  renderMap();
  if (openId != null) renderDetail();
}

// ---------- Start ----------

updateTopHeight();
render();
refresh();
scheduleRefresh();
if (state.sort === 'distance') requestLocation();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
