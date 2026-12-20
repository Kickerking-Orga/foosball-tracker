# Vom Spiel zum nächsten Training

Konzept für den Kicker Tracker · Die Beispielquoten und Übungsserien dienen zur Veranschaulichung.

Nach einem Spiel sollte ich eine konkrete Szene auswählen, daraus eine Übung starten und später sehen können, ob mir die Aktion auch im Wettkampf gelingt. Jede Empfehlung braucht eine beobachtbare Grundlage, einen Clip und eine Idee für den nächsten Versuch.

Die [Anleitung zum Training](../README.md#training) beschreibt die Bedienung. Die
[Spielanalyse mit Prüfbericht](spielanalyse.md) enthält Messregeln, Zeitmarken aus der
Leonhart-Aufnahme und die Grenzen der Erkennung. Die folgende Trainingsgeschichte beschreibt
auch Funktionen, die noch in Planung sind. Jede der 24 Ideen hat unten einen eigenen Stand.

## Ein Beispiel am Tisch

Im Spiel versuchst du einen Pass von der Fünf auf die Drei. Die gegnerische Fünf blockt. Du bekommst den Ball zurück und spielst sofort denselben Weg. Wieder geblockt. Im Spielbericht kannst du beide Versuche hintereinander ansehen und **Diese Situation trainieren** wählen.

Die App übernimmt deine Seite, den Passweg und die Ausgangsstellung aus der Szene. Im 3D-Bild siehst du, wie du die gegnerische Fünf für die Übung hinstellen kannst. Du entscheidest, ob du alleine, gegen eine feststehende Reihe oder mit aktiver Gegenwehr trainierst.

1. **Vorbereiten.** Kamera einrichten, Seiten bestätigen, Ball einmal an Start und Ziel zeigen. Bei schlechter Sicht auf eine der Reihen warnt die App vor dem Start. Du gibst das Ziel der Serie vor.
2. **Spielen.** Die Kamera nimmt lokal auf. Ein kurzer Ton bestätigt auf Wunsch den gezählten Versuch. Während des Ballwechsels bleibt die App still. Die Anzeige lässt sich aus der Entfernung lesen. Eine freie Serie lässt sich jederzeit beenden.
3. **Prüfen.** Die App wertet die Aufnahme nach der Serie noch einmal aus. Du siehst offene Szenen zuerst und kannst mit einem Tipp korrigieren, einen fehlenden Versuch ergänzen oder einen versehentlich gezählten Einwurf entfernen.
4. **Verstehen.** Ein gelungener und ein misslungener Versuch laufen synchron ab dem Abspiel. Ballweg, gegnerische Fünf und Stellung der eigenen Drei lassen sich einzeln einblenden. Bei Verdeckung bleibt der geschätzte Teil gestrichelt.
5. **Wiederholen.** Du änderst eine Sache und wiederholst die Serie. Das Profil merkt sich die Übung und sucht in den nächsten Spielen nach derselben Situation.

### So könnte das Feedback nach einer Serie klingen

> **6 von 8 auswertbaren Pässen gefangen.** Bei zwei weiteren Versuchen war die Annahme verdeckt. Beide Fehlversuche kamen an der gegnerischen Fünf zurück. Einen davon hast du wieder gesichert.
>
> Schau dir Versuch 3 und 7 an. Beim Abspiel stand jeweils eine Figur im Weg zur Bande. In Versuch 5 war der Weg frei. Spiele die nächste Serie mit wechselnder Deckung. Entscheide erst beim Anspiel zwischen Bande und Innenbahn.

Eine andere Serie kann dieselbe Fangquote haben und eine andere Übung erfordern. Erreichen beide Fehlversuche die Drei und springen von dort zurück, wäre die nächste Aufgabe, zehn Zuspiele aus derselben Position kontrolliert zu stoppen. Zeigt das Bild nur eine Lücke in der Ballspur, fragt die App nach der Szene.

## 24 Ideen für Auswertung und Training

**Umgesetzt** kennzeichnet nutzbare Funktionen. **Teilweise** nennt die noch fehlende
Auswertung. **Offen** bezeichnet einen Vorschlag für eine spätere Version. Der Praxistest
mit verschiedenen physischen Kameras bleibt eine eigene Aufgabe.

### Passen und Fangen

| Nr. | Idee | Was lerne ich daraus? | Umsetzungsstand |
|---|---|---|---|
| 1 | Passwege 5→3 | Welche geraden, schrägen und über die Bande gespielten Pässe kommen an? Strecke und Zielzone getrennt filtern. | Teilweise. Passarten und Zielzonen im Bericht, kombinierte Filter fehlen. |
| 2 | Block oder Annahme? | Wie viele Bälle kehren vor der Drei um, wie viele erreichen die Drei und springen zurück? Nur eindeutig beobachtete Fälle zuordnen. | Umgesetzt. Block, Rückgewinn und wegspringende Annahme mit Korrektur im Training. |
| 3 | Zweiter Ball | Wer kontrolliert nach einem Block den nächsten Ball? Ein misslungener Pass mit Rückgewinn kostet keinen neuen Ballbesitz. | Umgesetzt. Die erste belegte Kontrolle nach dem Block erscheint in der Folge. |
| 4 | Zweiter Versuch | Was passiert, wenn ich nach einem Block denselben Weg spiele oder wechsle? Zwei Versuche in einem Clip zeigen. | Teilweise. Gleicher oder anderer Weg mit zwei Zeitmarken, kein eigener zusammenhängender Export. |
| 5 | Fangbereich | Wo trifft der Ball relativ zum nächsten Fuß ein? Bei gut sichtbaren Pässen gelungene und wegspringende Annahmen übereinanderlegen. | Offen. Abstand zum Fuß bei Ankunft und genaue Überlagerung fehlen. |
| 6 | Tempo der Zuspiele | Ab welchem beobachteten Tempobereich sinkt meine Fangquote auf derselben Route? Nur Ballwege mit genügend Messpunkten einsetzen. | Offen. Vergleichbare Geschwindigkeitsgruppen pro Passweg fehlen. |

### Abschluss und Verteidigung

| Nr. | Idee | Was lerne ich daraus? | Umsetzungsstand |
|---|---|---|---|
| 7 | Ziel auf Ansage | Die App sagt zufällig „nah“, „Mitte“ oder „fern“. Gewähltes Ziel, geschätzte Schussrichtung und tatsächlicher Treffer erhalten getrennte Ergebnisse. | Umgesetzt. Live mit optionaler lokaler Stimme, je Versuch korrigierbar. |
| 8 | Frontpin in drei Richtungen | Aus derselben Ausgangsposition ziehen, gerade schießen oder schieben. Welche Variante weicht vom angesagten Ziel ab? | Teilweise. Ziel und Schussart sind erfasst. Ein eigener Serienvergleich nach Zugrichtung fehlt. |
| 9 | Schussfenster | War die gewählte Linie kurz vor dem Schuss offen und beim Abspiel zugestellt? Die Szene an beiden Zeitpunkten anhalten. | Umgesetzt. Schusslinie 0,30 s vor und beim Abspiel mit direktem Sprung ins Video. |
| 10 | Verräterische Vorbereitung | Unterscheiden sich Wartezeit und Startposition vor kurzen und langen Abschlüssen? Ein Mitspieler versucht im verdeckten Replay, die Variante vorherzusagen. | Teilweise. Haltezeit und Vorhersagespiel vorhanden. Vergleich von Startpunkten und Vorbereitung fehlt. |
| 11 | Abwehr im Gleichschritt | Wann decken Torwart und Zweier dieselbe Linie und lassen eine andere lange frei? Die beiden abgedeckten Bereiche einzeln einfärben. | Teilweise. Gemeinsame Bewegung, periodische Wechsel und doppelte Deckung auf der Schusslinie. Flächige Lückenkarte pro Zeitpunkt offen. |
| 12 | Block und Sicherung | Nach welchen abgewehrten Schüssen folgt eigener Aufbau, erneuter gegnerischer Abschluss oder ein freier Ball? | Teilweise. Nächste gesicherte Reihe erfasst. Weitere Folgeaktionen nach der Abwehr fehlen. |

### Einzel und Doppel

| Nr. | Idee | Was lerne ich daraus? | Umsetzungsstand |
|---|---|---|---|
| 13 | Einzel · freie Schussbahn von hinten | Bei welchen Schüssen von der Zwei stand eine eigene Figur auf der projizierten Bahn? Die Stellung der geparkten Reihen im Replay prüfen. | Offen. Eigene Figuren auf der Schussbahn gesondert markieren. |
| 14 | Einzel · zurück in die Abwehr | Nach Verlust auf der Drei messen, wann die Abwehr erstmals die direkte Linie zum Ball schließt. War sie schon zu, zählt das separat. | Offen. Erste nachweisbare Deckung nach Ballverlust messen. |
| 15 | Einzel · Aufbauwahl | Nach gesichertem Ball hinten die Fortsetzungen 2→5, 2→3 und Abschluss getrennt verfolgen. Wie oft folgt eine eigene kontrollierte Offensivaktion? | Teilweise. Aufbauwege und Abschlüsse erfasst. Kein Vergleich aller Entscheidungen nach Ballgewinn. |
| 16 | Doppel · Übergabe | Welche Route von der Zwei auf die Fünf oder Drei funktioniert für genau diese beiden Personen in dieser Rollenverteilung? | Umgesetzt. Paarung und Rollen in Training, Tagebuch und Spielvergleich. |
| 17 | Doppel · gemeinsamer Aufbau | Bei welchem Schritt endet 2→5→3→Schuss am häufigsten? Jede Stufe mit der vorherigen als Bezugsgröße anzeigen. | Umgesetzt. Aufbau ab der Zwei, erreichte Reihen, Abschlüsse, offene Schritte und manuell geprüfte Verbindungen. |
| 18 | Doppel · Abwehr entlasten | Wie oft sichert der Sturm einen von hinten abgewehrten Ball auf der Fünf oder Drei? Als gemeinsame Leistung erfassen. | Teilweise. Die nächste Kontrolle ist sichtbar. Eine eigene Paarungsquote nach Schüssen fehlt. |
| 19 | Doppel · Rollenwechsel | Wie verändern sich gemeinsame Übergaben und zugelassene Abschlüsse nach einem Tausch? Gegner und Länge des Abschnitts mit anzeigen. | Teilweise. Getrennte Abschnitte mit Rollenbesetzung. Vergleich je Spielminute offen. |
| 20 | Doppel · freie Bahn für die Zwei | Eine Variante vorher absprechen. Sind Fünf und Drei beim Abschluss von hinten aus der vereinbarten Bahn? Die erste blockierende Reihe markieren. | Offen. Abgesprochene Linie als eigene Aufgabe erfassen und auswerten. |

### Spielerprofil und Vorbereitung

| Nr. | Idee | Was lerne ich daraus? | Umsetzungsstand |
|---|---|---|---|
| 21 | Eigene Referenzszene | Einen gelungenen Pass oder Schuss als Vorbild speichern und aktuelle Versuche am Abspiel synchron danebenlegen. | Teilweise. Zwei Versuche innerhalb einer Serie vergleichbar. Dauerhafte Referenz über Serien hinweg offen. |
| 22 | Gegner lesen | Kurz vor dem Abspiel stoppen, Richtung tippen, dann auflösen. Neue Szenen getrennt von bereits gesehenen zählen. | Teilweise. Vorhersage und Auflösung mit lokalem Spielvideo. Getrennte Wertung bekannter Szenen offen. |
| 23 | Tischwechsel | Dieselbe Serie auf Leonhart, Garlando oder Tornado wiederholen. Zeigen, welche Wege ich auf einem anderen Tisch zuerst üben möchte. Das Tischmodell bestätigen lassen. | Teilweise. Tisch im Tagebuch gespeichert. Automatischer Vergleich gleichartiger Serien pro Modell offen. |
| 24 | Transfer ins Spiel | Die geübte Aktion im nächsten Einzel oder Doppel wiederfinden. Wie oft versuche ich sie überhaupt, wie oft gelingt sie unter aktiver Deckung? | Umgesetzt. Bis zu drei passende Spiele davor und danach, getrennt nach Einzel, Doppel und eingetragener Paarung. |

## So bleibt die Zuordnung fair

**Einzel.** Eine Person bedient alle Reihen. Der Verlauf zeigt Aufbau, Angriff, Rückkehr in die Abwehr und den zweiten Ball. Eine Kamera auf das Spielfeld kann zeigen, wann eine Figur eine Linie deckt. Die tatsächliche Griffwechselzeit bleibt unbekannt.

**Doppel.** Zum persönlichen Profil kommen zwei Ansichten für die Paarung hinzu, etwa „Alex hinten / Kim vorne“ und „Kim hinten / Alex vorne“. Ein Wechsel beginnt einen neuen Abschnitt. Die Zuordnung gilt ab dem Zeitpunkt des Wechsels. Unbesetzte Rollen bleiben anonym.

| Aktion | Persönliche Auswertung | Gemeinsame Auswertung |
|---|---|---|
| 5→3 | Der Sturm spielt und fängt selbst. | Folgeaktion im Aufbau |
| 2→5 oder 2→3 | Abwehr spielt ab. Sturm bekommt nur bei erkennbar erreichbarem Zuspiel eine bewertbare Annahme. | Kontrollierte Übergaben je Route und Rollenverteilung |
| 2→5→3→Schuss | Jede Aktion gehört zur jeweils bedienten Reihe. | Ein Aufbau mit mehreren Stufen |
| Abpraller nach Block | Nächste gesicherte Ballkontrolle der zuständigen Person zuordnen. | Ballbesitz behalten, zurückgewonnen oder verloren |

**Beispiel für einen gemeinsamen Aufbau.** Von zwölf vollständig beobachteten Aufbauten erreichen neun die Fünf. Sechs dieser neun erreichen die Drei. Aus fünf der sechs entsteht ein Schuss. Der erste Trainingshinweis zeigt zwei Abbrüche zwischen Fünf und Drei. Die beiden spielen diese Stelle nach und wählen selbst, ob sie den Pass oder die Annahme üben. Ein Aufbau mit verlorenem Bildkontakt bleibt bis zur letzten gesicherten Stufe auswertbar. Der unbekannte Folgeschritt bleibt offen.

## Was im Spielerprofil stehen sollte

- **Heute üben.** Ein Ziel mit Begründung aus den letzten vergleichbaren Spielen, zwei Szenen und „Serie starten“. Bei wenig Material erst die Szenen zur Auswahl anbieten.
- **Meine Rollen.** Einzel, Doppel vorne, Doppel hinten und jeweilige Paarung. Pro Ansicht die wichtigsten Aktionen, Anzahl auswertbarer Versuche und offene Fälle. Bei einem Seitenwechsel bleiben die Richtungen aus Spielersicht gleich.
- **Meine Trainingshistorie.** Datum, Tisch, Übung, Gegenwehr, Partner, Ziel, Ergebnis, eigener Kommentar und Referenzclip. Freies Training, feste Deckung, aktive Deckung und Wettkampf bleiben getrennt. Training verändert weder Spielbilanz noch Elo.
- **Im Spiel wiedergefunden.** Für eine gewählte Übung die letzten passenden Spiele vor dem Training und die nächsten drei danach öffnen. Häufigkeit und Erfolgsquote gemeinsam lesen. Einen selten gespielten Weg mit zwei Treffern als Beobachtung kennzeichnen.
- **Meine Szenen.** Nach Spieler, Partner, Gegner, Tisch, Passweg und Ausgang filtern. Jeweils direkt zum Video und zur 3D-Stellung springen. Eine Korrektur aktualisiert alle betroffenen Auswertungen.

## Eine Einheit für 20 Minuten

| Zeit | Am Tisch | Danach ansehen |
|---|---|---|
| 0–2 min | Kamera prüfen, Seite wählen, Ziel festlegen | Sind Start und Annahme sichtbar? |
| 2–6 min | Zehn Pässe 5→3 über den bevorzugten Weg | Ein gelungener und ein gescheiterter Versuch |
| 6–10 min | Zehn Pässe über den zweiten Weg bei gleicher Deckung | Frühe Blocks und wegspringende Annahmen |
| 10–15 min | Partner wechselt die Deckung, Passweg frei wählen | Wie oft blieb der Ball nach dem Block beim eigenen Team? |
| 15–19 min | Kurzes freies Spiel ohne Hinweise | Welche Variante kam von selbst zum Einsatz? |
| 19–20 min | Eine Szene speichern und nächstes Ziel wählen | Welche Aktion im nächsten Spiel wiederfinden? |

Allein lässt sich die aktive Phase durch wechselnde feste Stellungen ersetzen. Der Abschluss ist dann eine freie Serie. Die App speichert diese Variante getrennt von einer Einheit gegen einen beweglichen Gegner.

## Anforderungen für weitere Ausbaustufen

1. **Serien und Korrekturen.** Bereits verfügbar sind 5→3, 2→5, 2→3 und Zielschießen. Pro Versuch speichert die App Zeitbereich, Zielvorgabe, beobachteten Ausgang, Zuordnung der Spieler und Verweis auf die Aufnahme. Eine manuelle Korrektur hat Vorrang vor späteren Analyseläufen. Bei zehn geplanten und nur acht beobachteten Versuchen fehlen zwei zur Prüfung. Es entstehen keine künstlichen Fehlversuche.
2. **Live und Nachanalyse.** Die Live-Anzeige ist vorläufig. Bei hoher Last überspringt die Kameraschleife Bilder. Die gespeicherte Aufnahme wird lokal erneut ausgewertet. Zeitmarken beziehen sich auf die Aufnahme. Ein zweiter Durchlauf gleicht Versuche ab und zählt sie jeweils einmal. Clips oder das ganze Video lassen sich nach der Auswertung optional behalten. Die Auswertung soll auch ohne Cloud-Dienst funktionieren.
3. **Ballbesitz und Aufstellung.** Für Spielzüge braucht es eine zeitliche Folge bestätigter Ballkontrollen mit Team und Reihe. Lose Bälle, längere Verdeckungen, Kameraschnitte, Einwürfe und Tore brauchen eigene Zustände. Ein Block allein beendet den Ballbesitz noch nicht. Positionswechsel müssen auch bei der durchgehenden Videoaufnahme markierbar sein.
4. **Hinweise mit Belegen.** Erst Beobachtung, dann Übungsvorschlag. Eine geometrisch offene Linie ist eine mögliche Alternative. Die App kann daraus weder ein sicheres Tor noch eine Absicht ableiten. Rekonstruierte Frontpins helfen im Replay und lösen allein keine Wertung aus.

### Nächster Praxistest am Tisch

Zwei Personen markieren unabhängig die tatsächlichen Versuche, den Ausgang und die unklaren Stellen mehrerer neuer Serien. Dieselbe Aufnahme läuft einmal live und einmal als Datei. Der Vergleich umfasst übersehene und doppelt gezählte Versuche, falsche Zuordnungen, offene Fälle und benötigte Korrekturen pro Serie. Besonders wichtig sind frühe Blocks, verdeckte Frontpins, Einwürfe, Abpraller und Rollentausch. Danach wiederholen wir den Test mit einer anderen Kamera und auf einem anderen Tisch.

Wichtig ist, ob Spieler nach einer Serie den entscheidenden Unterschied im Clip erkennen und ohne Hilfe eine passende zweite Serie starten können.

## Anknüpfungspunkte

Die App enthält bereits [Pass- und Schussereignisse](../frontend/src/app/vision/scouting.ts), [Aufstellungen und Spielabschnitte](../frontend/src/app/core/models.ts), [Szenen zu Stärken und Schwächen](../frontend/src/app/players/insights.ts) und [die Kameraschleife](../frontend/src/app/live/analysis-loop.ts). Die vorhandene [Spielanalyse](../README.md#benutzung) liefert damit den Ausgangspunkt für die Serien.

Die [Übungsstufen der ITSF](https://s3.tablesoccer.org/organization/ITSF/education/Poster_de.pdf#page=2) geben Anregungen für Passvarianten, Blocken mit anschließender Ballkontrolle, die Kombination 2→5→3 und das Üben auf verschiedenen Tischmodellen. Die genannten Serien und Wertungen sind eigene Vorschläge für den Tracker.

Das Anhalten des Videos vor einer Aktion ist als sportübergreifende Trainingsmethode untersucht. Die [Metaanalyse von Müller und Kollegen](https://pmc.ncbi.nlm.nih.gov/articles/PMC11467115/) motiviert Idee 22. Ob sich das Vorhersagen in der App auf die Abwehr am Kickertisch überträgt, müsste der Praxistest zeigen.
