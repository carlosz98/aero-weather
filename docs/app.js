/* Aero Weather — the working app.
 * Data: Open-Meteo (forecast, geocoding, air quality, history), the US National
 * Weather Service (alerts), RainViewer (radar), the MTA (subway alerts, if reachable).
 * Everything is fetched in the browser; nothing needs a key. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('aw:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('aw:' + k, JSON.stringify(v)); } catch {} },
};
const DEFAULT_CITY = { name: 'Queens', region: 'New York, United States', lat: 40.7282, lon: -73.7949, cc: 'US' };
const state = {
  city: store.get('city', DEFAULT_CITY),
  saved: store.get('saved', [DEFAULT_CITY, { name: 'Miami', region: 'Florida, United States', lat: 25.7743, lon: -80.1937, cc: 'US' },
    { name: 'Boston', region: 'Massachusetts, United States', lat: 42.3584, lon: -71.0598, cc: 'US' },
    { name: 'Santo Domingo', region: 'Dominican Republic', lat: 18.4719, lon: -69.8923, cc: 'DO' }]),
  unit: store.get('unit', 'F'),
  prefs: store.get('prefs', { rain: true, morning: true, freeze: true, severe: true, transit: false, music: false, wxsound: false, pops: true, pollen: true, sunscreen: true }),
  commute: store.get('commute', { leave: '08:00', back: '18:00', lines: ['7', 'E', 'F', 'M', 'R'] }),
  wx: null, aq: null, day: 0, hist: null,
};
document.body.classList.add('hv-c');

/* ── units ─────────────────────────────────────────────── */
const isC = () => state.unit === 'C';
const T = f => Math.round(isC() ? (f - 32) * 5 / 9 : f);
const deg = f => T(f) + '°';
const SPD = mph => isC() ? Math.round(mph * 1.609) + ' km/h' : Math.round(mph) + ' mph';
const spdN = mph => Math.round(isC() ? mph * 1.609 : mph);
const spdU = () => isC() ? 'km/h' : 'mph';
const PREC = inch => isC() ? +(inch * 25.4).toFixed(1) + ' mm' : (inch < 0.005 ? '0' : inch.toFixed(2)) + ' in';
const compass = d => ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(d / 45) % 8];
const compassShort = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];

/* ── time in the city's own zone ───────────────────────── */
const local = t => new Date((t + state.wx.utc_offset_seconds) * 1000);   // read with getUTC*
const hh = t => { const d = local(t), h = d.getUTCHours(); return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); };
const hm = t => { const d = local(t), h = d.getUTCHours(), m = d.getUTCMinutes(); return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
const dayName = (t, short = true) => local(t).toLocaleDateString('en-US', { weekday: short ? 'short' : 'long', timeZone: 'UTC' });
const nowT = () => Math.floor(Date.now() / 1000);

/* ── weather codes ─────────────────────────────────────── */
function kind(code, day = 1) {
  if (code <= 1) return day ? 'sun' : 'moon';
  if (code === 2) return day ? 'partly' : 'moon';
  if (code === 3 || code === 45 || code === 48) return 'cloud';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'rain';
}
const ICON = { sun: 'i-sun', moon: 'i-moon', partly: 'i-partly', cloud: 'i-cloud', rain: 'i-rain', snow: 'i-snow', storm: 'i-rain' };
const TEXT = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Cloudy', 45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
  56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow',
  75: 'Heavy snow', 77: 'Snow grains', 80: 'Rain showers', 81: 'Rain showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorms',
  96: 'Thunderstorms with hail', 99: 'Thunderstorms with hail' };
const txt = c => TEXT[c] || 'Cloudy';
const sunnyText = (c, day) => !day && c <= 1 ? 'Clear' : txt(c);
const use = (k) => `<svg><use href="#${ICON[k]}"/></svg>`;
const orb = (k, cls = 'gorb') => `<span class="${cls}" data-c="${k}">${use(k)}</span>`;

