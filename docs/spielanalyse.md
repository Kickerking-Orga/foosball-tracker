# Vom Spielvideo zur nächsten Übung

Das Training und die Spielanalyse verwenden dieselben Ball- und Figurenmessungen. Die Auswertung läuft lokal im Browser. Im freien Spiel ist unbekannt, welche Aufgabe ein Spieler lösen wollte. In einer Serie gibst du die Aufgabe vor. Läuft ein Ball an der Drei vorbei ins Tor, zählt er im Spiel als Tor, in der Fangübung 5→3 als verfehlte Annahme.

## Ein Spiel untersuchen

1. Öffne unter **Live** eine Aufnahme. Prüfe Tisch, Seiten, Stangen und die beiden Farben. Die Kamera darf schräg stehen, sollte aber während der Aufnahme fest bleiben. Beide Tore und die beteiligten Reihen müssen im Bild sein.
2. Lass die Voranalyse vollständig durchlaufen. Wähle **Video als Spiel speichern** und öffne das gespeicherte Spiel. Prüfe Einzel oder Doppel, die Namen und die Rollen. Für ein beobachtetes Live-Spiel kannst du Positionswechsel während der Beobachtung markieren.
3. Öffne **Angriffsfolgen** und wähle die angreifende Seite. Klappe **Passfolgen ansehen** auf. Die erste Zeitmarke führt zum Pass, weitere Marken führen zu Folgeaktionen. Bei einer offenen Verbindung sieh dir den Abschnitt zwischen beiden Zeitmarken an.
4. Öffne **Abwehrrhythmus und Schussfenster**. Hier wählst du die **verteidigende** Seite. Wähle einen Schuss oder filtere z. B. nach einer zuletzt geschlossenen Linie. Vergleiche **0,3 s vorher** und **Zum Schuss**. Das Video hält direkt am ausgewählten Zeitpunkt an. Bei einem lokalen Bildclip siehst du das letzte verfügbare Bild bis zu diesem Zeitpunkt.
5. Über die Trainingslinks im Spielbericht kannst du einen Pass oder Schuss als Vorlage übernehmen. Unter **Training** legst du Anzahl, Deckung und ggf. Partner fest. Speichere die Serie und nutze **Im Spiel vergleichen** im Tagebuch. Die [Kurzanleitung](../README.md#training) beschreibt Vergleich, Korrekturen und Spielerprofile.

Ein älteres gespeichertes Spiel behält seine bisherigen Daten. Fehlen die Messungen der Ballkontrolle oder der Abwehr, kannst du das Video neu analysieren und als neues Spiel speichern. Achte beim Vergleich im Profil darauf, dass dieselbe Partie nicht doppelt in die Statistik eingeht.

Bei durchgehender Wiedergabe einer voranalysierten Datei werden für die Spielbeobachtung auch die Messungen zwischen zwei angezeigten Bildern verwendet. Wenn du bewusst vorspulst, beginnt die Beobachtung an der gewählten Stelle wieder. Geht das Video zum Anfang zurück, pausiert die Beobachtung, um doppelte Zählungen zu vermeiden.

Liegt ein weißer Ball schon zu Beginn teilweise verdeckt zwischen Stange und Feldlinie, kann ein wiederholt sichtbarer heller Rand auf die Angriffszone hinweisen. Bei einem farbigen Ball mit gespeicherter Farbprobe gilt das jederzeit für den Rand neben einer Stange. Dafür sind drei aufeinanderfolgende Beobachtungen nötig. Die App darf damit die Abwehrbewegung beschreiben. Aus der Schätzung allein darf sie keine Ballkontrolle, keinen Pass und keinen Schuss ableiten.

## Tore und Sätze vom Zählwerk

Nach einem Tor schiebt der Spieler am Tischende eine Perle weiter. Diese Zählwerke liest die App etwa einmal pro Sekunde in der vollen Auflösung des Videos mit. So zählen auch Tore, die im Bild niemand sah, und ein neuer Satz beginnt von selbst.

- **Ein Tor zählt einmal.** Hat die Bildauswertung das Tor schon gezählt, bestätigt die Perle es nur. Zeigt das Zählwerk genau ein Tor mehr als der Spielstand, kommt es dazu. Ein nur am Zählwerk gelesenes Tor hat keine Szene und keinen Schuss, es fehlt daher in der Schuss-Statistik.
- **Satzende** heißt, dass alle Perlen einer Seite zurückgeschoben wurden. Schiebt auch das andere Team kurz danach zurück, bleibt es bei einem Satzende. Eine feste Torzahl pro Satz gibt es nicht. Von Hand geht es mit **Satz beenden**.
- **Bei Widerspruch fragt die App.** „Das Zählwerk zeigt 4 Tore für Heim“ lässt sich übernehmen oder ablehnen. Danach rechnet die App mit dem gemerkten Unterschied weiter. Korrekturen von Hand gehen vor.
- **Mit Sätzen zählt der Spielstand die gewonnenen Sätze**, die Tore stehen je Satz darunter („5:3, 2:5“). In der Spielansicht kannst du sie ändern. Haben die Teams zwischen den Sätzen die Tischseite gewechselt, tauscht **Seiten gewechselt** die Tore der beendeten Sätze. Spiele ohne Sätze und ältere Spiele bleiben beim Torstand.

Ein Wert gilt erst, wenn ihn mehrere Lesungen nacheinander zeigen. Verdeckt eine Hand das Zählwerk oder hängt eine Perle auf halbem Weg, wartet die App. Sie vertraut einem Zählwerk erst, sobald sie eine volle Seite gesehen hat, also am Satzanfang oder nach dem ersten Satzende. Bis dahin und bei unlesbarem Zählwerk zählen die im Bild erkannten Tore wie bisher.

Position und Perlenmaße stehen als `counter` im Profil des Tischs (`tournament-tables.ts`, `active-table.ts`), gelesen wird in `vision/bead-counter.ts`, gezählt in `live/score-keeper.ts`. Ein Netz ist dafür nicht nötig. Maße und Schwellen entstanden an 18 Turniervideos. Danach wurde einmal an fünf weiteren Spielen geprüft, die beim Bau niemand angesehen hatte, je etwa 17 Minuten lang:

| Tisch | Spiele | Torwechsel gelesen | Satzenden erkannt | falsche Zahl |
|---|---|---|---|---|
| Leonhart | 2 | 33 von 34 | 3 von 3 | 0 |
| Garlando | 1 | 14 von 14 | 1 von 1 | 0 |
| Bonzini | 2 | 29 von 37 | 4 von 4 | 0 |

Verglichen wurde mit dem eingeblendeten Spielstand. Wo er fehlte oder erst später umsprang, zählte der Blick auf die Perlen im Bild. Die acht verpassten Wechsel am Bonzini gehören zu einem hinteren Zählwerk, das die App in diesem Spiel nicht lesen konnte und deshalb nicht verwendete.

Grenzen:

- Am Tornado sind Perlen und Pfosten beide schwarz. In den Testvideos blieb das Zählwerk unlesbar, dort zählen nur die im Bild erkannten Tore. Für Ullrich, Fireball und ältere Bonzini mit beiden Teams auf einer Stange gilt dasselbe.
- Zeigt die Übertragung nach dem Satz alte Szenen, sind darin auch alte Perlenstände zu sehen. Sobald die Perlen wieder auf null stehen, setzt die App die Tore innerhalb von 90 Sekunden nach dem Satzende zurück.
- Das letzte Tor eines Satzes schieben viele Spieler nicht mehr. Hat es auch die Bildauswertung nicht erkannt, fehlt es im Satzergebnis und lässt sich dort nachtragen.

Eine Lesung beider Zählwerke dauert 10 bis 25 ms, einmal pro Sekunde.

## Angriffsfolgen lesen

Ein Aufbau beginnt mit einem bestätigten Pass. Die Ansicht gruppiert nach erster Route und Aufstellung. Sie zählt pro Aufbau die erreichten Stufen, auch bei mehreren Versuchen derselben Reihe. So kannst du unterscheiden, ob bereits die Übergabe aus der Abwehr scheitert oder nach der Annahme auf der Drei der Abschluss fehlt.

| Beobachtung | Auswertung | Nächster Schritt |
|---|---|---|
| 2→5, anschließend 5→3 und Schuss | Ein Aufbau mit zwei erfolgreichen Übergaben und einem Abschluss, ggf. Tor | Die schwächste Stufe einzeln üben |
| Direkter Pass 2→3 | Eigener Aufbauweg ohne Zwischenstation auf der Fünf | Mit derselben Rollenverteilung wiederholen |
| Block und Rückgewinn auf der Ausgangsreihe | Nächsten Versuch nach gleicher oder geänderter Route und Passart unterscheiden | Zwei Anspiele bei gleicher Deckung vergleichen |
| Nach einem Schuss ohne Tor kommt eine Reihe an den Ball | Erste gesicherte Kontrolle mit Seite und Reihe | Nach der Abwehr das Sichern des Balls üben |
| Verdeckter Frontpin mit passendem späterem Abschluss | Offener Zusammenhang mit zwei Zeitmarken | Nur bestätigen, wenn die gleiche Reihe den Ball behielt |
| Kameraschnitt, Tor, Rollenwechsel oder gesicherte gegnerische Kontrolle | Keine Verbindung über die Grenze hinweg | Mit dem folgenden Spielzug neu beginnen |

**Folge bestätigen** verbindet die beiden Aktionen und kennzeichnet die Entscheidung als manuell. **Verknüpfung lösen** nimmt sie zurück. Die Originalmessungen bleiben erhalten. Korrigierst du die beteiligte Reihe oder den Passausgang oder entfernst du eine beteiligte Aktion, entfällt die zugehörige Bestätigung. Eine reine Torkorrektur erhält den Zusammenhang. Ein offener Verlauf zählt bis zur letzten belegten Stufe. Die Zahl „Fortsetzung offen“ ist wichtig, bevor du aus wenigen beobachteten Abschlüssen eine Trainingsschwäche ableitest.

Im Einzel spielt dieselbe Person vorne und hinten. Im Doppel gehören 2→5 und 2→3 zur Übergabe zwischen Abwehr und Sturm, 5→3 bleibt bei der Person vorne. Jeder erfasste Positionswechsel beginnt einen eigenen Abschnitt. Unbesetzte Rollen bleiben offen. Die App identifiziert Personen ausschließlich über die Aufstellung.

### Wann ist eine Folge gesichert?

- Eine Ballkontrolle braucht mindestens drei direkte Messungen über mindestens 0,13 s. Der Ball muss in Reichweite der Reihe liegen (höchstens 60 mm von der Achse) und langsamer als 600 mm/s sein. Zwischen Messungen desselben Halts dürfen bis zu 0,18 s liegen.
- Die erste gesicherte Kontrolle muss spätestens 1,25 s nach dem Abspiel beginnen. Zur nächsten Aktion dürfen sich Halte derselben Reihe mit Lücken bis 0,40 s fortsetzen. Eine belegte andere Reihe unterbricht die Folge. Bälle, die die 3D-Ansicht nur rekonstruiert, eröffnen keine Kontrolle.
- Fehlt der direkt gemessene Ball länger als 0,60 s, endet die automatische Zuordnung. Wenn weiter eine Figur derselben Reihe am geschätzten Ball sichtbar ist, kann der Bericht einen verdeckten Frontpin zur Prüfung markieren. Die letzte solche Beobachtung darf höchstens 0,18 s vor dem Schuss liegen.
- Eine manuelle Verbindung ist nur für direkt aufeinanderfolgende passende Aktionen innerhalb von 16 s vorgesehen. Ein Bildsprung über 0,35 s, verschwundener Tisch, Tor oder Rollenwechsel schließt sie aus. Es gibt keine automatische Bestätigung allein durch die zeitliche Nähe.
- Die Schwellen sind Regeln der Bildauswertung. Sie sind unabhängig von Namen, Dateipfaden, Zeitmarken und Tischfarben. Bei schneller Ballführung und Verdeckung bleiben echte Spielzüge deshalb teils offen.

## Abwehr und Schussfenster

Die farbigen Felder zeigen pro Reihe, ob ein beobachteter Fuß auf der geschätzten Flugbahn lag. Links beginnt der Vergleich zwei Sekunden vor dem Schuss, rechts endet er beim Abspiel. Ein Fragezeichen bedeutet, dass die Beobachtung für diese Aussage fehlt. Eine geometrische Deckung belegt keinen Ballkontakt. Die frühere Linie ist ein Vergleich mit dem späteren Schussweg. Sie beweist weder eine verpasste Torchance noch die Absicht des Schützen.

Für jeden Schuss betrachtet die App höchstens 2,5 s vor dem Abspiel. Mindestens sechs Beobachtungen über 0,35 s sind nötig, die letzte höchstens 0,12 s vor dem Schuss. Größere Beobachtungslücken und unplausible Sprünge unterbrechen die Reihe.

- **Regelmäßige Wechsel** erfordern mindestens vier Richtungswechsel mit einem Hub von jeweils mindestens 0,65 Balldurchmessern. Die Abstände müssen im Mittel mindestens 0,10 s betragen und höchstens um 25 % vom Mittel abweichen. Ein vor dem Schuss abgebrochener Takt zählt nicht weiter.
- **Gleichläufig oder gegenläufig** vergleicht Bewegungen in Schritten von 0,10 s über zwei Sekunden. Eine Reihe muss sich pro Schritt um mindestens 0,4 Balldurchmesser bewegen. Beide Reihen müssen die Richtung mindestens zweimal gewechselt haben. Für die Zuordnung braucht es sechs gemeinsame Bewegungen über mindestens 0,8 s, genügend Bewegungen in beiden Richtungen und mindestens 80 % Übereinstimmung. Sonst bleibt der Ablauf wechselnd oder unbewertet.
- **Schussfenster** vergleicht die Linie 0,30 s vor dem Schuss und beim Abspiel. Ball- und Fußbreite fließen ein. Bei unklarer Flugrichtung, Bandenschüssen oder fehlender Sicht kann der Vergleich ausfallen. Ein als geschätzt gekennzeichneter Schuss verdient eine zusätzliche Prüfung im Video.

## Zielschießen auf Ansage

Wähle unter **Training → Zielschießen** die Option **Zufällige Ziele** und öffne Kamera, Stream oder Simulator. Die Anzeige nennt „nah“, „Mitte“ oder „fern“ aus Sicht des Schützen. Hat der Browser eine lokale deutsche Stimme, kannst du **Ziele vorlesen** aktivieren. Bei fehlender Stimme oder einem Sprachfehler bleibt die Anzeige nutzbar. Es wird kein externer Sprachdienst ausgewählt.

Jeder erkannte Schuss löst ein neues Ziel aus. Zwei aufeinanderfolgende Ansagen sind verschieden. Mit **Nächstes Ziel** überspringst du eine Vorgabe oder wechselst nach einem übersehenen Versuch. **Erneut ansagen** wiederholt dieselbe Vorgabe. Ein Zielwechsel allein erhöht die Zahl der Versuche nicht.

Bei **Stopp & auswerten** gleicht die App die Aufnahme mit den Live-Zeitmarken ab. Die Zielvorgabe richtet sich nach der Zeit des Abspiels. Ein passender Live-Versuch innerhalb von 0,45 s behält seine damalige Vorgabe, selbst wenn die Nachanalyse das Abspiel knapp hinter den Zielwechsel verschiebt. Nur live gesehene Versuche bleiben nach einer vollständigen Nachanalyse offen. In der Auswertung lassen sich **Ziel**, **Richtung** und **Tor** getrennt ändern.

Die Übungsquote nennt den Anteil der Schüsse ins angesagte Drittel. Ein Tor im anderen Drittel kann also ein Tor und zugleich ein verfehltes Ziel sein. Bei importierten Videos fehlt die damalige Ansage, deshalb steht dort ein festes Ziel zur Wahl. Beim Vergleich einer Zufallsserie mit Spielen zeigt die App Tore pro Angriffsschuss. Im Spiel kennt sie das beabsichtigte Ziel nicht.

### Aufnahmequalität und Speicherung

Die Live-Zählung ist vorläufig. Nach einem vollständigen zweiten Durchlauf zeigt eine mindestens zwei Sekunden lange Aufnahme die mittlere Zahl dekodierter Bilder je Sekunde. Unter 25 Bildern/s erscheint ein Warnhinweis. Auch bei höherem Durchschnitt können kurze Lücken einen schnellen Schuss verdecken. Ohne Bildmaterial kann die Nachanalyse diesen Schuss nicht zuverlässig wiederherstellen. Ergänze einen fehlenden Versuch am Zeitpunkt im Video und prüfe das zugehörige Ziel.

Serien, Ansagen und optionale Videos liegen in IndexedDB im verwendeten Browserprofil. Bei importierten Dateien speichert die Videooption die ganze Datei. Löschen der Browserdaten entfernt diese lokalen Daten. Ein gespeichertes Spiel folgt den [bestehenden Regeln für Synchronisation und Videos](../README.md#offline-modus-und-synchronisation). Die Ballkontrollen und manuellen Verknüpfungen gehören zu den Spieldaten. Das Trainingsarchiv bleibt gerätelokal und verändert die Elo-Wertung nicht.

## Prüfstand mit dem Leonhart-Spielvideo

Geprüft wurde die lokale Originalaufnahme mit 35.192 Videobildern bis 09:46,60. FFmpeg dekodierte bei 480 × 270 Pixeln in vier Abschnitten mit acht Sekunden Vorlauf ab dem zweiten Abschnitt. Jeder Originalzeitstempel ging genau einmal und in Reihenfolge in dieselbe Spielauswertung ein. Der Vorlauf stabilisiert die Bilderkennung an den Abschnittsgrenzen. Im Browser wurden zusätzlich der erste Spielzug und die Bedienung des gespeicherten Berichts mit der Originaldatei geprüft. Die Videos bleiben aus Git ausgeschlossen.

| Zeitpunkt | Beobachtung im Prüflauf |
|---|---|
| 00:24,50 | Heim spielt von der Fünf. Der Block bleibt vom folgenden Gastangriff getrennt. |
| 00:31,13 | Gast spielt 5→3. Die Drei kontrolliert den Ball ab 00:31,87. |
| 00:33,00 bis 00:40,50 | Nach der letzten direkten Messung gibt es Hinweise auf den Halt an derselben Figur. Der Bericht bietet die Verbindung zum Schuss zur Prüfung an. |
| 00:40,52 | Beim Schuss von Gast ist die Linie frei. 0,30 s vorher deckt der Heimtorwart die Linie. Beide Reihen bewegen sich überwiegend gleichläufig, ohne regelmäßigen Takt. |
| 01:52,40 | Zuletzt liegen beide Abwehrreihen auf der projizierten Linie. |
| 07:35,02 | Die zunächst freie Linie ist beim Schuss durch die Zweierreihe gedeckt. |
| 08:55,87 | Die Torwartbewegung zeigt regelmäßige Wechsel um 0,52 s. Der Schusszeitpunkt ist geschätzt. |

Der Durchlauf lieferte sieben bestätigte Aufbaustarts, drei unsichere Pässe, sechs offene Fortsetzungen und einen belegten Abbruch. **Keine komplette mehrstufige Angriffskette war automatisch gesichert.** Für den ersten Abschluss ließ sich die Verbindung nach Sichtprüfung herstellen und wieder lösen. Vollständige Folgen inklusive 2→5→3→Schuss, direkte Wege, Wiederholungen und Unterbrechungen werden zusätzlich mit kontrollierten Ereignisfolgen getestet.

Zu 16 Schussszenen gab es Abwehrmessungen. Zehn erlaubten einen Linienvergleich und drei eine Aussage über die gemeinsame Bewegung beider Reihen. Das sind Beobachtungen dieses Durchlaufs. Eine unabhängig annotierte Referenz für alle Spielzüge fehlt. Die Zahlen erlauben keine Aussage über die Trefferquote der Erkennung.

### Nachprüfen und weiterentwickeln

- Browserprüfungen und Voraussetzungen stehen im [Testleitfaden](../frontend/e2e/README.md). Der Kameratest nutzt einen Videostream aus Testmaterial. Ein Test mit physischer Kamera, verschiedenen Geräten und Stimmen am Tisch steht noch aus.
- Die Aufzeichnung der Ballkontrolle steht in [possession.ts](../frontend/src/app/vision/possession.ts), die Zuordnung in [attack-report.ts](../frontend/src/app/games/attack-report.ts). Die Abwehrmessung steht in [defence-motion.ts](../frontend/src/app/vision/defence-motion.ts), die Zusammenfassung in [defence-analysis.ts](../frontend/src/app/games/defence-analysis.ts).
- [training-run.ts](../frontend/src/app/training/training-run.ts) koordiniert Aufnahme und Nachanalyse. [training.ts](../frontend/src/app/training/training.ts) enthält Zielzuordnung und Bewertung. Weitere Aufgaben und noch offene Ideen stehen im [Trainingskonzept](trainingskonzept.md).
