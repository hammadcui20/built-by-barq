#!/usr/bin/env python3
"""Builds a whole city for CityTwin from open data: python tools/build-full.py islamabad

Reads only the parts of each source that touch the city's box, keeps them in tools/.cache, and writes
data/<id>.full.json.gz (names, areas, places) and data/<id>.full.bin.gz (buildings, streets, ground, trees).

Sources: Overture Maps (buildings, streets, places, land), Google Open Buildings 2.5D (heights), Meta and WRI
canopy height (trees), DeltaDTM (ground up to 30 m above the sea) and Terrain Tiles on AWS (the rest), WSF 3D
(block heights where nothing sharper reaches), OpenStreetMap through Overpass (emergency services), NYC Open Data.
Needs: pip install duckdb shapely numpy scipy rasterio pillow certifi
"""
import gzip, io, json, math, os, re, ssl, sys, time, urllib.error, urllib.parse, urllib.request, zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import certifi, duckdb, numpy as np, rasterio, shapely
from PIL import Image
from rasterio.warp import Resampling, transform as warp, transform_bounds
from rasterio.windows import Window, from_bounds
from scipy import ndimage
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent; CACHE = Path(os.environ.get('CITYTWIN_CACHE', HERE / '.cache')); DATA = HERE.parent / 'data'
RELEASE = '2026-12-16.0'; CELL, TREE = 20, 10
ID = sys.argv[1]; SPEC = json.load(open(HERE / 'full-cities.json'))[ID]; W, S, E, N = SPEC['box']; LAT, LON = SPEC['at']
MX = 111320 * math.cos(math.radians(LAT)); MY = 110574 + 559.8 * math.sin(math.radians(LAT)) ** 2
OUT = CACHE / ID; OUT.mkdir(parents=True, exist_ok=True); T0 = time.time()
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MULTIPLEX='YES', GDAL_CACHEMAX='256')
log = lambda *a: print(f'{time.time() - T0:5.0f}s', *a, flush=True)
TLS = ssl.create_default_context(cafile=certifi.where())
get = lambda u, data=None: urllib.request.urlopen(urllib.request.Request(u, data, {'User-Agent': 'CityTwin-build/2.0'}), timeout=90, context=TLS).read()

# ---- fetch, once
THEMES = dict(building='building', part='building_part', segment='segment', place='place', water='water', land='land', land_use='land_use', infra='infrastructure', area='division_area')
def overture(t):
    f = OUT / f'{t}.parquet'
    if f.exists(): return
    idx = CACHE / 'stac.parquet'; hit = f'bbox.xmin<{E} and bbox.xmax>{W} and bbox.ymin<{N} and bbox.ymax>{S}'
    if not idx.exists(): idx.write_bytes(get(f'https://stac.overturemaps.org/{RELEASE}/collections.parquet'))
    c = duckdb.connect(); files = [r[0] for r in c.execute(f"select assets.aws.alternate.s3.href from '{idx}' where collection='{THEMES[t]}' and {hit}").fetchall()]
    c.execute("install httpfs; load httpfs; install spatial; load spatial; set s3_region='us-west-2'; set threads=8; set memory_limit='1500MB'")
    c.execute(f"copy (select * from read_parquet({files}) where {hit}) to '{f}.tmp' (format parquet)"); os.rename(f'{f}.tmp', f); log('fetched', t)
def quadkey(lon, lat, z=9):
    n = 1 << z; x = int((lon + 180) / 360 * n); y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return ''.join(str((x >> i & 1) + 2 * (y >> i & 1)) for i in range(z - 1, -1, -1))
