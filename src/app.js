/* ===== VAG Diagnostyka – interfejs ===== */
(function () {
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const GROUPS = [['silnik', 'Silnik'], ['chlodzenie', 'Chłodzenie i temperatury'], ['doladowanie', 'Doładowanie'], ['mieszanka', 'Mieszanka']];
  const ORDER = {
    silnik: ['rpm', 'speed', 'load', 'absload', 'tps', 'pedal', 'pedalRel', 'timing', 'tqDem', 'tqAct', 'tqU', 'tqUsp', 'fuelRate', 'fuelLvl', 'ecuV', 'adapterV', 'runTime'],
    chlodzenie: ['coolant', 'coolant2', 'oil', 'iat', 'iatRise', 'ambient', 'cat1', 'cat2'],
    doladowanie: ['boost', 'boostTarget', 'boostDev', 'wgCmd', 'wgAct', 'map', 'mapX', 'boostCmdAbs', 'boostActAbs', 'baro', 'baroU', 'mapU', 'mapUsp', 'chgU', 'chgUsp', 'wgU', 'wgUsp', 'wgV', 'wgVl', 'wgDuty', 'turboU', 'compIn', 'maf'],
    mieszanka: ['lambdaA', 'lambdaV', 'lambdaCmd', 'lambdaDev', 'trimTotal', 'stft1', 'ltft1', 'stft2', 'ltft2', 'fuelSys', 'railP', 'railPabs', 'injTiming', 'o2s2', 'o2s2trim', 'lambdaI', 'lambdaVv']
  };
  const WIDE = { rpm: {}, coolant: {}, boost: { target: 'boostTarget' }, lambdaA: { target: 'lambdaCmd' }, lambdaV: { target: 'lambdaCmd' }, trimTotal: { zero: true } };

  const CAT = {};
  PIDS.forEach(def => def.outs.forEach(o => { CAT[o.key] = { ...o, g: def.g, pid: def.pid, slow: !!def.slow }; }));
  DERIVED.forEach(d => { CAT[d.key] = { ...d, derived: true }; });
  CAT.adapterV = { key: 'adapterV', name: 'Akumulator (gniazdo OBD)', unit: 'V', d: 1, min: 10, max: 16, g: 'silnik', special: true, check: voltCheck };
  /* Drugi czujnik temperatury płynu (za chłodnicą). Jego numeru UDS nie ma w żadnej otwartej bazie, więc aplikacja
     szuka go sama (panel Ogrzewanie), a dopiero potwierdzony na danych z testu staje się kanałem na żywo. */
  /* Ciśnienia ze sterownika Simos18 (UDS 0x22), których OBD nie podaje albo podaje inaczej: kolektor (MAP) i ciśnienie
     przed przepustnicą, każde rzeczywiste i zadane, oraz atmosferyczne. Kanał działa dopiero po tym, jak sterownik odpowie. */
  [['baroU', 0x13CA, 'Atmosferyczne (sterownik)', 'kPa', 1, 80, 110, 'doladowanie'], ['mapU', 0x39C0, 'Kolektor (MAP), rzeczywiste', 'kPa', 1, 0, 300, 'doladowanie'], ['mapUsp', 0x39C1, 'Kolektor (MAP), zadane', 'kPa', 1, 0, 300, 'doladowanie'],
   ['chgU', 0x202A, 'Przed przepustnicą, rzeczywiste', 'kPa', 1, 0, 300, 'doladowanie'], ['chgUsp', 0x2029, 'Przed przepustnicą, zadane', 'kPa', 1, 0, 300, 'doladowanie'],
   ['wgU', 0x39A2, 'Wastegate, położenie rzeczywiste', '%', 1, 0, 100, 'doladowanie'], ['wgUsp', 0x39A3, 'Wastegate, położenie zadane', '%', 1, 0, 100, 'doladowanie'],
   ['wgV', 0x3EA8, 'Wastegate, napięcie czujnika (skala założona)', 'V', 3, 0, 5, 'doladowanie'], ['wgVl', 0x3EAB, 'Wastegate, wyuczone zamknięcie (skala założona)', 'V', 3, 0, 5, 'doladowanie'], ['wgDuty', 0x3EA9, 'Wastegate, wysterowanie silnika (surowo)', '', 0, -32768, 32767, 'doladowanie'],
   ['turboU', 0x1040, 'Obroty turbosprężarki', 'tys. obr/min', 0, 0, 250, 'doladowanie'],
   ['tqU', 0x437C, 'Moment rzeczywisty', 'Nm', 0, 0, 400, 'silnik'], ['tqUsp', 0x4380, 'Moment żądany', 'Nm', 0, 0, 400, 'silnik']].forEach(([key, did, name, unit, d, min, max, g]) => {
    CAT[key] = { key, name, unit, d, min, max, g, special: true, uds: did, when: () => udsPr.ok.has(did) };
  });
  const udsPr = { ok: new Set(), elm: null, tried: null };
  CAT.coolant2 = { key: 'coolant2', name: 'Płyn za chłodnicą (czujnik 2)', unit: '°C', d: 0, min: -10, max: 130, g: 'chlodzenie', special: true, when: () => c2.sel != null };

  const store = {
    get(k, d) { try { const v = localStorage.getItem('vagdiag.' + k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('vagdiag.' + k, v); } catch (e) {} }
  };
  const framed = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
  const C2MOD = { tx: 0x7E0, rx: 0x7E8 };
  /* Kandydaci na czujnik 2: numer + sposób przeliczenia (C2DEC w heat2.js). PID 67 idzie zwykłym zapytaniem OBD. */
  async function readC2(e, ids) {
    const out = {}, uds = [...new Set(ids.filter(i => i >> 16 !== 8).map(i => i & 0xFFFF))];
    if (ids.some(i => i >> 16 === 8)) { const r = await e.op(async () => { await e.select(C2MOD.tx, C2MOD.rx); return e.request('0167', { attempts: 1 }); }); if (!r.err && /^4167/.test(r.data)) for (const i of ids) if (i >> 16 === 8) { const v = c2Value(i, r.data.slice(4).match(/../g).slice(0, 3).map(x => parseInt(x, 16))); if (v != null) out[i] = v; } }
    if (uds.length) { const m = await e.op(() => e.readDidsRaw(C2MOD, uds)); for (const i of ids) { const v = i >> 16 !== 8 ? c2Value(i, m[i & 0xFFFF]) : null; if (v != null) out[i] = v; } }
    return out;
  }
  const c2num = v => { const n = parseInt(v, 10); return isFinite(n) ? n : null; };
  const c2 = {
    sel: c2num(store.get('c2sel', null)),
    cands: String(store.get('c2cands', '')).split(',').map(c2num).filter(n => n != null),
    vals: {}, probe: false, scanning: false,
    choose(did) { c2.sel = did; store.set('c2sel', did == null ? '' : did); },
    setCands(l) { c2.cands = l; store.set('c2cands', l.join(',')); }
  };

  let elm = null, tr = null, mode = null, sup = new Set();
  let panels = null, tools = null, batt = null, diag = null, next = null, plan = null, bridge = null, currentTab = 'next', lastScanAt = 0;
  let vals = {}, seen = {}, hist = {}, mm = {}, tiles = [];
  let polling = false, pollRun = 0, cycle = 0, rec = null, wake = null, scanning = false, connecting = false, connFail = null, scanAfterMorning = false;
  /* „Wszystkie dane” bez temperatur: te są w zakładce „Klima i temperatury”. */
  const LIVE_GROUPS = GROUPS.filter(g => g[0] !== 'chlodzenie');
  let view = store.get('group', 'all'); if (!['silnik', 'doladowanie', 'mieszanka', 'all'].includes(view)) view = 'all';
  let report = blankReport();
  const logBuf = []; let logTimer = null;
  const sess = { on: false, log: [], id: null, ok: false };
  let journal = null;
  function sessStart() { sess.on = true; sess.log = []; sess.id = Date.now() + '-komunikacja'; sess.ok = false; }
  function sessSave(final, hold) {
    if (!journal || !sess.log.length) return;
    /* Nieudane próby: jeden plik na dzień zamiast osobnego pliku na każdą. */
    if (!sess.ok) { if (final) { const d = new Date(+sess.id.split('-')[0]); journal.add('komunikacja', 'Nieudane połączenia z tego dnia', `--- ${d.toLocaleTimeString('pl-PL')} · wersja ${APP_VERSION}\n` + sess.log.join('\n'), { id: `${d.toISOString().slice(0, 10)}-nieudane`, append: true }); } return; }
    journal.add('komunikacja', sess.ok ? 'Log komunikacji' : 'Log nieudanego połączenia', sess.log.join('\n'), { id: sess.id, quiet: !final, hold });
  }
  /* Log udanej sesji co 2 min do pamięci telefonu (bez wysyłki): 19.12 przepadł, bo zapisywał się dopiero przy rozłączeniu. */
  setInterval(() => { if (sess.on && sess.ok) sessSave(false, true); }, 120000);
  function sessEnd() {
    if (!sess.on) return;
    if (journal && sess.ok) journal.regStop(CAT);
    sessSave(true); sess.on = false;
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && sess.on && journal) { if (sess.ok) journal.regSave(CAT, true); sessSave(false); } });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  /* ---------- marka ---------- */
  const modKey = m => m.bmw != null ? 'b' + m.bmw : 'm' + m.tx;
  /* Marka z VIN ma pierwszeństwo przed ręcznym wyborem: 30.11 ręcznie ustawione Mitsubishi zostało przy podłączeniu Seata.
     Ręczny wybór działa tylko wtedy, gdy VIN nie wskazuje marki (albo jeszcze go nie odczytano). */
  function brand() { const v = brandOf(report.vin); if (v) return v; const o = store.get('brand', 'auto'); return o !== 'auto' ? o : 'vag'; }
  function modules() {
    const b = brand(); if (b === 'bmw') return BMW_MODULES; if (b !== 'mitsubishi') return MODULES;
    let extra = []; try { extra = report.vin ? JSON.parse(store.get('mitMods.' + report.vin, '[]')) : []; } catch (x) {}
    return [...MIT_MODULES, ...extra.filter(m => !MIT_MODULES.some(k => k.tx === m.tx))];
  }
  const BRAND_NAMES = { vag: 'VAG', bmw: 'BMW', mitsubishi: 'Mitsubishi' };
  function blankReport() { return { vin: null, calib: null, readiness: null, obd: null, freeze: null, modules: [], absent: [], adapter: null, at: null }; }
  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function plural(n, a, b, c) { if (n === 1) return a; const d = n % 10, h = n % 100; return (d >= 2 && d <= 4 && (h < 12 || h > 14)) ? b : c; }
  const nf = {};
  function fmtNum(v, d) { if (!nf[d]) nf[d] = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: d, maximumFractionDigits: d }); if (Math.abs(v) < Math.pow(10, -d) / 2) v = 0; return nf[d].format(v); }
  function fmtVal(c, v) { if (v == null || (!c.text && !isFinite(v))) return '—'; if (c.fmt) return c.fmt(v); return fmtNum(v, c.d ?? 0); }
  function tokens() { const s = getComputedStyle(document.documentElement); const g = n => s.getPropertyValue(n).trim(); return { accent: g('--accent'), warn: g('--warn'), crit: g('--crit'), ink: g('--ink'), muted: g('--muted'), line: g('--line'), mono: g('--f-mono') }; }

  /* ---------- komunikaty ---------- */
  function banner(text, kind = 'info', action) {
    $('#bannerText').textContent = text; const b = $('#banner'); b.className = 'banner ' + kind; b.hidden = !text;
    const a = $('#bannerAction'); a.hidden = !action;
    a.onclick = action ? () => { b.hidden = true; action.fn(); } : null;
    if (action) a.textContent = action.label;
  }
  $('#bannerClose').onclick = () => { $('#banner').hidden = true; };
  function chip(text, s) { const c = $('#connChip'); c.dataset.s = s || ''; c.querySelector('span').textContent = text; c.title = text; }
  const chipUi = chip;

  /* ---------- log ---------- */
  function logLine(s) {
    const t = new Date(); const ts = t.toTimeString().slice(0, 8) + '.' + String(t.getMilliseconds()).padStart(3, '0');
    logBuf.push(ts + '  ' + s); if (logBuf.length > 1500) logBuf.splice(0, logBuf.length - 1500);
    if (sess.on) { sess.log.push(ts + '  ' + s); if (sess.log.length > 40000) sess.log.splice(0, 5000); }
    if (!$('#tab-log').hidden && !logTimer) logTimer = setTimeout(renderLog, 400);
  }
  function renderLog() { logTimer = null; const p = $('#log'); const atBottom = p.scrollTop + p.clientHeight >= p.scrollHeight - 30; p.textContent = logBuf.join('\n'); if (atBottom) p.scrollTop = p.scrollHeight; }
  const elmLog = (cmd, lines) => logLine('> ' + cmd + (lines.length ? '   < ' + lines.join(' | ') : '   < (brak)'));

  /* ---------- zakładki ---------- */
  $$('.tabs button').forEach(b => b.addEventListener('click', () => {
    $$('.tabs button').forEach(x => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
    ['next', 'tests', 'diag', 'live', 'boost', 'heat', 'batt', 'errors', 'tools', 'state', 'log'].forEach(t => { $('#tab-' + t).hidden = t !== b.dataset.tab; });
    currentTab = b.dataset.tab;
    /* Błędy: po wejściu w zakładkę od razu nowy skan (jeśli ostatni był ponad 20 s temu). */
    if (b.dataset.tab === 'errors' && elm && !scanning && !(batt && batt.hold()) && Date.now() - lastScanAt > 20000) runScan(false);
    if (b.dataset.tab === 'log') { renderLog(); journal && journal.render(); }
    if (b.dataset.tab === 'live') { sizeSparks(); updateTiles(); }
    panels && panels.onTab(currentTab);
    batt && batt.onTab(currentTab);
    diag && diag.onTab(currentTab); next && next.onTab(currentTab); plan && plan.ui();
  }));

  /* Widok prosty: tylko Diagnoza i Błędy. „Więcej zakładek” pokazuje resztę (zapamiętane). Aktywna zakładka zaawansowana zawsze zostaje widoczna. */
  function setAdv(on) {
    store.set('adv', on ? '1' : '0'); document.body.classList.toggle('simple', !on);
    const ab = $('#advBtn'); ab.setAttribute('aria-pressed', on ? 'true' : 'false'); ab.textContent = on ? 'Mniej zakładek' : 'Więcej zakładek';
    if (!on && $('.tabs button.adv[aria-selected="true"]')) $('.tabs button[data-tab="next"]').click();
  }
  $('#advBtn').onclick = () => setAdv(document.body.classList.contains('simple'));
  setAdv(store.get('adv', '0') === '1');

  /* Elementy tylko dla VAG (doładowanie EA888, Simos18, Climatronic, gateway) chowamy przy innych markach. */
  function applyBrand() {
    const b = brand(), vag = b === 'vag';
    const bt = $('[data-tab=boost]'); if (bt) bt.hidden = !vag;
    if (!vag && currentTab === 'boost') $('[data-tab=diag]').click();
    const mk = $('.mark'); if (mk) mk.textContent = { vag: 'VAG', bmw: 'BMW', mitsubishi: 'MIT' }[b] || 'OBD';
    if (document.body.dataset.brand === b) return;
    document.body.dataset.brand = b;
    panels && panels.render(); batt && batt.render(); diag && diag.render(); next && next.render(); plan && plan.render(); tools && !tools.busy() && tools.render();
  }

  /* ---------- grupy i kafelki ---------- */
  function avail(k) { const c = CAT[k]; if (!c || !elm) return false; if (c.special) return c.when ? c.when() : true; if (c.derived) return c.needs(sup); return sup.has(c.pid); }
  function isWide(k) { return !!WIDE[k] && !(k === 'lambdaV' && avail('lambdaA')); }
  function syncSeg() { $$('#groupSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.g === view ? 'true' : 'false')); }
  $$('#groupSeg button').forEach(b => b.addEventListener('click', () => { view = b.dataset.g; store.set('group', view); syncSeg(); buildTiles(); }));

  function buildTiles() {
    const host = $('#tiles'); host.innerHTML = ''; tiles = [];
    panels && panels.render();
    if (!elm) { host.innerHTML = '<p class="empty">Połącz adapter, żeby zobaczyć parametry.</p>'; return; }
    const groups = view === 'all' ? LIVE_GROUPS : LIVE_GROUPS.filter(g => g[0] === view);
    for (const [g, label] of groups) {
      const keys = ORDER[g].filter(avail);
      const sec = el('section', 'group');
      sec.appendChild(el('h2', null, `${label} <small>${keys.length} ${plural(keys.length, 'parametr', 'parametry', 'parametrów')}</small>`));
      if (!keys.length) { sec.appendChild(el('p', 'muted', 'Sterownik nie udostępnia parametrów z tej grupy przez standardowe OBD.')); host.appendChild(sec); continue; }
      const grid = el('div', 'grid');
      for (const k of keys) grid.appendChild(makeTile(k));
      sec.appendChild(grid); host.appendChild(sec);
    }
    sizeSparks(); updateTiles();
  }
  function makeTile(k) {
    const c = CAT[k], w = isWide(k), cfg = WIDE[k] || {};
    const spark = !c.text && !c.nospark && !lite;
    const t = el('div', 'tile' + (w ? ' wide' : '') + (c.text ? ' text' : ''));
    t.dataset.key = k; t.dataset.s = 'none';
    t.innerHTML = `<div class="t-head"><span class="t-name">${esc(c.name)}</span><span class="pill"></span></div>
      <div class="t-val"><span class="v">—</span>${c.unit ? `<span class="u">${esc(c.unit)}</span>` : ''}</div>
      ${w ? `<div class="gauge">${cfg.zero ? '<span class="zero"></span>' : ''}<span class="fill"></span>${cfg.target ? '<span class="mk" hidden></span>' : ''}</div>
      <div class="gscale"><span>${fmtNum(c.min ?? 0, c.d > 1 ? 1 : 0)}</span>${cfg.target ? '<span>▮ zadane</span>' : ''}<span>${fmtNum(c.max ?? 100, c.d > 1 ? 1 : 0)}</span></div>` : ''}
      ${spark ? '<canvas class="spark" aria-hidden="true"></canvas><div class="mm"><span class="mn">min —</span><span class="mx">max —</span></div>' : ''}`;
    tiles.push({ k, el: t, v: t.querySelector('.v'), pill: t.querySelector('.pill'), fill: t.querySelector('.fill'), mk: t.querySelector('.mk'), cv: t.querySelector('canvas'), mn: t.querySelector('.mn'), mx: t.querySelector('.mx') });
    return t;
  }
  function sizeSparks() { for (const t of tiles) if (t.cv && t.cv.clientWidth) { t.cv.width = Math.round(t.cv.clientWidth * dpr); t.cv.height = Math.round(30 * dpr); } }
  let rsz = null; window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(() => { sizeSparks(); updateTiles(); }, 150); });

  function stateOf(k, v) { const c = CAT[k]; return (v != null && c.check) ? c.check(v, vals) : 'none'; }
  function updateTiles() {
    const tk = tokens();
    for (const t of tiles) {
      const c = CAT[t.k], v = vals[t.k];
      const has = v != null && (c.text || isFinite(v));
      t.v.textContent = has ? fmtVal(c, v) : '—';
      const s = has ? stateOf(t.k, v) : 'none';
      t.el.dataset.s = s;
      t.pill.textContent = s === 'crit' ? 'Alarm' : s === 'warn' ? 'Uwaga' : s === 'ok' ? 'OK' : '';
      if (has && t.mn && mm[t.k]) { t.mn.textContent = 'min ' + fmtVal(c, mm[t.k].min); t.mx.textContent = 'max ' + fmtVal(c, mm[t.k].max); }
      if (t.fill && has) {
        const lo = c.min ?? 0, hi = c.max ?? 100, pos = x => Math.max(0, Math.min(1, (x - lo) / (hi - lo))) * 100;
        if (WIDE[t.k].zero) { const z = pos(0), p = pos(v); t.fill.style.left = Math.min(z, p) + '%'; t.fill.style.width = Math.abs(p - z) + '%'; }
        else { t.fill.style.left = '0'; t.fill.style.width = pos(v) + '%'; }
        if (t.mk) { const tv = vals[WIDE[t.k].target]; if (tv != null) { t.mk.hidden = false; t.mk.style.left = pos(tv) + '%'; } else t.mk.hidden = true; }
      }
      if (t.cv && !lite) drawSpark(t.cv, hist[t.k] || [], s === 'crit' ? tk.crit : s === 'warn' ? tk.warn : tk.accent);
    }
  }
  function drawSpark(cv, h, color) {
    const ctx = cv.getContext('2d'); if (!ctx) return;
    const W = cv.width, H = cv.height; ctx.clearRect(0, 0, W, H);
    if (h.length < 2 || !W) return;
    let lo = Math.min(...h), hi = Math.max(...h); if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.15; lo -= pad; hi += pad;
    const r = 2.5 * dpr, Wd = W - r - 1, n = 90, dx = Wd / (n - 1), x0 = Wd - (h.length - 1) * dx;
    const y = v => H - r - (v - lo) / (hi - lo) * (H - 2 * r);
    const path = () => { ctx.beginPath(); h.forEach((v, i) => { const X = x0 + i * dx, Y = y(v); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }); };
    path(); ctx.lineTo(Wd, H); ctx.lineTo(x0, H); ctx.closePath();
    ctx.globalAlpha = 0.14; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
    path(); ctx.lineWidth = 1.5 * dpr; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.stroke();
    ctx.beginPath(); ctx.arc(Wd, y(h[h.length - 1]), r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
  }

  function updateAlerts() {
    const items = [];
    for (const k in vals) {
      const c = CAT[k]; if (!c || !c.check || !avail(k) || cycle - (seen[k] ?? -99) > 15) continue;
      const s = stateOf(k, vals[k]); if (s === 'warn' || s === 'crit') items.push({ s, c, v: vals[k] });
    }
    items.sort((a, b) => (a.s === 'crit' ? 0 : 1) - (b.s === 'crit' ? 0 : 1));
    const html = items.length
      ? items.map(i => `<div class="alert ${i.s}"><b>${i.s === 'crit' ? 'Alarm' : 'Uwaga'}:</b> ${esc(i.c.name)} ${fmtVal(i.c, i.v)} ${esc(i.c.unit)}</div>`).join('')
      : (Object.keys(seen).length ? '<div class="alert">Odczytywane parametry mieszczą się w progach orientacyjnych.</div>' : '');
    const host = $('#alerts'); if (host.dataset.h !== html) { host.innerHTML = html; host.dataset.h = html; }
  }

  /* ---------- odczyt na żywo ---------- */
  function activeKeys() {
    /* Testy w tle i krok z zakładki Testy dokładają swoje parametry, a nie zastępują tych z ekranu (inaczej napięcie na Diagnozie zamierało). */
    const bg = [...((panels && panels.keysFor(currentTab)) || []), ...((next && next.keysFor(currentTab)) || [])];
    const own = (batt && batt.keysFor(currentTab)) || (diag && diag.keysFor(currentTab));
    if (bg.length && currentTab === 'live' && cycle % 3 === 0) bg.push(...(view === 'all' ? LIVE_GROUPS.map(g => g[0]) : [view]).flatMap(g => ORDER[g]));
    if (bg.length || own) return [...new Set([...bg, ...(own || [])])].filter(avail);
    return (view === 'all' ? LIVE_GROUPS.map(g => g[0]) : [view]).flatMap(g => ORDER[g]).filter(avail); }
  function allKeys() { return GROUPS.flatMap(g => ORDER[g[0]]).filter(avail); }
  function defsFor(keys) {
    const pids = new Set([0x0C, 0x04]);
    for (const k of keys) { const c = CAT[k]; if (c.derived) c.deps.forEach(p => pids.add(p)); else if (!c.special) pids.add(c.pid); }
    /* Wolno zmienne parametry (temperatury, korekty długoterminowe) co 3. cykl, bardzo wolne (paliwo, otoczenie) co 10.: każde zapytanie to ok. 75 ms przez Bluetooth. */
    return PIDS.filter(d => pids.has(d.pid) && sup.has(d.pid) && ((!d.slow && !d.every) || cycle % (d.slow ? 10 : d.every) === 0 || d.outs.every(o => vals[o.key] == null)));
  }
  function take(res) {
    for (const k in res) {
      seen[k] = cycle; const v = res[k];
      if (CAT[k] && !CAT[k].text && isFinite(v)) {
        (hist[k] = hist[k] || []).push(v); if (hist[k].length > 90) hist[k].shift();
        const m = mm[k] || (mm[k] = { min: v, max: v }); if (v < m.min) m.min = v; if (v > m.max) m.max = v;
      }
    }
  }
  /* Tempo odczytu: okres pętli (0 = tak szybko, jak pozwala adapter), co ile ms odświeżać ekran,
     co który cykl czytać wszystkie parametry (do rejestru), a nie tylko widoczne. */
  const RATES = {
    eco: { label: 'Oszczędnie · do 2 Hz', period: 500, draw: 500, full: 6 },
    normal: { label: 'Normalnie · do 5 Hz', period: 200, draw: 200, full: 6 },
    fast: { label: 'Szybko · do 10 Hz', period: 100, draw: 150, full: 10 },
    max: { label: 'Maksymalnie', period: 0, draw: 200, full: 20 }
  };
  let rateKey = RATES[store.get('rate', 'normal')] ? store.get('rate', 'normal') : 'normal';
  let lite = store.get('lite', '') === 'true';
  let lastDraw = 0, rateEma = 0, lastStart = 0;
  $('#rateSel').innerHTML = Object.entries(RATES).map(([k, r]) => `<option value="${k}">${r.label}</option>`).join('');
  $('#rateSel').value = rateKey;
  $('#rateSel').onchange = e => { rateKey = e.target.value; store.set('rate', rateKey); rateEma = 0; };
  $('#autoChk').checked = store.get('autoTests', '1') !== '0';
  $('#autoChk').onchange = e => { store.set('autoTests', e.target.checked ? '1' : '0'); panels && panels.setAuto(e.target.checked); };
  $('#liteChk').checked = lite;
  $('#liteChk').onchange = e => { lite = e.target.checked; store.set('lite', lite); buildTiles(); };
  async function pollLoop(run) {
    while (polling && run === pollRun && elm) {
      if (tools && tools.busy()) { await sleep(400); continue; }
      const R = RATES[rateKey];
      const t0 = performance.now(); const wanted = activeKeys(); const e = elm;
      /* Zaraz po włączeniu zapłonu (silnik stoi) czytamy tylko to, co pokazuje test wastegate sterownika: wtedy ok. 2–3 odczyty na sekundę zamiast jednego co 2 s. */
      const keyOn = p2KeyOn();
      const fk = batt && batt.fastKeys();
      const keys = fk ? fk.filter(avail) : keyOn ? P2_FAST.filter(avail) : (cycle % R.full === 0 && !(panels && panels.busy()) && !(batt && batt.busy())) ? allKeys() : wanted;
      try {
        const res = await e.op(() => e.readLive(defsFor(keys)));
        if (keys.includes('adapterV') && (cycle % (keyOn ? 4 : 10) === 0 || vals.adapterV == null)) { const v = await e.op(() => e.voltage()); if (v != null) res.adapterV = v; }
        /* Czujnik 2 płynu: wybrany numer co 2. cykl, a w trakcie szukania kandydaci co 3. cykl (bajt − 40 °C). */
        if (brand() === 'vag' && c2.sel != null && keys.includes('coolant2') && cycle % 2 === 0) { const m = await readC2(e, [c2.sel]); if (m[c2.sel] != null) res.coolant2 = m[c2.sel]; }
        /* Nowe połączenie: stare odczyty Simos18 nie mogą trafić do rejestru, a dostępność sprawdzamy od razu, nie dopiero w karcie MAP. */
        if (udsPr.elm !== e) { udsPr.ok.clear(); udsPr.elm = e; for (const c of Object.values(CAT)) if (c.uds != null) delete vals[c.key]; }
        /* Przy wyłączonym zapłonie sterownik nie odpowie, więc pusty wynik sprawdzamy ponownie co 10 s. */
        if (brand() === 'vag' && (store.get('brand', 'auto') !== 'auto' || report.vin || cycle > 30) && (udsPr.tried !== e || (!udsPr.ok.size && Date.now() - (udsPr.at || 0) > 10000)) && cycle >= 2) { udsPr.tried = e; udsPr.at = Date.now(); await udsProbe(); }
        { const uk = keys.filter(k => CAT[k] && CAT[k].uds != null && udsPr.ok.has(CAT[k].uds) && (k !== 'baroU' || cycle % 10 === 0 || vals.baroU == null));
          if (uk.length) { const m = await e.op(() => e.readDidsRaw(C2MOD, uk.map(k => CAT[k].uds))); for (const k of uk) { const def = SIMOS18_DIDS.find(d => d.did === CAT[k].uds), v = m[CAT[k].uds] && decodeSimosDid(def, m[CAT[k].uds]); if (v != null) res[k] = v; } } }
        if (c2.probe && c2.sel == null && cycle % 3 === 0) Object.assign(c2.vals, await readC2(e, c2.cands));
        if (run !== pollRun || e !== elm) break;
        const live = 'rpm' in res;
        Object.assign(vals, res);
        if (live) for (const d of DERIVED) { const v = d.calc(vals); if (v != null && isFinite(v)) { vals[d.key] = v; res[d.key] = v; } }
        take(res);
        if (Object.keys(res).length) journal && journal.regTick(vals, CAT, k => cycle - (seen[k] ?? -99) <= 3);
        await p2Tick(e);
        if (next && run === pollRun && e === elm) await next.sample(e, live);
        if (rec) { const row = { t: (Date.now() - rec.t0) / 1000 }; for (const k of wanted) if (vals[k] != null && seen[k] === cycle) { row[k] = vals[k]; rec.keys.add(k); } rec.rows.push(row); $('#btnRec').textContent = `Zatrzymaj · ${rec.rows.length}`; }
        /* Ekran odświeżamy rzadziej niż dane, gdy telefon nie nadąża: dane i nagranie idą w pełnym tempie. */
        const tn = performance.now();
        if (tn - lastDraw >= R.draw && !document.hidden) {
          lastDraw = tn;
          if (!$('#tab-live').hidden) updateTiles();
          updateAlerts(); diag && diag.tick(); next && next.ui(); plan && plan.ui();
        }
        batt && batt.tick();
        panels && panels.tick(live);   // testy w panelach zbierają próbki z każdego cyklu
      } catch (err) { logLine('! ' + err.message); }
      cycle++;
      const dt = performance.now() - t0;
      /* Zapłon wyłączony od ponad 90 s: pytamy co 2 s, a nie kilka razy na sekundę (30.11 tak poszło 10 tys. pustych zapytań). */
      const nap = p2.elm === e && p2.ignOff && p2.offAt && Date.now() - p2.offAt > 90000 && !(batt && batt.hold()) ? 2000 : 0;
      await sleep(nap + Math.max(R.period ? 0 : 5, R.period - dt));
      /* Rzeczywiste tempo: pełne cykle na sekundę, razem z przerwą, wygładzone. */
      const tEnd = performance.now(), per = lastStart ? tEnd - lastStart : dt; lastStart = tEnd;
      rateEma = rateEma ? rateEma * 0.85 + per * 0.15 : per;
      $('#rate').textContent = `${fmtNum(1000 / Math.max(rateEma, 1), 1)} Hz · ${keys.length} ${plural(keys.length, 'parametr', 'parametry', 'parametrów')} · zapytanie ${fmtNum(dt, 0)} ms`;
    }
  }
  function startPolling() {
    if (!elm) return; polling = true; pollRun++; lastStart = 0; rateEma = 0; $('#btnPoll').textContent = 'Pauza'; $('#btnPoll').disabled = false;
    try { navigator.wakeLock && navigator.wakeLock.request('screen').then(w => { wake = w; }).catch(() => {}); } catch (e) {}
    pollLoop(pollRun);
  }
  function stopPolling() {
    polling = false; pollRun++; $('#btnPoll').textContent = 'Wznów'; $('#rate').textContent = '';
    try { wake && wake.release(); } catch (e) {} wake = null;
  }
  $('#btnPoll').onclick = () => { polling ? stopPolling() : startPolling(); };
  /* Wstrzymanie odczytu na żywo na czas narzędzi, które zajmują adapter. Zwraca funkcję wznawiającą. */
  function pause() { const was = polling; if (was) stopPolling(); return () => { if (was && elm && !polling) startPolling(); }; }

  /* ---------- nagrywanie ---------- */
  $('#btnRec').onclick = () => {
    const b = $('#btnRec');
    if (!rec) { rec = { t0: Date.now(), rows: [], keys: new Set() }; b.classList.add('rec-on'); b.textContent = 'Zatrzymaj · 0'; $('#recBox').hidden = true; if (!polling) startPolling(); return; }
    b.classList.remove('rec-on'); b.textContent = 'Nagrywaj';
    const r = rec; rec = null; lastRec = r;
    if (journal && r.rows.length) journal.add('nagranie', `Nagranie, ${Math.round(r.rows[r.rows.length - 1].t)} s`, csv(r), { ext: 'csv' });
    $('#recInfo').textContent = `Nagranie: ${r.rows.length} ${plural(r.rows.length, 'próbka', 'próbki', 'próbek')}, ${fmtNum(r.rows.length ? r.rows[r.rows.length - 1].t : 0, 0)} s, ${r.keys.size} ${plural(r.keys.size, 'parametr', 'parametry', 'parametrów')}`;
    $('#recBox').hidden = false;
  };
  let lastRec = null;
  function csv(r) {
    const keys = [...r.keys];
    const out = [['czas [s]', ...keys.map(k => `${CAT[k].name}${CAT[k].unit ? ' [' + CAT[k].unit + ']' : ''}`)].join(';')];
    for (const row of r.rows) out.push([row.t.toFixed(2).replace('.', ','), ...keys.map(k => { const v = row[k]; if (v == null) return ''; const c = CAT[k]; return c.text ? (c.fmt ? c.fmt(v) : v) : v.toFixed(Math.max(c.d ?? 0, 1)).replace('.', ','); })].join(';'));
    return out.join('\r\n');
  }
  $('#btnCsvCopy').onclick = e => lastRec && copyText(csv(lastRec), e.currentTarget);
  $('#btnCsvDl').onclick = () => lastRec && download(`vag-nagranie-${stamp()}.csv`, csv(lastRec), 'text/csv');
  $('#btnRecClose').onclick = () => { $('#recBox').hidden = true; };

  function stamp() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; }
  function download(name, text, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: type + ';charset=utf-8' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function copyText(text, btn) {
    const done = () => { if (btn) { const o = btn.textContent; btn.textContent = 'Skopiowano'; setTimeout(() => { btn.textContent = o; }, 1500); } };
    const fallback = () => { $('#copyBox').hidden = false; const ta = $('#copyText'); ta.value = text; if (btn && $('#tab-errors').hidden) $('.tabs [data-tab="errors"]').click(); ta.focus(); ta.select(); };
    try { navigator.clipboard.writeText(text).then(done, fallback); } catch (e) { fallback(); }
  }
  if (framed) { $('#btnCsvDl').hidden = true; $('#btnReportDl').hidden = true; }

  /* ---------- połączenie ---------- */
  /* Usługi BLE spotykane w adapterach ELM327 (pełne UUID – część przeglądarek na iOS nie przyjmuje skrótów 16-bitowych). */
  const u16uuid = n => '0000' + n.toString(16).padStart(4, '0') + '-0000-1000-8000-00805f9b34fb';
  const BLE_SERVICES = [
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // vLinker, Vgate iCar Pro BLE
    u16uuid(0xfff0), // Veepeak, Konnwei, wiele klonów
    u16uuid(0xffe0), // klony z modułem HM-10
    u16uuid(0x18f0), // OBDLink CX / MX+ i inne
    u16uuid(0xffb0), u16uuid(0xae30), u16uuid(0xbeef), u16uuid(0xfee7)
  ];
  const props = c => Object.entries({ r: 'read', w: 'write', wn: 'writeWithoutResponse', n: 'notify', i: 'indicate' }).filter(([, p]) => c.properties[p]).map(([k]) => k).join('/');
  const errText = e => (e && (e.message || e.name)) ? `${e.name && e.name !== 'Error' ? e.name + ': ' : ''}${e.message || ''}` : String(e);
  async function step(label, fn) {
    logLine('… BLE: ' + label);
    try { return await fn(); }
    catch (e) {
      if (e && (e.name === 'NotFoundError' || typeof e.code === 'string')) throw e;
      logLine('! BLE: ' + label + ' – ' + errText(e));
      throw Object.assign(new Error(`Etap „${label}” nie powiódł się (${errText(e)}).`), { step: label, orig: e });
    }
  }
  /* Typowe nazwy adapterów OBD BLE – pozwalają ukryć w oknie wyboru zegarki, słuchawki itp. */
  const NAME_PREFIXES = ['OBD', 'Obd', 'obd', 'IOS', 'iOS', 'ios', 'Android', 'V-LINK', 'VLINK', 'Vlink', 'vLink', 'vLinker', 'Vgate', 'iCar', 'VEEPEAK', 'Veepeak', 'KONNWEI', 'KW9', 'ELM', 'Elm', 'LELink', 'Viecar', 'Carista', 'OBDLink', 'MX+', 'Vaux', 'BLE', 'Bluetooth', 'Car', 'CAR', 'Scan'];
  async function pickDevice(all) {
    const opts = { acceptAllDevices: true, optionalServices: BLE_SERVICES };
    if (all) return navigator.bluetooth.requestDevice(opts);
    const filters = BLE_SERVICES.map(s => ({ services: [s] })).concat(NAME_PREFIXES.map(p => ({ namePrefix: p })));
    try { return await navigator.bluetooth.requestDevice({ filters, optionalServices: BLE_SERVICES }); }
    catch (e) {
      if (e && e.name === 'NotFoundError') throw Object.assign(e, { filtered: true });
      logLine('! BLE: filtr urządzeń nieobsługiwany (' + errText(e) + '), pokazuję wszystkie');
      return navigator.bluetooth.requestDevice(opts);
    }
  }
  async function openBle(all) {
    if (!navigator.bluetooth) throw Object.assign(new Error('nobt'), { code: 'nobt' });
    const dev = await step(all ? 'wybór urządzenia (wszystkie)' : 'wybór adaptera OBD', () => pickDevice(all));
    logLine(`— wybrano: ${dev.name || '(bez nazwy)'}`);
    chip('Łączenie z ' + (dev.name || 'adapterem') + '…', 'busy');
    let srv = null;
    for (let a = 1; a <= 3 && !srv; a++) {
      try { srv = await step(`łączenie z adapterem (próba ${a})`, () => dev.gatt.connect()); }
      catch (e) { if (a === 3) throw e; await sleep(800); }
    }
    let services = [];
    for (const u of BLE_SERVICES) { try { services.push(await srv.getPrimaryService(u)); } catch (_) {} }
    if (!services.length) { try { services = await srv.getPrimaryServices(); } catch (e) { logLine('! BLE: lista usług – ' + errText(e)); } }
    logLine('— usługi: ' + (services.map(s => s.uuid).join(', ') || 'brak'));
    if (!services.length) { try { dev.gatt.disconnect(); } catch (e) {} throw new Error(`Adapter ${dev.name || ''} nie udostępnia żadnej znanej usługi BLE. Wyślij zrzut zakładki Komunikacja – dopiszę jego UUID.`); }
    // Kandydaci: najpierw usługa z jedną cechą notify+write (vLinker), potem para notify + write w tej samej usłudze.
    const pairs = [];
    for (const s of services) {
      let chars = []; try { chars = await s.getCharacteristics(); } catch (e) { logLine('! BLE: cechy ' + s.uuid + ' – ' + errText(e)); continue; }
      chars.forEach(c => logLine(`   ${s.uuid.slice(4, 8)} → ${c.uuid} [${props(c)}]`));
      const isN = c => c.properties.notify || c.properties.indicate, isW = c => c.properties.write || c.properties.writeWithoutResponse;
      const both = chars.find(c => isN(c) && isW(c));
      if (both) pairs.push([both, both]);
      const n = chars.find(isN), w = chars.find(c => isW(c) && c !== n) || chars.find(isW);
      if (n && w && !(both && n === both)) pairs.push([n, w]);
    }
    if (!pairs.length) { try { dev.gatt.disconnect(); } catch (e) {} throw new Error('Nie znalazłem kanału ELM327 w tym urządzeniu. Upewnij się, że wybrałeś adapter OBD, a nie inne urządzenie.'); }
    let nt = null, wr = null, lastErr = null;
    for (const [n, w] of pairs) {
      try { await step('włączenie powiadomień ' + n.uuid.slice(0, 8), () => n.startNotifications()); nt = n; wr = w; break; }
      catch (e) { lastErr = e; }
    }
    if (!nt) { try { dev.gatt.disconnect(); } catch (e) {} throw lastErr; }
    logLine(`— kanał: odczyt ${nt.uuid}, zapis ${wr.uuid}`);
    const dec = new TextDecoder(), enc = new TextEncoder(); let cb = null; let closed = false;
    nt.addEventListener('characteristicvaluechanged', e => { cb && cb(dec.decode(e.target.value)); });
    dev.addEventListener('gattserverdisconnected', () => { if (!closed) trLost(chan); });
    const noResp = wr.properties.writeWithoutResponse;
    const chan = {
      name: 'Bluetooth LE · ' + (dev.name || 'adapter'),
      onData(f) { cb = f; },
      async write(s) {
        const b = enc.encode(s);
        for (let i = 0; i < b.length; i += 20) {
          const part = b.slice(i, i + 20);
          if (noResp && wr.writeValueWithoutResponse) await wr.writeValueWithoutResponse(part);
          else if (wr.writeValueWithResponse) await wr.writeValueWithResponse(part);
          else await wr.writeValue(part);
        }
      },
      close() { closed = true; try { dev.gatt.disconnect(); } catch (e) {} }
    };
    return chan;
  }
  /* ---------- port szeregowy (klasyczny Bluetooth albo USB) ----------
     Na Macu Web Serial nie podaje nazwy portu, a system pokazuje kilka portów, które się otwierają i milczą
     (np. Bluetooth-Incoming-Port). Dlatego sprawdzamy naraz wszystkie dozwolone porty i zostawiamy ten, który odpowie na ATI. */
  const SPP = '00001101-0000-1000-8000-00805f9b34fb'; // klasyczny Bluetooth (port szeregowy)
  const onMac = /Mac/.test(navigator.platform) && !(navigator.maxTouchPoints > 1);
  const isBt = p => { try { return !!(p.getInfo && p.getInfo().bluetoothServiceClassId); } catch (e) { return false; } };
  const portLog = p => (isBt(p) ? 'Bluetooth przeglądarki' : 'port systemowy') + (p.connected === undefined ? '' : p.connected ? ', łącze aktywne' : ', łącze nieaktywne');
  const lim = (pr, ms, what) => { let t; return Promise.race([pr, new Promise((_, rej) => { t = setTimeout(() => rej(new Error((what || 'operacja') + ': brak reakcji po ' + ms / 1000 + ' s')), ms); })]).finally(() => clearTimeout(t)); };
  const cancelled = () => Object.assign(new Error('Łączenie przerwane.'), { code: 'cancel' });
  let lastPort = null, closing = Promise.resolve(), connTok = 0;
  function closeTr(t) { if (t) closing = Promise.resolve().then(() => t.close()).catch(e => logLine('! zamknięcie: ' + errText(e))); return closing; }
  async function openPort(port, ms) {
    const pr = port.open({ baudRate: 38400, bufferSize: 8192 });
    try { await lim(pr, ms, 'otwarcie portu'); }
    catch (e) {
      pr.then(() => port.close()).catch(() => {});              // spóźnione otwarcie nie może zostawić zajętego portu
      if (e.name !== 'InvalidStateError') throw e;
      try { await lim(port.close(), 3000, 'zamknięcie portu'); } catch (x) {}   // port otwarty z poprzedniej próby
      await sleep(500); await lim(port.open({ baudRate: 38400, bufferSize: 8192 }), ms, 'otwarcie portu');
    }
  }
  /* Kanał na otwartym porcie. Błędy odczytu, po których port nadal działa (przepełnienie, ramka), nie zrywają połączenia. */
  function serialTransport(port) {
    const writer = port.writable.getWriter(), dec = new TextDecoder(), enc = new TextEncoder();
    let cb = null, alive = true, reader = null;
    const t = {
      name: 'Port COM', port,
      onData(f) { cb = f; },
      async write(s) { await writer.write(enc.encode(s)); },
      async close() {
        if (!alive) return; alive = false; port.removeEventListener && port.removeEventListener('disconnect', gone);
        try { reader && await lim(reader.cancel(), 1500); } catch (e) {}
        try { await lim(loop, 1500); } catch (e) {}
        try { await lim(writer.abort(), 1500); } catch (e) {} try { writer.releaseLock(); } catch (e) {}
        try { await lim(port.close(), 3000, 'zamknięcie portu'); } catch (e) { logLine('! zamknięcie: ' + errText(e)); }
        if (onMac) await sleep(700);                             // macOS zwalnia kanał Bluetooth z opóźnieniem
      }
    };
    const gone = () => { if (alive) trLost(t); };
    const loop = (async () => {
      let bad = 0;
      while (alive && port.readable && bad < 5) {
        reader = port.readable.getReader(); let end = false;
        try { for (;;) { const { value, done } = await reader.read(); if (done) { end = true; break; } if (value) { bad = 0; cb && cb(dec.decode(value)); } } }
        catch (e) { bad++; if (alive) logLine('! odczyt portu: ' + errText(e)); }
        finally { try { reader.releaseLock(); } catch (e) {} }
        if (end) break;
      }
      if (alive) setTimeout(gone, 0);
    })();
    port.addEventListener && port.addEventListener('disconnect', gone);
    return t;
  }
  /* Otwiera port i czeka na znak życia. Zwraca kanał albo null (port milczy, już zamknięty). */
  async function probePort(port, ms, stop) {
    await openPort(port, isBt(port) ? 12000 : 5000);
    if (stop()) { try { await lim(port.close(), 3000); } catch (e) {} return null; }
    const t = serialTransport(port); let buf = '', last = 0; t.onData(s => { buf += s; last = Date.now(); });
    const t0 = Date.now(), at = [150, 2000, 4000, 7000], alive = () => /ELM|>/.test(buf);
    while (Date.now() - t0 < ms && !alive() && !stop()) {
      if (at.length && Date.now() - t0 >= at[0]) { at.shift(); t.write('ATI\r').catch(() => {}); }
      await sleep(40);
    }
    /* Sygnał nośnej (DCD) mówi, czy za portem jest żywe łącze. 31.12 milczący port na Macu miał DCD = nie. */
    let dcd = '?'; try { dcd = (await lim(port.getSignals(), 800)).dataCarrierDetect ? 'tak' : 'nie'; } catch (e) {}
    if (!stop()) logLine(`— sygnał łącza (DCD): ${dcd}, odebrano znaków: ${buf.length}`);
    if (!alive() || stop()) { await t.close(); return null; }
    while (Date.now() - last < 350 && Date.now() - t0 < ms + 3000) await sleep(40);   // odpowiedzi na powtórzone ATI nie mogą trafić do następnych poleceń
    t.ms = last - t0; return t;
  }
  async function probePorts(ports, ms, tok) {
    let won = null;
    await Promise.all(ports.map(async (p, i) => {
      const name = `port ${i + 1} z ${ports.length} (${portLog(p)})`;
      try {
        const t = await probePort(p, ms, () => tok !== connTok || (won && won.port !== p));
        if (!t) { if (tok === connTok && !won) logLine(`— ${name}: otwarty, ale milczy`); return; }
        if (won || tok !== connTok) { await t.close(); return; }
        won = t; logLine(`— ${name}: adapter odpowiedział`);
      } catch (e) { logLine(`! ${name}: ${errText(e)}`); }
    }));
    if (tok !== connTok) { if (won) await won.close(); throw cancelled(); }
    return won;
  }
  /* Port, który się otworzył i milczał (zły wpis, np. Bluetooth-Incoming-Port, albo zawieszone łącze), nie jest brany ponownie sam: następne kliknięcie
     otwiera okno wyboru. Logi 29–31.12: ponawianie na tym samym porcie nie pomogło ani razu, udawało się dopiero po świeżym wyborze. */
  const mute = new WeakSet();
  const good = L => L.filter(p => !isBt(p) && !mute.has(p));
  /* Wybór portu musi ruszyć od razu po kliknięciu: przeglądarka pokazuje okno tylko przez kilka sekund od kliknięcia. */
  async function pickSerial(choose) {
    if (!navigator.serial) throw Object.assign(new Error('noserial'), { code: 'noserial' });
    if (onMac) {
      if (!choose && (lastPort && !mute.has(lastPort) || good(await navigator.serial.getPorts()).length)) return null;
      return navigator.serial.requestPort();
    }
    if (!choose && lastPort && !mute.has(lastPort)) return lastPort;
    try { return await navigator.serial.requestPort({ allowedBluetoothServiceClassIds: [SPP] }); }
    catch (e) { if (e && (e.name === 'NotFoundError' || e.name === 'SecurityError')) throw e; return navigator.serial.requestPort(); }
  }
  async function openSerial(picked, tok = connTok, auto) {
    const chip = auto === 'bg' ? () => {} : chipUi;
    if (!navigator.serial) throw Object.assign(new Error('noserial'), { code: 'noserial' });
    await closing;
    let t = null;
    if (auto && !onMac) { chip(`Łączę z ${BASE}…`, 'busy'); t = await probePorts(await autoPorts(), 9000, tok); }
    else if (!onMac) {
      const port = picked || lastPort || await pickSerial();
      logLine('— port: ' + portLog(port)); chip('Czekam na odpowiedź adaptera…', 'busy');
      try { t = await probePort(port, 9000, () => tok !== connTok); }
      catch (e) { if (port === lastPort && !picked) throw e; logLine('! ' + errText(e) + '; ponawiam'); await sleep(1500); t = await probePort(port, 9000, () => tok !== connTok); }
    } else {
      const all = await navigator.serial.getPorts(); if (lastPort && !all.includes(lastPort)) all.unshift(lastPort);
      if (picked && isBt(picked)) throw Object.assign(new Error('Wybrany został wpis Bluetooth przeglądarki, który na Macu się nie otwiera. Wskaż port z „cu.” na początku.'), { code: 'silent', wrong: true });
      const sys = picked ? [picked] : good(all);
      logLine(`— Mac: sprawdzane porty: ${sys.length}${picked ? ' (wskazany)' : ''}, dozwolone: ${all.length}, adapter połączony z Makiem: ${all.some(p => isBt(p) && p.connected) ? 'tak' : 'nie wiadomo'}`);
      chip(auto ? `Łączę z ${BASE}…` : sys.length > 1 ? `Sprawdzam porty (${sys.length})…` : 'Czekam na odpowiedź adaptera…', 'busy');
      if (sys.length) t = await probePorts(sys, 7000, tok);
      /* Druga próba na świeżo otwartym kanale, po przerwie na zwolnienie Bluetooth. Tylko gdy port wskazał użytkownik. */
      if (!t && !auto && sys.length && tok === connTok) { chip('Druga próba…', 'busy'); await sleep(2500); if (tok === connTok) t = await probePorts(sys, 7000, tok); }
      if (!t && tok === connTok && auto !== 're') sys.forEach(p => mute.add(p));   // 're' = powrót po zerwaniu, tam port jest sprawdzony
    }
    if (tok !== connTok) { if (t) await t.close(); throw cancelled(); }
    if (!t) throw Object.assign(new Error('Port się otwiera, ale adapter nic nie odpowiada.'), { code: 'silent' });
    lastPort = t.port; mute.delete(t.port); logLine(`— adapter odpowiedział po ${fmtNum(t.ms / 1000, 1)} s`);
    return t;
  }
  /* Utrata łącza zgłoszona przez kanał: w trakcie uzgadniania przerywa je od razu, później kończy sesję. */
  let initElm = null;
  function trLost(t, msg) { if (t !== tr) return; if (initElm) initElm.kill('Adapter rozłączył się w trakcie łączenia.'); else lost(msg); }
  window.addEventListener('pagehide', () => { const t = tr; if (t && t.port) { try { t.close(); } catch (e) {} } });
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function friendly(e) {
    if (e.bridge) return e.message || String(e);
    if (e.code === 'nobt') return IOS
      ? 'Safari i Chrome na iPhonie nie obsługują Bluetooth ze stron. Możesz sterować przez most: podłącz adapter do telefonu z Androidem lub komputera, włącz tam most i tutaj naciśnij „Inne urządzenie”. Druga droga to Bluefy z adapterem Bluetooth LE.'
      : 'Ta przeglądarka nie obsługuje Bluetooth ze stron. Użyj Chrome lub Edge.';
    if (e.code === 'noserial') return 'Port COM działa w Chrome lub Edge na komputerze oraz w aktualnym Chrome na Androidzie. Na iPhonie użyj przycisku Bluetooth.';
    if (e.name === 'NotFoundError') return e.filtered ? 'filtered' : null;
    if (e.name === 'SecurityError' || e.name === 'NotAllowedError') return framed
      ? 'W tym podglądzie przeglądarka blokuje Bluetooth i porty. Otwórz aplikację z własnego adresu HTTPS (instrukcja w zakładce Stan).'
      : 'Przeglądarka nie zezwoliła na połączenie. Strona musi być otwarta przez HTTPS.';
    if (e.code === 'cancel') return null;
    if (e.code === 'silent') return onMac
      ? (e.wrong ? e.message + ' Naciśnij „Wskaż inny port”.' : 'Port się otwiera, ale adapter milczy. Najczęściej to zły wpis na liście albo zawieszone łącze Bluetooth. Kroki naprawy są w zakładce Plan.')
      : 'Adapter nie odpowiada. Sprawdź, czy jest w gnieździe OBD, zapłon jest włączony i żadna inna aplikacja nie jest z nim połączona (przyjmuje jedno połączenie).';
    const base = e.message || String(e);
    return base + ' Zamknij całkowicie inne aplikacje OBD (adapter przyjmuje jedno połączenie), odczekaj kilka sekund i spróbuj ponownie. Szczegóły są w zakładce Komunikacja.';
  }
  function lost(msg) {
    if (!mode) return;
    if (mode === 'bridge') {
      bridge.adapterLost(); bridge.stopHost(); tr = null; mode = null; setButtons();
      logLine('— most: adapter rozłączony'); chip('Połączenie przerwane', '');
      banner('Most: połączenie z adapterem zostało przerwane. Sprawdź adapter i włącz most ponownie.', 'warn'); return;
    }
    panels && panels.stopAll(); batt && batt.stopAll(); tools && tools.stopAll();
    stopPolling(); elm = null; mode = null;
    const t = tr; tr = null; closeTr(t);
    setButtons();
    logLine('— połączenie przerwane' + (msg ? ': ' + msg : '')); sessEnd();
    chip('Połączenie przerwane', ''); banner(msg || 'Połączenie z adapterem zostało przerwane. Sprawdź adapter i połącz ponownie.', 'warn', t && t.port ? { label: 'Połącz ponownie', fn: () => connect('serial') } : undefined);
    if (t && t.port && !document.hidden) autoReconnect(1);
    next && next.ui(); plan && plan.ui();
  }
  /* ---------- łączenie samoczynne ----------
     Adapter domyślny to V-LINK. Chrome nie podaje nazw portów, więc sprawdzamy porty, na które strona ma zgodę, i bierzemy ten, który odpowie na ATI.
     Jedna próba po otwarciu strony (przyciski innych połączeń ukryte), po niepowodzeniu pokazują się pozostałe opcje. Bez powtarzania w tle:
     ciągłe otwieranie portu zajmowało adapter w chwili, gdy użytkownik próbował go zresetować (31.12). */
  const BASE = 'V-LINK';
  const auto = { on: !!navigator.serial && !framed && !/Android/.test(navigator.userAgent) && !new URLSearchParams(location.search).get('most'), st: '', run: null, n: 0, timer: 0 };
  async function autoPorts() { const L = await navigator.serial.getPorts(); if (lastPort && !L.includes(lastPort)) L.unshift(lastPort); return onMac ? good(L) : L.filter(p => !mute.has(p)); }
  function autoSet(st) { if (auto.st === st) return; auto.st = st; setButtons(); }
  async function autoGo() {
    const fg = true;
    clearTimeout(auto.timer);
    if (!auto.on || elm || connecting || mode || auto.run) return;
    let L; try { L = await autoPorts(); } catch (e) { auto.on = false; autoSet(''); return; }
    if (elm || connecting || mode || auto.run) return;
    if (!L.length) { if (auto.st !== 'fail') autoSet('noperm'); return; }
    const tok = ++connTok; auto.n++; autoSet(fg ? 'search' : 'fail');
    logLine(`— łączę samoczynnie (${BASE}), próba ${auto.n}`);
    let t = null;
    auto.run = openSerial(null, tok, fg ? 'fg' : 'bg').catch(e => { if (e.code !== 'cancel') logLine('! ' + (e.message || e)); return null; });
    t = await auto.run; auto.run = null;
    if (tok !== connTok) { if (t) await closeTr(t); if (auto.st === 'search') autoSet('fail'); if (fg && !connecting && !elm) chip('Rozłączony', ''); return; }
    if (t) await connect('serial', false, true, t);
    if (elm) return;
    if (fg) { chip('Rozłączony', ''); if (!t) banner(`Nie udało się połączyć z ${BASE}. Sprawdź adapter i zapłon, potem wskaż cu.V-LINK jeszcze raz.`, 'warn', { label: 'Wskaż port', fn: () => connect('serial', true) }); }
    if (!t) L.forEach(p => mute.add(p)); autoSet('fail');
  }
  /* Powrót na kartę: tylko po zerwanym połączeniu, nie po nieudanym wyborze. */
  function autoWake() { if (auto.on && lastPort && !mute.has(lastPort) && auto.st !== 'fail') autoGo(); }
  /* Zerwane łącze (jazda, uśpienie): do 3 cichych prób na tym samym porcie, bez okna wyboru. */
  let reTimer = null;
  function autoReconnect(n) {
    clearTimeout(reTimer); if (!lastPort) return;
    if (n > 3) { autoSet('fail'); return; }
    reTimer = setTimeout(async () => { if (elm || connecting || mode) return; if (auto.run) { autoReconnect(n); return; } logLine(`— ponowne łączenie, próba ${n} z 3`); await connect('serial', false, true); if (!elm && !connecting) autoReconnect(n + 1); }, n === 1 ? 2500 : 10000);
  }
  /* ---------- most ---------- */
  async function startBridgeHost(kind) {
    if (connecting) return;
    clearTimeout(auto.timer); auto.on = false; if (auto.run) { connTok++; await auto.run; }
    connecting = true; setButtons();
    let picked = null;
    if (kind !== 'ble') { try { picked = await pickSerial(); } catch (e) { connecting = false; setButtons(); const m = friendly(e); if (m) banner(m, 'error'); return; } }
    await disconnect();
    try {
      const t = kind === 'ble' ? await openBle() : await openSerial(picked);
      tr = t; mode = 'bridge';
      logLine('— most: adapter ' + t.name);
      const code = await bridge.host(t);
      logLine('— most włączony, kod ' + code);
      $('#banner').hidden = true;
    } catch (err) {
      const msg = friendly(err); logLine('! most: ' + (err.message || err));
      bridge.stopHost(); const t = tr; tr = null; mode = null; if (t) { try { await t.close(); } catch (e) {} }
      chip('Rozłączony', '');
      if (msg && msg !== 'filtered') banner(msg, 'error');
      else if (msg === 'filtered') banner('Nie widzisz adaptera? Wybierz „Inne urządzenie” i spróbuj ponownie, a na liście szukaj urządzenia, które znika po wyjęciu adaptera.', 'info');
    }
    connecting = false; setButtons(); buildTiles();
  }
  async function stopBridgeHost() { await disconnect(); banner('Most wyłączony.', 'info'); }
  async function disconnect() {
    if (bridge && bridge.active()) bridge.stopHost();
    panels && panels.stopAll();
    if (tools) await tools.stopAll();
    stopPolling();
    const t = tr; tr = null; elm = null; mode = null;
    if (t) { await closeTr(t); logLine('— rozłączono'); }
    sessEnd();
    chip('Rozłączony', ''); setButtons();
  }
  function setButtons() {
    const on = !!elm;
    const srch = auto.st === 'search';
    $('#btnDisc').hidden = !on && mode !== 'bridge' && !connecting && !srch; $('#btnDisc').textContent = mode === 'bridge' ? 'Wyłącz most' : connecting || srch ? 'Anuluj' : 'Rozłącz';
    document.body.dataset.auto = srch ? 'search' : on && mode === 'serial' ? 'on' : auto.st || 'off';
    $('#btnSerial').textContent = auto.st === 'noperm' && !on ? `Połącz ${BASE}` : 'Port COM';
    $('#btnBridge').disabled = connecting; $('#btnPoll').disabled = !on; $('#btnRec').disabled = !on;
    $('#btnScan').disabled = !on || scanning; $('#btnState').disabled = !on;
    $('#btnBle').disabled = $('#btnSerial').disabled = connecting;
    tools && tools.sync(); next && next.ui(); plan && plan.ui();
  }
  /* all: przy BLE pokaż wszystkie urządzenia, przy porcie szeregowym pokaż okno wyboru portu. quiet: samoczynna próba po zerwaniu. */
  async function connect(kind, all, quiet, ready) {
    if (connecting) return;
    clearTimeout(reTimer); clearTimeout(auto.timer); if (!quiet) { auto.on = kind === 'serial' && !!navigator.serial && !framed && !/Android/.test(navigator.userAgent); auto.n = 0; } connecting = true; const tok = ++connTok; connFail = null; setButtons();
    let picked = null;
    if (kind === 'serial' && !quiet) {
      try { picked = await pickSerial(all); }
      catch (e) { connecting = false; if (auto.on) auto.st = 'fail'; setButtons(); const m = friendly(e); if (m) banner(m, 'error'); return; }
    }
    if (tok !== connTok) { connecting = false; setButtons(); return; }
    if (auto.run) await auto.run;                                // próba w tle zwalnia port, zanim ruszy ta
    if (tok !== connTok) { connecting = false; chip('Rozłączony', ''); setButtons(); return; }
    if (rec) $('#btnRec').click();
    await disconnect();
    vals = {}; seen = {}; hist = {}; mm = {}; report = blankReport(); cycle = 0;
    sessStart(); journal && journal.startSession();
    $('#scanProgress').textContent = '';
    renderObd(); renderModules(); renderState(); updateAlerts(); buildTiles();
    try {
      const t = ready || (kind === 'ble' ? await openBle(all) : kind === 'remote' ? await bridge.openRemote(all).catch(e => { e.bridge = true; throw e; }) : await openSerial(picked, tok, quiet ? 're' : undefined));
      tr = t; chip('Inicjalizacja adaptera…', 'busy');
      const e = new ELM(t, elmLog); initElm = e;
      if (tok !== connTok) throw cancelled();
      e.onSilent = () => { if (elm === e) lost('Adapter przestał odpowiadać (łącze Bluetooth zawisło). Próbuję połączyć ponownie.'); };
      e.onWarn = msg => { banner(msg, 'warn'); logLine('! ' + msg); };
      logLine('— połączenie: ' + t.name);
      const id = await e.init();
      let s = await e.op(() => e.discoverPids());
      if (!s.size) {
        logLine('— sterownik nie odpowiada pod 7E0, szukam przez zapytanie ogólne 7DF');
        const f = await e.op(() => e.findObdEcu());
        f.tried.forEach(t => logLine('— ' + t));
        if (f.ok) { logLine(`— odpowiada ${f.rx ? '0x' + f.rx.toString(16).toUpperCase() : 'sterownik'} (${f.proto})${f.others && f.others.length ? ', także ' + f.others.join(', ') : ''}; dalsze zapytania OBD idą przez 7DF`); s = await e.op(() => e.discoverPids()); }
        if (!s.size) {
          const v = await e.voltage().catch(() => null);
          const all = f.tried.join(' ');
          const why = /CAN ERROR|BUS ERROR|BUS INIT|UNABLE/i.test(all)
            ? 'Adapter nie widzi magistrali auta (CAN ERROR). Sprawdź, czy adapter jest wciśnięty do końca w gniazdo OBD.'
            : 'Adapter działa, ale auto nie odpowiada na zapytania OBD. Włącz zapłon: w BMW naciśnij Start/Stop bez wciskania hamulca, aż zapali się cały zestaw wskaźników (albo uruchom silnik), w innych autach przekręć kluczyk do drugiej pozycji.';
          throw Object.assign(new Error(`${why}${v ? ` Napięcie w gnieździe: ${String(v).replace('.', ',')} V.` : ''} Szczegóły w zakładce Logi.`), { bridge: true });
        }
      }
      if (tok !== connTok) throw cancelled();
      initElm = null; elm = e; sup = s; mode = kind; auto.st = ''; auto.n = 0; if (kind === 'serial' && kind) store.set('macHint', '1');
      sess.ok = true; journal && journal.regStart();
      report.adapter = `${id} · ${t.name}`;
      chip(`${t.name} · ${id}`, 'on');
      $('#banner').hidden = true;
      connecting = false; tools && tools.onConnect(); setButtons(); buildTiles(); renderState(); startPolling();
      /* Poranny start: skan modułów czeka, aż skończy się nagrywanie rozruchu. */
      const deferScan = !!(batt && batt.onConnect()); scanAfterMorning = deferScan;
      refreshState().then(() => { tools && !tools.busy() && tools.render(); renderModules(); if (!deferScan) runScan(false); });
    } catch (err) {
      const stop = tok !== connTok; if (stop) err = cancelled();
      const msg = friendly(err);
      logLine('! ' + (err.message || err));
      initElm = null; const t = tr; tr = null; elm = null; mode = null; await closeTr(t);
      connecting = false; connFail = msg && msg !== 'filtered' ? { kind, code: err.code || '', wrong: !!err.wrong, at: Date.now() } : null;
      if (quiet) sess.on = false; else if (msg !== 'filtered' && msg !== null) sessEnd(); else sess.on = false;
      if (auto.on && kind === 'serial' && !stop) { auto.st = 'fail'; }
      chip('Rozłączony', ''); setButtons(); buildTiles();
      if (msg === 'filtered') banner('Nie widzisz swojego adaptera na liście? Niektóre adaptery nie podają nazwy. Pokaż wszystkie urządzenia i wybierz to, które znika z listy po wyjęciu adaptera z gniazda.', 'info', { label: 'Pokaż wszystkie urządzenia', fn: () => connect('ble', true) });
      else if (msg) {
        banner(msg, 'error', kind === 'serial' ? (onMac ? { label: 'Wskaż inny port', fn: () => connect('serial', true) } : { label: 'Spróbuj ponownie', fn: () => connect('serial', true) }) : undefined);
        $('#errBadge').hidden = true;
      }
    }
  }
  $('#btnBle').onclick = () => connect('ble');
  $('#btnSerial').onclick = () => connect('serial');
  $('#btnDisc').onclick = async () => {
    clearTimeout(reTimer); clearTimeout(auto.timer); auto.on = false;
    if (auto.run && !connecting) { connTok++; autoSet('fail'); return; }
    if (connecting) { connTok++; initElm && initElm.kill('Łączenie przerwane.'); chip('Przerywam…', 'busy'); return; }
    await disconnect(); banner('Rozłączono z adapterem.', 'info');
  };

  /* ---------- stan pojazdu ---------- */
  async function refreshState() {
    const e = elm; if (!e) return;
    $('#btnState').disabled = true;
    try {
      report.vin = await e.op(() => e.readVin());
      report.readiness = await e.op(() => e.readReadiness());
      report.calib = await e.op(() => e.readCalib());
      applyBrand();
      const v = await e.op(() => e.voltage()); if (v != null) { vals.adapterV = v; }
    } catch (err) { logLine('! ' + err.message); }
    renderState(); setButtons();
  }
  $('#btnState').onclick = refreshState;
  function renderState() {
    const r = report.readiness;
    $('#sVin').textContent = report.vin || '—';
    $('#sMil').textContent = r ? (r.mil ? 'włączona' : 'wyłączona') : '—';
    $('#sCnt').textContent = r ? String(r.count) : '—';
    $('#sIgn').textContent = r ? (r.compression ? 'samoczynny (diesel)' : 'iskrowy (benzyna)') : '—';
    const cal = report.calib || {};
    $('#sEcu').textContent = cal.ecuName || '—';
    $('#sCal').textContent = cal.calid ? cal.calid.join(', ') : '—';
    $('#sCvn').textContent = cal.cvn ? cal.cvn.join(', ') : '—';
    $('#sReady').innerHTML = r && r.monitors.length
      ? r.monitors.map(m => `<li><span>${esc(m.name)}</span><span class="st ${m.complete ? 'ok' : 'no'}">${m.complete ? 'gotowy' : 'niegotowy'}</span></li>`).join('')
      : '<li class="muted">—</li>';
    $('#sAd').textContent = elm ? elm.ident : '—';
    $('#sConn').textContent = tr ? tr.name : '—';
    $('#sV').textContent = vals.adapterV != null ? fmtNum(vals.adapterV, 1) + ' V' : '—';
    $('#sMp').textContent = elm ? (elm.multiPid ? 'tak' : 'nie (wolniejsze odświeżanie)') : '—';
    $('#sFc').textContent = elm ? (elm.fcOk ? 'obsługiwany' : 'brak – dłuższe odpowiedzi mogą nie dochodzić') : '—';
    const names = {}; PIDS.forEach(d => { names[d.pid] = d.outs[0].name; });
    const list = [...sup].filter(p => p % 0x20 !== 0).sort((a, b) => a - b);
    $('#sPidCount').textContent = elm ? `${list.length} PID` : '';
    $('#sPids').innerHTML = elm ? list.map(p => `${hex2(p)}${names[p] ? ' ' + esc(names[p]) : ''}`).join(' · ') : '—';
  }

  /* ---------- błędy ---------- */
  function causesHtml(code, bmw) {
    const i = dtcInfo(code, bmw); if (!i || (!i.causes.length && !i.warn && !i.note)) return '';
    return `<details class="cz"><summary>Możliwe przyczyny</summary>${i.uncertain ? '<p class="muted small">Źródła nie są zgodne co do tego kodu. Traktuj opis orientacyjnie.</p>' : ''}${i.warn ? `<p class="warnp">${esc(i.warn)}</p>` : ''}${i.causes.length ? `<ul>${i.causes.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}${i.note ? `<p class="muted small">${esc(i.note)}</p>` : ''}<p class="muted small">To podpowiedź z poradników, nie diagnoza. Źródła: ${i.src.map(x => `<a href="${esc(x[1])}" target="_blank" rel="noopener">${esc(x[0])}</a>`).join(', ')}</p></details>`;
  }
  const VAG_REC = { 1: 'priorytet, częstość', 2: 'licznik starzenia, przebieg i data pierwszego zapisu', 0x70: 'warunki pracy modułu, bez opisu skali', 0x71: 'ramka dynamiczna' };
  function dtcRow(code, desc, flags, m, d) {
    const det = d && d.details;
    const detHtml = det ? `<div class="dtcdet">${det.err ? `<span class="muted">${esc(det.err)}</span>`
      : `${det.ext.length ? `<div><b>Dane rozszerzone</b> ${det.ext.map(x => `<span class="kvp">rekord ${hex2(x.rec)}${d.vagNo != null && VAG_REC[x.rec] ? ' (' + VAG_REC[x.rec] + ')' : ''}: <code>${x.bytes.map(hex2).join(' ')}</code>${x.bytes.length <= 3 && !(d.vagNo != null && VAG_REC[x.rec]) ? ` = ${x.bytes.reduce((a, b) => a * 256 + b, 0)}` : ''}</span>`).join('')}</div>` : ''}
         ${det.snap ? `<div><b>Dane środowiskowe</b> <code class="wrap">${det.snap.map(hex2).join(' ')}</code></div>` : ''}
         ${!det.ext.length && !det.snap ? '<span class="muted">Moduł nie zwrócił szczegółów dla tego kodu.</span>' : '<span class="muted">Surowe dane. Bez opisu producenta nie da się nazwać każdego pola. Licznik wystąpień i przebieg zwykle są w danych rozszerzonych.</span>'}`}</div>` : '';
    const btn = m && d ? `<button class="linkbtn" type="button" data-det="${modKey(m)}|${d.raw}">${det ? 'Odśwież szczegóły' : 'Szczegóły'}</button>` : '';
    const ctx = d && d.vagNo != null && det && !det.err ? vagContextText(vagFaultContext(det.ext, report.stamp)) : '';
    const extra = d && d.vagNo != null ? `<span class="vagmeta">${d.vagOnly ? 'Numer błędu VAG (tak pokazuje go VCDS). Kod P i opis są w bazie producenta dla tego sterownika, której aplikacja nie ma. ' : d.dbSrc ? `Opis z bazy sterownika ${esc(d.dbSrc)}${d.descEn && d.descEn !== desc ? `: <i>${esc(d.descEn)}</i>` : ''}. ` : ''}Surowo: <code>${esc(d.raw)}</code></span>${ctx ? `<span class="vagctx">${esc(ctx)}</span>` : ''}` : '';
    return `<div class="dtc"><code>${esc(code)}</code><span class="d">${desc ? esc(desc) : d && d.vagOnly ? '<span class="muted">Opis tylko w bazie producenta</span>' : '<span class="muted">Kod producenta, brak opisu w bazie</span>'}</span>${extra}${causesHtml(d ? d.code : code, brand() === 'bmw' && !!m)}${flags && flags.length ? `<div class="flags">${flags.map(f => `<span class="flag${f === 'aktywny' ? ' act' : f === 'kontrolka' ? ' mil' : ''}">${esc(f)}</span>`).join('')}${btn}</div>` : ''}${detHtml}</div>`;
  }
  function clearFoot(id, label) { return `<div class="cardfoot" data-foot="${id}"><button class="btn small" type="button" data-clear="${id}">${label}</button></div>`; }
  function renderObd() {
    batt && batt.errorsUi(); diag && diag.errorsUi();
    const o = report.obd, host = $('#obdDtc');
    if (!o) { host.innerHTML = `<p class="muted">${elm ? 'Odczyt w toku…' : 'Jeszcze nie odczytano.'}</p>`; return; }
    const sec = (label, list, note) => {
      const n = list ? list.length : 0;
      return `<div class="card${n ? ' has-err' : ''}"><div class="card-h"><h3>${label}</h3><span class="n">${list == null ? '' : n}</span></div>
        <p class="muted" style="margin:0;font-size:13px">${note}</p>
        ${list == null ? '<p class="muted" style="margin:0">Sterownik nie obsługuje tego odczytu.</p>' : n ? list.map(d => dtcRow(d.code, d.desc)).join('') : '<p class="noerr">Brak kodów</p>'}</div>`;
    };
    let fr = '';
    if (report.freeze) {
      const f = report.freeze;
      fr = `<div class="card"><div class="card-h"><h3>Zamrożona ramka</h3><span class="n">${esc(f.dtc)}</span></div>
        <p class="muted" style="margin:0;font-size:13px">Warunki w chwili zapisania kodu${f.desc ? ': ' + esc(f.desc.toLowerCase()) : ''}.</p>
        <table class="freeze"><tbody>${Object.entries(f.values).map(([k, v]) => `<tr><td>${esc(CAT[k] ? CAT[k].name : k)}</td><td>${CAT[k] ? fmtVal(CAT[k], v) : v} ${CAT[k] ? esc(CAT[k].unit) : ''}</td></tr>`).join('')}</tbody></table></div>`;
    }
    const total = (o.stored || []).length + (o.pending || []).length;
    host.innerHTML = `<div class="cols">${sec('Zapisane', o.stored, 'Potwierdzone usterki emisyjne.')}${sec('Oczekujące', o.pending, 'Wykryte w bieżącym lub ostatnim cyklu jazdy; mogą być też już potwierdzone.')}${sec('Stałe', o.permanent, 'Znikają dopiero po naprawie i jeździe testowej.')}${fr}</div>
      ${total ? clearFoot('obd', 'Kasuj kody silnika (OBD)') : ''}`;
  }
  function renderModules() {
    batt && batt.errorsUi(); diag && diag.errorsUi();
    $('#modTitle').firstChild.textContent = `Moduły ${BRAND_NAMES[brand()]} `;
    const host = $('#modules');
    if (!report.modules.length) { host.innerHTML = `<p class="muted">${scanning ? 'Skanowanie…' : 'Jeszcze nie skanowano.'}</p>`; updateBadge(); return; }
    const stampHtml = report.stamp ? `<p class="small muted" style="margin:0 0 10px">Przebieg auta: <b>${report.stamp.km.toLocaleString('pl-PL')} km</b> · zegar auta: ${esc(report.stamp.time)} (odczyt 0x02BD z modułu 0x${esc(report.stamp.src)}). Przy błędach podaję, ile km temu zapisano je po raz pierwszy. Daty ostatniego wystąpienia auto nie podaje.</p>` : '';
    host.innerHTML = stampHtml + '<div class="cols">' + report.modules.map(m => {
      const n = m.dtcs.length;
      const ident = Object.entries(m.ident).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br>');
      return `<div class="card${n ? ' has-err' : ''}"><div class="card-h"><span class="addr">${esc(m.addr)}</span><h3>${esc(m.name)}</h3><span class="n">${n} ${plural(n, 'błąd', 'błędy', 'błędów')}</span></div>
        ${ident ? `<div class="ident">${ident}</div>` : ''}
        ${m.err ? `<p class="muted" style="margin:0;font-size:13px">Nie udało się odczytać błędów: ${esc(m.err)}</p>` : n ? m.dtcs.map(d => dtcRow(d.full, d.desc, d.flags, m, d)).join('') : '<p class="noerr">Brak błędów</p>'}
        ${m.untested ? `<p class="absent">Pominięto ${m.untested} ${plural(m.untested, 'pozycję', 'pozycje', 'pozycji')} z listy kodów obsługiwanych przez moduł, bez wykrytej usterki.</p>` : ''}
        ${n ? clearFoot(modKey(m), 'Kasuj błędy') : ''}</div>`;
    }).join('') + '</div>' + (report.absent.length ? `<p class="absent">Bez odpowiedzi (brak w aucie lub inny adres): ${report.absent.map(m => esc(m.addr + ' ' + m.name)).join(', ')}</p>` : '');
    updateBadge();
  }
  function updateBadge() {
    const n = report.modules.reduce((a, m) => a + m.dtcs.length, 0) + (report.obd && report.obd.stored ? report.obd.stored.filter(d => !report.modules.some(m => m.dtcs.some(x => x.code === d.code))).length : 0);
    const b = $('#errBadge'); b.textContent = n; b.hidden = !n;
    panels && panels.refresh();
  }

  let scanSkip = { vin: null, set: new Set() };
  async function runScan(full) {
    const e = elm; if (!e || scanning) return;
    scanning = true; setButtons();
    const prog = t => { $('#scanProgress').textContent = t; };
    report.modules = []; report.absent = []; report.obd = null; report.freeze = null; report.at = null; renderModules(); renderObd();
    /* Szybki skan: numery części i kodowanie bierzemy z poprzedniego skanu tego VIN, a modułów, które w tej sesji nie odpowiedziały, nie szukamy ponownie. Pełny skan czyta wszystko od nowa. */
    const ck = report.vin ? 'ident.' + report.vin : null; let known = {}; if (ck && !full) try { known = JSON.parse(store.get(ck, '{}')) || {}; } catch (x) {}
    const skip = !full && scanSkip.vin && scanSkip.vin === report.vin ? scanSkip.set : new Set();
    try {
      prog('Odczyt kodów OBD silnika…');
      report.obd = await e.op(() => e.readObdDtcs());
      report.stamp = null;
      if (brand() === 'vag') { prog('Przebieg i zegar auta…'); report.stamp = await e.op(() => e.readVagStamp()).catch(() => null); $('#sKm').textContent = report.stamp ? `${report.stamp.km.toLocaleString('pl-PL')} km · zegar auta ${report.stamp.time}` : '—'; }
      report.freeze = await e.op(() => e.readFreeze(sup));
      renderObd();
      $('#modTitle').firstChild.textContent = `Moduły ${BRAND_NAMES[brand()]} `;
      for (const m of modules()) {
        if (e !== elm) { prog(''); return; }
        prog(`Moduł ${m.addr} · ${m.name}…`);
        if (skip.has(modKey(m))) { report.absent.push(m); continue; }
        const r = await e.op(() => e.scanModule(m, true, known[modKey(m)]));
        if (r) { report.modules.push(r); known[modKey(m)] = r.ident; renderModules(); } else report.absent.push(m);
      }
      if (full && e === elm) {
        const found = await e.op(() => e.findUnknown(tx => prog(`Szukam modułów: 0x${tx.toString(16).toUpperCase()}…`), brand() === 'bmw' ? 'bmw' : brand() === 'mitsubishi' ? 'mit' : 'vag'));
        for (const m of found) { prog(`Odczyt ${m.name}…`); const r = await e.op(() => e.scanModule(m, false)); if (r) { report.modules.push(r); renderModules(); } }
        /* Mitsubishi: znalezione moduły zapamiętujemy dla tego VIN, żeby zwykły skan (np. po wejściu w Błędy) też je czytał. */
        if (brand() === 'mitsubishi' && report.vin) try { store.set('mitMods.' + report.vin, JSON.stringify(found.map(m => ({ addr: m.addr, name: m.name, tx: m.tx, rx: m.rx, mit: true })))); } catch (x) {}
      }
      if (e !== elm) { prog(''); return; }
      if (ck && report.modules.length) { store.set(ck, JSON.stringify(known)); scanSkip = { vin: report.vin, set: new Set(report.absent.map(modKey)) }; }
      report.readiness = await e.op(() => e.readReadiness()).catch(() => null) || report.readiness; renderState();
      report.at = new Date();
      const n = report.modules.reduce((a, m) => a + m.dtcs.length, 0);
      prog(`Gotowe ${report.at.toLocaleTimeString('pl-PL')}: ${report.modules.length} ${plural(report.modules.length, 'moduł', 'moduły', 'modułów')}, ${n} ${plural(n, 'błąd', 'błędy', 'błędów')}.`);
      journal && journal.add('raport', `Raport po skanie: ${report.modules.length} ${plural(report.modules.length, 'moduł', 'moduły', 'modułów')}, ${n} ${plural(n, 'błąd', 'błędy', 'błędów')}`, buildReport());
    } catch (err) { prog('Skanowanie przerwane: ' + err.message); logLine('! ' + err.message); }
    finally { scanning = false; lastScanAt = Date.now(); renderModules(); setButtons(); tools && tools.onScan && tools.onScan(); }
  }
  $('#btnScan').onclick = () => runScan($('#fullScan').checked);
  $('#brandSel').value = store.get('brand', 'auto');
  $('#brandSel').onchange = e => {
    store.set('brand', e.target.value); applyBrand(); renderModules(); tools && tools.render();
    if (elm && !scanning) runScan(false);
  };

  $('#tab-errors').addEventListener('click', async ev => {
    const btn = ev.target.closest('button'); if (!btn) return;
    if (btn.dataset.det) {
      const e = elm; if (!e) return;
      const [tx, raw] = btn.dataset.det.split('|');
      const m = report.modules.find(x => modKey(x) === tx); const d = m && m.dtcs.find(x => x.raw === raw); if (!d) return;
      btn.disabled = true; btn.textContent = 'Odczyt…';
      try { d.details = await e.op(() => e.readDtcDetails(m, raw)); } catch (err) { d.details = { err: err.message, ext: [], snap: null }; }
      renderModules(); return;
    }
    if (btn.dataset.clear) {
      const id = btn.dataset.clear, foot = btn.closest('.cardfoot');
      const m = id === 'obd' ? null : report.modules.find(x => modKey(x) === id);
      const what = m ? `w module ${m.addr} ${m.name}` : 'silnika (OBD)';
      foot.innerHTML = `<div class="confirm"><span>Skasować błędy ${esc(what)}? Usunie to też zamrożone ramki i zresetuje gotowość systemów. Aktywne usterki wrócą od razu.</span>
        <div><button class="btn small danger" type="button" data-do="${id}">Kasuj</button><button class="btn small" type="button" data-cancel="1">Anuluj</button></div></div>`;
      return;
    }
    if (btn.dataset.cancel) { renderObd(); renderModules(); return; }
    if (btn.dataset.do) {
      const e = elm; if (!e) return;
      const id = btn.dataset.do; btn.disabled = true; btn.textContent = 'Kasowanie…';
      const m = id === 'obd' ? null : report.modules.find(x => modKey(x) === id);
      const r = await e.op(() => m ? e.clearModule(m) : e.clearObd());
      logLine(r.err ? '! kasowanie: ' + r.err : '— skasowano błędy ' + (m ? m.addr : 'OBD'));
      if (m) { const d = await e.op(() => e.readModuleDtcs(m)); m.dtcs = d.dtcs; m.err = d.err; }
      const isEng = x => x.tx === 0x7E0 || x.bmw === 0x12;
      if (!m || isEng(m)) { report.obd = await e.op(() => e.readObdDtcs()); report.freeze = await e.op(() => e.readFreeze(sup)); const em = report.modules.find(isEng); if (em && !m) { const d = await e.op(() => e.readModuleDtcs(em)); em.dtcs = d.dtcs; } }
      $('#scanProgress').textContent = r.err ? `Nie udało się skasować: ${r.err}` : `Skasowano. ${m && m.dtcs.length ? 'Część błędów wróciła, bo usterka jest aktywna.' : ''}`;
      renderObd(); renderModules();
    }
  });

  /* ---------- raport ---------- */
  function buildReport() {
    const L = [];
    L.push('VAG Diagnostyka – raport', 'Data: ' + new Date().toLocaleString('pl-PL'));
    L.push('Adapter: ' + (report.adapter || '—'), 'VIN: ' + (report.vin || '—'), 'Marka: ' + BRAND_NAMES[brand()] + (store.get('brand', 'auto') === 'auto' ? ' (z VIN)' : ' (wybrana ręcznie)'));
    const cal = report.calib || {};
    if (report.stamp) L.push(`Przebieg (0x02BD): ${report.stamp.km} km, zegar auta: ${report.stamp.time}`);
    if (cal.ecuName || cal.calid) L.push(`Sterownik: ${cal.ecuName || '—'} · kalibracja: ${(cal.calid || []).join(', ') || '—'} · CVN: ${(cal.cvn || []).join(', ') || '—'}`);
    const r = report.readiness;
    if (r) { L.push(`Kontrolka MIL: ${r.mil ? 'włączona' : 'wyłączona'}, kody emisyjne: ${r.count}`); L.push('Gotowość: ' + r.monitors.map(m => `${m.name} ${m.complete ? 'gotowy' : 'NIEGOTOWY'}`).join('; ')); }
    L.push('', '== Silnik – kody OBD ==');
    const o = report.obd;
    if (o) for (const [k, n] of [['stored', 'Zapisane'], ['pending', 'Oczekujące'], ['permanent', 'Stałe']]) L.push(`${n}: ${o[k] == null ? 'nieobsługiwane' : o[k].length ? o[k].map(d => d.code + (d.desc ? ' ' + d.desc : '')).join('; ') : 'brak'}`);
    else L.push('nie odczytano');
    if (report.freeze) L.push(`Zamrożona ramka (${report.freeze.dtc}): ` + Object.entries(report.freeze.values).map(([k, v]) => `${CAT[k] ? CAT[k].name : k} ${CAT[k] ? fmtVal(CAT[k], v) : v} ${CAT[k] ? CAT[k].unit : ''}`.trim()).join('; '));
    L.push('', '== Moduły ==');
    for (const m of report.modules) {
      L.push(`[${m.addr}] ${m.name}  ${Object.entries(m.ident).map(([k, v]) => k + ': ' + v).join(' | ')}`);
      if (m.err) L.push('   błąd odczytu: ' + m.err);
      else if (!m.dtcs.length) L.push('   brak błędów');
      else m.dtcs.forEach(d => {
        L.push(`   ${d.full} [${d.flags.join(', ')}] ${d.desc}`.trimEnd());
        if (d.vagNo != null) { L.push(`      surowo: ${d.raw}${d.vagOnly ? ' (numer VAG, opis tylko w bazie producenta)' : d.dbSrc ? ` (baza ${d.dbSrc}${d.descEn && d.descEn !== d.desc ? ': ' + d.descEn : ''})` : ''}`); const cx = d.details && !d.details.err ? vagContextText(vagFaultContext(d.details.ext, report.stamp)) : ''; if (cx) L.push('      ' + cx); }
        const inf = dtcInfo(d.code, brand() === 'bmw'); if (inf && inf.causes.length) L.push('      możliwe przyczyny: ' + inf.causes.join('; '));
        const x = d.details; if (x && !x.err) { x.ext.forEach(r => L.push(`      rekord ${hex2(r.rec)}: ${r.bytes.map(hex2).join(' ')}`)); if (x.snap) L.push('      środowisko: ' + x.snap.map(hex2).join(' ')); }
      });
      if (m.untested) L.push(`   (pominięto ${m.untested} ${plural(m.untested, 'pozycję', 'pozycje', 'pozycji')} z listy obsługiwanych kodów, bez usterki)`);
    }
    if (report.absent.length) L.push('Bez odpowiedzi: ' + report.absent.map(m => m.addr + ' ' + m.name).join(', '));
    if (panels) L.push(...panels.reportLines());
    if (tools) L.push(...tools.reportLines());
    L.push('', 'Obsługiwane PID (tryb 01): ' + ([...sup].filter(p => p % 0x20 !== 0).sort((a, b) => a - b).map(hex2).join(' ') || '—'));
    L.push('', '== Parametry (ostatni odczyt) ==');
    for (const [g, label] of GROUPS) {
      const ks = ORDER[g].filter(k => vals[k] != null && avail(k)); if (!ks.length) continue;
      L.push(label + ':');
      ks.forEach(k => { const c = CAT[k], s = stateOf(k, vals[k]); L.push(`   ${c.name}: ${fmtVal(c, vals[k])} ${c.unit}${s === 'warn' ? '  (UWAGA)' : s === 'crit' ? '  (ALARM)' : ''}`.trimEnd()); });
    }
    return L.join('\n');
  }
  $('#btnReport').onclick = e => copyText(buildReport(), e.currentTarget);
  $('#btnReportDl').onclick = () => download(`vag-raport-${stamp()}.txt`, buildReport(), 'text/plain');
  $('#btnLogCopy').onclick = e => copyText(logBuf.join('\n'), e.currentTarget);
  $('#btnLogClear').onclick = () => { logBuf.length = 0; renderLog(); };

  /* ---------- start ---------- */
  journal = createJournal({
    esc, plural, copyText, download, framed, logLine, store, vin: () => report.vin,
    version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : 'dev'
  });
  const saveLog = (kind, title, text, opt) => journal.add(kind, title, text, opt);
  /* Szukanie drugiego czujnika płynu: pojedynczy bajt (×1 − 40 °C) w oknie 0x1000–0x13FF, którego wartość jest zbliżona
     do temperatury płynu. Wynik to lista kandydatów; wybór robi dopiero analiza testu nagrzewania. */
  async function c2Scan(onProg) {
    const e = elm; if (!e || c2.scanning || (tools && tools.busy())) return null;
    c2.scanning = true; const resume = pause(); const found = [];
    try {
      await e.op(() => e.scanDids(C2MOD, [[0x1000, 0x13FF]], {
        stop: () => e !== elm, onProgress: (did, n, tot) => onProg && onProg(did, n, tot, found.length),
        onFound: fd => found.push(fd)
      }));
    } catch (err) { logLine('! szukanie czujnika 2: ' + err.message); }
    c2.scanning = false; resume();
    if (e !== elm) return null;
    const ect = vals.coolant;
    const cand = found.filter(fd => fd.bytes.length === 1 && fd.bytes[0] > 0 && fd.bytes[0] < 255 && fd.did !== 0x11CD)
      .map(fd => ({ did: fd.did, t: fd.bytes[0] - 40 })).filter(c => ect != null ? Math.abs(c.t - ect) <= 30 : (c.t >= -20 && c.t <= 130))
      .sort((a, b) => ect != null ? Math.abs(a.t - ect) - Math.abs(b.t - ect) : a.did - b.did).slice(0, 10);
    c2.choose(null); c2.vals = {}; c2.setCands(cand.map(c => c.did));
    logLine(`— szukanie czujnika 2: ${found.length} DID, ${cand.length} kandydatów`);
    return { total: found.length, cand, ect };
  }
  /* ---------- strażnik P2563 (zimny start) ----------
     Usterka wastegate pojawia się u tego auta tylko po zimnym starcie. Co 30 s czytamy status P2563 ze sterownika
     (jedna krótka odpowiedź 19 02) i trzymamy ostatnie 5 minut wszystkich odczytów. Każda zmiana statusu trafia do logu,
     a gdy test sterownika nie przejdzie, log dostaje okno danych sprzed błędu i 90 s po nim (wastegate rzeczywisty i zadany). */
  const P2_RAW = '0039FE', P2_EVERY = 30000, P2_FASTEVERY = 4000, P2_AFTER = 90000, P2_WIN = 180000;
  const P2_FAST = ['rpm', 'ecuV', 'adapterV', 'coolant', 'wgU', 'wgUsp', 'wgV', 'wgVl', 'baroU', 'mapU', 'chgU'];
  const p2 = { elm: null };
  /* Okno po włączeniu zapłonu: silnik stoi, a od połączenia albo od ponownego włączenia zapłonu minęły najwyżej 3 minuty. */
  const p2KeyOn = () => brand() === 'vag' && p2.elm === elm && !!p2.wakeAt && Date.now() - p2.wakeAt < P2_WIN && (vals.rpm ?? 0) < 100 && !p2.ignOff;
  /* Status P2563 czytamy co 4 s przez najwyżej 3 min po zapłonie, także po uruchomieniu silnika, aż test się wykona: tak widać, kiedy w danym cyklu sterownik wykonał test. */
  const p2Early = () => p2.elm === elm && !!p2.wakeAt && Date.now() - p2.wakeAt < P2_WIN && !p2.ignOff;
  const p2Bits = st => !(st & 0xAF) ? 'bez usterki' : [st & 0x01 ? 'test nie przechodzi teraz' : 'test przechodzi', st & 0x02 ? 'nie przeszedł w tym cyklu' : '', st & 0x40 ? 'test w tym cyklu jeszcze nie wykonany' : 'test w tym cyklu wykonany', st & 0x08 ? 'potwierdzony' : st & 0x0F ? '' : 'kiedyś nie przeszedł, teraz bez usterki', st & 0x80 ? 'kontrolka' : ''].filter(Boolean).join(', ');
  async function p2Tick(e) {
    const now = Date.now();
    if (p2.elm !== e) Object.assign(p2, { elm: e, t0: now, at: 0, st: undefined, hist: [], buf: [], last: 0, ect0: null, run0: null, ev: [], id: null, wakeAt: now, oth: {}, othAt: 0, fullAt: 0, ignOff: false, miss: 0, offAt: null, cyc: [{ wake: now, off: null, conn: true }] });
    if (brand() !== 'vag') return;
    /* Zapłon: 3 kolejne cykle bez obrotów to wyłączony zapłon, pierwsza odpowiedź potem to ponowne włączenie. */
    const fresh = k => cycle - (seen[k] ?? -99) <= 1;
    if (!fresh('rpm')) { if (++p2.miss >= 3 && !p2.ignOff) { p2.ignOff = true; p2.offAt = now; p2.hist.push({ t: now, note: 'zapłon wyłączony (sterownik nie odpowiada)' }); p2Save(); } }
    else { p2.miss = 0; if (p2.ignOff) { const off = p2.offAt ? now - p2.offAt : null; p2.ignOff = false; p2.wakeAt = now; p2.at = 0; p2.cyc.push({ wake: now, off }); p2.hist.push({ t: now, note: `zapłon włączony ponownie${off != null ? ` po ${p2Dur(off)} postoju` : ''}` }); logLine('— zapłon włączony: strażnik P2563 czyta status co 4 s, aż sterownik wykona test (najdłużej 3 min)'); } }
    /* Po zgaszeniu sterownik jeszcze przez chwilę odpowiada na odczyt błędów (25.11: test P2563 nie przeszedł właśnie wtedy),
       więc przez 90 s po wyłączeniu zapłonu czytamy status co 4 s. */
    const afterRun = p2.ignOff && p2.offAt && now - p2.offAt < 90000;
    if (p2.ignOff && !afterRun) return;
    if (!p2.ignOff && fresh('rpm')) { const r = vals.rpm ?? 0; if (p2.lastRpm >= 400 && r < 50) p2.hist.push({ t: now, note: 'silnik zgaszony, zapłon nadal włączony' }); p2.lastRpm = r; }
    if (afterRun) {
      if (now - p2.at < P2_FASTEVERY) return;
      p2.at = now;
      const d = await p2Read(e, now);
      if (!d || d.err || e !== elm) return;
      const x = d.dtcs.find(z => z.raw === P2_RAW), st = x ? x.status : 0, prev = p2.st;
      p2Watch(d, now);
      if (st === prev || (!x && d.unsure.includes(P2_RAW))) return;
      p2.st = st;
      p2.hist.push({ t: now, st, ect: vals.coolant, run: null, rpm: 0, v: 0, u: null, note2: 'po wyłączeniu zapłonu' });
      const fail = prev !== undefined && (((st & 0x01) && !(prev & 0x01)) || ((st & 0x02) && !(prev & 0x02)));
      if (fail) { p2.ev.push({ at: now, st, first: false }); logLine(`— P2563: test nie przeszedł po wyłączeniu zapłonu (status 0x${st.toString(16).toUpperCase()})`); }
      p2Save(); return;
    }
    if (now - p2.last >= (p2KeyOn() ? 250 : 1000)) {
      p2.last = now; const row = { t: now };
      for (const k in vals) if (CAT[k] && !CAT[k].text && isFinite(vals[k]) && cycle - (seen[k] ?? -99) <= 3) row[k] = vals[k];
      p2.buf.push(row); while (p2.buf.length && now - p2.buf[0].t > 300000) p2.buf.shift();
      if (p2.ect0 == null && vals.coolant != null) { p2.ect0 = vals.coolant; p2.run0 = vals.runTime; }
    }
    for (const v of p2.ev) if (!v.done && now - v.at >= P2_AFTER) { v.done = true; p2Save(); }
    /* Odczyt statusu trwa u Simos18 ok. 1,5 s (sterownik odpowiada „czekaj”), więc szybko czytamy tylko do chwili, gdy test w tym cyklu się wykona. */
    if (batt && batt.hold() && p2.st !== undefined) return;
    const cyNow = p2.cyc[p2.cyc.length - 1];
    if (now - p2.at < ((p2Early() && !(cyNow && cyNow.done != null)) || p2.miss >= 1 ? P2_FASTEVERY : P2_EVERY)) return;
    p2.at = now;
    const d = await p2Read(e, now);
    if (!d || d.err || e !== elm) return;
    const x = d.dtcs.find(z => z.raw === P2_RAW), st = x ? x.status : 0, prev = p2.st;
    p2Watch(d, now);
    if (!x && d.unsure.includes(P2_RAW)) return;
    /* Cykl zapłonu: kiedy sterownik wykonał test (bit 0x40 „jeszcze nie wykonany w tym cyklu” zgasł) i z jakim wynikiem. */
    const cy = p2.cyc[p2.cyc.length - 1];
    if (cy && cy.done == null && x) {
      const fu = cycle - (seen.ecuV ?? -99) <= 3 ? vals.ecuV : null, run = (vals.rpm ?? 0) >= 400;
      if (cy.first == null) cy.first = { t: now, st };
      if (!(st & 0x40)) { cy.done = now; cy.before = cy.first.t === now; cy.run = run; cy.rpm = vals.rpm; cy.u = fu; cy.ect = vals.coolant; cy.pass = !(st & 0x01); p2.hist.push({ t: now, note: p2CycText(cy) }); p2Save(); }
    }
    if (st === prev) return;
    p2.st = st;
    p2.hist.push({ t: now, st, ect: vals.coolant, iat: vals.iat, amb: vals.ambient, run: vals.runTime, rpm: fresh('rpm') ? vals.rpm : null, v: fresh('speed') ? vals.speed : null, u: cycle - (seen.ecuV ?? -99) <= 3 ? vals.ecuV : null });
    /* Zdarzenie: test właśnie nie przeszedł (bit 0x01 albo 0x02 pojawił się względem poprzedniego odczytu). */
    const fail = prev !== undefined ? ((st & 0x01) && !(prev & 0x01)) || ((st & 0x02) && !(prev & 0x02)) : !!(st & 0x02);
    if (fail) { p2.ev.push({ at: now, st, first: prev === undefined }); logLine(`— P2563: test nie przeszedł (status 0x${st.toString(16).toUpperCase()})`); }
    p2Save();
  }
  /* Inne błędy doładowania obserwowane razem z P2563: P0236 (czujnik ciśnienia doładowania, 0066FB, od 29.11). */
  const P2_OTHER = { '0066FB': 'P0236 (czujnik ciśnienia doładowania)' };
  /* Najpierw szybki odczyt jednego kodu (19 06), cała lista (19 02) tylko gdy to nie wystarczy. P0236 czytamy co ok. 30 s.
     unsure = kody, których brak w odpowiedzi nic nie znaczy (nie pytaliśmy albo sterownik oddał tylko potwierdzone). */
  async function p2Read(e, now) {
    const O = '0066FB', one = raw => e.op(() => e.readDtcStatus(C2MOD, raw)).catch(() => null), row = (raw, st) => st & 0x2F ? [{ raw, status: st }] : [];
    const a = await one(P2_RAW);
    if (a != null) {
      if (now - (p2.othAt || 0) < 28000) return { dtcs: row(P2_RAW, a), unsure: [O] };
      p2.othAt = now; const o = await one(O);
      if (o != null) return { dtcs: [...row(P2_RAW, a), ...row(O, o)], unsure: [] };
      if (p2.fullAt && now - p2.fullAt < 300000) return { dtcs: row(P2_RAW, a), unsure: [O] };
    }
    p2.fullAt = now;
    const d = await e.op(() => e.readModuleDtcs(C2MOD)).catch(() => null); if (!d || d.err) return a != null ? { dtcs: row(P2_RAW, a), unsure: [O] } : null;
    return { dtcs: d.dtcs, unsure: d.mask === 0x08 ? [P2_RAW, O] : [] };
  }
  function p2Watch(d, now) {
    const dtcs = d.dtcs;
    p2.oth = p2.oth || {};
    for (const raw in P2_OTHER) {
      const z = dtcs.find(y => y.raw === raw), st = z ? z.status : 0;
      if (p2.oth[raw] === st || (!z && d.unsure.includes(raw))) continue;
      const first = p2.oth[raw] === undefined; p2.oth[raw] = st;
      if (first && !st) continue;
      const ecu = cycle - (seen.ecuV ?? -99) <= 3 ? vals.ecuV : null;
      p2.hist.push({ t: now, note: `${P2_OTHER[raw]}: status 0x${st.toString(16).toUpperCase().padStart(2, '0')} (${p2Bits(st)}) · obroty ${vals.rpm ?? '—'}, płyn ${vals.coolant ?? '—'} °C, przed przepustnicą ${vals.chgU != null ? (+vals.chgU).toFixed(1).replace('.', ',') : '—'} kPa, atmosferyczne ${vals.baro ?? vals.baroU ?? '—'} kPa${ecu != null ? `, napięcie ${(+ecu).toFixed(2).replace('.', ',')} V` : ''}` });
      if (!first && (st & 0x01) && !((p2.oth['_' + raw] || 0) & 0x01)) logLine(`— ${P2_OTHER[raw]}: test nie przeszedł (status 0x${st.toString(16).toUpperCase()})`);
      p2.oth['_' + raw] = st;
    }
  }
  function p2Mark(txt) {
    const cy = p2.cyc && p2.cyc[p2.cyc.length - 1];
    const rel = cy ? ` (${p2Dur(Date.now() - cy.wake)} ${cy.conn ? 'od połączenia' : 'od zapłonu'})` : '';
    if (p2.elm === elm && p2.hist) { p2.hist.push({ t: Date.now(), note: txt.toUpperCase() + rel }); p2Save(); }
    logLine('— ' + txt + rel);
  }
  function p2Dur(ms) { const s = Math.round(ms / 1000); return s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1).replace('.', ',')} h`; }
  function p2CycText(c) {
    const f1 = v => v == null ? '—' : String(+(+v).toFixed(1)).replace('.', ','), base = c.conn ? 'od połączenia' : 'od zapłonu';
    const when = c.before ? `już przy pierwszym odczycie (najpóźniej ${p2Dur(c.done - c.wake)} ${base})` : `${p2Dur(c.done - c.wake)} ${base}`;
    return `TEST W TYM CYKLU WYKONANY ${when}: ${c.pass ? 'przeszedł' : 'NIE PRZESZEDŁ'} · silnik ${c.run ? 'pracuje (' + f1(c.rpm) + ' obr/min)' : 'stoi'} · płyn ${f1(c.ect)} °C · napięcie sterownika ${c.u == null ? '—' : f1(c.u) + ' V'}${c.off != null ? ` · przed zapłonem auto stało ${p2Dur(c.off)}` : ''}`;
  }
  function p2Save() {
    const ts = t => new Date(t).toLocaleTimeString('pl-PL'), rel = t => `${Math.round((t - p2.t0) / 1000)} s`, f1 = v => v == null ? '—' : String(+(+v).toFixed(1)).replace('.', ',');
    const L = ['== Strażnik P2563 (wastegate) ==', `Połączenie: ${ts(p2.t0)}, płyn chłodzący na początku: ${p2.ect0 ?? '—'} °C, czas pracy silnika: ${p2.run0 ?? '—'} s`, ''];
    L.push(p2.ev.length ? `Test sterownika NIE PRZESZEDŁ ${p2.ev.length}×: ${p2.ev.map(v => `${ts(v.at)} (${rel(v.at)} od połączenia${v.first ? ', już przy pierwszym odczycie' : ''})`).join(', ')}.` : 'W tym połączeniu test P2563 nie zgłosił usterki.');
    const cs = p2.cyc.filter(c => c.done != null);
    if (cs.length) { L.push('', '== Kiedy sterownik wykonał test w kolejnych cyklach zapłonu =='); for (const c of cs) L.push(`${ts(c.wake)} · ${p2CycText(c)}`); }
    L.push('', '== Zmiany statusu P2563 (co 4 s po zapłonie, aż test się wykona, potem co 30 s) ==');
    for (const h of p2.hist) if (h.note) L.push(`${ts(h.t)} (+${rel(h.t)}) · ${h.note}`); else L.push(`${ts(h.t)} (+${rel(h.t)}) · ${h.note2 ? h.note2.toUpperCase() + ' · ' : ''}status 0x${h.st.toString(16).toUpperCase().padStart(2, '0')}: ${p2Bits(h.st)} · płyn ${f1(h.ect)} °C, dolot ${f1(h.iat)} °C, otoczenie ${f1(h.amb)} °C, silnik pracuje ${h.run ?? '—'} s, ${f1(h.rpm)} obr/min, ${f1(h.v)} km/h, napięcie sterownika ${h.u == null ? '—' : f1(h.u) + ' V'}`);
    const win = p2.ev.length ? p2.buf.filter(r => p2.ev.some(v => r.t >= v.at - 240000 && r.t <= v.at + P2_AFTER)) : [];
    if (win.length) {
      const keys = [...new Set(win.flatMap(r => Object.keys(r)))].filter(k => k !== 't' && CAT[k]);
      const pri = ['rpm', 'speed', 'pedal', 'coolant', 'iat', 'ambient', 'wgU', 'wgUsp', 'chgU', 'chgUsp', 'mapU', 'mapUsp', 'turboU', 'tqU', 'tqUsp'];
      keys.sort((a, b) => (pri.indexOf(a) + 1 || 99) - (pri.indexOf(b) + 1 || 99));
      L.push('', '== Dane wokół błędu (4 min przed, 90 s po; czas względem pierwszego błędu) ==');
      L.push(['czas [s]', ...keys.map(k => `${CAT[k].name}${CAT[k].unit ? ' [' + CAT[k].unit + ']' : ''}`)].join(';'));
      const at0 = p2.ev[0].at;
      for (const r of win) L.push([f1((r.t - at0) / 1000), ...keys.map(k => r[k] == null ? '' : String(+(+r[k]).toFixed(3)).replace('.', ','))].join(';'));
    }
    if (!p2.id) p2.id = `${p2.t0}-p2563`;
    saveLog('test-p2563', p2.ev.length ? `P2563: test nie przeszedł (${p2.ev.length}×)` : 'P2563: status bez usterki', L.join('\n'), { id: p2.id, quiet: !p2.ev.length });
  }
  /* ---------- Climatronic: szukanie temperatur nawiewu i klapy ----------
     Brak otwartej dokumentacji numerów 0x22 tego modułu, więc najpierw zbieramy, co moduł podaje, a potem
     nagrywamy te odczyty przy zmianach pokrętła temperatury. Wybór odczytów wynika z danych, nie z dokumentacji. */
  const CLIMA = { tx: 0x746, rx: 0x7B0 };
  const climaRanges = () => {
    const out = [];
    for (const part of String(store.get('climaRanges', '0100-2FFF')).split(/[,;\s]+/).filter(Boolean)) {
      const m = part.match(/^([0-9a-f]{1,4})(?:-([0-9a-f]{1,4}))?$/i); if (!m) continue;
      const lo = parseInt(m[1], 16), hi = parseInt(m[2] || m[1], 16); if (hi >= lo) out.push([lo, hi]);
    }
    return out.length ? out : [[0x0100, 0x2FFF]];
  };
  const clima = { scanning: false, found: (() => { try { return JSON.parse(store.get('climaFound', '[]')); } catch (e) { return []; } })() };
  async function climaScan(onProg, ranges) {
    const e = elm; if (!e || clima.scanning || (tools && tools.busy())) return null;
    clima.scanning = true; const resume = pause(); const found = []; let err = null, stopped = false;
    try {
      await e.op(() => e.scanDidsFast(CLIMA, ranges || climaRanges(), { stop: () => (stopped = clima.stopReq || e !== elm), onProgress: (did, n, tot) => onProg && onProg(did, n, tot, found.length), onFound: fd => found.push(fd) }));
    } catch (x) { err = x.message; logLine('! Climatronic, szukanie odczytów: ' + err); }
    clima.scanning = false; clima.stopReq = false; resume();
    if (e !== elm) return null;
    clima.found = found.map(fd => ({ did: fd.did, b: fd.bytes }));
    try { store.set('climaFound', JSON.stringify(clima.found)); } catch (x) {}
    const hx = b => b.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');
    saveLog('test-klima', `Climatronic: wyszukane odczyty (${found.length})`, ['== Climatronic (moduł 08): numery 0x22, które odpowiadają ==', `Zakres: ${(ranges || climaRanges()).map(([a, b]) => a.toString(16).toUpperCase() + '–' + b.toString(16).toUpperCase()).join(', ')}${stopped ? ' (przerwane)' : ''}${err ? ' · błąd: ' + err : ''}`, `Płyn silnika: ${vals.coolant ?? '—'} °C, otoczenie: ${vals.ambient ?? '—'} °C`, '', ...found.map(fd => `${fd.did.toString(16).toUpperCase().padStart(4, '0')} (${fd.bytes.length} B): ${hx(fd.bytes)}`)].join('\n'));
    return { n: found.length, err, stopped };
  }
  /* Jedna runda odczytu: krótkie odczyty Climatronica (do 8 bajtów) i temperatura płynu ze sterownika silnika. */
  async function climaRound() {
    const e = elm; if (!e) return null;
    const dids = clima.found.filter(x => x.b.length <= 8).slice(0, 250).map(x => x.did);
    const m = await e.op(() => e.readDidsRaw(CLIMA, dids));
    const c = await e.op(() => e.readDidsRaw(C2MOD, [0x11CD])).catch(() => ({}));
    if (e !== elm) return null;
    return { m, ect: c[0x11CD] ? c[0x11CD][0] - 40 : vals.coolant };
  }
  /* Sprawdza, które ciśnienia Simos18 sterownik podaje (jednorazowo), i zwraca ich liczbę. */
  async function udsProbe() {
    const e = elm; if (!e) return 0;
    const dids = Object.values(CAT).filter(c => c.uds != null).map(c => c.uds);
    const m = await e.op(() => e.readDidsRaw(C2MOD, dids));
    if (e !== elm) return 0;
    udsPr.elm = e; udsPr.ok.clear(); for (const d of dids) if (m[d]) udsPr.ok.add(d);
    if (udsPr.ok.size) { buildTiles(); }
    return udsPr.ok.size;
  }
  panels = createPanels({
    saveLog, c2, c2Scan, udsProbe, clima, climaScan, climaRound, pause,
    vals: () => vals, avail, stateOf, tokens, store, CAT, DTC_DESC, MODULES, modules, brand,
    esc, fmtNum, fmtVal, plural, copyText, logLine,
    elm: () => elm, mode: () => mode, sup: () => sup, report: () => report,
    renderErrors: () => { renderObd(); renderModules(); },
    ensurePolling: () => { if (!polling) startPolling(); }
  });
  tools = createTools({
    elm: () => elm, esc, fmtNum, plural, copyText, download, stamp, framed, logLine, store, MODULES, modules, brand,
    report: () => report, pause, saveLog
  });
  batt = createBatt({
    elm: () => elm, vals: () => vals, fresh: k => cycle - (seen[k] ?? -99) <= 1, CAT, avail, fmtVal, stateOf, esc, fmtNum,
    saveLog, store, pause, logLine, report: () => report, toolsBusy: () => !!(tools && tools.busy()),
    p2Ready: () => brand() !== 'vag' || (p2.elm === elm && p2.st !== undefined),
    brand: () => brand(), scanning: () => scanning, rescan: () => { if (elm && !scanning) runScan(false); }, BRAND_NAMES,
    mark: txt => p2Mark(txt),
    showTab: t => { const b = $(`.tabs button[data-tab="${t}"]`); if (b && currentTab !== t) b.click(); },
    afterMorning: () => { if (scanAfterMorning && elm) { scanAfterMorning = false; runScan(false); } },
    p2Info: () => { const h = (p2.hist || []).find(x => !x.note && x.u != null && (x.rpm ?? 0) < 100); return h ? { u: h.u, ect: h.ect } : null; },
    ensurePolling: () => { if (!polling) startPolling(); }
  });
  diag = createDiag({
    elm: () => elm, esc, fmtNum, report: () => report,
    /* Tylko świeże odczyty: po wyłączeniu zapłonu ekran pokazuje „—”, a nie ostatnią wartość z jazdy. */
    vals: () => { const S = { baro: 40, baroU: 40, coolant: 8 }; return Object.fromEntries(Object.entries(vals).filter(([k]) => cycle - (seen[k] ?? -99) <= (S[k] || 4))); },
    scanning: () => scanning, brand: () => brand(),
    rescan: () => { if (elm && !scanning) runScan(false); },
    showTab: t => { const b = $(`.tabs button[data-tab="${t}"]`); if (b && currentTab !== t) b.click(); },
    setAdv, fallback: () => !!(next && next.fallback()),
    p2Sum: () => ({ ready: !!(p2 && p2.elm === elm && p2.st !== undefined), st: p2 && p2.st, oth: (p2 && p2.oth) || {}, ev: (p2 && p2.ev || []).length, bits: p2Bits,
      cyc: (() => { const cs = (p2 && p2.cyc || []).filter(c => c.done != null); return cs.length ? p2CycText(cs[cs.length - 1]) : ''; })() })
  });
  next = createNext({
    elm: () => elm, vals: () => vals, fresh: (k, n = 1) => cycle - (seen[k] ?? -99) <= n, esc, fmtNum, store, brand: () => brand(), vin: () => report.vin, saveLog, logLine,
    avail: k => avail(k), probed: () => udsPr.elm === elm && udsPr.ok.size > 0, allow: did => udsPr.ok.add(did), mod: C2MOD,
    readC2, pause, choose: id => { c2.choose(id); panels && panels.render(); },
    mark: t => p2Mark(t), p2: () => p2 && p2.elm === elm && p2.st !== undefined ? { st: p2.st, bits: p2Bits(p2.st), at: p2.at } : null,
    conn: () => ({ on: !!elm, connecting, fail: connFail, mac: onMac, serial: !!navigator.serial, auto: auto.on ? auto.st : '', bridge: mode === 'bridge' }),
    connect: choose => connect('serial', choose), bridgeDialog: () => bridge.dialog(), visible: () => currentTab === 'tests', synced: () => !!store.get('ghToken', ''),
    showTab: t => { const b = $(`.tabs button[data-tab="${t}"]`); if (b && currentTab !== t) b.click(); }
  });
  batt.render();
  diag.render();
  plan = createPlan({
    elm: () => elm, vals: () => vals, esc, fmtNum, store, brand: () => brand(), saveLog, pause, clima, climaScan, climaRound,
    connInfo: () => next.connInfo(), rod: k => next.rod(k), visible: () => currentTab === 'next'
  });
  next.render(); plan.render();
  tools.render();
  applyBrand();
  bridge = createBridge({
    esc, store, logLine, copyText, banner, chip, devName: () => journal.devName(),
    startBridgeHost, stopBridgeHost, connectRemote: code => connect('remote', code),
    remoteLost: msg => lost(msg),
    ghChanged: () => { journal.render(); journal.sync(true); }
  });
  $('#btnBridge').onclick = () => bridge.dialog();
  syncSeg(); setButtons();
  setInterval(() => { if (elm && !$('#tab-state').hidden) renderState(); }, 3000);
  buildTiles();
  if (!navigator.serial) $('#btnSerial').hidden = true;
  if (!navigator.bluetooth) $('#btnBle').hidden = true;
  /* Komputer (Mac, Windows): z Portem COM łączymy się bezpośrednio, bez mostu. Port COM jest wtedy głównym przyciskiem. */
  const MAC = /Mac/.test(navigator.platform) && !(navigator.maxTouchPoints > 1);
  document.body.dataset.platform = MAC ? 'mac' : /Win/.test(navigator.platform) ? 'win' : IOS ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'other';
  if (navigator.serial) { $('#btnSerial').classList.add('primary'); $('#btnBle').classList.remove('primary'); }
  if (MAC) {
    if (!navigator.serial) banner('Na Macu otwórz aplikację w Chrome lub Edge: Safari i Firefox nie mają Portu COM. Albo użyj mostu („Inne urządzenie”) z telefonu z Androidem.', 'info', { label: 'Inne urządzenie', fn: () => bridge.dialog() });
    /* Skróty tylko na komputerze, tylko bez modyfikatorów i poza polami tekstowymi: 1 Plan, 2 Diagnoza, 3 Błędy, S skan. */
    document.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '')) return;
      if (e.key === '1') $('.tabs button[data-tab="next"]').click();
      else if (e.key === '2') $('.tabs button[data-tab="diag"]').click();
      else if (e.key === '3') $('.tabs button[data-tab="errors"]').click();
      else if ((e.key === 's' || e.key === 'S') && elm && !scanning && (currentTab === 'diag' || currentTab === 'errors')) runScan(false);
    });
    const ph = $('.proto'); if (ph) ph.insertAdjacentHTML('afterend', '<p class="kbdhint">Skróty: <kbd>1</kbd> Plan · <kbd>2</kbd> Diagnoza · <kbd>3</kbd> Błędy · <kbd>S</kbd> skanuj</p>');
  }
  if (auto.on) {
    autoGo(true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) autoWake(); });
    try { navigator.serial.addEventListener('connect', ev => { const p = ev.target; if (p) mute.delete(p); setTimeout(() => { if (auto.on) autoGo(); }, 800); }); } catch (e) {}
  }
  const mostCode = new URLSearchParams(location.search).get('most');
  if (mostCode) {
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    connect('remote', mostCode);
  } else if (IOS) {
    if (!navigator.bluetooth) banner('Na iPhonie steruj przez most: podłącz adapter do telefonu z Androidem lub komputera, włącz tam „Inne urządzenie → Most”, a tutaj naciśnij „Inne urządzenie” i wpisz kod.', 'info', { label: 'Inne urządzenie', fn: () => bridge.dialog() });
    else banner('iPhone łączy się bezpośrednio tylko z adapterami Bluetooth LE (4.0+). Z klasycznym adapterem użyj mostu: „Inne urządzenie”.', 'info');
  }
})();