/* ── temperature → color ───────────────────────────────── */
const stops = [[20, [91, 140, 255]], [32, [57, 184, 245]], [42, [79, 209, 197]], [52, [126, 217, 87]], [64, [255, 201, 60]], [78, [255, 138, 60]]];
function tcol(t) {
  if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
  for (let k = 1; k < stops.length; k++) if (t <= stops[k][0]) {
    const [a, ca] = stops[k - 1], [b, cb] = stops[k], f = (t - a) / (b - a);
    return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * f))})`; }
  return `rgb(${stops.at(-1)[1]})`;
}

/* ── fetching ──────────────────────────────────────────── */
async function getJSON(url, ms = 15000) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(timer); }
}
const FC = 'https://api.open-meteo.com/v1/forecast';
function forecastURL({ lat, lon }) {
  const p = new URLSearchParams({ latitude: lat, longitude: lon, timezone: 'auto', timeformat: 'unixtime', past_days: 1, forecast_days: 8,
    temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,dew_point_2m,visibility,uv_index',
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,is_day,uv_index,pressure_msl',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,uv_index_max,wind_speed_10m_max,wind_direction_10m_dominant',
    minutely_15: 'precipitation', forecast_minutely_15: 8 });
  return FC + '?' + p;
}

/* ── loading screen ────────────────────────────────────── */
function loading(on, title, sub, retry = false) {
  document.body.classList.toggle('is-loading', on);
  if (title) $('ld-t').textContent = title;
  if (sub !== undefined) $('ld-s').textContent = sub;
  $('retry').classList.toggle('hidden', !retry);
}
$('retry').addEventListener('click', () => load(state.city));

let loadSeq = 0;
async function load(city, quiet = false) {
  const seq = ++loadSeq;
  if (!quiet) loading(true, 'Looking at the sky over ' + city.name, 'Getting the latest forecast');
  try {
    const wx = await getJSON(forecastURL(city));
    if (seq !== loadSeq) return;
    state.city = city; state.wx = wx; state.day = 0; state.hist = null; store.set('city', city);
    render();
    loading(false);
    // the rest arrives on its own
    loadAir(city); loadAlerts(city); loadRadar(); loadMTA(); refreshSaved(); checkNotices(); loadHoliday();
    if (document.querySelector('[data-view=plan]').classList.contains('on')) loadHistory();
  } catch (e) {
    if (seq !== loadSeq) return;
    if (quiet) return toast('cloud', 'Couldn\'t update', 'Check your connection; showing the last forecast.');
    loading(true, 'Couldn\'t reach the forecast', 'Check your connection and try again.', true);
  }
}

/* ── main render ───────────────────────────────────────── */
function idxNow() { const h = state.wx.hourly.time, t = nowT(); let i = h.findIndex(x => x > t) - 1; return Math.max(0, i); }
function todayIdx() { // daily index of "today" (index 0 is yesterday because of past_days=1)
  const d = state.wx.daily.time, t = nowT() + state.wx.utc_offset_seconds;
  let i = 0; for (let k = 0; k < d.length; k++) if (d[k] + state.wx.utc_offset_seconds <= t) i = k; return i;
}
function render() {
  const w = state.wx, c = w.current, D = w.daily, ti = todayIdx(), k = kind(c.weather_code, c.is_day);
  document.body.classList.toggle('night', !c.is_day);
  document.body.classList.toggle('raining', k === 'rain' || k === 'storm' || k === 'snow' || c.precipitation > 0);
  document.body.classList.toggle('overcast', k === 'cloud' || k === 'rain' || k === 'storm' || k === 'snow');
  document.body.classList.toggle('storm', k === 'storm');
  setHills(!c.is_day);
  renderLife();
  document.title = `${deg(c.temperature_2m)} ${state.city.name} · Aero Weather`;
  $('city').textContent = state.city.name.toLowerCase();
  $('city').style.fontSize = state.city.name.length > 11 ? `clamp(3rem, ${Math.max(6, 150 / state.city.name.length)}vw, 12rem)` : '';
  $('region').textContent = state.city.region || '';
  $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  $('temp').textContent = deg(c.temperature_2m);
  $('now-icon').innerHTML = `<use href="#${ICON[k]}"/>`;
  $('cond').textContent = sunnyText(c.weather_code, c.is_day);
  $('feels').textContent = 'Feels like ' + deg(c.apparent_temperature);
  $('hl').textContent = `High ${deg(D.temperature_2m_max[ti])}, low ${deg(D.temperature_2m_min[ti])}`;
  $('u-f').setAttribute('aria-pressed', !isC()); $('u-c').setAttribute('aria-pressed', isC());
  renderBrief(); renderHours(); renderRainNow(); renderCommute(); renderWeek(); renderToday(); renderDetails(); renderWidget(); renderSaved(); renderBot();
  fillPlanDays();
  if (document.querySelector('[data-view=hourly]').classList.contains('on')) drawCharts();
}
function setHills(night) {
  const g = document.querySelector('.hills g');
  if (!g.dataset.day) g.dataset.day = g.innerHTML;
  g.innerHTML = night ? '<path d="M0 200 C 300 140 620 160 900 210 S 1300 240 1440 180 V360 H0Z" fill="url(#hn)"/><path d="M0 200 C 300 140 620 160 900 210 S 1300 240 1440 180" fill="none" stroke="#7FD6FF" stroke-width="3" opacity=".35"/>' : g.dataset.day;
}

/* quick answers */
function renderBrief() {
  const w = state.wx, H = w.hourly, D = w.daily, ti = todayIdx(), i0 = idxNow();
  const endToday = D.time[ti + 1] ?? H.time.at(-1);
  const rest = H.time.map((t, i) => i).filter(i => i >= i0 && H.time[i] < endToday);
  const feelsMin = Math.min(...rest.map(i => H.apparent_temperature[i]), w.current.apparent_temperature);
  const gust = Math.max(...rest.map(i => H.wind_gusts_10m[i]), 0);
  let wear = feelsMin < 25 ? 'Heavy coat, hat and gloves' : feelsMin < 40 ? 'Warm coat and gloves' : feelsMin < 55 ? 'A jacket or sweater' : feelsMin < 68 ? 'A light layer' : 'T-shirt weather';
  const notes = []; if (gust >= 25) notes.push('windy'); if (feelsMin < w.current.apparent_temperature - 6) notes.push('colder later');
  const wetRest = rest.filter(i => H.precipitation_probability[i] >= 50 || H.precipitation[i] >= 0.01);
  if (wetRest.length && !/rain/i.test(wear)) wear = wear.replace('Warm coat', 'Warm waterproof coat');
  $('br-wear').textContent = wear;
  $('br-wear2').textContent = notes.length ? `Feels as low as ${deg(feelsMin)}, ${notes.join(' and ')}` : `Feels as low as ${deg(feelsMin)} today`;
  if (wetRest.length) {
    $('br-umb').textContent = `Umbrella from ${hh(H.time[wetRest[0]])} to ${hh(H.time[wetRest.at(-1)] + 3600)}`;
    $('br-umb2').textContent = `Up to ${Math.max(...wetRest.map(i => H.precipitation_probability[i]))}% chance of rain`;
  } else {
    $('br-umb').textContent = 'No umbrella today';
    const next = H.time.findIndex((t, i) => i >= i0 && t >= endToday && H.precipitation_probability[i] >= 50);
    $('br-umb2').textContent = next > 0 ? `Rain likely ${dayName(H.time[next], false) === dayName(endToday, false) ? 'tomorrow' : dayName(H.time[next], false)} around ${hh(H.time[next])}` : 'Dry for the next few days';
  }
  // best time: the nicest 2-hour window in daylight, today or tomorrow
  const score = i => -Math.abs(H.apparent_temperature[i] - 68) - H.precipitation_probability[i] * .6 - H.wind_speed_10m[i] * .8;
  let pool = rest.filter(i => H.is_day[i] && i + 1 < H.time.length && H.is_day[i + 1]), when = 'today';
  if (pool.length < 1) { const endTom = D.time[ti + 2]; pool = H.time.map((t, i) => i).filter(i => H.time[i] >= endToday && H.time[i] < endTom && H.is_day[i] && H.is_day[i + 1]); when = 'tomorrow'; }
  if (pool.length) {
    const best = pool.reduce((a, i) => score(i) + score(i + 1) > score(a) + score(a + 1) ? i : a, pool[0]);
    $('br-best').textContent = `Best time out${when === 'tomorrow' ? ' tomorrow' : ''}: ${hh(H.time[best]).replace(' ', '')} to ${hh(H.time[best] + 7200).replace(' ', '')}`;
    const t = H.apparent_temperature[best], p = H.precipitation_probability[best];
    $('br-best2').textContent = `${p >= 30 ? p + '% chance of rain' : 'Dry'}, feels like ${deg(t)}`;
  } else { $('br-best').textContent = 'Best time out: anytime'; $('br-best2').textContent = 'Not much changes today'; }
  const dy = D.temperature_2m_max[ti] - D.temperature_2m_max[ti - 1];
  const diff = Math.round(isC() ? Math.abs(dy) * 5 / 9 : Math.abs(dy));
  $('br-vs').textContent = diff < 2 ? 'About the same as yesterday' : `${diff}° ${dy < 0 ? 'colder' : 'warmer'} than yesterday`;
  $('br-vs2').textContent = `Yesterday reached ${deg(D.temperature_2m_max[ti - 1])}`;
  document.querySelector('.bico.warm svg use').setAttribute('href', dy < 0 ? '#b-down' : '#b-down');
  document.querySelector('.bico.warm svg').style.transform = dy < 0 ? '' : 'rotate(180deg)';
}

/* next 24 hours */
function renderHours() {
  const H = state.wx.hourly, i0 = idxNow(), D = state.wx.daily;
  const midnights = new Set(D.time.map(t => t));
  $('hours').innerHTML = Array.from({ length: 24 }, (_, n) => i0 + n).filter(i => i < H.time.length).map((i, n) => {
    const cur = n === 0 ? state.wx.current : null;
    const k = cur ? kind(cur.weather_code, cur.is_day) : kind(H.weather_code[i], H.is_day[i]), p = H.precipitation_probability[i], t = H.time[i];
    const tempNow = cur ? cur.temperature_2m : H.temperature_2m[i];
    const label = n === 0 ? 'Now' : midnights.has(t) ? dayName(t) : hh(t);
    return `<div data-c="${k}" style="--tc:${tcol(tempNow)}" class="hour${n ? '' : ' now-h'}${midnights.has(t) && n ? ' daybreak' : ''}"><time>${label}</time><div class="drop">${use(k)}</div><b>${deg(tempNow)}</b><span class="pp">${p >= 20 ? p + '%' : ''}</span></div>`;
  }).join('');
}

/* rain in the next 2 hours */
function renderRainNow() {
  const M = state.wx.minutely_15, H = state.wx.hourly;
  const t0 = nowT(), idx = M.time.map((t, i) => i).filter(i => M.time[i] + 900 > t0).slice(0, 8);
  const vals = idx.map(i => M.precipitation[i] || 0);
  const wet = vals.some(v => v >= 0.002);
  const card = document.querySelector('.rainnow');
  card.classList.toggle('dry', !wet);
  if (!wet) {
    const i0 = idxNow(), n = H.time.findIndex((t, i) => i > i0 && (H.precipitation_probability[i] >= 50 || H.precipitation[i] >= 0.01));
    $('rain-head').textContent = 'Dry for the next 2 hours.' + (n > 0 ? ` Next rain: ${dayName(H.time[n]) === dayName(t0) ? 'today' : dayName(H.time[n], false)} around ${hh(H.time[n])}.` : ' No rain in the forecast.');
  } else {
    const first = vals.findIndex(v => v >= 0.002), lastWet = vals.length - 1 - [...vals].reverse().findIndex(v => v >= 0.002);
    const snow = document.body.classList.contains('raining') && kind(state.wx.current.weather_code) === 'snow';
    const what = snow ? 'Snow' : Math.max(...vals) > 0.1 ? 'Heavy rain' : 'Light rain';
    $('rain-head').textContent = first === 0
      ? (lastWet < vals.length - 1 ? `${what}, easing off around ${hm(M.time[idx[lastWet]] + 900)}` : `${what} for at least the next 2 hours`)
      : `${what} starting around ${hm(M.time[idx[first]])}`;
    const top = Math.max(0.05, ...vals);
    $('bars').innerHTML = vals.map(v => `<i class="${v >= 0.002 ? '' : 'dry'}" style="height:${v >= 0.002 ? Math.max(14, v / top * 100) : 4}%" title="${PREC(v * 4)}/hr"></i>`).join('');
  }
}

/* commute */
const LINES = { 1: '#EE352E', 2: '#EE352E', 3: '#EE352E', 4: '#00933C', 5: '#00933C', 6: '#00933C', 7: '#B933AD', A: '#0039A6', C: '#0039A6', E: '#0039A6',
  B: '#FF6319', D: '#FF6319', F: '#FF6319', M: '#FF6319', G: '#6CBE45', J: '#996633', Z: '#996633', L: '#A7A9AC', N: '#FCCC0A', Q: '#FCCC0A', R: '#FCCC0A', W: '#FCCC0A', S: '#808183' };
const darkText = l => 'NQRW'.includes(l);
let mta = null; // null = not loaded, false = unreachable, object = {line: status}
function nextAt(hhmm) {
  const [h, m] = hhmm.split(':').map(Number), H = state.wx.hourly, now = nowT();
  const today0 = state.wx.daily.time[todayIdx()], t = today0 + h * 3600 + m * 60;
  const when = t > now - 1800 ? t : t + 86400;
  const i = H.time.findIndex(x => x > when) - 1;
  return { i: Math.max(0, i), when, tomorrow: when !== t };
}
function renderCommute() {
  const H = state.wx.hourly, C = state.commute;
  $('legs').innerHTML = [['Leave', 'leave'], ['Back', 'back']].map(([label, key]) => {
    const { i, tomorrow } = nextAt(C[key]), k = kind(H.weather_code[i], H.is_day[i]), p = H.precipitation_probability[i];
    const note = p >= 50 ? (k === 'snow' ? 'Snow likely' : 'Rain likely, bring the umbrella') : p >= 25 ? `${p}% chance of rain` : (H.wind_gusts_10m[i] >= 25 ? 'Dry, windy' : 'Dry');
    return `<div class="leg"><div><small>${label}</small><input type="time" value="${C[key]}" data-k="${key}" aria-label="${label} time"></div>${orb(k)}<div><strong>${note}</strong><div class="edit" style="cursor:default">${tomorrow ? 'Tomorrow' : 'Today'}</div></div><span class="t">${deg(H.temperature_2m[i])}</span></div>`;
  }).join('');
  $('legs').querySelectorAll('input').forEach(inp => inp.addEventListener('change', () => { state.commute[inp.dataset.k] = inp.value || state.commute[inp.dataset.k]; store.set('commute', state.commute); renderCommute(); }));
  renderLines();
}
function renderLines() {
  const C = state.commute;
  $('lines').innerHTML = C.lines.length ? C.lines.map(l => {
    let st = '<span class="st">Checking…</span>';
    if (mta === false) st = '<a href="https://www.mta.info/" target="_blank" rel="noopener">Status on mta.info</a>';
    else if (mta) { const s = mta[l]; st = s ? `<span class="st warn" title="${s.text.replace(/"/g, '&quot;')}">${s.type}</span>` : '<span class="st">Good service</span>'; }
    return `<div class="line"><span class="bullet" style="background:${LINES[l]};${darkText(l) ? 'color:#222' : ''}">${l}</span><span>${l} train</span><span style="margin-left:auto">${st}</span></div>`;
  }).join('') : '<p class="sub">No lines picked yet.</p>';
  $('linepick').innerHTML = Object.keys(LINES).map(l => `<button class="${C.lines.includes(l) ? 'on' : ''}" style="background:${LINES[l]};${darkText(l) ? 'color:#222' : ''}" data-l="${l}" aria-pressed="${C.lines.includes(l)}">${l}</button>`).join('');
}
$('linepick').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const l = b.dataset.l, L = state.commute.lines;
  state.commute.lines = L.includes(l) ? L.filter(x => x !== l) : [...L, l];
  store.set('commute', state.commute); renderLines();
});
const togglePick = () => { $('linepick').classList.toggle('hidden'); $('pick-lines').textContent = $('linepick').classList.contains('hidden') ? 'Choose your lines' : 'Done'; };
$('pick-lines').addEventListener('click', togglePick);
$('pick-lines').addEventListener('keydown', e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), togglePick()));
async function loadMTA() {
  const near = Math.abs(state.city.lat - 40.73) < 0.6 && Math.abs(state.city.lon + 73.93) < 0.7;
  document.querySelector('#legs').closest('.pane').querySelector('.commute > div:last-child').classList.toggle('hidden', !near);
  if (!near || mta) return;
  try {
    const j = await getJSON('https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fsubway-alerts.json', 10000);
    const now = nowT(), out = {};
    for (const e of j.entity || []) {
      const a = e.alert; if (!a) continue;
      const active = (a.active_period || []).some(p => (+p.start || 0) <= now && (!p.end || +p.end >= now));
      if (!active) continue;
      const type = a['transit_realtime.mercury_alert']?.alert_type || 'Service change';
      if (/planned|weekend|reduced|extra/i.test(type) && !/delay|suspend/i.test(type)) continue;
      const text = a.header_text?.translation?.find(t => t.language === 'en')?.text || type;
      for (const ie of a.informed_entity || []) if (ie.route_id && !out[ie.route_id]) out[ie.route_id.replace('X', '')] = { type: /delay/i.test(type) ? 'Delays' : /suspend/i.test(type) ? 'Suspended' : 'Changes', text };
    }
    mta = out;
  } catch { mta = false; }
  renderLines();
}

/* week */
function renderWeek() {
  const D = state.wx.daily, ti = todayIdx(), idx = D.time.map((t, i) => i).filter(i => i >= ti).slice(0, 7);
  const lo = Math.min(...idx.map(i => D.temperature_2m_min[i])) - 2, hi = Math.max(...idx.map(i => D.temperature_2m_max[i])) + 2;
  $('days').innerHTML = idx.map((i, n) => {
    const a = D.temperature_2m_min[i], b = D.temperature_2m_max[i], p = D.precipitation_probability_max[i] ?? 0, k = kind(D.weather_code[i]);
    return `<li><span class="d">${n ? dayName(D.time[i]) : 'Today'}</span>${orb(k)}<span class="p">${p >= 10 ? p + '%' : ''}</span><span class="lo">${deg(a)}</span>
      <span class="tube"><i style="left:${(a - lo) / (hi - lo) * 100}%;right:${100 - (b - lo) / (hi - lo) * 100}%;--tg:linear-gradient(90deg, ${tcol(a)}, ${tcol(b)})"></i></span><span class="hi">${deg(b)}</span></li>`;
  }).join('');
}

/* today card: sun path, moon */
function moonPhase(date = new Date()) {
  const synodic = 29.530588853, ref = Date.UTC(2000, 0, 6, 18, 14) / 864e5;
  const age = ((date.getTime() / 864e5 - ref) % synodic + synodic) % synodic, f = age / synodic;
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return names[Math.round(f * 8) % 8];
}
function renderToday() {
  const w = state.wx, D = w.daily, c = w.current, ti = todayIdx(), rise = D.sunrise[ti], set = D.sunset[ti], now = nowT();
  const len = set - rise, prog = Math.min(1, Math.max(0, (now - rise) / len));
  const day = now >= rise && now <= set;
  $('arc-done').setAttribute('stroke-dasharray', `${Math.round(prog * 100)} 100`);
  // position along the curve M18 118 C 90 -26 310 -26 382 118
  const t = day ? prog : .5, bz = (a, b, c2, d) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c2 + t ** 3 * d;
  const x = bz(18, 90, 310, 382) / 400, y = bz(118, -26, -26, 118) / 132;
  const s = $('arc-sun'); s.innerHTML = `<use href="#${day ? 'i-sun' : 'i-moon'}"/>`;
  s.style.left = `calc(${x * 100}% - 20px)`; s.style.top = `calc(${y * 132}px - 20px)`;
  document.querySelector('.arc .times').innerHTML = `<span>Sunrise<b>${hm(rise)}</b></span><span class="daylen" id="daylen">${day ? `${Math.floor(len / 3600)} h ${Math.round(len % 3600 / 60)} m of daylight` : moonPhase()}</span><span>Sunset<b>${hm(set)}</b></span>`;
  $('wind').textContent = `${SPD(c.wind_speed_10m)} ${compassShort(c.wind_direction_10m)}`;
  $('hum').textContent = c.relative_humidity_2m + '%';
  $('pop').textContent = (D.precipitation_probability_max[ti] ?? 0) + '%';
  $('fl').textContent = deg(c.apparent_temperature);
}

