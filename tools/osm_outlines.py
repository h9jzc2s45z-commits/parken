#!/usr/bin/env python3
"""Holt die genauen Umrisse größerer Parkplätze ohne Kapazitätsangabe nach (nach osm_fetch.py).
Das umschließende Rechteck allein überschätzt schräge und gebogene Flächen stark."""
import json, glob, math, os, sys, time, urllib.parse, urllib.request
URL = 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
RAW = sys.argv[1]
OUT = f'{RAW}/outlines.json'
need = set()
for f in glob.glob(f'{RAW}/park_*.json'):
    for e in json.load(open(f)):
        b = e.get('bounds')
        if e['type'] != 'way' or not b or 'geometry' in e or e['tags'].get('capacity', '').isdigit() or e['tags'].get('amenity') != 'parking': continue
        area = 0.7 * (b['maxlon'] - b['minlon']) * 111320 * math.cos(math.radians(b['minlat'])) * (b['maxlat'] - b['minlat']) * 110540
        if area > 700: need.add(e['id'])
done = json.load(open(OUT)) if os.path.exists(OUT) else {}
todo = sorted(i for i in need if str(i) not in done)
print(len(need), 'Umrisse nötig,', len(todo), 'offen', flush=True)
for k in range(0, len(todo), 3000):
    ids = todo[k:k + 3000]
    data = urllib.parse.urlencode({'data': f'[out:json][timeout:120];way(id:{",".join(map(str, ids))});out ids geom;'}).encode()
    for attempt in range(25):
        try:
            with urllib.request.urlopen(urllib.request.Request(URL, data, {'User-Agent': 'parken-bw-build/1.0'}), timeout=150) as r: els = json.load(r)['elements']
            break
        except Exception as ex: print('Versuch', attempt + 1, str(ex)[:80], flush=True); time.sleep(min(15 * (attempt + 1), 90))
    else: sys.exit('abgebrochen')
    for e in els:
        g = e['geometry']; kx = 111320 * math.cos(math.radians(g[0]['lat']))
        closed = g[0] == g[-1]
        a = abs(sum(p['lon'] * kx * q['lat'] * 110540 - q['lon'] * kx * p['lat'] * 110540 for p, q in zip([{'lat': x['lat'] - g[0]['lat'], 'lon': x['lon'] - g[0]['lon']} for x in g], [{'lat': x['lat'] - g[0]['lat'], 'lon': x['lon'] - g[0]['lon']} for x in g[1:]]))) / 2
        done[str(e['id'])] = round(a) if closed else 0
    json.dump(done, open(OUT, 'w')); print(len(done), 'fertig', flush=True); time.sleep(3)
