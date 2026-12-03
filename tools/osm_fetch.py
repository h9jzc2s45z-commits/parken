#!/usr/bin/env python3
"""Lädt Parkmöglichkeiten und Umgebung für ganz Baden-Württemberg einmalig aus OpenStreetMap (Overpass).
Fortsetzbar: fertige Kacheln bleiben in RAW liegen. Danach: tools/build_data.sh"""
import json, os, sys, time, urllib.parse, urllib.request

URL = 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
RAW = sys.argv[1]
S, W, N, E = 47.5, 7.5, 49.8, 10.5
DLAT, DLON = 0.5, 0.75
AREA = 'area["ISO3166-2"="DE-BW"]->.a;'

def sep(n): return f'make sep name="{n}"; out;'

PARK = AREA + '''
%s nwr["amenity"="parking"]["parking"~"^(multi-storey|underground|rooftop)$"](area.a)(BB);out geom qt;
%s nwr["amenity"="parking"]["parking"!~"^(multi-storey|underground|rooftop)$"]["access"!~"^(private|no|permit|residents|employees|delivery|agricultural|forestry)$"](area.a)(BB);out tags bb qt;
%s node["amenity"="parking_entrance"]["access"!~"^(private|no|foot|permit|residents|employees|delivery)$"](area.a)(BB);out qt;
%s nwr["shop"~"^(supermarket|doityourself|furniture|hardware|garden_centre|electronics|chemist|discount|mall|department_store)$"]["name"](BB);out tags center qt;
''' % tuple(map(sep, ['parking', 'lots', 'entrances', 'markets']))
ENV = '''
%s node["shop"](BB);out skel qt;
%s node["amenity"~"^(restaurant|cafe|bar|pub|fast_food|biergarten|ice_cream)$"](BB);out skel qt;
%s (nwr["shop"~"^(mall|department_store)$"](BB);nwr["railway"="station"](BB);
nwr["amenity"~"^(hospital|university|college|theatre|cinema|arts_centre|townhall|marketplace|exhibition_centre|conference_centre|events_venue)$"](BB);
nwr["leisure"="stadium"](BB);nwr["tourism"~"^(attraction|museum|zoo|theme_park)$"](BB););out tags center qt;
%s way["highway"="construction"](BB);out tags center qt;
%s node["place"~"^(city|town|village)$"](BB);out qt;
''' % tuple(map(sep, ['shops', 'food', 'poi', 'construction', 'places']))

def fetch(q):
    data = urllib.parse.urlencode({'data': '[out:json][timeout:170];' + q}).encode()
    req = urllib.request.Request(URL, data, {'User-Agent': 'parken-bw-build/1.0'})
    with urllib.request.urlopen(req, timeout=200) as r: j = json.load(r)
    if 'error' in j.get('remark', ''): raise RuntimeError(j['remark'])
    return j['elements']

os.makedirs(RAW, exist_ok=True)
cells = []
lat = S
while lat < N - 1e-9:
    lon = W
    while lon < E - 1e-9:
        cells.append((lat, lon, min(lat + DLAT, N), min(lon + DLON, E))); lon += DLON
    lat += DLAT
for i, c in enumerate(cells):
    for kind, q in (('park', PARK), ('env', ENV)):
        out = f'{RAW}/{kind}_{i:02d}.json'
        if os.path.exists(out): continue
        for attempt in range(25):
            t = time.time()
            try: els = fetch(q.replace('BB', ','.join(f'{v:.3f}' for v in c)))
            except Exception as e:
                print(out[-12:], 'Versuch', attempt + 1, str(e)[:80], flush=True); time.sleep(min(15 * (attempt + 1), 90)); continue
            json.dump(els, open(out + '.tmp', 'w')); os.rename(out + '.tmp', out)
            print(f'{kind} {i+1}/{len(cells)}: {len(els)} in {time.time()-t:.0f}s', flush=True); time.sleep(3); break
        else: sys.exit(f'abgebrochen bei {out}')
print('fertig')