def canopy(q):
    f = OUT / f'chm_{q}.npz'
    if f.exists(): return
    with rasterio.open(f'/vsicurl/https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/{q}.tif') as d:
        b = transform_bounds('EPSG:4326', d.crs, W, S, E, N); B = (max(b[0], d.bounds.left), max(b[1], d.bounds.bottom), min(b[2], d.bounds.right), min(b[3], d.bounds.top))
        w = from_bounds(*B, d.transform).round_offsets().round_lengths(); h, wd = int(w.height) // 8 * 8, int(w.width) // 8 * 8; rows = []
        for y in range(0, h, 2048):
            k = min(2048, h - y); rows.append(d.read(1, window=Window(w.col_off, w.row_off + y, wd, k)).reshape(k // 8, 8, wd // 8, 8).max((1, 3)))
    np.savez_compressed(f, a=np.concatenate(rows), b=np.array(B)); log('fetched trees', q)
def heights():
    """Building height seen by satellite in 2023, averaged to 4 m."""
    epsg = (32600 if N > 0 else 32700) + int((W + E) / 2 // 6) + 31; b = transform_bounds('EPSG:4326', f'EPSG:{epsg}', W, S, E, N); jobs = []; man = CACHE / 'gob'; man.mkdir(exist_ok=True)
    names = man / 'names'
    if not names.exists():
        got, tok = [], ''
        while True:
            r = json.loads(get('https://storage.googleapis.com/storage/v1/b/open-buildings-temporal-data/o?prefix=v1/manifests/&maxResults=1000&fields=nextPageToken,items(name)&pageToken=' + tok)); got += [i['name'] for i in r['items']]; tok = r.get('nextPageToken', '')
            if not tok: break
        names.write_text('\n'.join(got))
    for n in names.read_text().split('\n'):
        if f'_{epsg}_2023' not in n: continue
        f = man / n.split('/')[-1]
        if not f.exists(): f.write_bytes(get('https://storage.googleapis.com/open-buildings-temporal-data/' + n))
        d = json.loads(f.read_text())
        for t in d['tilesets']:
            for q in t['sources']:
                a, m = q['affineTransform'], q['dimensions']; x0, y1 = a['translateX'], a['translateY']; x1, y0 = x0 + a['scaleX'] * m['width'], y1 + a['scaleY'] * m['height']
                if x0 < b[2] and x1 > b[0] and y0 < b[3] and y1 > b[1]: jobs.append((d['uriPrefix'].replace('gs://', '/vsicurl/https://storage.googleapis.com/') + q['uris'][0], (max(x0, b[0]), max(y0, b[1]), min(x1, b[2]), min(y1, b[3]))))
    def one(j):
        i, (u, B) = j; f = OUT / f'gob_{i}.npz'
        if f.exists(): return
        with rasterio.open(u) as d:
            w = from_bounds(*B, d.transform); a = d.read(2, window=w, out_shape=(int(w.height) // 8, int(w.width) // 8), resampling=Resampling.average)
        np.savez_compressed(f, h=a, b=np.array(B), epsg=epsg)
    with ThreadPoolExecutor(3) as p: list(p.map(one, enumerate(jobs)))
    log('heights:', len(jobs), 'tiles')
def lower():
    """Average building height in 90 m squares, from radar (German Aerospace Center, about 2012). Used where nothing sharper reaches."""
    f = OUT / 'wsf.npz'
    if f.exists(): return
    with rasterio.open('/vsicurl/https://download.geoservice.dlr.de/WSF3D/files/global/WSF3D_V02_BuildingHeight.tif') as d: w = from_bounds(W, S, E, N, d.transform).round_offsets().round_lengths(); np.savez_compressed(f, a=d.read(1, window=w), b=np.array(d.window_bounds(w)))
class Remote(io.RawIOBase):
    """A file on a server, read piece by piece, so one tile can be taken out of a 17 GB archive."""
    def __init__(self, u, n=None): self.u, self.p = u, 0; self.n = int(self.part(0, 0).headers['Content-Range'].split('/')[1]) if n is None else n
    def part(self, a, b):
        for k in range(6):
            try: return urllib.request.urlopen(urllib.request.Request(self.u, headers={'Range': f'bytes={a}-{b}', 'User-Agent': 'citytwin-build'}), timeout=180, context=TLS)
            except urllib.error.HTTPError as e:
                if e.code != 429 or k == 5: raise
                time.sleep(max(int(e.headers.get('Retry-After') or 0), 20 * (k + 1)))
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.p
    def seek(self, o, w=0): self.p = o if w == 0 else self.p + o if w == 1 else self.n + o; return self.p
    def readinto(self, m):
        if self.p >= self.n: return 0
        b = self.part(self.p, min(self.n, self.p + len(m)) - 1).read(); m[:len(b)] = b; self.p += len(b); return len(b)
def bare():
    """Bare ground up to 30 m above the sea: DeltaDTM, which takes roofs and trees out of the satellite map (CC BY 4.0)."""
    f = OUT / 'dtm.npz'
    if f.exists() or SPEC.get('ground') == 'survey': return
    base = 'https://data.4tu.nl/file/1da2e70f-6c4d-4b03-86bd-b53e789cc629/'; want = {f"{'N' if y >= 0 else 'S'}{abs(y):02d}{'E' if x >= 0 else 'W'}{abs(x):03d}": (x, y) for x in range(math.floor(W), math.floor(E) + 1) for y in range(math.floor(S), math.floor(N) + 1)}
    n = 3600; b = (math.floor(W * n) / n, math.floor(S * n) / n, math.ceil(E * n) / n, math.ceil(N * n) / n); out = np.full((round((b[3] - b[1]) * n), round((b[2] - b[0]) * n)), np.nan, 'float32')
    index = CACHE / 'deltadtm.json' # where each tile sits in the six archives, listed once: the server turns away callers who ask too often
    if not index.exists():
        tiles = {}
        for u in ('672eba4c-1334-44c6-8119-8879ded25912', '22ffa027-184b-4f67-9979-c182f3dfb1ab', 'cb0b8ee3-b018-4828-a74e-2fb05020b1b6', 'db980f00-63cd-4a07-a4df-55ab06510594', 'de972de1-26bd-4303-afdf-21a90a232cff', '037664c6-1494-4889-9689-a56570728320'):
            with zipfile.ZipFile(io.BufferedReader(Remote(base + u), 1 << 20)) as z: tiles |= {q.filename[-11:-4]: [u, q.header_offset, q.file_size] for q in z.infolist() if q.compress_type == 0 and q.filename.endswith('.tif')}
            time.sleep(3)
        index.write_text(json.dumps(tiles))
    tiles = json.loads(index.read_text())
    for name in want:
        if name not in tiles: continue
        u, at, size = tiles[name]; raw = Remote(base + u, 0).part(at, at + size + 4096).read(); head = 30 + int.from_bytes(raw[26:28], 'little') + int.from_bytes(raw[28:30], 'little')
        with rasterio.MemoryFile(raw[head:head + size]) as mem, mem.open() as d:
            w = from_bounds(*b, d.transform); a = d.read(1, window=w, boundless=True, fill_value=np.nan if d.nodata is None else d.nodata, out_shape=out.shape).astype('float32')
            if d.nodata is not None: a[a == d.nodata] = np.nan
            out = np.where(np.isnan(out), a, out); log('bare ground', name, round(float(np.isfinite(out).mean() * 100)), '% of the box')
        time.sleep(2)
    np.savez_compressed(f, a=out, b=np.array(b))
def newyork():
    """The city's own records: when each building went up, its address and use, hydrants and catch basins."""
    for k, sel, where in (('5zhs-2jue', 'bin,base_bbl,construction_year,the_geom', f"within_box(the_geom,{N},{W},{S},{E})"), ('64uk-42ks', 'bbl,address,landuse,unitsres,yearbuilt', f'latitude>{S} and latitude<{N} and longitude>{W} and longitude<{E}'), ('5bgh-vtsn', 'unitid,the_geom', f"within_box(the_geom,{N},{W},{S},{E})"), ('2w2g-fk3i', 'unitid,the_geom', f"within_box(the_geom,{N},{W},{S},{E})")):
        f = OUT / f'nyc_{k}.json'; rows = []
        if f.exists(): continue
        while True:
            got = json.loads(get(f'https://data.cityofnewyork.us/resource/{k}.json?' + urllib.parse.urlencode({'$select': sel, '$where': where, '$limit': 50000, '$offset': len(rows), '$order': ':id'}))); rows += got
            if len(got) < 50000: break
        f.write_text(json.dumps(rows)); log('fetched New York', k, len(rows))
def services():
    f = OUT / 'osm.json'
    if f.exists(): return
    q = f'[out:json][timeout:120];(nwr["amenity"~"^(fire_station|hospital|police|school|bus_station)$"]({S},{W},{N},{E});nwr["emergency"="fire_hydrant"]({S},{W},{N},{E});nwr["power"="substation"]({S},{W},{N},{E});nwr["public_transport"="station"]({S},{W},{N},{E}););out center tags;'
    for k in range(14):
        try: b = get(['https://overpass-api.de', 'https://overpass.private.coffee'][k % 2] + '/api/interpreter', ('data=' + urllib.parse.quote(q)).encode()); json.loads(b)['elements']; f.write_bytes(b); return
        except Exception as e: log('map service busy', e); time.sleep(min(60, 8 + 8 * k))
    raise SystemExit('Overpass is not answering')
def ground():
    f = OUT / 'dem.npz'; z = 13; n = 1 << z
    if f.exists(): d = np.load(f); return d['a'], *d['o']
    tx = lambda lon: (lon + 180) / 360 * n; ty = lambda lat: (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    x0, x1, y0, y1 = int(tx(W)) - 0, int(tx(E)) + 1, int(ty(N)), int(ty(S)) + 1; a = np.zeros(((y1 - y0) * 256, (x1 - x0) * 256), 'float32')
    def one(t):
        x, y = t; p = np.asarray(Image.open(io.BytesIO(get(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'))).convert('RGB'), 'float32'); a[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = p[..., 0] * 256 + p[..., 1] + p[..., 2] / 256 - 32768
    with ThreadPoolExecutor(8) as p: list(p.map(one, [(x, y) for x in range(x0, x1) for y in range(y0, y1)]))
    np.savez_compressed(f, a=a, o=np.array([x0, y0, z])); return a, x0, y0, z

with ThreadPoolExecutor(4) as p:
    jobs = [p.submit(overture, t) for t in THEMES] + [p.submit(canopy, q) for q in sorted({quadkey(x, y) for x in (W, E) for y in (S, N)})] + [p.submit(heights), p.submit(lower), p.submit(bare), p.submit(services)] + ([p.submit(newyork)] if SPEC.get('nyc') else [])
    for j in jobs: j.result()
DEM, TX0, TY0, Z = ground(); log('sources ready')
if 'fetch' in sys.argv: sys.exit()

# ---- frame: metres east and south of the centre
con = duckdb.connect(); con.execute('load spatial')
def table(t, cols, where='true'):
    if not con.execute(f"select count(*) from '{OUT / (t + '.parquet')}'").fetchone()[0]: return [], np.array([], object) # an empty file has no geometry type to ask about
    r = con.execute(f"select ST_AsWKB(geometry), {cols} from '{OUT / (t + '.parquet')}' where {where}").fetchall()
    return r, (shapely.transform(shapely.from_wkb([bytes(x[0]) for x in r]), lambda c: np.column_stack([(c[:, 0] - LON) * MX, -(c[:, 1] - LAT) * MY])) if r else np.array([], object))
X0, X1 = math.ceil((W - LON) * MX / CELL) * CELL, math.floor((E - LON) * MX / CELL) * CELL; Z0, Z1 = math.ceil(-(N - LAT) * MY / CELL) * CELL, math.floor(-(S - LAT) * MY / CELL) * CELL
NX, NZ = (X1 - X0) // CELL + 1, (Z1 - Z0) // CELL + 1; BOX = shapely.box(X0, Z0, X1, Z1)
LATIN = re.compile(r'[A-Za-z]'); ANYNAME = "names.primary, names.common['en']"
BOTH = re.compile(r'^([^A-Za-z]*[\u3400-\u9fff][^A-Za-z]*?)\s+([A-Z][A-Za-z][^\u3400-\u9fff]*)$') # Hong Kong writes both names in one: 港鐵 MTR
def label(p, en):
    """English when the map has it, else the local name, plus the local spelling when it differs."""
    clean = lambda s: re.sub(r'[\u200e\u200f\s]+', ' ', s or '').strip(); p, en = clean(p), clean(en); both = not en and BOTH.match(p)
    if both: p, en = both[1].strip(), both[2]
    n = en if en and LATIN.search(en) else p
    return n, (p if p and p != n else '')
SECTOR = re.compile(r'^([A-I]-\d{1,2})(?:/(\d))?$')

lon = LON + (X0 + np.arange(NX) * CELL) / MX; lat = LAT - (Z0 + np.arange(NZ) * CELL) / MY; n = 1 << int(Z)
px = ((lon + 180) / 360 * n - TX0) * 256 - 0.5; py = ((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n - TY0) * 256 - 0.5
ELEV = ndimage.map_coordinates(ndimage.gaussian_filter(DEM, 1.0), np.meshgrid(py, px, indexing='ij'), order=1, mode='nearest')
SOIL = SPEC.get('ground', 'satellite')
if (OUT / 'dtm.npz').exists():
    d = np.load(OUT / 'dtm.npz'); a, b = np.where(d['a'] > 29.9, np.nan, d['a']), d['b'] # higher land is all written as 30
    if np.isfinite(a).any():
        ok = np.isfinite(a); w = ndimage.map_coordinates(ok.astype('float32'), at := np.meshgrid((b[3] - (LAT - (Z0 + np.arange(NZ) * CELL) / MY)) * 3600 - 0.5, (LON + (X0 + np.arange(NX) * CELL) / MX - b[0]) * 3600 - 0.5, indexing='ij'), order=1, mode='nearest')
        v = ndimage.map_coordinates(np.where(ok, a, 0), at, order=1, mode='nearest') / np.maximum(w, 1e-6); use = w > 0.5; was = ELEV.copy()
        # Above 30 m there is no bare-ground map, so the roofs there come off by as much as they did just below.
        k = lambda q: ndimage.gaussian_filter(q, 15); near = np.clip(k(use.astype(float)) * 4, 0, 1); roofs = np.clip(k(np.where(use, was - v, 0)) / np.maximum(k(use.astype(float)), 1e-3), 0, None) * near + max(0, float(np.median((was - v)[use]))) * (1 - near)
        ELEV = np.where(use, v, np.maximum(was - roofs, np.minimum(was, 28))); SOIL = 'bare' if use.mean() > 0.05 else SOIL; log(f'bare ground on {use.mean() * 100:.0f}% of cells, {np.median((was - v)[use]):+.1f} m of roofs and trees taken off in the middle')
def cells(geoms, cell=CELL, nx=NX, nz=NZ, touch=False):
    if not len(geoms): return np.zeros((nz, nx), bool)
    from rasterio.features import rasterize; from rasterio.transform import Affine
    return rasterize([(g, 1) for g in geoms], (nz, nx), transform=Affine(cell, 0, X0 - cell / 2, 0, cell, Z0 - cell / 2), all_touched=touch).astype(bool)

# ---- water: lakes lie flat, streams are where a flood starts
r, g = table('water', f"class, subtype, {ANYNAME}"); poly = [(q, a) for q, a in zip(r, g) if a.geom_type.endswith('Polygon') and q[1] not in ('swimming_pool',) and a.area > 1500]; line = [(q, a) for q, a in zip(r, g) if a.geom_type.endswith('LineString') and q[1] in ('river', 'stream', 'canal')]
sea = [a for q, a in poly if q[2] == 'ocean' or q[1] in ('ocean', 'sea', 'bay', 'strait')]; flat = [(q, a) for q, a in poly if q[2] != 'ocean' and q[1] not in ('ocean', 'sea', 'bay', 'strait')]
RISE_SET = 'rise' in SPEC; RISE, LIFT = SPEC.get('rise', 'all'), SPEC.get('lift', 0); ELEV += LIFT # `lift` keeps polders clear of the -3 m that marks the sea
SEA = cells(sea) & (ELEV < 6); ELEV[SEA] = -3; LAKE = np.zeros((NZ, NX), bool)
for q, a in flat:
    m = cells([a]) & ~SEA
    if q[1] in ('river', 'stream', 'canal'): LAKE |= m; continue
    if m.sum() > 3: LAKE |= m; ELEV[m] = np.percentile(ELEV[m], 25)
main = [a for q, a in line if q[1] == 'river']; small = [a for q, a in line if q[1] != 'river']
if RISE == 'all': STREAM = (cells(main, touch=True) | cells(small, touch=False) | LAKE) & ~SEA; low = ndimage.minimum_filter(ELEV, 3); ELEV = np.where(STREAM & ~LAKE, low, ELEV)
else: # one body of water comes up: the sea with every tidal reach joined to it, the river, or the great lake
    run = cells([a for q, a in flat if q[1] in ('river', 'canal', 'dock', 'basin', 'lagoon') or q[2] in ('river', 'canal', 'lake', 'water', 'reservoir')]) & ~SEA; calm = np.where(run | SEA, ELEV, 1e6); ELEV = np.where(run, np.minimum(ELEV, ndimage.minimum_filter(calm, 15)), ELEV) # bridges and quays stand in the ground map: a river lies flat between its banks
    if RISE == 'sea': body = SEA | (run & (ELEV < 3)); l, k = ndimage.label(body, np.ones((3, 3))); seed = SEA if SEA.any() else cells([a for q, a in flat if q[2] == 'river' and a.area > 1e5]) & body; hit = np.unique(l[seed]); SEA = np.isin(l, hit[hit > 0]); LAKE &= ~SEA; ELEV[SEA] = -3; STREAM = np.zeros_like(SEA)
    else: big = [a for q, a in flat if q[1] == RISE or q[2] == RISE]; big = [a for a in big if a.area > (1e6 if RISE == 'lake' else 8e4)]; l, k = ndimage.label(cells(big) | run, np.ones((3, 3))); hit = np.unique(l[cells(big)]); STREAM = np.isin(l, hit[hit > 0]) & ~SEA; log(RISE, len(big), 'pieces,', int(STREAM.sum()), 'cells at', np.round(np.percentile(ELEV[STREAM], [5, 50, 95]), 1), 'm')
ELEV[~SEA] = np.maximum(ELEV[~SEA], -2.5); log('sea cells', int(SEA.sum()))
top = np.abs(ELEV).max() * 100; SCALE = max(1, math.ceil(top / 32000)); GROUND = np.round(ELEV * 100 / SCALE).astype('int16')
runs = lambda m: (lambda f: np.column_stack([np.flatnonzero(np.diff(np.r_[0, f, 0]) == 1), np.flatnonzero(np.diff(np.r_[0, f, 0]) == -1) - np.flatnonzero(np.diff(np.r_[0, f, 0]) == 1)]).ravel().tolist())(m.ravel().astype('int8'))
log('ground', NX, 'x', NZ, 'cells,', round(float(ELEV.min())), 'to', round(float(ELEV.max())), 'm')

# ---- who is inside: a city shown by its legal border leaves its neighbours out
inside = None
if SPEC.get('inside') or SPEC.get('outside'):
    r, g = table('area', 'names.primary, subtype', "subtype='region'"); inside = shapely.union_all([a for q, a in zip(r, g) if (SPEC.get('inside') or SPEC['outside']) in q[1]]); inside = shapely.intersection(inside, BOX)
    if SPEC.get('outside'): inside = BOX.difference(inside)
    shapely.prepare(inside)
keep = lambda g: shapely.contains_xy(inside if inside is not None else BOX, *shapely.get_coordinates(shapely.centroid(g)).T)

# ---- buildings
COLS = f"{ANYNAME}, height, num_floors, class, sources[1].dataset, sources[1].record_id, id, has_parts"
r, g = table('building', COLS + ', is_underground, roof_shape, roof_height'); ok = keep(g) & (shapely.area(g) > 12) & np.array([not q[10] for q in r])
r2, g2 = table('part', 'names.primary, building_id, height, num_floors, min_height, roof_shape, roof_height, roof_direction')
known = {q[8] for q, k in zip(r, ok) if k}; parts = [(q, a) for q, a in zip(r2, g2) if q[2] in known and (q[3] or q[4])]
SAT = []
for f in sorted(OUT.glob('gob_*.npz')):
    d = np.load(f); SAT.append((np.where(d['h'] < 0, 0, d['h']), d['b'], int(d['epsg'])))
def seen(x, z):
    """Satellite height at points, 0 where nothing was seen."""
    out = np.zeros(len(x)); ux, uy = warp('EPSG:4326', f'EPSG:{SAT[0][2]}', (LON + x / MX).tolist(), (LAT - z / MY).tolist()) if SAT else ([], []); ux, uy = np.array(ux), np.array(uy)
    for a, b, _ in SAT:
        i = ((ux - b[0]) / (b[2] - b[0]) * a.shape[1]).astype(int); j = ((b[3] - uy) / (b[3] - b[1]) * a.shape[0]).astype(int); m = (i >= 0) & (j >= 0) & (i < a.shape[1]) & (j < a.shape[0]); out[m] = np.maximum(out[m], a[j[m], i[m]])
    return out
NONAME = label(None, None); B = []; idx = np.flatnonzero(ok); G = shapely.simplify(g[idx], 0.35); bad = ~shapely.is_valid(G) | shapely.is_empty(G); G[bad] = g[idx][bad]
cen = shapely.get_coordinates(shapely.centroid(G)); sat = np.zeros((9, len(idx))); ext = shapely.get_exterior_ring(np.array([a if a.geom_type == 'Polygon' else max(a.geoms, key=lambda q: q.area) for a in G], object)); step = np.linspace(0, 1, 8, endpoint=False); sat[0] = seen(*cen.T)
for k, t in enumerate(step): p = shapely.get_coordinates(shapely.line_interpolate_point(ext, t, normalized=True)); q = cen + (p - cen) * 0.5; sat[k + 1] = seen(*q.T)
sat = np.sort(sat, 0)[4:].mean(0); check = []
for i, a, s in zip(idx, G, sat):
    _, p, en, h, fl, cls, src, rec, uid, has, _, roof, rh = r[i]; ai = 0 if src == 'OpenStreetMap' else 1 if 'Google' in src else 2
    if h and h > 1 and s > 1.5: check.append((h, s))
    if h and 1 < h < 900 and not (ai or (h > 15 and s > 1 and h > 2.5 * s and a.area < 300)): he = 0
    elif fl and 0 < fl < 200 and not (fl > 6 and s > 1 and fl * 3.3 > 3 * s and a.area < 400): h, he = fl * 3.3 + 1, 1
    elif s >= 2 and not (s > 18 and s > 3 * a.area ** 0.5): h, he = float(s), 3 # a sliver as tall as a tower is the tower next door
    else: h, he = 0, 2
    for q in (a.geoms if a.geom_type != 'Polygon' else [a]):
        if q.area > 8: B.append(dict(g=q, n=label(p, en), h=h, he=he, cls=cls or '', ai=ai, rec=rec, fl=fl or 0, uid=uid, lo=0, rs=int(point := roof == 'pyramidal' and bool(rh) and he == 0 and not q.interiors and q.area > 0.8 * q.convex_hull.area), rh=min(rh, h) if point else 0, rd=0))
first = {}
for b in B: first.setdefault(b['uid'], b)
cut_up = {}
for q, a in parts:
    if q[2] in first and (q[3] or q[4]) >= 0.5: cut_up.setdefault(q[2], []).append((q[3] or q[4] * 3.3 + 1, a))
for uid, l in cut_up.items():
    # A landmark mapped in sections is drawn from them, not from its outline pulled up to its full height.
    own = first[uid]; top = max(h for h, _ in l)
    if own['he'] >= 2 or (top > own['h'] and own['he'] == 1): own['h'], own['he'] = top, 0
    if top < 0.8 * own['h']: continue # some sections are missing, so the outline stays
    own['part'] = 2; rest = shapely.difference(own['g'], shapely.union_all([shapely.make_valid(a) for _, a in l]))
    if rest.area > 0.3 * own['g'].area: # ground no section covers: as low as the lowest of them
        for one in getattr(rest, 'geoms', [rest]):
            if one.geom_type == 'Polygon' and one.area > 12: B.append(dict(g=one, n=NONAME, h=min(h for h, _ in l), he=2, cls=own['cls'], ai=0, rec='', fl=0, uid='', lo=0, rs=0, rh=0, rd=0, part=1, own=own))
for q, a in parts:
    own = first.get(q[2])
    if not own: continue
    h = q[3] or q[4] * 3.3 + 1
    if h < 0.5: continue # a kerb or a slab, not a section worth drawing
    for one in (a.geoms if a.geom_type != 'Polygon' else [a]): B.append(dict(g=one, n=NONAME, h=h, he=0 if q[3] else 1, own=own, cls=own['cls'], ai=0, rec='', fl=q[4] or 0, uid='', lo=q[5] or 0, rs={'pyramidal': 1, 'skillion': 2}.get(q[6], 0), rh=q[7] or 0, rd=q[8] or 0, part=1))
c = shapely.get_coordinates(shapely.centroid(np.array([b['g'] for b in B], object))); miss = np.array([b['he'] == 2 and b.get('part') != 1 for b in B]); have = np.array([b['he'] != 2 and not b.get('part') and b['h'] < 40 for b in B]); tree = cKDTree(c[have]); H = np.array([b['h'] for b in B])[have]
d = np.load(OUT / 'wsf.npz') if (OUT / 'wsf.npz').exists() else None; AREA_H = np.zeros(len(B)) # the average roof in the 90 m square, by radar
if d is not None:
    a, b = d['a'], d['b']; i = np.clip(((LON + c[:, 0] / MX - b[0]) / (b[2] - b[0]) * a.shape[1]).astype(int), 0, a.shape[1] - 1); j = np.clip(((b[3] - LAT + c[:, 1] / MY) / (b[3] - b[1]) * a.shape[0]).astype(int), 0, a.shape[0] - 1); v = a[j, i] / 10; AREA_H = np.where((v > 2) & (v < 200), v, 0)
CLOSE = 120 # metres: beyond this the houses next door say less than the radar does
if len(H) and d is not None:
    t = np.flatnonzero(have & (AREA_H > 0)); t = t[np.random.default_rng(1).permutation(len(t))[:4000]]; far, k = tree.query(c[t], 9); near_h = np.median(H[np.minimum(k[:, 1:], len(H) - 1)], 1); true = np.array([B[q]['h'] for q in t]); near_ok = far[:, 5] < CLOSE
    if len(t) > 200: log(f'filling gaps, tested on {len(t)} known buildings: neighbours within {np.median(np.abs(near_h - true)[near_ok]):.1f} m, radar within {np.median(np.abs(AREA_H[t] - true)):.1f} m (bias {np.median(AREA_H[t] - true):+.1f})')
for i in np.flatnonzero(miss):
    far, k = tree.query(c[i], 8) if len(H) else (np.full(8, np.inf), None); cap = 2.5 * B[i]['g'].area ** 0.5 + 2
    if AREA_H[i] and not far[4] < CLOSE: B[i]['h'], B[i]['he'] = min(cap, float(AREA_H[i])), 4
    else: B[i]['h'] = min(cap, float(np.median(H[k[np.isfinite(far)]]))) if np.isfinite(far).any() else 6
if check: q = np.array(check); log(f'height check on {len(q)} buildings with a mapped height: middle difference {np.median(q[:, 1] - q[:, 0]):+.1f} m, half are within {np.median(np.abs(q[:, 1] - q[:, 0])):.1f} m')
CH = 1000; CX, CZ = math.ceil((X1 - X0) / CH), math.ceil((Z1 - Z0) / CH); key = np.clip((c[:, 1] - Z0) // CH, 0, CZ - 1) * CX + np.clip((c[:, 0] - X0) // CH, 0, CX - 1)
order = np.lexsort((c[:, 0], (c[:, 1] // 100), key)); B = [B[i] for i in order]; c = c[order]; key = key[order]; log(len(B), 'buildings')

# ---- streets, cut at every junction
KEEP = {'motorway': 60, 'trunk': 45, 'primary': 32, 'secondary': 30, 'tertiary': 28, 'residential': 24, 'unclassified': 24, 'living_street': 16, 'service': 14, 'pedestrian': 10, 'footway': 0, 'path': 0, 'steps': 0, 'track': 0, 'cycleway': 0}; KINDS = list(KEEP)
r, g = table('segment', f"{ANYNAME}, class, subtype, connectors, level_rules, road_flags, access_restrictions, speed_limits, subclass")
if RISE_SET: # cities where every pavement is mapped: a nameless path is kept in parks, woods and squares and on bridges, where it is the only way through
    green = [a for t, w in (('land_use', "class in ('park','garden','nature_reserve','national_park','cemetery','golf_course','zoo','university','plaza','pedestrian')"), ('land', "class in ('forest','wood')")) for q, a in zip(*table(t, 'class', w)) if a.geom_type.endswith('Polygon') and a.area > 3000]
    mids = shapely.line_interpolate_point(np.array([a if a.geom_type == 'LineString' else shapely.LineString([(0, 0), (1, 1)]) for a in g], object), 0.5, normalized=True); IN = np.zeros(len(r), bool); IN[np.unique(shapely.STRtree(green).query(mids, predicate='intersects')[0])] = True
    spare = [not q[1] and not q[7] and (q[3] in ('footway', 'path', 'steps', 'cycleway', 'track') and not i or q[3] == 'service' and a.length < 80) for q, a, i in zip(r, g, IN)]
else: spare = [False] * len(r)
kept = [not x_ and q[4] != 'rail' and q[3] in KEEP and not (RISE_SET and q[10] in ('sidewalk', 'crosswalk', 'driveway', 'parking_aisle', 'cycle_crossing', 'alley')) for q, x_ in zip(r, spare)]
meet = Counter(c['connector_id'] for q, k in zip(r, kept) if k for c in q[5]) # only a connector two kept streets share is a junction
names, nid = [''], {'': 0}
def name_id(s):
    if s not in nid: nid[s] = len(names); names.append(s)
    return nid[s]
nodes, SEG, RAIL = {}, [], []
def at(rules, t): return next((q for q in rules or [] if not q['between'] or q['between'][0] <= t <= q['between'][1]), None)
for q, a, k_ in zip(r, g, kept):
    if q[4] == 'rail': RAIL.append(a); continue
    if not k_: continue
    L = a.length; cut = sorted({(round(c['at'], 6), c['connector_id']) for c in q[5] if not RISE_SET or meet[c['connector_id']] > 1 or c['at'] in (0, 1)}); xy = np.asarray(a.coords); run = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
    if L < 1 or len(cut) < 2: continue
    nm, loc = label(q[1], q[2]); one = 0
    for x in q[8] or []:
        w = x['when'] or {}
        if x['access_type'] == 'denied' and w.get('heading') and not w.get('mode') and not w.get('vehicle'): one = 1 if w['heading'] == 'backward' else -1
    for (t0, n0), (t1, n1) in zip(cut, cut[1:]):
        lo, hi = t0 * run[-1], t1 * run[-1]
        if hi - lo < 0.5: continue
        at_ = lambda d: [float(np.interp(d, run, xy[:, 0])), float(np.interp(d, run, xy[:, 1]))]
        p = [at_(lo)] + [xy[k].tolist() for k in np.flatnonzero((run > lo + 0.3) & (run < hi - 0.3))] + [at_(hi)]
        if len(p) > 3: p = np.asarray(shapely.simplify(shapely.LineString(p), 0.6).coords).tolist()
        if not any(X0 < x < X1 and Z0 < z < Z1 for x, z in p): continue
        mid = (t0 + t1) / 2; lv = at(q[6], mid); fl = at(q[7], mid); fl = (fl or {}).get('values') or []; v = at(q[9], mid); v = ((v or {}).get('max_speed') or {}).get('value')
        if 'is_under_construction' in fl: continue
        level = lv['value'] if lv else 1 if 'is_bridge' in fl else -1 if 'is_tunnel' in fl else 0
        if one < 0: p = p[::-1]
        A, Z_ = (n1, n0) if one < 0 else (n0, n1); base = KEEP[q[3]]
        ends = [X0 <= x <= X1 and Z0 <= z <= Z1 for x, z in (p[0], p[-1])]
        if not all(X0 <= x <= X1 and Z0 <= z <= Z1 for x, z in p): # trim it at the edge of the model; the cut end is a dead end, not a junction
            t = shapely.LineString(p).intersection(BOX); t = t if t.geom_type == 'LineString' else max((k for k in getattr(t, 'geoms', []) if k.geom_type == 'LineString'), key=lambda k: k.length, default=None)
            if t is None or t.length < 5: continue
            p2 = np.asarray(t.coords).tolist(); A, Z_ = (A if ends[0] and p2[0] == p[0] else f'cut{len(SEG)}a'), (Z_ if ends[1] and p2[-1] == p[-1] else f'cut{len(SEG)}b'); p = p2
        base = KEEP[q[3]]
        SEG.append((KINDS.index(q[3]), name_id(nm), name_id(loc), nodes.setdefault(A, len(nodes)), nodes.setdefault(Z_, len(nodes)), abs(one), max(-3, min(5, level)) + 3, round(min(v, 120) * 0.8) if v and base else base, 1 if 'is_link' in fl else 0, p))
log(len(SEG), 'street pieces,', len(nodes), 'junctions')
mains = [i for i, s in enumerate(SEG) if KINDS[s[0]] in ('primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'pedestrian') and s[6] == 3]
near = shapely.STRtree([shapely.LineString(SEG[i][9]) for i in mains]).nearest(shapely.points(c)); near = np.array(mains, 'int32')[near]

# ---- New York's own records: address, year, use and homes for each building
NYC = None
if SPEC.get('nyc'):
    J = lambda k: json.load(open(OUT / f'nyc_{k}.json')); xz = lambda lon, lat: ((np.asarray(lon, float) - LON) * MX, -(np.asarray(lat, float) - LAT) * MY); USES = ['', 'One and two family homes', 'Walk-up homes', 'Homes with a lift', 'Mixed homes and shops', 'Shops and offices', 'Industry', 'Transport and utilities', 'Public buildings', 'Open space', 'Parking', 'Vacant land']
    foot = [f for f in J('5zhs-2jue') if f.get('the_geom')]; fg = shapely.transform(shapely.from_geojson([json.dumps(f['the_geom']) for f in foot]), lambda q: np.column_stack(xz(q[:, 0], q[:, 1]))); lot = {int(float(p['bbl'])): p for p in J('64uk-42ks')}
    p = shapely.point_on_surface(np.array([b['g'] for b in B], object)); q, k = shapely.STRtree(fg).query(p, predicate='intersects'); Y, LU, UN, AD = np.zeros(len(B), int), np.zeros(len(B), int), np.zeros(len(B), int), [''] * len(B)
    for i, f in zip(q, k):
        o = lot.get(int(float(foot[f].get('base_bbl') or 0)), {}); y = int(float(foot[f].get('construction_year') or o.get('yearbuilt') or 0)); Y[i] = y if 1600 < y < 2030 else 0; LU[i] = min(11, int(float(o.get('landuse') or 0))); UN[i] = min(60000, int(float(o.get('unitsres') or 0))); AD[i] = re.sub(r"[A-Z][A-Z']+", lambda m: m[0].capitalize(), o.get('address') or '')
    NYC = dict(y=Y, lu=LU, un=UN, ad=AD); log('New York records on', int((Y > 0).sum()), 'buildings,', sum(map(bool, AD)), 'addresses')

# ---- land and what grows on it
AREA = {'park': 'park', 'garden': 'park', 'playground': 'park', 'recreation_ground': 'park', 'nature_reserve': None, 'national_park': None, 'golf_course': 'park', 'fairway': 'pitch', 'green': 'pitch', 'pitch': 'pitch', 'track': 'pitch', 'stadium': 'pitch', 'cemetery': 'cemetery', 'grave_yard': 'cemetery', 'school': 'learn', 'college': 'learn', 'university': 'learn', 'kindergarten': 'learn', 'education': 'learn', 'hospital': 'health', 'clinic': 'health', 'retail': 'trade', 'commercial': 'trade', 'industrial': 'work', 'works': 'work', 'farmland': 'farm', 'orchard': 'farm', 'meadow': 'grass', 'farmyard': 'farm', 'grass': 'grass', 'residential': 'homes', 'zoo': 'park', 'theme_park': 'park', 'construction': 'bare', 'brownfield': 'bare', 'landfill': 'bare', 'plaza': 'paved', 'pedestrian': 'paved', 'religious': None,
        'forest': 'wood', 'wood': 'wood', 'grassland': 'grass', 'scrub': 'scrub', 'wetland': 'scrub', 'sand': 'bare', 'beach': 'bare', 'airfield': 'paved', 'runway': 'paved', 'taxiway': 'paved', 'apron': 'paved', 'parking': 'paved'}
areas, quarters = [], {}
def rings(a, tol):
    s = shapely.simplify(a, tol); return [[int(round(v * 10)) for v in np.asarray(k.coords)[:-1].ravel()] for k in [s.exterior, *s.interiors] if len(k.coords) > 3]
def add(kind, a, nm):
    a = shapely.intersection(shapely.make_valid(a), BOX)
    for q in (a.geoms if hasattr(a, 'geoms') else [a]):
        if q.geom_type == 'Polygon' and q.area > (600 if RISE_SET else 250): areas.append([kind, nm, *rings(q, 1.5 if q.area < 2e5 else 4)])
for t, w in (('land_use', 'true'), ('land', "class in ('forest','wood','grass','grassland','scrub','wetland','sand','beach')"), ('infra', "class in ('runway','taxiway','apron','parking','airfield')")):
    r, g = table(t, f'class, {ANYNAME}', w)
    for q, a in zip(r, g):
        nm = label(q[2], q[3])[0]
        if q[1] == 'residential' and a.geom_type.endswith('Polygon') and nm: quarters.setdefault(nm, []).append(a)
        k = AREA.get(q[1])
        if k and a.geom_type.endswith('Polygon'): add(k, a, nm if k not in ('homes', 'paved', 'bare', 'grass') else '')
for q, a in flat: add('water', a, label(q[3], q[4])[0])
for a in sea: add('water', a, '')
areas.sort(key=lambda q: -abs(shapely.Polygon(np.array(q[2]).reshape(-1, 2)).area))
r, g = table('area', f'subtype, {ANYNAME}', "subtype in ('neighborhood','microhood','macrohood','locality')")
for q, a in zip(r, g):
    nm = label(q[2], q[3])[0]
    if a.geom_type.endswith('Polygon') and a.area < 4e7 and LATIN.search(nm) and nm not in quarters: quarters[nm] = [a]
whole = {}
for nm, gs in quarters.items():
    m = SECTOR.match(nm)
    if m and m[2]: whole.setdefault(m[1], []).extend(gs)
for nm, gs in whole.items(): quarters[nm] = quarters.get(nm, []) + gs
Q = []
for nm, gs in quarters.items():
    if re.search(r'\bWard \d+$|Community Board \d+$', nm): continue # an office's number, not a name people use
    u = shapely.intersection(shapely.union_all(shapely.make_valid(np.array(gs, object))), BOX)
    if u.area < 4e4 or not keep(np.array([u], object))[0]: continue
    m = SECTOR.match(nm); hull = u.convex_hull if m and not m[2] else max(u.geoms, key=lambda q: q.area) if hasattr(u, 'geoms') else u
    if hull.geom_type != 'Polygon': continue
    p = u.centroid; Q.append([nm, round(p.x), round(p.y), 1 if m and not m[2] else 2 if m else 3 if u.area > 6e5 else 4, round(u.area / 1e4), rings(hull, 6)[0]])
Q.sort(key=lambda q: (q[3], -q[4])); log(len(areas), 'areas,', len(Q), 'quarters')

TNX, TNZ = (X1 - X0) // TREE, (Z1 - Z0) // TREE; tx = X0 + (np.arange(TNX) + 0.5) * TREE; tz = Z0 + (np.arange(TNZ) + 0.5) * TREE; TREES = np.zeros((TNZ, TNX), 'uint8')
for f in OUT.glob('chm_*.npz'):
    d = np.load(f); a, b = d['a'], d['b']; R = 6378137; mx = np.radians(LON + tx / MX) * R; my = np.arcsinh(np.tan(np.radians(LAT - tz / MY))) * R
    i = np.floor((mx - b[0]) / (b[2] - b[0]) * a.shape[1]).astype(int); j = np.floor((b[3] - my) / (b[3] - b[1]) * a.shape[0]).astype(int); mi, mj = (i >= 0) & (i < a.shape[1]), (j >= 0) & (j < a.shape[0])
    TREES[np.ix_(mj, mi)] = np.maximum(TREES[np.ix_(mj, mi)], a[np.ix_(j[mj], i[mi])])
from rasterio.features import rasterize; from rasterio.transform import Affine
WAY = {'motorway': 15, 'trunk': 14, 'primary': 13, 'secondary': 11, 'tertiary': 10, 'residential': 7, 'unclassified': 7}
block = [b['g'].buffer(1.5) for b in B] + [shapely.LineString(s[9]).buffer(WAY[KINDS[s[0]]] / 2) for s in SEG if KINDS[s[0]] in WAY] + [a for _, a in flat] + sea
TREES[rasterize([(a, 1) for a in block], (TNZ, TNX), transform=Affine(TREE, 0, X0, 0, TREE, Z0)).astype(bool)] = 0; TREES[TREES < 3] = 0; log(int((TREES > 0).sum()), 'trees')

# ---- places people look for
GROUP = [('food', r'restaurant|cafe|coffee|eatery|bakery|dessert|juice|food_and_drink|beverage_venue|food_court|pizz'), ('shop', r'_store$|shopping|market|supermarket|mall|grocery'), ('health', r'hospital|clinic|pharmacy|dental|health_care|diagnostics|doctor|medical_c'), ('learn', r'college|university|school|library|place_of_learning'), ('faith', r'worship|mosque|church|temple|shrine|religious_org'), ('bank', r'bank_or|^atm$|financial_service'), ('fuel', r'gas_station|ev_charging'), ('stay', r'^hotel$|^lodging$|guest|resort|bed_and'), ('civic', r'government_office|embassy|post_office|court|town_hall|community_center|civic_org'), ('sight', r'^park$|historic|museum|landmark|zoo|art_gallery|theat|cinema|monument|garden'), ('sport', r'gym|stadium|sport_or|swimming|cricket|golf')]
r, g = table('place', f'{ANYNAME}, basic_category, confidence, operating_status, bbox.xmin, bbox.ymin', 'confidence>=0.6'); P, taken = [], {}
rounded = lambda q: all(abs(v * 100 - round(v * 100)) < 1e-3 for v in q[6:8]) # a listing that only knew its town sits on a round number, not at its door
for q, a in sorted(zip(r, g), key=lambda q: -q[0][4]):
    nm, loc = label(q[1], q[2]); k = next((i for i, (_, e) in enumerate(GROUP) if re.search(e, q[3] or '')), -1)
    if k < 0 or rounded(q) or not 2 < len(nm) < 60 or q[5] in ('permanently_closed',) or re.search(r'house\s*(no|#|h#)|h\s*#|@|https?:|\d{7}', nm, re.I) or not keep(np.array([a], object))[0]: continue
    if any(math.hypot(a.x - x, a.y - z) < 80 for x, z in taken.get(nm.lower(), [])): continue
    taken.setdefault(nm.lower(), []).append((a.x, a.y)); P.append([k, nm, round(a.x * 10), round(a.y * 10), q[3]])
LISTED = len(P); FEW = 12000 # the busiest cities list far more than a map can show: keep landmarks and services first, then the surest listings of each kind
if LISTED > FEW:
    quota = {'food': .26, 'shop': .18, 'health': .1, 'learn': .1, 'faith': .07, 'bank': .03, 'fuel': .02, 'stay': .06, 'civic': .05, 'sight': .08, 'sport': .05}; by = {}
    for p in P: by.setdefault(p[0], []).append(p) # already sorted, surest first
    P = [p for k, l in by.items() for p in l[:int(FEW * quota[GROUP[k][0]])]]
CATS = sorted({p[4] for p in P}); P = [[p[0], p[1], p[2], p[3], CATS.index(p[4])] for p in P]; log(len(P), 'places')
volts = lambda t: max([int(v) for v in re.findall(r'\d+', t.get('voltage', ''))] or [0])
def feeds(t):
    """A substation that feeds a district, not the box on a street corner or the one behind a railway line."""
    kind = t.get('substation'); return kind not in ('traction', 'transition', 'compensation') and (kind != 'minor_distribution' or volts(t) >= 50000) and (volts(t) >= 10000 or bool(t.get('name')) or t.get('substation') in ('distribution', 'transmission'))
ASSET = {k: [] for k in ('fire', 'hospital', 'police', 'school', 'subway', 'hydrant', 'basin', 'substation')}; seenat = []
for e in json.load(open(OUT / 'osm.json'))['elements']:
    t = e['tags']; q = e.get('center') or e; x, z = (q['lon'] - LON) * MX, -(q['lat'] - LAT) * MY; nm, loc = label(t.get('name'), t.get('name:en'))
    if not shapely.contains_xy(BOX, x, z) or (RISE_SET and t.get('power') == 'substation' and not feeds(t)): continue
    am = t.get('amenity'); k = {'fire_station': 'fire', 'hospital': 'hospital', 'police': 'police', 'school': 'school', 'bus_station': 'subway'}.get(am) or ('substation' if t.get('power') == 'substation' else 'subway' if t.get('public_transport') == 'station' else 'hydrant' if t.get('emergency') == 'fire_hydrant' and not NYC else None)
    if not k or (k == 'fire' and re.search('extinguisher', nm, re.I)) or (k in ('hospital', 'police', 'school') and not nm) or any(j == k and math.hypot(x - u, z - v) < 60 for j, u, v in seenat): continue
    if k in ('hospital', 'school') and not keep(np.array([shapely.Point(x, z)], object))[0]: continue
    seenat.append((k, x, z)); ASSET[k].append([e['type'][0] + str(e['id']), nm, loc, round(x * 10), round(z * 10), 1 if re.search('metro|subway|underground', nm + t.get('network', '') + t.get('station', ''), re.I) or t.get('subway') == 'yes' else 2 if re.search('rail|junction', nm, re.I) or t.get('train') else 0])
# Rescue 1122 is Pakistan's fire and rescue service. Stations the map tags as something else are still stations.
named = [(b['n'], *shapely.get_coordinates(shapely.centroid(b['g']))[0]) for b in B if b['n'][0]] + [(label(q[1], q[2]), a.x, a.y) for q, a in zip(r, g) if q[1] and not rounded(q)]
if NYC:
    for k, l in (('hydrant', J('5bgh-vtsn')), ('basin', J('2w2g-fk3i'))):
        for e in l:
            if e.get('the_geom') and e.get('unitid'):
                x, z = map(float, xz(*e['the_geom']['coordinates'][:2]))
                if shapely.contains_xy(BOX, x, z): ASSET[k].append([e['unitid'], f"{'Hydrant' if k == 'hydrant' else 'Catch basin'} {e['unitid']}", '', round(x * 10), round(z * 10), 0])
for (nm, loc), x, z in named if len(ASSET['fire']) < 3 or 'rise' not in SPEC else []:
    if not re.search(r'rescue\s*1122|fire (station|brigade)', nm, re.I) or re.search(r'\bold\b|academy|extinguisher|office', nm, re.I) or not shapely.contains_xy(BOX, x, z) or any(j == 'fire' and math.hypot(x - u, z - v) < 250 for j, u, v in seenat): continue
    seenat.append(('fire', x, z)); ASSET['fire'].append([f'n{round(x)}_{round(z)}', nm, loc, round(x * 10), round(z * 10), 0])
KIND = {'power_tower': 'pylon', 'traffic_signals': 'signal', 'bus_stop': 'stop', 'generator': 'solar', 'helipad': 'helipad', 'fountain': 'fountain', 'viewpoint': 'view', 'water_tower': 'tower', 'drinking_water': 'tap', 'communication_tower': 'mast'}; SPOT = {k: [] for k in KIND.values()}; LINES = {'power': [], 'rail': [], 'stream': [], 'wall': []}
r, g = table('infra', f'class, {ANYNAME}')
for q, a in zip(r, g):
    if q[1] in KIND: p = a.centroid; nm = label(q[2], q[3])[0]; SPOT[KIND[q[1]]].append([round(p.x * 10), round(p.y * 10), nm if q[1] in ('bus_stop', 'viewpoint', 'fountain') and len(nm) < 50 and not re.search(r'h\s*#|house', nm, re.I) else '', round(a.area)]) if shapely.contains_xy(BOX, p.x, p.y) else None
    elif q[1] == 'power_line' and a.geom_type == 'LineString': LINES['power'].append(a)
LINES['rail'] = RAIL; LINES['stream'] = main + small
def flatline(l):
    o = []
    for a in l:
        a = shapely.intersection(shapely.simplify(a, 1), BOX)
        for q in (a.geoms if hasattr(a, 'geoms') else [a]):
            if q.geom_type == 'LineString' and q.length > 5: o.append([int(round(v * 10)) for v in np.asarray(q.coords).ravel()])
    return o

# ---- write: columns of numbers, bytes of each column kept together so they pack small
SEC, blob = {}, bytearray()
def put(k, a, dtype):
    a = np.asarray(a); assert a.min(initial=0) >= np.iinfo(dtype).min and a.max(initial=0) <= np.iinfo(dtype).max, k; b = a.astype('<' + np.dtype(dtype).str[1:]); s = b.itemsize
    SEC[k] = [np.dtype(dtype).name, len(blob), int(b.size)]; blob.extend(np.frombuffer(b.tobytes(), 'uint8').reshape(-1, s).T.tobytes())
delta = lambda a: np.diff(np.r_[0, np.asarray(a, 'int64')])
put('ground', np.diff(np.c_[np.zeros(NZ, 'int32'), GROUND.astype('int32')], axis=1).ravel().astype('int32'), 'int16' if np.abs(np.diff(GROUND.astype('int32'), axis=1)).max() < 32000 and np.abs(GROUND[:, 0]).max() < 32000 else 'int32'); put('trees', TREES.ravel(), 'uint8')
ctr = np.round(c * 10).astype('int64'); put('bx', delta(ctr[:, 0]), 'int32'); put('bz', delta(ctr[:, 1]), 'int32'); rn, vn, vx, vz = [], [], [], []
for b, (cx, cz) in zip(B, ctr):
    a = shapely.geometry.polygon.orient(b['g']); rr = [a.exterior] + [q for q in a.interiors if shapely.Polygon(q).area > 20]; rn.append(len(rr)); px_, pz_ = cx, cz
    for q in rr:
        o = np.round(np.asarray(q.coords)[:-1] * 10).astype('int64'); vn.append(len(o))
        for x, z in o: vx.append(x - px_); vz.append(z - pz_); px_, pz_ = x, z
put('rings', rn, 'uint8'); put('verts', vn, 'uint16'); put('vx', vx, 'int32' if max(map(abs, vx)) > 32000 else 'int16'); put('vz', vz, 'int32' if max(map(abs, vz)) > 32000 else 'int16')
put('h', [round(b['h'] * 10) for b in B], 'uint16'); put('he', [b['he'] for b in B], 'uint8'); put('ai', [b['ai'] for b in B], 'uint8'); put('bseg', near, 'int32')
classes = sorted({b['cls'] for b in B}); put('cls', [classes.index(b['cls']) for b in B], 'uint8'); put('fl', [min(255, b['fl']) for b in B], 'uint8')
if NYC: put('y', NYC['y'], 'uint16'); put('lu', NYC['lu'], 'uint8'); put('un', NYC['un'], 'uint16')
for k, i in (('sk', 0), ('so', 5), ('slv', 6), ('sv', 7), ('slink', 8)): put(k, [s[i] for s in SEG], 'uint8')
put('sn', [s[1] for s in SEG], 'uint16'); put('sl', [s[2] for s in SEG], 'uint16'); put('sa', delta([s[3] for s in SEG]), 'int32'); put('sb', delta([s[4] for s in SEG]), 'int32'); put('sp', [len(s[9]) for s in SEG], 'uint16')
xy = np.round(np.concatenate([np.array(s[9]) for s in SEG]) * 10).astype('int64'); put('px', delta(xy[:, 0]), 'int32'); put('pz', delta(xy[:, 1]), 'int32')
where = {id(b): i for i, b in enumerate(B)}; info = [[i, *b['n'], b['rec'].split('@')[0] if b['rec'] and not b['ai'] else ''] for i, b in enumerate(B) if b['n'][0]]; shape = [[i, b['rs'], round(b['rh'], 1), round(b['rd']), round(b['lo'], 1), b.get('part', 0), *([where[id(b['own'])]] if 'own' in b else [])] for i, b in enumerate(B) if b['rs'] or b['lo'] or b.get('part')]
he = np.array([-1 if b.get('part') == 1 else b['he'] for b in B]); count = np.bincount(key.astype(int), minlength=CX * CZ).tolist()
meta = dict(v=2, id=ID, covers=SPEC['covers'], built=time.strftime('%Y-%m-%d'), release=RELEASE, origin=dict(lat=LAT, lon=LON, mx=MX, my=MY), box=SPEC['box'], grid=dict(nx=NX, nz=NZ, cell=CELL, x0=X0, z0=Z0, scale=SCALE), chunks=dict(size=CH, nx=CX, nz=CZ, count=count), treeGrid=dict(nx=TNX, nz=TNZ, cell=TREE), sections=SEC, names=names, kinds=KINDS, classes=classes, nodes=len(nodes),
    buildings=info, shapes=shape, lakes=runs(LAKE), streams=runs(STREAM), sea=runs(SEA), areas=areas, quarters=Q, groups=[k for k, _ in GROUP], cats=CATS, places=P, assets=ASSET, spots=SPOT, lines={k: flatline(v) for k, v in LINES.items()}, rise=RISE, lift=LIFT, ground=SOIL, unsure=SPEC.get('unsure'), listed=LISTED, addresses='\n'.join(NYC['ad']) if NYC else None, uses=USES if NYC else None,
    heights=dict(measured=int((he == 0).sum()), floors=int((he == 1).sum()), satellite=int((he == 3).sum()), radar=int((he == 4).sum()), estimated=int((he == 2).sum())), outlines=dict(map=sum(b['ai'] == 0 and b.get('part') != 1 for b in B), google=sum(b['ai'] == 1 for b in B), microsoft=sum(b['ai'] == 2 for b in B)), check=dict(n=len(check), half=round(float(np.median([abs(a - b) for a, b in check])), 1)) if check else None)
for f, b in ((f'{ID}.full.json.gz', json.dumps(meta, ensure_ascii=False, separators=(',', ':')).encode()), (f'{ID}.full.bin.gz', bytes(blob))):
    (DATA / (f + '.new')).write_bytes(gzip.compress(b, 9, mtime=0)); log(f, len(b) // 1024, 'KB, packed', (DATA / (f + '.new')).stat().st_size // 1024, 'KB')
for f in (f'{ID}.full.json.gz', f'{ID}.full.bin.gz'): (DATA / (f + '.new')).replace(DATA / f) # both at once, so the page never reads half a city
