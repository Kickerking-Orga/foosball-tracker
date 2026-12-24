# Kicker Tracker

[App öffnen](https://tracker.gr-kickerking.de/) · [Konto und Nextcloud](https://tracker.gr-kickerking.de/account) · [Betrieb](#plesk-und-externe-nextcloud)

Spielanalyse für Tischkicker (Leonhart Pro Tournament) mit dem Handy, plus eine Datenbank der Spieler
mit ihren Stärken und Schwächen.

- **Live**: Handy filmt den Tisch (von oben oder schräg), oder ein Video wird geladen. Die App erkennt Ball
  und Figuren – auch hochgeklappte Stangen, deren Figuren nichts blocken –, zeigt aus der aktuellen
  Ballposition offene Schusslinien (grün), Bandenschüsse (gelb, nur von Torwart und 2er) und Passlinien (blau; vom Torwart zu allen eigenen Stangen davor, von der 2er nur auf die 3er) und misst die
  Schussgeschwindigkeit.
- **Beste Ballposition**: Zeigt, wohin der Ball entlang der Stange soll, damit Schuss, Bande oder Pass die
  größte Lücke haben (z. B. für einen Pin-Shot von der 2er) – bei der aktuellen Stellung der Gegner.
- **[Training](#training)** mit Kamera, Video, Simulator oder Stream. Pässe und Zielschüsse als
  Serien üben, Ergebnisse korrigieren, Versuche synchron vergleichen und im Profil verfolgen.
- **Spielanalyse** (Tab „Spiel aufnehmen“, live oder per Video): Spieler je Position zuordnen (2 gegen 2: Stürmer und
  Abwehr je Team; 1 gegen 1), beobachten, speichern. Beide Teams werden gleichzeitig erfasst: Schüsse
  aller Stangen (Ziel-Drittel, Schussart, Tempo, Tor), Vorwärtspässe, Torwart-Muster und Lücken.
  Erkannte Tore zählen für das Ergebnis, ebenso [Tore und Sätze vom Zählwerk](docs/spielanalyse.md#tore-und-sätze-vom-zählwerk) am Tisch.
- **Spiele** (eigene Seite): alle analysierten Spiele mit Ergebnis, Aufstellung (nachträglich änderbar),
  Statistik beider Teams und den darin erkannten Stärken und Schwächen.
- **Spieler** (eigene Seite): Statistik je Spieler aus allen seinen Spielen – nur aus den Stangen, die er
  gespielt hat – und **Stärken & Schwächen**: automatisch erkannt (aus allen Daten und je Spiel, z. B.
  „Torwart läuft oft gleich: Mitte → fern → Mitte“, „Harter Schuss (Ø 31 km/h)“) und von Hand notiert.
- **Replay & Clips**: Zeitlupen-Replay jedes Schusses mit den Lücken im Moment des Abschusses („4 cm – die größte war 9 cm“), Export als Video; Live-Aufnahme des Bildes mit allen Linien.
- **Bild für Bild**: Videos vor- und zurückspulen, Linien für genau dieses Bild.
- **Foto**: Ein Foto einer Spielsituation wird analysiert wie ein Kamerabild und lässt sich mit „Im
  Simulator nachstellen“ im Simulator aufbauen – Stangen, hochgeklappte Stangen und Ball –, um sie dort
  aus jedem Blickwinkel zu analysieren und durchzuspielen.
- **Tisch einmessen**: Stangen von Anschlag zu Anschlag schieben, die App misst Weg und Figurenpositionen
  und liefert die Zeilen für `table-config.ts`.
- **Automatische Kalibrierung**: Neue Videos richtet die App beim Öffnen an den Kanten des Spielfelds aus. Mit der
  [Tisch-KI](docs/tischmodell.md), einmalig nach Zustimmung heruntergeladen, gelingt das aus fast jedem Winkel. Wechselt
  ein Stream zwischen festen Kameras, merkt sich die App dann jede Einstellung und lädt nach dem Schnitt die passende.
  Ist der Tisch nicht ganz im Bild, pausiert die Auswertung. Teamfarben auf Knopfdruck;
  Ton-Signal, sobald die gerade Lücke vor dem Ball offen ist.
- **Datenschutz**: je Spieler „Daten exportieren“ (Auskunft als JSON-Datei) und „Spieler vollständig
  löschen“; beim Anlegen ein Hinweis, Spieler nur mit Einverständnis aufzunehmen.
- **Offline-first**: Alles funktioniert ohne Backend und ohne Konto. Mit Konto werden die Daten mit dem
  eigenen Backend synchronisiert. Trainingsdaten bleiben lokal. Videos und Clips lassen sich für den Nextcloud-Teamordner freigeben.

## Aufbau

| Ordner                      | Inhalt                                                                                                          |
|-----------------------------|-----------------------------------------------------------------------------------------------------------------|
| `frontend/`                 | Angular 22 (Standalone, Signals, zoneless) als PWA, Paketmanager pnpm                                           |
| `frontend/src/app/vision/`  | Bildverarbeitung als reines TypeScript ohne Framework-/DOM-Abhängigkeit                                         |
| `frontend/src/app/core/`    | Lokaler Speicher (IndexedDB), Sync, optionales Konto                                                            |
| `frontend/src/app/live/`    | Live-Seite: Video, Kamera, Simulator, Overlay, Spielanalyse (`game-analysis.ts`, `game-panel.ts`)               |
| `frontend/src/app/training/` | Serien, Aufnahme, Nachanalyse, Aufgaben, Replay und Trainingstagebuch                                            |
| `frontend/src/app/games/`   | Seite „Spiele“: Liste und Detail eines Spiels                                                                   |
| `frontend/src/app/players/` | Seite „Spieler“: Übersicht, Statistik, Stärken & Schwächen (`insights.ts` = Regeln der automatischen Erkennung) |
| `api/` | Produktions-API auf Plesk mit PHP 8.5, Laravel 13, MariaDB und Nextcloud |
| `backend/` | Bisherige Spring-Boot-API für Vergleich und lokale Tests, ohne die neue Medienübertragung |

### Bildverarbeitung (`frontend/src/app/vision`)

| Datei                           | Aufgabe                                                                                                                                                                                                                                                                                                                                                         |
|---------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `table.ts`, `leonhart.ts`       | Tischmodell, erzeugt aus `src/table-config.ts`; Referenzwerte Leonhart Pro Tournament (Feld 111,3 × 68 cm, Tor 20,5 cm, Ball 35,2 mm, 1er-Torwart, Stangen Ø 16 mm im Abstand 150 mm auf 84 mm Höhe, Figurenabstände 232/183/121 mm, Leo-Pro-Figur 114 mm, Fuß 22 mm) für die Tests                                                                             |
| `calibration.ts`, `geometry.ts` | Homographie Bild ↔ Tisch aus den 4 angetippten Spielfeldecken                                                                                                                                                                                                                                                                                                   |
| `ball-detector.ts`              | Weißer Ball = heller Fleck, der sich vom gelernten Hintergrund abhebt                                                                                                                                                                                                                                                                                           |
| `ball-tracker.ts`               | Glättung + Vorhersage (Alpha-Beta-Filter)                                                                                                                                                                                                                                                                                                                       |
| `figure-detector.ts`            | Figuren über Teamfarbe entlang jeder Stange: sucht die Stangenstellung, deren Figuren (als 3D-Körper perspektivisch projiziert) das Farbmuster am besten erklären – funktioniert aus jedem Blickwinkel, ergänzt verdeckte Figuren. Hochgeklappte Stange: Teamfarbe auf Stangenhöhe vor und hinter der Stange, wo stehende Figuren (projiziert) nicht hinreichen |
| `lanes.ts`, `positions.ts`      | Offene Korridore (eigene und gegnerische Figuren blockieren) und beste Ballposition entlang der Stange                                                                                                                                                                                                                                                          |
| `scouting.ts`                   | Beobachtung eines Teams: Torwart-Muster, Lücken, Vorwärtspässe, Schüsse aller Stangen. Rohzählungen addierbar und je Spieler auf seine Stangen zuschneidbar                                                                                                                                                                                                       |
| `shot-detector.ts`              | Schüsse/Pässe aus schnellen Ballbewegungen, Geschwindigkeit = Strecke / Zeit der Bewegung                                                                                                                                                                                                                                                                       |
| `bead-counter.ts`               | Liest die Zählwerke an den Tischenden: sucht die Perlen im vollen Bild und meldet neue Torzahlen und das Zurückschieben am Satzende |
| `frame-analyzer.ts`             | Verbindet alles pro Videoframe                                                                                                                                                                                                                                                                                                                                  |

## Offline-Modus und Synchronisation

- Spieler, Spiele, Notizen und ältere Scouting-Aufnahmen liegen immer zuerst in IndexedDB auf dem Gerät
  und bekommen dort eine UUID.
- **Ohne Konto** (Anzeige „Lokal“ oben rechts) bleibt die Spielanalyse lokal. Eine eingegebene Stream-Adresse ruft der Browser direkt vom Medienanbieter ab, YouTube- und Twitch-Links über deren Player von `youtube-nocookie.com` und `twitch.tv`.
  Auch die [Tisch-KI](#tisch-mit-ki-erkennen) rechnet auf dem Gerät und verschickt kein Bild.
- **Mit Konto** werden Änderungen per `PUT …/{id}` übertragen und Änderungen anderer Geräte per
  `GET …?since=…` geholt (Spieler, Aufnahmen, Spiele, Notizen; siehe Sync-API). Bei Konflikten gewinnt die
  zuletzt bearbeitete Version, Löschungen werden als Markierung übertragen.
- Ist der Server nicht erreichbar, zeigt die App „Offline (n)“ und überträgt später.
- Lokale Daten gehören dem ersten Konto, mit dem synchronisiert wurde; meldet sich ein anderes Konto an,
  wird erst nach „Alle lokalen Daten löschen“ synchronisiert.

**Teams:** Mehrere Konten teilen sich eine Spielerdatenbank. Wer ein Team anlegt, ist Besitzer und gibt den
Beitrittscode (10 Zeichen) weiter. Spieler, Aufnahmen, Spiele und Notizen mit `teamId` sehen und bearbeiten
alle Mitglieder, egal wer sie angelegt hat; ohne `teamId` bleiben sie privat. Wer austritt oder entfernt wird,
verliert den Zugriff, die Daten bleiben beim Team. Der Besitzer kann nur als Letzter austreten; dann wird das
Team gelöscht, und alles geht als private Daten an die Konten zurück, die es angelegt haben.

**Datenschutz:** Auf der Seite eines Spielers unter „Datenschutz“:

- *Daten exportieren* lädt alles, was die App über ihn weiß, als JSON-Datei herunter: Name, Position,
  Notizen, Aufnahmen und aus jedem seiner Spiele nur die Zählungen seiner Stangen und die für ihn gesetzten
  Markierungen – nichts über Mit- und Gegenspieler.
- *Spieler vollständig löschen* entfernt den Spieler, seine Aufnahmen, Stärken, Schwächen und Markierungen.
  Spiele behalten Ergebnis und Statistik, seine Position wird „offen“. Gelöschtes bleibt nur als leere
  Markierung („Tombstone“) übrig, damit andere Geräte und Teammitglieder die Löschung mitbekommen: ohne Namen,
  Titel, Texte, Zählungen oder Aufstellung – auf dem Gerät wie auf dem Server, der den Inhalt auch dann
  verwirft, wenn ein Gerät ihn noch mitschickt. Die Migration `V5__empty_tombstones.sql` leert die
  Tombstones, die es vorher schon gab; die App leert ihre lokalen beim Start.

Ob für das Anlegen eines Spielers eine Einwilligung nötig ist oder ein berechtigtes Interesse reicht, klärt
die App nicht; sie weist nur beim Anlegen darauf hin.

### Spielvideos speichern und sichern

- „Video als Spiel speichern“ legt die Videodatei, beide Mannschaften, die Tormarken und die
  Auswertung zusammen in IndexedDB ab. Bei einem noch laufenden Scan kannst du später
  „Vollständige Analyse übernehmen“ wählen. Diese Aktion ersetzt die bisherige Auswertung und den
  Spielstand. Manuelle Korrekturen am besten anschließend vornehmen.
- Unter „Spiele“ öffnet eine Tormarke den Vorlauf im gespeicherten Video. „Zeitmarken kopieren“
  erstellt die Liste aus dem gespeicherten Spiel. „Herunterladen“ sichert eine eigene Datei.
  „Lokale Kopie entfernen“ lässt das Spiel mit seiner Statistik bestehen. Ein später wieder
  geöffnetes Original lässt sich mit „Video lokal hinterlegen“ zuordnen. Der Abgleich benutzt
  Dateinamen und Größe.
- Der lokale Speicher ist an Browserprofil und Adresse gebunden. Beim Löschen des Spiels, der
  Website-Daten oder aller lokalen Daten verschwindet auch die lokale Videokopie. Beim Löschen
  eines einzelnen Spielerprofils bleibt das Spielvideo erhalten. Die Videos sind nicht Teil des
  Spielerexports. Vor langen Aufnahmen ausreichend lokalen Platz vorsehen und wichtige Videos
  separat sichern.
- Mit Konto synchronisieren sich Spielmetadaten und Analyse einschließlich Dateiname und Zeitmarken.
  Das Video selbst wird nur auf expliziten Wunsch gesichert. Eine WebDAV-Sicherung bleibt auch
  nach dem Löschen des Spiels im Zielordner und muss dort separat entfernt werden.

**Nextcloud-Teamordner**

1. Registriere ein persönliches Konto mit dem Vereinscode. Der separate Beitrittscode unter
   **Konto → Team** gibt Zugriff auf die gemeinsamen Spiel- und Spielerdaten.
2. Unter **Konto → Nextcloud** lässt sich der automatische Upload pro Gerät aktivieren.
   Er betrifft auch vorhandene Aufnahmen und Videos privater Spiele. Prüfe vorher das
   Einverständnis aller Beteiligten. Ohne Aktivierung bleiben die Medien lokal.
3. Halte die App während der Übertragung geöffnet. Nach einem Verbindungsabbruch kann der
   Upload beim nächsten Abgleich fortgesetzt werden. Sieh bei „Medien offen“ unter Konto nach.
4. Mitglieder der Nextcloud-Gruppe `Kicker-Tracker` können im gleichnamigen Teamordner alle
   archivierten Medien ansehen. Die Gruppe wird unabhängig von den Teams in der App verwaltet.
   Unter „Spiele“ können Personen mit Zugriff auf das Spiel eine fehlende Videokopie aus
   Nextcloud laden. Trainingsvideos und exportierte Clips sind direkt im Teamordner abrufbar.

### Sync-API

| Methode        | Pfad                                                                  | Inhalt                                                                                                                                                    |
|----------------|-----------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------|
| `GET` / `PUT`  | `/api/players[?since=…]`, `/api/players/{id}`                         | Spieler: Name, Position (`attack`/`defense`)                                                                                                              |
| `GET` / `PUT`  | `/api/scouting-recordings[?since=…]`, `/api/scouting-recordings/{id}` | Aufnahmen; `data` = Zählungen als JSON-String (max. 500 000 Zeichen)                                                                                      |
| `GET` / `PUT`  | `/api/games[?since=…]`, `/api/games/{id}`                             | Spiele: Titel, Format (`2v2`/`1v1`), Spieler je Position, Ergebnis (0–99); `data` = Details als JSON-String (max. 500 000 Zeichen)                        |
| `GET` / `PUT`  | `/api/player-notes[?since=…]`, `/api/player-notes/{id}`               | Stärken/Schwächen eines Spielers (`strength`/`weakness`): Bereich, Text, Quelle (`manual`/`auto`), optional Spiel                                         |
| `POST`         | `/api/auth/logout-everywhere`                                         | Alle Tokens des Kontos ungültig machen, auch das der Anfrage (204)                                                                                        |
| `GET` / `POST` | `/api/teams`                                                          | Eigene Teams mit eigener Rolle (`owner`/`member`), Mitgliedern und – nur für den Besitzer – `joinCode`; `POST` mit `name` (1–60 Zeichen) legt ein Team an |
| `POST`         | `/api/teams/join`                                                     | Beitreten mit `code` (Groß-/Kleinschreibung egal); unbekannter Code 404                                                                                   |
| `POST`         | `/api/teams/{id}/code`                                                | Neuer Beitrittscode, der alte gilt nicht mehr; nur der Besitzer (sonst 403)                                                                               |
| `DELETE`       | `/api/teams/{id}/members/{userId}`                                    | Mitglied entfernen (Besitzer) oder selbst austreten; der Besitzer nur als Letzter (sonst 409), dann wird das Team gelöscht                                |
| `GET` | `/api/examples` | Beispielvideos mit Größe und Links zu Video und Kalibrierung, 12 Stunden gültig |
| `GET` | `/api/examples/{datei}` | Beispielvideo oder Kalibrierung über einen dieser Links, auch in Abschnitten (`Range`) |

Die Datenendpunkte erfordern ein Bearer-Token (`POST /api/auth/register`, `/api/auth/login`). IDs vergibt das Gerät;
mit `deleted: true` dürfen Name, Titel, Bereich und Text leer sein, der Server speichert sie ohnehin leer;
Spieler, Aufnahmen, Spiele und Notizen haben eine optionale `teamId` (`null` = privat). Eine ID, die weder
dem eigenen Konto noch einem der eigenen Teams gehört, ergibt 409, eine `teamId` eines Teams, in dem man nicht
Mitglied ist, 403; ein fremder Spieler in einer Aufnahme, einem Spiel oder einer Notiz sowie ein fremdes Spiel
in einer Notiz 400. Ein Team, in dem man nicht Mitglied ist, ergibt 404.

## Lokal starten

Nur Frontend (reicht zum Ausprobieren, Offline-Modus):

Voraussetzung ist Node.js in einer von Angular 22 unterstützten Version. Das Projekt verwendet pnpm 10.34.9; alternativ kannst du npm verwenden.

```bash
cd frontend
pnpm install
pnpm start
```

Alternativ mit npm:

```bash
cd frontend
npm install
npm start
```

Der Dev-Server läuft auf HTTPS mit selbstsigniertem Zertifikat (Kamera braucht einen sicheren Kontext)
und ist im WLAN erreichbar: auf dem Handy die angezeigte `Network`-Adresse öffnen (z. B. `https://192.168.x.y:4200`) und die Zertifikatswarnung bestätigen.

Für Laravel eine eigene lokale MariaDB-Datenbank anlegen und aus `api/.env.example`
eine private `api/.env` mit eigenem Datenbankzugang, zufälligem APP_KEY und Vereinscode
erstellen. PHP 8.5 mit PDO MySQL, mbstring, curl und Zip sowie Composer 2 verwenden.

```bash
cd api
mkdir -p bootstrap/cache storage/framework/cache/data storage/logs
composer install
php artisan migrate
php -S 127.0.0.1:8090 public/index.php
```

Der Dev-Server leitet `/api` an Port 8090 weiter. Der integrierte PHP-Server dient nur der
lokalen Entwicklung. Als bisherige Alternative startet `cd backend && ./gradlew bootRun`
den Java-Dienst mit H2 auf demselben Port.

### Videobeispiele online

Nach der Anmeldung unter „Konto“ stehen auf der Live-Seite unter „Beispiele“ acht Aufnahmen mit Dateigröße,
gespeicherter Kalibrierung und Link zum YouTube-Original an der aktuellen Stelle. Ohne Konto bleiben sie
verborgen, weil die Rechte an den YouTube-Aufnahmen bei deren Urhebern liegen. Die Voranalyse lädt das
ganze Video. Bei bis zu 1,2 GB solltest du dafür im WLAN sein.

Die Dateien liegen in Nextcloud im Ordner `Kicker-Tracker-Beispiele`. Er ist nur zum Lesen für das technische
Konto und die Lesegruppe freigegeben. Ein weiteres Beispiel braucht dort `<id>.mp4`, auf Wunsch die Kalibrierung
`<id>.json`, und einen Eintrag in `frontend/src/app/live/examples.ts`.

### Lokale Videobeispiele

Die optionale Videobibliothek liegt lokal unter `frontend/examples/`. Git ignoriert
diesen Ordner einschließlich Videos, Prüfausschnitten und Kalibrierungen. Nach einem
frischen Klon kannst du den Ordner aus einer lokalen Kopie übernehmen. Eigene Videos
lassen sich auch ohne die Bibliothek über „Video“ öffnen.

Mit `cd frontend && pnpm start:examples` startest du die Bibliothek auf
[localhost:4201](http://localhost:4201/). Sie zeigt Video und 3D-Tisch nebeneinander.
Die lokale Datei `frontend/examples/README.md` beschreibt die Aufnahmen und die Kalibrierung.

Der Server ist nur auf diesem Rechner erreichbar.

## Benutzung

Auf der Live-Seite startest du mit „Quelle wählen“. Die Tasten **1** (Kamera), **2** (Video),
**3** (Foto), **4** (Simulator) und **5** (Stream) funktionieren, solange keine Quelle läuft.
„Kurzanleitung“ oder **?** öffnet die Hilfe. Hier kannst du die Kürzel für Quellen und Hilfe
abschalten. **Esc** schließt die Anleitung. Am Handy öffnet „Quelle wählen“ die Liste der fünf Quellen.
Während der Analyse heißt die Taste „Quelle“. Mit **Esc** oder einem Tipp außerhalb der Liste
schließt du sie, ohne die Quelle zu wechseln.

Der Monitor zeigt unter dem Bild Balltempo, letzten Schuss und Bildrate. **S** steht für Schuss,
**B** für Bande und **P** für Pass. Die Nummern an den Ringen entsprechen den Vorschlägen unter dem
Bild. Rechts (am Handy unter dem Bild) liegen „Analyse“, „Spiel aufnehmen“, „Simulator“
(nur im Simulator) und „Messen“. Weitere Funktionen findest du unter „Einstellungen“ und „Mehr“.

**Original und 3D vergleichen**

Bei Kamera, Video oder Foto schaltet „3D daneben“ nach der Kalibrierung den zweiten Tisch ein.
Links bleibt die Aufnahme, rechts zeigt der Simulator die erkannten Stangen und den sichtbaren Ball.
Auf kleinen Bildschirmen stehen beide Ansichten untereinander. Die Ansicht „Wie im Bild ausrichten“
schätzt Blickrichtung und Neigung aus den Spielfeldecken. Ziehen dreht den Tisch, das Mausrad oder
zwei Finger ändern den Zoom. Auch bei pausiertem Video lassen sich Blickwinkel und Einzelbild wechseln.

Der 3D-Tisch wird aus dem Tischprofil aufgebaut. Die Stangen laufen durch Lager in den Seitenwänden.
Unter „3D-Tisch gestalten“ wählst du den Tisch. Der Browser lädt Three.js bei Bedarf. Ohne WebGL 2
übernimmt eine einfachere Canvas-Ansicht.

„Leonhart“ ist der Standard mit grünen Längsseiten und dunkelgrauen Stirnseiten. „Leonhart“ und
„Ullrich“ verwenden die Maße aus `frontend/src/table-config.ts`. „Garlando“, „Tornado“ und „Bonzini“
haben eigene Maße, Tornado mit drei Figuren auf der Torwartstange.
Jeder Tisch hat seine eigene Figur:

| Tisch | Höhe | Stangenmitte bis Fuß | Merkmale |
|---|---|---|---|
| Leonhart | 114 mm | 72 mm | Runder Kopf mit Schirmmütze, drei Beinringe |
| Ullrich | 112 mm, dargestellt 114 mm | 72 mm | Kantiger Kopf, dünner Hals, Hose |
| Garlando | 113 mm | 73 mm | Kleiner Kopf, breite Schultern, glatt bis zum Knöchel |
| Tornado | 107 mm | 72 mm | Breite Hutkrempe, Scheiben an den Schultern, keilförmiger Fuß |
| Bonzini | 126 mm | 81 mm | Lackierte Aluminiumfigur mit Haaren, Trikot, Hose und Stutzen |

Längen stammen von Händlern ([Leonhart Pro](https://www.kickerkult.de/Leo-Pro-Figur/7055),
[Ullrich](https://shop.ullrichsport.com/kickertisch-zubehoer/figuren/figur-weiss-mit-gewicht/a-10170/),
[Tornado](https://www.kickerkult.de/Tornado-Figur/7086.2),
[Bonzini](https://www.caaa.fr/206-joueur-bonzini-rouge-3760268852069.html)) und von
[kickerbau.org](http://www.kickerbau.org/theorie-figuren-garlando.html). Breiten und Formen sind aus
Produktfotos abgelesen. Breite und Stangenlage des Bonzini sind in Turniervideos gemessen. Die Fußtiefe von
Leonhart, Ullrich und Garlando ist mit rund 26 mm größer als in Wirklichkeit (etwa 16 mm). Die
Erkennung von Beinwinkeln und geklemmten Bällen ist auf diesen Wert abgestimmt.

Ein Wechsel zwischen diesen Maßen baut Simulator und Analyse neu auf und öffnet die Quelle an
derselben Stelle. Ein laufendes Spiel mit Daten wird vorher gespeichert. Während einer Aufnahme
oder Trainingsserie ist der Wechsel gesperrt.

Die App erkennt Leonhart, Garlando, Tornado und Bonzini an den Farben des kalibrierten Tischs und
stellt sich darauf ein. Dafür wertet sie mehrere Bilder über rund zwei Sekunden aus. Über dem Bild steht
dann der erkannte Tisch mit einem Link zurück zum vorherigen. Je Quelle stellt die App höchstens einmal um,
eine Wahl von Hand bleibt bestehen. Läuft schon eine Spielanalyse, Aufnahme oder Trainingsserie, erscheint
nur ein Hinweis zum Umstellen. Ist sich die App nicht sicher oder ist es eine andere Marke, etwa Ullrich,
bleibt der eingestellte Tisch ([Genauigkeit](docs/tischmodell.md#hersteller-erkennen)).
Gestaltungsreferenzen sind die [Leonhart-Torvarianten](https://original-leonhart.com/torvariante/)
und der [Ullrich Tournament](https://shop.ullrichsport.com/tischfussball/ullrich-dtfb-p4p-tournament-kickertisch-tischkicker/a-10005/).

Unsichere Stangen erscheinen blasser. Die Darstellung glättet kleine Positionssprünge und wartet bei
einem Wechsel der Fußrichtung auf weitere Beobachtungen. Live hilft ein Puffer von bis zu 180 ms
bei schnellen Schüssen. Für bereits ausgewertete Videoabschnitte nutzt die 3D-Ansicht direkt die
Bildzeit des Videos, auch in Zeitlupe und bei Rücksprüngen. Bei kurzen Drehungen prüft sie
die Bilder unmittelbar vor und nach der Bewegung. So kann sie auch zeigen, wie sich der Fuß
kurz über einem ruhenden Ball hebt und wieder aufsetzt. Bei einem Kameraschnitt hält
„Standbild · Tisch außer Sicht“ die letzte erkannte Aufstellung fest, bis der Tisch wieder zu sehen ist.
Beim Sprung in einen noch nicht analysierten Abschnitt kann das vorherige Tischbild fehlen.

Verschwindet ein weißer Ball teilweise hinter einer Stange, sucht die App entlang der bisherigen
Bewegung nach dem sichtbaren Rand und berücksichtigt Abpraller an der Seitenbande. Auch beim
Wechsel zwischen zwei Figuren prüft sie beide Seiten der Stange auf Ballränder und Schatten. Bei einem
verdeckten Kontakt an der Fünferreihe prüft sie auch den Schatten im Vergleich zu den Nachbarfiguren.
Auf hellem Rasen kann zusätzlich ein schmaler weißer Rand neben einer farbigen Figur
die Anzeige stützen, wenn er in zwei aufeinanderfolgenden Bildern zu sehen ist.
Diese Schätzung allein löst keinen Schuss und kein Tor aus.
Liegt ein farbiger Ball mit gespeicherter Farbprobe unter einer Stange, reicht der sichtbare Rand
in drei aufeinanderfolgenden Bildern für die Anzeige. Unter einer Figur bleibt er unsichtbar.
„Ball verdeckt · geschätzt“ kennzeichnet solche Positionen. Solange der Ball verdeckt weiterrollt,
bleiben Schuss- und Passvorschläge ausgeblendet. Ohne ausreichende Hinweise verschwindet der Ball.
Bei schnellen Schüssen sucht die App nach zwei zusammenpassenden Bewegungsspuren, die von der
letzten Ballposition ausgehen. So kann sie auch einen Fehlschuss in der 3D-Ansicht zeigen.
Im Video kann sie kurze Lücken bis 135 ms zwischen zwei Messungen nachträglich korrigieren.
Bleibt dieselbe sichtbare Figur unten und passt die Ballposition vor und nach einer Verdeckung
zu ihrem Fuß, kann die App im Replay bis zu fünf Spielsekunden ergänzen.

Andere Lücken bis zu einer Spielsekunde schließt die 3D-Ansicht im Video, sobald der Ball wieder zu
sehen ist. Der geschätzte Weg folgt Ort und Richtung des Balls vor und nach der Lücke
(`live/ball-gap.ts`). In Beispielvideos mit künstlich ausgeblendetem Ball lag er im Mittel 12 mm
daneben, wenn der Ball 0,3 s fehlte, und 34 mm bei knapp einer Sekunde. Der Ball ist 35 mm dick.
Live gibt es kein späteres Bild. Dort rollt der Ball höchstens 0,3 s in seiner letzten Richtung
weiter. Beide Schätzungen erscheinen halb durchsichtig und zählen in keiner Statistik.

Bei schräger Kamerasicht kann eine Stange den eingeklemmten Ball vollständig verdecken.
Im Videoscan prüft die App anhand der kalibrierten Stangenenden, wo das möglich ist.
Bleibt dieselbe Figur sichtbar und hält sie mindestens eine Sekunde nahezu still, kann die
App bis zu zehn Spielsekunden rekonstruieren. Dafür muss der Ball in drei aufeinanderfolgenden
Bildern am selben Fuß wieder sichtbar sein. Die 3D-Ansicht folgt dann der seitlichen Bewegung
der Figur und neigt ihren Fuß zum geschätzten Ball. Ein Schuss, ein Tor, eine anhaltende
Drehung oder eine unterbrochene Bildfolge verhindert diese Ergänzung. Rekonstruktionen zählen
weder als Ballbesitz noch als Beleg für einen geblockten Pass, einen Schuss oder ein Tor.

Die 3D-Ansicht schätzt den Winkel jeder Stange aus dem Umriss ihrer Figuren im Kamerabild
(`vision/figure-angle.ts`). Zeigt das Bein genau von der Kamera weg, ist nur der Kopf zu sehen. Auch
diese Haltung erkennt die App. Spiegelbildliche Haltungen zur Blickrichtung sehen fast gleich aus.
Dann zeigt sie die aufrechtere. Sehr schnelle Drehungen verwischen im Bild und können ungenau sein.
Beim Frontpin berechnet sie die Neigung aus der Fußform, der Stangenhöhe und dem Ballkontakt.
Der bestätigte Kontakt bestimmt auch die Schussrichtung, wenn der Ball zwischen zwei Stangen liegt.
Bei einem farbigen Ball kann die App den Kontakt anhand seines Schattens unter der Figur weiterverfolgen.
Sie vergleicht dazu die Schatten benachbarter Füße. Bei einer Finte kann der Ball an der zuletzt
bestätigten Stelle bleiben, während sich die Stange weiterbewegt. Ein erkannter Schuss beendet
die Schätzung. Beim Sprung ins pausierte Video analysiert die App mit
WebCodecs bei Bedarf bis zu rund zehn Spielsekunden vor und nach dem Ziel, um den Kontakt zu prüfen.
Unter „Mehr“ und „Im Simulator nachstellen“ kannst du
die erkannte Situation selbst weiterspielen.

**Tore im Video nachspielen**

Nach dem Öffnen und Kalibrieren einer Videodatei prüft die App die Bilder der Reihe nach auf Tore.
Die Voranalyse läuft lokal weiter, auch wenn du das Video pausierst oder springst. „Analyse pausieren“
und „Analyse fortsetzen“ erhalten die bisherigen Kapitel und den Fortschritt im offenen Tab. Wenn der
Browser die Voranalyse nicht unterstützt, werden Szenen beim Abspielen erfasst. Dabei können schnelle Schüsse
fehlen. Eine andere Datei, eine geänderte Kalibrierung, Analyseauflösung oder Zeitlupenangabe startet
die Auswertung von vorn. Die Liste gilt für die geöffnete Datei und bleibt im Arbeitsspeicher.
Für schnelle rote Bälle prüft die App nach einer Spur am Fuß, ob sich die Farbe im Schussweg
und dann am Tor verändert. Weitere Bilder helfen, Abpraller auszuschließen. Ton und eingeblendete
Spielstände fließen nicht in die Torwertung ein.

- Unter dem Video wählst du mit „Tempo“ zwischen 0,1×, 0,25×, 0,5× und 1×. Die Wahl gilt auch
  im Tor-Replay. Zeitmarken und gemessene Geschwindigkeiten bleiben dabei gleich.
- Klicke auf eine Tormarke. „Kurzreplay“ zeigt bis zu vier Spielsekunden vor dem Schuss mit der
  3D-Ansicht daneben. „Ganzer Spielzug“ beginnt am vorherigen Tor, beim ersten Tor am Videoanfang.
  Beide Ausschnitte lassen sich mit dem Zeitregler und „Schleife“ wiederholt untersuchen.
- „Aufstellung“ pausiert vor dem Schuss. „Schuss“ springt zur ersten erkannten Bewegung. Ist der
  Abschuss unklar, führt „Letzte Sichtung“ zum letzten Ballkontakt im Bild. Mit ← und → kannst du
  einzelne Bilder vergleichen. Der kurze Zeitregler, „Schleife“ und ¼× helfen bei der Detailansicht.
- „Ballweg“ zeigt gemessene Positionen und Bewegungsspuren. Gestrichelte Abschnitte markieren
  Schätzungen, etwa den Weg zur Torlinie. „Linien“ schaltet die taktischen Vorschläge separat um.
  Ein ≈ bei der Schussart weist auf eine teilweise verdeckte Vorbereitung hin.
- „Zurück zum Video“ beendet das Tor-Replay und behält das gewählte Tempo bei. Wiedergaben im Tor-Replay und die
  Hintergrundsuche tragen keine zusätzlichen Tore in die laufende Spielanalyse ein.
- „Zeitmarken kopieren“ erzeugt Text mit Minuten und Sekunden zum Einfügen in eine Videobeschreibung.
  Mit „In Zeitmarken aufnehmen“ kannst du einzelne Szenen aus der kopierten Liste ausschließen und
  weiter im Replay ansehen. Auch ein Ball, der in einer Spielpause ins Tor fällt,
  kann eine Marke auslösen. Zwischen Kamera und Spielfeld verdeckte Stellen bleiben unsicher.

**Kamera und Streams aufnehmen**

1. „Kamera“ öffnen oder über „Stream“ einen Link zu YouTube oder Twitch (Kanal, Video oder Clip)
   oder eine direkte Video- oder HLS-Adresse angeben. YouTube und Twitch spielen im eingebetteten
   Player. Der Browser fragt einmal, ob du diesen Tab teilen möchtest, ausgewertet wird nur der Player ([Element Capture](https://developer.chrome.com/docs/web-platform/element-capture)).
   Das geht in Chrome und Edge ab Version 132 am Computer. Danach das Video im Bild starten und ganz sichtbar
   lassen, sonst pausiert die Analyse. Zeigt die Aufnahme zuerst nur die Spieler, sucht die App weiter, bis der
   ganze Tisch im Bild ist. Andere Browser zeigen das Video ebenfalls im Bild, können es aber nicht
   auswerten. Bei direkten Adressen auf fremden Domains müssen die Medien und bei HLS alle Segmente den [CORS-Zugriff](https://github.com/video-dev/hls.js#cors)
   erlauben. Für andere Seiten und Videos ohne Einbettung den Player in einem separaten Tab möglichst bildfüllend
   öffnen und „Tab oder Fenster teilen“ verwenden. Die [Browserfreigabe](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
   muss für jede Sitzung erteilt werden. Manche eingebetteten Browser unterstützen die Auswahl
   nicht.
2. Tisch und Seiten kontrollieren. „Spieler zuordnen“ blendet Schaltflächen an den Griffseiten ein.
   Dort 1 gegen 1 oder 2 gegen 2 wählen und Spieler aus der Datenbank zuordnen. Im Doppel lassen
   sich Sturm und Abwehr getrennt besetzen.
3. „Spiel mit Video aufnehmen“ startet die Zeitmessung und die Aufnahme des Quellbildes ohne
   Ton und ohne Analyse-Overlay. Tore werden automatisch markiert. Der Titel und die Besetzung
   gelten für das ganze Spiel. Die manuelle Beobachtung unter „Spiel aufnehmen“ bietet weiterhin
   Positionswechsel und Markierungen mit kurzen Clips.
4. „Stopp & speichern“ schließt das Spiel ab. Auch beim Ende der Quelle wird gespeichert.
   Während der Aufnahme den Tab geöffnet und sichtbar lassen. Der fertige Film wird erst beim
   Stoppen lokal abgelegt. Bei zu wenig Speicher lässt sich die Datei herunterladen.

Die Bildanalyse läuft regelbasiert im Browser. Nur den Tisch findet auf Wunsch ein kleines
[neuronales Netz](#tisch-mit-ki-erkennen), ebenfalls im Browser. Die Bildanalyse nutzt Farben, Kanten, kalibrierte
Geometrie und zeitliche Verläufe. Für schnelle Schüsse möglichst mit 60 Bildern pro Sekunde und
guter Beleuchtung aufnehmen. Bei niedriger Bildrate oder hoher Auslastung können Schüsse fehlen
oder Abpraller als Tore erscheinen. Der Scan einer gespeicherten Aufnahme verarbeitet die
verfügbaren Bilder der Reihe nach. Er verändert die archivierte Live-Wertung nicht automatisch.

**Spielzüge nachprüfen**

„Spielzüge“ zeigt unter dem Video die bisher erkannten Schüsse und Passversuche. Ein Klick springt
in die Vorbereitung. Mit „Pässe“, „Angekommen“ oder „Gescheitert“ kannst du die Szenen filtern.
Die App vergleicht Abspiel, Flugrichtung und Annahme. Sie unterscheidet etwa 5 → 3 und 2 → 5.
Bei einem Block kann der Ball zwischen den Reihen bleiben, an die eigene Reihe zurückkommen
oder vom Gegner übernommen werden. Eine kurze Berührung an der Zielreihe allein gilt noch nicht
als Annahme. Die Quote für 5 → 3 wird getrennt von Abwehrpässen berechnet. Absicht und
Fehlerursache lassen sich daraus allein nicht ableiten. Unbestätigte Wechsel und unklare Annahmen bleiben aus den Passquoten heraus, bis du sie
bei „Spiele“ unter „Nachbearbeiten“ bestätigst oder korrigierst.

Bei Schüssen zeigt die App die seitliche Bewegung von Torwart und Zweierreihe in den letzten
2,5 Sekunden vor dem Abschuss. Ein Rhythmus erfordert mindestens vier Richtungswechsel mit
ähnlichen Abständen. Ein Fuß auf der geschätzten Schusslinie beschreibt eine mögliche Deckung im
Moment des Abschusses. Ob der Ball die Figur traf, prüfst du im Video.

**Ohne Tisch spielen**

Auf der Live-Seite „Simulator“ wählen. Der virtuelle Tisch speist einen automatisch kalibrierten
Videostrom in die Erkennung ein. Ein Blick von oben hilft beim Platzieren vor dem Tor.
Der Ball prallt an Banden, Pfosten und Figurenfüßen ab. Verschiebst oder drehst du eine Stange, kann
ein Fuß den Ball mitnehmen oder wegstoßen. Nur Tische mit Eckrampen lassen den Ball aus der Ecke rollen.

Im Tab „Simulator“ wählst du unter „Kameraperspektive“ die Sicht von oben, hinter einem Tor
oder von einer Spielerposition. „Übersicht“ stellt die Startansicht wieder her. Sobald du
Drehung, Neigung (10°–90°) oder Zoom selbst einstellst, zeigt die Liste „Freie Ansicht“ an,
bis die Kamera wieder einer Vorgabe entspricht.

Wähle „Kamera bewegen“ und ziehe direkt im Bild, um den Tisch zu drehen und zu neigen.
Mit zwei Fingern oder dem Mausrad kannst du zoomen. Im Modus „Ball spielen“ hältst du zum
Drehen und Neigen die rechte oder mittlere Maustaste oder die Alt-Taste gedrückt.
Mit der Umschalttaste bewegst du die Kamera mit einem Viertel der Geschwindigkeit.
Die Regler für Drehung und Neigung arbeiten in 0,5°-Schritten. Das Bild bleibt auf dem Handy
im Hochformat quadratisch und hat sonst das Format 4:3. Beim Drehen bleibt der Maßstab
gleich, beim Neigen passt er sich stufenlos an.

Im Modus „Ball spielen“ setzt Klicken den Ball, Ziehen bewegt ihn, schnell
wischen und loslassen schießt; einfach loslassen (oder langsam) legt ihn ab, er bleibt liegen. Eine Figur
ziehen verschiebt die Stange (Torwart nur bis vor den Pfosten). Eine Stange antippen – die Stange selbst
oder eine ihrer Figuren, ohne zu ziehen – klappt sie hoch oder wieder runter; dasselbe geht mit „Stangen
hochklappen“ im Tab „Simulator“: ihre Figuren liegen flach (Fuß nach hinten, Kopf nach vorn), der Ball
rollt darunter durch, und die Analyse erkennt sie als hochgeklappt – sie blocken keine Linie mehr (gestrichelt
im Overlay). Aus großer Entfernung (Stangen am anderen Ende bei Kamera hinter dem Tor) wird das nicht immer
erkannt.
Die Griffe sitzen wie am echten Tisch auf der Seite des Spielers, dessen Figuren zum gegnerischen Tor schauen. „Wurf (Soll)“ zeigt die echte Geschwindigkeit zum
Vergleich mit dem gemessenen Wert. Schüsse, die den Pfosten innen streifen, gehen rein.

**Overlay:** Jede offene Linie wird als Schusskanal gezeichnet (grün = Schuss, gelb = Bande, blau = Pass):
am Ball genau ballbreit, am Ziel so breit wie die offene Lücke. Die dünne Linie darin ist die sicherste Bahn
durch die Mitte der Lücke. Eigene und gegnerische Figuren blockieren, außer auf hochgeklappten Stangen; liegt der Ball direkt unter einer
Stange, gehört er dieser Stange, liegt er tot zwischen zwei Stangen, der näheren. Ein liegender Ball behält
seine Linien, auch wenn er unter einer Figur verschwindet oder lange liegt; nur ein fliegender Ball hat keine.
Im Tab „Analyse“ lässt sich jede Linienart einzeln abschalten: Schüsse, Bandenschüsse, Pässe, beste
Ballposition, Ballspur.

**Beste Ballposition:** Die weiße Linie am Ball zeigt, wohin die Figuren der Stange den Ball entlang der
Stange bringen können – auch durch Weitergeben an die nächste Figur, über die ganze Tischbreite, soweit
die Wege der Figuren aneinander anschließen (der Torwart kommt nur so weit wie sein Stangenweg). Für jede
Position darauf rechnet die App die Lücken gegen die Figuren, wie sie
gerade stehen, und markiert je Spielzug (Schuss, Bande, Pass) die Position mit der größten Lücke mit einem
Ring und Pfeil; die Bahn von dort ist gestrichelt. Unter dem Bild steht z. B. „Schuss 2,5 cm ziehen – Lücke
9,5 cm“ (ziehen = zum Spieler an den Griffen hin). Bei fast gleich großen Lücken gewinnt der kürzere Weg.
Ein gerader Schuss (parallel zum Tisch, z. B. Pin-Shot) geht immer vor: „Schuss schräg“ erscheint erst nach
allen geraden Lücken, die die Stange erreicht.
Der Regler „Beste Positionen je Spielzug“ (Tab „Analyse“, 1–5, vorbelegt 3) zeigt weitere Positionen, jede
durch eine andere Lücke (Banden über verschiedene Seitenwände zählen getrennt). Sie sind nummeriert – im Bild
neben dem Ring und in der Liste darunter –, die beste kräftig, die weiteren blasser. Gibt es nur eine
Lücke, bleibt es bei einer Position.

**Eigener Tisch – `frontend/src/table-config.ts`:** Alle Maße des Tisches stehen in dieser einen Datei (in cm, Dezimalpunkt wie `3.52`, mit Messanleitung in den Kommentaren; die App rechnet intern in
mm): Spielfeld, Tor, Ball, Korpus, Stangen (Position, Länge,
Figurenpositionen am Anschlag, Weg von Anschlag zu Anschlag), Figur und die Linien auf dem Spielfeld.
Vorbelegt mit dem Leonhart Pro Tournament; Analyse, Simulator und Kalibrier-Vorschau verwenden diese Werte.
Die Leonhart-Referenzwerte für die Tests liegen getrennt in `vision/leonhart.ts`.

**Spielfeld-Markierungen:** Die Linien (Mittelkreis, Straf- und Torräume, Halbkreise, Orientierungspunkte)
sind ebenfalls in `table-config.ts` einstellbar; vorbelegt aus einem Foto des Leonhart-Felds (±1 cm). Der
Simulator zeichnet sie, und die Kalibrier-Vorschau blendet sie ein: liegen sie auf den echten Linien,
stimmt die Kalibrierung.

**Hell/Dunkel:** Sonne/Mond oben rechts schaltet das Design um; die Wahl bleibt gespeichert, ohne Wahl
folgt die App der Systemeinstellung.

**Kamera schräg hinter dem Tor**

Lass möglichst alle Stangen im Bild und die Kamera während des Spiels fest stehen.
Nach einem Standortwechsel oder bei einer alten Kalibrierung prüft „Tisch erkennen“ das aktuelle
Bild neu. Erst „Kalibrierung speichern“ ersetzt die vorherige Einstellung. Wenn das Ergebnis
abweicht, unter „Kalibrieren“ die vier Ecken und die vier Stangenenden korrigieren.
Bei vertauschter Längs- und Querseite hilft „Drehen“.

Wechselt die Übertragung zwischen mehreren festen Kameras, lernt die App mit der Tisch-KI jede in etwa einer Sekunde und erkennt
sie danach am Bild wieder. Zeigt eine Kamera nur einen Teil des Tisches, steht im Bild „Tisch nicht ganz im Bild“,
und die Auswertung pausiert. „Kamerawechsel folgen“ unter „Analyse“ › „Einstellungen“ schaltet das ab.
[So funktioniert das Tischmodell](docs/tischmodell.md).

#### Tisch mit KI erkennen

„Mit KI erkennen“ findet die Ecken des Spielfelds, alle acht Stangen und die Teamfarben mit einem kleinen neuronalen
Netz. Es gehört nicht zum normalen Laden der Seite: Beim ersten Klick fragt die App, ob sie es herunterladen darf
(einmalig rund 5 MB). Danach liegt es im Speicher dieses Browsers, rechnet nur auf dem Gerät und funktioniert auch
ohne Internet. Ab dann hilft es auch beim automatischen Kalibrieren und folgt Kamerawechseln. Eine neue Fassung holt
die App selbst nach. Unter „Mehr“ › „Tisch-KI“ lässt es sich wieder entfernen.

Zum Download gehören auch kleine [Zusatznetze](docs/tischmodell.md#zusatznetze). Sie schätzen, wo der Ball liegt, solange
ihn eine Figur oder ein Arm verdeckt. Solche Stellen sind halb durchsichtig oder mit „≈“ markiert und zählen in keiner
Statistik. Ein weiteres sieht am Griff, ob ein geklemmter Schuss ein Pinshot oder ein Jet war. Unter „Analyse“ ›
„Einstellungen“ lassen sie sich abschalten.

Eine gespeicherte Kalibrierung bleibt, bis du die neue speicherst. Den Hersteller erkennt die App getrennt davon, auch
ohne das Netz. Hat der erkannte Tisch andere Maße, bietet sie das Umstellen an. Genauigkeit, Tempo und der Vergleich mit einem
bezahlten KI-Dienst stehen im [Tischmodell](docs/tischmodell.md#vergleich-mit-einem-bezahlten-ki-dienst).

**Schussart:** Pull/Push aus der seitlichen Bewegung vor dem Schuss (zum Spieler hin = Pull), „Pin“ wenn der
Ball 1–6 cm vor der Stange unter dem Fuß lag, „Backpin“ wenn er mindestens 0,3 s dahinter ruhte, gerade (< 6°),
schräg oder Bande. Eine Heuristik aus der Ballbahn – die Kamera sieht den Ball, nicht den Fuß. Mit den
[Zusatznetzen](docs/tischmodell.md#zusatznetze) steht statt „Pin“ auch „Pinshot“ (offene Hand) oder „Jet“ (Griff am
Handgelenk), wenn die Hand gut zu sehen war.

**Replay und Aufnahme:** Die App hält die letzten 3 s (verkleinert) im Speicher. Nach jedem Schuss ist
„Replay“ aktiv: Zeitlupe ¼/½/1×, Linien wie im Moment des Abschusses, Vergleich der getroffenen mit der
größten offenen Lücke, „Als Video speichern“. „Mehr“ › „Aufnahme“ zeichnet das Bild samt Linien auf; „Stopp & speichern“
speichert die Datei (MP4, sonst WebM).

**Spielanalyse (Tab „Spiel aufnehmen“):** Titel eingeben, „2 gegen 2“ oder „1 gegen 1“ wählen und die Spieler den
Positionen zuordnen (offen lassen geht auch; neue Spieler direkt hier anlegen). Video laden (kalibriert sich
selbst) oder live filmen, „Beobachten“. Danach schrumpfen Titel und Aufstellung auf eine Zeile („Aufstellung ändern“ öffnet sie wieder), und die Markierungen erscheinen. Erkannte Tore zählen für das
Ergebnis, ± korrigiert es. Verschieben die Spieler am Tisch die Perlen des Zählwerks, zählt die App [Tore und Sätze](docs/spielanalyse.md#tore-und-sätze-vom-zählwerk) mit. „Spiel
speichern“ legt das Spiel an und notiert bei jedem zugeordneten Spieler, was das Spiel über ihn zeigt; wer
das nächste Video lädt, speichert das laufende Spiel automatisch. Läuft ein Video von vorn, pausiert die
Beobachtung, damit nichts doppelt zählt; Schüsse und Tore zählen auch beim Hin- und Herspulen nur einmal. *Positionswechsel* (2 gegen 2): Tauschen Stürmer und Abwehr eines Teams, „Heim tauscht“ bzw.
„Gast tauscht“
drücken. Die Zählung läuft dann in einem neuen Abschnitt weiter; gespeichert wird die Aufstellung zu
Spielbeginn und je Abschnitt, welche Teams getauscht stehen (`GameData.segments`, `teams` ist die Summe).
Statistik, Stärken/Schwächen, Szenen, Kopf-an-Kopf und Export gehen je Abschnitt an den, der dort stand.
Unten je Team: Schüsse der 3er, Pässe 5 → 3, Torwart & Lücken; „Alle Schüsse“ zeigt die Schuss-Statistik (Tempo je Stange, Ziel-Drittel, Verlauf, Schussarten) beider Teams. Alle Angaben je Team aus
Sicht des
Gegners: „nah“ ist dessen Griffseite.

- *Torwart & Lücken* (gezählt, solange die 3er des Gegners den Ball hat): wie oft jede gerade Schusslinie
  an Torwart und 2er vorbei offen war; wie oft und wie lange die Lücke je Drittel aufgeht (ein Drittel gilt
  als offen, wenn mindestens die Hälfte seiner Linien frei ist); wo der Torwart steht. Bewegungsmuster:
  Stopps (≥ 0,2 s ruhig) werden zu Dritteln, daraus die häufigsten Abfolgen („Mitte → fern → Mitte“), wohin
  er von wo meistens geht, wie lange er stehen bleibt und wie regelmäßig, und ob er dem Ball folgt.
- *Pässe 5 → 3*: jeder Pass der 5er mit Startdrittel, Art (gerade, schräg, Bande) und Zieldrittel an der
  3er; angekommen, wenn die eigene 3er den Ball binnen 2 s unter Kontrolle hat.

**Spieler und ihre Stärken & Schwächen (Seite „Spieler“):** Jeder Spieler bekommt aus einem Spiel nur die
Stangen, die er gespielt hat (2 gegen 2: Stürmer 5er und 3er, Abwehr Torwart und 2er; 1 gegen 1 alle).
Automatisch erkannt werden – sobald genug Szenen da sind (z. B. 5 Schüsse, 5 Pässe, 20 s Abwehr):
Torquote und Tempo der 3er, ausrechenbare Schüsse (≥ 60 % in ein Drittel), viele Schüsse daneben, viele
Schussarten; sicheres oder unsicheres und vorhersehbares Passspiel 5 → 3; festes Torwart-Muster, fester
Rhythmus, folgt dem Ball oder kaum; oft offenes Drittel bzw. gut abgedecktes Tor; Gefährlichkeit von
Torwart und 2er; wie viele Schüsse des Gegners reingehen. Die Liste zeigt jede Erkenntnis einmal – „aus
allen Daten“ und/oder „in n Spielen erkannt“ –, dazu eigene Notizen (Stärke/Schwäche, Bereich, Text).
In einzelnen Spielen Erkanntes lässt sich verwerfen. Wird die Aufstellung eines Spiels nachträglich
geändert, wandern seine Erkenntnisse zu den richtigen Spielern. Ältere Scouting-Aufnahmen eines Teams
zählen weiter zur Statistik ihres Spielers.

- *Wie sicher:* Jede Erkenntnis aus allen Daten trägt „deutlich“, „wahrscheinlich“ oder „unsicher“ – bei
  Anteilen danach, wie weit der Wert von der Grenze der Regel liegt gemessen an der Zahl der Szenen (Standardfehler), bei Durchschnitten nach der Zahl der Werte (ab 8 wahrscheinlich, ab 15 deutlich),
  bei
  Lücken und Torwart nach den Sekunden Abwehr (ab 30 bzw. 60 s).
- *Szenen als Beleg:* Unter jeder Erkenntnis „Szenen (n)“: die Momente aus allen Spielen, auf denen sie
  beruht (z. B. die verschossenen Schüsse bei schwacher Torquote, die Lücken des oft offenen Drittels, die
  Gegentore). „ansehen“ spielt den Szenen-Clip ab, wenn einer die Szene zeigt (siehe unten); sonst öffnet
  es die Live-Seite und springt im Video 1,5 s vor die Szene. Wenn keine lokale Kopie verfügbar ist,
  fordert die App zum Öffnen der Originaldatei auf.
- *Überholt:* Erkenntnisse aus Spielen, die die letzten drei Spiele des Spielers nicht mehr zeigten, stehen
  blass unten mit „zuletzt nicht mehr“.
- *Wartezeit und Rhythmus:* Wie lange die 3er den Ball hält, bevor sie schießt (ab dem Moment, in dem der
  Ball an der Stange unter Kontrolle ist, Ziehen und Schieben eingeschlossen), und die 5er vor dem Pass – im
  Schnitt auf der Spielerseite, in den Statistiken und im Vergleich. Wartet ein Stürmer fast immer gleich
  lang, ist das eine Schwäche („Schießt im festen Rhythmus: nach etwa 2,0 s an der 3er“).
- *Verlauf:* je Kennzahl eine kleine Kurve über die Spiele (Wertung, Torquote, Tempo, Wartezeiten,
  Passquote, offene Lücken, Gegentore), mit „zuletzt besser/schwächer“ (letzte 3 Spiele gegen die davor);
  „Als Tabelle“ zeigt alle Werte.
- *Wo er hält und wo nicht:* die Schüsse des Gegners in den Spielen, in denen der Spieler hinten stand, nach
  Drittel und Linie (gerade, schräg, Bande): wie viele drin, Anteil gehalten.
- *Markierungen:* im Tab „Spiel aufnehmen“ während der Beobachtung per Knopf („Fehler“, „Ballverlust“, „Starker
  Block“, „Torchance“, „Guter Pass“, „Glück“ oder eigener Text) – für den Spieler am Ball oder einen
  gewählten. Sie stehen beim Spieler gezählt und mit Szenen, und im Spiel unter „Szenen“.
- *Wertung:* Elo-ähnlich aus allen Ergebnissen (Start 1500): ein Team zählt mit dem Mittel seiner Spieler,
  beide Spieler eines Teams gewinnen oder verlieren gleich viel; ein Sieg gegen Stärkere bringt mehr.
- *Gegner-Briefing* (Knopf auf der Spielerseite): seine Schwächen zum Ausnutzen und Stärken zum Aufpassen,
  was gegen ihn trifft (beste Drittel/Linien), seine Gewohnheiten (Lieblingsschuss, Wartezeiten, Pass,
  Torwart-Muster) und der direkte Vergleich mit einem anderen Spieler: Bilanz, Spiele, wer wie oft gegen wen
  traf.
- *Vergleichen* (Seite „Spieler“): zwei Spieler nebeneinander – Wertung, Torquote, Tempo, Wartezeiten,
  Lieblingsdrittel, Passquote, Torwart-Muster, offene Lücken, Gegentore, Zahl der Stärken und Schwächen.

**Szenen eines Spiels:** Auf der Spielseite alle Momente mit Zeit (im Video bzw. seit Beobachtungsbeginn):
Tore, Schüsse, Pässe, Lücken (ab 0,3 s), Torwart-Läufe, Markierungen – filterbar, jeweils mit Spieler und
„ansehen“.

**Spiel nachbearbeiten:** „Nachbearbeiten“ bei den Szenen listet alle erkannten Schüsse und Pässe mit Zeit:
ansehen (Clip oder Video), bei Schüssen die Stange ändern und „Tor“ an- oder abwählen, bei Pässen
„angekommen“, und löschen, was keiner war. Statistik und die im Spiel gefundenen Stärken/Schwächen werden
neu berechnet; „Tor“ und das Löschen eines Tors ändern auch den Spielstand. Nach Positionswechseln wird der
Abschnitt korrigiert, in dem der Schuss lag.

**Szenen-Clips:** Beim Beobachten schneidet die App jedes erkannte Tor (vom Schuss 1,2 s davor bis 0,4 s
nach dem Tor) und jede Markierung (die 2,8 s davor) aus den zuletzt analysierten Bildern und speichert sie
mit dem Spiel: 320 px breite JPEG-Bilder, 20 pro Sekunde, etwa 250–350 KB je Clip, höchstens 30 je Spiel.
„ansehen“ spielt sie ohne Video ab – in Zeitlupe (½×, ¼×) und Bild für Bild –, auch bei live analysierten
Spielen, die kein Video haben; jede andere Szene, die in einen Clip fällt (z. B. der Schuss vor dem Tor),
ebenso. Die Clips zeigen den Tisch und bleiben auf dem Gerät (zu groß zum Synchronisieren, nicht im Export
eines Spielers). Sie verschwinden mit ihrem Spiel, ein Markierungs-Clip mit seiner Markierung (also auch,
wenn der Spieler gelöscht wird – auch von einem anderen Gerät aus); „Konto“ zeigt ihren Platzbedarf und
löscht sie auf Wunsch alle.

**Team (Seite „Konto“, mit Konto):** „Team gründen“ zeigt dem Besitzer einen Beitrittscode, die anderen
treten mit „Beitreten“ bei; die App holt dann alle Daten des Teams. „Neue Spieler und Spiele speichern für“
wählt, ob neue Daten privat bleiben oder ins Team gehen (Notizen zu einem Team-Spieler gehen immer ins
Team); „Meine bisherigen Daten mit dem Team teilen“ verschiebt alles Private ins Team. Wer austritt oder
entfernt wird, verliert die Team-Daten auch auf seinen Geräten; der Besitzer kann Mitglieder entfernen und
einen neuen Code erzeugen, als Letzter das Team auflösen.

**Tisch einmessen (Tab „Messen“):** Kamera möglichst von oben, sauber kalibriert. „Einmessen“ tippen und jede
Stange 2–3 Mal langsam von Anschlag zu Anschlag schieben. Die App sucht dabei über den eingestellten Weg
hinaus (60 mm) und setzt jede Figur einzeln (±20 mm). Im Simulator liegen die Ergebnisse innerhalb von etwa
1 cm. „Für table-config.ts kopieren“ liefert den kompletten `rods`-Block in cm.

**Automatische Kalibrierung:** Im Schritt „Ecken“ findet „Automatisch erkennen“ das Spielfeld über seine
Farbe (die Ausrichtung danach wie gewohnt prüfen), im Schritt „Heim-Team“ liest „Teamfarben automatisch“ die
Farben von den Figuren. Klappt es nicht, wie bisher antippen. Bei schräger Kamera vorher die Stangenenden
antippen, dann treffen die Farbproben die Figuren besser.
Die Ecken kommen aus einer groben Feldfläche (Farbe, grobes Raster), danach wird jede Seite in voller
Auflösung nachgemessen: quer zur Kante, wo die Feldfarbe beginnt, als Gerade eingepasst (Stangen, Figuren
und Ball fallen als Ausreißer heraus) – die Ecken sind die Schnittpunkte, auch wenn eine Stange die Ecke
selbst verdeckt. Wo die Kante an der Wand endet, zählt das vor dem Rand einer Stange, die über ihr liegt.
Die Teamfarben stammen aus Proben auf der Stangenachse (Figurenkörper; Stangenmetall fällt heraus).
Bei neuen Videos, Fotos und Kameras sucht die App die Stangenenden selbst
(`vision/rod-calibration.ts`). Dazu vergleicht sie helle und dunkle Streifen mit dem erwarteten
Stangenmuster. Der Mittelkreis und die Spielfeldlinien helfen, die Lage einer verdeckten Kante
zu schätzen. Bei schräger Kamera verdeckt die nahe Bande den Rand des Spielfelds, bei Blick über
eine Ecke sogar zwei Ränder. Bestätigt die jeweils gegenüberliegende sichtbare Kante die aus den Stangen
berechnete Kamera, ergänzt die App den verdeckten Rand höchstens so weit, wie die Bande ihn verdecken kann. Aus der Spielfeldebene und der Stangenhöhe ergibt sich die Ebene der Ballmitte.

**Sichtbarkeit und Tore**

Die Ballerkennung berücksichtigt die perspektivische Ballgröße und blendet die Stangen und den von
der Bande verdeckten Bereich aus. An Linien und Punkten prüft sie zusätzlich, ob die helle Fläche
rund und groß genug ist. Ein neuer Ball muss sich bei einer zweiten Messung bestätigen.
Ein gestrichelter Kreis im Original zeigt die geschätzte Position. Bei freier Bewegung endet die
Schätzung spätestens 0,2 Sekunden nach der letzten Messung. Bei einem Frontpin können sichtbare
Ballränder und die Haltung der Figur eine längere Schätzung stützen.

Bei schnellen Schüssen prüft die App auch kurze Bewegungsspuren in mehreren
Bildern. Für einen langsamen Einroller kann eine vorübergehende Aufhellung hinter der Torlinie
den Treffer bestätigen. Nach der letzten Beobachtung wartet die App je nach Bildabstand 0,4 bis
0,6 Sekunden auf einen Abpraller. Die Zeitmarke bleibt beim Anflug. Wähle bei Bedarf im Tab „Analyse“
unter „Einstellungen“ ein Abspieltempo von 0,5×. Den Faktor „Zeitlupe“ nur für eine tatsächlich
verlangsamt aufgenommene Datei ändern.

**Ton bei offener Lücke:** Tab „Analyse“ › „Einstellungen“. Piept (und vibriert am Handy), sobald ein gerader
Schuss aus der aktuellen Ballposition reingehen würde – als Timing-Hilfe für Pin-Shots.

**Kamera und Video:** Alle Analysefunktionen (Linien, beste Ballposition, Schalter, Schussmessung,
Spielanalyse) laufen mit Kamera und Videodatei genauso wie im Simulator; nur Ansicht/Kamera bewegen und Ball
setzen gibt es naturgemäß nur im Simulator. Ein angehaltenes Video wird weiter analysiert: Schalter
umlegen oder spulen zeigt die Linien für das stehende Bild. Meldet der Browser nach der Freigabe
mehrere Kameras, lässt sich die aktive Kamera unter der Quellenauswahl wechseln.

**Kalibrierung je Quelle:** Jedes Video merkt sich seine eigene Kalibrierung (nach Dateiname und Größe),
jede Kamera ihre. Die App sucht beim Öffnen und bei laufendem Video auch nach einem Vorspann
nach Spielfeldecken, Stangenenden und Teamfarben. Neben weißen Bällen kann sie gelbe und rote
Bälle über wiederkehrende runde Farbflächen erkennen. Falls Figuren oder Aufdrucke ähnlich aussehen,
hilft die Auswahl „Ball“ unter dem Bild (Weiß / automatisch, Gelb oder Rot) oder beim Kalibrieren
ein Tipp auf den Ball. Bei einem Kameraschnitt wird die bisherige Ballspur verworfen,
wenn die kalibrierte Spielfläche verschwindet. Die Heim-Seite rät die App. Stimmt
sie nicht, unter „Kalibrieren“ die Seiten tauschen. Ohne Kalibrierung steht direkt unter dem Video ein
Hinweis mit „Kalibrieren“; fehlen die Linien, steht dort der Grund (Ball nicht erkannt, Ball rollt).

**Foto einer Spielsituation:** Live-Seite › „Foto“ und ein Bild wählen (Handyfotos werden richtig
gedreht). Die App versucht, neue Fotos direkt zu kalibrieren. Bei Bedarf die Stangenenden und
Teamfarben von Hand korrigieren. Danach zeigt es Linien und beste Ballpositionen wie
ein stehendes Videobild. „Mehr“ › „Im Simulator nachstellen“ (geht auch mit einem Video- oder Kamerabild) startet
den Simulator mit derselben Situation: jede Stange so verschoben wie im Bild, hochgeklappte Stangen oben,
der Ball liegt still an seiner Stelle. Die Teamfarben bleiben wie im Foto (grünes Team grün). Was im Bild
nicht zu sehen war – z. B. eine schwarze Figur vor der dunklen Torwand oder ein verdeckter Ball –, steht
als Hinweis über dem Bild; solche Stangen stehen in der Mitte. Im Simulator-Test (Foto von oben) liegen die
Stangen auf etwa 1 cm genau.

**Händigkeit der Kalibrierung:** Die Ecken werden jetzt so zugeordnet wie bei einem echten Tisch von oben (jeder Spieler hat sein Tor links). Früher gespeicherte Kalibrierungen waren gespiegelt –
Griffseiten,
„ziehen/schieben“ und „nah/fern“ vertauscht – und werden beim Laden automatisch richtig herum gedreht.

**Bild für Bild:** Unter dem Video liegen Zeitleiste, Abspielen/Pause und Schritte um ein oder zehn Bilder
vor und zurück (Tastatur: ← / →, mit Umschalt zehn Bilder, Leertaste Abspielen/Pause). Jedes Bild wird
analysiert, die Linien gelten also für genau dieses Bild. Ein Schritt landet auch bei unregelmäßigen
Bildabständen (Handy, Browser-Aufnahme) genau auf dem nächsten Bild; die Bildrate lernt die App beim
Abspielen. Der Schalter „Linien“ blendet Schuss-, Banden- und Passlinien samt bester Ballposition
auf einmal aus und ein; derselbe Schalter steht als „Linien anzeigen“ oben im Tab „Analyse“ (gilt auch für
Kamera und Simulator), darunter die einzelnen Linienarten.

**Am echten Tisch:**

1. Handy fest **über** dem Tisch montieren, ganzes Spielfeld im Bild, gleichmäßiges Licht.
2. „Kamera“ → „Kalibrieren“: 4 Spielfeldecken antippen, Heim-Seite prüfen, optional die 4 Punkte, an
   denen die Torwartstangen in die Bande gehen (verbessert die Figurenposition, weil Figuren höher als
   das Spielfeld liegen), dann je eine Figur pro Team und optional den Ball antippen.
   Die Kalibrierung bleibt im Browser gespeichert, solange das Handy nicht bewegt wird.
3. Ein Ball, der beim Start schon liegt, wird sofort erkannt (weiße Flecken abseits der Spielfeldlinien
   gelten als Ball). Linien auf dem Tisch, die nicht zu `table-config.ts` passen, verschwinden nach 1–2 s.
4. Tab „Spiel aufnehmen“: Spieler zuordnen, „Beobachten“, am Ende „Spiel speichern“ (siehe Spielanalyse).

**Schusserkennung:** Ein Schuss ist eine schnelle Ballbewegung (ab 9 km/h), die eine Figur gespielt hat und
deren Richtung aufs Tor zeigt (bei Bandenschüssen gespiegelt an der Bande) oder die an der gegnerischen
Torlinie endet (daneben). Lenkt eine Figur den Ball ab, zählt die Richtung bis dorthin. Abpraller zählen nicht:
weder ein Ball, der an einer Figur umkehrt oder zur Seite springt, noch einer, der nach einer Berührung langsamer
wird und ohne neuen Schuss wieder Fahrt aufnimmt. Verdeckt eine Stange den Ball direkt nach dem Abschuss, genügen
zwei klare Sichtungen auf einer Linie mit der letzten Position. Gemessen wird das Tempo ab dem ersten Bild in
Bewegung über höchstens 0,12 s, bis Bande oder Figur den Ball bremsen.

## Training

[Ausführliche Anleitung mit Beispielen aus einem Spiel, Messregeln und Grenzen](docs/spielanalyse.md) ·
[Stand aller 24 Trainingsideen](docs/trainingskonzept.md#24-ideen-für-auswertung-und-training)

Eine Serie lässt sich unter **Training**, aus dem Spielerprofil oder über **trainieren** an einer
geeigneten Spielszene vorbereiten. Bei einer Szene übernimmt die App die Seite, die Übung und die
Aufstellung zum Zeitpunkt der Aktion. Die Vorlage nennt Spiel, Zeit und bei Pässen den beobachteten Weg.

Über **Übung** und **Tagebuch** springst du vom Seitenanfang direkt zum jeweiligen Abschnitt.
Auf dem Smartphone öffnet **Quelle wählen** die Liste der Eingänge. Solange keine Quelle aktiv ist,
wählen die Tasten **1** Kamera, **2** Video, **3** Simulator und **4** Stream. Mit **?** öffnest
du die Kurzanleitung. Während der Aufnahme und Auswertung sind die Quellenauswahl und ihre
Tastenkürzel gesperrt.

1. Wähle 5 → 3, 2 → 5, 2 → 3 oder Zielschießen von der Drei. Prüfe Heim und Gast anhand der
   Teamfarben. Bei Pässen aus der Abwehr kannst du die Person an der Annahme separat eintragen.
   Wähle die Deckung, das Versuchsziel und den Tischnamen fürs Tagebuch. Bei **Zielschießen**
   kannst du live **Zufällige Ziele** aktivieren. Wenn eine deutsche Stimme auf dem Gerät
   installiert ist, kannst du dir die Ziele auch vorlesen lassen. **Nächstes Ziel** wechselt
   die Ansage von Hand. Die Auswertung merkt sich pro Schuss das damals angezeigte Ziel.
2. Öffne die Kamera oder einen Stream mit Einverständnis aller Beteiligten. Kalibriere das ganze Feld,
   halte die Kamera während der Serie fest und wähle **Serie aufnehmen**. Der optionale Ton bestätigt
   eine Wertung. Die Aufnahme läuft ohne Ton, bis du stoppst. Bei einem vorhandenen Video kannst du
   den Abschnitt mit **Start hier** und **Ende hier** begrenzen. Warte die Voranalyse ab.
3. Nach **Stopp & auswerten** prüft die App die Aufnahme lokal erneut. Die Live-Zählung ist vorläufig.
   Versuche, die nur live erkannt wurden, bleiben nach einer vollständigen Nachanalyse offen. Fehlt im
   Browser die Videodekodierung für den zweiten Durchlauf, kannst du die Live-Werte selbst prüfen.
   Nach vollständiger Nachanalyse zeigt die App bei Aufnahmen ab zwei Sekunden die mittlere
   Bildrate der Aufnahme. Kontrolliere bei niedriger Bildrate besonders schnelle Schüsse.
4. Vergleiche zwei Versuche synchron zum Abspiel oder blende bei einer einzelnen Szene **3D daneben**
   ein. Korrigiere das Ergebnis oder den Passweg, ergänze fehlende Versuche an der Videoposition oder
   entferne einen Einwurf. Offene und fehlende Versuche senken die Quote nicht. Beim Zielschießen
   zählt die geschätzte Richtung aus Sicht des Schützen. Tore werden separat erfasst.
5. Speichere die Serie mit einer Notiz und optional mit Video. Bei importierten Videos behält die App
   die vollständige Datei, auch wenn nur ein Abschnitt ausgewertet wurde. Das Video lässt sich vor
   dem Speichern separat herunterladen. Serien und Videos liegen in IndexedDB auf diesem Gerät.
   Löschen der Browserdaten oder eines beteiligten Spielerprofils entfernt sie.

Im **Spielerprofil** gibt es Vorschläge aus den letzten fünf Spielen mit Beteiligung. Ab fünf
passenden Aktionen und mindestens 30 % Fehlversuchen schlägt die App zwei Übungsblöcke zum
auffälligsten Bereich vor. Bei wenig Material gibt es eine Einstiegsübung. **Im Spiel vergleichen**
zeigt im Tagebuch bis zu drei passende Spiele vor und nach einer Serie, getrennt nach Einzel und
Doppel. Bei einer eingetragenen Paarung zählt dieselbe Rollenverteilung. Training hat keinen Einfluss
auf Elo und Spielbilanz.

### Vom Spiel zur Übung

Unter **Spiele** findest du im gespeicherten Spiel zwei Auswertungen mit Zeitmarken.

- **Angriffsfolgen** zeigt die Wege 2→5→3, 2→3 und 5→3 bis zum Abschluss, erneute Versuche
  nach einem Block und den nächsten gesicherten Ball nach einem Schuss ohne Tor. Eine Lücke bei
  einem verdeckten Frontpin bleibt offen. Nach Sichtprüfung kannst du passende Aktionen mit
  **Folge bestätigen** verbinden oder die **Verknüpfung lösen**.
- **Abwehrrhythmus und Schussfenster** vergleicht Torwart und Zweier. Wähle die verteidigende
  Seite und einen Schuss. Vergleiche **0,3 s vorher** und **Zum Schuss**. Prüfe, ob die
  geschätzte Schusslinie frei wurde, ob beide Reihen dieselbe Linie deckten und ob sich
  Richtungswechsel regelmäßig wiederholten. Bei älteren Spielen fehlen ggf. die Bewegungsdaten.

In gespeicherten Spielen mit lokalem Video hält **Gegner lesen** das Bild kurz vor dem Schuss an.
Tippe das Tordrittel aus Sicht der Abwehr und sieh dir die Auflösung an. Die Punkte gelten für
die aktuelle Runde. Weitere Übungsideen und Grenzen der Erkennung stehen im
[Trainingskonzept](docs/trainingskonzept.md).

## Genauigkeit der Schussgeschwindigkeit

Browser liefern meist 30, manchmal 60 fps. Ein Schuss mit 40 km/h legt bei 30 fps ~37 cm pro Frame zurück,
schnelle Schüsse sind daher oft nur in 1–2 Frames sichtbar oder werden gar nicht erfasst.
Mit dem 60-fps-Testvideo `schuesse-lang` (40 Schüsse von allen Stangen) liegt das gemessene Tempo im
Median 4 % unter dem echten; etwa drei Viertel der Schüsse und fast alle Tore werden erkannt. Es fehlen
Schüsse, die wenige Zentimeter nach dem Abschuss geblockt werden, und solche, die bis ins Tor unter den
Stangen verschwinden.
Genauer geht es mit **Zeitlupen-Videos** (120/240 fps) der Handykamera: „Video öffnen“, im Tab „Analyse“ ›
„Einstellungen“ den Zeitlupenfaktor der Aufnahme einstellen. Der Hintergrundscan untersucht alle
dekodierten Bilder unabhängig vom Abspieltempo. Ohne Hintergrundscan hilft langsames Abspielen,
damit die App weniger Bilder überspringt.

## Betrieb

### Plesk und externe Nextcloud

Die produktive Subdomain liefert Angular aus `public/` aus. Laravel verwaltet unter
`/api` die MariaDB-Tabellen für Konten, widerrufbare Sitzungen, Teams, Datensätze und den
Uploadfortschritt. Sitzungen laufen nach 30 Tagen ab. Nur der Hash des Tokens wird gespeichert.
Die Datenbank startet unabhängig vom bisherigen Java-Backend. Es gibt keinen automatischen
Import aus PostgreSQL oder H2.

Der Browser sendet bis zu 8 MiB je Anfrage an Laravel. Die API schreibt sie über
[Nextcloud WebDAV](https://docs.nextcloud.com/server/34/developer_manual/client_apis/WebDAV/chunking.html)
in einen temporären Upload und lässt Nextcloud die Datei zusammensetzen. Plesk transportiert
die Daten und kann Anfragen puffern. Dauerhaft liegen die Videos ausschließlich in Nextcloud
und gegebenenfalls im Browser. Das Plesk-Trafficlimit gilt auch für diesen Weg.

- `POST /api/media/{uuid}` legt den Upload an oder liefert den nächsten Abschnitt.
  `PUT /api/media/{uuid}/{nummer}` überträgt ihn. Maximal 10 GiB je MP4-, MOV-, M4V- oder
  WebM-Datei. Nach 23 Stunden Inaktivität beginnt ein unvollständiger Upload neu.
- Die Zielordner `Spiele`, `Training` und `Clips` liegen unter `NEXTCLOUD_FOLDER`.
  Der Server vergibt Dateipfade anhand der UUID. Bestehende Dateien werden geschützt.
  Szenen aus Einzelbildern werden im Browser in MP4 oder WebM umgewandelt.
- Nur das technische Konto benötigt Schreibrechte. Das Recht zur Weiterfreigabe bleibt
  deaktiviert. Die Lesegruppe erhält ausschließlich Leserechte. Zugangsdaten ausschließlich
  serverseitig in der privaten `.env` oberhalb von `public/` hinterlegen.

**Auslieferung** – Der [Workflow](.github/workflows/tracker.yml) prüft bei Pull Requests und
Pushes auf `main` die API mit MariaDB und simuliertem WebDAV sowie Angular-Tests und Build.
Nach erfolgreichem Push auf `main` oder manuellem Start auf `main` veröffentlicht
[das Deployment-Skript](deploy/publish.py) per FTPS. Das Secret `TRACKER_FTPS_PASSWORD`
gehört zum separaten, auf die Tracker-Subdomain begrenzten Konto. Die WordPress-Verzeichnisse
liegen außerhalb seines Zugriffs.

Der [PHP-Einstieg](deploy/entry.php) prüft das private ZIP vor dem Entpacken und führt
Migrationen unter einer Sperre aus. `/api/health` muss den Commit melden, bevor die neuen
Angular-Einstiegsdateien veröffentlicht werden. Frühere Pakete für Rücksetzungen aufbewahren,
den Speicherverbrauch regelmäßig prüfen. Für ein Rollback die betreffende Änderung auf
`main` rückgängig machen. Datenbankmigrationen müssen abwärtskompatibel bleiben.

### Bisheriger Betrieb mit Spring Boot

Ohne Profil läuft das Backend gegen Postgres und erwartet:

| Variable                                             | Bedeutung                                                                                                                                                                                                 |
|------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `JWT_SECRET`                                         | HMAC-Schlüssel, mindestens 32 Bytes (Start schlägt sonst fehl)                                                                                                                                            |
| `DATABASE_URL`, `DATABASE_USER`, `DATABASE_PASSWORD` | Postgres-Verbindung                                                                                                                                                                                       |
| `CORS_ALLOWED_ORIGINS`                               | nur nötig, wenn Frontend und API auf verschiedenen Origins laufen                                                                                                                                         |
| `PORT`                                               | HTTP-Port, Standard 8090                                                                                                                                                                                  |
| `FORWARD_HEADERS_STRATEGY`                           | hinter einem Reverse Proxy `framework`, damit die Limits je Adresse den Client sehen und nicht den Proxy; ohne Proxy nicht setzen, sonst kann jeder per `X-Forwarded-For` eine andere Adresse vortäuschen |

Das Frontend (`pnpm build`, Ausgabe in `frontend/dist/frontend/browser`) erwartet die API unter `/api`
auf demselben Host, z. B. über einen Reverse Proxy.

**Schutz gegen Raten:** Fehlversuche zählen je Zeitfenster, danach antwortet die API mit 429 und
`Retry-After` (Sekunden), bis das Fenster vorbei ist – auch bei richtigem Passwort oder Code. Die App
zeigt dann „Zu viele Versuche – bitte in n Minuten noch einmal“. Standardwerte (`app.limits` in
`application.yml`):

| Was                                           | Grenze                                            |
|-----------------------------------------------|---------------------------------------------------|
| Falsches Passwort je E-Mail (auch unbekannte) | 10 in 15 min; erfolgreiches Anmelden setzt zurück |
| Falsches Passwort je Adresse                  | 50 in 15 min                                      |
| Registrierungen je Adresse                    | 10 pro Stunde                                     |
| Falscher Beitrittscode je Konto               | 10 pro Stunde                                     |
| Falscher Beitrittscode je Adresse             | 30 pro Stunde                                     |

Die Zähler liegen im Speicher: Nach einem Neustart beginnen sie von vorn, und mehrere Instanzen zählen
getrennt.

**Anmeldungen widerrufen:** Ein Token gilt 30 Tage. Jedes trägt die Token-Version des Kontos;
„Auf allen Geräten abmelden“ (Konto-Seite) erhöht sie, danach gilt kein früher ausgestelltes Token mehr –
auf jedem Gerät, auch diesem, muss man sich neu anmelden. Lokale Daten bleiben, nicht übertragene
Änderungen gehen beim nächsten Anmelden mit. Das Backend prüft bei jeder Anfrage außerdem den Aussteller
und ob das Konto noch existiert.

## Tests

```bash
cd backend && ./gradlew test   # API-Integrationstests inkl. Sync, Spiele, Notizen, Teams (H2 in-memory)
cd frontend && pnpm test       # Vitest: Bildverarbeitung, Schusserkennung, Erkenntnisse, Szenen, Wertung …
cd frontend && pnpm e2e        # Video-Modus mit den Testvideos aus frontend/e2e/videos (Dev-Server muss laufen)
cd frontend && pnpm e2e:training  # Trainingsserien, simulierte Kamera, Replay und Schussvorhersage
cd frontend && pnpm e2e:tactics   # Zufallsziele, Angriffsfolgen und Zeitmarken der Abwehr
```

**Laravel und Medien** – Der [Workflow](.github/workflows/tracker.yml) zeigt die Testvariablen
für eine leere Testdatenbank. Mit einem so gestarteten PHP-Server auf Port 33770 prüft
`python3 api/tests/contract.py` Anmeldung, Teams, Sync, Rechte und Uploads. Für den Browsertest
in einem eigenen Terminal in `api/tests` mit
`python3 -c 'from contract import *; ThreadingHTTPServer(("127.0.0.1",33772),Dav).serve_forever()'`
den Testserver starten. Bei laufendem Angular-Dev-Server in `frontend/` mit gesetztem
`CHROME_PATH` den Befehl `node e2e/check-archive.mjs` ausführen. Echte Nextcloud-Zugänge
gehören nicht in diese Tests.

**Messreihe am echten Tisch:** Die Erkennung ist an Simulator-Videos eingestellt; echte Aufnahmen zeigen,
wie gut sie wirklich ist.

1. Video in der App öffnen und kalibrieren (am besten von Hand, mit Stangenenden).
2. Tab „Messen“ › „Messreihe“: Bild für Bild bis zu jedem Abschuss spulen, Team und Stange wählen,
   „Schuss“ tippen, bei einem Tor „war Tor“. Die Notizen bleiben je Video gespeichert.
3. „Als Datei speichern“ und die Datei (`<video>.truth.json`, enthält auch die Kalibrierung) neben das
   Video legen.
4. `cd frontend && pnpm e2e:measure pfad/zum/video.mp4` (Dev-Server muss laufen; `--rate 0.5` für langsames
   Abspielen). Ausgabe: jeder notierte Schuss mit dem, was die App erkannt hat, dazu Anteil erkannter
   Schüsse und Tore, richtige Stange und zusätzlich erkannte Schüsse. Am früheren Simulator-Testvideo
   `schuesse-lang`: 30 von 40 Schüssen, 14 von 16 Toren, Stange immer richtig, 1 zusätzlich (das neu
   aufgenommene hat 40 Schüsse und 15 Tore).

**Analyse im Hintergrund:** Die Bildanalyse läuft in einem Web Worker (`vision/analysis.worker.ts`), die
Seite schickt jedes Bild als ImageBitmap hin. Ist die Analyse eines Bildes noch nicht fertig, wird das
nächste übersprungen; die fps-Anzeige zählt die analysierten Bilder. Ohne Worker-Unterstützung läuft sie wie
bisher im Haupt-Thread.

Die Testvideos stammen aus dem Simulator; Aufbau und Neuaufnahme beschreibt `frontend/e2e/README.md`.

## Offene Punkte / Ideen

Der [Trainingsplan mit Umsetzungsstand](docs/trainingskonzept.md#24-ideen-für-auswertung-und-training)
enthält die offenen Übungen und Messaufgaben. Wichtig sind noch Praxistests mit physischen Kameras,
annotierten Spielszenen und unterschiedlichen Tischen.

- Geschätzt (nicht belegt): Bandenhöhe, Höhe des hohen Tors, Stangenweg (Puffer), Brustbreite und Fußtiefe der Figur – am Tisch nachmessen und in `table-config.ts` eintragen.
- Bildverarbeitung in einen Web Worker verlagern; für 120–240 fps live: Capacitor-Hülle mit nativem
  Kamera-Plugin (die Vision-Logik bleibt TypeScript).
- Token als httpOnly-Cookie statt `localStorage`; Passwort ändern und Konto löschen.
- Frontend-Build direkt aus Spring Boot ausliefern (ein Deployment).
