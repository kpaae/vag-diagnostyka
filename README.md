# VAG Diagnostyka

Webowa aplikacja diagnostyczna dla aut grupy VAG (VW, Audi, Seat/Cupra, Škoda) oraz BMW i MINI, która łączy się z adapterem ELM327 bezpośrednio z przeglądarki. Nie trzeba niczego instalować ani mieć serwera, bo całość to jeden plik HTML.

**Uruchom:** https://kpaae.github.io/vag-diagnostyka/

## Widok prosty i MacBook

Domyślnie widać trzy zakładki: **Plan** (lista kroków dla właściciela: cięgno wastegate, ogrzewanie bez AC i z AC, wynik), Diagnoza i Błędy. Położenia klapy temperatury aplikacja szuka sama w module 08: porównuje odczyty 0x22 przy LO, HI i HI z AC, bez sterowania klapą. Wcześniejsze prowadzenie jest na zakładce **Testy** (zimny pomiar wastegate z 5 włączeń zapłonu i 3 minut po starcie, oględziny, sesja VCDS, kontrola po naprawie), **Diagnoza** (błędy, strażnik P2563 i P0236, ciśnienia, wastegate, napięcie z krótką oceną) i **Błędy** (pełny skan). „Więcej zakładek” pokazuje resztę; wybór jest zapamiętany. Skróty na Macu: `1` Następny krok, `2` Diagnoza, `3` Błędy, `S` skanuj.

**Ogrzewanie na pierwszej zakładce**: szukanie czujnika 2 płynu (za chłodnicą) na zimnym silniku (PID 67, potem 0x22 w zakresach 1000–13FF i 2000–21FF), nagranie rozgrzewania i ocena nawiewu z pięciu pomiarów. Czujnik 2 to odczyt, który na zimno równa się płynowi, długo zostaje zimny i rośnie z opóźnieniem. Szukanie wymaga silnika po nocy (płyn najwyżej 12 °C ponad otoczenie). Odczyty, które skaczą o kilka stopni co 5 s albo pokrywają się z olejem, są odrzucane. Wynik jest wnioskiem z danych. Log zawiera surowe wartości wszystkich znalezionych numerów przy 40, 60, 80 i 92 °C.

