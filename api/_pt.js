// Heures de prière côté serveur : le même calcul que dans l'application (index.html, ptCalc / ptAdj).
// Méthode : Fajr 18°, Icha 17° (Ligue islamique mondiale), Asr ombre = 1 (malikite), + réglages de l'administrateur.
const NAMES = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
function ptCalc(date, lat, lng) {
  const R = Math.PI / 180, sin = d => Math.sin(d * R), cos = d => Math.cos(d * R), tan = d => Math.tan(d * R), asin = x => Math.asin(x) / R,
    acos = x => Math.acos(Math.max(-1, Math.min(1, x))) / R, atan2 = (y, x) => Math.atan2(y, x) / R, fix = (a, b) => { a = a - b * Math.floor(a / b); return a < 0 ? a + b : a; };
  let y = date.getUTCFullYear(), m = date.getUTCMonth() + 1; const d = date.getUTCDate(); if (m <= 2) { y--; m += 12; }
  const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4), jd0 = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5 - lng / 360;
  const sun = jd => { const D = jd - 2451545, g = fix(357.529 + .98560028 * D, 360), q = fix(280.459 + .98564736 * D, 360), L = fix(q + 1.915 * sin(g) + .02 * sin(2 * g), 360), e = 23.439 - .00000036 * D, RA = atan2(cos(e) * sin(L), cos(L)) / 15; return { dec: asin(sin(e) * sin(L)), eq: q / 15 - fix(RA, 24) }; };
  const mid = t => { const s = sun(jd0 + t); return fix(12 - s.eq, 24); };
  const ang = (a, t, ccw) => { const s = sun(jd0 + t), n = mid(t), T = acos((-sin(a) - sin(s.dec) * sin(lat)) / (cos(s.dec) * cos(lat))) / 15; return n + (ccw ? -T : T); };
  const asr = (f, t) => { const s = sun(jd0 + t), a = -Math.atan(1 / (f + tan(Math.abs(lat - s.dec)))) / R; return ang(a, t); };
  let t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, maghrib: 18, isha: 18 };
  for (let k = 0; k < 2; k++) { const p = {}; for (const x in t) p[x] = t[x] / 24; t = { fajr: ang(18, p.fajr, 1), sunrise: ang(.833, p.sunrise, 1), dhuhr: mid(p.dhuhr), asr: asr(1, p.asr), maghrib: ang(.833, p.maghrib), isha: ang(17, p.isha) }; }
  const base = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()), o = {};
  for (const x in t) { const h = t[x] - lng / 15 + (x === 'dhuhr' ? 1 / 60 : 0) + (x === 'maghrib' ? 2 / 60 : 0); o[x] = new Date(base + Math.round(h * 3600) * 1000); }
  return o;
}
function ptOff(d, tz) {
  try { const g = {}; new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).forEach(x => { g[x.type] = x.value; });
    return Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour % 24, +g.minute, +g.second) - d.getTime(); } catch (e) { return 0; }
}
function ptDay(now, tz) {
  try { const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)); }
  catch (e) { return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12)); }
}
function ptAdj(o, day, tz, pt) {
  const a = pt || {}, of = a.o || {}, fx = a.x || {};
  NAMES.forEach(k => {
    if (fx[k]) { const hm = String(fx[k]).split(':'), guess = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), +hm[0], +hm[1]); o[k] = new Date(guess - ptOff(new Date(guess), tz)); }
    else if (of[k]) o[k] = new Date(o[k].getTime() + of[k] * 6e4);
  });
  return o;
}
function ptFmt(d, tz) { try { return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: tz }); } catch (e) { return d.toISOString().slice(11, 16); } }
function okTz(tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch (e) { return false; } }
module.exports = { NAMES, ptCalc, ptAdj, ptDay, ptFmt, okTz };
