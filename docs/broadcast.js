/* AERO WX broadcast view — live data for the "Local on the 8s"-style loop.
 * Uses the city and units chosen in the Aero view (saved in this browser). */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const q = new URLSearchParams(location.search);
const read = (k, d) => { try { const v = localStorage.getItem('aw:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const city = read('city', { name: 'Queens', region: 'New York, United States', lat: 40.7282, lon: -73.7949, cc: 'US' });
const saved = read('saved', []);
const C = read('unit', 'F') === 'C';
const T = f => Math.round(C ? (f - 32) * 5 / 9 : f);
const SPD = m => Math.round(C ? m * 1.609 : m);
const SU = C ? 'KM/H' : 'MPH';
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], DIRW = ['NORTH', 'NORTHEAST', 'EAST', 'SOUTHEAST', 'SOUTH', 'SOUTHWEST', 'WEST', 'NORTHWEST'];
const dir = d => DIRS[Math.round(d / 45) % 8], dirW = d => DIRW[Math.round(d / 45) % 8];
const SHORT = c => c <= 1 ? 'Sunny' : c === 2 ? 'P Cloudy' : c === 3 ? 'Cloudy' : c <= 48 ? 'Fog' : c <= 57 ? 'Drizzle' : c === 61 || c === 80 ? 'Lt Rain' : c <= 63 || c === 81 ? 'Rain' : c <= 67 ? 'Frz Rain' : c <= 71 || c === 85 ? 'Lt Snow' : c <= 77 || c === 86 ? 'Snow' : c === 82 || c === 65 ? 'Hvy Rain' : 'T-Storm';
const LONG = c => c <= 1 ? 'sunny' : c === 2 ? 'partly cloudy' : c === 3 ? 'cloudy' : c <= 48 ? 'foggy' : c <= 57 ? 'drizzle' : c <= 67 || (c >= 80 && c <= 82) ? 'rain' : c <= 77 || c === 85 || c === 86 ? 'snow' : 'thunderstorms';
const TWO = c => c <= 1 ? 'Sunny' : c === 2 ? 'Partly<br>Cloudy' : c === 3 ? 'Mostly<br>Cloudy' : c <= 48 ? 'Fog' : c <= 57 ? 'Drizzle' : c <= 67 || (c >= 80 && c <= 82) ? 'Rain<br>Likely' : c <= 77 || c === 85 || c === 86 ? 'Snow<br>Likely' : 'Thunder-<br>storms';
const ICO = (c, day = 1) => c <= 1 ? (day ? 'b-sun' : 'b-moon') : c === 2 ? (day ? 'b-partly' : 'b-moon') : c === 3 || c <= 48 ? 'b-cloud' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'b-snow' : c >= 95 ? 'b-storm' : 'b-rain';
const short = n => n.length > 15 ? n.slice(0, 14) + "." : n;
const place = `${city.name}${city.region ? ', ' + (city.region.split(',')[0].replace('New York', 'NY')) : ''}`;

let page = q.get('page') || 'text';
const titles = () => ({ text: ['Local Forecast', place], ext: ['Extended Forecast', place], obs: ['Latest Observations', obsTitle], travel: ['Travel Forecast', travelTitle] });
let obsTitle = 'Your Area', travelTitle = 'For Tomorrow';
function show(pg) {
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.id === 'p-' + pg));
  const t = titles()[pg]; document.querySelector('#title span').textContent = t[0]; $('sub').textContent = t[1];
  if (pg === 'text') fit();
}
// shrink the forecast text until it fits the panel
function fit() {
  const w = $('words'), box = w.parentElement; let size = 9;
  w.style.setProperty('--fit', `calc(var(--u) * ${size})`);
  requestAnimationFrame(() => { while (w.scrollHeight > box.clientHeight * .92 && size > 3) { size -= .2; w.style.setProperty('--fit', `calc(var(--u) * ${size})`); } });
}

