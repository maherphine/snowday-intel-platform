// Original vector landscape and forecast symbols, rendered locally on the TV.
export function weatherSymbol(text, daylight = true) {
  if (!text) return "";
  const snow = /snow|flurr|sleet|ice pellets/i.test(text);
  const rain = /rain|drizzle|shower/i.test(text);
  const storm = /thunder/i.test(text);
  const fog = /fog|haze|mist|smoke/i.test(text);
  const cloud = snow || rain || storm || fog || /cloud|overcast|partly sunny/i.test(text);
  const sun = daylight ? '<circle r="13" fill="#ffcd5a"/><path stroke="#ffd86b" stroke-width="3.4" stroke-linecap="round" d="M0-23v4M0 19v4M-23 0h4M19 0h4M-16-16l3 3M13 13l3 3M-16 16l3-3M13-13l3-3"/>'
    : '<path fill="#ffe59a" d="M7-19A20 20 0 1 0 20 9A18 18 0 0 1 7-19"/>';
  const sky = !cloud || /partly|mostly sunny|mostly clear/i.test(text)
    ? '<g transform="translate(' + (cloud ? '42 23) scale(.8)' : '32 31) scale(1.15)') + '">' + sun + '</g>' : "";
  const drops = snow ? '<path stroke="#a4eaff" stroke-width="3.4" stroke-linecap="round" d="M19 51v7m-3-4h6m10-2v7m-3-4h6m10-4v7m-3-4h6"/>'
    : storm ? '<path fill="#ffce57" d="M31 43h11L29 62l3-11h-7z"/>'
    : rain ? '<path stroke="#61d9ff" stroke-width="4" stroke-linecap="round" d="M20 51l-3 6m16-6-3 6m16-6-3 6"/>'
    : fog ? '<path stroke="#aec9df" stroke-width="3" d="M10 52h44M17 58h30"/>' : "";
  return '<svg viewBox="0 0 64 64" aria-hidden="true">' + sky +
    (cloud ? '<path fill="#eaf7ff" d="M15 47a11 11 0 0 1-1-22 16 16 0 0 1 31-1 12 12 0 1 1 3 23z"/><path fill="#bad6ed" d="M9 44q4 3 8 3h31a12 12 0 0 0 10-5q-11-5-21-2T9 44"/>' : '') +
    drops + '</svg>';
}

