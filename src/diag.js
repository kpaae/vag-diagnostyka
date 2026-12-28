/* ===== Diagnoza: jeden prosty ekran z błędami i tym, co teraz testujemy (P2563, P0236, ciśnienia, turbo, wastegate, zasilanie) ===== */
function createDiag(api) {
  const $ = s => document.querySelector(s);
  const { esc, fmtNum } = api;
  const f = (v, d = 1) => (v == null || !isFinite(v)) ? '—' : fmtNum(v, d);
  const LV = { ok: 'OK', warn: 'Uwaga', crit: 'Problem', info: 'Info', na: 'Brak danych' };
  const KEYS = ['rpm', 'speed', 'pedal', 'load', 'ecuV', 'coolant', 'baro', 'baroU', 'chgU', 'mapU', 'mapUsp', 'wgU', 'wgUsp', 'turboU'];   // bez „przed przepustnicą zadane”: nie pokazujemy go tu, a mieścimy się w dwóch zapytaniach zamiast trzech
  const WATCH = { P2563: 'P2563 · czujnik położenia wastegate', P0236: 'P0236 · czujnik ciśnienia doładowania' };
  let cur = '', wgBad = 0;
  const set = (id, html) => { const h = $(id); if (h && h.dataset.h !== html) { h.innerHTML = html; h.dataset.h = html; } };
  const checks = list => `<ul class="checks">${list.map(c => `<li><span class="vd ${c.lvl}">${LV[c.lvl]}</span><div><b>${esc(c.title)}</b><p>${esc(c.text)}</p></div></li>`).join('')}</ul>`;
  const V = (lvl, title, text) => ({ lvl, title, text });
  const mini = (label, val, unit, s) => `<div class="mini"${s ? ` data-s="${s}"` : ''}><span>${esc(label)}</span><b>${val}</b><small>${esc(unit)}</small></div>`;

  /* ---------- błędy ---------- */
  function errorsUi() {
    const h = $('#dgErr'); if (!h) return;
    const R = api.report(), on = !!api.elm(), scanning = api.scanning();
    const b = $('#dgScan'); if (b) { b.disabled = !on || scanning; b.textContent = scanning ? 'Skanuję…' : 'Skanuj ponownie'; }
    if (!on) { set('#dgErr', '<p class="small muted">Połącz adapter. Skan błędów rusza sam po połączeniu.</p>'); return; }
    const o = R.obd, mods = R.modules || [], rd = R.readiness;
    const obd = o ? [...(o.stored || []).map(c => ({ code: c.code, desc: c.desc, tag: 'zapisany', mod: 'Silnik (OBD)' })), ...(o.pending || []).map(c => ({ code: c.code, desc: c.desc, tag: 'oczekujący', mod: 'Silnik (OBD)' }))] : [];
    const mc = mods.flatMap(m => (m.dtcs || []).map(d => ({ code: d.full || d.code, desc: d.desc, tag: (d.flags || []).filter(x => !/^status/.test(x)).join(', '), mod: `${m.name}` })));
    /* Strażnik czyta P2563 i P0236 częściej niż skan: gdy skan ich jeszcze nie pokazał, a status mówi o usterce, dopisujemy je. */
    const g = api.p2Sum(); if (api.brand() === 'vag' && g.ready) for (const [code, st] of [['P2563', g.st], ['P0236', g.oth['0066FB']]]) if (st & 0x0D && !mc.some(c => String(c.code).includes(code))) mc.push({ code, desc: WATCH[code].split(' · ')[1], tag: g.bits(st), mod: 'Strażnik' });
    const lamp = api.brand() === 'vag' && g.ready && ((g.st | (g.oth['0066FB'] || 0)) & 0x80);
    const base = c => ((String(c.code).toUpperCase().match(/[PCBU][0-9A-F]{4}/) || [String(c.code)])[0]), modSet = new Set(mc.map(base));
    const all = [...obd.filter(c => !modSet.has(base(c))), ...mc];
    const pl = n => n === 1 ? 'kod' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 > 20)) ? 'kody' : 'kodów';
    const watched = c => Object.keys(WATCH).some(k => String(c.code).toUpperCase().includes(k));
    all.sort((a, b2) => watched(b2) - watched(a));
    const head = `<p class="dg-sum"><span class="vd ${lamp || (rd && rd.mil) ? 'crit' : rd ? 'ok' : 'na'}">${lamp ? 'Błąd żąda kontrolki' : rd ? (rd.mil ? 'MIL świeci' : 'MIL zgaszona') : 'MIL ?'}</span> `
      + (o || mods.length ? `<b>${all.length ? all.length + ' ' + pl(all.length) : scanning ? 'Skanuję moduły…' : !R.at ? 'Skan niepełny, naciśnij „Skanuj ponownie”' : 'Brak zapisanych kodów'}</b>` : '<span class="muted">Skan w toku…</span>') + '</p>';
    const rows = all.map(c => `<li class="dg-code${watched(c) ? ' key' : ''}"><code>${esc(c.code)}</code><div><b>${c.desc ? esc(c.desc) : '<span class="muted">brak opisu w bazie</span>'}</b><small class="muted">${esc(c.mod)}${c.tag ? ' · ' + esc(c.tag) : ''}</small></div></li>`).join('');
    set('#dgErr', head + (rows ? `<ul class="dg-codes">${rows}</ul>` : ''));
  }

  /* ---------- strażnik P2563 i P0236 ---------- */
  function guardUi() {
    const card = $('#dgGuardCard'); if (!card) return;
    const vag = api.brand() === 'vag'; card.hidden = !vag; if (!vag) return;
    const s = api.p2Sum(), hex = v => '0x' + v.toString(16).toUpperCase().padStart(2, '0');
    const line = (name, st) => {
      if (st === undefined) return V('na', name, 'Czekam na pierwszy odczyt statusu.');
      if (!st) return V('ok', name, 'Brak błędu w pamięci sterownika.');
      const lvl = st & 0x01 ? 'crit' : st & 0x8E ? 'warn' : 'info';
      return V(lvl, name, `Status ${hex(st)}: ${s.bits(st)}.`);
    };
    const L = [line(WATCH.P2563, s.ready ? s.st : undefined), line(WATCH.P0236, s.ready ? s.oth['0066FB'] : undefined)];
    if (s.ready) L.push(V(s.ev ? 'crit' : 'info', 'W tym połączeniu', s.ev ? `Test P2563 nie przeszedł ${s.ev}×. Zdarzenia zapisują się do logów.` : 'Test P2563 jeszcze nie zgłosił niepowodzenia.'));
    if (s.cyc) L.push(V('info', 'Ostatni cykl zapłonu', s.cyc));
    set('#dgGuard', checks(L));
  }

  /* ---------- ciśnienia na żywo ---------- */
  function liveUi() {
    const on = !!api.elm(), v = on ? api.vals() : {};
    const baro = v.baroU ?? v.baro;
    const dl = v.chgU != null && baro != null ? v.chgU - baro : null;
    const idle = (v.rpm ?? 0) >= 400 && (v.rpm ?? 0) < 1100 && (v.speed ?? 0) < 3;
    const light = (v.rpm ?? 0) >= 400 && (v.pedal == null || v.pedal < 24) && (v.mapU == null || v.mapU < 60);
    const run = (v.rpm ?? 0) >= 400, off = on && v.rpm != null && v.rpm < 100;
    const sDl = dl == null ? '' : (off ? (Math.abs(dl) > 3 ? 'crit' : '') : light ? (dl > 10 ? 'crit' : dl > 6 ? 'warn' : '') : '');
    const sTu = v.turboU != null && idle && v.turboU > 25 ? (v.turboU > 40 ? 'crit' : 'warn') : '';
    const wgd = v.wgU != null && v.wgUsp != null ? v.wgU - v.wgUsp : null;
    /* Chwilowa różnica przy zmianie zadanej to zwykły ruch siłownika. Liczy się dopiero ponad 3 s. */
    if (wgd != null && run && Math.abs(wgd) > 10) wgBad = wgBad || Date.now(); else wgBad = 0;
    const wgLate = wgBad && Date.now() - wgBad > 3000, sWg = wgLate ? 'warn' : '';
    const sU = v.ecuV == null ? '' : run ? (v.ecuV < 12.8 ? 'crit' : v.ecuV < 13.2 ? 'warn' : '') : (v.ecuV < 11.7 ? 'crit' : v.ecuV < 12.2 ? 'warn' : '');
    set('#dgLive', [
      mini('Przed przepustnicą', f(v.chgU, 0), 'kPa'), mini('Atmosferyczne', f(baro, 0), 'kPa'),
      mini('Różnica (przed − atm.)', dl == null ? '—' : (dl > 0 ? '+' : '') + f(dl, 1), 'kPa', sDl),
      mini('Kolektor (MAP)', f(v.mapU, 0), 'kPa'), mini('Kolektor zadane', f(v.mapUsp, 0), 'kPa'),
      mini('Obroty turbo', f(v.turboU, 0), 'tys./min', sTu),
      mini('Wastegate (100 = zamknięty)', f(v.wgU, 0), '%', sWg), mini('Wastegate zadane', f(v.wgUsp, 0), '%'),
      mini('Napięcie (sterownik)', f(v.ecuV, 2), 'V', sU), mini('Obroty', f(v.rpm, 0), 'obr/min'), mini('Płyn', f(v.coolant, 0), '°C'), mini('Prędkość', f(v.speed, 0), 'km/h')
    ].join(''));
    const L = [];
    if (!on) L.push(V('na', 'Ocena ciśnień', 'Połącz adapter i włącz zapłon.'));
    else {
      if (dl == null) L.push(V('na', 'Przed przepustnicą a atmosfera', 'Brak odczytu czujnika przed przepustnicą (tylko Simos18 przez UDS).'));
      else if (off) L.push(Math.abs(dl) <= 3 ? V('ok', 'Silnik wyłączony: czujniki zgodne', `Różnica ${f(dl, 1)} kPa. Przy zgaszonym silniku powinny pokazywać to samo (do 3 kPa).`) : V('crit', 'Silnik wyłączony: czujniki się różnią', `Różnica ${f(dl, 1)} kPa przy zgaszonym silniku. To wskazuje na czujnik albo jego przewód, nie na turbo.`));
      else if (!light) L.push(V('na', 'Przed przepustnicą a atmosfera', 'Oceniam tylko na biegu jałowym i w lekkiej jeździe. Pod gazem ciśnienie rośnie normalnie.'));
      else if (dl < -6) L.push(V('warn', 'Przed przepustnicą za nisko', `Różnica ${f(dl, 1)} kPa przy lekkim obciążeniu. Sprawdź filtr i dolot albo czujnik.`));
      else if (dl <= 6) L.push(V('ok', 'Przed przepustnicą a atmosfera', `Różnica ${f(dl, 1)} kPa. Na jałowym i w lekkiej jeździe powinny być prawie równe (do ok. 6 kPa).`));
      else L.push(V(dl > 10 ? 'crit' : 'warn', 'Przed przepustnicą za wysoko', `Różnica +${f(dl, 1)} kPa przy lekkim obciążeniu. 30.11 zawyżenie pojawiało się i znikało, także przy stojącym silniku (+8 do +13 kPa), więc wskazywało na czujnik, wtyczkę lub zasilanie, a nie na turbo.`));
      if (idle && v.turboU != null) L.push(v.turboU <= 25 ? V('ok', 'Turbo na jałowym', `${f(v.turboU, 0)} tys. obr/min. Zwykle 14–18 tys. Ta wartość wygląda na wyliczaną z ciśnienia, nie mierzoną.`) : V(v.turboU > 40 ? 'crit' : 'warn', 'Turbo kręci się szybko na jałowym', `${f(v.turboU, 0)} tys. obr/min. Zwykle jest tu 14–18 tys. Ta wartość wygląda na wyliczaną z ciśnienia przed przepustnicą, więc najpierw sprawdź, czy ono nie jest zawyżone.`));
      if (wgd != null && run) L.push(!wgLate ? V('ok', 'Wastegate podąża za zadaną', `Zadane ${f(v.wgUsp, 0)} %, rzeczywiste ${f(v.wgU, 0)} %.`) : V('warn', 'Wastegate nie dochodzi do zadanej', `Zadane ${f(v.wgUsp, 0)} %, rzeczywiste ${f(v.wgU, 0)} % (różnica ${f(wgd, 0)} p.p.) od ponad 3 s. Po zimnym starcie może to być normalny tryb sterownika.`));
      if (api.fallback()) L.push(V('crit', 'Tryb awaryjny wastegate', 'Przy puszczonym gazie sterownik żąda 5 % (otwarty). W logach działo się tak prawie wyłącznie po nieudanym teście P2563. Moc może być wtedy ograniczona.'));
      if (v.ecuV != null) L.push(run ? (v.ecuV >= 13.2 ? V('ok', 'Ładowanie', `${f(v.ecuV, 2)} V przy pracującym silniku.`) : V(v.ecuV < 12.8 ? 'crit' : 'warn', 'Ładowanie niskie', `${f(v.ecuV, 2)} V przy pracującym silniku (norma 13,5–14,7 V).`)) : (v.ecuV >= 12.2 ? V('ok', 'Akumulator', `${f(v.ecuV, 2)} V przy zgaszonym silniku.`) : V(v.ecuV < 11.7 ? 'crit' : 'warn', 'Akumulator słaby', `${f(v.ecuV, 2)} V przy zgaszonym silniku.`)));
    }
    set('#dgChecks', checks(L));
  }

  function ui() { if (cur !== 'diag') return; errorsUi(); guardUi(); liveUi(); }
  function render() {
    const h = $('#diagPanel'); if (!h) return;
    h.innerHTML = `
      <div class="dg-grid">
        <div class="dg-col">
          <div class="card"><div class="card-h"><h3>Błędy</h3>
            <span class="n"><button id="dgScan" class="btn small" type="button" disabled>Skanuj ponownie</button> <button id="dgFull" class="btn small ghost" type="button">Szczegóły</button></span></div>
            <div id="dgErr"></div></div>
          <div class="card" id="dgGuardCard"><div class="card-h"><h3>Strażnik P2563 i P0236</h3><span class="n">status z sterownika</span></div><div id="dgGuard"></div></div>
        </div>
        <div class="dg-col">
          <div class="card"><div class="card-h"><h3>Ciśnienia, turbo, zasilanie</h3><span class="n">na żywo</span></div>
            <div class="minis" id="dgLive"></div><div id="dgChecks"></div></div>
          <div class="card"><div class="card-h"><h3>Testy i start</h3></div>
            <p class="small muted" style="margin:0">Poranny start, testy MAP, doładowania i nagrzewania, logi i wszystkie parametry są w pozostałych zakładkach.</p>
            <div class="actions"><button id="dgMorning" class="btn small" type="button">Poranny start</button> <button id="dgMore" class="btn small ghost" type="button">Pokaż wszystkie zakładki</button></div></div>
        </div>
      </div>`;
    $('#dgScan').onclick = () => api.rescan();
    $('#dgFull').onclick = () => api.showTab('errors');
    $('#dgMorning').onclick = () => api.showTab('batt');
    $('#dgMore').onclick = () => api.setAdv(true);
    ['#dgErr', '#dgGuard', '#dgLive', '#dgChecks'].forEach(id => { const e = $(id); if (e) delete e.dataset.h; });
    ui();
  }
  const keysFor = tab => tab === 'diag' ? KEYS : null;
  const onTab = t => { cur = t; if (t === 'diag') ui(); };
  return { render, tick: ui, errorsUi: () => { if (cur === 'diag') errorsUi(); }, keysFor, onTab };
}
