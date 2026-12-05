// Preise und Öffnungszeiten von den Websites der Betreiber und Städte, von Hand übertragen.
// Nur Angaben, die dort öffentlich stehen; keine Daten aus Parkopedia oder anderen Portalen.
// Abgleich mit den Parkmöglichkeiten über Lage und Name (data.js → applyPrices).
// Felder: n Name, lat/lon Lage, g 'g' Parkhaus/Tiefgarage oder 'l' Parkplatz, fee Gebühren,
// hours Öffnungszeiten, h Einfahrtshöhe in cm, note Hinweis, closed vorübergehend geschlossen, src Quelle.

export const PRICES_CHECKED = '2026-12-05';

const PBW = { label: 'PBW Parkraumgesellschaft Baden-Württemberg', url: 'https://www.pbw.de/parken?text=Stuttgart' };
const PSH = (id, ort = 'Stuttgart') => ({ label: 'Park Service Hüfner', url: `https://www.ps-huefner.de/standort.php?ort=${encodeURIComponent(ort)}${id ? `&id=${id}` : ''}` });
const APCOA = (slug) => ({ label: 'APCOA', url: `https://www.apcoa.de/en/park-once/locations/stuttgart/${slug}` });
const HEIMSCHUTZ = (slug) => ({ label: 'Stuttgarter Heimschutz', url: `https://www.stuttgarter-heimschutz.de/standorte/${slug}/` });
const CONTIPARK = (slug) => ({ label: 'Contipark', url: `https://www.contipark.de/de/parken/stuttgart/${slug}/` });
const SIFI = { label: 'Stadt Sindelfingen', url: 'https://www.sindelfingen.de/verkehr-mobilitaet/auto-fahren/parken' };

