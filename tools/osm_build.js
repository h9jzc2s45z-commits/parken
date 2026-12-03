// Erzeugt data/osm/*.json aus den Rohdaten von osm_fetch.py.
// Aufruf über tools/build_data.sh
import { process } from './osm_process.js';

const [raw, out, date, count] = globalThis.ARGS;

const SECTIONS = ['parking', 'lots', 'entrances', 'markets', 'shops', 'food', 'poi', 'construction', 'places'];
const bySection = Object.fromEntries(SECTIONS.map((s) => [s, new Map()]));
for (let i = 0; i < +count; i++) {
  for (const kind of ['park', 'env']) {
    let section = null;
    for (const e of JSON.parse(readFile(`${raw}/${kind}_${String(i).padStart(2, '0')}.json`))) {
      if (e.type === 'sep') section = e.tags.name;
      else bySection[section].set(`${e.type}/${e.id}`, e); // an Kachelrändern doppelt → einmal
    }
  }
}
const outlines = JSON.parse(readFile(`${raw}/outlines.json`));
for (const e of bySection.lots.values()) if (e.type === 'way' && outlines[e.id] != null) e.area = outlines[e.id];
const elements = SECTIONS.flatMap((s) => [{ type: 'sep', tags: { name: s } }, ...bySection[s].values()]);
const { parks, places, env } = process({ elements });

const DLAT = 0.1, DLON = 0.15; // wie in osm.js
const tiles = new Map();
const put = (kind, lat, lon, v) => {
  const k = `${Math.floor(lat / DLAT)}_${Math.floor(lon / DLON)}`;
  if (!tiles.has(k)) tiles.set(k, {});
  (tiles.get(k)[kind] ??= []).push(v);
};
for (const p of parks) {
  const c = { id: p.id.slice(4) };
  for (const [k, v] of Object.entries(p)) if (!['id', 'source', 'osm_url', 'has_realtime_data'].includes(k) && v != null && v !== false) c[k] = v;
  if (p.has_fee === false) c.has_fee = false;
  c.lat = +p.lat.toFixed(5); c.lon = +p.lon.toFixed(5);
  put('parks', p.lat, p.lon, c);
}
for (const k of ['shops', 'food']) for (const v of env[k]) put(k, v[0] / 1e5, v[1] / 1e5, v);
for (const k of ['pois', 'construction']) for (const v of env[k]) put(k, v.lat, v.lon, v);

const keep = [...tiles].filter(([, t]) => t.parks); // nur Kacheln mit Parkmöglichkeiten und ihre Nachbarn
const wanted = new Set(keep.flatMap(([k]) => { const [i, j] = k.split('_').map(Number); return [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => `${i + a}_${j + b}`)); }));
const list = [...tiles].filter(([k]) => wanted.has(k));
for (const [k, t] of list) writeFile(`${out}/${k}.json`, JSON.stringify(t));
writeFile(`${out}/index.json`, JSON.stringify({ date, tiles: list.map(([k]) => k).sort(), places }));
const n = (f) => parks.filter(f).length;
print(`${parks.length} Parkmöglichkeiten: ${n((p) => ['CAR_PARK', 'UNDERGROUND'].includes(p.type))} Parkhäuser/Tiefgaragen, ${n((p) => p.type === 'OFF_STREET_PARKING_GROUND' && !p.customers)} Parkplätze, ${n((p) => p.type === 'OFF_STREET_PARKING_GROUND' && p.customers)} Kundenparkplätze, ${n((p) => p.type === 'ON_STREET')} Parkstreifen · ${list.length} Kacheln`);