export function skyMode(text) {
  if (!text) return "unknown";
  if (/snow|flurr|sleet|ice pellets/i.test(text)) return "snow";
  if (/rain|drizzle|shower|thunder/i.test(text)) return "rain";
  if (/overcast|mostly cloudy|fog|haze|^cloudy/i.test(text)) return "cloud";
  return "clear";
}
export function landscape(daylight = true, mode = "clear") {
  const covered = mode !== "clear";
  const sky = covered
    ? (daylight ? ["#264971","#7d9ebb","#b9d7e6"] : ["#071120","#183a59","#567797"])
    : daylight ? ["#1453a0","#5499de","#ffd59f"] : ["#081333","#22467e","#ab81ab"];
  const rows = (n, base, size, color, phase) => Array.from({length:n}, (_,i) => {
    const x = i * 1560 / (n - 1);
    const y = base + Math.sin(i * .17 + phase) * 13 + Math.cos(i * .06) * 10;
    const scale = size * (.43 + .62 * Math.abs(Math.sin(i * 5.71 + phase)));
    return '<use href="#fir" fill="' + color + '" transform="translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') scale(' + scale.toFixed(2) + ')"/>';
  }).join("");
  const stars = daylight || covered ? "" : Array.from({length:72},(_,i) =>
    '<circle fill="white" opacity=".66" cx="' + i*143%1511 + '" cy="' + i*i*29%219 + '" r="' + (i%4===0?1.5:.8) + '"/>').join("");
  const precipitation = ["snow", "rain"].includes(mode) ?
    Array.from({ length: 95 }, (_, i) => {
      const x = (i * 67 + i * i * 47) % 1500, y = (i * 93 + i * i * 13) % 470;
      return mode === "snow"
        ? '<circle cx="' + x + '" cy="' + y + '" r="' + (i % 3 + 1) + '"/>'
        : '<path stroke="#bce5ff" stroke-width="1.7" d="M' + x + ' ' + y + 'l-4 13"/>';
    }).join("") : "";
  return `<svg viewBox="0 0 1500 560" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <linearGradient id="winter-sky" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset=".43" stop-color="${sky[1]}"/><stop offset=".7" stop-color="${sky[2]}"/></linearGradient>
    <radialGradient id="glow"><stop stop-color="#fff0bc" stop-opacity=".78"/><stop offset="1" stop-color="#ffc085" stop-opacity="0"/></radialGradient>
    <linearGradient id="field" x2=".4" y2="1"><stop stop-color="#fff6e2"/><stop offset="1" stop-color="#76aae3"/></linearGradient>
    <path id="fir" d="M0-111L-16-77-9-80-23-55-14-58-31-29-20-33-37-4-4-9-4 1H4V-9L36-5 19-34 31-30 13-59 23-55 8-81 16-76Z"/>
    <g id="pine"><use href="#fir" fill="#123668"/><path fill="#9dc9ed" d="M0-111L-16-77-5-85-22-56-10-63-30-30-12-41-35-7-14-20-8-36 1-45-7-43 6-67-3-65 5-84 0-82Z"/></g>
  </defs>
  <path fill="url(#winter-sky)" d="M0 0h1500v560H0z"/>${stars}
  <g opacity="${covered ? 0 : 1}">
  <circle cx="1080" cy="208" r="243" fill="url(#glow)" opacity="${daylight ? 1 : .28}"/>
  <circle cx="1080" cy="208" r="${daylight ? 70 : 45}" fill="${daylight ? '#fff2c5' : '#e5f5ff'}"/>
  </g>
  <g fill="#f0f6ff" opacity=".34"><path d="M593 201q137-22 223-10t173 9l-109 5zM1166 128q66-16 114-15t173 8l-139 4zM914 240q87-7 121-4t137 5l-147 3Z"/></g>
  <path fill="#799cd0" d="M0 348Q330 255 765 317T1500 277V560H0Z"/>
  ${rows(128,353,.49,"#668bc1",2)}
  <path fill="#abc8ed" d="M0 376Q360 292 846 365T1500 325V560H0Z"/>
  ${rows(91,397,.72,"#396597",4)}
  <path fill="url(#field)" d="M0 389Q315 337 738 399T1500 368V560H0Z"/>
  <g transform="translate(1128 298)">
    <rect x="107" width="41" height="103" fill="#7085a9"/><path d="M107 0a20.5 19 0 0 1 41 0" fill="#eef5ff"/><path stroke="#49618c" stroke-width="2" d="M107 6h41M107 21h41M107 36h41"/>
    <path fill="#a33834" d="M-36 55L12 13l52 42v54H-36z"/><path fill="#722d38" d="M64 55h103v54H64z"/>
    <path fill="#eff7ff" d="M-48 56L9 6h108l61 51H58L11 18l-48 42Z"/>
    <path fill="#bddefa" d="M11 9l49 43h111l-55-43z"/>
    <path fill="#452d3b" stroke="#ffe9d2" stroke-width="3" d="M-9 108V67h41v41M-8 67l39 40m0-40-39 40"/>
    <path fill="#ffcb6e" d="M6 39h13v14H6zM83 71h12v13H83zM112 71h12v13h-12zM140 71h12v13h-12z"/>
  </g>
  <path fill="url(#field)" d="M0 438Q357 479 777 420T1500 447V560H0Z"/>
  <path fill="#648cc3" d="M1135 405q-230 43-425 48T290 560h323q-37-57 170-83t352-72" opacity=".61"/>
  <g transform="translate(920 413) scale(1.2)"><use href="#pine"/></g><g transform="translate(966 423) scale(.8)"><use href="#pine"/></g>
  <g transform="translate(1366 445) scale(1.56)"><use href="#pine"/></g><g transform="translate(1418 458) scale(2.25)"><use href="#pine"/></g>
  <path fill="#5a89c4" d="M0 492Q567 552 1151 475T1500 451V560H0Z"/>
  <path stroke="#294772" stroke-width="5" fill="none" d="M968 458l538 51M968 447l538 39"/>
  ${Array.from({length:11},(_,i)=>'<path fill="#173966" d="M'+(970+i*52)+' '+(440+i*3.3)+'h'+(6+i*.6)+'v'+(30+i*3)+'h-'+(6+i*.6)+'Z"/>').join("")}
  <path fill="#0b2452" opacity="${daylight ? .06 : .44}" d="M0 0h1500v560H0z"/>
  <g opacity=".58" fill="white">${precipitation}</g>
  </svg>`;
}

// Forecast freshness and station age are independent. Never promote a future hour to "now".
export function currentWeather(point, now = Date.now()) {
  const recent = (stamp, minutes) => {
    const age = now - Date.parse(stamp);
    return age >= -60000 && age <= minutes * 60000;
  };
  const hours = recent(point?.retrievedAt, 30) && recent(point?.issuedAt, 720)
    ? (point.hours || []).filter(h => Number.isFinite(h.temperature) &&
        (!h.temperatureUnit || h.temperatureUnit === "F") &&
        Number.isFinite(Date.parse(h.startTime)) &&
        (h.endTime ? Date.parse(h.endTime) : Date.parse(h.startTime) + 3600000) > now)
    : [];
  const current = hours.find(h => Date.parse(h.startTime) <= now);
  const obs = point?.observation;
  const observed = obs?.station && Number.isFinite(obs.temperatureF) &&
    recent(obs.observedAt, 90) && Date.parse(obs.observedAt) <= now ? obs : null;
  return {
    hours, current, observed,
    temperature: observed?.temperatureF ?? current?.temperature,
    description: observed ? observed.description || "Station observation" : current?.shortForecast,
  };
}
