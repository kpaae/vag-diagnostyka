/* ===== Następny krok: jedna zakładka, która mówi, co zrobić teraz =====
   Audyt logów 22.11–19.12: P2563 wypada przy włączeniu zapłonu, przy gaszeniu i kilka sekund po otwarciu wastegate pod obciążeniem.
   Logi nie rozstrzygną między mechaniką, czujnikiem, wiązką i sterownikiem, więc następnym krokiem jest warsztat. Aplikacja dokłada
   jeden krótki pomiar przy samym zapłonie i sama wykrywa tryb awaryjny (zadane 5 % przy puszczonym gazie). */
function createNext(api) {
  const $ = s => document.querySelector(s);
  const { esc } = api;
  const KEYS = ['rpm', 'speed', 'pedal', 'coolant', 'ecuV', 'wgU', 'wgUsp', 'wgV', 'wgVl', 'wgDuty'];
  const NEED = 8, STEP = 64 * 5 / 32768;                         // jeden krok przetwornika: 0x40
  const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
  const n = (v, d = 1) => v == null || !isFinite(v) ? '—' : api.fmtNum(v, d);
  const blank = () => ({ v: 2, vin: null, on: [], fb: [], fixed: null });
  let S = blank();
  try { const x = JSON.parse(api.store.get('nextWg', '')); if (x && x.v === 2) S = { ...blank(), ...x }; } catch (e) {}
  const save = () => api.store.set('nextWg', JSON.stringify(S));
  let link = null, seg = null, miss = 0, segN = 0, wasOff = true, asked = 0, ext = false, refused = '', fbT = 0, okT = 0, fb = false, rows = [], t0 = 0, lastRow = 0;

  const keysFor = tab => tab === 'next' || (api.elm() && api.brand() === 'vag') ? KEYS : null;

  /* ---------- pomiar (z pętli odczytu) ---------- */
  async function ask(e) {
    asked++; let r = await e.op(() => e.ureq(api.mod, '223EA8', { attempts: 2 })).catch(() => ({ err: 'błąd' }));
    /* Odmowa w zwykłej sesji: przy stojącym silniku raz próbujemy w sesji rozszerzonej (tylko odczyt), potem wracamy. */
    if (r.err && r.nrc && r.nrc !== '22' && !ext) {
      ext = true;
      r = await e.op(async () => { const s = await e.ureq(api.mod, '1003', { attempts: 1 }); if (s.err) return r; const x = await e.ureq(api.mod, '223EA8', { attempts: 2 }); await e.ureq(api.mod, '1001', { attempts: 1 }); return x.err ? x : { err: 'dostępne tylko w sesji rozszerzonej: ' + x.data, nrc: 'x' }; }).catch(() => r);
    }
    if (!r.err && /^623EA8....$/.test(r.data)) { [0x3EA8, 0x3EAB, 0x3EA9].forEach(api.allow); refused = ''; api.logLine('— napięcie czujnika wastegate: dostępne'); }
    else { api.logLine('— napięcie czujnika wastegate: ' + (r.err || r.data)); if (r.nrc && r.nrc !== '22') refused = r.err; }
  }
  async function sample(e, live) {
    if (link !== e) { link = e; seg = null; miss = 0; wasOff = true; asked = 0; ext = false; refused = ''; fbT = okT = 0; fb = false; rows = []; t0 = Date.now(); }
    if (api.brand() !== 'vag') return;
    const vin = api.vin(); if (vin && S.vin !== vin) { if (S.vin) S = blank(); S.vin = vin; save(); }
    if (!live) { if (++miss >= 3) { wasOff = true; seg = null; fbT = 0; fb = false; } return; }
    miss = 0;
    const v = api.vals(), now = Date.now(), off = v.rpm != null && v.rpm < 50, run = (v.rpm ?? 0) >= 400;
    if (now - lastRow >= 900) { lastRow = now; rows.push([((now - t0) / 1000).toFixed(1), v.rpm, v.speed, v.pedal, v.coolant, v.ecuV, v.wgU, v.wgUsp, v.wgV, v.wgVl, v.wgDuty]); if (rows.length > 7200) rows.shift(); }
    if (run) {
      wasOff = false; seg = null;
      /* Tryb awaryjny: zadane ≤ 6 % przy puszczonym gazie w jeździe. W logach 410 z 410 próbek po nieudanym teście i 4 z 1849 bez niego. */
      if (api.fresh('wgUsp') && v.wgUsp != null && v.pedal != null && v.pedal < 17 && (v.speed ?? 0) > 15) {
        if (v.wgUsp <= 6) { okT = 0; fbT = fbT || now; if (!fb && now - fbT >= 3000) { fb = true; S.fb.push({ at: fbT, ect: v.coolant, v: v.speed }); S.fb = S.fb.slice(-20); save(); api.mark(`tryb awaryjny wastegate: zadane 5 % przy puszczonym gazie, płyn ${n(v.coolant, 0)} °C, ${n(v.speed, 0)} km/h`); report('tryb awaryjny'); } }
        else if (v.wgUsp > 20) { fbT = 0; okT = okT || now; if (fb && now - okT >= 3000) { fb = false; api.mark('koniec trybu awaryjnego wastegate'); } }
      } else { fbT = 0; okT = 0; }
      return;
    }
    if (!off) return;
    /* Pomiar tylko po włączeniu zapłonu (albo połączeniu przy stojącym silniku), nie po zatrzymaniu przez Start-Stop. */
    if (wasOff) { wasOff = false; if (refused) { asked = 0; } seg = { id: `${t0}-${++segN}`, at: now, V: [], L: [], D: [], u: [], ect: v.coolant, raw: null }; }
    if (!seg || seg.rec && now - seg.at > 60000) return;
    if (api.probed() && !api.avail('wgV') && asked < 2 && !(refused && ext && asked)) { await ask(e); return; }
    if (v.coolant != null) seg.ect = v.coolant; if (api.fresh('ecuV') && v.ecuV != null) seg.u.push(v.ecuV);
    if (api.fresh('wgV') && v.wgV != null) { seg.V.push(v.wgV); if (v.wgVl != null) seg.L.push(v.wgVl); if (v.wgDuty != null) seg.D.push(v.wgDuty); }
    if (seg.V.length >= NEED && !seg.raw) {
      seg.raw = {}; for (const d of ['3EAA', '3EA6', '3EA7']) { const r = await e.op(() => e.ureq(api.mod, '22' + d, { attempts: 1 })).catch(() => ({ err: 1 })); if (r.err) break; seg.raw[d] = r.data.slice(6); }
    }
    /* Czekamy, aż sterownik skończy w tym cyklu własny test P2563 (najdłużej 40 s). Bit 0x40 = test jeszcze niewykonany. */
    const p = api.p2(); if (p && p.at >= seg.at - 2500) seg.st = p.st;
    const tested = seg.st != null && !(seg.st & 0x40), ready = seg.V.length >= NEED || refused || !api.avail('wgV') && asked >= 2;
    if (ready && (tested || now - seg.at > 40000)) keep(seg);
  }
  function keep(g) {
    const first = !g.rec, r = { id: g.id, at: g.at, ect: g.ect, u: med(g.u), v: med(g.V), l: med(g.L), d: med(g.D), sp: g.V.length ? Math.max(...g.V) - Math.min(...g.V) : null, raw: g.raw, st: g.st ?? null, no: refused || '' };
    const ch = g.rec && g.rec.st !== r.st; g.rec = r;
    const i = S.on.findIndex(x => x.id === g.id); if (i >= 0) S.on[i] = r; else S.on = [...S.on, r].slice(-12);
    if (first || ch) { save(); report('pomiar przy zapłonie'); }
  }

  /* ---------- wynik i kartka dla warsztatu ---------- */
  const hx = v => v == null ? '—' : '0x' + v.toString(16).toUpperCase().padStart(2, '0');
  const res = r => r.st == null ? 'nie odczytano' : r.st & 0x40 ? 'test się nie wykonał' : r.st & 1 ? 'nie przeszedł' : 'przeszedł';
  const steps = r => r.v == null || r.l == null ? null : Math.round((r.v - r.l) / STEP);
  const dt = t => new Date(t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const CHECK = ['Cięgno i klapa wastegate: luz, zużycie, czy chodzą lekko na zimno i na ciepło.',
    'Wtyczka i przewody siłownika doładowania V465: styki, zasilanie 5 V, masa.',
    'VCDS lub ODIS: położenie IDE00396 względem granic IDE03934 i IDE03935.',
    'Akumulator pod obciążeniem (przy samym zapłonie było 11,7–12,1 V).',
    'Adaptacja IDE04304 i kasowanie błędu dopiero na końcu, po sprawdzeniu mechaniki.'];
  const last = () => S.on[S.on.length - 1] || null;
  const line = r => `${dt(r.at)}: płyn ${n(r.ect, 0)} °C, ${n(r.u, 2)} V, test P2563 ${res(r)} (status ${hx(r.st)})${r.v != null ? `, czujnik ${n(r.v, 3)} V, wyuczone ${n(r.l, 3)} V, różnica ${steps(r)} kroków pomiaru` : r.no ? ', napięcie czujnika: sterownik odmówił' : ''}`;
  function sheet() {
    return ['SEAT Ibiza Cupra 2016, 1.8 TFSI (Simos18), elektryczny wastegate', 'Błąd: P2563 (VAG 14846), czujnik położenia siłownika doładowania. EPC po 1–3 min jazdy, spadek mocy.', '',
      'Kiedy wypada: przy włączeniu zapłonu, przy gaszeniu silnika i kilka sekund po otwarciu wastegate pod obciążeniem. Na zimno i na ciepło.', 'Licznik błędu: 77 (24.11), 104 (30.11), 167 (19.12).', '',
      'Proszę sprawdzić po kolei:', ...CHECK.map((x, i) => `${i + 1}. ${x}`), '',
      'Dodatkowo: 29–30.11 był też P0236. Czujnik przed przepustnicą chwilami zawyżał o 8–13 kPa przy stojącym silniku, potem wracał do normy. Możliwa wspólna masa albo 5 V.',
      ...(S.on.length ? ['', 'Pomiary przy samym zapłonie:', ...S.on.slice(-4).map(line)] : [])].join('\n');
  }
  function report(what) {
    const L = ['== Wastegate: pomiary przy samym zapłonie ==', ...(S.on.length ? S.on.map(r => line(r) + ` · wysterowanie ${n(r.d, 0)}, rozrzut ${n(r.sp, 3)} V${r.raw ? ', surowo ' + Object.entries(r.raw).map(x => x.join('=')).join(' ') : ''}${r.no ? ` (${r.no})` : ''}`) : ['brak']),
      '', '== Tryb awaryjny (zadane 5 % przy puszczonym gazie) ==', ...(S.fb.length ? S.fb.map(f => `${new Date(f.at).toLocaleString('pl-PL')}: płyn ${n(f.ect, 0)} °C, ${n(f.v, 0)} km/h`) : ['nie wykryto']),
      '', 'Skala napięcia (5 V / 32768) i nazwy odczytów są założone. Jeden krok pomiaru to ok. 10 mV.', '', 'czas [s];obroty;prędkość;pedał;płyn;napięcie;wastegate %;zadane %;czujnik V;wyuczone V;wysterowanie',
      ...rows.map(r => r.map(x => x == null ? '' : String(typeof x === 'number' ? +x.toFixed(4) : x).replace('.', ',')).join(';'))];
    api.saveLog('test-wastegate', `Wastegate: ${what}`, L.join('\n'), { id: `${t0}-wastegate`, quiet: true });
  }

  /* ---------- ekran ---------- */
  const B = (id, label, main) => `<button type="button" class="btn${main ? ' primary' : ''}" data-nx="${id}">${label}</button>`;
  const ol = L => `<ol class="nx-ol">${L.map(x => `<li>${x}</li>`).join('')}</ol>`;
  const fixGuide = () => ({ t: 'Adapter milczy: zresetuj łącze', h: ol([
    'Kliknij <b>Wskaż inny port</b> i wybierz <b>cu.V-LINK</b>. Wpisy <b>Bluetooth-Incoming-Port</b>, <b>debug-console</b> i <b>V-LINK</b> bez „cu.” nie zadziałają.',
    'Nadal cisza? Wyjmij adapter na 10 s i włóż przy włączonym zapłonie. Wyłącz Bluetooth w telefonie, który się z nim łączył.',
    'Na Macu wyłącz i włącz Bluetooth, odczekaj 10 s i kliknij <b>Połącz ponownie</b>.',
    'Ostatecznie: Ustawienia systemowe → Bluetooth → V-LINK → <b>Zapomnij</b>, sparuj od nowa (PIN 1234 albo 0000) i wskaż port jeszcze raz.']),
    b: B('pick', 'Wskaż inny port', true) + B('conn', 'Połącz ponownie') });
  function step() {
    const c = api.conn(), v = api.vals(), r = last(), run = (v.rpm ?? 0) >= 400;
    if (c.connecting) return { t: 'Łączę z adapterem…', h: '<p>Może potrwać do 35 sekund. Sprawdzam każdy dozwolony port i zostawiam ten, który odpowie.</p>', b: '' };
    if (!c.on && c.fail && c.fail.kind === 'serial' && c.mac) return fixGuide();
    if (c.on && api.brand() !== 'vag') return { t: 'Ten plan dotyczy tylko Seata', h: '<p>Dla podłączonego auta użyj zakładek Diagnoza i Błędy.</p>', b: B('diag', 'Otwórz Diagnozę') };
    if (c.on && !run && seg && !seg.rec) return { t: 'Nie uruchamiaj silnika przez minutę', h: `<p>Mierzę wastegate przy samym zapłonie i czekam na test P2563 w sterowniku.</p><p class="nx-prog">${api.avail('wgV') ? `Odczyty: ${Math.min(NEED, seg.V.length)} z ${NEED}` : refused ? 'Sterownik nie podaje napięcia czujnika. Czekam na sam test.' : 'Sprawdzam, czy sterownik podaje napięcie czujnika…'}</p>`, b: '' };
    if (S.fixed) {
      const after = S.on.filter(x => x.at > S.fixed && x.st != null && !(x.st & 0x40)), bad = after.filter(x => x.st & 1).length, fbs = S.fb.filter(x => x.at > S.fixed).length;
      return { i: 2, t: bad || fbs ? 'Błąd wrócił po naprawie' : after.length >= 5 ? 'Po naprawie jest dobrze' : 'Sprawdź, czy błąd nie wraca',
        h: bad || fbs ? `<p>P2563 nie przeszedł ${bad}×, tryb awaryjny ${fbs}×. Wróć do warsztatu z tą kartką i logami.</p>` : `<p>Przez kilka dni łącz adapter przed uruchomieniem silnika, włącz zapłon na minutę i jedź normalnie. Udane testy od naprawy: ${after.length} z 5.</p>`,
        b: (c.on ? '' : B('conn', 'Połącz', true)) + (bad || fbs ? B('copy', 'Kopiuj kartkę', true) : '') + B('unfix', 'Cofnij „naprawione”') };
    }
    return { i: 1, t: 'Umów warsztat: kontrola wastegate', h: `<p>Więcej jazd testowych nic nie zmieni. Logi pokazują, kiedy P2563 wypada, ale nie rozróżnią mechaniki, czujnika i wiązki. Poproś o sprawdzenie w tej kolejności:</p>${ol(CHECK)}`,
      b: B('copy', 'Kopiuj kartkę dla warsztatu', true) + B('fixed', 'Już naprawione') };
  }
  const set = (id, html) => { const h = $(id); if (h && h.dataset.h !== html) { h.innerHTML = html; h.dataset.h = html; } };
  function ui() {
    if (!api.visible() || !$('#nxNow')) return;
    const s = step(), c = api.conn(), v = c.on ? api.vals() : {}, p = c.on ? api.p2() : null, r = last(), vag = !c.on || api.brand() === 'vag';
    set('#nxNow', `<h2>${s.t}</h2>${s.h}${s.b ? `<div class="actions">${s.b}</div>` : ''}`);
    /* Przed wizytą: jeden pomiar, bez jazdy. */
    const pre = $('#nxPre'); pre.hidden = !vag || !!S.fixed || c.connecting || c.on && seg && !seg.rec || !c.on && !!c.fail && c.mac;
    if (!pre.hidden) set('#nxPreIn', r && Date.now() - r.at < 6048e5 ? `<p>Pomiar z ${dt(r.at)} jest już na kartce. ${r.st != null && r.st & 0x40 ? 'Sterownik nie wykonał wtedy testu, więc możesz go powtórzyć.' : ''}</p>`
      : `<p>Nieobowiązkowe, bez jazdy. Adapter w gnieździe, <b>sam zapłon, silnik wyłączony</b>.${c.on ? '' : c.serial ? c.mac ? ' Na liście portów wybierz <b>cu.V-LINK</b>.' : '' : c.mac ? ' Otwórz stronę w Chrome lub Edge.' : ' Ta przeglądarka nie obsługuje portu adaptera, użyj drugiego urządzenia.'}</p>${c.on ? '<p class="muted small">Wyłącz zapłon na 10 s i włącz go ponownie, a pomiar ruszy sam.</p>' : `<div class="actions">${c.serial ? B('conn', 'Połącz i zmierz') : B('bridge', 'Inne urządzenie')}</div>`}`);
    const m = (l, x, u) => `<div class="mini"><span>${l}</span><b>${x}</b><small>${u}</small></div>`;
    const live = $('#nxLive'); live.hidden = !c.on || !vag;
    if (!live.hidden) set('#nxLive', m('P2563', !p ? '—' : p.st & 0x40 ? 'czeka' : p.st & 1 ? 'błąd' : 'OK', !p ? '' : p.st & 0x40 ? 'na test' : p.st & 1 ? '' : p.st & 8 ? 'zapisany' : '') + m('Tryb awaryjny', fb ? 'TAK' : 'nie', '') + m('Wastegate / zadane', `${n(v.wgU, 0)} / ${n(v.wgUsp, 0)}`, '%') + m('Czujnik wastegate', n(v.wgV, 3), 'V') + m('Napięcie', n(v.ecuV, 2), 'V') + m('Płyn', n(v.coolant, 0), '°C'));
    $('#nxRes').hidden = !S.on.length && !S.fb.length;
    set('#nxRows', S.on.slice(-6).reverse().map(x => `<tr><td>${dt(x.at)}</td><td>${res(x)}</td><td>${n(x.u, 2)} V</td><td>${n(x.ect, 0)} °C</td><td>${x.v == null ? (x.no ? 'odmowa' : '—') : `${n(x.v, 3)} V`}</td><td>${steps(x) ?? '—'}</td></tr>`).join(''));
    set('#nxFb', S.fb.length ? `Tryb awaryjny w jeździe: ${S.fb.slice(-4).map(f => dt(f.at)).join(', ')}.` : '');
  }
  function render() {
    const h = $('#nextPanel'); if (!h) return;
    h.innerHTML = `
      <div class="card nx-now" id="nxNow" aria-live="polite"></div>
      <div class="card" id="nxPre" hidden><div class="card-h"><h3>Przed wizytą: pomiar, 1 minuta</h3></div><div id="nxPreIn"></div></div>
      <div class="minis" id="nxLive" hidden></div>
      <div class="card" id="nxRes" hidden><div class="card-h"><h3>Zmierzone przy zapłonie</h3><span class="n"><button type="button" class="linkbtn" data-nx="reset">Wyczyść</button></span></div>
        <div class="nx-tw"><table class="freeze"><thead><tr><th>Kiedy</th><th>Test P2563</th><th>Napięcie</th><th>Płyn</th><th>Czujnik</th><th>Kroki od wyuczonej</th></tr></thead><tbody id="nxRows"></tbody></table></div><p class="small muted" id="nxFb" style="margin:0"></p></div>
      <details class="card nx-why"><summary>Skąd ten wniosek</summary>
        <ul>
          <li>Błąd wypada przy włączeniu zapłonu, przy gaszeniu i kilka sekund po otwarciu wastegate pod obciążeniem. Przyczyna nie jest ustalona.</li>
          <li>Wypadał przy płynie 1, 10, ok. 50 i ponad 90 °C, więc porównanie zimny–ciepły niczego nie rozstrzygnie.</li>
          <li>Napięcie samo go nie tłumaczy: przy 11,7 V raz wypadł, a raz nie. W jeździe wypadał przy sprawnym ładowaniu.</li>
          <li>19.12 po starcie wastegate stał na 100 % przez ok. 47 s, choć zadane było 45–84 %. To może być usterka albo normalny tryb zimnego startu.</li>
          <li>Zapis błędu z 21.10 różni się od wyuczonej wartości o jeden krok pomiaru. To nie dowodzi przesunięcia.</li>
          <li>Po nieudanym teście sterownik przechodzi w tryb awaryjny: przy puszczonym gazie żąda 5 % (otwarty). Aplikacja wykrywa go teraz po 3 s.</li>
        </ul></details>`;
    ui();
  }
  document.addEventListener('click', ev => {
    const b = ev.target.closest && ev.target.closest('#nextPanel [data-nx]'); if (!b) return; const k = b.dataset.nx;
    if (k === 'conn') api.connect(false); else if (k === 'pick') api.connect(true); else if (k === 'bridge') api.bridgeDialog(); else if (k === 'diag') api.showTab('diag');
    else if (k === 'fixed') { S.fixed = Date.now(); save(); ui(); } else if (k === 'unfix') { S.fixed = null; save(); ui(); }
    else if (k === 'reset') { S.on = []; S.fb = []; save(); ui(); }
    else if (k === 'copy') navigator.clipboard.writeText(sheet()).then(() => { b.textContent = 'Skopiowano'; setTimeout(() => { b.textContent = 'Kopiuj kartkę dla warsztatu'; }, 1800); }, () => { b.textContent = 'Nie udało się skopiować'; });
  });
  return { render, ui, sample, keysFor, fallback: () => fb, onTab: () => ui() };
}