/* detail tiles */
function renderDetails() {
  const w = state.wx, c = w.current, D = w.daily, ti = todayIdx();
  const uv = Math.round(c.uv_index ?? 0), uvMax = Math.round(D.uv_index_max[ti] ?? 0);
  $('uv-num').textContent = uv;
  const a = Math.PI * (1 - Math.min(uv, 11) / 11);
  $('uv-dot').setAttribute('transform', `translate(${100 + 86 * Math.cos(a)} ${78 - 86 * Math.sin(a)})`);
  $('uv-note').textContent = !c.is_day ? `None right now. Today's peak was ${uvMax}.` : uvMax >= 8 ? `Very high later (${uvMax}). Sunscreen and shade.` : uvMax >= 6 ? `High later (${uvMax}). Wear sunscreen.` : uvMax >= 3 ? `Moderate, peaking at ${uvMax}.` : 'Low. No protection needed today.';
  $('w-big').innerHTML = `${spdN(c.wind_speed_10m)} <small>${spdU()}</small>`;
  $('w-arrow').setAttribute('transform', `rotate(${(c.wind_direction_10m + 180) % 360} 27 27)`);
  $('w-note').textContent = `From the ${compass(c.wind_direction_10m)}. Gusts to ${SPD(c.wind_gusts_10m)}.`;
  const H = w.hourly, i0 = idxNow(), today0 = D.time[ti];
  const sofar = H.time.reduce((s, t, i) => t >= today0 && i <= i0 ? s + (H.precipitation[i] || 0) : s, 0);
  const next24 = H.precipitation.slice(i0 + 1, i0 + 25).reduce((s, v) => s + (v || 0), 0);
  $('rf-big').innerHTML = `${PREC(sofar).replace(/ (in|mm)$/, '')} <small>${isC() ? 'mm' : 'in'} today</small>`;
  $('rf-note').textContent = next24 >= 0.01 ? `${PREC(next24)} expected over the next 24 hours.` : 'No rain expected in the next 24 hours.';
  const vis = (c.visibility ?? 16000) / 1000;
  $('vis').innerHTML = isC() ? `${Math.round(Math.min(vis, 50))} <small>km</small>` : `${Math.round(Math.min(vis * .621, 30))} <small>mi</small>`;
  const p3 = H.pressure_msl[Math.max(0, i0 - 3)], dp = c.pressure_msl - p3;
  const trend = dp > 1 ? 'rising' : dp < -1 ? 'falling' : 'steady';
  $('pres').textContent = `Pressure ${isC() ? Math.round(c.pressure_msl) + ' hPa' : (c.pressure_msl * 0.02953).toFixed(2) + ' inHg'}, ${trend}.`;
  $('dew').textContent = deg(c.dew_point_2m);
  const dpF = c.dew_point_2m;
  $('dew-note').textContent = dpF < 35 ? 'Dry air. Feels crisp.' : dpF < 55 ? 'Comfortable.' : dpF < 65 ? 'A little humid.' : 'Humid and sticky.';
}
async function loadAir(city) {
  try {
    const p = new URLSearchParams({ latitude: city.lat, longitude: city.lon, timezone: 'auto', current: 'us_aqi,alder_pollen,birch_pollen,grass_pollen,ragweed_pollen' });
    const j = await getJSON('https://air-quality-api.open-meteo.com/v1/air-quality?' + p);
    state.aq = j.current; renderAir();
  } catch { $('aq').innerHTML = '– <small>Unavailable</small>'; $('aq-note').textContent = 'Air quality couldn\'t be loaded right now.'; }
}
function renderAir() {
  const a = state.aq; if (!a) return;
  const v = Math.round(a.us_aqi ?? 0);
  const band = v <= 50 ? ['Good', 'Air is clean. A good day to be outside.', 'green'] : v <= 100 ? ['Moderate', 'Fine for most people. Sensitive groups may notice it.', 'amber']
    : v <= 150 ? ['Unhealthy for some', 'Sensitive groups should take it easy outside.', 'amber'] : v <= 200 ? ['Unhealthy', 'Limit long time outdoors.', 'storm'] : ['Very unhealthy', 'Stay inside if you can.', 'storm'];
  $('aq').innerHTML = `${v} <small>${band[0]}</small>`; $('aq-note').textContent = band[1];
  $('aq-scale').style.setProperty('--at', Math.min(98, v / 300 * 100) + '%');
  document.querySelector('.aq .orbdot').dataset.c = band[2];
  const pol = ['alder_pollen', 'birch_pollen', 'grass_pollen', 'ragweed_pollen'].map(k => a[k]).filter(x => x !== null && x !== undefined);
  $('pollen').textContent = pol.length ? (Math.max(...pol) < 10 ? 'Low pollen right now' : Math.max(...pol) < 50 ? 'Moderate pollen right now' : 'High pollen right now') : 'Pollen data isn\'t available for this area';
}

/* widget + share */
function renderWidget() {
  const c = state.wx.current, D = state.wx.daily, ti = todayIdx(), k = kind(c.weather_code, c.is_day);
  $('wg-c').textContent = state.city.name; $('wg-t').textContent = deg(c.temperature_2m);
  $('wg-o').dataset.c = k; $('wg-o').innerHTML = use(k);
  $('wg-p').innerHTML = `${sunnyText(c.weather_code, c.is_day)}<br>H ${deg(D.temperature_2m_max[ti])} · L ${deg(D.temperature_2m_min[ti])}`;
  $('widget').style.background = c.is_day ? '' : 'linear-gradient(180deg, #0B2E66, #1F5FA6 70%, #3C86C4)';
}
$('share').addEventListener('click', async () => {
  if (!state.wx) return;
  const c = state.wx.current, D = state.wx.daily, ti = todayIdx(), W = 1080, H = 1080, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, H); if (c.is_day) { g.addColorStop(0, '#1A86DA'); g.addColorStop(.6, '#6FCBFA'); g.addColorStop(1, '#D9F7FF'); } else { g.addColorStop(0, '#041A44'); g.addColorStop(1, '#2C77AE'); }
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.fillStyle = '#63C43A'; x.beginPath(); x.moveTo(0, 860); x.bezierCurveTo(300, 760, 700, 820, 1080, 780); x.lineTo(1080, 1080); x.lineTo(0, 1080); x.fill();
  const gl = x.createLinearGradient(0, 120, 0, 700); gl.addColorStop(0, 'rgba(255,255,255,.55)'); gl.addColorStop(1, 'rgba(255,255,255,.18)');
  x.fillStyle = gl; x.strokeStyle = 'rgba(255,255,255,.85)'; x.lineWidth = 3; x.beginPath(); x.roundRect(90, 140, 900, 600, 48); x.fill(); x.stroke();
  x.fillStyle = '#fff'; x.font = '300 230px "Nunito Sans Variable", sans-serif'; x.shadowColor = 'rgba(0,50,110,.4)'; x.shadowBlur = 20;
  x.fillText(deg(c.temperature_2m), 150, 470);
  x.font = '800 64px "Nunito Sans Variable", sans-serif'; x.fillText(state.city.name, 150, 250);
  x.font = '700 48px "Nunito Sans Variable", sans-serif'; x.fillText(sunnyText(c.weather_code, c.is_day), 150, 580);
  x.font = '600 40px "Nunito Sans Variable", sans-serif'; x.fillText(`High ${deg(D.temperature_2m_max[ti])} · Low ${deg(D.temperature_2m_min[ti])}`, 150, 650);
  x.shadowBlur = 0; x.font = '700 32px "Nunito Sans Variable", sans-serif'; x.fillStyle = 'rgba(255,255,255,.9)'; x.fillText('Aero Weather', 90, 1020);
  try { const ic = new Image(); ic.src = 'icon.svg'; await ic.decode(); x.drawImage(ic, 830, 170, 130, 130); } catch {}
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const file = new File([blob], `weather-${state.city.name.toLowerCase().replace(/\W+/g, '-')}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: `${state.city.name} weather` }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('sun', 'Picture saved', 'Today\'s weather was downloaded as an image.');
});

/* ── saved cities ──────────────────────────────────────── */
const same = (a, b) => Math.abs(a.lat - b.lat) < 0.01 && Math.abs(a.lon - b.lon) < 0.01;
let savedNow = {};
function renderSaved() {
  const list = state.saved.some(s => same(s, state.city)) ? state.saved : [state.city, ...state.saved];
  $('cities').innerHTML = list.map((s, i) => {
    const on = same(s, state.city), cur = on && state.wx ? { t: state.wx.current.temperature_2m, k: kind(state.wx.current.weather_code, state.wx.current.is_day) } : savedNow[s.lat + ',' + s.lon];
    const k = cur ? cur.k : 'partly';
    return `<button class="city glass${on ? ' on' : ''}" data-i="${i}">${orb(k)}${s.name} <small>${cur ? deg(cur.t) : ''}</small>${on ? '' : `<span class="x" data-x="${i}" title="Remove" aria-label="Remove ${s.name}">×</span>`}</button>`;
  }).join('') + (state.saved.some(s => same(s, state.city)) ? '' : '') + `<button class="city glass add" id="add-city" aria-label="Save this city" title="${state.saved.some(s => same(s, state.city)) ? 'Search for a city to add it' : 'Save ' + state.city.name}">+</button>`;
  $('cities').dataset.list = JSON.stringify(list);
}
$('cities').addEventListener('click', e => {
  const list = JSON.parse($('cities').dataset.list || '[]');
  const x = e.target.closest('[data-x]');
  if (x) { e.stopPropagation(); const s = list[+x.dataset.x]; state.saved = state.saved.filter(c => !same(c, s)); store.set('saved', state.saved); renderSaved(); return; }
  if (e.target.closest('#add-city')) {
    if (!state.saved.some(s => same(s, state.city))) { state.saved.push(state.city); store.set('saved', state.saved); renderSaved(); toast('sun', `Saved ${state.city.name}`, 'It\'s in your city list now.'); }
    else { $('q').focus(); toast('partly', 'Add a city', 'Search for a city, then tap + to save it.'); }
    return;
  }
  const b = e.target.closest('.city[data-i]'); if (b) { const s = list[+b.dataset.i]; if (!same(s, state.city)) load(s); }
});
async function refreshSaved() {
  const list = state.saved.filter(s => !same(s, state.city)); if (!list.length) return;
  try {
    const p = new URLSearchParams({ latitude: list.map(s => s.lat).join(','), longitude: list.map(s => s.lon).join(','), current: 'temperature_2m,weather_code,is_day', temperature_unit: 'fahrenheit' });
    let j = await getJSON(FC + '?' + p); if (!Array.isArray(j)) j = [j];
    j.forEach((r, i) => savedNow[list[i].lat + ',' + list[i].lon] = { t: r.current.temperature_2m, k: kind(r.current.weather_code, r.current.is_day) });
    renderSaved();
  } catch {}
}

/* ── search ────────────────────────────────────────────── */
let searchTimer, results = [];
$('q').addEventListener('input', () => {
  clearTimeout(searchTimer); const v = $('q').value.trim();
  if (v.length < 2) { $('results').classList.add('hidden'); return; }
  searchTimer = setTimeout(async () => {
    try {
      const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(v)}&count=6&language=en&format=json`);
      results = (j.results || []).map(r => ({ name: r.name, region: [r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude, cc: r.country_code }));
      $('results').innerHTML = results.length ? results.map((r, i) => `<li><button data-i="${i}" role="option"><span>${r.name}</span><small>${r.region}</small></button></li>`).join('') : '<li class="empty">No places found</li>';
    } catch { $('results').innerHTML = '<li class="empty">Search is unavailable right now</li>'; }
    $('results').classList.remove('hidden');
  }, 250);
});
$('q').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); const first = $('results').querySelector('button'); if (first) first.click(); }
  if (e.key === 'ArrowDown') { e.preventDefault(); $('results').querySelector('button')?.focus(); }
  if (e.key === 'Escape') $('results').classList.add('hidden');
});
$('results').addEventListener('keydown', e => {
  const b = document.activeElement; if (!b?.dataset.i) return;
  const li = b.closest('li');
  if (e.key === 'ArrowDown') { e.preventDefault(); li.nextElementSibling?.querySelector('button')?.focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); (li.previousElementSibling?.querySelector('button') || $('q')).focus(); }
});
$('results').addEventListener('click', e => {
  e.preventDefault(); const b = e.target.closest('button[data-i]'); if (!b) return;
  const r = results[+b.dataset.i]; $('results').classList.add('hidden'); $('q').value = ''; $('q').blur(); load(r);
});
document.addEventListener('click', e => { if (!e.target.closest('.search')) $('results').classList.add('hidden'); });

