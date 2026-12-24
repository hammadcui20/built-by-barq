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

All 23 are modelled at city scale, with trees, land use, places, areas and transport. The largest leave out their outer districts.

| City | Area | Buildings | Download | What it covers |
|---|---|---|---|---|
| Amsterdam | 18 x 14 km | 187,317 | 7.8 MB | The whole city inside the ring road, with Noord, Zuidoost and IJburg |
| Cairo | 21 x 18 km | 311,979 | 9.9 MB | Downtown, Islamic Cairo, Zamalek, Heliopolis, Giza and the pyramids |
| Cape Town | 18 x 14 km | 83,317 | 3.8 MB | The City Bowl, the Waterfront, the Atlantic Seaboard, Table Mountain and the southern suburbs to Rondebosch |
| Dubai | 28 x 30 km | 184,028 | 7.8 MB | The coast from Dubai Marina and Palm Jumeirah to Downtown, the Creek and Deira |
| Hong Kong | 19 x 20 km | 57,712 | 5.7 MB | Hong Kong Island, Kowloon, the harbour and Kwun Tong |
| Islamabad | 21 x 17 km | 191,263 | 5.6 MB | Every sector from D-12 to I-16, the Blue Area, Bani Gala, Rawal Lake and the Margalla foothills |
| Istanbul | 18 x 17 km | 280,292 | 8.3 MB | The old city, Beyoğlu, Şişli, Beşiktaş, Üsküdar, Kadıköy and the Bosphorus between them |
| Karachi | 16 x 16 km | 482,392 | 8.9 MB | The port, Saddar, Lyari, Clifton, Defence and Gulshan |
| Lagos | 19 x 23 km | 470,045 | 8.7 MB | Lagos Island, Victoria Island, Ikoyi, Lekki Phase 1 and the mainland up to Ikeja |
| Lahore | 15 x 18 km | 425,045 | 9.3 MB | The Walled City, Gulberg, Model Town, the Cantonment and the Ravi |
| London | 19 x 16 km | 419,824 | 14.1 MB | Inner London, from Hammersmith to Greenwich and from Hampstead to Brixton |
| Mumbai | 14 x 27 km | 216,198 | 6.2 MB | The island city from Colaba to Mahim, Bandra, Kurla and the airport |
| Murree | 12 x 11 km | 34,095 | 1.6 MB | The whole hill town, Kashmir Point, Pindi Point and the forest around them |
| Naran | 11 x 10 km | 2,193 | 0.4 MB | The town, the Kunhar river and Lake Saif-ul-Malook |
| New York | 11 x 24 km | 243,875 | 9.9 MB | All of Manhattan, with the parts of Brooklyn, Queens, the Bronx and New Jersey beside it |
| Paris | 19 x 11 km | 223,968 | 9.6 MB | All twenty arrondissements, both great woods and La Défense |
| Rawalpindi | 17 x 14 km | 292,092 | 6.3 MB | The old city, Saddar, the cantonment, Satellite Town and Chaklala |
| Rio de Janeiro | 16 x 18 km | 223,077 | 6.2 MB | Centro, the South Zone from Copacabana to Leblon, Tijuca, Maracanã and the port |
| San Francisco | 15 x 15 km | 169,677 | 6.0 MB | The whole city, the Golden Gate Bridge, Alcatraz and Treasure Island |
| Singapore | 28 x 20 km | 167,043 | 8.7 MB | The central region, Sentosa, Jurong East, Bishan, Bedok and the reservoirs |
| Sydney | 18 x 19 km | 211,225 | 7.7 MB | The city, the harbour, the eastern beaches, Manly, the Inner West and the airport |
| Tokyo | 15 x 14 km | 549,405 | 12.8 MB | The central wards, from Shibuya and Shinjuku to Sumida and the bay |
| Toronto | 21 x 18 km | 245,910 | 9.8 MB | The old city from High Park to the Beaches, the Toronto Islands, and north past Eglinton |

Each city takes 200 to 700 MB of browser memory on a desktop. London, Cairo, Tokyo and Karachi are the heaviest, so on an older phone start with a smaller one such as Cape Town or Hong Kong.