const DUR = 'durchgehend geöffnet';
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

  // ---------- Weitere Städte: Park Service Hüfner ----------
  // Backnang
  { n: 'Parkhaus Graben', lat: 48.94750, lon: 9.42903, g: 'g', src: PSH(157, 'Backnang'), h: 190,
    fee: '30 Min.: 1,00 €; 1 Std.: 2,00 €; 2 Std.: 4,00 €; jede weitere Std.: 1,00 €; Tag: max. 10,00 €', hours: 'Mo–Sa 7–21 Uhr, So geschlossen, Ausfahrt nur zu den Öffnungszeiten' },
  { n: 'Parkhaus Adenauerplatz', lat: 48.94440, lon: 9.43293, g: 'g', src: PSH(179, 'Backnang'), h: 200,
    fee: '30 Min.: 1,00 €; 1 Std.: 2,00 €; ab der 3. Std. je Std. 1,00 €; Nacht (20–7 Uhr): 30 Min. 0,50 €, je 2 Std. 1,50 €, max. 3,00 €; Tag: max. 10,00 €', hours: DUR },
  { n: 'Parkhaus Stadtmitte', lat: 48.94705, lon: 9.42793, g: 'g', src: PSH(180, 'Backnang'), h: 190,
    fee: '30 Min.: 1,00 €; 1 Std.: 2,00 €; ab der 3. Std. je Std. 1,00 €; Nacht (20–7 Uhr): 30 Min. 0,50 €, je 2 Std. 1,50 €, max. 3,00 €; Tag: max. 10,00 €', hours: DUR, note: 'Nachtzugang Grabenstraße 5.' },
  // Bad Rappenau
  { n: 'Parkplatz 2.1 RappSoDie', lat: 49.23758, lon: 9.10896, g: 'l', src: PSH(null, 'Bad Rappenau'),
    fee: '1 Std.: 0,50 € (je angefangene Std.); Tag: max. 8,00 €; Besucher des Solebads RappSoDie parken kostenlos (Ticket an der Kasse entwerten lassen)', hours: DUR },
  // Bad Urach
  { n: 'Parkhaus Innenstadt', lat: 48.49403, lon: 9.39869, g: 'g', src: PSH(null, 'Bad Urach'), h: 200,
    fee: '8–19 Uhr: 1 Std.: 1,00 € (je angefangene Std.); Nacht (19–8 Uhr): pauschal 2,00 €; Tag: max. 6,00 €', hours: 'Mo–Fr 7–21 Uhr, Sa und So 8–21 Uhr, Ausfahrt jederzeit', note: 'Einfahrt über die Gebrüder-Gross-Straße. Aufzug laut Betreiber derzeit außer Betrieb.' },
  // Esslingen
  { n: 'Parkhaus Hengstenberg-Areal', lat: 48.74178, lon: 9.28920, g: 'g', src: PSH(182, 'Esslingen'), h: 205,
    fee: '20 Min.: 0,50 €; 1 Std.: 1,50 €; jede weitere Std.: 1,00 €; Abend (18–22 Uhr): max. 3,00 €; Nacht (22–7 Uhr): max. 2,00 €; Tag: max. 10,00 €', hours: DUR },
  { n: 'Parkhaus Pliensauturm', lat: 48.73744, lon: 9.30638, g: 'g', src: PSH(202, 'Esslingen'), h: 205,
    fee: '7–20 Uhr: je angefangene 12 Min. 0,50 € (1 Std.: 2,50 €); Nacht (20–7 Uhr): max. 5,00 €; Tag: max. 15,00 €', hours: DUR },
  // Kornwestheim
  { n: 'Tiefgarage Bahnhofsplatz', lat: 48.86301, lon: 9.18148, g: 'g', src: PSH(null, 'Kornwestheim'), h: 210,
    fee: '1 Std.: 1,50 € (je angefangene Std.); Nacht (19–6 Uhr): max. 4,00 €; Tag: max. 12,00 €', hours: DUR },
  // Lahr
  { n: 'Parkhaus Alleestraße / Kino', lat: 48.34035, lon: 7.87446, g: 'g', src: PSH(166, 'Lahr'), h: 210,
    fee: 'Mo–Sa 6–19 Uhr: 20 Min. frei; 1 Std.: 1,50 €; 2 Std.: 3,00 €; jede weitere Std.: 1,00 €; ab 19 Uhr (Mo–So): je angefangene 2 Std. 1,00 €; Tag: max. 10,00 €', hours: DUR },
  { n: 'Parkhaus Marktplatz', lat: 48.34055, lon: 7.87188, g: 'g', src: PSH(167, 'Lahr'), h: 210,
    fee: 'bis 2 Std. je angefangene 15 Min. 0,50 € (1 Std.: 2,00 €); ab der 3. Std. je Std. 1,00 €; Tag: max. 10,00 €', hours: 'Mo–Sa 6:30–23 Uhr, So 10–23 Uhr, Ausfahrt jederzeit' },
  { n: 'Parkhaus Sparkasse / Walpotenhaus', lat: 48.34020, lon: 7.87081, g: 'g', src: PSH(94, 'Lahr'), h: 200,
    fee: '20 Min. frei; 1 Std.: 1,50 €; 2 Std.: 3,00 €; jede weitere Std.: 1,00 €; Tag: max. 8,00 €', hours: 'Mo–Sa 7–20 Uhr, So geschlossen, Ausfahrt nur zu den Öffnungszeiten' },
  // Nürtingen
  { n: 'Parkhaus Stadtmitte / Stadthalle', lat: 48.62814, lon: 9.33973, g: 'g', src: PSH(null, 'Nürtingen'), h: 200,
    fee: '7–19 Uhr: 30 Min.: 1,00 €; 1 Std.: 2,00 €; jede weitere 30 Min.: 1,00 €; Nacht (19–7 Uhr): max. 3,50 € (Kulturtarif, nach der Einfahrt am Kassenautomaten vorauszahlbar); Tag: max. 10,00 €', hours: DUR },
  // Pforzheim
  { n: 'Parkhaus Bertha-Benz-Halle', lat: 48.89327, lon: 8.69839, g: 'g', src: PSH(107, 'Pforzheim'), h: 200,
    fee: 'Mo–Sa 6–19 Uhr: 30 Min. frei; 1 Std.: 0,80 €; bis 2 Std. je angefangene 15 Min. 0,40 €; danach je Std. 1,60 €; Nacht (Mo–Sa 19–6 Uhr): max. 2,50 €; Sonn- und Feiertag: pauschal 2,50 €; Tag: max. 12,00 €', hours: 'Mo–Fr 6–24 Uhr, Sa und So 8–24 Uhr, Ausfahrt jederzeit', note: 'Nachtzugang Ecke Kiehnlestraße/Poststraße.' },
  { n: 'Parkhaus Stadttheater', lat: 48.88954, lon: 8.70094, g: 'g', src: PSH(71, 'Pforzheim'), h: 200,
    fee: 'Mo–Sa 6–19 Uhr: 30 Min. frei; 1 Std.: 2,00 €; 2 Std.: 4,00 €; jede weitere Std.: 2,00 €; Nacht (19–6 Uhr): max. 3,00 €; Sonn- und Feiertag: max. 3,00 €; Tag: max. 15,00 €', hours: DUR, note: 'Nachttarif ab Einfahrt 18 Uhr an Kasse 7 und 8 vorauszahlbar; zwischen 18 und 19 Uhr gilt der Tagtarif.' },
  { n: 'Parkhaus am Bahnhof', lat: 48.89301, lon: 8.70548, g: 'g', src: PSH(73, 'Pforzheim'), h: 210,
    fee: '6–19 Uhr: 30 Min.: 0,90 €; 1 Std.: 1,80 €; jede weitere Std.: 1,80 €; Nacht (19–6 Uhr): max. 1,50 €; Sonn- und Feiertag: max. 1,50 €; Tag: max. 10,00 €', hours: DUR },
  { n: 'Parkhaus Alfons-Kern-Schule', lat: 48.89074, lon: 8.70572, g: 'g', src: PSH(74, 'Pforzheim'), h: 200,
    fee: '6–19 Uhr: 30 Min.: 0,90 €; 1 Std.: 1,80 €; jede weitere Std.: 1,80 €; Nacht (19–6 Uhr): max. 1,50 €; Sonn- und Feiertag: max. 3,00 €; Tag: max. 10,00 €', hours: 'Mo–So 7–22 Uhr, Ausfahrt jederzeit' },
  { n: 'Parkhaus Marktplatz', lat: 48.89036, lon: 8.70167, g: 'g', src: PSH(91, 'Pforzheim'), h: 200,
    fee: 'Mo–Sa 6–19 Uhr: 30 Min. frei; 1 Std.: 2,00 €; 2 Std.: 4,00 €; jede weitere Std.: 2,00 €; Nacht (19–6 Uhr): max. 3,00 €; Sonn- und Feiertag: max. 3,00 €; Tag: max. 15,00 €', hours: DUR },
  // Ravensburg
  { n: 'Parkhaus Frauentor', lat: 47.78491, lon: 9.61566, g: 'g', src: PSH(null, 'Ravensburg'), h: 200,
    fee: '1. bis 3. Std. je angefangene 30 Min. 1,00 € (1 Std.: 2,00 €); ab der 4. Std. je Std. 2,00 €; Nacht (20–6 Uhr): je angefangene 2 Std. 2,00 €; Tag: max. 15,00 €', hours: DUR },
  // Reutlingen
  { n: 'Parkhaus Am Bahnhof', lat: 48.49628, lon: 9.20850, g: 'g', src: PSH(143, 'Reutlingen'), h: 200,
    fee: '15 Min.: 0,50 €; 1 Std.: 2,00 €; jede weitere 30 Min.: 1,00 €; Tag: max. 12,00 €', hours: DUR },
  { n: 'Parkhaus Stadtmitte', lat: 48.49209, lon: 9.21391, g: 'g', src: PSH(145, 'Reutlingen'), h: 200,
    fee: '15 Min.: 0,50 €; 1 Std.: 2,00 €; jede weitere Std.: 2,00 €; Tag: max. 12,00 €', hours: DUR },
  // Schwäbisch Gmünd
  { n: 'Parkdeck Rems', lat: 48.80332, lon: 9.80040, g: 'l', src: PSH(184, 'Schwäbisch Gmünd'),
    fee: '6–19 Uhr: 30 Min. frei; 1 Std.: 1,00 €; jede weitere 30 Min.: 0,50 €; Nacht (19–6 Uhr): pauschal 2,00 €; Tag: max. 7,00 €', hours: DUR, note: 'Zugang laut Betreiber nur 7–20 Uhr. 58 Plätze in der Tiefgarage, dort nicht barrierefrei und ohne Aufzug.' },
  { n: 'Fehrle-Parkhaus', lat: 48.80137, lon: 9.79037, g: 'g', src: PSH(185, 'Schwäbisch Gmünd'), h: 200,
    fee: '6–19 Uhr: 30 Min. frei; 1 Std.: 1,00 €; jede weitere 30 Min.: 0,50 €; Nacht (19–6 Uhr): pauschal 2,00 €; Tag: max. 7,00 €', hours: DUR },
  // Tuttlingen
  { n: 'Parkhaus Innenstadt', lat: 47.98271, lon: 8.81822, g: 'g', src: PSH(159, 'Tuttlingen'), h: 210,
    fee: '7–20 Uhr: je angefangene 20 Min. 0,50 € (1 Std.: 1,50 €); ab der 3. Std. je Std. 1,00 €, max. 10,00 €; Nacht (20–7 Uhr): pauschal 3,00 €; 24 Std.: max. 13,00 €', hours: DUR, note: '10 E-Ladepunkte auf der Einfahrtsebene.' },
  { n: 'Parkhaus Stadthalle', lat: 47.98619, lon: 8.82472, g: 'g', src: PSH(164, 'Tuttlingen'), h: 210,
    fee: '6–18 Uhr: je angefangene 20 Min. 0,50 € (1 Std.: 1,50 €); ab der 3. Std. je Std. 1,00 €, max. 10,00 €; Nacht (18–6 Uhr): pauschal 4,00 €; 24 Std.: max. 14,00 €', hours: DUR },
  { n: 'Parkhaus Zentrum / Rathaus (am Seltenbach)', lat: 47.98545, lon: 8.82108, g: 'g', src: PSH(51, 'Tuttlingen'), h: 200,
    fee: '7–20 Uhr: 30 Min.: 0,50 €; 1 Std.: 1,00 €; max. 6,00 €; Nacht (20–7 Uhr): je Std. 0,50 €, max. 3,00 €; 24 Std.: max. 7,00 €', hours: DUR },
  // Villingen-Schwenningen
  { n: 'Parkhaus Neue Tonhalle', lat: 48.05486, lon: 8.46245, g: 'g', src: PSH(135, 'Villingen-Schwenningen'), h: 200,
    fee: '6–18 Uhr: 30 Min.: 1,00 €; 1 Std.: 2,00 €; jede weitere Std.: 2,00 €; Nacht (18–6 Uhr): je Std. 2,00 €, max. 6,00 €; Kulturtarif (Mo–Sa ab 18 Uhr, So ab 16 Uhr): 4,00 €; Tag: max. 12,00 €', hours: DUR },
  { n: 'Parkhaus Theater am Ring', lat: 48.05849, lon: 8.45603, g: 'g', src: PSH(136, 'Villingen-Schwenningen'), h: 215,
    fee: '6–18 Uhr: 30 Min.: 1,00 €; 1 Std.: 2,00 €; jede weitere Std.: 2,00 €; Nacht (18–6 Uhr): je Std. 2,00 €, max. 6,00 €; Kulturtarif (Mo–Sa ab 18 Uhr, So ab 16 Uhr): 4,00 €; Tag: max. 12,00 €', hours: DUR },
  { n: 'Parkplatz Neckarhalle', lat: 48.05988, lon: 8.53777, g: 'l', src: PSH(171, 'Villingen-Schwenningen'),
    fee: '6–15 Uhr: pauschal 2,00 €; 15–17 Uhr: 2,00 € für jede angefangene Stunde; 17–6 Uhr: pauschal 4,00 €', hours: DUR },
  { n: 'Parkhaus Am Klinikum', lat: 48.06436, lon: 8.49973, g: 'g', src: PSH(187, 'Villingen-Schwenningen'), h: 200,
    fee: '6–19 Uhr: 20 Min. frei; 1 Std.: 1,80 €; jede weitere Std.: 1,80 €, max. 9,00 €; Nacht (19–6 Uhr): je Std. 1,50 €, max. 4,50 €; 24 Std.: max. 13,50 €', hours: DUR },
  { n: 'Parkhaus Inselhof', lat: 48.06188, lon: 8.46100, g: 'g', src: PSH(197, 'Villingen-Schwenningen'), h: 210,
    fee: '6–18 Uhr: 30 Min.: 1,10 €; 1 Std.: 2,20 €; jede weitere Std.: 2,20 €, max. 11,00 €; Nacht (18–6 Uhr): je Std. 2,20 €, max. 6,50 €; 24 Std.: max. 15,00 €', hours: DUR },
];