/* ── my location ───────────────────────────────────────── */
$('locate').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('cloud', 'Location isn\'t available', 'This browser can\'t share your location. Search for your city instead.');
  $('locate').disabled = true;
  navigator.geolocation.getCurrentPosition(async pos => {
    const { latitude: lat, longitude: lon } = pos.coords; let name = 'My location', region = '', cc = '';
    try { const r = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`, 8000);
      name = r.locality || r.city || name; region = [r.principalSubdivision, r.countryName].filter(Boolean).join(', '); cc = r.countryCode || ''; } catch {}
    $('locate').disabled = false; load({ name, region, lat: +lat.toFixed(4), lon: +lon.toFixed(4), cc });
  }, err => {
    $('locate').disabled = false;
    toast('cloud', 'Couldn\'t get your location', err.code === 1 ? 'Location permission was blocked. Allow it in the browser, or search for your city.' : 'Try again, or search for your city.');
  }, { timeout: 12000, maximumAge: 600000 });
});

/* ── units ─────────────────────────────────────────────── */
function setUnit(u) { state.unit = u; store.set('unit', u); if (state.wx) { render(); renderAir(); renderHoliday(); if (state.hist) renderHistory(); if (planLast) runPlan(true); } }
$('u-f').addEventListener('click', () => setUnit('F'));
$('u-c').addEventListener('click', () => setUnit('C'));

/* ── tabs ──────────────────────────────────────────────── */
function showTab(t) {
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.dataset.view === t));
  if (t === 'hourly' && state.wx) requestAnimationFrame(drawCharts);
  if (t === 'plan' && state.wx && !state.hist) loadHistory();
  if (t === 'plan') ensureHolMap();
  if (t === 'today' && map) setTimeout(() => map.invalidateSize(), 50);
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

/* hours row: drag and arrows */
const HR = $('hours'); let down = false, sx = 0, sl = 0, moved = false;
HR.addEventListener('pointerdown', e => { down = true; moved = false; sx = e.clientX; sl = HR.scrollLeft; });
addEventListener('pointerup', () => down = false);
HR.addEventListener('pointermove', e => { if (down && Math.abs(e.clientX - sx) > 3) { moved = true; HR.scrollLeft = sl - (e.clientX - sx); } });
document.querySelectorAll('.scroll-hint button').forEach((b, k) => b.addEventListener('click', () => HR.scrollBy({ left: (k ? 1 : -1) * 360, behavior: 'smooth' })));
document.querySelector('.scroll-hint').removeAttribute('aria-hidden');
document.querySelectorAll('.scroll-hint button').forEach((b, k) => b.setAttribute('aria-label', k ? 'Later hours' : 'Earlier hours'));

/* ── hourly tab ────────────────────────────────────────── */
function daySlice() {
  const H = state.wx.hourly, D = state.wx.daily, ti = todayIdx();
  if (state.day === 0) { const i0 = idxNow(); return Array.from({ length: 24 }, (_, n) => i0 + n).filter(i => i < H.time.length); }
  const start = D.time[ti + state.day], end = start + 86400;
  return H.time.map((t, i) => i).filter(i => H.time[i] >= start && H.time[i] < end);
}
function fillDayPick() {
  const D = state.wx.daily, ti = todayIdx();
  $('daypick').innerHTML = Array.from({ length: 7 }, (_, n) => ti + n).filter(i => i < D.time.length).map((i, n) =>
    `<button class="${n === state.day ? 'on' : ''}" data-d="${n}">${n ? dayName(D.time[i]) : 'Today'}</button>`).join('');
}
$('daypick').addEventListener('click', e => { const b = e.target.closest('button[data-d]'); if (!b) return; state.day = +b.dataset.d; drawCharts(); });
function summary(idx) {
  const H = state.wx.hourly, temps = idx.map(i => H.temperature_2m[i]);
  const hiI = idx[temps.indexOf(Math.max(...temps))], loI = idx[temps.indexOf(Math.min(...temps))];
  const wet = idx.filter(i => H.precipitation_probability[i] >= 50);
  const kinds = idx.map(i => kind(H.weather_code[i], 1));
  const snow = wet.some(i => kind(H.weather_code[i]) === 'snow');
  let s = `High ${deg(H.temperature_2m[hiI])} around ${hh(H.time[hiI])}, low ${deg(H.temperature_2m[loI])} around ${hh(H.time[loI])}. `;
  if (wet.length) s += `${snow ? 'Snow' : 'Rain'} likely from about ${hh(H.time[wet[0]])} to ${hh(H.time[wet.at(-1)] + 3600)}.`;
  else s += kinds.filter(k => k === 'sun').length > idx.length / 2 ? 'Mostly sunny and dry.' : kinds.filter(k => k === 'cloud').length > idx.length / 2 ? 'Mostly cloudy and dry.' : 'Dry.';
  return s;
}
function drawCharts() {
  if (!state.wx) return;
  fillDayPick();
  const H = state.wx.hourly, idx = daySlice(), n = idx.length; if (n < 2) return;
  $('h-sum').textContent = summary(idx);
  const sized = (id, h) => { const el = $(id), w = el.getBoundingClientRect().width || 960; el.setAttribute('viewBox', `0 0 ${w} ${h}`); return w; };
  const orbDefs = (id, a, b) => `<radialGradient id="${id}" cx="50%" cy="115%" r="95%"><stop offset="0" stop-color="${a}"/><stop offset=".35" stop-color="${b}"/><stop offset=".72" stop-color="#0B3E7A"/><stop offset="1" stop-color="#071C3C"/></radialGradient>`;
  const orbAt = (x, y, id, r = 8) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#${id})" stroke="rgba(0,20,50,.7)" stroke-width="1"/><ellipse cx="${x}" cy="${y - r * .42}" rx="${r * .68}" ry="${r * .42}" fill="rgba(255,255,255,.75)"/>`;
  const temps = idx.map(i => H.temperature_2m[i]);
  let W = sized('c-temp', 190), xs = k => 22 + k * (W - 44) / (n - 1);
  const tmin = Math.min(...temps) - 3, tmax = Math.max(...temps) + 3, ty = v => 170 - (v - tmin) / (tmax - tmin) * 135;
  let path = `M ${xs(0)} ${ty(temps[0])}`;
  for (let k = 1; k < n; k++) { const x0 = xs(k - 1), x1 = xs(k), y0 = ty(temps[k - 1]), y1 = ty(temps[k]); path += ` C ${(x0 + x1) / 2} ${y0} ${(x0 + x1) / 2} ${y1} ${x1} ${y1}`; }
  const tStops = temps.map((t, k) => `<stop offset="${k / (n - 1)}" stop-color="${tcol(t)}"/>`).join('');
  const narrow = innerWidth < 760, step = narrow ? 6 : 3, lstep = narrow ? 4 : 3;
  $('c-temp').innerHTML = `<defs>${orbDefs('po', '#FFE9A0', '#3CB4F5')}<linearGradient id="tl" x1="0" x2="1">${tStops}</linearGradient>
    <linearGradient id="ta" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <path d="${path} L ${xs(n - 1)} 190 L ${xs(0)} 190 Z" fill="url(#ta)"/>
    <path d="${path}" fill="none" stroke="url(#tl)" stroke-width="6" stroke-linecap="round"/>
    <path d="${path}" fill="none" stroke="#fff" stroke-width="1.6" stroke-opacity=".8" transform="translate(0 -2)"/>
    ${temps.map((t, k) => k % lstep ? '' : `${orbAt(xs(k), ty(t), 'po', 9)}<text x="${xs(k)}" y="${ty(t) - 16}" text-anchor="middle" font-size="16" font-weight="800" fill="currentColor">${deg(t)}</text>`).join('')}`;
  const ax = idx.filter((i, k) => k % step === 0).map((i, k) => `<span>${k === 0 && state.day === 0 ? 'Now' : hh(H.time[i])}</span>`).join('');
  ['axis', 'axis2', 'axis3'].forEach(i => $(i).innerHTML = ax);
  W = sized('c-rain', 120); xs = k => 14 + k * (W - 28) / (n - 1);
  const bw = Math.max(6, (W - 28) / n * .62), pops = idx.map(i => H.precipitation_probability[i] ?? 0);
  const m = pops.indexOf(Math.max(...pops));
  $('c-rain').innerHTML = `<defs><linearGradient id="rbar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#C9F2FF"/><stop offset=".5" stop-color="#6FD6FF"/><stop offset=".5" stop-color="#1A8BD8"/><stop offset="1" stop-color="#0E6FB8"/></linearGradient></defs>` +
    pops.map((v, k) => { const bh = Math.max(3, v / 100 * 96); return `<rect x="${xs(k) - bw / 2}" y="${116 - bh}" width="${bw}" height="${bh}" rx="${bw / 2.5}" fill="${v ? 'url(#rbar)' : 'rgba(255,255,255,.5)'}"><title>${hh(H.time[idx[k]])}: ${v}%</title></rect>`; }).join('') +
    (pops[m] > 0 ? `<text x="${xs(m)}" y="${116 - pops[m] / 100 * 96 - 8}" text-anchor="middle" font-size="14" font-weight="800" fill="currentColor">${pops[m]}%</text>` : `<text x="${W / 2}" y="70" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor" opacity=".7">No rain expected</text>`);
  W = sized('c-wind', 120); xs = k => 14 + k * (W - 28) / (n - 1);
  const wind = idx.map(i => spdN(H.wind_speed_10m[i])), wmax = Math.max(10, ...wind), wy = v => 112 - v / wmax * 80;
  let wp = `M ${xs(0)} ${wy(wind[0])}`; for (let k = 1; k < n; k++) { const x0 = xs(k - 1), x1 = xs(k); wp += ` C ${(x0 + x1) / 2} ${wy(wind[k - 1])} ${(x0 + x1) / 2} ${wy(wind[k])} ${x1} ${wy(wind[k])}`; }
  $('c-wind').innerHTML = `<defs>${orbDefs('pw', '#DFFFC4', '#4FC22A')}</defs><path d="${wp}" fill="none" stroke="#5CC22E" stroke-width="5" stroke-linecap="round"/>` +
    wind.map((w, k) => k % step ? '' : `${orbAt(xs(k), wy(w), 'pw', 7)}<text x="${xs(k)}" y="${wy(w) - 12}" text-anchor="middle" font-size="14" font-weight="800" fill="currentColor">${w}</text>`).join('') +
    `<text x="${W - 4}" y="12" text-anchor="end" font-size="13" font-weight="700" fill="currentColor" opacity=".6">${spdU()}</text>`;
}
addEventListener('resize', () => document.querySelector('[data-view=hourly]').classList.contains('on') && drawCharts());
let lifeW = innerWidth; addEventListener('resize', () => { if (state.wx && (innerWidth < 760) !== (lifeW < 760)) { lifeKey = ''; renderLife(); } lifeW = innerWidth; });

/* ── plan tab ──────────────────────────────────────────── */
function fillPlanDays() {
  const D = state.wx.daily, ti = todayIdx(), sel = $('p-day'), keep = sel.value;
  sel.innerHTML = Array.from({ length: 7 }, (_, n) => ti + n).filter(i => i < D.time.length).map((i, n) =>
    `<option value="${n}">${n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : local(D.time[i]).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}</option>`).join('');
  if (keep) sel.value = keep;
  const ts = $('p-time'), keepT = ts.value || '15';
  if (!ts.options.length) ts.innerHTML = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${(h % 12 || 12) + ':00 ' + (h < 12 ? 'AM' : 'PM')}</option>`).join('');
  ts.value = keepT;
}
let planLast = null;
async function runPlan(rerender = false) {
  const place = $('p-place').value.trim(), dayN = +$('p-day').value, hour = +$('p-time').value;
  $('p-err').classList.add('hidden');
  if (!place) { $('p-err').textContent = 'Type a place to check, like Central Park or a city name.'; $('p-err').classList.remove('hidden'); return; }
  try {
    let loc = planLast && planLast.query === place ? planLast.loc : null;
    if (!loc) {
      const g = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place.split(',')[0])}&count=5&language=en&format=json`);
      let r = (g.results || [])[0];
      if (!r && /park|beach|museum|airport|zoo/i.test(place)) r = { name: place, latitude: state.city.lat, longitude: state.city.lon, admin1: state.city.region };
      if (!r) throw new Error('nf');
      loc = { name: r.name, lat: r.latitude, lon: r.longitude, region: [r.admin1, r.country].filter(Boolean).join(', ') };
    }
    const wx = same(loc, state.city) ? state.wx : await getJSON(forecastURL(loc));
    planLast = { query: place, loc, wx };
    const D = wx.daily, off = wx.utc_offset_seconds;
    let ti = 0; const nowL = nowT() + off; for (let k = 0; k < D.time.length; k++) if (D.time[k] + off <= nowL) ti = k;
    const day0 = D.time[ti + dayN], t = day0 + hour * 3600, H = wx.hourly, i = Math.max(0, H.time.findIndex(x => x >= t));
    if (t < nowT() - 3600) { $('p-err').textContent = 'That time has already passed. Pick a later time or another day.'; $('p-err').classList.remove('hidden'); $('p-res').classList.add('hidden'); return; }
    const temp = H.apparent_temperature[i], p = H.precipitation_probability[i] ?? 0, wnd = H.wind_speed_10m[i], k = kind(H.weather_code[i], H.is_day[i]);
    const set = D.sunset[ti + dayN], sunsetSoon = set > t && set - t < 3 * 3600;
    $('p-orb').dataset.c = k; $('p-ico').setAttribute('href', '#' + ICON[k]);
    $('p-t').textContent = deg(H.temperature_2m[i]);
    const tmp = { ...state.wx }; // format time in the planned place's zone
    const fmt = x => { const d = new Date((x + off) * 1000), h = d.getUTCHours(), m = d.getUTCMinutes(); return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
    $('p-txt').innerHTML = `${loc.name}${loc.region ? ', ' + loc.region : ''}<br>${txt(H.weather_code[i])} · feels like ${deg(temp)} · ${p}% chance of rain · wind ${SPD(wnd)}` +
      (sunsetSoon ? `<br>Sunset at ${fmt(set)}, so bring a layer for after.` : !H.is_day[i] ? '<br>It\'ll be dark out.' : '');
    const v = p >= 60 ? ['Bring an umbrella', 'rain'] : temp < 25 ? ['Bundle up', 'snow'] : wnd >= 25 ? ['Windy, hold on to your hat', 'cloud'] : temp > 92 ? ['Hot, bring water', 'sun'] : p >= 30 || temp < 40 ? ['Okay, with a layer', 'partly'] : ['Good day for it', 'green'];
    $('p-v').textContent = v[0];
    $('p-res').classList.remove('hidden');
  } catch (e) {
    $('p-res').classList.add('hidden');
    $('p-err').textContent = e.message === 'nf' ? `Couldn't find "${place}". Try a city or neighborhood name.` : 'Couldn\'t get that forecast right now. Try again in a moment.';
    $('p-err').classList.remove('hidden');
  }
}
$('p-go').addEventListener('click', () => runPlan());
$('p-place').addEventListener('keydown', e => e.key === 'Enter' && runPlan());
$('p-place').addEventListener('input', () => { if (planLast && planLast.query !== $('p-place').value.trim()) planLast = null; });

