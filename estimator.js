// Schätzung der Auslastung für Parkhäuser ohne Echtzeitdaten – ausdrücklich eine Annahme.
// Berücksichtigt Tageszeit, Wochentag, Feiertage und Schulferien des Bundeslands, Lage zum Ortszentrum,
// Ortsgröße, Geschäfte/Gastronomie/Ziele in der Nähe, Preise, Baustellen, Zufahrt und Parkhäuser mit Echtzeitdaten.

import { clamp, distanceMeters } from './geo.js';
import { formatDistance, formatOpeningHours } from './data.js';
import { holidayName as stateHoliday, schoolHoliday } from './holidays.js';

// ---------- Zeit (immer deutsche Ortszeit) ----------

const partsFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', weekday: 'short', hourCycle: 'h23',
});
const WEEKDAYS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAYS_DE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

/** Datumsteile in Europe/Berlin; weekday 0 = Montag … 6 = Sonntag. */
function berlinParts(date) {
  const p = Object.fromEntries(partsFormat.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    year: +p.year, month: +p.month, day: +p.day,
    hour: +p.hour % 24, minute: +p.minute, weekday: WEEKDAYS_EN.indexOf(p.weekday),
  };
}

// ---------- Feiertage (Bundesland aus dem Kontext) ----------

let currentState = null;
const holidayName = (t) => stateHoliday(t, currentState);

// ---------- Öffnungszeiten (vereinfachtes OSM-Format) ----------

const OSM_DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function parseOpeningHours(raw) {
  const rules = [];
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const space = trimmed.indexOf(' ');
    if (space < 0) return null;
    const dayPart = trimmed.slice(0, space), timePart = trimmed.slice(space + 1).trim();
    const rule = { days: new Set(), holidays: false, intervals: [] };
    for (const token of dayPart.split(',')) {
      if (token === 'PH') { rule.holidays = true; continue; }
      const [from, to] = token.split('-');
      const first = OSM_DAYS.indexOf(from), last = to ? OSM_DAYS.indexOf(to) : first;
      if (first < 0 || last < 0) return null;
      for (let d = first; ; d = (d + 1) % 7) { rule.days.add(d); if (d === last) break; }
    }
    if (timePart !== 'off') {
      for (const span of timePart.split(',')) {
        const m = span.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
        if (!m) return null;
        const start = +m[1] * 60 + +m[2], end = +m[3] * 60 + +m[4];
        rule.intervals.push([start, end === start ? start + 1440 : end]);
      }
    }
    rules.push(rule);
  }
  return rules;
}

function intervalsFor(rules, day, holiday) {
  if (holiday) {
    const ph = rules.filter((r) => r.holidays).pop();
    if (ph) return ph.intervals;
  }
  return rules.filter((r) => r.days.has(day)).pop()?.intervals || [];
}

/** true geöffnet, false geschlossen, null unbekannt. */
function isOpen(raw, date) {
  if (!raw || !raw.trim()) return null;
  if (raw.trim() === '24/7') return true;
  const rules = parseOpeningHours(raw);
  if (!rules) return null;
  const now = berlinParts(date);
  const minute = now.hour * 60 + now.minute;
  for (const [s, e] of intervalsFor(rules, now.weekday, !!holidayName(now))) {
    if (e > s ? minute >= s && minute < e : minute >= s) return true;
  }
  const y = berlinParts(new Date(date.getTime() - 86400000));
  for (const [s, e] of intervalsFor(rules, y.weekday, !!holidayName(y))) {
    if (e <= s && minute < e) return true; // über Mitternacht vom Vortag
  }
  return false;
}

// ---------- Kategorien und Tagesprofile ----------

const CATEGORY = {
  shopping: 'Innenstadt / Einkaufen', district: 'Stadtteilzentrum', office: 'Büro / Gewerbe',
  hospital: 'Klinik', station: 'Bahnhof', university: 'Hochschule',
  parkAndRide: 'Park & Ride', longTerm: 'Dauerparker', residential: 'Wohngebiet (Straßenrand)',
};

