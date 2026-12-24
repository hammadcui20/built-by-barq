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

Ready to open: Amsterdam, Cairo, Cape Town, Dubai, Hong Kong, Islamabad, Istanbul, Karachi, Lagos, Lahore, London, Mumbai, Murree, Naran (Kaghan Valley), New York, Paris, Rawalpindi, Rio de Janeiro, San Francisco, Singapore, Sydney, Tokyo and Toronto. Each is a 1.6 km square of the centre.

**Any other place:** open the picker, type a town, district or address and choose a result. The browser builds it from open map data and keeps the last six. The map and place-search services are free, shared and sometimes busy, so for a demo use a city from the list.

**To add a city to the list:** add a line to `js/cities.js`, then run the command below with its id. It needs Node 22 and no keys. For places the map covers thinly, `js/cities.js` explains three extra settings: `outlines`, `hills` and `river`.

```bash
node citytwin/tools/build-city.mjs paris
```

What a city can do depends on what its data holds, and the interface leaves out what it cannot answer:

- **Heights** come from the map, or from the number of floors, or are estimated from neighbours. "Colour buildings by: How the height is known" shows which is which. More than half are estimated in Istanbul, Cairo, Tokyo, Mumbai, Cape Town, Lagos and Hong Kong, and nearly all in the six Pakistani places.
- **Ground** is an aerial survey in New York, San Francisco, Toronto and London. Elsewhere it was measured by satellite, can be several metres out, and floods there are a rough guide. In Dubai it is too poor to use, so flooding is switched off.
- **Fire crews** need a mapped fire station inside the square. Cities without one show no drive times.
- **Missing buildings:** Cairo and Mumbai in particular are only partly mapped on OpenStreetMap.
- **Satellite-detected buildings:** in Lahore, Islamabad, Rawalpindi, Murree and Naran most buildings are not on OpenStreetMap yet. The gaps are filled with outlines a computer found in satellite images (Microsoft). They have no names, their heights are estimates, and their record says where they came from.
- **Mountain rivers:** the Kunhar at Naran falls too steeply for one flood level to describe it, so it is drawn (30 m wide, an assumption) but not flooded.

## What is real and what is modelled

New York has the richest data. The other cities use the OpenStreetMap, ground and weather rows only (San Francisco also has a live tide gauge).

| Part | Source |
|---|---|
| Buildings, heights, ground levels, addresses, hydrants, catch basins, shoreline | NYC Open Data |
| Streets, services, subway entrances, substations, names | OpenStreetMap contributors (ODbL) |
| Buildings missing from the map, in five Pakistani places | Microsoft Global ML Building Footprints (ODbL) |
| Ground surface | Terrain Tiles on AWS, 5 m grid |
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
js/sim.js        the model: pure functions, no DOM
js/scene.js      the 3D view (three.js, vendored in vendor/)
js/live.js       live feeds
js/command.js    search and plain-language commands
js/main.js       the interface
data/            New York by tools/build-data.mjs, the rest by tools/build-city.mjs
```

## Test and rebuild

```bash
node --test citytwin/test/*.mjs
```

```bash
node citytwin/tools/build-data.mjs
```

`build-data.mjs` rebuilds New York only. The files in `data/` are derived from OpenStreetMap and Microsoft’s outlines, so they stay under the ODbL.

## Before a commercial launch

Check the terms of each live feed, and keep the OpenStreetMap credit on screen (it is under "Where the data comes from").