const NYC_STATIONS = [['KLGA', 'LaGuardia'], ['KJFK', 'JFK Airport'], ['KNYC', 'Central Park'], ['KEWR', 'Newark'], ['KHPN', 'White Plains'], ['KISP', 'Islip']];
const cleanName = n => (n || '').replace(/,.*$/, '').replace(/\b(International|Intl|Regional|Municipal|Airport|Field|Executive|County|Memorial)\b/gi, '').replace(/\s+/g, ' ').trim() || n;
const OBS = [[/thunder/i, 'T-Storm'], [/heavy rain/i, 'Hvy Rain'], [/light rain|drizzle/i, 'Lt Rain'], [/rain|showers/i, 'Rain'], [/heavy snow/i, 'Hvy Snow'], [/light snow/i, 'Lt Snow'], [/snow/i, 'Snow'],
  [/freezing|sleet|ice/i, 'Frz Rain'], [/fog|mist/i, 'Fog'], [/haze|smoke/i, 'Haze'], [/mostly cloudy/i, 'M Cloudy'], [/partly|scattered/i, 'P Cloudy'], [/cloudy|overcast/i, 'Cloudy'],
  [/mostly clear|mostly sunny|fair/i, 'Fair'], [/clear/i, 'Clear'], [/sunny/i, 'Sunny'], [/wind/i, 'Windy']];