/** Radius der Innenstadt je nach Ortsgröße. */
function innerRadius(town) {
  if (town?.pop) return clamp(250 * Math.sqrt(town.pop / 10000), 400, 1800);
  return { city: 1300, town: 600, village: 300 }[town?.kind] ?? 900;
}

const nearPoi = (site, kind, maxD) => site.ctx?.pois?.find((p) => p.k === kind && p.d <= maxD) || null;

function categoryOf(site) {
  const text = [site.name, site.feeDescription, site.operatorName].filter(Boolean).join(' ').toLowerCase();
  const has = (...words) => words.some((w) => text.includes(w));
  const town = site.town, inner = innerRadius(town), dist = town?.d ?? 0;
  if (site.isParkAndRide || has('p+r', 'park and ride', 'park & ride', 'kombiticket')) return 'parkAndRide';
  if ((site.feeDescription || '').startsWith('Monat')) return 'longTerm';
  if (site.group === 'street') return dist < inner && site.residentShare < 0.5 ? 'shopping' : 'residential';
  if (has('hospital', 'klinik', 'krankenhaus')) return 'hospital';
  if (has('bahnhof', 'hbf')) return 'station';
  if (has('campus', 'universität', 'hochschule', 'akademie')) return 'university';
  if (has('bank', 'wirtschaft', 'verwaltung', 'pallas')) return 'office';
  if (dist >= inner) {
    if (nearPoi(site, 'hospital', 350)) return 'hospital';
    if (nearPoi(site, 'university', 400)) return 'university';
    if (nearPoi(site, 'station', 250)) return 'station';
  }
  if (nearPoi(site, 'mall', 250)) return 'shopping';
  if (dist > 2000 && has('markt', 'kursaal', 'centrum', 'galerie')) return 'district';
  return dist < inner ? 'shopping' : 'district';
}

const flat = (v) => Array(24).fill(v);
// Auslastung je Stunde 0–23 Uhr: [Werktag, Samstag, Sonntag/Feiertag]
const PROFILES = {
  shopping: [
    [.12, .10, .08, .07, .07, .08, .12, .22, .36, .50, .60, .66, .70, .68, .66, .66, .68, .66, .58, .48, .40, .34, .26, .16],
    [.18, .14, .10, .08, .08, .08, .10, .14, .28, .50, .70, .80, .85, .86, .84, .80, .72, .62, .52, .46, .44, .40, .32, .22],
    [.14, .10, .08, .07, .06, .06, .06, .07, .08, .10, .14, .20, .25, .28, .30, .30, .30, .28, .26, .24, .20, .16, .12, .10],
  ],
  district: [
    [.10, .08, .08, .08, .08, .08, .12, .25, .40, .52, .58, .60, .56, .50, .50, .54, .60, .62, .52, .36, .24, .18, .14, .12],
    [.10, .08, .08, .08, .08, .08, .10, .18, .38, .58, .70, .72, .66, .54, .46, .42, .38, .32, .26, .20, .16, .14, .12, .10],
    [.08, .08, .07, .07, .07, .07, .07, .08, .10, .14, .18, .20, .20, .18, .16, .16, .16, .15, .14, .12, .10, .09, .08, .08],
  ],
  office: [
    [.05, .05, .05, .05, .05, .07, .15, .40, .68, .80, .84, .82, .78, .80, .80, .74, .62, .44, .26, .16, .10, .08, .06, .05],
    [.05, .05, .05, .05, .05, .05, .06, .08, .12, .16, .18, .18, .16, .14, .12, .10, .08, .07, .06, .06, .05, .05, .05, .05],
    flat(0.06),
  ],
  hospital: [
    [.35, .33, .32, .32, .32, .34, .45, .66, .80, .86, .88, .86, .84, .84, .84, .80, .74, .66, .58, .52, .46, .42, .38, .36],
    [.32, .30, .30, .30, .30, .30, .34, .40, .48, .56, .62, .64, .64, .64, .64, .62, .58, .54, .48, .42, .38, .36, .34, .32],
    [.32, .30, .30, .30, .30, .30, .34, .40, .48, .56, .62, .64, .64, .64, .64, .62, .58, .54, .48, .42, .38, .36, .34, .32],
  ],
  station: [
    [.40, .38, .38, .38, .38, .40, .50, .64, .74, .78, .80, .80, .80, .80, .80, .78, .74, .70, .66, .60, .54, .50, .46, .42],
    [.42, .40, .40, .40, .40, .40, .44, .50, .60, .68, .74, .76, .76, .74, .72, .70, .68, .64, .60, .56, .52, .50, .46, .44],
    [.40, .38, .38, .38, .38, .38, .40, .44, .50, .56, .60, .62, .62, .60, .60, .60, .60, .58, .56, .52, .48, .46, .44, .42],
  ],
  university: [
    [.05, .05, .05, .05, .05, .06, .10, .30, .62, .78, .82, .82, .80, .80, .76, .68, .56, .40, .26, .16, .10, .08, .06, .05],
    flat(0.10), flat(0.06),
  ],
  parkAndRide: [
    [.10, .10, .10, .10, .10, .12, .28, .48, .60, .64, .65, .65, .63, .61, .58, .52, .42, .32, .24, .18, .15, .12, .11, .10],
    [.10, .10, .10, .10, .10, .10, .12, .18, .24, .30, .34, .34, .32, .30, .28, .26, .22, .20, .18, .16, .14, .12, .11, .10],
    [.08, .08, .08, .08, .08, .08, .08, .10, .14, .18, .22, .24, .24, .22, .20, .20, .18, .16, .14, .12, .10, .09, .08, .08],
  ],
  longTerm: [flat(0.85), flat(0.75), flat(0.75)],
  // Straßenrand in Wohngebieten: abends und nachts voll (Anwohner), tagsüber etwas Luft.
  residential: [
    [.84, .85, .85, .85, .85, .84, .80, .70, .60, .56, .55, .55, .56, .56, .57, .60, .66, .74, .80, .83, .84, .85, .85, .85],
    [.84, .85, .85, .85, .85, .85, .84, .80, .74, .68, .65, .64, .64, .64, .65, .67, .70, .74, .78, .81, .83, .84, .84, .84],
    [.85, .86, .86, .86, .86, .86, .86, .85, .82, .78, .74, .72, .72, .72, .73, .74, .76, .79, .82, .84, .85, .85, .85, .85],
  ],
};