**Łączenie samoczynne (komputer)**: po otwarciu strona sama próbuje domyślny adapter (V-LINK), a inne opcje pokazuje dopiero po nieudanej próbie. Nie ponawia w tle, żeby nie zajmować adaptera. Port, który się otworzył i milczał, nie jest brany ponownie: następne kliknięcie otwiera okno wyboru. „Rozłącz” wyłącza automat. Chrome nie podaje nazw portów, więc wybierany jest ten dozwolony port, który odpowie na ATI. Zgoda na port systemowy znika po zamknięciu Chrome. Na stałe daje ją profil `v-link-chrome.mobileconfig` (zasada SerialAllowAllPortsForUrls dla https://kpaae.github.io).

**Połączenie na Macu** (Chrome lub Edge, bez mostu): wybierz port z „cu.” na początku, np. `cu.V-LINK`. Web Serial nie podaje nazw portów, a macOS pokazuje też porty, które się otwierają i milczą. Aplikacja sprawdza więc naraz wszystkie dozwolone porty (ATI, do 9 s) i zostawia ten, który odpowie. Gdy wszystkie milczą, próbuje jeszcze portu Bluetooth przeglądarki i ponawia. Łączenie można anulować, a zerwane albo zawieszone łącze (3 polecenia bez żadnego znaku) wykrywa się samo i jest ponawiane do 3 razy. Zgoda na port systemowy znika po zamknięciu Chrome, wtedy trzeba wskazać go ponownie.

**Tryb awaryjny wastegate**: zadane ≤ 6 % przy puszczonym gazie w jeździe przez 3 s. W logach 22.11–19.12 taki stan występował prawie wyłącznie po nieudanym teście P2563.

**Kontekst błędów VAG**: przebieg i data to pierwszy zapis błędu, nie ostatnie wystąpienie (sprawdzone na P2563: licznik wzrósł 71→167, a przebieg i data się nie zmieniły).

## Układ zakładek

1. **Start**: napięcia (sterownik i gniazdo OBD), błędy na start (kontrolka MIL, kody OBD silnika, błędy modułów z ostatniego skanu), wypadanie zapłonów (liczniki z trybu 06, co minutę przy pracującym silniku), poranny start i testy akumulatora. W autach VAG także odczyt danych akumulatora z gatewaya i przewodnik rejestracji.
2. **Klima i temperatury**: wszystkie temperatury, test nagrzewania, a w VAG drugi czujnik płynu i Climatronic.
3. **Wszystkie dane**: pozostałe parametry na żywo (silnik, doładowanie, mieszanka, Simos18), nagrywanie i tempo odczytu.
4. **Błędy**: po wejściu w zakładkę od razu rusza nowy skan (jeśli ostatni był ponad 20 s temu).
5. **Logi**, a dalej **P0299 · EPC** (tylko VAG), **Narzędzia** i **Stan**.

**Marki:** VAG, BMW i Mitsubishi (rozpoznawane po VIN albo wybierane ręcznie). Mitsubishi: silnik i skrzynia pod standardowymi adresami OBD (7E0, 7E1), kody w formacie SAE, liczniki wypadania zapłonów z trybu 06. Pozostałe moduły znajduje pełny skan (odpowiedź na adresie +8, układ niepotwierdzony dla Mitsubishi), a znalezione są zapamiętywane dla danego VIN. Pomiarów specyficznych dla Mitsubishi (MUT-III) aplikacja nie zna.

**Logi per auto:** każdy log trafia do folderu `<VIN>/<urządzenie>/<sesja>/` w repozytorium logów. Wpis bez odczytanego VIN czeka do 2 minut na odczyt, a potem idzie do `bez-VIN/`.

## Co potrafi

**Parametry na żywo** (standardowe OBD-II, tryb 01), pogrupowane i z orientacyjnymi progami alarmowymi:

| Grupa | Parametry |
|---|---|
| Silnik | obroty, prędkość, obciążenie, przepustnica, pedał, wyprzedzenie zapłonu, moment żądany i rzeczywisty, zużycie paliwa, napięcie |
| Chłodzenie | płyn chłodzący, olej, powietrze dolotowe, nagrzanie dolotu ponad otoczenie, temperatury katalizatora |
| Doładowanie | doładowanie rzeczywiste i zadane w barach, odchyłka od zadanego, MAP, ciśnienie atmosferyczne, MAF |
| Mieszanka | lambda rzeczywista i zadana, odchyłka, korekty krótko- i długoterminowe, tryb pętli, ciśnienie w szynie, sonda za katalizatorem |

Aplikacja pokazuje tylko te parametry, które sterownik zgłasza jako obsługiwane. Ma wykresy ostatnich odczytów, min/max i nagrywanie przejazdu do CSV.

Tempo odczytu wybiera się obok przycisku Pauza: Oszczędnie (2 Hz), Normalnie (5 Hz), Szybko (10 Hz) albo Maksymalnie (tyle, ile da adapter). Ekran odświeża się najwyżej 5 razy na sekundę, a dane i nagranie idą w pełnym tempie. „Lekki tryb” wyłącza wykresy na kafelkach, co odciąża słabszy telefon. Gdy aplikacja zna już długość odpowiedzi sterownika, dopisuje do zapytania liczbę odpowiedzi (np. `010C0D1`), więc adapter nie czeka na kolejne odpowiedzi. Jeśli adapter tego nie obsługuje albo ucina odpowiedzi, aplikacja sama z tego rezygnuje.

**Błędy:**
- kody OBD silnika: zapisane, oczekujące i stałe, plus zamrożona ramka,
- skan modułów VAG przez UDS (0x19): silnik, skrzynia, ABS/ESP, klimatyzacja, BCM, airbag, kolumna, licznik, gateway, wspomaganie, radio, opcjonalnie pełne przeszukanie adresów 0x700–0x774,
- identyfikacja modułów (nr części, system, wersja oprogramowania),
- kasowanie błędów z potwierdzeniem,
- raport tekstowy do skopiowania.

**Panel P0299** (za niskie doładowanie):
- stan kodu P0299 i kodów powiązanych, zamrożona ramka,
- sprawdzenie czujników ciśnienia przy wyłączonym silniku (kolektor i doładowanie kontra atmosferyczne),
- test przyspieszenia z automatycznym wykryciem pełnego gazu: doładowanie rzeczywiste i zadane, odchyłka (bez pierwszych 1,5 s rozkręcania turbo), wastegate, temperatura dolotu, mieszanka i ciśnienie paliwa pod obciążeniem, korekty na biegu jałowym,
- lista „od czego zacząć” ułożona według wyników.

**Auto-testy:** po 3 minutach ciągłego połączenia z adapterem aplikacja sama nagrywa z normalnej jazdy trzy testy: nagrzewanie, doładowanie (P0299) i czujnik MAP. Co 10 minut kończy odcinek, zapisuje logi (idą na GitHub jak pozostałe) i zaczyna następny. Odcinek bez przyspieszenia z pełnym gazem nie daje logu doładowania ani MAP. Przełącznik „auto-testy” jest nad kafelkami. Ręczne zatrzymanie któregoś z nich wyłącza auto-testy do ponownego połączenia. Nagrywanie trzech testów naraz wymaga odczytu wielu parametrów, więc odświeżanie jest wtedy wolniejsze. Przy zimnym silniku (płyn poniżej 60 °C) auto-testy ruszają od razu, bez czekania 3 minut.

**Poranny start (zakładka „Akumulator”):** przycisk „Przygotuj na rano” zapamiętuje tryb w telefonie. Po następnym połączeniu aplikacja sama otwiera zakładkę i zaczyna test rozruchu: najpierw odczytuje status P2563, potem pokazuje „ODPAL TERAZ”. Od tej chwili do 3 s po uruchomieniu silnika czyta tylko obroty i napięcie sterownika (jedno krótkie zapytanie), a wolne odczyty (status błędu, skan modułów) czekają do 10 s po uruchomieniu. Skan modułów rusza po zakończeniu testu. Jeśli silnik już pracował przy połączeniu, test jest pomijany bez zapisu. Przyciski „EPC się zapaliło” i „Czuję ograniczenie mocy” wpisują znacznik z czasem do logu strażnika P2563.

**Akumulator (zakładka „Akumulator”):** napięcie ze sterownika silnika (nie z adaptera, który odczytuje o ok. 1 V mniej) na żywo oraz trzy testy zapisywane do logu: zapłon (45 s przy stojącym silniku), rozruch (najniższe napięcie, czas do 13,2 V) i ładowanie (bieg jałowy, jałowy z odbiornikami, 2500 obr/min). Progi ocen są ogólne dla akumulatorów 12 V, a nie dane producenta. Rozruch trwa krótko, więc test podaje liczbę odczytów i nie ocenia, gdy ich brakuje. Sekcja „Dane akumulatora w aucie” sprawdza, czy odpowiada moduł 61 (adres 0x7E5 jest z typowej tabeli i dla tego auta niepotwierdzony), oraz skanuje gateway (19) przed i po wymianie i pokazuje różnice w numerach 0x22, żeby znaleźć, gdzie auto trzyma dane akumulatora. **Zapisu rejestracji nowego akumulatora do auta aplikacja nie robi.** W źródłach (Ross-Tech, CarPort-OBD) nie ma numerów ani formatu dla gatewaya tego auta, a zapis w ciemno mógłby uszkodzić adaptacje. Zakładka ma przewodnik: rejestrację zrób w VCDS lub OBDeleven (gateway 19, Adaptation-10), a aplikacja sprawdza warunki (silnik stoi, co najmniej 12,5 V) i zapisuje stan przed i po. Nie wiadomo też, czy to auto ma monitor akumulatora wymagający rejestracji.

**Climatronic: temperatura nawiewu i klapa (zakładka Ogrzewanie):** numerów odczytów modułu 08 nie ma w otwartych źródłach, więc aplikacja dobiera je z danych. Krok 1 przeszukuje numery 0x22 od 0x0100 do 0x2FFF (do ok. 10 minut) i zapisuje listę do logu. Krok 2 przez 3 minuty nagrywa te odczyty, gdy pokrętło temperatury stoi na LO, HI i znów LO. Odczyt, który w kilka sekund skacze razem z pokrętłem, to klapa albo temperatura zadana, a ten, który narasta przez dziesiątki sekund, to prawdopodobnie temperatura nawiewu. Wynik jest wnioskiem z danych, nie z dokumentacji.

**Strażnik P2563 (zimny start):** w autach VAG aplikacja co 30 s czyta ze sterownika silnika status błędu P2563 (czujnik położenia wastegate) i trzyma ostatnie 5 minut odczytów. Każda zmiana statusu trafia do logu „Strażnik P2563” (czas, temperatura płynu, dolotu i otoczenia, obroty, prędkość). Gdy test sterownika nie przejdzie, log dostaje dane z 4 minut przed błędem i 90 s po nim, w tym położenie wastegate rzeczywiste i zadane. Przez 3 minuty po połączeniu albo po ponownym włączeniu zapłonu, dopóki silnik stoi, aplikacja czyta tylko obroty, napięcie, temperaturę płynu, wastegate i ciśnienia (kilka razy na sekundę), a status P2563 co 4 s, także po uruchomieniu silnika, dopóki sterownik nie wykona testu w tym cyklu. Wyłączenie i ponowne włączenie zapłonu przy podłączonym adapterze jest zapisywane w logu razem z czasem postoju. Przez 90 s po wyłączeniu zapłonu strażnik dalej czyta status co 4 s, bo sterownik robi wtedy jeszcze test (26.11 P2563 nie przeszedł właśnie przy gaszeniu silnika). Dla każdego cyklu zapłonu log podaje, po ilu sekundach od zapłonu sterownik wykonał test P2563 (zgaśnięcie bitu 0x40), czy silnik wtedy stał, czy pracował, napięcie i wynik. Rejestr jazdy zapisuje tylko świeże odczyty, bez powtarzania starych wartości.

**Czujnik MAP w zakładce „Doładowanie i EPC”:** odczyt ciśnień zadanych i rzeczywistych (kolektor, przed przepustnicą, atmosferyczne) z Simos18 (UDS 0x39C0/0x39C1, 0x202A/0x2029, 0x13CA) albo z OBD (PID 0x0B, 0x70, 0x33). Test z trzema fazami: silnik wyłączony (czujniki muszą równać się atmosferycznemu, w granicach 3 kPa), bieg jałowy (podciśnienie w kolektorze), pełny gaz (od 2800 obr/min, bez pierwszej sekundy: zgodność z zadanym i kolektor kontra ciśnienie przed przepustnicą). Wniosek odróżnia uszkodzony czujnik od prawdziwego braku doładowania. Do tego położenie wastegate rzeczywiste i zadane (UDS 0x39A2/0x39A3: przy wyłączonym silniku muszą być zbliżone, pod obciążeniem siłownik ma podążać za zadanym, co odpowiada błędowi P2563), moment rzeczywisty i żądany (0x437C/0x4380: czy sterownik ogranicza moc) oraz obroty turbosprężarki (0x1040). Te cztery numery pochodzą z otwartej bazy (bri3d/VW_Flash); na tym aucie potwierdzono dotąd ciśnienia (0x13CA, 0x39C0, 0x39C1, 0x202A), a numery wastegate, momentu i turbiny czekają na pierwszy odczyt. Progi są regułami praktycznymi, nie wartościami z dokumentacji producenta.

**Panel Ogrzewanie:**
- wybór objawu i podpowiedź, co zwykle za nim stoi,
- test nagrzewania z wykresem temperatury płynu i oleju: wiarygodność czujnika na zimnym starcie, tempo nagrzewania, czy silnik osiąga temperaturę roboczą, czy temperatura spada w jeździe,
- drugi czujnik płynu (za chłodnicą, G83): numeru UDS nie ma w żadnej otwartej bazie, więc aplikacja szuka go sama (okno 0x1000–0x13FF, pojedynczy bajt −40 °C), a test nagrzewania wybiera kandydata, który śledzi płyn, ale od niego odstaje. Wybór jest wnioskiem z danych, nie z dokumentacji. Po wyborze czujnik 2 jest kafelkiem na żywo, linią na wykresie i podstawą oceny, kiedy otwiera się obieg radiatora,
- wniosek: problem po stronie silnika (termostat) albo nagrzewnicy i nawiewu, z listą kontroli,
- kody Climatronic i kody silnika związane z chłodzeniem.

Wyniki obu testów trafiają do raportu, a dane można skopiować jako CSV.

**Narzędzia:**
- testy sterownika silnika (OBD tryb 06): wypadanie zapłonów na każdy cylinder w bieżącym cyklu i średnio z 10 cykli, sondy lambda, katalizator i inne monitory z progami min/max,
- pomiary VAG: skaner identyfikatorów `0x22` w wybranym module i obserwacja, które wartości się zmieniają, jako podstawa do mapowania kanałów specyficznych dla sterownika,
- konsola UDS: pojedyncze polecenia do dowolnego modułu. Odczyty idą od razu, zapis, procedury (`0x31`), testy elementów (`0x2F`), reset i kasowanie wymagają potwierdzenia, programowanie (`0x34`–`0x37`, `0x3D`, sesja `0x10 02`) jest zablokowane. Sesja rozszerzona jest podtrzymywana automatycznie,
- podsłuch magistrali (ATMA, identyfikatory 0x700–0x7FF) ze składaniem ramek ISO-TP i opisem usług. Służy do nagrania procedury uruchomionej w VCDS, OBDeleven lub ODIS przez rozdzielacz OBD, żeby potem odtworzyć ją w konsoli albo dodać jako przycisk.

**Baza kodów (`src/dtcdb.js`):** przy kodach z bazy (SAE używane w VAG i BMW oraz wybrane kody BMW, np. `21A02D`, `2A82`, `30FF`, kody paliwa N54/N55/B58) pod opisem jest rozwijana lista „Możliwe przyczyny” z linkami do źródeł. Do bazy trafiają tylko wpisy, które mają źródło, a gdy źródła się różnią, wpis jest oznaczony jako orientacyjny. To podpowiedź z poradników, nie diagnoza. Nie znaleziono wiarygodnego opisu m.in. dla `21B000`, więc go tam nie ma.

**Błędy w modułach VAG – numer producenta.** Moduły VAG po UDS nie wysyłają kodu SAE, tylko własny 3-bajtowy numer błędu. VCDS pokazuje go dziesiętnie (np. `19225`), a kod `P0299 00` i opis bierze z bazy danego sterownika. Ten sam kod P ma różne numery w różnych sterownikach (np. P0299 to `14914` w Simos18, a `19225` w innym silniku). Aplikacja pokazuje więc numer VAG i surowe bajty, a kod P i opis tylko wtedy, gdy zna bazę sterownika. Na razie to Simos18 (EA888 gen. 3), rozpoznawany po numerze części (`0xF187`) z listy VW_Flash. Kody OBD (tryby 03/07/0A) są zawsze w formacie SAE.

**Kontekst błędu VAG:** przy każdym błędzie aplikacja sama czyta dane rozszerzone (`0x19 06`). Rekord `0x01` to priorytet i liczba wystąpień, rekord `0x02` to licznik zapomnienia, przebieg w km oraz data i godzina z zegara auta. Do tego przebieg i zegar „teraz” z identyfikatora `0x02BD` gatewaya, więc przy każdym błędzie widać, ile kilometrów temu wystąpił. Rekordy `0x70` i `0x71` (warunki pracy modułu) są zapisywane surowo, bo ich skala zależy od sterownika.

**Pomiary silnika Simos18 (Narzędzia):** 48 pomiarów `0x22` z przelicznikami, m.in. ciśnienie doładowania rzeczywiste i zadane, wastegate rzeczywisty i zadany, obroty turbosprężarki, korekty spalania stukowego na każdy cylinder, pozycje wałków, ciśnienie paliwa DI/MPI z wartościami zadanymi, temperatura oleju, licznik wypadania zapłonów. Odczyt jednorazowy lub ciągły, wynik trafia do logów i raportu.

**Moduły VAG:** zwykły skan sprawdza też hamulec postojowy, asystenta parkowania, przednią kamerę/radar, kontrolę ciśnienia w oponach, immobilizer i telematykę. Pełne przeszukanie nazywa znalezione moduły według tabeli identyfikatorów CAN.

**Szczegóły błędów w modułach:** dane rozszerzone (`0x19 06`) i środowiskowe (`0x19 04`) dla każdego kodu, w postaci surowej.

**Moduły:** oprócz numerów części także kodowanie (`0x0600`) i nazwa pliku ODX (`0xF19E`), po której można szukać dokumentacji sterownika. Wolne moduły (np. ABS), które odpowiadają „czekaj” (`7F xx 78`), są obsługiwane bez ponawiania żądania.

**Logi (zakładka Logi):** aplikacja sama zapisuje w przeglądarce (IndexedDB) raport po każdym skanie, nagrania, wyniki testów z paneli, testy trybu 06, wyniki skanera, podsłuch, konsolę i pełny log komunikacji z sesji, a w czasie połączenia rejestruje parametry co sekundę (rejestr jazdy, zapisywany co 5 minut i przy rozłączeniu). Opcjonalnie wysyła wszystko do prywatnego repozytorium GitHub przez API, osobno dla każdego urządzenia (`<urządzenie>/RRRR-MM-DD_GGMM/…`, np. `Samsung-SM-S911B/`; nazwę można zmienić). Potrzebny jest fine-grained token z dostępem tylko do tego repozytorium i uprawnieniem Contents: Read and write. Token zostaje w przeglądarce.

**BMW / MINI:** marka rozpoznawana po VIN (albo wybierana ręcznie w zakładce Błędy). Standardowe OBD-II działa jak w każdym aucie. Skan modułów idzie przez D-CAN z adresowaniem rozszerzonym BMW (tester `0x6F1`, odpowiedź `0x600 + adres`, adres w pierwszym bajcie ramki), z ramkami ISO-TP składanymi w aplikacji, więc nie jest potrzebna obsługa `ATCEA` w adapterze. Seria F/G: UDS (`0x19`, `0x22`, `0x14`). Seria E na D-CAN (mniej więcej od 2007): KWP2000 (`0x18`, `0x1A 80`, `0x14`) jako zapas. Kody BMW pokazywane są w formacie producenta (hex, np. `120308`). Opisy mają tylko kody z bazy (patrz niżej). Lista modułów: DME, DME2, EGS, DSC, EPS, ACSM, CAS/FEM/BDC, JBE, ZGW, ICM, KOMBI, HU, FRM/REM, IHKA, FZD, KAFAS. Pełne przeszukanie sprawdza adresy 0x00–0x7F. Narzędzia (konsola, skaner pomiarów, podsłuch) obsługują adresowanie BMW. Starsze BMW na K-line (przed D-CAN) są obsługiwane tylko przez standardowe OBD.

**Inne urządzenie (most):** urządzenie przy aucie (np. telefon z Androidem albo laptop) łączy się z adapterem i włącza most, a inne urządzenie, także iPhone lub iPad w zwykłym Safari, steruje pełną aplikacją po wpisaniu kodu, zeskanowaniu QR albo otwarciu linku `?most=KOD`. Każde nowe sterujące urządzenie trzeba zatwierdzić na moście. Połączenie to WebRTC (PeerJS). Publiczny serwer PeerJS służy tylko do zestawienia połączenia, a dane z auta idą bezpośrednio między urządzeniami. Most przekazuje surowy strumień ELM327, więc działają wszystkie funkcje, a logi zapisują się na urządzeniu sterującym. Gdy oba urządzenia są w różnych sieciach komórkowych, połączenie może się nie zestawić (brak serwera TURN). Wtedy pomaga wspólne Wi-Fi albo hotspot.

**Stan:** nazwa sterownika, numer kalibracji i CVN (tryb 09), VIN, kontrolka MIL, gotowość systemów (readiness), lista obsługiwanych PID, surowy log komunikacji.

## Wymagania

| Urządzenie | Przeglądarka | Adapter |
|---|---|---|
| iPhone / iPad | [Bluefy](https://apps.apple.com/app/id1492822055) (Safari nie obsługuje Web Bluetooth) | ELM327 **Bluetooth LE** (np. vLinker MC+/FS BLE, OBDLink CX, Veepeak BLE) |
| Android | Chrome | ELM327 Bluetooth LE |
| Windows / macOS / Linux | Chrome lub Edge | BLE przez przycisk **Bluetooth**; klasyczny Bluetooth (SPP) lub USB przez przycisk **Port COM** po sparowaniu w systemie |

Strona musi działać przez HTTPS, co GitHub Pages zapewnia.

Do modułów VAG (UDS po CAN, mniej więcej auta od 2010 r.) adapter musi obsługiwać `ATFCSH` / `ATCRA`. Tanie klony ELM327 v2.1 często tego nie robią. Aplikacja wykrywa ten przypadek i pokazuje ostrzeżenie.

## Ograniczenia

- Odczyt na żywo korzysta ze standardowego OBD-II. Kanały specyficzne dla VAG (np. wypadanie zapłonów na cylinder, korekty od spalania stukowego, pozycja wastegate) wymagają zmapowania identyfikatorów UDS `0x22` dla konkretnego sterownika. To jest w planach.
- Starsze auta na protokole TP2.0 / KWP2000 (mniej więcej sprzed 2010) nie są obsługiwane w skanie modułów.
- Opisy kodów obejmują ogólne kody SAE, wybrane kody BMW oraz numery błędów sterowników Simos18. Dla innych sterowników VAG moduły pokazują numer błędu VAG bez kodu P i opisu, bo baza jest tylko w ODIS i VCDS.
- Brak gotowych procedur kodowania, adaptacji i ustawień podstawowych, bo ich identyfikatory są w plikach ODX producenta. Konsola pozwala wysłać polecenie ręcznie (z potwierdzeniem), a podsłuch pozwala je przechwycić z innego testera.
- Progi alarmowe są orientacyjne i nie zastępują danych serwisowych.

## Struktura

```
index.html        gotowa aplikacja (to serwuje GitHub Pages)
src/core.js       komunikacja: ELM327, OBD-II, UDS
src/dtcdb.js      opisy kodów i możliwe przyczyny
src/vagdb.js      VAG: nazwy modułów, numery błędów, kontekst błędu, pomiary Simos18
src/vagdb-data.js dane z VW_Flash (wygenerowane)
src/panels.js     panele P0299 i Ogrzewanie
src/tools.js      zakładka Narzędzia
src/app.js        interfejs
src/style.css     wygląd
src/body.html     znaczniki
src/build.js      składa src/ w index.html
```

Po zmianach w `src/` uruchom `node src/build.js`.

## Źródła danych

- Identyfikatory CAN modułów VAG, tylko potwierdzone w otwartych źródłach: [wiki mr-fix.info, CAN-BUS sniffing](https://wiki.mr-fix.info/index.php?title=CAN-BUS_sniffing), [OVMS vweup_obd.h](https://github.com/openvehicles/Open-Vehicle-Monitoring-System-3) (MIT), lista OBD2 VW e-Up z [GoingElectric](https://www.goingelectric.de/wiki/Liste-der-OBD2-Codes/), [SenseiIssei/Caruspex](https://github.com/SenseiIssei/Caruspex) `data/ecus/vag.csv` (MIT) oraz adresy z zestawów [OBDb](https://github.com/OBDb) (wzięte jako fakty, bez danych OBDb). Nazwy modułów są własne.
- Układ rekordów `0x01`/`0x02` danych rozszerzonych, zapis daty i godziny oraz znacznik `0x02BD`: opisany w badaniach [pashokitsme/vagcan](https://github.com/pashokitsme/vagcan) (`research/odis-dtc/freeze-frames.md`) i potwierdzony niezależnie przez [NinjaStyle82/dtcsweep](https://github.com/NinjaStyle82/dtcsweep) (MIT). Aplikacja ma własną implementację.
- [bri3d/VW_Flash](https://github.com/bri3d/VW_Flash) (BSD 2-Clause, Copyright (c) 2022-2024 Brian Ledbetter and contributors): numery błędów Simos18 (`data/dtcs.csv`), numery części i rodziny sterowników (`data/box_codes.csv`), pomiary `0x22` Simos18 (`logs/csv/parameters_22.csv`). Pełny tekst licencji jest w `src/vagdb-data.js` i w zbudowanym `index.html`.
- Wydruki VCDS publikowane przez użytkowników (np. [pastebin](https://pastebin.com/W8GQ9r1v)): potwierdzenie, że numer błędu VAG nie jest kodem SAE, oraz pola priorytetu, częstości, licznika zapomnienia, przebiegu i czasu.

## Licencja

MIT. Korzystasz na własną odpowiedzialność. Kasowanie błędów w module bezpieczeństwa (np. airbag) nie usuwa przyczyny usterki.
