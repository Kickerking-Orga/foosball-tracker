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
| `kamerawechsel`  | Schräge Kamera und Draufsicht im Wechsel, zuletzt eine Nahaufnahme                                                                                                                         | Tisch-KI lädt erst nach Zustimmung, findet beide Kameras (≤ 2 % Abweichung), Rückkehr aus dem Gedächtnis, Pause bei halbem Tisch, Hintergrundanalyse folgt |
| `pull-shot`      | Heim-3er: Ball unter dem Fuß gezogen, dann gerade aufs Tor                                                                                                                                 | Schussart „Pin-Pull · gerade“, Tor, Replay                                                                                                                |
| `schuesse-lang`  | 126 s, 40 Schüsse von allen Stangen beider Teams (vorne öfter), 18–40 km/h, mit Pull/Push, Pin, Bandenschüssen von Torwart und 2er, ab und zu daneben; Verteidiger stehen jedes Mal anders | Schuss-Statistik: Anteil erkannter Schüsse und Tore, keine Abpraller als Schüsse, Ø Tempo; jeder Schuss steht mit Stange, Tempo und Tor in der JSON-Datei |

`check-video-mode.mjs youtube twitch` prüft zusätzlich Links zu beiden Seiten. An die Stelle des Players tritt das
Video `schraeg`, eine Verbindung zu YouTube oder Twitch braucht der Test nicht. Echte YouTube-Videos lassen sich automatisiert nur rund eine
Minute ab dem Anfang abspielen, danach liefert YouTube dem Testbrowser keine Daten mehr.

## Messreihe mit echten Videos

`pnpm e2e:measure video.mp4 [video.truth.json] [--rate 0.5]` vergleicht die Schusserkennung mit von Hand
notierten Schüssen (in der App: Tab „Messen“ › „Messreihe“, siehe README im Hauptordner). Fehlt die
Kalibrierung in der Datei, kalibriert die App automatisch; sind dabei Heim und Gast vertauscht, vergleicht
das Skript mit getauschten Teams.

## Eigene Videos

Echte Aufnahmen vom Tisch sind die bessere Probe. Ein Video hier ablegen und eine JSON-Datei nach
dem Muster der vorhandenen dazulegen; ohne bekannte Kalibrierung `calibrate: false` beim Laden nutzen
und in der App kalibrieren.
