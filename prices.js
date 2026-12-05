// Preise und Öffnungszeiten von den Websites der Betreiber und Städte, von Hand übertragen.
// Nur Angaben, die dort öffentlich stehen; keine Daten aus Parkopedia oder anderen Portalen.
// Abgleich mit den Parkmöglichkeiten über Lage und Name (data.js → applyPrices).
// Felder: n Name, lat/lon Lage, g 'g' Parkhaus/Tiefgarage oder 'l' Parkplatz, fee Gebühren,
// hours Öffnungszeiten, h Einfahrtshöhe in cm, note Hinweis, closed vorübergehend geschlossen, src Quelle.

export const PRICES_CHECKED = '2026-12-05';

const PBW = { label: 'PBW Parkraumgesellschaft Baden-Württemberg', url: 'https://www.pbw.de/parken?text=Stuttgart' };
const PSH = (id, ort = 'Stuttgart') => ({ label: 'Park Service Hüfner', url: `https://www.ps-huefner.de/standort.php?ort=${ort}&id=${id}` });
const APCOA = (slug) => ({ label: 'APCOA', url: `https://www.apcoa.de/en/park-once/locations/stuttgart/${slug}` });
const HEIMSCHUTZ = (slug) => ({ label: 'Stuttgarter Heimschutz', url: `https://www.stuttgarter-heimschutz.de/standorte/${slug}/` });
const CONTIPARK = (slug) => ({ label: 'Contipark', url: `https://www.contipark.de/de/parken/stuttgart/${slug}/` });
const SIFI = { label: 'Stadt Sindelfingen', url: 'https://www.sindelfingen.de/verkehr-mobilitaet/auto-fahren/parken' };

const ABEND_PBW = 'Abend (Mo–Sa 18–6 Uhr): max. 8,00 €; Sonn- und Feiertag: max. 8,00 €';

