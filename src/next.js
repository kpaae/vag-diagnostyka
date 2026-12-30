/* ===== Następny krok: jedna zakładka, która mówi, co zrobić teraz =====
   Plan po naradzie czterech niezależnych ocen (29.12): najpierw surowe napięcie czujnika wastegate na zimno (5 włączeń zapłonu i 3 min
   po starcie), potem oględziny wtyczki i cięgna, potem jedna sesja VCDS. Adaptacja i części dopiero na końcu. Aplikacja tylko czyta. */
function createNext(api) {
  const $ = s => document.querySelector(s);
  const { esc } = api;
  const KEYS = ['rpm', 'speed', 'pedal', 'coolant', 'ecuV', 'wgU', 'wgUsp', 'wgV', 'wgVl', 'wgDuty', 'ambient'];
  const NEED = 8, COLD = 40, KEYSN = 5, CAP = 180000, STEP = 64 * 5 / 32768;                         // jeden krok przetwornika: 0x40
  const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
  const pct = (a, q) => { const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };
  const n = (v, d = 1) => v == null || !isFinite(v) ? '—' : api.fmtNum(v, d);
  const blank = () => ({ v: 2, vin: null, on: [], fb: [], fixed: null, cap: null, insp: null });
  let S = blank();
  try { const x = JSON.parse(api.store.get('nextWg', '')); if (x && x.v === 2) S = { ...blank(), ...x }; } catch (e) {}
  const save = () => api.store.set('nextWg', JSON.stringify(S));
  let link = null, seg = null, miss = 0, segN = 0, wasOff = true, asked = 0, ext = false, refused = '', fbT = 0, okT = 0, fb = false, rows = [], t0 = 0, lastRow = 0, cap = null;

  const keysFor = tab => tab === 'next' || tab === 'tests' || (api.elm() && api.brand() === 'vag') ? KEYS : null;

  const heat = createHeat2({ ...api, connStep: () => { const c = api.conn(); return c.connecting || !c.on && c.mac && c.auto || c.fail && c.fail.kind === 'serial' && c.mac ? step() : null; } });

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
    await heat.sample(e, live);
    if (link !== e) { link = e; seg = null; miss = 0; wasOff = true; asked = 0; ext = false; refused = ''; fbT = okT = 0; fb = false; rows = []; t0 = Date.now(); cap = null; }
    if (api.brand() !== 'vag') return;
    const vin = api.vin(); if (vin && S.vin !== vin) { if (S.vin) S = blank(); S.vin = vin; save(); }
    if (!live) { if (++miss >= 3) { wasOff = true; seg = null; fbT = 0; fb = false; endCap(); } return; }
    miss = 0;
    const v = api.vals(), now = Date.now(), off = v.rpm != null && v.rpm < 50, run = (v.rpm ?? 0) >= 400;
    if (now - lastRow >= (seg && !seg.rec || cap ? 200 : 900)) { lastRow = now; rows.push([((now - t0) / 1000).toFixed(1), v.rpm, v.speed, v.pedal, v.coolant, v.ecuV, v.wgU, v.wgUsp, v.wgV, v.wgVl, v.wgDuty]); if (rows.length > 7200) rows.shift(); }
    if (run) {
      wasOff = false; seg = null;
      /* Zimny start: 3 minuty po uruchomieniu. Zapisujemy, czy przy zamrożonym położeniu zmienia się napięcie i wysterowanie. */
      if (!cap && !S.cap && v.coolant != null && v.coolant <= COLD && coldOn().length) cap = { at: now, ect: v.coolant, fz: 0, ft: null, fp: null, V: [], D: [], mv: false };
      if (cap && !cap.end) {
        if (api.fresh('wgU') && v.wgU != null && v.wgUsp != null) {
          if (cap.p0 == null) cap.p0 = v.wgU; if (Math.abs(v.wgU - cap.p0) > 3) cap.mv = true;
          if (Math.abs(v.wgU - v.wgUsp) > 15 && (cap.fp == null || Math.abs(v.wgU - cap.fp) <= 1)) { if (cap.ft == null) { cap.ft = now; cap.fp = v.wgU; } cap.fz = Math.max(cap.fz, now - cap.ft); if (api.fresh('wgV') && v.wgV != null) cap.V.push(v.wgV); if (api.fresh('wgDuty') && v.wgDuty != null) cap.D.push(v.wgDuty); }
          else { cap.ft = null; cap.fp = null; }
        }
        if (now - cap.at >= CAP) endCap(true);
      }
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
  const span = a => a && a.length ? [Math.min(...a), Math.max(...a)] : null;
  const coldOn = () => S.on.filter(r => r.ect != null && r.ect <= COLD && Date.now() - r.at < 432e5);
  function endCap(full) {
    if (!cap || cap.end) return; const ms = Date.now() - cap.at; cap.end = true;
    if (full || ms > 90000) { S.cap = { at: cap.at, s: Math.round(ms / 1000), ect: cap.ect, fz: Math.round(cap.fz / 1000), v: span(cap.V), d: span(cap.D), mv: cap.mv }; save(); report('zimny start, 3 minuty'); }
    if (!full) cap = null;
  }
  function keep(g) {
    const first = !g.rec, r = { id: g.id, at: g.at, ect: g.ect, u: med(g.u), v: med(g.V), l: med(g.L), d: med(g.D), sp: g.V.length ? pct(g.V, .9) - pct(g.V, .1) : null, raw: g.raw, st: g.st ?? null, no: refused || '' };
    const ch = g.rec && g.rec.st !== r.st; g.rec = r;
    const i = S.on.findIndex(x => x.id === g.id); if (i >= 0) S.on[i] = r; else S.on = [...S.on, r].slice(-12);
    if (first || ch) { save(); report('pomiar przy zapłonie'); }
  }

  /* ---------- wynik i kartka dla warsztatu ---------- */
  const hx = v => v == null ? '—' : '0x' + v.toString(16).toUpperCase().padStart(2, '0');
  const res = r => r.st == null ? 'nie odczytano' : r.st & 0x40 ? 'test się nie wykonał' : r.st & 1 ? 'nie przeszedł' : 'przeszedł';
  const steps = r => r.v == null || r.l == null ? null : Math.round((r.v - r.l) / STEP);
  const dt = t => new Date(t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const CHECK = ['Cięgno i przegub klapy wastegate: czy chodzą lekko, luz, rdza (biuletyn VW 21-25-01 / 2077251).',
    'Wtyczka i przewody siłownika doładowania V465: styki, zasilanie 5 V, masa.',
    'VCDS lub ODIS: położenie IDE00396 względem granic IDE03934 i IDE03935.',
    'Akumulator pod obciążeniem (przy samym zapłonie było 11,7–12,1 V).',
    'Adaptacja IDE04304 i kasowanie błędu dopiero na końcu, po sprawdzeniu mechaniki.'];
  const last = () => S.on[S.on.length - 1] || null;
  const line = r => `${dt(r.at)}: płyn ${n(r.ect, 0)} °C, ${n(r.u, 2)} V, test P2563 ${res(r)} (status ${hx(r.st)})${r.v != null ? `, czujnik ${n(r.v, 3)} V, wyuczone ${n(r.l, 3)} V, różnica ${steps(r)} kroków pomiaru` : r.no ? ', napięcie czujnika: sterownik odmówił' : ''}`;
  /* Opis bez wyroku: nazwy i skala odczytów są założone, a jeden spokojny pomiar nie wyklucza usterki okresowej. */
  function reading() {
    const L = coldOn().length ? coldOn() : S.on.filter(r => r.v != null), W = L.filter(r => r.v != null), out = [];
    if (!W.length) out.push(refused || S.on.some(r => r.no) ? 'Sterownik nie podał napięcia czujnika, więc odczyta je dopiero VCDS (IDE00396 i IDE03934).' : 'Brak napięcia czujnika w pomiarach.');
    else {
      const mv = W.filter(r => r.l != null).map(r => Math.round((r.v - r.l) * 1000)), lo = Math.min(...mv), hi = Math.max(...mv), sp = Math.max(...W.slice(0, -1).map(r => r.sp || 0), 0);
      if (mv.length) out.push(`Czujnik pokazuje ${lo === hi ? lo : `${lo} do ${hi}`} mV ${lo >= 0 ? 'ponad wyuczoną pozycję zamkniętą' : 'względem wyuczonej pozycji zamkniętej'}. 29.12 było 43–53 mV na zimno i prawie zero na gorąco. Dopuszczalnej granicy nie znam.`);
      if (sp > 0.03 || hi - lo > 40) out.push('Odczyt zmienia się między pomiarami, choć siłownik stoi. Sprawdź najpierw wtyczkę i wiązkę.');
    }
    const T = L.filter(r => r.st != null && !(r.st & 0x40)); if (T.length) out.push(`P2563 nie przeszedł w ${T.filter(r => r.st & 1).length} z ${T.length} testów.`);
    if (S.cap) out.push(S.cap.fz >= 5 ? `Po starcie położenie stało ${S.cap.fz} s mimo innej wartości zadanej${S.cap.d ? `, wysterowanie silnika w tym czasie: ${n(S.cap.d[0], 0)} do ${n(S.cap.d[1], 0)}` : ''}. ${S.cap.d ? 'Duże wysterowanie wskazuje na opór lub silnik siłownika, bliskie zera na sterownik, który przestał nim sterować.' : ''}` : 'Po starcie położenie nie zamarło na dłużej niż 5 s.');
    return out;
  }
  function sheet() {
    return ['SEAT Ibiza Cupra 2016, 1.8 TFSI (Simos18), elektryczny wastegate', 'Błąd: P2563 (VAG 14846), czujnik położenia siłownika doładowania. EPC po 1–3 min jazdy, spadek mocy.', '',
      'Kiedy wypada: przy włączeniu zapłonu, przy gaszeniu silnika i kilka sekund po otwarciu wastegate pod obciążeniem. Na zimno i na ciepło.', 'Licznik błędu: 77 (24.11), 104 (30.11), 167 (19.12), 202 (29.12).', '',
      'Proszę sprawdzić po kolei:', ...CHECK.map((x, i) => `${i + 1}. ${x}`), '',
      'Dodatkowo: 29–30.11 był też P0236. Czujnik przed przepustnicą chwilami zawyżał o 8–13 kPa przy stojącym silniku, potem wracał do normy. Możliwa wspólna masa albo 5 V.',
      ...(S.on.length ? ['', 'Pomiary przy samym zapłonie:', ...S.on.slice(-6).map(line)] : []), ...(S.on.length || S.cap ? ['', 'Odczyt aplikacji (orientacyjny):', ...reading().map(x => '- ' + x)] : [])].join('\n');
  }
  function report(what) {
    const L = ['== Ocena (orientacyjna) ==', ...reading(), '', '== Wastegate: pomiary przy samym zapłonie ==', ...(S.on.length ? S.on.map(r => line(r) + ` · wysterowanie ${n(r.d, 0)}, rozrzut ${n(r.sp, 3)} V${r.raw ? ', surowo ' + Object.entries(r.raw).map(x => x.join('=')).join(' ') : ''}${r.no ? ` (${r.no})` : ''}`) : ['brak']),
      '', '== Tryb awaryjny (zadane 5 % przy puszczonym gazie) ==', ...(S.fb.length ? S.fb.map(f => `${new Date(f.at).toLocaleString('pl-PL')}: płyn ${n(f.ect, 0)} °C, ${n(f.v, 0)} km/h`) : ['nie wykryto']),
      '', 'Skala napięcia (5 V / 32768) i nazwy odczytów są założone. Jeden krok pomiaru to ok. 10 mV.', '', 'czas [s];obroty;prędkość;pedał;płyn;napięcie;wastegate %;zadane %;czujnik V;wyuczone V;wysterowanie',
      ...rows.map(r => r.map(x => x == null ? '' : String(typeof x === 'number' ? +x.toFixed(4) : x).replace('.', ',')).join(';'))];
    api.saveLog('test-wastegate', `Wastegate: ${what}`, L.join('\n'), { id: `${t0}-wastegate`, quiet: true });
  }

  /* ---------- ekran ---------- */
  const B = (id, label, main) => `<button type="button" class="btn${main ? ' primary' : ''}" data-nx="${id}">${label}</button>`;
  const ol = L => `<ol class="nx-ol">${L.map(x => `<li>${x}</li>`).join('')}</ol>`;
  const fixGuide = () => ({ t: 'V-LINK nie odpowiada', h: (api.conn().auto === 'fail' ? '<p>Próbuję dalej sam co kilkanaście sekund, przez kilka minut.</p>' : '') + ol([
    'Sprawdź, czy adapter siedzi w gnieździe OBD i zapłon jest włączony.',
    'Kliknij <b>Wskaż inny port</b> i wybierz <b>cu.V-LINK</b>. Wpisy <b>Bluetooth-Incoming-Port</b>, <b>debug-console</b> i <b>V-LINK</b> bez „cu.” nie zadziałają.',
    'Nadal cisza? Wyjmij adapter na 10 s i włóż przy włączonym zapłonie. Wyłącz Bluetooth w telefonie, który się z nim łączył.',
    'Na Macu wyłącz i włącz Bluetooth, odczekaj 10 s i kliknij <b>Połącz ponownie</b>.',
    'Ostatecznie: Ustawienia systemowe → Bluetooth → V-LINK → <b>Zapomnij</b>, sparuj od nowa (PIN 1234 albo 0000) i wskaż port jeszcze raz.']),
    b: B('pick', 'Wskaż inny port', true) + B('conn', 'Połącz ponownie') });
  function step() {
    const c = api.conn(), v = api.vals(), r = last(), run = (v.rpm ?? 0) >= 400;
    if (!c.on && c.auto === 'search') return { t: 'Łączę z V-LINK…', h: '<p>Adapter w gnieździe OBD, zapłon włączony. Nic nie klikaj, próba trwa do 35 sekund.</p>', b: '' };
    if (!c.on && !c.connecting && c.auto === 'noperm' && c.mac) return { t: 'Wskaż V-LINK', h: `<p>Chrome po zamknięciu zapomina zgodę na ten port. Kliknij i wybierz <b>cu.V-LINK</b>. Do zamknięcia Chrome strona połączy się już sama.</p><p class="small">Żeby nie klikać nigdy: <a href="v-link-chrome.mobileconfig" download>pobierz profil stałej zgody</a>, otwórz go i zainstaluj w Ustawieniach systemowych → Ogólne → Zarządzanie urządzeniem (starszy macOS: Prywatność i ochrona → Profile). Potem uruchom Chrome ponownie.</p>`, b: B('conn', 'Połącz V-LINK', true) };
    if (c.connecting) return { t: 'Łączę z adapterem…', h: '<p>Może potrwać do 35 sekund. Sprawdzam każdy dozwolony port i zostawiam ten, który odpowie.</p>', b: '' };
    if (!c.on && c.mac && (c.auto === 'fail' || c.fail && c.fail.kind === 'serial')) return fixGuide();
    if (c.on && api.brand() !== 'vag') return { t: 'Ten plan dotyczy tylko Seata', h: '<p>Dla podłączonego auta użyj zakładek Diagnoza i Błędy.</p>', b: B('diag', 'Otwórz Diagnozę') };
    const k = coldOn().length, done = S.cap || S.on.some(x => x.no) && k > 0;
    if (c.on && !run && seg && !seg.rec) return { t: !S.fixed && !done && k < KEYSN && (seg.ect ?? 0) <= COLD ? `Zimny pomiar ${k + 1} z ${KEYSN}: nie uruchamiaj silnika` : 'Nie uruchamiaj silnika przez minutę', h: `<p>Mierzę wastegate przy samym zapłonie i czekam na test P2563 w sterowniku.</p><p class="nx-prog">${api.avail('wgV') ? `Odczyty: ${Math.min(NEED, seg.V.length)} z ${NEED}` : refused ? 'Sterownik nie podaje napięcia czujnika. Czekam na sam test.' : 'Sprawdzam, czy sterownik podaje napięcie czujnika…'}</p>`, b: '' };
    if (S.fixed) {
      const after = S.on.filter(x => x.at > S.fixed && x.st != null && !(x.st & 0x40)), bad = after.filter(x => x.st & 1).length, fbs = S.fb.filter(x => x.at > S.fixed).length;
      return { i: 2, t: bad || fbs ? 'Błąd wrócił po naprawie' : after.length >= 5 ? 'Po naprawie jest dobrze' : 'Sprawdź, czy błąd nie wraca',
        h: bad || fbs ? `<p>P2563 nie przeszedł ${bad}×, tryb awaryjny ${fbs}×. Wróć do warsztatu z tą kartką i logami.</p>` : `<p>Przez kilka dni łącz adapter przed uruchomieniem silnika, włącz zapłon na minutę i jedź normalnie. Udane testy od naprawy: ${after.length} z 5.</p>`,
        b: (c.on ? '' : B('conn', 'Połącz', true)) + (bad || fbs ? B('copy', 'Kopiuj kartkę', true) : '') + B('unfix', 'Cofnij „naprawione”') };
    }
    if (!done) {
      if (c.on && run) return cap && !cap.end ? { t: 'Zostaw silnik na postoju', h: `<p>Nagrywam pierwsze 3 minuty po zimnym starcie. Bez gazu, na zewnątrz.</p><p class="nx-prog">${Math.min(180, Math.round((Date.now() - cap.at) / 1000))} ze 180 s</p>`, b: '' }
        : { t: 'Zimny pomiar zrób przed uruchomieniem', h: '<p>Silnik już pracuje albo jest ciepły. Najlepiej jutro rano, po nocy na zewnątrz: najpierw sam zapłon, potem start.</p>', b: '' };
      if (c.on && v.coolant != null && v.coolant > COLD) return { t: 'Silnik jest jeszcze ciepły', h: `<p>Płyn ma ${n(v.coolant, 0)} °C. Pomiar ma sens poniżej ${COLD} °C, najlepiej po nocy.</p>`, b: '' };
      if (c.on && k >= KEYSN) return { t: 'Teraz uruchom silnik i czekaj 3 minuty', h: '<p>Na postoju, na zewnątrz, bez gazu. Nie zamykaj laptopa. Potem możesz jechać.</p>', b: '' };
      if (c.on && k) return { t: `Gotowe ${k} z ${KEYSN}: wyłącz zapłon na 10 sekund`, h: '<p>Potem włącz go znowu, nadal bez uruchamiania silnika. Pomiar ruszy sam.</p>', b: '' };
      return { t: 'Zmierz wastegate na zimnym silniku', h: `${ol(['Rano, po nocy, na zewnątrz. Adapter w gnieździe OBD.', '<b>Sam zapłon, bez uruchamiania silnika.</b>' + (c.mac ? ' Kliknij Połącz, na liście wybierz <b>cu.V-LINK</b>.' : ' Kliknij Połącz.'), `Pięć razy włącz i wyłącz zapłon. Aplikacja powie, kiedy.`, 'Na końcu uruchom silnik i zostaw go na 3 minuty na postoju.'])}<p class="muted small">Ok. 15 minut, 0 zł. Aplikacja tylko czyta, niczego nie zmienia w aucie.</p>`,
        b: c.on ? '' : c.serial ? B('conn', 'Połącz', true) : B('bridge', 'Inne urządzenie', true) };
    }
    const R = `<ul class="nx-ol">${reading().map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
    if (!S.insp) return { t: 'Sprawdź, czy cięgno wastegate chodzi lekko', h: `${R}<p>VW ma biuletyn 21-25-01 na ten sam błąd (P2563 z kodem 14846): zapieczony przegub cięgna. Wymienia auta z USA, bez Seata, ale test jest ten sam.</p>${ol(['Silnik zimny po nocy, <b>zapłon wyłączony od co najmniej 10 minut</b>, kluczyk schowany.', 'Zdejmij osłonę silnika. Znajdź przy turbinie siłownik z wtyczką i krótkie cięgno do ramienia klapy. Zrób zdjęcie, zanim czegoś dotkniesz.', 'Chwyć cięgno przy ramieniu klapy i lekko obróć je wokół osi oraz poruszaj na boki. Przegub powinien ruszać się lekko, z minimalnym luzem.', 'Obejrzyj przegub (rdza), wtyczkę (olej, zielony nalot, cofnięty pin) i przewody.', 'Nie odkręcaj nakrętki na cięgnie i nie wyginaj go. Jeśli nie sięgasz bezpiecznie, zleć to.'])}<p><a href="https://www.youtube.com/watch?v=0UivUd0fMkI" target="_blank" rel="noopener">Film po polsku: luz cięgna przy elektrycznym siłowniku (1.5 TSI)</a></p>`,
      b: B('insOk', 'Chodzi lekko') + B('insTight', 'Stawia opór') + B('insLoose', 'Ma wyraźny luz') + B('insNo', 'Nie sięgam') };
    const IN = { insOk: 'Cięgno chodzi lekko, więc biuletyn o zapieczeniu raczej nie pasuje. Zostają siłownik z czujnikiem, ustawienie cięgna i wiązka.', insTight: 'Cięgno stawia opór: pasuje do biuletynu VW 21-25-01. Przegub trzeba rozruszać, nasmarować pastą wysokotemperaturową i zrobić adaptację.', insLoose: 'Wyraźny luz: zużyty przegub lub oś klapy. Pytaj o zestaw naprawczy, nie o samą adaptację.', insNo: 'Cięgna nie dało się sprawdzić, więc niech warsztat zacznie od niego.' }[S.insR] || '';
    return { t: 'Jedna sesja z VCDS lub ODIS', h: `${IN ? `<p><b>${IN}</b></p>` : ''}${R}<p>Wypożycz, kup albo zapłać za odczyt. Najpierw zapisać wszystko, dopiero potem cokolwiek zmieniać. Adaptacja tylko po sprawdzeniu wtyczki i luzów, bo może wyuczyć zły punkt.</p>${ol(CHECK)}`,
      b: B('copy', 'Kopiuj kartkę', true) + B('fixed', 'Już naprawione') + B('again', 'Powtórz zimny pomiar') };
  }
  const set = (id, html) => { const h = $(id); if (h && h.dataset.h !== html) { h.innerHTML = html; h.dataset.h = html; } };
  function ui() {
    heat.ui();
    if (!api.visible() || !$('#nxNow')) return;
    const s = step(), c = api.conn(), v = c.on ? api.vals() : {}, p = c.on ? api.p2() : null, r = last(), vag = !c.on || api.brand() === 'vag';
    set('#nxNow', `<h2>${s.t}</h2>${s.h}${s.b ? `<div class="actions">${s.b}</div>` : ''}`);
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
      ${heat.html()}
      <details class="h2-wg" id="nxWg"><summary>Wastegate (P2563): następny krok</summary><div class="pstack">
      <div class="card nx-now" id="nxNow" aria-live="polite"></div>
      <div class="minis" id="nxLive" hidden></div>
      <div class="card" id="nxRes" hidden><div class="card-h"><h3>Zmierzone przy zapłonie</h3><span class="n"><button type="button" class="linkbtn" data-nx="reset">Wyczyść</button></span></div>
        <div class="nx-tw"><table class="freeze"><thead><tr><th>Kiedy</th><th>Test P2563</th><th>Napięcie</th><th>Płyn</th><th>Czujnik</th><th>Kroki od wyuczonej</th></tr></thead><tbody id="nxRows"></tbody></table></div><p class="small muted" id="nxFb" style="margin:0"></p></div>
      <details class="card nx-why"><summary>Skąd ten wniosek</summary>
        <ul>
          <li>Najbardziej prawdopodobne: siłownik lub jego czujnik ok. 40 %, cięgno lub klapa ok. 33 %, wiązka lub 5 V ok. 16 %. To oceny, nie pomiary, i za słabe, żeby kupować części.</li>
          <li>Procent na ekranie ucina się na 100, a surowe napięcie czujnika sięga wyżej. 29.12: zamknięty 4,52–4,57 V na zimno i ok. 4,46 V na gorąco, wyuczone 4,48 V.</li>
          <li>Błąd wypada przy włączeniu zapłonu, przy gaszeniu i kilka sekund po otwarciu wastegate pod obciążeniem. Przyczyna nie jest ustalona.</li>
          <li>Wypadał przy płynie 1, 10, ok. 50 i ponad 90 °C, więc sama temperatura go nie tłumaczy.</li>
          <li>Napięcie samo go nie tłumaczy: przy 11,7 V raz wypadł, a raz nie. W jeździe wypadał przy sprawnym ładowaniu.</li>
          <li>19.12 po starcie wastegate stał na 100 % przez ok. 47 s, choć zadane było 45–84 %. To może być usterka albo normalny tryb zimnego startu.</li>
          <li>Zapis błędu z 21.10 różni się od wyuczonej wartości o jeden krok pomiaru. To nie dowodzi przesunięcia.</li>
          <li>Po nieudanym teście sterownik przechodzi w tryb awaryjny: przy puszczonym gazie żąda 5 % (otwarty). Aplikacja wykrywa go teraz po 3 s.</li>
        </ul></details></div></details>`;
    ui();
  }
  document.addEventListener('click', ev => {
    const b = ev.target.closest && ev.target.closest('#nextPanel [data-nx], #planPanel [data-nx]'); if (!b) return; const k = b.dataset.nx;
    if (k === 'conn') api.connect(false); else if (k === 'pick') api.connect(true); else if (k === 'bridge') api.bridgeDialog(); else if (k === 'diag') api.showTab('diag');
    else if (k === 'fixed') { S.fixed = Date.now(); save(); ui(); } else if (/^ins/.test(k)) { S.insp = Date.now(); S.insR = k; save(); ui(); } else if (k === 'again') { S.cap = null; S.insp = null; S.on = []; cap = null; save(); ui(); } else if (k === 'unfix') { S.fixed = null; save(); ui(); }
    else if (k === 'reset') { S.on = []; S.fb = []; S.cap = null; S.insp = null; cap = null; save(); ui(); }
    else if (k === 'copy') navigator.clipboard.writeText(sheet()).then(() => { b.textContent = 'Skopiowano'; setTimeout(() => { b.textContent = 'Kopiuj kartkę'; }, 1800); }, () => { b.textContent = 'Nie udało się skopiować'; });
  });
  /* Dla zakładki Plan: tylko sprawa połączenia. */
  function connInfo() {
    const c = api.conn(); if (c.on) return null;
    if (c.connecting || c.auto === 'search' || c.mac && (c.auto || c.fail && c.fail.kind === 'serial')) return step();
    return { t: 'Połącz adapter', h: '<p>Adapter w gnieździe OBD, zapłon włączony.</p>', b: c.serial ? B('conn', 'Połącz', true) : B('bridge', 'Inne urządzenie', true) };
  }
  const rod = k => { S.insp = Date.now(); S.insR = { ok: 'insOk', tight: 'insTight', loose: 'insLoose', no: 'insNo' }[k]; save(); };
  return { render, ui, sample, connInfo, rod, keysFor, fallback: () => fb, onTab: () => ui() };
}