async function loadHistory() {
  const city = state.city, D = state.wx.daily, ti = todayIdx(), d = local(D.time[ti]);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0'), dd = String(d.getUTCDate()).padStart(2, '0'), y = d.getUTCFullYear();
  $('h-city').textContent = city.name;
  $('hs-nl').textContent = 'Normal for ' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  try {
    const p = new URLSearchParams({ latitude: city.lat, longitude: city.lon, start_date: '1990-01-01', end_date: `${y - 1}-12-31`, daily: 'temperature_2m_max,temperature_2m_min,weather_code,precipitation_sum', temperature_unit: 'fahrenheit', precipitation_unit: 'inch', timezone: 'auto' });
    const j = await getJSON('https://archive-api.open-meteo.com/v1/archive?' + p, 30000);
    if (city !== state.city) return;
    const T0 = j.daily.time, rows = T0.map((t, i) => i).filter(i => T0[i].slice(5) === `${mm}-${dd}` && j.daily.temperature_2m_max[i] !== null);
    const ly = rows.find(i => T0[i].startsWith(String(y - 1)));
    const mx = rows.map(i => j.daily.temperature_2m_max[i]), mn = rows.map(i => j.daily.temperature_2m_min[i]);
    state.hist = { ly: ly !== undefined ? { hi: j.daily.temperature_2m_max[ly], lo: j.daily.temperature_2m_min[ly], code: j.daily.weather_code[ly], rain: j.daily.precipitation_sum[ly] } : null,
      nHi: mx.reduce((a, b) => a + b, 0) / mx.length, nLo: mn.reduce((a, b) => a + b, 0) / mn.length,
      rHi: Math.max(...mx), rHiY: T0[rows[mx.indexOf(Math.max(...mx))]].slice(0, 4), rLo: Math.min(...mn), rLoY: T0[rows[mn.indexOf(Math.min(...mn))]].slice(0, 4) };
    renderHistory();
  } catch { $('hs-ly').textContent = '–'; $('hs-ly2').textContent = 'History couldn\'t be loaded right now.'; $('hs-n').textContent = '–'; $('hs-r').textContent = '–'; }
}
function renderHistory() {
  const h = state.hist, D = state.wx.daily, ti = todayIdx(); if (!h) return;
  if (h.ly) { $('hs-ly').textContent = `${deg(h.ly.hi)} / ${deg(h.ly.lo)}`; $('hs-ly2').textContent = `${txt(h.ly.code)}${h.ly.rain >= 0.01 ? ', ' + PREC(h.ly.rain) + ' of rain' : ', dry'}`; }
  $('hs-n').textContent = `${deg(h.nHi)} / ${deg(h.nLo)}`;
  const diff = D.temperature_2m_max[ti] - h.nHi;
  $('hs-n2').textContent = Math.abs(diff) < 3 ? 'Today is about normal' : `Today is ${Math.round(Math.abs(isC() ? diff * 5 / 9 : diff))}° ${diff > 0 ? 'warmer' : 'colder'} than normal`;
  $('hs-r').textContent = `${deg(h.rHi)} / ${deg(h.rLo)}`;
  $('hs-r2').textContent = `Warmest in ${h.rHiY}, coldest in ${h.rLoY}`;
}

/* ── alerts (US National Weather Service) ──────────────── */
let alertCity = null;
async function loadAlerts(city) {
  if (alertCity !== city.lat + ',' + city.lon) { $('alert').classList.add('hidden'); $('al-body').classList.add('hidden'); $('al-more').textContent = 'Details'; }
  alertCity = city.lat + ',' + city.lon;
  if (city.cc && city.cc !== 'US') return;
  try {
    const j = await getJSON(`https://api.weather.gov/alerts/active?point=${city.lat.toFixed(4)},${city.lon.toFixed(4)}`, 10000);
    const order = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
    const list = (j.features || []).map(f => f.properties).sort((a, b) => (order[a.severity] ?? 5) - (order[b.severity] ?? 5));
    if (!list.length || city !== state.city) return;
    const a = list[0], end = a.ends || a.expires;
    const f = s => s ? new Date(s).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
    $('al-title').textContent = a.event + (list.length > 1 ? ` (+${list.length - 1} more)` : '');
    $('al-sub').textContent = end ? `Until ${f(end)}` : (a.headline || '');
    $('al-body').textContent = list.map(x => `${x.event}\n${x.description || ''}${x.instruction ? '\n\n' + x.instruction : ''}`).join('\n\n———\n\n');
    $('alert').classList.remove('hidden');
    if (state.prefs.severe && /Severe|Extreme/.test(a.severity)) notify('storm', a.event, a.headline || 'Official warning for your area', 'severe-' + a.id);
  } catch {}
}
$('alert').addEventListener('click', () => { const b = $('al-body'); b.classList.toggle('hidden'); $('al-more').textContent = b.classList.contains('hidden') ? 'Details' : 'Hide'; });

