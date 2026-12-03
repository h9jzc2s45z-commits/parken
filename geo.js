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
    try {
      if (prefix) {
        const keys = Object.keys(localStorage).filter((k) => k.startsWith(prefix) && k !== key);
        const aged = keys.map((k) => { try { return [k, JSON.parse(localStorage.getItem(k)).t]; } catch { return [k, 0]; } })
          .sort((a, b) => a[1] - b[1]);
        while (aged.length >= maxEntries) localStorage.removeItem(aged.shift()[0]);
      }
      localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: value }));
    } catch { /* voll oder blockiert: ohne Zwischenspeicher weiter */ }
  },
};