**Any other place:** open the picker, type a town, district or address and choose a result. The browser builds the 1.6 km around it from open map data and keeps the last six. The map and place-search services are free, shared and sometimes busy, so for a demo use a city from the list.

**To add a city to the list:** see “Test and rebuild” below.

What a city can do depends on what its data holds, and the interface leaves out what it cannot answer:

- **Heights** come from the map, the number of floors, Google's satellite heights, the neighbours, or a radar average of the block. "Colour buildings by: How the height is known" shows which is which. They are best in San Francisco and New York, where nine in ten are on the map. In Istanbul, Dubai and Sydney most are radar averages of a 90 m block, so towers without a mapped height look too low there.
- **Ground** is an aerial survey in New York, San Francisco, Toronto and London. Elsewhere it was measured from space. Near the coast, up to 30 m above the sea, a corrected map with roofs and trees taken out is used (DeltaDTM, half a metre out on average by its makers' own check). Above that, and in the inland places, it can be several metres out. Read floods there as a guide.
- **Fire crews** need a mapped fire station inside the model. Lagos has only a few on the map, so its drive times are long.
- **Missing buildings:** nobody has mapped every building, and some cities are thinner than others.
- **Satellite-detected buildings:** where people have not mapped a building, a computer often found it in satellite images (Google and Microsoft). These have no names, and their record says where they came from.
- **Landmarks mapped in sections**, such as the Eiffel Tower, are drawn from those sections and counted as one building.
- **Buildings over water** are taken to stand on a deck 2 m above it.
- **Trees** mark each 10 m square with canopy over 3 m. That is tree cover, not a count of trunks.
- **What rises** differs by city. By the sea it is the sea and every tidal reach joined to it, in metres above sea level. In Paris and Cairo it is the river, in Toronto the lake. In Amsterdam and the Pakistani places all water rises together, which a real storm would not do.

## Explore

The Explore tab works in every city:

- **Tour the landmarks:** flies between hand-picked places.
- **Sun, shade and night:** the real sun for any date and time, with sunrise, sunset and shadows. Lit windows are drawn for effect.
- **Directions** and **How far can you get:** by car or on foot, avoiding streets the current scenario has shut. No live traffic.
- **Measure:** distance, area and height difference.
- **Try a new building:** place a block, set its size and see what it stands on and shades.
- **Stand in the street:** look around and walk at eye level.

## What is real and what is modelled

New York has the richest data. San Francisco also has a live tide gauge.

| Part | Source |
|---|---|
| New York: year built, address, use, hydrants, catch basins | NYC Open Data |
| Fire stations, hospitals, schools, stations, substations | OpenStreetMap contributors (ODbL) |
| Outlines, streets, land use, places, names | Overture Maps, holding OpenStreetMap, Google and Microsoft data |
| Building heights not on the map | Google Open Buildings 2.5D Temporal, 2023 (CC BY 4.0), where it reaches |
| Block-average heights, the last resort | WSF 3D, German Aerospace Center, about 2012 (CC BY 4.0) |
| Tree cover | Meta and World Resources Institute canopy height (CC BY 4.0) |
| Ground up to 30 m above the sea, where there is no aerial survey | DeltaDTM v1.1, Deltares and TU Delft (CC BY 4.0), made from Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 |
| Ground elsewhere | Terrain Tiles on AWS, 20 m grid |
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
data/            the 23 cities, by tools/build-full.py, and the Sandy tide record
```

## Test and rebuild

```bash
node --test citytwin/test/*.mjs
```

The whole-city tests need memory. To run a few cities, set `CITY=paris,tokyo`.

To rebuild a city, or add one, put its box in `tools/full-cities.json`, add a line to `js/cities.js`, then:

```bash
pip install duckdb shapely numpy scipy rasterio pillow certifi
```

```bash
python citytwin/tools/build-full.py islamabad
```

The first run downloads its sources into `tools/.cache` and takes a few minutes; later runs take one to three. The files in `data/` are derived from OpenStreetMap and the outlines above, so they stay under the ODbL.

## Before a commercial launch

Check the terms of each live feed, and keep the OpenStreetMap credit on screen (it is under "Where the data comes from").
