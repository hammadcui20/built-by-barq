// Public live feeds. Each one reports its own state, so a dead feed never looks like a fresh reading.
const NOAA = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?datum=NAVD&units=metric&time_zone=gmt&format=json&application=CityTwin&';
const NYC = 'https://data.cityofnewyork.us/resource/';
const json = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
const utc = (t) => new Date(t.replace(' ', 'T') + ':00Z');

/** The city publishes New York time without saying so. Read it as that, wherever the viewer is. */
export function newYork(text) {
  const guess = new Date(text.slice(0, 19) + 'Z'), p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(guess).map((x) => [x.type, +x.value]));
  return new Date(2 * guess - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second));
}
export function startLive(city, spec, onChange) {
  const { lat, lon, mx, my } = city.origin, { nx, nz, cell, x0, z0 } = city.grid;
  const xz = (la, lo) => ({ x: (lo - lon) * mx, z: -(la - lat) * my }), inside = (p) => p.x > x0 && p.z > z0 && p.x < x0 + (nx - 1) * cell && p.z < z0 + (nz - 1) * cell;
  const feeds = {};
  function feed(id, every, load) {
    const f = feeds[id] = { state: 'loading', value: null, at: null, error: null, run: null };
    f.run = async () => { try { const { value, at } = await load(); Object.assign(f, { state: 'ok', value, at, error: null }); } catch (e) { Object.assign(f, { state: 'error', error: e.name === 'TimeoutError' ? 'timed out' : e.message }); } onChange(id, f); };
    f.run(); setInterval(() => { if (!document.hidden) f.run(); }, every);
  }
  if (spec.tide) feed('tide', 6 * 60e3, async () => {
    const gauge = `station=${spec.tide.station}&`, d = await json(NOAA + gauge + 'date=latest&product=water_level'); if (!d.data?.[0]?.v) throw new Error('no reading');
    const next = await json(NOAA + gauge + 'date=today&range=36&product=predictions&interval=hilo').catch(() => null);
    const high = next?.predictions?.find((p) => p.type === 'H' && utc(p.t) > new Date());
    return { value: { level: +d.data[0].v, high: high ? { level: +high.v, at: utc(high.t) } : null }, at: utc(d.data[0].t) };
  });
  if (!spec.nyc) {
    // The Norwegian institute publishes a free forecast for the whole planet. It is a forecast, so the page calls it one.
    feed('weather', 30 * 60e3, async () => {
      const d = await json(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`), now = Date.now(), t = d.properties.timeseries.reduce((a, b) => Math.abs(new Date(b.time) - now) < Math.abs(new Date(a.time) - now) ? b : a), v = t.data.instant.details;
      return { value: { temp: v.air_temperature ?? null, wind: v.wind_speed == null ? null : v.wind_speed * 3.6, forecast: true }, at: new Date(d.properties.meta.updated_at) };
    });
    return feeds;
  }
  feed('weather', 10 * 60e3, async () => {
    // The heliport inside the model first, then Central Park if it has no temperature.
    let p = null, from = 'the Downtown heliport'; try { p = (await json('https://api.weather.gov/stations/KJRB/observations/latest')).properties; } catch {}
    if (p?.temperature?.value == null || Date.now() - new Date(p.timestamp) > 3 * 36e5) { p = (await json('https://api.weather.gov/stations/KNYC/observations/latest')).properties; from = 'Central Park'; }
    return { value: { temp: p.temperature.value, wind: p.windSpeed.value, rain: p.precipitationLastHour?.value ?? null, text: p.textDescription, from }, at: new Date(p.timestamp) };
  });
  let docks = null;
  feed('bikes', 60e3, async () => {
    docks ??= (await json('https://gbfs.citibikenyc.com/gbfs/en/station_information.json')).data.stations.map((s) => ({ id: s.station_id, n: s.name, cap: s.capacity, ...xz(s.lat, s.lon) })).filter(inside);
    const st = await json('https://gbfs.citibikenyc.com/gbfs/en/station_status.json'), by = new Map(st.data.stations.map((s) => [s.station_id, s]));
    return { value: docks.map((d) => { const s = by.get(d.id) || {}; return { ...d, bikes: s.num_bikes_available ?? null, ebikes: s.num_ebikes_available ?? null, free: s.num_docks_available ?? null }; }), at: new Date(st.last_updated * 1000) };
  });
  feed('traffic', 5 * 60e3, async () => {
    const rows = await json(NYC + 'i4gi-tjb9.json?' + new URLSearchParams({ $limit: '400', $order: 'data_as_of DESC', borough: 'Manhattan', $select: 'link_id,speed,data_as_of,link_points,link_name' })), seen = new Map();
    for (const r of rows) {
      if (seen.has(r.link_id)) continue;
      const pts = (r.link_points || '').split(' ').map((p) => p.split(',').map(Number)).filter((p) => p.length === 2 && Math.abs(p[0] - lat) < 0.2 && Math.abs(p[1] - lon) < 0.2).map((p) => xz(...p)).filter(inside);
      if (pts.length) seen.set(r.link_id, { id: r.link_id, n: r.link_name.replace(/\s+/g, ' '), kmh: Math.round(+r.speed * 1.609), ...pts[pts.length >> 1], at: newYork(r.data_as_of).toISOString() });
    }
    if (!rows.length) throw new Error('no rows');
    return { value: [...seen.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))), at: newYork(rows[0].data_as_of) };
  });
  return feeds;
}
