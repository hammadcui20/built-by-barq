# CityTwin

Working 3D twins of 23 cities and towns, and of any other place you type in. Click a building, street or utility asset to see its record, then flood it, close it, burst it or set it on fire and see what the city loses.

It is a static site: no build step, no server code, no API keys.

## Run it

```bash
npx serve citytwin
```

New York opens first. Click the city name to change city. `?city=paris` opens one directly, and `?at=38.7078,-9.1366&name=Lisbon` builds a place from its coordinates.

Any static file server works. Opening `index.html` straight from disk does not, because browsers block modules on `file://`.

## Cities

Ready to open: Amsterdam, Cairo, Cape Town, Dubai, Hong Kong, Islamabad, Istanbul, Karachi, Lagos, Lahore, London, Mumbai, Murree, Naran (Kaghan Valley), New York, Paris, Rawalpindi, Rio de Janeiro, San Francisco, Singapore, Sydney, Tokyo and Toronto.

Six are modelled at city scale, with trees, land use, places, areas and transport. The rest are a 1.6 km square of the centre.

| Whole city | Area | Buildings | Download | What it covers |
|---|---|---|---|---|
| Islamabad | 21 x 17 km | 191,323 | 5.6 MB | Sectors D-12 to I-16, the Blue Area, Bani Gala, Rawal Lake, the Margalla foothills |
| Rawalpindi | 17 x 14 km | 292,092 | 6.3 MB | The old city, Saddar, the cantonment, Satellite Town, Chaklala |
| Lahore | 15 x 18 km | 425,063 | 9.3 MB | The Walled City, Gulberg, Model Town, the Cantonment, the Ravi. Not the outer suburbs |
| Karachi | 16 x 15 km | 482,401 | 8.9 MB | The port, Saddar, Lyari, Clifton, Defence, part of Gulshan. Not the outer districts |
| Murree | 12 x 11 km | 34,095 | 1.6 MB | The hill town, Kashmir Point, Bhurban and the forest between them |
| Naran | 11 x 10 km | 2,193 | 0.4 MB | The town, the Kunhar river and Lake Saif-ul-Malook |

Lahore and Karachi use 550 to 620 MB of browser memory. That is fine on a laptop, but has not been tried on a real phone; use Islamabad or Murree for a phone demo.

**Any other place:** open the picker, type a town, district or address and choose a result. The browser builds it from open map data and keeps the last six. The map and place-search services are free, shared and sometimes busy, so for a demo use a city from the list.

**To add a city to the list:** add a line to `js/cities.js`, then run the command below with its id. It needs Node 22 and no keys. For places the map covers thinly, `js/cities.js` explains three extra settings: `outlines`, `hills` and `river`.

```bash
node citytwin/tools/build-city.mjs paris
```

What a city can do depends on what its data holds, and the interface leaves out what it cannot answer:

- **Heights** come from the map, from the number of floors, from satellite (whole cities), or are estimated from neighbours. "Colour buildings by: How the height is known" shows which is which. In Islamabad the satellite heights were checked against 488 buildings with a mapped height: half are within 2.0 m. In Karachi, against 51 buildings, half are within 6.4 m. More than half the heights are estimated in Istanbul, Cairo, Tokyo, Mumbai, Cape Town, Lagos and Hong Kong.
- **Ground** is an aerial survey in New York, San Francisco, Toronto and London. Elsewhere it was measured by satellite, can be several metres out, and floods there are a rough guide. In Dubai it is too poor to use, so flooding is switched off.
- **Fire crews** need a mapped fire station inside the square. Cities without one show no drive times.
- **Missing buildings:** Cairo and Mumbai in particular are only partly mapped on OpenStreetMap.
- **Satellite-detected buildings:** most buildings in the six whole cities were found by a computer in satellite images (Google and Microsoft). They have no names, and their record says where they came from.
- **Trees** in whole cities mark each 10 m square with canopy over 3 m. That is tree cover, not a count of trunks.
- **Streams** in whole cities all rise together by the amount you choose. A real storm would not do that.