function profileValue(category, dayType, hour, minute) {
  const p = PROFILES[category][dayType];
  const a = p[hour % 24], b = p[(hour + 1) % 24];
  return a + (b - a) * minute / 60;
}

// ---------- Veranstaltungen (ungefähre, jährlich wiederkehrende Zeiträume) ----------

const MARKTPLATZ = { lat: 48.7756, lon: 9.1786 };
const WASEN = { lat: 48.7938, lon: 9.2200 };
const EVENTS = [
  { name: 'Stuttgarter Weihnachtsmarkt', at: MARKTPLATZ, radius: 900, start: 1125, end: 1223, hours: [11, 21], boost: 0.15, xmas: true },
  { name: 'Stuttgarter Weindorf', at: MARKTPLATZ, radius: 800, start: 826, end: 906, hours: [11, 23], boost: 0.12 },
  { name: 'Frühlingsfest auf dem Cannstatter Wasen', at: WASEN, radius: 1500, start: 418, end: 510, hours: [12, 23], boost: 0.20 },
  { name: 'Cannstatter Volksfest', at: WASEN, radius: 1500, start: 925, end: 1011, hours: [12, 23], boost: 0.25 },
];
const period = (e) => `${e.start % 100}.${Math.floor(e.start / 100)}.–${e.end % 100}.${Math.floor(e.end / 100)}.`;

// ---------- Texte ----------

