// Kleine Geo-Hilfen, von allen Modulen genutzt.

export const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** Entfernung in Metern (Haversine). */
export function distanceMeters(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Fläche eines geschlossenen Polygons [{lat, lon}, …] in m² (lokale Projektion, für Gebäudegrößen genau genug). */
export function polygonArea(points) {
  if (!points || points.length < 4) return 0;
  const lat0 = points[0].lat * Math.PI / 180;
  const kx = 111320 * Math.cos(lat0), ky = 110540;
  let sum = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    sum += (a.lon * kx) * (b.lat * ky) - (b.lon * kx) * (a.lat * ky);
  }
  return Math.abs(sum) / 2;
}

/** Räumlicher Index (Raster), um Nachbarn schnell zu finden statt alle Paare zu vergleichen. */
export function gridIndex(points, cellMeters = 250) {
  const cy = cellMeters / 111000;
  const cells = new Map();
  let cx = null;
  const cellOf = (p) => {
    cx ??= cellMeters / (111000 * Math.cos(p.lat * Math.PI / 180));
    return [Math.floor(p.lat / cy), Math.floor(p.lon / cx)];
  };
  const add = (p) => {
    const [a, b] = cellOf(p);
    const k = `${a}:${b}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(p);
  };
  points.forEach(add);
  return {
    add,
    /** Alle Punkte im Umkreis von r Metern um p. */
    near(p, r) {
      if (!cells.size && cx == null) return [];
      const [a, b] = cellOf(p);
      const n = Math.ceil(r / cellMeters);
      const out = [];
      for (let i = a - n; i <= a + n; i++) {
        for (let j = b - n; j <= b + n; j++) {
          for (const q of cells.get(`${i}:${j}`) || []) if (distanceMeters(p, q) <= r) out.push(q);
        }
      }
      return out;
    },
  };
}

/** Kleiner Zwischenspeicher in localStorage mit Ablaufzeit und Obergrenze je Präfix. */
export const cache = {
  get(key, maxAgeMs) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const { t, v } = JSON.parse(raw);
      return Date.now() - t < maxAgeMs ? v : null;
    } catch { return null; }
  },
  set(key, value, prefix, maxEntries = 8) {
    const aged = () => Object.keys(localStorage).filter((k) => k !== key && /^(osm|street|ferien):/.test(k))
      .map((k) => { try { return [k, JSON.parse(localStorage.getItem(k)).t, k.startsWith(prefix)]; } catch { return [k, 0, true]; } })
      .sort((a, b) => a[1] - b[1]);
    try {
      if (prefix) {
        const own = aged().filter((x) => x[2]);
        while (own.length >= maxEntries) localStorage.removeItem(own.shift()[0]);
      }
      const text = JSON.stringify({ t: Date.now(), v: value });
      // Speicher voll: älteste zwischengespeicherte Orte löschen und erneut versuchen.
      for (let i = 0; i < 10; i++) {
        try { localStorage.setItem(key, text); return; } catch {
          const oldest = aged()[0];
          if (!oldest) return;
          localStorage.removeItem(oldest[0]);
        }
      }
    } catch { /* blockiert: ohne Zwischenspeicher weiter */ }
  },
};
