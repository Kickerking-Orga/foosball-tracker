# Video-Tests

Testvideos für den Video-Modus, aufgenommen aus dem Simulator, und Skripte, die damit die App prüfen.
Die Videos sind sauberer als echte Handyaufnahmen (gleichmäßiges Licht, keine Unschärfe, exakte Farben);
sie zeigen, dass die Abläufe funktionieren, nicht wie gut die Erkennung an einem echten Tisch ist.

## Voraussetzungen

- Dev-Server läuft: `pnpm start` (die Skripte nutzen Angulars Dev-API, also keinen Produktions-Build).
- Google Chrome unter `/Applications/Google Chrome.app`; sonst `CHROME_PATH` setzen.
- Anderer Server: `BASE_URL=https://localhost:4300`.

## Befehle

```bash
pnpm e2e:videos               # alle Videos neu aufnehmen (≈ 4 min)
pnpm e2e:videos schraeg       # nur einzelne
pnpm e2e                      # Video-Modus mit allen Videos prüfen, Exit-Code 1 bei Fehlern
pnpm e2e torwart-muster       # nur einzelne
pnpm e2e:training             # Trainingsvideo, Kamerastream aus Testvideo und Schussvorhersage
pnpm e2e:tactics              # Zielwechsel, gespeicherte Angriffe und Abwehrvergleich
pnpm e2e:tactics liveTargets  # einzeln auch mit attacks oder defence aufrufbar
```

Die Trainingsprüfungen laufen in einem frischen Browserprofil ohne Backend. Sie prüfen auch
die mobile Navigation, die Fokusführung beim Öffnen und Schließen der Quellenauswahl und den
Sprung zur Übung. Während der Aufnahme bleibt die Quellenauswahl ausgeblendet. Für den Kameratest
liefert ein lokales Video einen MediaStream. Aufnahme, erneute Dekodierung, Analyse und Speicherung
laufen in der App. Der Ansagetest simuliert eine lokale und eine entfernte Stimme und prüft, dass
die App nur die lokale verwendet. Ob ein bestimmtes Gerät Ton ausgibt, muss am Gerät geprüft werden.

