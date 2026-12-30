/* ===== Plan: pierwsza zakładka. Lista kroków dla właściciela, od góry do dołu =====
   Klapa temperatury: numer odczytu 0x22 w module 08 nie jest znany, więc wybieramy go z danych. Porównujemy LO, HI kilkanaście sekund
   po przestawieniu, HI po 3 min i HI z AC. Klapa dojeżdża w kilkanaście sekund, temperatura nawiewu rośnie minutami. Tylko odczyt. */
function createPlan(api) {
  const $ = s => document.querySelector(s);
  const { esc } = api;
  const WAIT = 180, SETTLE = 15, STAGE1 = [[0x2600, 0x27FF], [0x0100, 0x03FF], [0x1000, 0x10FF]], WIDE = [[0x0100, 0x2FFF]];
  const n = (v, d = 0) => v == null || !isFinite(v) ? '—' : api.fmtNum(v, d);
  const blank = () => ({ v: 1, id: Date.now(), chk: {}, rod: null, t: {}, L: null, E: null, H: null, X: null, ectH: null, ectX: null });
  let S = blank();
  try { const x = JSON.parse(api.store.get('plan', '')); if (x && x.v === 1) S = { ...blank(), ...x }; } catch (e) {}
  const save = () => api.store.set('plan', JSON.stringify(S));
  let job = null, msg = '', timer = null, repT = null, ask = false;

  const ROD = [['ok', 'Chodzi lekko', 'Cięgno raczej w porządku. Zostają siłownik z czujnikiem i wiązka.'],
    ['tight', 'Stawia opór', 'Pasuje do zapieczonego przegubu. Trzeba go rozruszać, nasmarować pastą wysokotemperaturową i zrobić adaptację. To zadanie dla warsztatu.'],
    ['loose', 'Ma wyraźny luz', 'Zużyty przegub albo oś klapy. Pytaj w warsztacie o zestaw naprawczy, nie o samą adaptację.'],
    ['no', 'Nie sięgam', 'Zleć warsztatowi sprawdzenie cięgna jako pierwszą czynność.']];
  const ROWS = [['v', 'Środkowa kratka', '°C', '30.12 na max: bez AC 50, z AC 30'], ['h1', 'Wąż nagrzewnicy 1', '°C', 'pirometrem, przy grodzi'], ['h2', 'Wąż nagrzewnicy 2', '°C', '']];
  const MENU = [['k11', 'Kanał 11: żądane (0 = ciepło)'], ['k25', 'Kanał 25: kraniec „ciepło”'], ['k26', 'Kanał 26: położenie klapy'], ['k27', 'Kanał 27: kraniec „zimno”']];

  /* ---------- odczyty Climatronica ---------- */
  const wait = async s => { job.until = Date.now() + s * 1000; while (Date.now() < job.until) { if (job.stop) throw { code: 'stop' }; if (!api.elm()) throw new Error('Połączenie zostało przerwane.'); await new Promise(r => setTimeout(r, 200)); } job.until = 0; };
  async function snap() {
    const resume = api.pause(), R = [];
    try { for (let i = 0; i < 2; i++) { if (job.stop) throw { code: 'stop' }; const r = await api.climaRound(); if (!r) throw new Error('Połączenie zostało przerwane.'); R.push(r); } } finally { resume(); }
    const m = R[1].m; if (!Object.keys(m).length) throw new Error('Climatronic przestał odpowiadać. Sprawdź, czy zapłon jest włączony.');
    return { m, ect: R[1].ect };
  }
  async function run(what, f) {
    if (job || !api.elm()) return; job = { what, stop: false, until: 0, txt: '' }; msg = ''; ui();
    try { await f(); } catch (e) { msg = e && e.code === 'stop' ? 'Przerwano.' : e.message || String(e); }
    job = null; save(); ui();
  }
  const scan = wide => run('scan', async () => {
    job.txt = 'Szukam odczytów Climatronica…'; ui();
    const r = await api.climaScan((did, k, tot, fc) => { job.txt = `Szukam odczytów Climatronica: ${Math.round(100 * k / tot)} %, znaleziono ${fc}`; tick(); }, wide ? WIDE : STAGE1);
    if (!r) throw new Error('Adapter jest zajęty innym testem albo połączenie się zerwało.');
    if (r.stopped) throw { code: 'stop' };
    S.L = S.E = S.H = S.X = null; S.wide = !!wide;
    msg = r.n ? '' : r.err ? `Climatronic nie odpowiada: ${r.err}` : 'Nie znalazłem odczytów w tym zakresie.';
  });
  const lo = () => run('lo', async () => { job.txt = 'Czytam położenie przy LO…'; ui(); await wait(SETTLE); S.L = await snap(); S.E = S.H = S.X = null; });
  const hi = () => run('hi', async () => {
    job.txt = 'Klapa się przestawia, zaraz pierwszy odczyt'; ui(); const t0 = Date.now(); await wait(SETTLE); S.E = await snap(); job.txt = 'Nawiew się nagrzewa'; ui();
    await wait(Math.max(5, WAIT - (Date.now() - t0) / 1000)); job.txt = 'Czytam…'; ui(); S.H = await snap(); S.ectH = S.H.ect; S.X = null; later();
  });
  const ac = () => run('ac', async () => { job.txt = 'Czekam, aż AC zadziała'; ui(); await wait(WAIT); job.txt = 'Czytam…'; ui(); S.X = await snap(); S.ectX = S.X.ect; later(); });

  /* ---------- ocena ---------- */
  function series(m) { const o = {}; for (const d in m || {}) { const b = m[d], h = '0x' + (+d).toString(16).toUpperCase().padStart(4, '0'); if (b.length === 2) o[h] = [b[0] * 256 + b[1], 65535]; else b.forEach((x, k) => { o[b.length > 1 ? `${h} bajt ${k + 1}` : h] = [x, 255]; }); } return o; }
  function flap() {
    if (!S.L || !S.E || !S.H || !S.X) return null; const L = series(S.L.m), E = series(S.E.m), H = series(S.H.m), X = series(S.X.m), out = [];
    for (const k in L) { if (!E[k] || !H[k] || !X[k]) continue; const l = L[k][0], h = H[k][0], d = h - l; if (Math.abs(d) < 5) continue;
      const early = (E[k][0] - l) / d; out.push({ k, l, h, x: X[k][0], fast: Math.abs(1 - early) <= 0.08, pos: (X[k][0] - l) / d }); }
    const fast = out.filter(r => r.fast); return { fast, moved: fast.filter(r => r.pos < 0.9), slow: out.filter(r => !r.fast) };
  }
  function verdict() {
    const T = S.t, a = T.v0, b = T.v1, need = []; if (a == null) need.push('bez AC'); if (b == null) need.push('z AC');
    if (need.length) return { t: `Brakuje temperatury kratki ${need.join(' i ')}`, h: '' };
    if (a < 43 && b < 43 && a - b < 8) return { t: 'Grzeje słabo także bez AC', h: '<p>To nie wygląda na wpływ AC. Szukaj w przepływie płynu przez nagrzewnicę: powietrze, zator, moduł termostatu.</p>' };
    if (a - b < 8) return { t: 'Ogrzewanie działa także z AC', h: '<p>Różnica jest mała. Temat można zamknąć, jeśli wynik się powtarza.</p>' };
    const hose = ['h1', 'h2'].map(k => T[k + '0'] != null && T[k + '1'] != null ? T[k + '0'] - T[k + '1'] : null).filter(x => x != null), F = flap(), P = [];
    let t = '';
    if (hose.some(x => x >= 12)) { t = 'Po włączeniu AC stygnie wąż nagrzewnicy'; P.push('Szukaj w dopływie płynu: moduł termostatu, zawór albo pompa. Klapa schodzi na drugi plan.'); }
    if (T.k110 != null && T.k111 != null && T.k111 - T.k110 >= 5) { t = t || 'Climatronic sam dodaje zimnego powietrza'; P.push('Kanał 11 rośnie po włączeniu AC, więc polecenie wychodzi ze sterowania: panel albo czujnik.'); }
    else if (T.k260 != null && T.k261 != null && Math.abs(T.k261 - T.k260) >= 5) { t = t || 'Klapa odchodzi od ciepła'; P.push(T.k110 != null && T.k111 != null ? 'Kanał 26 się zmienia, a 11 nie: klapa albo silniczek V68 nie trzyma pozycji.' : 'Kanał 26 się zmienia. Uzupełnij kanał 11, żeby odróżnić sterowanie od silniczka.'); }
    if (F && F.moved.length) { t = t || 'Klapa prawdopodobnie odchodzi od ciepła'; P.push(`Po włączeniu AC zmienił się odczyt, który zachowuje się jak położenie klapy: ${F.moved.slice(0, 3).map(r => `${r.k} (${n(100 * r.pos)} % drogi do ciepła)`).join(', ')}. Czy to polecenie, czy skutek, ustalę z logu.`); }
    else if (F && F.fast.length) P.push(`${F.fast.length} odczytów reaguje na pokrętło jak klapa i żaden nie zmienił się po włączeniu AC. Jeśli jest wśród nich położenie klapy, stoi ona na ciepło.`);
    else if (F) P.push('Żaden odczyt nie zachował się jak klapa. Użyj szerszego szukania albo ukrytego menu.');
    if (hose.length && hose.every(x => x < 12)) P.push('Węże prawie się nie zmieniły, więc gorący płyn dopływa.');
    else if (!hose.length) P.push('Brakuje temperatury węży z AC i bez. Bez niej nie wykluczę dopływu płynu.');
    return { t: t || 'AC wyraźnie osłabia grzanie, przyczyna jeszcze nieznana', h: P.map(x => `<p>${x}</p>`).join('') + '<p class="small muted">Progi oceny są orientacyjne. Nie zamawiaj części na podstawie jednego pomiaru.</p>' };
  }
  const strip = h => h.replace(/<\/p>/g, '\n').replace(/<[^>]+>/g, '').trim();
  function sheet() {
    const T = S.t, r = ROD.find(x => x[0] === S.rod), c = k => `${n(T[k + '0'])} / ${n(T[k + '1'])}`;
    return ['SEAT Ibiza Cupra 2016, 1.8 TFSI (Simos18), Climatronic 6P0907044B', '',
      `OGRZEWANIE: na HI i max nawiewie, bez obiegu wewnętrznego. Bez AC / z AC: kratka ${c('v')} °C, węże ${c('h1')} i ${c('h2')} °C.`,
      'Proszę porównać zadane i rzeczywiste położenie klapy temperatury V68 z AC i bez, potem zrobić ustawienie podstawowe klap w module 08.', '',
      `WASTEGATE: P2563 wraca przy uruchamianiu i gaszeniu silnika. Cięgno sprawdzone ręką: ${r ? r[1].toLowerCase() : 'nie sprawdzono'}.`,
      'Proszę najpierw sprawdzić, czy cięgno chodzi lekko, potem wtyczkę i przewody, a dopiero na końcu siłownik.'].join('\n');
  }
  function later() { clearTimeout(repT); repT = setTimeout(report, 4000); }
  function report() {
    const F = flap(), V = verdict(), hx = b => b ? b.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join('') : '', D = [...new Set([S.L, S.E, S.H, S.X].flatMap(s => s ? Object.keys(s.m) : []))].sort((a, b) => a - b);
    const L = ['== Wynik ==', V.t, strip(V.h), '', sheet(), '', '== Pomiary (bez AC; z AC) ==', ...[...ROWS.map(r => [r[0], r[1]]), ...MENU].map(([k, l]) => `${l};${n(S.t[k + '0'], 1)};${n(S.t[k + '1'], 1)}`), `Płyn silnika;${n(S.ectH)};${n(S.ectX)}`];
    if (F) L.push('', '== Odczyty reagujące na LO/HI: LO; HI; HI z AC; część drogi do ciepła; rodzaj ==', ...[...F.fast, ...F.slow].map(r => `${r.k};${r.l};${r.h};${r.x};${r.pos.toFixed(2).replace('.', ',')};${r.fast ? 'szybki (klapa albo nastawa)' : 'wolny (temperatura)'}`));
    if (D.length) L.push('', '== Climatronic surowo: DID; LO; HI po 15 s; HI po 3 min; HI z AC ==', ...D.map(d => [(+d).toString(16).toUpperCase().padStart(4, '0'), ...[S.L, S.E, S.H, S.X].map(s => hx(s && s.m[d]))].join(';')));
    api.saveLog('test-plan', `Plan: ${V.t}`, L.join('\n'), { id: `${S.id}-plan`, quiet: true });
  }

  /* ---------- ekran ---------- */
  const B = (k, l, main, dis) => `<button type="button" class="btn${main ? ' primary' : ''}" data-pl="${k}"${dis ? ' disabled' : ''}>${l}</button>`;
  const C = (k, l) => `<li><label><input type="checkbox" data-plc="${k}"${S.chk[k] ? ' checked' : ''}><span>${l}</span></label></li>`;
  const I = (k, l) => `<input type="number" inputmode="decimal" step="any" data-plt="${k}" value="${S.t[k] ?? ''}" aria-label="${esc(l)}">`;
  const tbl = R => `<table class="pl-t"><thead><tr><th>Pomiar</th><th>Bez AC</th><th>Z AC</th></tr></thead><tbody>${R.map(([k, l, u, h]) => `<tr><td>${l}${u ? ` [${u}]` : ''}${h ? `<small>${h}</small>` : ''}</td><td>${I(k + '0', l + ', bez AC')}</td><td>${I(k + '1', l + ', z AC')}</td></tr>`).join('')}</tbody></table>`;
  const set = (id, html) => { const h = $(id); if (h && h.dataset.h !== html) { h.innerHTML = html; h.dataset.h = html; } };
  const left = () => { const s = Math.max(0, Math.ceil((job.until - Date.now()) / 1000)); return job.until ? ` · jeszcze ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : ''; };
  function tick() { const e = $('#plTm'); if (e && job) e.textContent = job.txt + left(); }
  function guide() {
    if (job) return `<p class="nx-prog" id="plTm">${esc(job.txt)}</p>${job.what === 'scan' ? '<p class="small muted">Trwa kilka minut, tylko raz. Silnik może pracować na postoju.</p>' : job.what === 'hi' ? '<p>Zostaw HI i AC wyłączone. Pod koniec zmierz kratkę i węże.</p>' : job.what === 'ac' ? '<p>Zostaw HI i AC włączone. Pod koniec zmierz kratkę i węże.</p>' : ''}<div class="actions">${B('stop', 'Przerwij')}</div>`;
    const m = msg ? `<p class="pl-msg">${esc(msg)}</p>` : '', c = api.connInfo();
    if (c) return `${m}<h3>${c.t}</h3>${c.h}${c.b ? `<div class="actions">${c.b}</div>` : ''}`;
    if (api.brand() !== 'vag') return '<p>Ten pomiar działa tylko w Seacie.</p>';
    const f = api.clima.found.filter(x => x.b.length <= 8).length;
    if (!f) return `${m}<h3>Najpierw znajdź odczyty Climatronica</h3><p>Aplikacja sprawdzi, co moduł klimatyzacji podaje. Niczego nie przestawia.</p><div class="actions">${B('scan', 'Znajdź odczyty', true)}${msg ? B('wide', 'Szukaj szerzej (ok. 20 min)') : ''}</div>`;
    if (!S.L) return `${m}<h3>Ustaw LO</h3><p>Nawiew na max, AC wyłączone, obieg wewnętrzny wyłączony, pokrętło temperatury na <b>LO</b>.</p><div class="actions">${B('lo', 'Ustawiłem LO', true)}</div>`;
    if (!S.H) return `${m}<h3>Ustaw HI</h3><p>Zmień tylko temperaturę na <b>HI</b> i od razu kliknij.</p><div class="actions">${B('hi', 'Ustawiłem HI', true)}${B('again', 'Od początku')}</div>`;
    if (!S.X) return `${m}<h3>Włącz AC</h3><p>Najpierw wpisz pomiary <b>bez AC</b> w tabelę niżej. Potem włącz AC, resztę zostaw i kliknij.</p><div class="actions">${B('ac', 'Włączyłem AC', true)}${B('again', 'Od początku')}</div>`;
    const F = flap(); return `${m}<h3>Odczyty zebrane</h3><p>Wpisz pomiary <b>z AC</b> w tabelę. Wynik jest w kroku 3.</p><div class="actions">${B('again', 'Powtórz pomiar')}${F && !F.fast.length && !S.wide ? B('wide', 'Szukaj szerzej (ok. 20 min)') : ''}</div>`;
  }
  function ui() {
    if (!$('#planPanel') || !api.visible()) return;
    set('#plRod', S.rod ? `<p><b>${ROD.find(r => r[0] === S.rod)[1]}.</b> ${ROD.find(r => r[0] === S.rod)[2]}</p><div class="actions">${B('rod:', 'Zmień wynik')}</div>` : `<p><b>Co czujesz?</b></p><div class="actions">${ROD.map(r => B('rod:' + r[0], r[1])).join('')}</div>`);
    if (job && $('#plTm')) tick(); else set('#plGuide', guide());
    const V = verdict(); set('#plRes', `<p class="pl-v">${V.t}</p>${V.h}`);
    $('#plS1').classList.toggle('ok', !!S.rod); $('#plS2').classList.toggle('ok', S.t.v0 != null && S.t.v1 != null);
    if (job && !timer) timer = setInterval(() => { if (!job) { clearInterval(timer); timer = null; } else tick(); }, 500);
  }
  function render() {
    const h = $('#planPanel'); if (!h) return;
    h.innerHTML = `
      <section class="card pl" id="plS1"><h2><i>1</i>Rano, zimny silnik: cięgno wastegate</h2>
        <p>Po nocy, przed pierwszym uruchomieniem. Zapłon wyłączony od co najmniej 10 minut, kluczyk schowany. Ok. 15 minut, bez adaptera.</p>
        <ul class="pl-c">${C('a', 'Sprawdź poziom płynu chłodniczego: między MIN i MAX. Korek odkręcaj tylko na zimnym silniku.')}${C('b', 'Zdejmij osłonę silnika. Znajdź przy turbinie siłownik z wtyczką i krótkie cięgno. Zrób zdjęcie.')}${C('c', 'Chwyć cięgno przy ramieniu klapy, lekko obróć wokół osi i porusz na boki. Niczego nie wyginaj i nie odkręcaj nakrętki.')}${C('d', 'Obejrzyj przegub (rdza), wtyczkę (olej, zielony nalot, cofnięty pin) i przewody.')}</ul>
        <div id="plRod"></div></section>
      <section class="card pl" id="plS2"><h2><i>2</i>Ciepły silnik: ogrzewanie bez AC i z AC</h2>
        <p>Po 15–20 minutach jazdy. Postój na zewnątrz, nie w garażu, silnik pracuje, hamulec ręczny zaciągnięty. Uważaj na wentylator, paski i gorące części.</p>
        <div class="pl-g" id="plGuide" aria-live="polite"></div>
        ${tbl(ROWS)}
        <details class="pl-d"><summary>Ukryte menu Climatronica, gdy aplikacja nie znajdzie klapy</summary>
          <p>Na HI i max nawiewie wciśnij naraz <b>nawiew na nogi + nawiew na środek + AC</b>. Kanały zmieniasz przyciskami temperatury. Wychodzisz, wyłączając zapłon. Po wejściu sprawdź diodę AC, bo skrót może ją przełączyć. Nie w każdym aucie działa.</p>${tbl(MENU)}</details></section>
      <section class="card pl" id="plS3"><h2><i>3</i>Wynik</h2><div id="plRes" aria-live="polite"></div>
        <div class="actions">${B('copy', 'Kopiuj kartkę dla warsztatu')}${B('reset', 'Zacznij plan od nowa')}</div></section>
      <section class="card pl"><h2>Pamiętaj</h2><ul class="nx-ol">
        <li><b>Zapali się EPC:</b> zatrzymaj się bezpiecznie i zeskanuj błędy, zanim zgasisz silnik.</li>
        <li><b>Miga kontrolka silnika, silnik mocno szarpie albo nie reaguje na gaz:</b> przerwij jazdę.</li>
        <li><b>Nie wymieniaj na próbę</b> termostatu, nagrzewnicy, pompy ani siłownika turbo. Nie kasuj błędów przed krokiem 1.</li>
        <li><b>Do szybkiego grzania</b> wyłączaj AC. Włączaj je, gdy parują szyby.</li></ul></section>`;
    ui();
  }
  document.addEventListener('click', ev => {
    const b = ev.target.closest && ev.target.closest('#planPanel [data-pl]'); if (!b) return; const k = b.dataset.pl;
    if (k !== 'reset' && ask) { ask = false; const r = $('[data-pl=reset]'); if (r) r.textContent = 'Zacznij plan od nowa'; }
    if (k === 'scan') scan(false); else if (k === 'wide') scan(true); else if (k === 'lo') lo(); else if (k === 'hi') hi(); else if (k === 'ac') ac();
    else if (k === 'stop') { if (job) { job.stop = true; if (job.what === 'scan') api.clima.stopReq = true; } }
    else if (k === 'again') { S.L = S.E = S.H = S.X = null; msg = ''; save(); ui(); }
    else if (k.startsWith('rod:')) { S.rod = k.slice(4) || null; save(); if (S.rod) { api.rod(S.rod); later(); } ui(); }
    else if (k === 'copy') navigator.clipboard.writeText(sheet()).then(() => { b.textContent = 'Skopiowano'; }, () => { b.textContent = 'Nie udało się skopiować'; }).then(() => setTimeout(() => { b.textContent = 'Kopiuj kartkę dla warsztatu'; }, 1800));
    else if (k === 'reset') { if (!ask) { ask = true; b.textContent = 'Na pewno? Kliknij jeszcze raz'; return; } ask = false; if (job) job.stop = true; clearTimeout(repT); S = blank(); msg = ''; save(); render(); }
  });
  document.addEventListener('change', ev => { const k = ev.target.dataset && ev.target.dataset.plc; if (k) { S.chk[k] = ev.target.checked; save(); } });
  document.addEventListener('input', ev => {
    const k = ev.target.dataset && ev.target.dataset.plt; if (!k) return; const x = parseFloat(String(ev.target.value).replace(',', '.'));
    if (isFinite(x)) S.t[k] = x; else delete S.t[k]; save(); ui(); if (S.t.v0 != null || S.t.v1 != null) later();
  });
  return { render, ui, busy: () => !!job };
}