const obsText = t => { if (!t) return 'N/A'; const m = OBS.find(([r]) => r.test(t)); return m ? m[1] : t.slice(0, 9); };
const TRAVEL = [['New York', 40.7128, -74.006], ['Boston', 42.3601, -71.0589], ['Philadelphia', 39.9526, -75.1652], ['Washington', 38.9072, -77.0369], ['Chicago', 41.8781, -87.6298], ['Miami', 25.7617, -80.1918]];
const FC = 'https://api.open-meteo.com/v1/forecast';
const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return r.json(); };
const multi = (pts, extra) => FC + '?' + new URLSearchParams({ latitude: pts.map(p => p[1]).join(','), longitude: pts.map(p => p[2]).join(','), temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', timezone: 'auto', ...extra });

async function load() {
  try {
    const w = await get(FC + '?' + new URLSearchParams({ latitude: city.lat, longitude: city.lon, timezone: 'auto', timeformat: 'unixtime', forecast_days: 6, temperature_unit: 'fahrenheit', wind_speed_unit: 'mph',
      current: 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,pressure_msl,is_day',
      hourly: 'temperature_2m,weather_code,precipitation_probability,wind_speed_10m,wind_direction_10m,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,wind_direction_10m_dominant' }));
    const off = w.utc_offset_seconds, now = Date.now() / 1000, c = w.current, D = w.daily, H = w.hourly;
    let ti = 0; for (let k = 0; k < D.time.length; k++) if (D.time[k] + off <= now + off) ti = k;
    const dname = (t, long) => new Date((t + off) * 1000).toLocaleDateString('en-US', { weekday: long ? 'long' : 'short', timeZone: 'UTC' });
    // local forecast text: this period and the next, written like the old NWS zone forecast
    const hr = new Date((now + off) * 1000).getUTCHours();
    const span = (from, to) => H.time.map((t, i) => i).filter(i => H.time[i] >= from && H.time[i] < to);
    const start0 = D.time[ti];
    const periods = hr < 17
      ? [['Today', span(now, start0 + 18 * 3600), 'High'], ['Tonight', span(start0 + 18 * 3600, start0 + 30 * 3600), 'Low']]
      : [['Tonight', span(now, start0 + 30 * 3600), 'Low'], [dname(D.time[ti + 1], true), span(start0 + 30 * 3600, start0 + 42 * 3600), 'High']];
    const words = periods.map(([name, idx, hl]) => {
      if (!idx.length) return '';
      const temps = idx.map(i => H.temperature_2m[i]), codes = idx.map(i => H.weather_code[i]), pop = Math.max(...idx.map(i => H.precipitation_probability[i] ?? 0));
      const worst = Math.max(...codes), ws = idx.map(i => H.wind_speed_10m[i]), wd = (H.wind_direction_10m || [])[idx[Math.floor(idx.length / 2)]] ?? c.wind_direction_10m;
      const lo = Math.round(Math.min(...ws) / 5) * 5, hi = Math.max(lo + 5, Math.round(Math.max(...ws) / 5) * 5);
      const sky = worst >= 51 ? `${LONG(worst)}${pop >= 70 ? ' likely' : pop >= 30 ? ' possible' : ''}` : LONG(codes[Math.floor(codes.length / 2)]);
      const t = hl === 'High' ? Math.max(...temps) : Math.min(...temps);
      const skyText = hl === 'Low' ? sky.replace('sunny', 'clear') : sky;
      return `${name}...${skyText}. ${hl} near ${T(t)}. ${lo < 3 ? 'Light winds' : `${dirW(wd)} wind ${SPD(lo)} to ${SPD(hi)} ${SU}`}.${pop >= 20 ? ` Chance of precipitation ${Math.round(pop / 10) * 10} percent.` : ''}`;
    }).filter(Boolean).join(' ');
    $('words').innerHTML = words.replace(/\. /g, '. ');
    // extended: the next three days
    $('ext').innerHTML = [1, 2, 3].map(n => ti + n).filter(i => i < D.time.length).map(i =>
      `<div class="day"><h3>${dname(D.time[i])}</h3><svg><use href="#${ICO(D.weather_code[i])}"/></svg><p>${TWO(D.weather_code[i])}</p><div class="lohi"><span>Lo</span><span>Hi</span><b>${T(D.temperature_2m_min[i])}</b><b>${T(D.temperature_2m_max[i])}</b></div></div>`).join('');
    $('baro').textContent = `Barometric Pressure: ${C ? Math.round(c.pressure_msl) + ' hPa' : (c.pressure_msl * 0.02953).toFixed(2) + ' in.'}`;
    $('humid').textContent = `Humidity: ${c.relative_humidity_2m}%`;
    $('tnow').textContent = `Temp: ${T(c.temperature_2m)}°${C ? 'C' : 'F'}`;
    // crawl
    const tm = ti + 1;
    $('crawl').textContent = `Conditions at ${city.name}: ${SHORT(c.weather_code).replace('Lt', 'Light').replace('P ', 'Partly ').replace('Hvy', 'Heavy').replace('Frz', 'Freezing')}, ${T(c.temperature_2m)}°${C ? 'C' : 'F'}, humidity ${c.relative_humidity_2m}%, wind ${dir(c.wind_direction_10m)} ${SPD(c.wind_speed_10m)} ${SU.toLowerCase()}. ` +
      `${dname(D.time[tm], true)}: ${LONG(D.weather_code[tm])}, high ${T(D.temperature_2m_max[tm])}, low ${T(D.temperature_2m_min[tm])}${(D.precipitation_probability_max[tm] ?? 0) >= 30 ? `, ${D.precipitation_probability_max[tm]}% chance of precipitation` : ''}... `;
    document.querySelector('.crawl p').style.setProperty('--dur', Math.max(25, $('crawl').textContent.length * .28) + 's');
    travelTitle = 'For ' + dname(D.time[tm], true);
    // observations: real station reports from the National Weather Service (US);
    // outside the US, current conditions for this city and the saved ones
    const nearNYC = Math.abs(city.lat - 40.73) < 0.6 && Math.abs(city.lon + 73.93) < 0.7;
    try {
      let rows;
      if (!city.cc || city.cc === 'US') {
        let stations = nearNYC ? NYC_STATIONS : null;
        if (!stations) {
          const pt = await get(`https://api.weather.gov/points/${(+city.lat).toFixed(4)},${(+city.lon).toFixed(4)}`);
          const st = await get(pt.properties.observationStations);
          stations = st.features.slice(0, 6).map(f => [f.properties.stationIdentifier, cleanName(f.properties.name)]);
        }
        const obs = await Promise.all(stations.map(([id, name]) => get(`https://api.weather.gov/stations/${id}/observations/latest`).then(j => [name, j.properties]).catch(() => [name, null])));
        rows = obs.filter(([, o]) => o).map(([name, o]) => {
          const tC = o.temperature?.value, ws = o.windSpeed?.value, wd = o.windDirection?.value;
          const t = tC === null || tC === undefined ? 'M' : T(tC * 9 / 5 + 32);
          const wind = ws === null || ws === undefined ? 'M' : ws < 5 ? 'Calm' : `${wd === null || wd === undefined ? 'VRB' : dir(wd)} ${SPD(ws / 1.609)}`;
          return [name, t, obsText(o.textDescription), wind];
        });
        obsTitle = nearNYC ? 'New York Area' : city.name + ' Area';
      } else {
        const pts = [[city.name, city.lat, city.lon], ...saved.filter(s => Math.abs(s.lat - city.lat) > .01 || Math.abs(s.lon - city.lon) > .01).map(s => [s.name, s.lat, s.lon])].slice(0, 6);
        let o = await get(multi(pts, { current: 'temperature_2m,weather_code,wind_speed_10m,wind_direction_10m' })); if (!Array.isArray(o)) o = [o];
        rows = o.map((r, i) => [pts[i][0], T(r.current.temperature_2m), SHORT(r.current.weather_code), r.current.wind_speed_10m < 3 ? 'Calm' : dir(r.current.wind_direction_10m) + ' ' + SPD(r.current.wind_speed_10m)]);
        obsTitle = 'Current Conditions';
      }
      if (!rows.length) throw new Error('none');
      $('obs').innerHTML = `<tr><th>Location</th><th class="n">°${C ? 'C' : 'F'}</th><th>Weather</th><th>Wind</th></tr>` +
        rows.map(([n, t, w, wi]) => `<tr><td>${short(n)}</td><td class="n">${t}</td><td>${w}</td><td>${wi}</td></tr>`).join('');
    } catch { $('obs').innerHTML = '<tr><td class="err">Observations unavailable right now</td></tr>'; }
    try {
      let tr = await get(multi(TRAVEL, { daily: 'weather_code,temperature_2m_max,temperature_2m_min', forecast_days: 3 })); if (!Array.isArray(tr)) tr = [tr];
      $('travel').innerHTML = '<tr><th></th><th></th><th class="n">Low</th><th class="n">High</th></tr>' +
        tr.map((r, i) => `<tr><td class="city">${TRAVEL[i][0]}</td><td class="ic"><svg><use href="#${ICO(r.daily.weather_code[1])}"/></svg></td><td class="n">${T(r.daily.temperature_2m_min[1])}</td><td class="n">${T(r.daily.temperature_2m_max[1])}</td></tr>`).join('');
    } catch { $('travel').innerHTML = '<tr><td class="err">Travel forecast unavailable</td></tr>'; }
    show(page);
  } catch (e) {
    console.warn('broadcast load failed', e);
    $('words').innerHTML = '<span class="err">Weather data is temporarily unavailable.</span> Stay tuned for your local forecast...';
    $('crawl').textContent = 'Weather data temporarily unavailable. Please stand by...';
    show(page = 'text');
    setTimeout(load, 60000);
  }
}

// the loop: each page holds, then the next one cuts in
const order = ['text', 'ext', 'obs', 'travel'];
if (!q.get('page')) setInterval(() => show(page = order[(order.indexOf(page) + 1) % order.length]), 10000);
const clock = () => { const d = new Date();
  $('clock').innerHTML = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) + '<br>' +
    d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '').toUpperCase(); };
