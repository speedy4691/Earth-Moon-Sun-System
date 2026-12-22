// Events to jump to, from Astronomy Engine's searches.
//   placeEvents: for a place on Earth, the Sun's and the Moon's rising, setting, and highest and lowest
//     (upper and lower transit: "noon" and "midnight"), the next of each after an instant, or the last
//     before it.
//   spaceEvents: the Moon's four phases, the equinoxes and solstices, Earth's perihelion and aphelion,
//     and the Moon's perigee and apogee, the last before an instant and the next after it.
// Rising and setting are as almanacs give them: the top edge of the disc on the horizon, with the
// atmosphere's refraction; with `refraction` off (the settings' Refraction), the geometric ones: the
// centre of the disc on the horizon, no air.
// (searched up to 90 days ahead for the Sun, 30 for the Moon: north of the Arctic Circle the Sun
// neither rises nor sets for weeks around the solstices, and the Moon for days each month)
const riseSet = (body, o, dir, t, limit, refr) => refr ? A.SearchRiseSet(body, o, dir, t, limit) : A.SearchAltitude(body, o, dir, t, limit, 0);

import { A } from './ephemeris.js';

const DAY = 86400000;
const T = ms => A.MakeTime(new Date(ms));
const ms = t => t.date.getTime();

export const PLACE_EVENTS = [
  { key: 'sunrise', body: 'Sun', label: 'Sunrise', find: (o, t, d, r) => riseSet(A.Body.Sun, o, +1, t, d * 90, r) },
  { key: 'sunnoon', body: 'Sun', label: 'Solar noon', find: (o, t, d) => A.SearchHourAngle(A.Body.Sun, o, 0, t, d).time },
  { key: 'sunset', body: 'Sun', label: 'Sunset', find: (o, t, d, r) => riseSet(A.Body.Sun, o, -1, t, d * 90, r) },
  { key: 'sunmid', body: 'Sun', label: 'Solar midnight', find: (o, t, d) => A.SearchHourAngle(A.Body.Sun, o, 12, t, d).time },
  { key: 'moonrise', body: 'Moon', label: 'Moonrise', find: (o, t, d, r) => riseSet(A.Body.Moon, o, +1, t, d * 30, r) },
  { key: 'moonnoon', body: 'Moon', label: 'Lunar noon', find: (o, t, d) => A.SearchHourAngle(A.Body.Moon, o, 0, t, d).time },
  { key: 'moonset', body: 'Moon', label: 'Moonset', find: (o, t, d, r) => riseSet(A.Body.Moon, o, -1, t, d * 30, r) },
  { key: 'moonmid', body: 'Moon', label: 'Lunar midnight', find: (o, t, d) => A.SearchHourAngle(A.Body.Moon, o, 12, t, d).time },
];

/** the next (dir +1) or last (dir −1) of each event at the place, from instant `at` */
export function placeEvents(place, at, dir, refraction = true) {
  const o = new A.Observer(place.lat, place.lon, 0), t = T(at + dir * 60000);   // a minute on, so a jump moves on
  return PLACE_EVENTS.map(e => {
    let r = null;
    try { r = e.find(o, t, dir, refraction); } catch { r = null; }
    return { ...e, ms: r ? ms(r) : null };
  });
}

/** altitude and azimuth (degrees, with refraction unless turned off) of a body seen from the place at instant `at` */
export function placeHorizon(place, body, at, refraction = true) {
  const o = new A.Observer(place.lat, place.lon, 0), t = T(at);
  const e = A.Equator(A.Body[body], t, o, true, true), h = A.Horizon(t, o, e.ra, e.dec, refraction ? 'normal' : undefined);
  return { alt: h.altitude, az: h.azimuth };
}

const when = e => e && ms(e.time ?? e);

export const SPACE_EVENTS = [
  { group: 'Moon', key: 'new', label: 'New moon', lon: 0 },
  { group: 'Moon', key: 'first', label: 'First quarter', lon: 90 },
  { group: 'Moon', key: 'full', label: 'Full moon', lon: 180 },
  { group: 'Moon', key: 'last', label: 'Last quarter', lon: 270 },
  { group: 'Moon', key: 'perigee', label: 'Perigee', note: 'Moon nearest Earth' },
  { group: 'Moon', key: 'apogee', label: 'Apogee', note: 'Moon farthest from Earth' },
  { group: 'Earth', key: 'equinox', label: 'Equinox' },
  { group: 'Earth', key: 'solstice', label: 'Solstice' },
  { group: 'Earth', key: 'perihelion', label: 'Perihelion', note: 'Earth nearest the Sun' },
  { group: 'Earth', key: 'aphelion', label: 'Aphelion', note: 'Earth farthest from the Sun' },
  { group: 'Eclipses', key: 'lunarEcl', label: 'Lunar eclipse', note: 'Partial or total' },
  { group: 'Eclipses', key: 'totalEcl', label: 'Total solar eclipse', note: 'Hybrid ones included' },
  { group: 'Eclipses', key: 'annularEcl', label: 'Annular solar eclipse' },
];