/* ── radar (RainViewer + Leaflet) ──────────────────────── */
let map, pin, frames = [], layers = [], frameI = 0, playing = null, rvHost = '';
function ensureMap() {
  if (map || !window.L) return;
  map = L.map('map', { zoomControl: !matchMedia('(pointer: coarse)').matches, attributionControl: true, scrollWheelZoom: false, maxZoom: 10, minZoom: 3 }).setView([state.city.lat, state.city.lon], 7);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Radar <a href="https://www.rainviewer.com/">RainViewer</a>' }).addTo(map);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  pin = L.marker([state.city.lat, state.city.lon], { icon: L.divIcon({ className: '', html: '<div class="pin-orb"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(map);
  map.on('click', () => map.scrollWheelZoom.enable());
  map.on('mouseout', () => map.scrollWheelZoom.disable());
}
async function loadRadar() {
  ensureMap(); if (!map) { $('radar-t').textContent = 'Map couldn\'t load'; return; }
  map.setView([state.city.lat, state.city.lon], 7); pin.setLatLng([state.city.lat, state.city.lon]);
  try {
    const j = await getJSON('https://api.rainviewer.com/public/weather-maps.json', 10000);
    rvHost = j.host; frames = (j.radar && j.radar.past) || [];
    layers.forEach(l => map.removeLayer(l)); layers = [];
    if (!frames.length) throw new Error('none');
    layers = frames.map(f => L.tileLayer(`${rvHost}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, { opacity: 0, maxNativeZoom: 7, maxZoom: 10, tileSize: 256, zIndex: 10 }).addTo(map));
    showFrame(frames.length - 1);
  } catch { $('radar-t').textContent = 'Radar unavailable right now'; }
}
function showFrame(i) {
  if (!frames.length) return;
  frameI = (i + frames.length) % frames.length;
  layers.forEach((l, k) => l.setOpacity(k === frameI ? .75 : 0));
  const pct = frames.length > 1 ? frameI / (frames.length - 1) * 100 : 100;
  $('r-fill').style.width = pct + '%'; $('r-knob').style.left = pct + '%';
  const t = frames[frameI].time, ago = Math.round((nowT() - t) / 60);
  const clock = new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: state.wx?.timezone || undefined });
  $('radar-t').textContent = frameI === frames.length - 1 ? `Latest, ${clock}` : `${ago} min ago, ${clock}`;
}
function setPlay(on) {
  clearInterval(playing); playing = null;
  $('r-play').innerHTML = on ? '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M4 2h3v12H4zM9 2h3v12H9z" fill="#fff"/></svg>' : '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z" fill="#fff"/></svg>';
  $('r-play').setAttribute('aria-label', on ? 'Pause radar' : 'Play radar');
  if (on) { if (frameI === frames.length - 1) showFrame(0); playing = setInterval(() => { if (frameI === frames.length - 1) { setPlay(false); return; } showFrame(frameI + 1); }, 650); }
}
$('r-play').addEventListener('click', () => frames.length && setPlay(!playing));
$('r-track').addEventListener('click', e => { if (!frames.length) return; setPlay(false); const r = $('r-track').getBoundingClientRect(); showFrame(Math.round((e.clientX - r.left) / r.width * (frames.length - 1))); });

/* ── switches ──────────────────────────────────────────── */
if (state.prefs.orbi === undefined) state.prefs.orbi = true;
$('bot').hidden = !state.prefs.orbi;
document.querySelectorAll('.sw').forEach(w => {
  const k = w.dataset.k; w.setAttribute('role', 'switch'); w.tabIndex = 0;
  const set = on => { w.classList.toggle('on', on); w.setAttribute('aria-checked', on); };
  set(!!state.prefs[k]);
  const flip = async () => {
    const on = !state.prefs[k]; state.prefs[k] = on; store.set('prefs', state.prefs); set(on);
    if (on && ['rain', 'freeze', 'severe', 'transit', 'sunscreen'].includes(k) && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch {} }
    if (k === 'music') { on ? AeroMusic.play('aero') : AeroMusic.stop(); $('music').setAttribute('aria-pressed', on); }
    if (k === 'wxsound') wxSound(on);
    if (k === 'orbi') { $('bot').hidden = !on; if (on) { renderBot(); botSay(botN++); } }
    if (on && k !== 'music' && k !== 'wxsound' && k !== 'pops' && k !== 'orbi') checkNotices(true);
  };
  w.addEventListener('click', flip);
  w.addEventListener('keydown', e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), flip()));
});
$('music').addEventListener('click', e => {
  const on = !AeroMusic.playing; on ? AeroMusic.play('aero') : AeroMusic.stop();
  e.currentTarget.setAttribute('aria-pressed', on);
  state.prefs.music = on; store.set('prefs', state.prefs); document.querySelector('.sw[data-k=music]').classList.toggle('on', on);
});

/* weather sounds: soft rain or wind made from filtered noise */
let wxCtx = null;
function wxSound(on) {
  if (wxCtx) { wxCtx.close(); wxCtx = null; }
  if (!on || !state.wx) return;
  const ctx = wxCtx = new (window.AudioContext || window.webkitAudioContext)();
  const len = ctx.sampleRate * 3, b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let last = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + .02 * w) / 1.02; d[i] = last * 3.5; } }
  const src = ctx.createBufferSource(); src.buffer = b; src.loop = true;
  const raining = document.body.classList.contains('raining');
  const f = ctx.createBiquadFilter(); f.type = raining ? 'highpass' : 'lowpass'; f.frequency.value = raining ? 900 : 500;
  const g = ctx.createGain(); g.gain.value = 0; g.gain.linearRampToValueAtTime(raining ? .35 : Math.min(.4, .08 + state.wx.current.wind_speed_10m / 60), ctx.currentTime + 2);
  if (!raining) { const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = .15; lg.gain.value = .12; lfo.connect(lg); lg.connect(g.gain); lfo.start(); }
  src.connect(f); f.connect(g); g.connect(ctx.destination); src.start();
}


/* ── Frutiger Aero life: what's in the sky follows the real weather ── */
const rnd = (a, b) => a + Math.random() * (b - a);
let lifeKey = '', bflyTimer = null;
function renderLife() {
  const c = state.wx.current, k = kind(c.weather_code, c.is_day), wet = k === 'rain' || k === 'storm';
  const snowing = k === 'snow', sunny = c.is_day && (k === 'sun' || k === 'partly');
  // wind pushes bubbles and snow sideways: the east-west part of the real wind
  const toward = ((c.wind_direction_10m + 180) % 360) * Math.PI / 180;
  const drift = Math.max(-40, Math.min(40, Math.sin(toward) * c.wind_speed_10m * 1.3));
  const key = [c.is_day, k, Math.round(drift / 5)].join('|');
  document.body.classList.toggle('snowing', snowing);
  if (key === lifeKey) return; lifeKey = key;
  const L = $('life'), small = innerWidth < 760, out = [];
  L.style.setProperty('--drift', drift.toFixed(1) + 'vw');
  if (c.is_day && !wet && !snowing) for (let i = 0; i < (small ? 9 : 16); i++) {
    const sz = Math.round(Math.random() < .2 ? rnd(70, 110) : rnd(14, 56));
    out.push(`<span class="bubble rise" style="left:${rnd(2, 96).toFixed(1)}%;width:${sz}px;height:${sz}px;--dur:${rnd(16, 32).toFixed(1)}s;--delay:-${rnd(0, 30).toFixed(1)}s;--sw:${rnd(4, 8).toFixed(1)}s;--rest:${rnd(20, 70).toFixed(0)}%"></span>`);
  }
  if (sunny) for (let i = 0; i < (small ? 5 : 9); i++)
    out.push(`<span class="spark" style="left:${rnd(3, 97).toFixed(1)}%;bottom:${rnd(2, 22).toFixed(1)}vh;--t:${rnd(2, 3.6).toFixed(1)}s;--d:-${rnd(0, 3).toFixed(1)}s"></span>`);
  if (!c.is_day && !wet && !snowing) for (let i = 0; i < (small ? 10 : 18); i++) {
    const v = () => `${rnd(-60, 60).toFixed(0)}px`;
    out.push(`<span class="fly" style="left:${rnd(3, 97).toFixed(1)}%;bottom:${rnd(4, 40).toFixed(1)}vh;--dur:${rnd(6, 12).toFixed(1)}s;--delay:-${rnd(0, 8).toFixed(1)}s;--b:${rnd(2, 4.5).toFixed(1)}s;--x1:${v()};--y1:${v()};--x2:${v()};--y2:${v()};--x3:${v()};--y3:${v()}"></span>`);
  }
  if (snowing) for (let i = 0; i < (small ? 22 : 40); i++) {
    const sz = rnd(5, 14).toFixed(0);
    out.push(`<span class="flake" style="left:${rnd(0, 100).toFixed(1)}%;width:${sz}px;height:${sz}px;--dur:${rnd(8, 16).toFixed(1)}s;--delay:-${rnd(0, 16).toFixed(1)}s"></span>`);
  }
  L.innerHTML = out.join('');
  clearTimeout(bflyTimer);
  if (sunny) bflyTimer = setTimeout(butterfly, rnd(3000, 9000));
}
function butterfly() {
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) { bflyTimer = setTimeout(butterfly, 20000); return; }
  const b = document.createElement('div'); b.className = 'bfly';
  b.innerHTML = `<svg viewBox="0 0 54 44"><defs><radialGradient id="bw" cx="30%" cy="40%" r="80%"><stop offset="0" stop-color="#8FE3FF"/><stop offset=".45" stop-color="#1E7BEA"/><stop offset=".85" stop-color="#0B2E8A"/><stop offset="1" stop-color="#02113A"/></radialGradient></defs>
    <g class="wing"><path d="M27 22 C 18 2 2 0 3 12 C 4 22 16 24 27 22Z" fill="url(#bw)" stroke="#02113A" stroke-width="1"/><path d="M27 22 C 36 2 52 0 51 12 C 50 22 38 24 27 22Z" fill="url(#bw)" stroke="#02113A" stroke-width="1"/>
    <path d="M27 23 C 18 26 8 34 13 40 C 18 44 24 34 27 23Z" fill="url(#bw)" stroke="#02113A" stroke-width="1"/><path d="M27 23 C 36 26 46 34 41 40 C 36 44 30 34 27 23Z" fill="url(#bw)" stroke="#02113A" stroke-width="1"/>
    <ellipse cx="14" cy="11" rx="5" ry="2.5" fill="#fff" opacity=".55"/><ellipse cx="40" cy="11" rx="5" ry="2.5" fill="#fff" opacity=".55"/></g>
    <rect x="26" y="14" width="2" height="20" rx="1" fill="#02113A"/></svg>`;
  document.querySelector('.sky').appendChild(b);
  const W = innerWidth, H = innerHeight, ltr = Math.random() < .5, y0 = rnd(.25, .7) * H;
  const pts = Array.from({ length: 7 }, (_, i) => ({ x: (ltr ? -80 + (W + 160) * i / 6 : W + 80 - (W + 160) * i / 6), y: y0 + Math.sin(i * 1.3 + rnd(0, 2)) * rnd(40, 110) }));
  b.animate(pts.map((p, i) => ({ transform: `translate(${p.x}px, ${p.y}px) rotate(${ltr ? 8 : -8}deg) scaleX(${ltr ? 1 : -1})`, offset: i / 6 })), { duration: rnd(12000, 17000), easing: 'linear' }).onfinish = () => b.remove();
  bflyTimer = setTimeout(butterfly, rnd(25000, 45000));
}
// tap a bubble to pop it
document.addEventListener('click', e => {
  const b = e.target.closest('.bubble'); if (!b || !state.prefs.pops) return;
  b.classList.add('pop');
  try { const ctx = new (window.AudioContext || window.webkitAudioContext)(), o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(500, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(1600, ctx.currentTime + .07);
    g.gain.setValueAtTime(.18, ctx.currentTime); g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + .16);
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + .2); setTimeout(() => ctx.close(), 400); } catch {}
  setTimeout(() => b.classList.remove('pop'), 4000);
});


/* ── Orbi: a little glass robot that dresses for the real weather and gives tips from it ── */
let botTips = [], botN = 0, botTimer, botUrgent = 0, botGreeted = false;
function renderBot() {
  const w = state.wx; if (!w) return;
  const c = w.current, k = kind(c.weather_code, c.is_day), bot = $('bot');
  const wet = document.body.classList.contains('raining') && k !== 'snow';
  bot.classList.toggle('m-rain', wet);
  bot.classList.toggle('m-sun', !wet && c.is_day && (k === 'sun' || k === 'partly') && (c.cloud_cover ?? 0) < 60);
  bot.classList.toggle('m-cold', c.apparent_temperature < 45 || k === 'snow');
  const hr = local(nowT()).getUTCHours();
  bot.classList.toggle('m-sleep', !c.is_day && (hr >= 22 || hr < 6));
  const t = id => ($(id) && $(id).textContent.trim()) || '';
  const D = w.daily, ti = todayIdx(), now = nowT(), urgent = [], tips = [];
  if (!$('alert').classList.contains('hidden') && t('al-title')) urgent.push(['Heads up: ' + t('al-title'), `${t('al-sub')}. Tap the yellow bar up top for the official details.`]);
  const rn = document.querySelector('.rainnow');
  if (rn && !rn.classList.contains('dry')) { const h = rn.querySelector('.head'); if (h && h.textContent.trim()) urgent.push(['Rain nearby', h.textContent.trim() + '. Check the radar below to see it move.']); }
  if (state.aq && state.aq.us_aqi > 100) urgent.push(['Air quality', `AQI ${Math.round(state.aq.us_aqi)}. Sensitive groups should take it easy outside today.`]);
  tips.push([`Right now in ${state.city.name}`, `${t('cond')}, ${t('temp')}. ${t('feels')}.`]);
  tips.push(['What to wear', `${t('br-wear')}. ${t('br-wear2')}.`]);
  tips.push([t('br-umb'), t('br-umb2')]);
  tips.push([t('br-best'), t('br-best2')]);
  if (c.is_day && D.sunset[ti] > now) tips.push(['Sunset', `The sun sets at ${hm(D.sunset[ti])}${D.sunset[ti] - now < 7200 ? ', so it gets dark soon' : ''}.`]);
  if (D.uv_index_max[ti] >= 6) tips.push(['Sun protection', `UV gets up to ${Math.round(D.uv_index_max[ti])} today. Sunscreen is a good idea around midday.`]);
  tips.push(['Compared to yesterday', `${t('br-vs')}. ${t('br-vs2')}.`]);
  const H = holidayActive();
  if (H && H.length) tips.push(['Holiday tip', `Open the Plan tab for ${H.length} NYC holiday spots, with the best time to go and how busy each one gets.`]);
  botTips = [...urgent, ...tips].filter(([a, b]) => a && b && !/undefined|NaN/.test(a + b));
  botUrgent = urgent.length;
}
function botSay(i) {
  if (!botTips.length) return;
  const [a, b] = botTips[i % botTips.length], say = $('bot-say');
  $('bot-text').innerHTML = '<b></b><span></span>';
  $('bot-text').querySelector('b').textContent = a; $('bot-text').querySelector('span').textContent = b;
  say.hidden = false; $('bot').classList.add('m-talk', 'm-wave');
  clearTimeout(botTimer); botTimer = setTimeout(() => { say.hidden = true; $('bot').classList.remove('m-talk', 'm-wave'); }, 7000);
  if (state.prefs.pops) try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)(), o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(880, ctx.currentTime); o.frequency.setValueAtTime(1320, ctx.currentTime + .07);
    g.gain.setValueAtTime(.08, ctx.currentTime); g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + .2);
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + .22); setTimeout(() => ctx.close(), 400);
  } catch {}
}
$('bot-btn').addEventListener('click', () => { renderBot(); botSay(botN++); });
// say the most useful thing once a day after the page loads (alerts and rain first)
setTimeout(() => { if (!state.wx || botGreeted || !state.prefs.orbi) return; botGreeted = true; renderBot(); const seen = store.get('seen', {}), today = new Date().toDateString();
  if (botUrgent || seen.orbi !== today) { seen.orbi = today; store.set('seen', seen); botSay(0); botN = 1; } }, 6000);
$('bot-say').addEventListener('click', () => { $('bot-say').hidden = true; $('bot').classList.remove('m-talk', 'm-wave'); });

/* ── banners and notifications ─────────────────────────── */
function toast(k, title, text, ms = 6000) {
  const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status');
  el.innerHTML = `${orb(k)}<div><b></b><span></span></div><button aria-label="Dismiss">×</button>`;
  el.querySelector(':scope > div > b').textContent = title; el.querySelector(':scope > div > span').textContent = text;
  el.querySelector('button').onclick = () => el.remove();
  $('toasts').appendChild(el); setTimeout(() => el.remove(), ms);
}
function notify(k, title, text, key) {
  const seen = store.get('seen', {}); const today = new Date().toDateString();
  if (key && seen[key] === today) return; if (key) { seen[key] = today; store.set('seen', seen); }
  toast(k, title, text, 9000);
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) { try { new Notification(title, { body: text, icon: 'icon.svg', tag: key }); } catch {} }
}
function checkNotices(force = false) {
  if (!state.wx) return;
  const w = state.wx, H = w.hourly, D = w.daily, ti = todayIdx(), i0 = idxNow(), P = state.prefs, city = state.city.name;
  const M = w.minutely_15, t0 = nowT();
  if (P.rain) {
    const soon = M.time.map((t, i) => i).filter(i => M.time[i] > t0 && M.time[i] < t0 + 3600);
    const wetNow = (M.precipitation.find((v, i) => M.time[i] <= t0 && M.time[i] + 900 > t0) || 0) >= 0.002;
    const first = soon.find(i => M.precipitation[i] >= 0.002);
    if (!wetNow && first !== undefined) notify('rain', `Rain in about ${Math.max(5, Math.round((M.time[first] - t0) / 300) * 5)} minutes`, `Starts around ${hm(M.time[first])} in ${city}. Grab your umbrella.`, 'rain-' + city + '-' + hh(M.time[first]));
  }
  const hr = local(t0).getUTCHours();
  if (P.morning && hr >= 5 && hr < 11) {
    const k = kind(w.current.weather_code, 1);
    notify(k, `Good morning, ${city} · ${deg(w.current.temperature_2m)}`, `${txt(w.current.weather_code)}, high ${deg(D.temperature_2m_max[ti])}. ${$('br-wear').textContent}. ${$('br-umb').textContent}.`, 'morning-' + city);
  }
  if (P.freeze) {
    const night = H.time.map((t, i) => i).filter(i => i >= i0 && i < i0 + 18 && !H.is_day[i]);
    const lo = Math.min(...night.map(i => H.temperature_2m[i])), snow = night.some(i => kind(H.weather_code[i]) === 'snow' && H.precipitation_probability[i] >= 40);
    if (snow) notify('snow', 'Snow tonight', `Snow is likely in ${city} tonight. Plan extra time in the morning.`, 'snow-' + city);
    else if (lo <= 32) notify('snow', `Freezing tonight, ${deg(lo)}`, 'Watch for icy sidewalks in the morning.', 'freeze-' + city);
  }
  if (P.sunscreen && (D.uv_index_max[ti] ?? 0) >= 6 && w.current.is_day) notify('sun', `UV is high today (${Math.round(D.uv_index_max[ti])})`, 'Wear sunscreen if you\'ll be outside around midday.', 'uv-' + city);
  if (P.transit && mta && Object.keys(mta).some(l => state.commute.lines.includes(l))) {
    const l = Object.keys(mta).find(l => state.commute.lines.includes(l));
    notify('storm', `${l} train: ${mta[l].type}`, mta[l].text.slice(0, 140), 'mta-' + l);
  }
}


/* ── Holiday NYC: seasonal spots, real photos, and the best time to go from each spot's forecast ── */
// Dates from each venue's 2026 announcements. win = the hours worth going (local), for picking the best time.
// Google Maps Embed API key for the 360° view inside the cards (free for embeds).
// Leave empty and the 360° button opens Street View in Google Maps instead.
const STREETVIEW_KEY = '';
const svEmbed = h => `https://www.google.com/maps/embed/v1/streetview?key=${STREETVIEW_KEY}&location=${h.pano[0]},${h.pano[1]}&heading=${h.pano[2]}&pitch=8&fov=90`;
const svLink = h => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${h.pano[0]},${h.pano[1]}&heading=${h.pano[2]}&pitch=8&fov=90`;
const HOLIDAY = [
  { id: 'rock', pano: [40.75835, -73.97790, 300], name: 'Rockefeller Center Christmas Tree', boro: 'Midtown', lat: 40.7587, lon: -73.9787, wiki: 'Rockefeller Center Christmas Tree', site: 'https://www.rockefellercenter.com/',
    from: '2026-12-02', to: '2027-01-15', toText: 'through mid-January', hours: 'Lit daily 5 AM to midnight', win: [17, 22], indoor: false,
    about: 'The famous Norway spruce above the rink, under more than 50,000 lights. Busiest on weekend evenings; weekday mornings are calmest.' },
  { id: 'bryant', pano: [40.75415, -73.98425, 100], name: 'Bryant Park Winter Village', boro: 'Midtown', lat: 40.7536, lon: -73.9832, wiki: 'Bryant Park', site: 'https://bryantpark.org/',
    from: '2026-10-28', to: '2027-02-28', toText: 'through Feb 28', hours: 'Rink 8 AM to 10 PM', win: [12, 21], indoor: false,
    about: 'Free-admission skating on a 17,000 sq ft rink, 180+ holiday shop kiosks and The Lodge food hall, between 40th and 42nd Streets.' },
  { id: 'dyker', crowdR: 1300, pano: [40.62135, -74.01355, 235], name: 'Dyker Heights Christmas Lights', boro: 'Brooklyn', lat: 40.6203, lon: -74.0145, wiki: 'Dyker Heights, Brooklyn', site: null,
    from: '2026-11-25', to: '2026-12-31', toText: 'through New Year\'s Eve', hours: 'Dusk (about 4:30 PM) to 9 or 10 PM', win: [17, 21], indoor: false,
    about: 'Over-the-top displays on 83rd to 86th Streets between 11th and 13th Avenues, starting at the Spata house, 1152 84th St. D train to 79 St or R to 86 St.' },
  { id: 'wollman', pano: [40.76660, -73.97370, 320], name: 'Wollman Rink', boro: 'Central Park', lat: 40.7678, lon: -73.9747, wiki: 'Wollman Rink', site: 'https://wollmanrinknyc.com/',
    from: '2026-10-28', to: '2027-03-16', toText: 'through Mar 16', hours: 'Open daily; tickets online', win: [11, 20], indoor: false,
    about: 'Skating in the southeast corner of Central Park with the Midtown skyline right behind the rink. Enter at 59th St and Sixth Ave.' },
  { id: 'usq', pano: [40.73545, -73.99085, 10], name: 'Union Square Holiday Market', boro: 'Union Square', lat: 40.7359, lon: -73.9906, wiki: 'Union Square, Manhattan', site: 'https://urbanspacemarkets.com/pages/union-square',
    from: '2026-11-12', to: '2026-12-24', toText: 'through Dec 24 (4 PM close)', hours: 'Daily; closes 4 PM on Christmas Eve', win: [11, 20], indoor: false,
    about: 'About 200 vendors, heavy on small businesses and local makers. Free to walk; right by the 14 St–Union Sq subway station.' },
  { id: 'nybg', crowdR: 1300, pano: [40.86370, -73.87930, 120], name: 'NYBG Holiday Train Show', boro: 'The Bronx', lat: 40.8623, lon: -73.8775, wiki: 'New York Botanical Garden', site: 'https://www.nybg.org/',
    from: '2026-11-14', to: '2027-01-10', toText: 'through Jan 10', hours: 'Timed entry, ticketed; select evenings to 8 PM', win: [10, 17], indoor: true,
    about: 'Model trains running past nearly 200 New York landmarks made from bark, leaves and seeds, inside the conservatory. A good pick on a rainy or freezing day.' },
];
const ymd = t => { const d = local(t); return d.toISOString().slice(0, 10); };
let holData = null, holMap = null, holPhotos = {};
function holidayActive() {
  if (!state.wx) return [];
  const near = Math.abs(state.city.lat - 40.73) < 0.6 && Math.abs(state.city.lon + 73.93) < 0.7;
  const today = ymd(nowT());
  return near ? HOLIDAY.filter(h => today >= h.from && today <= h.to) : [];
}
async function loadHoliday() {
  const spots = holidayActive();
  $('holiday').classList.toggle('hidden', !spots.length); $('hol-teaser').classList.toggle('hidden', !spots.length);
  if (!spots.length) return;
  try {
    const p = new URLSearchParams({ latitude: spots.map(h => h.lat).join(','), longitude: spots.map(h => h.lon).join(','), timezone: 'auto', timeformat: 'unixtime', forecast_days: 7,
      temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', hourly: 'temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m,is_day' });
    let j = await getJSON(FC + '?' + p); if (!Array.isArray(j)) j = [j];
    holData = spots.map((h, i) => ({ h, wx: j[i] }));
  } catch { holData = spots.map(h => ({ h, wx: null })); }
  renderHoliday(); loadHolidayPhotos(spots); loadCrowds(spots);
}
// the best time in each spot's window over the next 7 days, from that spot's own hourly forecast
function bestTime({ h, wx }) {
  if (!wx) return null;
  const H = wx.hourly, off = wx.utc_offset_seconds, now = nowT(), out = [];
  const byDay = {};
  H.time.forEach((t, i) => {
    if (t < now - 1800) return;
    const d = new Date((t + off) * 1000), hr = d.getUTCHours(), key = d.toISOString().slice(0, 10);
    if (hr < h.win[0] || hr > h.win[1] || key > h.to) return;
    (byDay[key] = byDay[key] || []).push(i);
  });
  for (const [key, idx] of Object.entries(byDay)) {
    const pop = Math.max(...idx.map(i => H.precipitation_probability[i] ?? 0)), feels = idx.reduce((a, i) => a + H.apparent_temperature[i], 0) / idx.length;
    const wind = Math.max(...idx.map(i => H.wind_speed_10m[i])), code = Math.max(...idx.map(i => H.weather_code[i]));
    const score = h.indoor ? -pop * .2 : -pop * 1.2 - Math.max(0, 40 - feels) * 1.4 - Math.max(0, wind - 10) * 1.5;
    out.push({ key, idx, pop, feels, wind, code, score, t: H.time[idx[0]], day: H.is_day[idx[Math.floor(idx.length / 2)]] });
  }
  if (!out.length) return null;
  const best = out.reduce((a, b) => b.score > a.score ? b : a), first = out[0];
  return { best, first, off };
}
function dayLabel(r, off) {
  const today = new Date((nowT() + off) * 1000).toISOString().slice(0, 10), tom = new Date((nowT() + off + 86400) * 1000).toISOString().slice(0, 10);
  return r.key === today ? 'Today' : r.key === tom ? 'Tomorrow' : new Date((r.t + off) * 1000).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}
function describe(r) {
  const k = kind(r.code, r.day);
  const sky = r.pop >= 50 ? (k === 'snow' ? 'snow likely' : 'rain likely') : r.pop >= 25 ? `${r.pop}% chance of rain` : k === 'sun' || k === 'moon' ? 'clear' : k === 'partly' ? 'partly cloudy' : 'cloudy, dry';
  return `${sky}, feels like ${deg(r.feels)}, ${r.wind < 8 ? 'light wind' : r.wind < 18 ? 'breezy' : 'windy'}`;
}

/* ── crowds: how busy each area usually gets, from real MTA subway ridership by hour at nearby stations ── */
const RIDES = 'https://data.ny.gov/resource/5wq4-mkjj.json';
let crowd = {}, crowdLatest = null;
const soql = q => RIDES + '?' + new URLSearchParams(q);
async function loadCrowds(spots) {
  try {
    if (!crowdLatest) {
      const m = await getJSON(soql({ $select: 'max(transit_timestamp) as m' }), 20000);
      crowdLatest = m[0] && m[0].m ? new Date(m[0].m + 'Z') : null;
      if (!crowdLatest) throw new Error('no data');
    }
    const start = new Date(crowdLatest.getTime() - 56 * 864e5).toISOString().slice(0, 19);
    await Promise.all(spots.map(async h => {
      try {
        const r = h.crowdR || 600, dLat = r / 111000, dLon = r / (111000 * Math.cos(h.lat * Math.PI / 180));
        const rows = await getJSON(soql({
          $select: 'date_extract_dow(transit_timestamp) as d, date_extract_hh(transit_timestamp) as h, sum(ridership) as r',
          $where: `latitude between ${(h.lat - dLat).toFixed(5)} and ${(h.lat + dLat).toFixed(5)} AND longitude between ${(h.lon - dLon).toFixed(5)} and ${(h.lon + dLon).toFixed(5)} AND transit_timestamp >= '${start}'`,
          $group: 'd, h', $limit: 500 }), 30000);
        if (!rows.length) return;
        const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
        rows.forEach(r => grid[+r.d][+r.h] += +r.r);
        crowd[h.id] = grid;
      } catch {}
    }));
  } catch {}
  renderHoliday();
}
function crowdBlock(h, b) {
  const g = crowd[h.id]; if (!g) return '';
  const dow = b ? new Date((b.best.t + b.off) * 1000).getUTCDay() : new Date().getDay();
  const row = g[dow], peak = Math.max(...g.flat()) || 1, dayPeak = row.indexOf(Math.max(...row));
  const lvl = v => v / peak >= .75 ? 'Very busy' : v / peak >= .5 ? 'Busy' : v / peak >= .25 ? 'Moderate' : 'Quiet';
  const win = Array.from({ length: h.win[1] - h.win[0] + 1 }, (_, i) => h.win[0] + i);
  const quiet = win.reduce((a, x) => row[x] < row[a] ? x : a, win[0]);
  const hr = x => (x % 12 || 12) + (x < 12 ? ' AM' : ' PM');
  const dayName = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][dow];
  const bars = row.slice(6, 24).map((v, i) => { const x = i + 6, on = x >= h.win[0] && x <= h.win[1];
    return `<i class="${on ? 'win' : ''}${x === quiet ? ' best' : ''}" style="height:${Math.max(4, v / peak * 100)}%" title="${hr(x)}: ${lvl(v).toLowerCase()}"></i>`; }).join('');
  return `<div class="crowd"><div class="crowd-head"><b>How busy it gets on ${dayName}</b><span>${lvl(row[quiet])} at ${hr(quiet)} · busiest around ${hr(dayPeak)}</span></div>
    <div class="crowd-bars">${bars}</div><div class="crowd-axis"><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>11 PM</span></div>
    <small>From MTA subway ridership at stations nearby, recent ${dayName} (latest data ${crowdLatest.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: crowdLatest.getUTCFullYear() === new Date().getFullYear() ? undefined : 'numeric', timeZone: 'UTC' })})</small></div>`;
}

function renderHoliday() {
  if (!holData) return;
  $('hol-grid').innerHTML = holData.map(d => {
    const { h } = d, b = bestTime(d), ph = holPhotos[h.wiki];
    let pick = '<div class="hol-pick"><span class="gorb" data-c="cloud"><svg><use href="#i-cloud"/></svg></span><div><b>Forecast unavailable</b><span>Check back in a moment</span></div></div>';
    if (b) {
      const k = kind(b.best.code, b.best.day), when = dayLabel(b.best, b.off), win = `${h.win[0] % 12 || 12}${h.win[0] < 12 ? ' AM' : ' PM'}–${h.win[1] % 12 || 12} PM`;
      const tonight = b.first.key !== b.best.key ? `${dayLabel(b.first, b.off)}: ${describe(b.first)}` : 'That\'s the nicest window in the forecast';
      pick = `<div class="hol-pick">${orb(k)}<div><b>${h.indoor ? 'Indoors, so any day works. Getting there ' + when.replace(/^(Today|Tomorrow)$/, m => m.toLowerCase()) + ':' : 'Best time: ' + when + ', ' + win}</b><span>${describe(b.best)}</span><span>${tonight}</span></div></div>`;
    }
    const links = `<a class="w7" href="https://www.google.com/maps/dir/?api=1&destination=${h.lat},${h.lon}" target="_blank" rel="noopener">Directions</a>` +
      (h.site ? `<a class="w7" href="${h.site}" target="_blank" rel="noopener">Official site</a>` : '');
    return `<article class="glass pane hol-card" id="hol-${h.id}">
      <div class="hol-photo">${ph ? `<img src="${ph.src}" alt="${h.name}" loading="lazy">` : '<span class="ph-empty">Loading photo…</span>'}
        <div class="chips"><span>${h.boro}</span><span>${h.indoor ? 'Indoor' : 'Outdoor'}</span></div>
        ${ph ? `<a class="credit" href="${ph.page}" target="_blank" rel="noopener">Photo: Wikipedia</a>` : ''}
        ${STREETVIEW_KEY ? `<button class="sv-btn" data-sv="${h.id}" aria-pressed="false">360° view</button>` : `<a class="sv-btn" href="${svLink(h)}" target="_blank" rel="noopener">360° view</a>`}</div>
      <div class="hol-body"><h3>${h.name}</h3><span class="season">${h.toText} · ${h.hours}</span><p>${h.about}</p>${pick}${crowdBlock(h, b)}<div class="hol-links">${links}</div></div>
    </article>`;
  }).join('');
  // teaser: the best outdoor evening this week
  const outdoor = holData.filter(d => !d.h.indoor).map(d => ({ d, b: bestTime(d) })).filter(x => x.b);
  if (outdoor.length) {
    const top = outdoor.reduce((a, x) => x.b.best.score > a.b.best.score ? x : a);
    $('hol-teaser-t').textContent = `Best outdoor pick: ${top.d.h.name}, ${dayLabel(top.b.best, top.b.off).replace(/^(Today|Tomorrow)$/, m => m.toLowerCase())} (${describe(top.b.best)})`;
  }
  ensureHolMap();
}
async function loadHolidayPhotos(spots) {
  const titles = [...new Set(spots.map(h => h.wiki))];
  try {
    const p = new URLSearchParams({ action: 'query', format: 'json', origin: '*', prop: 'pageimages|info', inprop: 'url', piprop: 'thumbnail', pithumbsize: 960, redirects: 1, titles: titles.join('|') });
    const j = await getJSON('https://en.wikipedia.org/w/api.php?' + p);
    const alias = {}; [...(j.query.normalized || []), ...(j.query.redirects || [])].forEach(r => alias[r.from] = r.to);
    const byTitle = {}; Object.values(j.query.pages || {}).forEach(pg => { if (pg.thumbnail) byTitle[pg.title] = { src: pg.thumbnail.source, page: pg.fullurl }; });
    titles.forEach(t => { let k = t; for (let n = 0; n < 3 && alias[k]; n++) k = alias[k]; if (byTitle[k]) holPhotos[t] = byTitle[k]; });
  } catch {}
  titles.filter(t => !holPhotos[t]).forEach(t => holPhotos[t] = null);
  renderHoliday();
  document.querySelectorAll('.hol-photo .ph-empty').forEach(e => e.textContent = 'Photo unavailable');
}
function ensureHolMap() {
  if (!window.L || !holData || !document.querySelector('[data-view=plan]').classList.contains('on')) return;
  if (!holMap) {
    holMap = L.map('hol-map', { zoomControl: !matchMedia('(pointer: coarse)').matches, scrollWheelZoom: false, attributionControl: true });
    holMap.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(holMap);
    const lbl = () => $('hol-map').classList.toggle('labels', holMap.getZoom() >= 13);
    holMap.on('zoomend', lbl);
    holData.forEach(({ h }) => L.marker([h.lat, h.lon], { title: h.name, icon: L.divIcon({ className: '', html: `<div class="hol-pin${h.indoor ? ' in' : ''}"><i></i><b>${h.name.replace(' Christmas Tree', '').replace(' Christmas Lights', ' lights').replace('NYBG ', '')}</b></div>`, iconSize: [20, 20], iconAnchor: [10, 10] }) })
      .addTo(holMap).on('click', () => document.getElementById('hol-' + h.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' })));
  }
  setTimeout(() => { holMap.invalidateSize(); holMap.fitBounds(holData.map(({ h }) => [h.lat, h.lon]), { padding: [36, 36] }); }, 60);
}
$('hol-grid').addEventListener('click', e => {
  const b = e.target.closest('button.sv-btn'); if (!b) return;
  const h = HOLIDAY.find(x => x.id === b.dataset.sv), box = b.closest('.hol-photo'), on = b.getAttribute('aria-pressed') !== 'true';
  b.setAttribute('aria-pressed', on); b.textContent = on ? 'Photo' : '360° view';
  box.classList.toggle('sv-on', on);
  let f = box.querySelector('iframe');
  if (on && !f) { f = document.createElement('iframe'); f.src = svEmbed(h); f.title = `Street View: ${h.name}`; f.loading = 'lazy'; f.allowFullscreen = true; f.referrerPolicy = 'no-referrer-when-downgrade'; box.appendChild(f); }
});
$('hol-teaser').addEventListener('click', () => { showTab('plan'); setTimeout(() => $('holiday').scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); });

/* ── start ─────────────────────────────────────────────── */
document.querySelectorAll('.wet').forEach(w => w.insertAdjacentHTML('beforeend', '<i class="trickle" aria-hidden="true"></i>'));
if (state.unit === 'C') { $('u-f').setAttribute('aria-pressed', false); $('u-c').setAttribute('aria-pressed', true); }
load(state.city);
setInterval(() => { if (!document.hidden && state.wx) load(state.city, true); }, 15 * 60 * 1000);
setInterval(() => { if (state.wx) { renderToday(); checkNotices(); } }, 60 * 1000);
// keep the broadcast view in sync with the chosen city
addEventListener('storage', e => { if (e.key === 'aw:city' || e.key === 'aw:unit') location.reload(); });
})();
