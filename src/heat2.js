/* ===== Ogrzewanie na pierwszej zakładce: znajdź czujnik 2 płynu (za chłodnicą), nagraj rozgrzewanie, zmierz nawiew =====
   Numeru odczytu nie ma w otwartych źródłach. Najpierw pytamy o standardowy PID 67 (płyn, czujnik 1 i 2), potem przeszukujemy sterownik
   na ZIMNYM silniku: każdy odczyt bliski temperatury płynu zostaje kandydatem. Właściwy po uruchomieniu długo zostaje zimny i rośnie
   dopiero po otwarciu obiegu przez chłodnicę. Wynik to wniosek z danych, nie z dokumentacji. Tylko odczyt. */
const s16 = b => { const x = b[0] * 256 + b[1]; return x > 32767 ? x - 65536 : x; };
const C2DEC = [
  [1, b => b[0] - 40, 'bajt − 40'], [1, b => b[0] * 0.75 - 48, 'bajt × 0,75 − 48'], [2, b => (b[0] * 256 + b[1] - 2731.4) / 10, 'kelwiny ÷ 10'],
  [2, b => s16(b) / 128, '÷ 128'], [2, b => s16(b) / 10, '÷ 10'], [2, b => s16(b) / 100, '÷ 100'], [2, b => s16(b) * 0.005859375 + 144, 'jak przy turbo'],
  [3, b => b[0] & 2 ? b[2] - 40 : null, 'PID 67 przez UDS'], [3, b => b[0] & 2 ? b[2] - 40 : null, 'PID 67']
];
/* Kandydat = numer + sposób przeliczenia × 65536. Stare zapisy (sam numer) znaczą „bajt − 40”. */
const c2Value = (id, b) => { const d = C2DEC[id >> 16]; return d && b && b.length === d[0] ? d[1](b) : null; };
const c2Name = id => (id >> 16) === 8 ? 'PID 67' : '0x' + (id & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');

function createHeat2(api) {
  const $ = s => document.querySelector(s), { esc } = api;
  const COLD = 40, SOAK = 12, OIL = 2 * 65536 + 0x202F, KNOWN = new Set(SIMOS18_DIDS.map(d => d.did ?? d[0]));   // znane odczyty (ciśnienia, dolot, olej, płyn 1) nie są kandydatami
  const BASE = [[0xF467, 0xF467], [0x1000, 0x13FF], [0x2000, 0x21FF]], WIDE = [[0x1400, 0x1FFF], [0x2200, 0x2FFF], [0x3900, 0x3FFF], [0x4300, 0x43FF]];
  const n = (v, d = 0) => v == null || !isFinite(v) ? '—' : api.fmtNum(v, d);
  const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
  const blank = () => ({ v: 2, phase: 'find', cands: [], dids: [], cold: null, best: null, res: null, vent: {}, at: null });
  let S = blank(); try { const x = JSON.parse(api.store.get('heat2', '')); if (x && x.v === 2) S = { ...blank(), ...x }; else if (x) api.choose(null); /* 30.12: pierwsza wersja uznała skaczący odczyt za czujnik 2 */ } catch (e) {}
  /* Po krótkim postoju silnik jest ciepły, a chłodnica już nie, więc oba czujniki nie pokazują tego samego. */
  const soaked = v => v.coolant <= COLD && (v.ambient == null ? v.coolant <= 25 : v.coolant - v.ambient <= SOAK);
  const save = () => api.store.set('heat2', JSON.stringify(S));
  let scan = null, msg = '', smp = [], snaps = [], hex0 = {}, snap = null, t0 = 0, last = 0, lastSave = 0, miss = 0, busy = false;

  /* ---------- szukanie ---------- */
  async function find(wide) {
    const e = api.elm(); if (!e || scan) return;
    const v = api.vals(), ref = v.coolant; if (ref == null) { msg = 'Nie mam jeszcze temperatury płynu. Poczekaj kilka sekund.'; return ui(true); }
    scan = { p: 0, f: 0 }; msg = ''; const resume = api.pause(), found = []; let err = '';
    ui(true);
    try {
      if (!wide) {
        const r = await e.op(async () => { await e.select(api.mod.tx, api.mod.rx); return e.request('0167', { attempts: 2 }); });
        const b = !r.err && /^4167/.test(r.data) ? r.data.slice(4).match(/../g).map(x => parseInt(x, 16)).slice(0, 3) : null;
        api.logLine('— PID 67 (płyn, czujnik 1 i 2): ' + (b ? b.join(' ') : r.err || r.data));
        const t = b && c2Value(8 * 65536 + 0xF467, b);
        if (t != null && t > -40) { S.cands = [8 * 65536 + 0xF467]; S.dids = []; }
      }
      if (wide || !S.cands.some(c => c >> 16 === 8)) await e.op(() => e.scanDidsFast(api.mod, wide ? WIDE : BASE, { single: true, stop: () => e !== api.elm() || scan.stop, onProgress: (d, i, tot) => { scan.p = i / tot; scan.f = found.length; ui(true); }, onFound: f => found.push(f) }));
    } catch (x) { err = x.message || String(x); }
    const cut = scan.stop; scan = null; resume(); if (e !== api.elm()) { msg = 'Połączenie przerwane. Zacznij szukanie jeszcze raz.'; return ui(true); }
    for (const f of found) { hex0[f.did] = f.bytes.map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase(); if (f.bytes.length <= 4 && !S.dids.includes(f.did)) S.dids.push(f.did); }
    const tol = 6; let add = [];
    for (const f of found) if (!KNOWN.has(f.did)) C2DEC.forEach((d, i) => { const id = i * 65536 + f.did; if (i === 8 || f.did === 0xF467 && i !== 7) return; const t = c2Value(id, f.bytes); if (t != null && Math.abs(t - ref) <= tol) add.push([id, Math.abs(t - ref)]); });
    add = add.sort((a, b) => a[1] - b[1]).map(x => x[0]); S.cands = [...new Set([...S.cands, ...add])].slice(0, 45);
    S.cold = ref; S.at = Date.now();
    if (!S.cands.length) msg = err ? `Szukanie przerwane: ${err}.` : cut ? 'Szukanie zatrzymane.' : 'Nie znalazłem odczytu bliskiego temperatury płynu. Spróbuj szerszego szukania.';
    else { S.phase = 'warm'; smp = []; snaps = []; if (err) msg = `Szukanie skończyło się wcześniej (${err}), ale mam kandydatów.`; }
    api.logLine(`— czujnik 2: ${found.length} odczytów, ${S.cands.length} kandydatów przy płynie ${ref} °C`);
    save(); report('szukanie'); ui(true);
  }

  /* ---------- nagrywanie rozgrzewania (z pętli odczytu) ---------- */
  async function sample(e, live) {
    if (S.phase !== 'warm' || !S.cands.length || busy || api.brand() !== 'vag') return;
    if (!live) { if (++miss > 8 && smp.length && dur() >= 8) finish(); return; }
    miss = 0; const v = api.vals(), now = Date.now(); if ((v.rpm ?? 0) < 400 && !smp.length) return;
    busy = true;
    try {
      if (!smp.length) t0 = now;
      if (now - last >= 5000) {
        last = now; const m = await api.readC2(e, [...S.cands, OIL]);
        smp.push({ t: (now - t0) / 60000, ect: v.coolant, amb: v.ambient, rpm: v.rpm, v: v.speed, oil: v.oil ?? m[OIL], c: m });
        const top = Math.max(...smp.map(x => x.ect ?? -99));
        if (now - lastSave > 120000) { lastSave = now; report('rozgrzewanie'); }
        /* Migawki wszystkich znalezionych numerów: gdy automat nie wskaże czujnika, da się go znaleźć później z logu. */
        const th = [40, 60, 80, 92][snaps.length]; if (!snap && th != null && v.coolant >= th && S.dids.length) snap = { ect: v.coolant, i: 0, d: {} };
        if (top >= 88 && dur() >= 15 && !snap) finish();
      }
      if (snap && S.phase === 'warm') { const g = S.dids.slice(snap.i, snap.i + 10); snap.i += 10; for (const d of g) { const b = await e.op(() => e.readDidsRaw(api.mod, [d])); if (b[d]) snap.d[d] = b[d].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase(); } if (snap.i >= S.dids.length) { snaps.push(snap); snap = null; } }
    } catch (x) { api.logLine('! czujnik 2: ' + (x.message || x)); } finally { busy = false; }
  }
  const dur = () => smp.length ? smp[smp.length - 1].t : 0;

  /* ---------- ocena ---------- */
  function rate(id) {
    const P = smp.filter(x => x.c[id] != null && x.ect != null); if (P.length < 12) return null;
    const c = P.map(x => x.c[id]), c0 = med(c.slice(0, 3)), e0 = med(P.slice(0, 3).map(x => x.ect)), eM = Math.max(...P.map(x => x.ect)), cM = Math.max(...c), cm = Math.min(...c);
    const r = { id, c0, e0, eM, cM, frac: null, at: null, kind: 'inny' };
    if (eM - e0 < 35) { r.kind = 'krótko'; return r; }
    const k = P.find(x => x.ect >= Math.max(65, e0 + 35)); if (k) { r.at = k.c[id]; r.frac = (k.c[id] - c0) / (k.ect - e0); }
    const gap = P.reduce((a, x) => a + Math.abs(x.c[id] - x.ect), 0) / P.length;
    r.score = (cM - c0) / (eM - e0) - (r.frac ?? 1);
    /* Płyn nie zmienia się o kilka stopni tam i z powrotem co 5 s. Skaczący odczyt to nie temperatura płynu. */
    const steps = c.slice(1).map((x, i) => Math.abs(x - c[i])).sort((a, b) => a - b); r.step = steps[Math.floor(steps.length * 0.8)];
    const O = P.filter(x => x.oil != null), og = O.length > 8 ? O.reduce((a, x) => a + Math.abs(x.c[id] - x.oil), 0) / O.length : 99;
    if (r.step > 4) r.kind = 'skacze'; else if (og < 4) r.kind = 'olej'; else if (gap < 2) r.kind = 'kopia'; else if (cM - cm < 4) r.kind = 'stały'; else if (cM > 125 || cm < -30) r.kind = 'inny';
    else if (r.frac != null && r.frac < 0.45 && cM - c0 >= 12 && cM <= eM + 4 && r.score > 0.15) r.kind = (id >> 16) === 5 || (id >> 16) === 6 ? 'możliwy' : 'pasuje';   // ÷ 100 i skala turbo to nietypowe zapisy temperatury płynu
    return r;
  }
  function assess() { return S.cands.map(rate).filter(Boolean).sort((a, b) => (b.kind === 'pasuje') - (a.kind === 'pasuje') || (b.score ?? -9) - (a.score ?? -9)); }
  function finish() {
    if (snap) { snaps.push(snap); snap = null; }
    const R = assess(), direct = R.find(r => r.id >> 16 >= 7), b = direct || R.find(r => r.kind === 'pasuje') || null;
    S.best = b ? b.id : null; S.res = b || (R[0] ? { ...R[0], none: true } : { none: true, kind: 'krótko' }); S.res.min = dur(); S.phase = 'vent'; if (b) api.choose(b.id); save(); report('wynik'); ui(true);
  }
  function verdict() {
    const r = S.res; if (!r) return '';
    if (r.kind === 'krótko') return 'Za krótka jazda: silnik nie zdążył się rozgrzać. Powtórz test na zimnym silniku.';
    if (r.none) return 'Automat nie wskazał czujnika 2. Wszystkie odczyty są w logu, więc napisz do mnie „nowe logi”, a znajdę go ręcznie.';
    const base = `${c2Name(r.id)}: na zimno ${n(r.c0)} °C, przy silniku ok. 65 °C miał ${n(r.at)} °C, najwyżej ${n(r.cM)} °C.`;
    if (r.kind === 'kopia') return `${base} Pokazuje to samo co czujnik 1, więc nie jest to osobny pomiar.`;
    if (r.kind === 'stały') return `${base} Stoi w miejscu: obieg przez chłodnicę się nie otworzył albo czujnik nie działa. Powtórz przy dłuższej jeździe.`;
    return r.frac != null && r.frac < 0.45 ? `${base} Rośnie z opóźnieniem, tak jak powinien. Czujnik działa, a termostat nie przepuszcza od startu.` : `${base} Rośnie od startu razem z silnikiem: termostat może przepuszczać za wcześnie.`;
  }
  /* Progi nawiewu są orientacyjne, nie z danych SEAT-a. */
  function vent() {
    const v = S.vent, I = [v.l, v.s, v.p].filter(x => x != null); if (I.length < 2) return '';
    const lo = Math.min(...I), hi = Math.max(...I), out = [];
    if (v.lo != null && v.s != null && v.s - v.lo < 10) out.push('LO i HI dają prawie to samo: podejrzana klapa temperatury.');
    if (hi - lo > 10) out.push(`Między kratkami jest ${n(hi - lo)} °C różnicy: częściowo zatkana nagrzewnica albo powietrze w układzie.`);
    if (v.r != null && v.s != null && v.r - v.s >= 8) out.push('Przy 2000 obr/min wyraźnie cieplej: słaby przepływ, powietrze w układzie albo mało płynu.');
    if (!out.length) out.push(lo >= 50 ? 'Nawiew grzeje prawidłowo.' : 'Letnio wszędzie, bez zmiany: zatkana nagrzewnica albo klapa nie dochodzi do końca.');
    return out.join(' ');
  }
  function report(what) {
    const c = S.cands, L = [`== Czujnik 2 płynu (za chłodnicą): ${what} ==`, `Kandydaci (${c.length}) przy płynie ${n(S.cold)} °C: ${c.map(i => `${c2Name(i)} (${C2DEC[i >> 16][2]})`).join(', ') || 'brak'}`];
    if (S.res) L.push('Wynik: ' + verdict()); const R = assess();
    if (R.length) L.push('', 'numer;ocena;start;przy 65;maks.;udział', ...R.map(r => [c2Name(r.id) + ' ' + C2DEC[r.id >> 16][2], r.kind, n(r.c0, 1), n(r.at, 1), n(r.cM, 1), n(r.frac, 2)].join(';')));
    if (Object.keys(S.vent).length) L.push('', `Nawiew: lewa ${n(S.vent.l)}, środek ${n(S.vent.s)}, prawa ${n(S.vent.p)}, środek przy 2000 obr/min ${n(S.vent.r)}, LO ${n(S.vent.lo)} °C. ${vent()}`);
    if (smp.length) L.push('', '== Próbki ==', ['czas [min]', 'płyn [°C]', 'otoczenie [°C]', 'obroty', 'prędkość', ...c.map(i => c2Name(i) + '/' + (i >> 16))].join(';'), ...smp.map(x => [x.t.toFixed(2), x.ect, x.amb, x.rpm, x.v, ...c.map(i => x.c[i] == null ? '' : +x.c[i].toFixed(1))].map(y => y == null ? '' : String(y).replace('.', ',')).join(';')));
    const D = S.dids.filter(d => hex0[d]); if (D.length) L.push('', '== Surowe odczyty ==', ['numer', 'zimny', ...snaps.map(s => 'płyn ' + s.ect)].join(';'), ...D.map(d => [d.toString(16).toUpperCase().padStart(4, '0'), hex0[d], ...snaps.map(s => s.d[d] || '')].join(';')));
    api.saveLog('test-ogrzewanie', `Czujnik 2 płynu: ${what}`, L.join('\n'), { id: `${S.at || t0}-czujnik2`, quiet: true });
  }

  /* ---------- ekran ---------- */
  const B = (id, label, main) => `<button type="button" class="btn${main ? ' primary' : ''}" data-h2="${id}">${label}</button>`;
  const ol = L => `<ol class="nx-ol">${L.map(x => `<li>${x}</li>`).join('')}</ol>`;
  function step() {
    const c = api.conn(), v = c.on ? api.vals() : {}, run = (v.rpm ?? 0) >= 400, m = msg ? `<p class="nx-prog">${esc(msg)}</p>` : '';
    if (S.phase === 'vent') {
      const F = [['l', 'Lewa kratka'], ['s', 'Środek'], ['p', 'Prawa kratka'], ['r', 'Środek przy 2000 obr/min'], ['lo', 'Środek na LO']];
      return { i: 3, k: 'vent', t: S.best != null ? 'Czujnik 2 znaleziony. Teraz nawiew' : 'Teraz zmierz nawiew', h: `<p>${esc(verdict())}</p>${ol(['Silnik ciepły (ok. 90 °C), postój, HI, AC wyłączone, dmuchawa w połowie. Odczekaj 3 minuty.', 'Włóż termometr do lewej, środkowej i prawej kratki. Wpisz wyniki.', 'Potem 2 minuty przy 2000 obr/min i na końcu minuta na LO.'])}<div class="h2-f">${F.map(([k, l]) => `<label>${l}<input type="number" inputmode="decimal" data-h2v="${k}" value="${S.vent[k] ?? ''}" placeholder="°C"></label>`).join('')}</div><p id="h2Vent"><b>${esc(vent())}</b></p>`, b: B('reset', 'Zacznij od nowa') };
    }
    if (!c.on) return S.phase === 'warm' ? { i: 2, t: 'Połącz ponownie i jedź dalej', h: '<p>Kandydaci są zapamiętani. Nagrywanie ruszy samo, gdy silnik pracuje.</p>', b: B('conn', 'Połącz', true) + B('reset', 'Zacznij od nowa') }
      : { i: 0, t: 'Znajdź drugi czujnik temperatury', h: ol(['Silnik zimny, najlepiej po nocy. Adapter w gnieździe OBD.', '<b>Sam zapłon, bez uruchamiania silnika.</b>', 'Aplikacja połączy się sama. Jeśli nie, kliknij Połącz.']), b: c.serial ? B('conn', 'Połącz', true) : B('bridge', 'Inne urządzenie', true) };
    if (scan) return { i: 1, t: 'Szukam czujnika 2…', h: `<p>Zostaw zapłon włączony, silnika nie uruchamiaj.</p><div class="h2-bar"><i style="width:${Math.round(scan.p * 100)}%"></i></div><p class="nx-prog">${Math.round(scan.p * 100)} % · odczytów: ${scan.f}</p>`, b: B('stop', 'Zatrzymaj') };
    if (S.phase === 'find') {
      if (v.coolant == null) return { i: 1, t: 'Czekam na temperaturę płynu', h: `${m}<p>Włącz zapłon.</p>`, b: '' };
      if (run || !soaked(v)) return { i: 1, t: run ? 'Zgaś silnik i poczekaj, aż wystygnie' : 'Silnik jest za ciepły na szukanie', h: `<p>Płyn ma ${n(v.coolant)} °C${v.ambient != null ? `, na zewnątrz jest ${n(v.ambient)} °C` : ''}. Szukam po nocy, gdy różnica nie przekracza ${SOAK} °C: tylko wtedy oba czujniki pokazują to samo. Nawiew możesz zmierzyć już teraz.</p>`, b: B('vent', 'Zmierz nawiew', true) };
      return { i: 1, t: 'Gotowe do szukania', h: `${m}<p>Płyn ma ${n(v.coolant)} °C. Szukanie potrwa ok. 3 minuty przy samym zapłonie.</p>`, b: B('find', 'Znajdź czujnik 2', true) + (msg ? B('wide', 'Szukaj szerzej (ok. 12 min)') : '') };
    }
    if (!smp.length) return { i: 2, t: 'Uruchom silnik i jedź 15–20 minut', h: `${m}<p>Mam ${S.cands.length === 1 ? '1 kandydata' : S.cands.length + ' kandydatów'}. Test nagrzewania ruszy sam po uruchomieniu silnika. Nie zamykaj laptopa i nie obsługuj go w trasie.</p>`, b: B('wide', 'Szukaj szerzej (ok. 12 min)') + B('reset', 'Od nowa') };
    const x = smp[smp.length - 1], b = assess().find(r => r.kind === 'pasuje');
    return { i: 2, t: 'Nagrywam rozgrzewanie', h: `<p>${n(dur())} min · czujnik 1: <b>${n(x.ect)} °C</b>${b ? ` · najlepszy kandydat ${c2Name(b.id)}: <b>${n(x.c[b.id])} °C</b>` : ''}</p><p class="muted small">Skończy się samo po 15 minutach, gdy silnik ma ponad 88 °C, albo gdy wyłączysz zapłon.</p>`, b: B('end', 'Zakończ i oceń', dur() >= 12) };
  }
  const set = (id, html) => { const h = $(id); if (h && h.dataset.h !== html) { h.innerHTML = html; h.dataset.h = html; } };
  let tUi = 0;
  function ui(force) {
    if (!api.visible() || !$('#h2Now')) return; if (!force && smp.length && Date.now() - tUi < 1000 && $('#h2Now').dataset.h) return; tUi = Date.now();
    if (!force && document.activeElement && document.activeElement.dataset && document.activeElement.dataset.h2v) return;
    const c = api.conn(), s = !scan && S.phase !== 'vent' && (c.connecting || !c.on && (c.fail || c.auto)) && api.connStep() || step(), i = s.i ?? 0;
    set('#h2Steps', ['Połącz', 'Znajdź czujnik 2', 'Rozgrzewanie', 'Nawiew'].map((t, k) => `<li class="${k === i ? 'now' : k < i ? 'ok' : ''}"${k === i ? ' aria-current="step"' : ''}>${t}</li>`).join(''));
    set('#h2Now', `<h2>${s.t}</h2>${s.h}${s.b ? `<div class="actions">${s.b}</div>` : ''}`);
  }
  const html = () => '<ol id="h2Steps" class="h2-steps"></ol><div class="card nx-now" id="h2Now" aria-live="polite"></div>';
  document.addEventListener('click', ev => {
    const b = ev.target.closest && ev.target.closest('#nextPanel [data-h2]'); if (!b) return; const k = b.dataset.h2;
    if (k === 'conn') api.connect(false); else if (k === 'bridge') api.bridgeDialog(); else if (k === 'find') find(false); else if (k === 'wide') find(true);
    else if (k === 'stop') { if (scan) scan.stop = true; } else if (k === 'end') finish(); else if (k === 'vent') { S.phase = 'vent'; save(); ui(true); }
    else if (k === 'reset') { S = blank(); smp = []; snaps = []; snap = null; hex0 = {}; msg = ''; save(); ui(true); }
  });
  let tv = null;
  document.addEventListener('input', ev => {
    const k = ev.target.dataset && ev.target.dataset.h2v; if (!k) return; const x = parseFloat(String(ev.target.value).replace(',', '.'));
    if (isFinite(x)) S.vent[k] = x; else delete S.vent[k]; save(); $('#h2Vent').innerHTML = `<b>${esc(vent())}</b>`; clearTimeout(tv); tv = setTimeout(() => { if (Object.keys(S.vent).length >= 2) report('nawiew'); }, 4000);
  });
  return { html, ui, sample, active: () => S.phase === 'warm' && !!S.cands.length, scanning: () => !!scan };
}
