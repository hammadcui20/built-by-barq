# CityTwin

A working 3D twin of Lower Manhattan. Click a building, street or utility asset to see its record, then flood it, close it, burst it or set it on fire and see what the city loses.

It is a static site: no build step, no server code, no API keys.

## Run it

```bash
npx serve citytwin
```

Any static file server works. Opening `index.html` straight from disk does not, because browsers block modules on `file://`.

## What is real and what is modelled

| Part | Source |
|---|---|
| Buildings, heights, ground levels, addresses, hydrants, catch basins, shoreline | NYC Open Data |
| Streets, services, subway entrances, substations, names | OpenStreetMap contributors (ODbL) |
| Ground surface | Terrain Tiles on AWS, 5 m grid |
| Live tide at the Battery, and the Hurricane Sandy tide record | NOAA CO-OPS |
| Live weather, bike docks, traffic speeds | National Weather Service, Citi Bike, NYC DOT |
| **Water mains** | **Modelled:** one main per street, a valve at each junction |
| **Power areas** | **Modelled:** each building on its nearest substation |

Real utility networks are not public, and the interface says so wherever a modelled one appears. If a live feed stops, the reading shows its age or says "Unavailable".

## How the simulations work

- **Flood:** water spreads from the harbour into every cell it can reach below the chosen level, so low ground behind higher ground stays dry. No waves, pumps, drains, flood walls or timing.
- **Fire crews:** shortest drive over the street network from the three stations in the area. Streets shut at 0.3 m of water or when you close them. No traffic, no call-handling time, no crews from outside the area.
- **Knock-on effects:** a substation trips when water reaches it, and a flooded station cannot answer.

It is for comparing scenarios and showing ideas, not for safety decisions.

The command box uses fixed patterns, not a language model. `js/command.js` lists what it understands.

## Files

```
index.html, app.css, tokens.css, base.css   the page
js/sim.js        the model: pure functions, no DOM
js/scene.js      the 3D view (three.js, vendored in vendor/)
js/live.js       live feeds
js/command.js    search and plain-language commands
js/main.js       the interface
data/            built by tools/build-data.mjs
```

## Test and rebuild

```bash
node --test citytwin/test/*.mjs
```

```bash
node citytwin/tools/build-data.mjs
```

To move the twin to another city, change `BOX` in `tools/build-data.mjs`, the tide station, and the three NYC dataset sources.

## Before a commercial launch

Check the terms of each live feed, and keep the OpenStreetMap credit on screen (it is under "Where the data comes from").
