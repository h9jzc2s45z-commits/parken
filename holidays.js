// Feiertage je Bundesland (berechnet) und Schulferien (OpenHolidays API, zwischengespeichert).

import { cache } from './geo.js';

export const STATE_CODES = {
  'Baden-Württemberg': 'BW', Bayern: 'BY', Berlin: 'BE', Brandenburg: 'BB', Bremen: 'HB', Hamburg: 'HH',
  Hessen: 'HE', 'Mecklenburg-Vorpommern': 'MV', Niedersachsen: 'NI', 'Nordrhein-Westfalen': 'NW',
  'Rheinland-Pfalz': 'RP', Saarland: 'SL', Sachsen: 'SN', 'Sachsen-Anhalt': 'ST', 'Schleswig-Holstein': 'SH',
  'Thüringen': 'TH',
};

export const stateCode = (name) => STATE_CODES[name] || null;

function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return { month: Math.floor(n / 31), day: (n % 31) + 1 };
}

const FIXED = {
  '1-1': ['Neujahr'],
  '1-6': ['Heilige Drei Könige', ['BW', 'BY', 'ST']],
  '3-8': ['Internationaler Frauentag', ['BE', 'MV']],
  '5-1': ['Tag der Arbeit'],
  '8-15': ['Mariä Himmelfahrt', ['SL', 'BY']],
  '9-20': ['Weltkindertag', ['TH']],
  '10-3': ['Tag der Deutschen Einheit'],
  '10-31': ['Reformationstag', ['BB', 'HB', 'HH', 'MV', 'NI', 'SN', 'ST', 'SH', 'TH']],
  '11-1': ['Allerheiligen', ['BW', 'BY', 'NW', 'RP', 'SL']],
  '12-25': ['1. Weihnachtstag'],
  '12-26': ['2. Weihnachtstag'],
};
const MOVABLE = {
  '-2': ['Karfreitag'], 1: ['Ostermontag'], 39: ['Christi Himmelfahrt'], 50: ['Pfingstmontag'],
  60: ['Fronleichnam', ['BW', 'BY', 'HE', 'NW', 'RP', 'SL']],
};

/** Gesetzlicher Feiertag im Bundesland (ohne Land: nur bundesweite), sonst null. */
export function holidayName({ year, month, day }, st) {
  const applies = (entry) => entry && (!entry[1] || (st && entry[1].includes(st)));
  const fixed = FIXED[`${month}-${day}`];
  if (applies(fixed)) return fixed[0];
  const e = easterSunday(year);
  const offset = (Date.UTC(year, month - 1, day) - Date.UTC(year, e.month - 1, e.day)) / 86400000;
  const movable = MOVABLE[offset];
  if (applies(movable)) return movable[0];
  if (st === 'SN' && month === 11) {
    const wd = new Date(Date.UTC(year, 10, 23)).getUTCDay();
    if (day === 23 - (((wd - 3 + 7) % 7) || 7)) return 'Buß- und Bettag';
  }
  return null;
}

// ---------- Schulferien ----------

const loaded = new Map();

/** Lädt die Schulferien eines Bundeslands (einmal pro Woche). */
export async function loadSchoolHolidays(st) {
  if (!st || loaded.has(st)) return;
  const key = `ferien:v1:${st}`;
  let list = cache.get(key, 7 * 86400000);
  if (!list) {
    const y = new Date().getFullYear();
    const url = `https://openholidaysapi.org/SchoolHolidays?countryIsoCode=DE&subdivisionCode=DE-${st}` +
      `&languageIsoCode=DE&validFrom=${y - 1}-12-01&validTo=${y + 1}-01-31`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    list = (await res.json()).map((h) => ({
      start: h.startDate, end: h.endDate,
      name: (h.name || []).find((n) => n.language === 'DE')?.text || h.name?.[0]?.text || 'Schulferien',
    }));
    cache.set(key, list, 'ferien:', 4);
  }
  loaded.set(st, list);
}

/** { name } in den Ferien, null außerhalb, undefined wenn unbekannt (nicht geladen). */
export function schoolHoliday(st, { year, month, day }) {
  const list = loaded.get(st);
  if (!list) return undefined;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return list.find((h) => iso >= h.start && iso <= h.end) || null;
}

export const schoolHolidaysLoaded = (st) => loaded.has(st);