clock(); setInterval(clock, 1000);
load(); setInterval(load, 10 * 60 * 1000);
addEventListener('resize', () => { tuneCRT(); if (page === 'text') fit(); });
// the TV softness scales with the screen, so small screens stay readable
function tuneCRT() {
  const u = Math.min(innerHeight / 100, innerWidth * .0062), k = u / 9.6;
  $('crt-blur').setAttribute('stdDeviation', `${(2.6 * k).toFixed(2)} ${(1 * k).toFixed(2)}`);
  $('crt-r').setAttribute('dx', (3 * k).toFixed(2)); $('crt-b').setAttribute('dx', (-3 * k).toFixed(2));
  $('crt-glow').setAttribute('stdDeviation', `${(9 * k).toFixed(1)} ${(4 * k).toFixed(1)}`);
}
tuneCRT();

// controls: music, full screen, auto-hide
const music = () => { const on = !AeroMusic.playing; on ? AeroMusic.play('broadcast') : AeroMusic.stop(); $('music').setAttribute('aria-pressed', on); };
$('music').addEventListener('click', music);
const fs = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {}); else document.exitFullscreen?.(); };
$('fs').addEventListener('click', fs);
document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement; $('fs').setAttribute('aria-pressed', on); $('fs').textContent = on ? '⛶ EXIT FULL SCREEN' : '⛶ FULL SCREEN'; });
addEventListener('keydown', e => { if (e.key === 'f' || e.key === 'F') fs(); if (e.key === 'm' || e.key === 'M') music(); if (e.key === 'ArrowRight') show(page = order[(order.indexOf(page) + 1) % 4]); if (e.key === 'ArrowLeft') show(page = order[(order.indexOf(page) + 3) % 4]); });
let idle; const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 3000); };
['mousemove', 'touchstart', 'keydown'].forEach(ev => addEventListener(ev, wake, { passive: true })); wake();

if (q.get('crt') === '0') document.body.classList.add('nocrt');
// one tile of TV snow, drawn once and shuffled around by CSS
const nc = document.createElement('canvas'); nc.width = nc.height = 256; const nx = nc.getContext('2d'), im = nx.createImageData(256, 256);
for (let i = 0; i < im.data.length; i += 4) { const v = Math.random() * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
nx.putImageData(im, 0, 0); document.querySelector('.snow').style.backgroundImage = `url(${nc.toDataURL()})`;
})();