Bei hoher Auslastung können Bilder im Kamerastream fehlen. Für einen reproduzierbaren Test den
Dev-Server während des Laufs nicht neu bauen und die Kamera-Läufe nacheinander starten. Der
Abwehrtest prüft auch den tatsächlichen Zeitpunkt des angehaltenen Videos. Der [Prüfbericht zum
Leonhart-Spiel](../../docs/spielanalyse.md#prüfstand-mit-dem-leonhart-spielvideo) beschreibt den
zusätzlichen Durchlauf mit echtem Material. Die lokalen Beispielaufnahmen sind für die
automatisierten Browserprüfungen nicht erforderlich.

Im Beispiel `paesse-5-3` läuft der dritte Ball an der Drei vorbei ins Tor. Die vorgegebene
Übung zählt ihn als verfehlte Annahme. Im freien Spiel zählen zwei angenommene Pässe und ein Tor.

Neu aufnehmen nach Änderungen an `src/table-config.ts` oder am Simulator: Die Szenen nutzen die
Stangenpositionen aus der Config.

## Videos (`videos/`)

Neben jedem Video liegt eine JSON-Datei mit Szene, Kamerawinkel, exakter Kalibrierung der
Simulator-Kamera und dem erwarteten Ergebnis. Jedes Bild wird direkt nach dem Zeichnen aufgenommen, damit
die Zeitstempel im Video zur Ballbewegung passen (sonst springt das gemessene Tempo).

| Video            | Szene                                                                                                                                                                                      | Geprüft wird                                                                                                                                              |
|------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------|
| `ball-2er`       | Ball liegt an der Heim-2er, rollt nach 3 s weg                                                                                                                                             | Linien im angehaltenen Video, Schalter im angehaltenen Video, Linien nach dem Spulen, ein Bild vor und zurück, Schalter „Linien“                          |
| `torwart-muster` | Gast-Torwart läuft Mitte → fern → Mitte → nah, Ball an der Heim-3er                                                                                                                        | Spielanalyse erkennt das Bewegungsmuster                                                                                                                  |
| `paesse-5-3`     | Gast-5er: gerader Pass angekommen, Bandenpass angekommen, gerader Pass verloren                                                                                                            | Spielanalyse: Pass-Optionen und Erfolg                                                                                                                    |
| `schuesse-3er`   | Gast-3er schießt gerade: nah, fern, nah                                                                                                                                                    | Spielanalyse: Schüsse, Tore, Ziel-Drittel                                                                                                                 |
| `schraeg`        | Schräge Kamera, Ball liegt an der Heim-2er                                                                                                                                                 | Automatische Ecken-Erkennung (≤ 4 % Abweichung), Linien bei schräger Kamera                                                                               |
| `kamerawechsel`  | Schräge Kamera und Draufsicht im Wechsel, zuletzt eine Nahaufnahme                                                                                                                         | Tischmodell findet beide Kameras (≤ 2 % Abweichung), Rückkehr aus dem Gedächtnis, Pause bei halbem Tisch, Hintergrundanalyse folgt                        |
| `pull-shot`      | Heim-3er: Ball unter dem Fuß gezogen, dann gerade aufs Tor                                                                                                                                 | Schussart „Pin-Pull · gerade“, Tor, Replay                                                                                                                |
| `schuesse-lang`  | 126 s, 40 Schüsse von allen Stangen beider Teams (vorne öfter), 18–40 km/h, mit Pull/Push, Pin, Bandenschüssen von Torwart und 2er, ab und zu daneben; Verteidiger stehen jedes Mal anders | Schuss-Statistik: Anteil erkannter Schüsse und Tore, keine Abpraller als Schüsse, Ø Tempo; jeder Schuss steht mit Stange, Tempo und Tor in der JSON-Datei |

## Messreihe mit echten Videos

`pnpm e2e:measure video.mp4 [video.truth.json] [--rate 0.5]` vergleicht die Schusserkennung mit von Hand
notierten Schüssen (in der App: Tab „Messen“ › „Messreihe“, siehe README im Hauptordner). Fehlt die
Kalibrierung in der Datei, kalibriert die App automatisch; sind dabei Heim und Gast vertauscht, vergleicht
das Skript mit getauschten Teams.

## Tischerkennung mit KI-Modellen

`table-models.mjs` legt Modellen von Mistral 15 Bilder der [Beispielvideos](../../README.md#lokale-videobeispiele)
vor, darunter acht, an denen die Erkennung ohne KI scheitert oder danebenliegt. Es nutzt denselben Prompt und dieselbe
Nachbearbeitung wie die App und braucht `ffmpeg`, aber keinen Dev-Server.

```bash
MISTRAL_API_KEY=… node e2e/table-models.mjs mistral-5-nano mistral-5-flash   # über die API, kostet Guthaben
node e2e/table-models.mjs --save /tmp/antworten mistral-5-nano               # Antworten zusätzlich ablegen
node e2e/table-models.mjs --export /tmp/tische                               # Bilder und Prompt für andere Wege
node e2e/table-models.mjs --answers antworten.json                           # Antworten bewerten: {"gar-75": {…}, …}
```

Statt der Variablen geht auch die Datei `~/.config/kicker-tracker/mistral.key`. „roh“ ist die mittlere
Abweichung der Stangenenden, die das Modell nennt, „mit KI“ die nach dem Ausrichten an den Kanten.
Als Maßstab dienen die Kalibrierungen aus `examples/calibrations/`. Bis 10 px gilt ein Bild als kalibriert.

Messung vom 23.12.2026 über die API, `reasoning_effort: low`, fünf Anfragen gleichzeitig:

| Modell | Hersteller | kalibriert | Ø Antwort |
| --- | --- | --- | --- |
| ohne KI | – | 7/15 | – |
| Mistral 5 Nano | 15/15 | 13/15 | 12,1 s |
| Mistral 5 Flash | 14/15 | 12/15 | 15,9 s |
| GLM 5.4 | 15/15 | 12/15 | 6,5 s |
| GLM 5.3 Flash | 14/15 | 11/15 | 5,2 s |

Zur Auswahl stehen in der App nur Mistral 5 Nano (Standard) und Mistral 5 Flash. Die GLM-Modelle sind
zum Vergleich gemessen.

Bei Mistral 5 Flash fehlt ein Bild, weil die Antwort länger als 45 s dauerte. Die Bilder stammen aus
sieben Aufnahmen. Für andere Tische und Kameras sagt das Ergebnis wenig aus. Die Modelle antworten
nicht jedes Mal gleich, Unterschiede von ein bis zwei Bildern bedeuten deshalb nichts.

## Eigene Videos

Echte Aufnahmen vom Tisch sind die bessere Probe. Ein Video hier ablegen und eine JSON-Datei nach
dem Muster der vorhandenen dazulegen; ohne bekannte Kalibrierung `calibrate: false` beim Laden nutzen
und in der App kalibrieren.