// Eclipses: Astronomy Engine searches only forward, so a list is made once for ±6 years around the
// clock and made again when the clock gets within 3 years of either end. Instants are the greatest
// eclipse; the kind goes with each ('total', 'partial', 'annular', 'hybrid').
let eclCache = null;
function eclipses(at) {
  if (eclCache && at > eclCache.lo + 3 * 365 * DAY && at < eclCache.hi - 3 * 365 * DAY) return eclCache;
  const lo = at - 6 * 365 * DAY, hi = at + 6 * 365 * DAY, lunar = [], solar = [];
  let e = A.SearchLunarEclipse(T(lo));
  while (ms(e.peak) < hi) { if (e.kind !== 'penumbral') lunar.push({ ms: ms(e.peak), kind: e.kind }); e = A.NextLunarEclipse(e.peak); }
  let s = A.SearchGlobalSolarEclipse(T(lo));
  while (ms(s.peak) < hi) { solar.push({ ms: ms(s.peak), kind: s.kind }); s = A.NextGlobalSolarEclipse(s.peak); }
  return eclCache = { lo, hi, lunar, solar };
}
// the last before `at` and the next after it in a sorted list of { ms, kind }, a minute's margin each side
function around(list, at) {
  const prev = [...list].reverse().find(x => x.ms < at - 60000), next = list.find(x => x.ms > at + 60000);
  return { prev: prev?.ms ?? null, next: next?.ms ?? null, prevKind: prev?.kind, nextKind: next?.kind };
}

/** for each event, { prev, next } instants (ms) around `at` */
export function spaceEvents(at) {
  const out = {}, t = T(at);
  for (const e of SPACE_EVENTS) {
    try {
      if (e.lon !== undefined) {
        // phase searches go either way; a minute's margin so that standing on one finds the one beyond
        out[e.key] = { prev: when(A.SearchMoonPhase(e.lon, T(at - 60000), -40)), next: when(A.SearchMoonPhase(e.lon, T(at + 60000), 40)) };
      } else if (e.key === 'perigee' || e.key === 'apogee') {
        const kind = e.key === 'perigee' ? 0 : 1, list = [];
        let a = A.SearchLunarApsis(T(at - 40 * DAY));
        for (let i = 0; i < 8; i++) { if (a.kind === kind) list.push(ms(a.time)); a = A.NextLunarApsis(a); }
        out[e.key] = { prev: [...list].reverse().find(x => x < at - 60000) ?? null, next: list.find(x => x > at + 60000) ?? null };
      } else if (e.key === 'perihelion' || e.key === 'aphelion') {
        const kind = e.key === 'perihelion' ? 0 : 1, list = [];
        let a = A.SearchPlanetApsis(A.Body.Earth, T(at - 400 * DAY));
        for (let i = 0; i < 6; i++) { if (a.kind === kind) list.push(ms(a.time)); a = A.NextPlanetApsis(A.Body.Earth, a); }
        out[e.key] = { prev: [...list].reverse().find(x => x < at - 60000) ?? null, next: list.find(x => x > at + 60000) ?? null };
      } else if (e.group === 'Eclipses') {
        const E = eclipses(at);
        out[e.key] = e.key === 'lunarEcl' ? around(E.lunar, at)
          : around(E.solar.filter(x => e.key === 'totalEcl' ? x.kind === 'total' || x.kind === 'hybrid' : x.kind === 'annular'), at);
      } else {
        const y = new Date(at).getUTCFullYear(), list = [];
        for (const yy of [y - 1, y, y + 1]) {
          const s = A.Seasons(yy);
          if (e.key === 'equinox') list.push(ms(s.mar_equinox), ms(s.sep_equinox));
          else list.push(ms(s.jun_solstice), ms(s.dec_solstice));
        }
        list.sort((a, b) => a - b);
        out[e.key] = { prev: [...list].reverse().find(x => x < at - 60000) ?? null, next: list.find(x => x > at + 60000) ?? null };
      }
    } catch { out[e.key] = { prev: null, next: null }; }
  }
  return out;
}
