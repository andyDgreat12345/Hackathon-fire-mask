"""Rasterize a clipped GBA polygon extract in the original Floor Lab bounds."""
import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

parser = argparse.ArgumentParser()
parser.add_argument('--lab', required=True, type=Path)
parser.add_argument('--source', required=True, nargs='+', type=Path)
parser.add_argument('--output', default=Path('public/shenzhen'), type=Path)
args = parser.parse_args()
sys.path.insert(0, str(args.lab))
from floorlab.map_import import to_wgs84

west, south, east, north = (114.045, 22.525, 114.075, 22.555)
features = {}
for path in args.source:
    for line in path.open(encoding='utf8', errors='replace'):
        if not line.startswith('{ "type": "Feature",'):
            continue
        try:
            source = json.loads(line.rstrip().rstrip(','))
        except json.JSONDecodeError:
            continue  # A range can end partway through a line.
        if source['geometry']['type'] != 'Polygon':
            continue
        outer, *holes = [[to_wgs84(*point) for point in ring] for ring in source['geometry']['coordinates']]
        xs, ys = zip(*outer)
        if max(xs) < west or min(xs) > east or max(ys) < south or min(ys) > north:
            continue
        props = source['properties']
        key = (props['source'], str(props['id']), props['region'])
        rings = [[[round(x,7),round(y,7)] for x,y in ring] for ring in [outer,*holes]]
        features[key] = dict(type='Feature', properties=dict(source=key[0], id=key[1], region=key[2]),
                             geometry=dict(type='Polygon', coordinates=rings))
assert features
ordered = [features[k] for k in sorted(features)]
result = dict(type='FeatureCollection', bbox=[west,south,east,north], features=ordered)
args.output.mkdir(parents=True, exist_ok=True)
(args.output/'futian-footprints.geojson').write_text(json.dumps(result,separators=(',',':'))+'\n')
width, height = 1500, 1500
image = Image.new('RGB',(width,height),'#e7eee5')
draw = ImageDraw.Draw(image)
for i in range(1,8):
    draw.line((i*width//8,0,i*width//8,height),fill='#dce5db',width=2)
    draw.line((0,i*height//8,width,i*height//8),fill='#dce5db',width=2)

def pixel(lon,lat):
    return ((lon-west)/(east-west)*width, (north-lat)/(north-south)*height)

palette = ('#849b89','#9bad9c','#a9baad','#91a99a')
for feature in ordered:
    ring, *holes = feature['geometry']['coordinates']
    color = palette[sum(map(ord,feature['properties']['id'])) % len(palette)]
    draw.polygon([pixel(*v) for v in ring], fill=color, outline='#728c7a')
    for hole in holes:
        draw.polygon([pixel(*v) for v in hole], fill='#e7eee5')
image.save(args.output/'futian-map.webp', 'WEBP', quality=88, method=6)
print(f'Saved {len(ordered)} footprints')
