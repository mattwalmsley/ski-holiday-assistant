"""One-off: builds assets/places.json (cities + airports) from Natural Earth (public domain).

    curl -O https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_airports.geojson
    curl -O https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson
    python3 scripts/build-places.py <dir with the two files> assets/places.json
"""
import json, sys, os

src, out = sys.argv[1], sys.argv[2]
EUROPE = (34, 72, -12, 45)  # lat min/max, lon min/max


def in_box(lat, lon, box):
    return box[0] <= lat <= box[1] and box[2] <= lon <= box[3]


cities = []
for f in json.load(open(os.path.join(src, "ne_10m_populated_places_simple.geojson")))["features"]:
    p = f["properties"]
    lat, lon, pop = p["latitude"], p["longitude"], p["pop_max"] or 0
    keep = p["adm0cap"] == 1 or pop >= (40000 if in_box(lat, lon, EUROPE) else 250000)
    if keep:
        cities.append([p["nameascii"] or p["name"], round(lat, 2), round(lon, 2), max(2, round(p["min_zoom"] or 6))])

airports = []
for f in json.load(open(os.path.join(src, "ne_10m_airports.geojson")))["features"]:
    p = f["properties"]
    if not p.get("iata_code"):
        continue
    lon, lat = f["geometry"]["coordinates"]
    t = p["type"] or ""
    z = 4 if "major" in t else 6 if "mid" in t else 8
    if z < 8 or in_box(lat, lon, (43, 49, 4, 17)):  # every airport in and around the Alps
        airports.append([p["iata_code"], p["name"], round(lat, 2), round(lon, 2), z])

json.dump({"cities": cities, "airports": airports}, open(out, "w"), separators=(",", ":"), ensure_ascii=False)
print(len(cities), "cities,", len(airports), "airports")