export const PRICES = [
  // ---------- Stuttgart: PBW ----------
  { n: 'Parkgarage Landtag', lat: 48.77892, lon: 9.18463, g: 'g', src: PBW, h: 204,
    fee: `1 Std.: 3,40 €; 24 Std.: max. 22,00 €; ${ABEND_PBW}`,
    hours: 'Parkgarage Mo–Fr 18–6 Uhr, Sa und So durchgehend; Parkplatz durchgehend' },
  { n: 'Parkgarage Landesbibliothek', lat: 48.77722, lon: 9.18432, g: 'g', src: PBW, h: 200,
    fee: `30 Min.: 1,60 €; 1 Std.: 3,20 €; jede weitere Std.: 3,20 €; 24 Std.: max. 20,00 €; ${ABEND_PBW}`, hours: 'durchgehend geöffnet' },
  { n: 'Parkgarage Staatsgalerie', lat: 48.78037, lon: 9.18642, g: 'g', src: PBW,
    fee: `1 Std.: 3,20 €; 24 Std.: max. 20,00 €; ${ABEND_PBW}`, hours: 'durchgehend geöffnet' },
  { n: 'Parkgarage Haus der Geschichte', lat: 48.77857, lon: 9.18542, g: 'g', src: PBW,
    fee: `1 Std.: 3,40 €; 24 Std.: max. 22,00 €; ${ABEND_PBW}`, hours: 'durchgehend geöffnet' },
  { n: 'Parkgarage Börsenplatz', lat: 48.78000, lon: 9.17566, g: 'g', src: PBW,
    fee: '1 Std.: 4,20 €; 24 Std.: max. 22,00 €; Abend (Mo–Sa 18–6 Uhr): 8,00 €; Sonn- und Feiertag: max. 8,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Parkgarage Kriegsberg', lat: 48.78448, lon: 9.17663, g: 'g', src: PBW,
    fee: '1 Std.: 2,80 €; 24 Std.: max. 16,00 €; 2 Tage 30,00 €, 3 Tage 42,00 €, 5 Tage 64,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Parkhaus Hofdiener', lat: 48.78004, lon: 9.17280, g: 'g', src: PBW,
    fee: '1 Std.: 3,50 €; 24 Std.: max. 20,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Parkgarage Tivoli', lat: 48.77992, lon: 9.16622, g: 'g', src: PBW,
    fee: `1 Std.: 3,00 €; 24 Std.: max. 19,00 €; ${ABEND_PBW}`, hours: 'durchgehend geöffnet' },
  { n: 'Parkgarage Neckartor', lat: 48.78683, lon: 9.19070, g: 'g', src: PBW, h: 200,
    fee: '1 Std.: 3,00 €; Tag: max. 20,00 €', hours: 'Mo–Fr 6–18 Uhr (nicht an Feiertagen)' },
  { n: 'Parkgarage Kunstakademie / Am Weißenhof', lat: 48.80115, lon: 9.17574, g: 'g', src: PBW, h: 190,
    fee: '1 Std.: 1,00 €; Tag: max. 7,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Parkgarage Kernerplatz', lat: 48.78465, lon: 9.18927, g: 'g', src: PBW, h: 200,
    fee: 'Nur für angemeldete Besucher der Ministerien: 1 Std.: 1,00 €; Tag: max. 7,50 €',
    hours: 'Mo–Fr 6:15–19:30 Uhr (nicht an Feiertagen)' },
  { n: 'Parkplatz Rotebühlhof', lat: 48.77383, lon: 9.16945, g: 'l', src: PBW,
    fee: '30 Min.: 1,80 €; 1 Std.: 3,60 €; jede weitere Std.: 3,20 €; 24 Std.: max. 20,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Parkplatz Keplerstraße', lat: 48.78159, lon: 9.17591, g: 'l', src: PBW,
    fee: `30 Min.: 1,90 €; 1 Std.: 3,80 €; jede weitere Std.: 3,80 €; 24 Std.: max. 20,00 €; ${ABEND_PBW}`, hours: 'durchgehend geöffnet' },
  { n: 'Parkplatz Haus der Wirtschaft', lat: 48.77835, lon: 9.17402, g: 'l', src: PBW,
    fee: `30 Min.: 1,90 €; 1 Std.: 3,80 €; jede weitere Std.: 3,80 €; 24 Std.: max. 20,00 €; ${ABEND_PBW}`, hours: 'durchgehend geöffnet' },
  { n: 'P+R Parkhaus Österfeld', lat: 48.73713, lon: 9.11327, g: 'g', src: PBW,
    fee: 'Kombiticket mit VVS-Fahrschein Zone 1, bis 24 Std.: 1 Person 10,20 €, 2–5 Personen 14,00 €; mit polygoCard und VVS-Abo Zone 1: Tag 2,50 €, 30 Tage 35,00 €',
    hours: 'durchgehend geöffnet' },

  // ---------- Stuttgart: Park Service Hüfner ----------
  { n: 'Parkhaus Steinstraße', lat: 48.77399, lon: 9.17655, g: 'g', src: PSH(194),
    fee: '1 Std.: 3,80 €; 24 Std.: max. 28,00 €; Nacht (21–6 Uhr): je Std. 3,80 €, max. 7,50 €', hours: 'durchgehend geöffnet',
    note: 'Einfahrtshöhe Parkhaus 2,10 m, Tiefgarage 1,90 m. Aufzug laut Betreiber derzeit außer Betrieb.' },
  { n: 'Parkhaus Rotebühlplatz', lat: 48.77579, lon: 9.16976, g: 'g', src: PSH(195), h: 190,
    fee: '1 Std.: 3,80 €; 24 Std.: max. 28,00 €; Nacht (21–6 Uhr): je Std. 3,80 €, max. 7,50 €', hours: 'durchgehend geöffnet' },
  { n: 'Parkhaus Züblin', lat: 48.77300, lon: 9.18141, g: 'g', src: PSH(175), h: 200,
    fee: '1 Std.: ab 3,80 €; 24 Std.: max. 30,00 €; Nacht (21–6 Uhr): max. 7,50 € – es gilt der bei der Einfahrt angezeigte Tarif',
    hours: 'durchgehend geöffnet' },
  { n: 'Tiefgarage Am Kursaal', lat: 48.80790, lon: 9.22295, g: 'g', src: PSH(193), h: 200,
    fee: '1 Std.: 1,40 €; Tag (0–24 Uhr): max. 11,00 €; Besucher SoleBad: pauschal 3,00 €',
    hours: 'Mo–So 6–23 Uhr, Ausfahrt jederzeit' },
  { n: 'Parkhaus Vaihinger Markt', lat: 48.73061, lon: 9.11034, g: 'g', src: PSH(199), h: 200,
    fee: '1 Std.: 2,00 €; ab der 4. Std. je 1,50 €; Tag: max. 14,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Parkhaus Sillenbucher Markt', lat: 48.73955, lon: 9.21893, g: 'g', src: PSH(122), h: 190,
    fee: '1 Std.: 2,00 €; Tag: max. 24,00 €', hours: 'Mo–So 7–23:30 Uhr, Ausfahrt nur zu den Öffnungszeiten' },

  // ---------- Stuttgart: weitere Betreiber ----------
  { n: 'Parkhaus Wilhelmsplatz', lat: 48.80239, lon: 9.21611, g: 'g', src: CONTIPARK('parkhaus-bahnhof-wilhelmsplatz-p1-3-stuttgart-bad-cannstatt'),
    fee: '1 Std.: 2,40 €; Tag: 14,00 €', hours: 'Mo–So 5–22 Uhr, Ausfahrt jederzeit' },
  { n: 'Tiefgarage Hauptbahnhof LBBW', lat: 48.78641, lon: 9.18117, g: 'g', src: CONTIPARK('tiefgarage-hauptbahnhof-lbbw-p1'), h: 200,
    fee: '30 Min.: 2,00 €; 1 Std.: 4,00 €; ab der 2. Std. stundenweise; Tag: 26,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Am Marienplatz', lat: 48.76384, lon: 9.16705, g: 'g', src: APCOA('am-marienplatz'), h: 190,
    fee: '1 Std.: 3,00 €; Tag: max. 19,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Südtor', lat: 48.76479, lon: 9.17031, g: 'g', src: APCOA('suedtor'), h: 200,
    fee: '1 Std.: 3,30 €; Tag: max. 25,00 €', hours: 'durchgehend geöffnet' },
  { n: 'SI-Centrum Tiefgarage P2', lat: 48.72495, lon: 9.16343, g: 'g', src: APCOA('si-centrum-tiefgarage-p2'), h: 200,
    fee: '30 Min.: 1,50 €; 1 Std.: 2,50 €; jede weitere Std.: 2,50 €; Tag: max. 18,00 €; Erlebnis-Pauschale 10,00 €; Kino bis 5 Std.: 3,50 €',
    hours: 'durchgehend geöffnet' },
  { n: 'Südwestbank', lat: 48.77001, lon: 9.15889, g: 'g', src: APCOA('suedwestbank'), h: 180, closed: true,
    fee: '1 Std.: 2,70 €; Tag: max. 19,00 €', note: 'Laut APCOA wegen Sanierung vorübergehend geschlossen.' },
  { n: 'P+R Albstraße', lat: 48.74591, lon: 9.16286, g: 'g', src: HEIMSCHUTZ('albstrasse'), h: 205,
    fee: 'Parkschein gilt als VVS-Tagesticket Zone 1 – 1 Person: bis 4 Std. 8,80 €, 4–24 Std. 10,20 €; bis 5 Personen: 11,20 € bzw. 14,00 €; Monat 48,00 € (nur mit VVS-Zeitticket)',
    hours: 'Mo–So 5–1 Uhr, Ein- und Ausfahrt laut Betreiber durchgehend möglich' },
  { n: 'P+R Albstraße', lat: 48.74629, lon: 9.16355, g: 'l', src: HEIMSCHUTZ('albstrasse'),
    fee: 'Parkschein gilt als VVS-Tagesticket Zone 1 – 1 Person: bis 4 Std. 8,80 €, 4–24 Std. 10,20 €; bis 5 Personen: 11,20 € bzw. 14,00 €; Monat 48,00 € (nur mit VVS-Zeitticket)' },
  { n: 'Tiefgarage Killesberghöhe', lat: 48.80108, lon: 9.17292, g: 'g', src: HEIMSCHUTZ('killesberghoehe'), h: 200,
    fee: '1 Std.: 2,80 €; 24 Std.: max. 16,00 €; Abend (Mo–Sa 19–7 Uhr): 6,00 €; Sonn- und Feiertag (max. 4 Std.): 8,00 €',
    hours: 'Mo–So 7–24 Uhr, Ausfahrt jederzeit' },
  { n: 'Tiefgarage Breuninger Park', lat: 48.77401, lon: 9.18138, g: 'g', src: HEIMSCHUTZ('breuninger-park'), h: 200,
    fee: '1 Std.: 4,00 €; 24 Std.: max. 29,00 €', hours: 'durchgehend geöffnet' },
  { n: 'Tiefgarage Moltke Areal', lat: 48.77580, lon: 9.15572, g: 'g', src: HEIMSCHUTZ('moltke-areal'), h: 190,
    fee: '30 Min.: 1,80 €; 1 Std.: 3,60 €; jede weitere Std.: 3,60 €; 24 Std.: max. 19,00 €',
    hours: 'Mo–Sa 7–22 Uhr, Sonn- und Feiertag geschlossen, Ausfahrt jederzeit' },
  { n: 'Milaneo', lat: 48.79141, lon: 9.18401, g: 'g', src: { label: 'Milaneo', url: 'https://www.milaneo.com/service/anfahrt-parken/parken/' }, h: 190,
    fee: '1 Std.: 3,00 €', hours: 'Mo–Sa 7:30–21:30 Uhr (Einfahrt bis 20:30 Uhr), Sonn- und Feiertag geschlossen' },

  // ---------- Sindelfingen ----------
  { n: 'Am Feger', lat: 48.70613, lon: 9.00125, g: 'g', src: PSH(55, 'Sindelfingen'), h: 200,
    fee: '1 Std.: 1,00 €; Tag: max. 8,00 €', hours: 'Mo–Sa 5:30–22:30 Uhr, So 6–21 Uhr, Ausfahrt jederzeit', note: 'Nur Barzahlung.' },
  { n: 'Tiefgarage Stadthalle', lat: 48.70943, lon: 9.01017, g: 'g', src: SIFI,
    fee: 'Mo–Fr: 30 Min.: 0,50 €; 7–18 Uhr max. 4,50 €; 18–24 Uhr max. 2,00 € · Sa und So: je Std. 0,50 €; 7–18 Uhr max. 1,50 €; 18–24 Uhr max. 2,00 €' },
  { n: 'Parkplatz Floschenstadion', lat: 48.71026, lon: 8.99506, g: 'l', src: SIFI,
    fee: '30 Min.: 0,20 €; 8–18 Uhr max. 1,50 €; Monat 15,00 €' },
];