## Explore

The Explore tab works in every city:

- **Tour the landmarks:** flies between hand-picked places.
- **Sun, shade and night:** the real sun for any date and time, with sunrise, sunset and shadows. Lit windows are drawn for effect.
- **Directions** and **How far can you get:** by car or on foot, avoiding streets the current scenario has shut. No live traffic.
- **Measure:** distance, area and height difference.
- **Try a new building:** place a block, set its size and see what it stands on and shades.
- **Stand in the street:** look around and walk at eye level.

## What is real and what is modelled

New York has the richest data. The other cities use the OpenStreetMap, ground and weather rows only (San Francisco also has a live tide gauge).

| Part | Source |
|---|---|
| Buildings, heights, ground levels, addresses, hydrants, catch basins, shoreline | NYC Open Data |
| Streets, services, subway entrances, substations, names | OpenStreetMap contributors (ODbL) |
| Whole cities: outlines, streets, land use, places | Overture Maps, holding OpenStreetMap, Google and Microsoft data |
| Whole cities: building heights | Google Open Buildings 2.5D Temporal, 2023 (CC BY 4.0) |
| Whole cities: tree cover | Meta and World Resources Institute canopy height (CC BY 4.0) |
| Ground surface | Terrain Tiles on AWS, 5 m grid, or 20 m for whole cities |
| Live tide at the Battery, and the Hurricane Sandy tide record | NOAA CO-OPS |
| Live weather, bike docks, traffic speeds | National Weather Service, Citi Bike, NYC DOT |
| Weather outside New York | MET Norway forecast |
| Place search | Nominatim, OpenStreetMap |
| **Water mains** | **Modelled:** one main per street, a valve at each junction |
| **Power areas** | **Modelled:** each building on its nearest substation |

Real utility networks are not public, and the interface says so wherever a modelled one appears. If a live feed stops, the reading shows its age or says "Unavailable".

## How the simulations work

- **Flood:** water spreads from the sea, river or lake into every cell it can reach below the chosen level, so low ground behind higher ground stays dry. No waves, pumps, drains, flood walls or timing.
- **Fire crews:** shortest drive over the street network from the stations inside the area, pedestrian streets included. Streets shut at 0.3 m of water or when you close them. No traffic, no call-handling time, no crews from outside the area.
- **Knock-on effects:** a substation trips when water reaches it, and a flooded station cannot answer.

It is for comparing scenarios and showing ideas, not for safety decisions.

The command box uses fixed patterns, not a language model. `js/command.js` lists what it understands.

## Files

```
index.html, app.css, tokens.css, base.css   the page
js/cities.js     the list of cities
js/places.js     which city is open, the picker, places built in the browser
js/build.js      turns map data into a city, in the browser or in Node
js/full.js       unpacks a whole city
js/sim.js        the model: pure functions, no DOM
js/explore.js    the Explore tab
js/sun.js        where the sun stands
js/scene.js      the 3D view (three.js, vendored in vendor/)
js/live.js       live feeds
js/command.js    search and plain-language commands
js/main.js       the interface
data/            New York by tools/build-data.mjs, squares by tools/build-city.mjs, *.full.* by tools/build-full.py
```

## Test and rebuild

```bash
node --test citytwin/test/*.mjs
```

```bash
node citytwin/tools/build-data.mjs
```

`build-data.mjs` rebuilds New York only. To rebuild a whole city, or add one, put its box in `tools/full-cities.json`, then:

```bash
pip install duckdb shapely numpy scipy rasterio pillow certifi
```

```bash
python citytwin/tools/build-full.py islamabad
```

The first run downloads its sources into `tools/.cache` and takes a few minutes; later runs take about a minute. The files in `data/` are derived from OpenStreetMap and the outlines above, so they stay under the ODbL.

## Before a commercial launch

Check the terms of each live feed, and keep the OpenStreetMap credit on screen (it is under "Where the data comes from").
