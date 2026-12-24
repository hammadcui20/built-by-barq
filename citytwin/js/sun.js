// Where the sun stands. The usual low-precision solar formulas, good to a fraction of a degree this century.
const R = Math.PI / 180;
/** Height above the horizon and compass direction, both in degrees, for a moment and a place. */
export function sunAt(date, lat, lon) {
  const d = date / 864e5 + 2440587.5 - 2451545, g = (357.529 + 0.98560028 * d) * R, q = 280.459 + 0.98564736 * d, L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * R, e = (23.439 - 0.00000036 * d) * R;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L)), sidereal = (280.46061837 + 360.98564736629 * d + lon) * R, h = sidereal - ra, p = lat * R;
  const alt = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(h)), az = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(h));
  return { alt: alt / R, az: (az / R + 360) % 360 };
}
/** The moment a wall clock in `zone` shows `minutes` past midnight on `day` (YYYY-MM-DD). */
export function moment(day, minutes, zone) {
  const want = Date.parse(day + 'T00:00Z') + minutes * 6e4; let t = want;
  for (let k = 0; k < 2; k++) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(t)).map((x) => [x.type, +x.value])); t += want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute); }
  return new Date(t);
}
/** Sunrise and sunset in minutes past local midnight, or null where the sun does neither that day. */
export function daylight(day, lat, lon, zone) {
  const h = (m) => sunAt(moment(day, m, zone), lat, lon).alt + 0.833, cross = (a, b) => { let lo = a, hi = b; if (h(lo) > 0 === h(hi) > 0) return null; for (let k = 0; k < 18; k++) { const c = (lo + hi) / 2; if (h(c) > 0 === h(lo) > 0) lo = c; else hi = c; } return Math.round(lo); };
  let noon = 720, top = -90; for (let q = 540; q <= 960; q += 10) if (h(q) > top) { top = h(q); noon = q; } return { rise: cross(Math.max(0, noon - 720), noon), set: cross(noon, Math.min(1439, noon + 720)), noon, top: top - 0.833 };
}