export const percent = (v) => `${Math.round(clamp(v, 0, 1) * 100)} %`;
const signed = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v * 100))} Prozentpunkte`;
const euro = (v) => v.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const named = (p) => (p.n ? `${p.label} „${p.n}“` : p.label);

function deviationText(anomaly, applied, subject) {
  const p = Math.round(Math.abs(anomaly) * 100);
  if (p < 3) return `${subject} sind etwa so belegt wie üblich.`;
  return `${subject} sind gerade ${p} Prozentpunkte ${anomaly > 0 ? 'voller' : 'leerer'} als üblich – abgeschwächt übertragen: ${signed(applied)}.`;
}

// ---------- Preis ----------

const NUM = String.raw`([0-9]+(?:[.,][0-9]{1,2})?)\s*(?:€|EUR|Euro)`;
const HOUR = String.raw`(?:1\s*)?(?:h|hour|std\.?|stunde)(?![a-zäöü])`;
const HALF = String.raw`(?:30\s*min(?:uten|\.)?|1\/2\s*(?:std\.?|stunde)|halbe stunde)`;
const toNum = (x) => parseFloat(x.replace(',', '.'));

/** Preis für eine Stunde aus der Gebührenbeschreibung (MobiData, Hamburg, OSM „charge“). */
export function hourlyPrice(fee) {
  if (!fee) return null;
  const tries = [
    [new RegExp(String.raw`(?:1 Std\.|60 Min\.|Bis 1 Stunde|1 Stunde)[^0-9]{0,12}?([0-9]+,[0-9]{2})`, 'i'), 1],
    [new RegExp(String.raw`(?:pro|je|jede)\s*(?:angefangene\s*)?${HOUR}\s*:?\s*${NUM}`, 'i'), 1],
    [new RegExp(String.raw`${NUM}\s*(?:\/|pro|je)\s*(?:angefangene\s*)?${HOUR}`, 'i'), 1],
    [new RegExp(String.raw`(?:30 Min\.|1\/2 Stunde)[^0-9]{0,12}?([0-9]+,[0-9]{2})`, 'i'), 2],
    [new RegExp(String.raw`(?:pro|je|jede)\s*(?:angefangene\s*)?${HALF}\s*:?\s*${NUM}`, 'i'), 2],
    [new RegExp(String.raw`${NUM}\s*(?:\/|pro|je)\s*${HALF}`, 'i'), 2],
  ];
  for (const [re, factor] of tries) {
    const m = fee.match(re);
    if (m) { const v = toNum(m[1]) * factor; if (v > 0 && v < 20) return v; }
  }
  return null;
}

// ---------- Schätzung ----------

const SHOP_HOURS = (t, dayType) => dayType !== 2 && t.hour >= 9 && t.hour < 20;

/** Erwartete Auslastung aus Nutzungsart, Zeit, Kalender, Lage und Umgebung. */
function baseline(site, date) {
  const category = categoryOf(site);
  const t = berlinParts(date);
  const md = t.month * 100 + t.day;
  const factors = [];
  const add = (v, text) => { value += v; factors.push(`${text}: ${signed(v)}.`); };
  let structural = 0; // Lage und Umgebung – zusammen begrenzt, damit sich Effekte nicht aufschaukeln
  const addS = (v, text) => { structural += v; factors.push(`${text}: ${signed(v)}.`); };

  let dayType = t.weekday === 6 ? 2 : t.weekday === 5 ? 1 : 0;
  let dayLabel = WEEKDAYS_DE[t.weekday];
  const holiday = holidayName(t);
  if (holiday) { dayType = 2; dayLabel = `Feiertag (${holiday})`; }
  else if ((md === 1224 || md === 1231) && t.hour >= 14) {
    dayType = 2; dayLabel = md === 1224 ? 'Heiligabend-Nachmittag' : 'Silvester-Nachmittag';
  }

  let value = profileValue(category, dayType, t.hour, t.minute);
  factors.push(`Typische Belegung für „${CATEGORY[category]}“ am ${dayLabel} um ${t.hour} Uhr: ca. ${percent(value)}.`);
  const retail = category === 'shopping' || category === 'district';
  if (site.group === 'street') {
    if (category === 'shopping' && t.hour >= 8 && t.hour < 20) add(0.08, 'Straßenrand im Zentrum – meist zuerst belegt, Parkhäuser sind oft freier');
    else if (category === 'shopping') {
      const night = 0.8 * profileValue('residential', dayType, t.hour, t.minute);
      if (night > value) { factors.push(`Abends und nachts parken auch Anwohner am Straßenrand: ca. ${percent(night)}.`); value = night; }
    }
    if (site.residentShare >= 0.3) add(0.06 * site.residentShare, `${Math.round(site.residentShare * 100)} % der Abschnitte (auch) für Bewohner – weniger Plätze für Besucher`);
    if (site.maxStay) factors.push('Höchstparkdauer begrenzt – Plätze werden häufiger frei.');
  }

  // Lage: Entfernung zum Ortszentrum und Ortsgröße.
  const town = site.town;
  if (town && retail) {
    const inner = innerRadius(town);
    const where = `${formatDistance(town.d)} vom Zentrum von ${town.name}`;
    if (town.d < inner && SHOP_HOURS(t, dayType)) addS(0.07 * (1 - town.d / inner), `Zentrale Lage (${where})`);
    else if (town.d > 2.5 * inner) addS(-0.05, `Randlage (${where})`);
    else factors.push(`Lage: ${where}.`);
    const pop = town.pop;
    const size = pop ? (pop >= 500000 ? 0 : pop >= 200000 ? -0.02 : pop >= 50000 ? -0.04 : pop >= 20000 ? -0.06 : -0.08)
      : { city: -0.02, town: -0.06, village: -0.1 }[town.kind] ?? 0;
    if (size) {
      const sizeText = pop ? `${town.name} hat ca. ${pop.toLocaleString('de-DE')} Einwohner` : `${town.name} ist ${town.kind === 'city' ? 'eine Stadt' : town.kind === 'town' ? 'eine Kleinstadt' : 'ein Dorf'}`;
      addS(size, `${sizeText} – weniger Parkdruck als in einer Großstadt`);
    }
  }

  // Umgebung aus OpenStreetMap.
  const ctx = site.ctx;
  if (ctx) {
    if (retail && SHOP_HOURS(t, dayType)) {
      const s = clamp(Math.log1p(ctx.shops) / Math.log1p(120), 0, 1);
      const v = (s - 0.4) * 0.12;
      if (Math.abs(v) >= 0.01) addS(v, `${ctx.shops} Geschäfte im Umkreis von 400 m – ${v > 0 ? 'viel' : 'wenig'} Einkaufsverkehr`);
    }
    if (t.hour >= 18 && t.hour <= 23 && ctx.food > 0) {
      const v = clamp(Math.log1p(ctx.food) / Math.log1p(60), 0, 1) * (t.weekday >= 3 && t.weekday <= 5 ? 0.09 : 0.05);
      if (v >= 0.01) addS(v, `${ctx.food} Restaurants, Cafés und Bars in 400 m – Abendbetrieb`);
    }
    const culture = nearPoi(site, 'culture', 400);
    if (culture && t.hour >= 18 && t.hour <= 23) addS(0.06, `${named(culture)} in ${formatDistance(culture.d)} – Abendvorstellungen`);
    const sight = nearPoi(site, 'sight', 500);
    if (sight && dayType !== 0 && t.hour >= 10 && t.hour < 18) addS(0.05, `${named(sight)} in ${formatDistance(sight.d)} – Ausflugsverkehr am Wochenende/Feiertag`);
    const market = nearPoi(site, 'market', 300);
    if (market && t.weekday === 5 && t.hour >= 7 && t.hour < 13 && !holiday) addS(0.04, `${named(market)} in ${formatDistance(market.d)} – samstags Wochenmarkt (angenommen)`);
    const mall = nearPoi(site, 'mall', 250);
    if (mall && retail) factors.push(`${named(mall)} in ${formatDistance(mall.d)}.`);
    for (const kind of ['stadium', 'fair']) {
      const p = nearPoi(site, kind, kind === 'stadium' ? 1000 : 600);
      if (p) factors.push(`${named(p)} in ${formatDistance(p.d)} – an Spiel- bzw. Messetagen deutlich voller (Termine nicht berücksichtigt).`);
    }
    if (ctx.construction?.length) {
      const c = ctx.construction[0];
      addS(-0.04, `Straßenbaustelle${c.n ? ` (${c.n})` : ''} in ${formatDistance(c.d)} laut OpenStreetMap – Zufahrt evtl. erschwert`);
    }
  }
  if (site.maxHeight && site.maxHeight < 200) {
    addS(-0.02, `Niedrige Einfahrt (${(site.maxHeight / 100).toLocaleString('de-DE')} m) – für hohe Autos ungeeignet`);
  }

  const applied = clamp(structural, -0.15, 0.15);
  value += applied;
  if (applied !== structural) factors.push(`Lage- und Umgebungsfaktoren zusammen auf ${signed(applied)} begrenzt.`);

  // Ferien.
  const commuter = ['office', 'parkAndRide', 'university', 'station'];
  if (dayType === 0 && commuter.includes(category)) {
    const sh = currentState ? schoolHoliday(currentState, t) : undefined;
    if (sh) { value *= 0.8; factors.push(`${sh.name} – weniger Pendler: −20 %.`); }
    else if (sh === undefined && (md >= 1223 || md <= 106 || (md >= 730 && md <= 912))) {
      value *= 0.8; factors.push('Ferienzeit (ungefähr) – weniger Pendler: −20 %.');
    }
  }
  if (category === 'university' && ((md >= 210 && md <= 415) || (md >= 725 && md <= 1014))) {
    value *= 0.6;
    factors.push('Vorlesungsfreie Zeit (ungefähr): −40 %.');
  }

  // Saison und Veranstaltungen.
  if (retail && md >= 1125 && md <= 1223 && dayType !== 2 && t.hour >= 10 && t.hour <= 20) {
    add(dayType === 1 ? 0.08 : 0.04, 'Weihnachtsgeschäft');
  }
  let xmasEvent = false;
  for (const ev of EVENTS) {
    if (md < ev.start || md > ev.end || t.hour < ev.hours[0] || t.hour > ev.hours[1]) continue;
    const d = distanceMeters(site, ev.at);
    if (d >= ev.radius) continue;
    let boost = ev.boost * (1 - 0.5 * d / ev.radius);
    if (dayType !== 0) boost *= 1.4;
    if (ev.xmas) xmasEvent = true;
    add(boost, `${ev.name} (ungefähr ${period(ev)}) in ${formatDistance(d)}`);
  }
  if (!xmasEvent && category === 'shopping' && md >= 1125 && md <= 1223 && t.hour >= 16 && t.hour <= 21 && town?.kind !== 'village') {
    add(dayType !== 0 ? 0.05 : 0.03, 'Weihnachtsmarkt-Saison, abends (in den meisten Städten ca. 25.11.–23.12., angenommen)');
  }
  return { value, factors, category };
}

function makeEstimate(occupancy, capacity, closed, confidence, factors) {
  let freeSpaces = null;
  if (!closed && capacity) {
    const step = capacity >= 300 ? 10 : capacity >= 60 ? 5 : 1;
    freeSpaces = Math.max(Math.round(capacity * (1 - occupancy) / step) * step, 0);
  }
  const level = closed ? 'closed' : occupancy >= 0.9 ? 'high' : occupancy >= 0.7 ? 'medium' : 'low';
  return { occupancy, capacity, closed, confidence, factors, freeSpaces, level };
}

function estimate(site, date, all, liveAnomalies) {
  const cap = site.totalCapacity;
  const lower = site.name.toLowerCase();
  if (lower.includes('sanierung') || lower.includes('geschlossen')) {
    return makeEstimate(1, cap, true, 'gering', ['Laut Bezeichnung derzeit geschlossen bzw. in Sanierung.']);
  }
  if (isOpen(site.openingHours, date) === false) {
    return makeEstimate(1, cap, true, 'gering',
      [`Laut Öffnungszeiten jetzt geschlossen (${formatOpeningHours(site.openingHours).replace(/\n/g, '; ')}).`]);
  }

  let { value, factors, category } = baseline(site, date);
  let confidence = 'gering';

  // Parkhäuser mit Echtzeitdaten in der Nähe: weichen sie gerade vom Üblichen ab?
  const near = liveAnomalies
    .map((e) => ({ ...e, d: distanceMeters(e.site, site) }))
    .filter((e) => e.d < 800)
    .sort((a, b) => a.d - b.d);
  if (near.length) {
    const weights = near.map((e) => 1 / Math.max(e.d, 150));
    const anomaly = near.reduce((s, e, i) => s + e.anomaly * weights[i], 0) / weights.reduce((a, b) => a + b, 0);
    // Nachts stehen in Parkhäusern oft Dauerparker – Abweichungen dann nur schwach übertragen.
    const hour = berlinParts(date).hour;
    const night = hour < 7 || hour >= 22;
    const applied = (night ? 0.2 : 0.6) * clamp(anomaly, -0.2, 0.2);
    value += applied;
    confidence = night ? 'gering' : 'mittel';
    const names = near.slice(0, 3).map((e) => e.site.displayName).join(', ');
    factors.push(deviationText(anomaly, applied, `Parkhäuser mit Echtzeitdaten in der Nähe (${names})`) + (night ? ' Nachts schwächer gewichtet (Dauerparker).' : ''));
    const full = near.find((e) => e.d < 400 && (e.site.freeSpaces ?? 99) <= 10);
    if (full) {
      value += 0.06;
      factors.push(`${full.site.displayName} (${formatDistance(full.d)}) ist voll oder fast voll – Ausweichverkehr wahrscheinlich: +6 Prozentpunkte.`);
    }
  } else if (liveAnomalies.length >= 5) {
    const anomaly = liveAnomalies.reduce((s, e) => s + e.anomaly, 0) / liveAnomalies.length;
    const applied = 0.4 * clamp(anomaly, -0.2, 0.2);
    value += applied;
    factors.push(deviationText(anomaly, applied, 'Im Suchgebiet: Parkhäuser mit Echtzeitdaten'));
  } else {
    factors.push('Keine Parkhäuser mit Echtzeitdaten in der Nähe, an denen sich die Schätzung orientieren könnte.');
  }

  // Preis im Vergleich zur Umgebung.
  const price = hourlyPrice(site.feeDescription);
  if (site.hasFee === false && category !== 'parkAndRide') {
    value += 0.08;
    factors.push('Kostenlos – vermutlich stärker gefragt: +8 Prozentpunkte.');
  } else if (price != null) {
    const prices = all.filter((o) => o.id !== site.id && distanceMeters(o, site) < 700)
      .map((o) => hourlyPrice(o.feeDescription)).filter((p) => p != null).sort((a, b) => a - b);
    if (prices.length) {
      const median = prices[Math.floor(prices.length / 2)];
      const ratio = price / median;
      const compare = `${euro(price)} statt Ø ${euro(median)} pro Std. in der Umgebung`;
      if (ratio <= 0.85) { value += 0.07; factors.push(`Günstiger als Parkhäuser in der Nähe (${compare}) – vermutlich voller: +7 Prozentpunkte.`); }
      else if (ratio >= 1.15) { value -= 0.07; factors.push(`Teurer als Parkhäuser in der Nähe (${compare}) – vermutlich leerer: −7 Prozentpunkte.`); }
      else factors.push(`Preis ähnlich wie in der Umgebung (${compare}).`);
    } else factors.push(`Preis: ca. ${euro(price)} pro Stunde (keine Vergleichspreise in der Nähe).`);
  }

  if (site.capacityEstimated && cap) factors.push(`Kapazität unbekannt – aus Grundfläche und Etagen geschätzt: ca. ${cap} Plätze.`);
  else if (cap && cap < 100 && site.group !== 'street') factors.push(`Kleine Anlage (${cap} Plätze) – schon wenige Autos ändern die Belegung stark.`);
  if (!site.ctx) factors.push('Keine Umgebungsdaten aus OpenStreetMap verfügbar.');

  return makeEstimate(clamp(value, 0.03, 0.97), cap, false, confidence, factors);
}

/**
 * Schätzungen für alle Parkhäuser ohne aktuelle Echtzeitdaten, als Map id → Schätzung.
 * stateCode: Bundesland-Kürzel (z. B. „BW“) für Feiertage und Schulferien.
 */
export function estimateAll(sites, stateCode, date = new Date()) {
  currentState = stateCode || null;
  const liveAnomalies = sites
    .filter((s) => s.isLive && !s.isClosed && s.occupancy != null)
    .map((s) => ({ site: s, anomaly: s.occupancy - baseline(s, date).value }));
  const result = new Map();
  for (const s of sites) if (!s.isLive) result.set(s.id, estimate(s, date, sites, liveAnomalies));
  return result;
}
