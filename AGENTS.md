# Kicker Tracker

Die Angular-PWA analysiert Tischkicker im Browser. Live-Ansicht, Spielanalyse, Spielerprofile
und Training müssen ohne Konto und ohne erreichbares Backend funktionieren. Laravel unter `api/`
verwaltet Konten, Teams, Synchronisation und das gemeinsame Nextcloud-Medienarchiv.
`backend/` enthält den bisherigen Java-Dienst für Vergleichstests.

## Lokal arbeiten

Führe die Befehle im angegebenen Verzeichnis aus. Starte die beiden Dienste bei Bedarf
in getrennten Terminals.

| Verzeichnis | Befehl | Zweck |
| --- | --- | --- |
| `frontend/` | `pnpm install --frozen-lockfile` | Abhängigkeiten mit der pnpm-Version aus `package.json` installieren |
| `frontend/` | `pnpm start` | Angular 22 unter `https://localhost:4200`, selbstsigniertes Zertifikat, im LAN erreichbar |
| `api/` | `php -S 127.0.0.1:8090 public/index.php` | [Laravel lokal einrichten](README.md#lokal-starten) |
| `backend/` | `./gradlew bootRun` | Spring Boot 4.1 mit JDK 25 auf Port 8090 |

- Nutze eine mit Angular 22 kompatible Node.js-Version. Fehlt pnpm im Suchpfad, kannst du
  `pnpm` in den Befehlen durch `npx pnpm@10.34.9` ersetzen.
- Der Angular-Dev-Server leitet `/api` laut `frontend/proxy.conf.json` an das Backend weiter.
  Ohne gesetztes `SPRING_PROFILES_ACTIVE` wählt `bootRun` das Profil `dev` mit H2 unter
  `backend/data/`. Behandle diese Daten und die Aufnahmen in `frontend/examples/` als privat.

## Frontend ändern

Die folgenden Pfade beziehen sich auf `frontend/src/app/`. Verwende deutsche UI-Texte,
englische Codebezeichner und die vorhandenen Standalone-Komponenten und Signals.

- **Navigation und Gestaltung** – `app.routes.ts` lädt die Seiten bei Bedarf. Sowohl `/`
  als auch `/training` verwenden `live/live-page.ts`. Prüfe bei gemeinsamen Änderungen
  beide Modi, den Schutz vor dem Verlassen einer Serie und die mobile Navigation.
  Verwende die CSS-Variablen aus `../styles.css` und prüfe helles und dunkles Design.
- **Bilderkennung** – Halte die Algorithmen in `vision/` unabhängig von Angular und DOM.
  Prüfe Änderungen an `vision/frame-analyzer.ts` im Live-Worker, im Hauptthread von
  `live/analysis-client.ts` und beim Videoscan in `live/video-scan.worker.ts`.
  Halte `vision/analysis-protocol.ts` mit beiden Seiten der Worker-Kommunikation konsistent.
  Live-Ansicht und Videoscan folgen Kamerawechseln über `vision/camera-analyzer.ts`, siehe
  [Tischmodell](docs/tischmodell.md). `FrameResult.view` nennt dann die andere Kamera.
  Das Netz darf erst nach Zustimmung geladen werden (`live/table-ai.ts`). Ohne Netz müssen
  alle Abläufe mit der Kantensuche funktionieren.
  Im Live-Modus wird jeweils nur ein Bild verarbeitet. Verwirf veraltete Ergebnisse nach
  einem Wechsel der Kalibrierung.
- **Tischgeometrie** – `../table-config.ts` verwendet Zentimeter, `vision/active-table.ts`
  wandelt sie in Millimeter um. Heim spielt in positive x-Richtung. Simulator und Analyse
  müssen dasselbe Tischprofil verwenden.
- **Wertung** – Lies für Angriffsfolgen, Abwehr und Zeitmarken [die Spielanalyse](docs/spielanalyse.md).
  Spiel und Training teilen Messdaten, werten sie aber je nach Aufgabe unterschiedlich.
  Ein Tor kann in der Übung 5→3 eine verfehlte Annahme sein. Trenne Trainingsserien von
  Wettkampfstatistiken. Das [Trainingskonzept](docs/trainingskonzept.md) enthält auch geplante Funktionen.

## Speicherung und API ändern

- Beginne bei `frontend/src/app/core/`. `scouting-store.ts` speichert zuerst in IndexedDB.
  Ergänze bei Schemaänderungen einen versionierten Upgrade-Pfad und teste ältere Datensätze.
  Die lokale Trainingsdatenbank heißt `kicker-training-series`. Medien gelangen nach Freigabe über `media-archive.ts` nach Nextcloud.
- Gleiche bei API-Änderungen `models.ts`, `sync.ts`, `api/app/Records.php`,
  `api/bootstrap/routes.php` und die [Sync-API](README.md#sync-api) ab.
  Spiele und Scouting-Aufnahmen übertragen `data` als JSON-String. Erhalte die Reihenfolge
  Spieler → Aufnahmen → Spiele → Notizen, da die Datensätze aufeinander verweisen.
- Behalte die lokal erzeugten UUIDs und die Bindung an das erste synchronisierte Konto bei.
  Bei Konflikten gewinnt die jüngere Änderung anhand von `updatedAt`.
  Übertrage Löschungen als inhaltsleere Markierungen (Tombstones). Prüfe bei neuen
  personenbezogenen Feldern auch Export und Löschung in `core/player-data.ts` und im Store.
- Prüfe Sichtbarkeit und Eigentum über `api/app/Records.php` und `api/app/Media.php`.
  Die Lesegruppe in Nextcloud ist unabhängig von der Mitgliedschaft in einem Tracker-Team.
  Medien erst nach ausdrücklicher Freigabe des Nutzers übertragen. Persönliche und geteilte
  Metadaten getrennt halten. Teste den Entzug der Teammitgliedschaft.
- Ergänze Laravel-Migrationen unter `api/database/migrations/`. Lass ausgeführte Migrationen
  unverändert. Änderungen am alten Java-Backend verwenden weiter Flyway.

## Änderungen prüfen

Ergänze bei Verhaltensänderungen einen passenden Regressionstest. Führe die Prüfungen
der betroffenen Bereiche aus und nenne im Abschluss die Ergebnisse und offene Prüfungen.

| Änderung | Prüfung |
| --- | --- |
| Frontend | In `frontend/` alle Vitest-Specs mit `pnpm test --watch=false` ausführen, dann mit `pnpm build` Worker, PWA und Größenlimits prüfen |
| Laravel | [Testumgebung](README.md#tests) starten und `python3 api/tests/contract.py` ausführen. Bei Medienänderungen zusätzlich `node e2e/check-archive.mjs` in `frontend/` |
| Java | In `backend/` mit `./gradlew test` testen und bei Änderungen am Paket mit `./gradlew bootJar` die ausführbare JAR bauen |
| API oder Sync | Beide Testreihen ausführen. Zusätzlich mit Konto eine Offline-Änderung und deren Abgleich nach Wiederverbindung prüfen |
| Video, Training oder Taktik | Bei laufendem `pnpm start` in `frontend/` je nach Bereich `pnpm e2e`, `pnpm e2e:training` oder `pnpm e2e:tactics` nacheinander ausführen |

Die Browserprüfungen benötigen Angular im Entwicklungsmodus und Chrome. Setze außerhalb
des macOS-Standardpfads `CHROME_PATH`. Die Tests blockieren die API. Sie prüfen lokale
Abläufe mit Simulatorvideos. Lies vor dem Erneuern der Testvideos oder der Messung mit
echten Aufnahmen die [Video-Testanleitung](frontend/e2e/README.md).

## Betrieb

Lies vor Änderungen an Deployment und Speicher den Abschnitt [Plesk und externe Nextcloud](README.md#plesk-und-externe-nextcloud).
Ein Push auf `main` veröffentlicht nach den Tests die Anwendung. Prüfe die gemeldete
Version unter `/api/health`. Plesk liefert Angular aus `public/`, die Laravel-Pakete und
die Produktionskonfiguration liegen eine Ebene darüber. Halte echte Zugangsdaten und
Aufnahmen aus Git, Build-Artefakten und Logs heraus.
