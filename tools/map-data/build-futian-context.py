"""Compile OpenStreetMap map-API JSON windows to a clipped Futian basemap.

Usage: python build-futian-context.py BOUNDARY_OSM OUTPUT_DIR TILE_DIR [TILE_DIR...]
Requires Shapely. Tile files are named west_south_east_north.json.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
from xml.etree import ElementTree as ET

from shapely import make_valid
from shapely.geometry import LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import polygonize, unary_union

BOUNDARY_ID = 5664191
ORIGIN = (114.06, 22.54)
LONGITUDE_METRES = 111320 * math.cos(math.radians(ORIGIN[1]))
ROAD_CLASSES = {
    'motorway': 'arterial', 'trunk': 'arterial', 'primary': 'arterial', 'secondary': 'arterial',
    'motorway_link': 'street', 'trunk_link': 'street', 'primary_link': 'street', 'secondary_link': 'street',
    **dict.fromkeys(('tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service', 'road'), 'street'),
    **dict.fromkeys(('pedestrian', 'footway', 'path', 'cycleway', 'track', 'bridleway', 'corridor'), 'path'),
    'steps': 'steps',
}
FACILITIES = {
    **dict.fromkeys(('hospital', 'clinic', 'doctors'), 'medical'),
    **dict.fromkeys(('library', 'community_centre', 'townhall', 'arts_centre', 'theatre', 'museum'), 'civic'),
    **dict.fromkeys(('toilets', 'drinking_water'), 'services'),
}
WAY_TAGS = ('highway', 'footway', 'surface', 'bridge', 'tunnel', 'layer', 'access', 'foot', 'crossing', 'wheelchair', 'lit')

def components(geometry, kind):
    if geometry.geom_type == kind and not geometry.is_empty:
        yield geometry
    elif hasattr(geometry, 'geoms'):
        for part in geometry.geoms:
            yield from components(part, kind)

def boundary(file):
    root = ET.parse(file)
    r = root.find(f'relation[@id="{BOUNDARY_ID}"]')
    nodes = {n.get('id'): (float(n.get('lon')), float(n.get('lat'))) for n in root.findall('node')}
    ways = {w.get('id'): LineString([nodes[n.get('ref')] for n in w.findall('nd')]) for w in root.findall('way')}
    roles = {role: unary_union(list(polygonize([ways[m.get('ref')] for m in r.findall('member')
             if m.get('type') == 'way' and m.get('role') == role]))) for role in ('outer', 'inner')}
    shape = roles['outer'].difference(roles['inner'])
    if shape.is_empty or not shape.is_valid:
        raise ValueError('Invalid Futian boundary')
    return shape, r.get('version')

def coordinates(points):
    return [[round((x - ORIGIN[0]) * LONGITUDE_METRES, 1), round((ORIGIN[1] - y) * 111320, 1)]
            for x, y in points]

def area_geometry(g):
    polygons = (orient(p) for p in components(g, 'Polygon') if p.area > 3e-10)
    return [[coordinates(p.exterior.coords), *(coordinates(h.coords) for h in p.interiors)] for p in polygons]

def classify_area(t):
    if t.get('natural') == 'water' or t.get('waterway') == 'riverbank' or t.get('landuse') == 'reservoir':
        return 'water'
    if (t.get('leisure') in ('park', 'garden', 'nature_reserve', 'recreation_ground') or
        t.get('natural') in ('wood', 'grassland', 'scrub') or t.get('landuse') in ('forest', 'grass', 'village_green')):
        return 'green'
    if t.get('leisure') in ('pitch', 'playground', 'sports_centre', 'track'):
        return 'recreation'
    if t.get('highway') == 'pedestrian' and t.get('area') == 'yes':
        return 'plaza'

def facility(t):
    if t.get('railway') in ('station', 'halt') or t.get('public_transport') == 'station' or t.get('amenity') == 'bus_station':
        return 'transit'
    return FACILITIES.get(t.get('amenity')) or FACILITIES.get(t.get('tourism'))

def name(t):
    return (t.get('name:en') or t.get('name') or '')[:100]

def dump(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('boundary', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('tiles', type=Path, nargs='+')
    args = parser.parse_args()
    region, version = boundary(args.boundary)
    nodes, ways, relations, manifests = {}, {}, {}, []
    for path in sorted(p for directory in args.tiles for p in directory.glob('*.json')):
        raw = path.read_bytes()
        elements = json.loads(raw)['elements']
        bounds = list(map(float, path.stem.split('_')))
        if len(bounds) != 4 or not elements:
            raise ValueError(f'Invalid tile {path}')
        manifests.append({'bbox': bounds, 'sha256': hashlib.sha256(raw).hexdigest()})
        for o in elements:
            tables = {'node': nodes, 'way': ways, 'relation': relations}
            table = tables[o['type']]
            before = table.get(o['id'])
            if before is None or o.get('version', 0) >= before.get('version', 0):
                table[o['id']] = o
    coverage = region.intersection(unary_union([box(*m['bbox']) for m in manifests])).area / region.area
    statistics = Counter()
    lines, areas, trees, places = [], [], [], []

    def line(o):
        points = [(nodes[n]['lon'], nodes[n]['lat']) for n in o['nodes'] if n in nodes]
        if len(points) != len(o['nodes']):
            return None
        return LineString(points) if len(points) > 1 else None

    def add_area(identifier, tags, g):
        kind = classify_area(tags)
        if kind is None:
            return
        clipped = make_valid(g).intersection(region).simplify(0.000004, preserve_topology=True)
        polygons = area_geometry(clipped)
        if polygons:
            areas.append([kind, identifier, polygons, name(tags)])
            statistics[kind] += 1

    def add_place(identifier, tag, p):
        kind = facility(tag)
        if not kind or not region.covers(p):
            return
        if kind in ('civic', 'medical') and not name(tag) and tag.get('amenity') != 'hospital':
            return
        places.append([kind, identifier, coordinates([p.coords[0]])[0], name(tag), tag.get('amenity', tag.get('railway', tag.get('tourism', kind)))])
        statistics[kind] += 1

    for key, obj in sorted(nodes.items()):
        tags = obj.get('tags', {})
        if not tags:
            continue
        p = Point(obj['lon'], obj['lat'])
        if tags.get('natural') == 'tree' and region.covers(p):
            trees.append([key, *coordinates([p.coords[0]])[0]])
        add_place('n'+str(key), tags, p)

    for key, obj in sorted(ways.items()):
        tags = obj.get('tags', {})
        kind = ROAD_CLASSES.get(tags.get('highway'))
        if tags.get('natural') == 'tree_row':
            kind = 'tree_row'
        if not (kind or classify_area(tags) or facility(tags)):
            continue
        edge = line(obj)
        if edge is None:
            statistics['missingWayGeometry'] += 1
            continue
        if kind and tags.get('area') != 'yes' and tags.get('indoor') != 'yes':
            attributes = {key: tags[key] for key in WAY_TAGS if key in tags}
            clipped = edge.intersection(region)
            parts = [coordinates(part.coords) for part in components(clipped, 'LineString') if part.length > 1e-6]
            if parts:
                lines.append([kind, key, parts, name(tags), attributes])
                statistics[kind] += 1
        if edge.is_ring and (classify_area(tags) or facility(tags)):
            polygon = Polygon(edge)
            add_area('w'+str(key), tags, polygon)
            add_place('w'+str(key), tags, polygon.representative_point())

    for key, obj in sorted(relations.items()):
        tags = obj.get('tags', {})
        if tags.get('type') != 'multipolygon' or not (classify_area(tags) or facility(tags)):
            continue
        rings = {'outer': [], 'inner': []}
        for member in obj['members']:
            if member['type'] != 'way' or member.get('role') not in rings:
                continue
            way = ways.get(member['ref'])
            edge = line(way) if way else None
            if edge is not None:
                rings[member['role']].append(edge)
        outer = unary_union(list(polygonize(rings['outer'])))
        if outer.is_empty:
            statistics['missingAreaGeometry'] += 1
            continue
        shape = outer.difference(unary_union(list(polygonize(rings['inner']))))
        add_area('r'+str(key), tags, shape)
        add_place('r'+str(key), tags, shape.representative_point())

    args.output.mkdir(parents=True, exist_ok=True)
    statistics['trees'] = len(trees)
    statistics['facilities'] = len(places)
    bounds = [coordinates([(region.bounds[0], region.bounds[3])])[0], coordinates([(region.bounds[2], region.bounds[1])])[0]]
    dump(args.output/'layers.json', {'version': 1, 'bounds': bounds, 'boundary': area_geometry(region.simplify(0.00001)),
         'areas': areas, 'lines': lines, 'trees': trees, 'places': places})
    dataset = hashlib.sha256((args.output/'layers.json').read_bytes()).hexdigest()
    dump(args.output/'source.json', {'source': 'https://api.openstreetmap.org/api/0.6/map.json',
         'boundary': f'https://www.openstreetmap.org/relation/{BOUNDARY_ID}', 'boundaryVersion': version,
         'attribution': '© OpenStreetMap contributors', 'license': 'ODbL-1.0',
         'licenseUrl': 'https://www.openstreetmap.org/copyright', 'areaQueriedFraction': round(coverage, 6),
         'coordinates': 'Local metres east and south of 114.06°E, 22.54°N, using a local equirectangular frame.',
         'datasetSha256': dataset, 'counts': dict(statistics), 'inputWindows': manifests})
    print(json.dumps({'windows': len(manifests), 'coverage': coverage, 'counts': dict(statistics)}))

if __name__ == '__main__':
    main()
