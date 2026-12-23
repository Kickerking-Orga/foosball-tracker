# Das Tischmodell: Kicker im Bild finden, lokal im Browser

Das Tischmodell ist ein kleines neuronales Netz. Es bekommt ein einzelnes Bild und sagt, wo darin der Kicker steht: die vier Ecken des Spielfelds und beide Enden aller acht Stangen. Es läuft vollständig im Browser. Kein Bild verlässt das Gerät, es gibt keine Kosten pro Bild und keine Wartezeit auf einen Server.

> **Stand: 23. Dezember 2026.** Das kleine Modell ist in die App eingebaut, zusammen mit dem Gedächtnis für Kameraeinstellungen. Der Code liegt in `frontend/src/app/vision/`: `table-net.ts` liest das Bild und passt den Tisch ein, `camera-analyzer.ts` merkt sich die Kameras, `net-runtime.ts` lädt Modell und Laufzeit. Das Modell selbst ist `frontend/public/models/tischmodell.onnx`.

## Was das Netz sieht und was es liefert

![Vier Schritte: das verkleinerte Eingangsbild, die vermuteten Stellen als helle Flecken, die 20 genauen Punkte, das daraus berechnete Spielfeld mit acht Stangen](bilder/tischmodell-ablauf.webp)

1. Das Netz sieht nur ein stark verkleinertes Bild. Das reicht für die grobe Lage und ist der wichtigste Grund für das Tempo.
2. Für jeden gesuchten Punkt entsteht eine Karte. Helle Stellen bedeuten: „Hier liegt der Punkt wahrscheinlich.“
3. Aus jeder Karte wird eine genaue Stelle berechnet, feiner als das Raster der Karte. Die Farben im Bild stehen für die vier Ecken, Weiß für die Stangenenden.
4. Durch alle 20 Punkte wird ein starrer Tisch mit den bekannten Maßen gelegt. Spielfeld und Stangen teilen sich eine Kamera, deshalb kann kein einzelner Punkt das Feld verziehen. Ein Arm vor der Stange oder ein falscher Punkt stört dabei nicht.

| Ausgabe | Anzahl | Verwendung |
|---|---|---|
| Ecken des Spielfelds am Boden | 4 | Lage und Perspektive des Tisches |
| Enden der acht Stangen | 16 | Genaue Lage, auch bei Verdeckung |
| Oberkörper einer Figur je Mannschaft | 2 | Stelle, an der die App die Trikotfarbe abliest |
| „Dieser Punkt ist nicht im Bild“ | 22 | Abgeschnittene Tische, Nahaufnahmen |
| Ist überhaupt ein Kicker zu sehen? | 1 | Zuschauer, Zeitlupen, Werbung überspringen |
| Liegt der Tisch quer im Bild? | 1 | Kamera von der Seite oder von oben |
| Drei Torwartfiguren statt einer? | 1 | Hinweis auf das Tischmodell, z. B. Tornado |

Das Netz sucht weder den Ball noch jede einzelne Figur. Beides erledigt die vorhandene Bilderkennung in `frontend/src/app/vision/`, sobald sie die Lage des Tisches kennt. Dieser Weg ist schneller und genauer: Die Figuren sitzen auf bekannten Stangen, und der Ball ist im verkleinerten Bild oft nur ein bis zwei Bildpunkte groß.

## Beispiele

![Sechs Beispiele: hinter dem Tor, von oben, schräg im Bild, Arme vor den Stangen, ein halb sichtbarer Tisch und ein grünes Brett ohne Stangen](bilder/tischmodell-beispiele.webp)

Gelb sind die berechneten Stangen, rosa ist der Rand des Spielfelds am Boden. Von der Seite gesehen reicht er unter die vordere Bande, weil die Wand dort den Boden verdeckt.

„Genau“ heißt: höchstens 12 Bildpunkte neben der wahren Stelle, bezogen auf 1280 Punkte Bildbreite. Die wahre Stelle ist hier bekannt, weil der Simulator jeden Punkt exakt ausgibt. Es zählt also nicht, wie sicher sich das Netz fühlt.

Ist der Tisch nicht vollständig im Bild, gibt es bewusst keine Kalibrierung. Für eine Auswertung müssen beide Tore und alle acht Stangen sichtbar sein.

Alle Bilder auf dieser Seite stammen aus dem 3D-Simulator. Aufnahmen echter Spiele bleiben privat und gehören nicht ins Repository.

## Ablauf im Browser

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart TD
    V["Kamera, Video oder Stream"] --> P{"Gleiche Kameraeinstellung<br/>wie eben?"}
    P -- "ja, fast immer" --> K["Kalibrierung unverändert lassen"]
    P -- "nein" --> R{"Passt ein gemerktes<br/>Referenzbild?"}
    R -- "ja" --> O["Gemerkte Kalibrierung laden"]
    R -- "nein" --> N["Tischmodell<br/>auf dem verkleinerten Bild"]
    N --> T{"Ganzer Kicker im Bild<br/>und Kamera ruhig?"}
    T -- "nein" --> W["Auswertung pausieren,<br/>Hinweis anzeigen, weiter prüfen"]
    T -- "ja" --> G["Starren Tisch einpassen"]
    G --> Q{"Passen die Punkte<br/>zusammen?"}
    Q -- "ja" --> C["Neue Kalibrierung"]
    Q -- "nein, z. B. Draufsicht" --> E["Kanten im größeren Bild suchen<br/>calibrateReading"]
    E --> C
    C --> M["Mit Referenzbild merken"]
    K --> B["Ball, Figuren und Wertung"]
    O --> B
    M --> B

    classDef gleich fill:#d7f0dd,stroke:#2f7d46,color:#10331c
    classDef neu fill:#fde9c8,stroke:#b3741a,color:#3d2604
    class P,K,R,O gleich
    class N,T,W,G,Q,E,C,M neu
```

Grün ist der Normalfall und kostet fast nichts. Orange läuft nur bei einer Kamera, die die App noch nicht kennt.

Der gleiche Ablauf steckt in der Live-Ansicht und in der Hintergrundanalyse geöffneter Videos. Beide vergleichen fünfmal pro Sekunde. Ein einzelnes abweichendes Bild zählt noch nicht als Schnitt, es könnte ein Arm sein. Unter „Analyse“ › „Einstellungen“ lässt sich „Kamerawechsel folgen“ abschalten, dann gilt wie früher eine Kalibrierung für die ganze Aufnahme. Simulator und Fotos nutzen das Gedächtnis nicht.

Lässt sich das Modell nicht laden, etwa ohne Netz beim ersten Besuch, sucht die App den Tisch wie bisher allein über die Kanten des Spielfelds und folgt keinen Kamerawechseln.

### Gleiche Kamera: nichts ändern

Solange die Kamera steht, darf sich nichts ändern. Die Vorprüfung vergleicht ein graues Bild von 80 × 45 Punkten mit dem Referenzbild der aktuellen Kalibrierung. Sie betrachtet nur Kanten im Bereich des Tisches, damit Licht und Zuschauer keine Rolle spielen. Das Ergebnis ist eine Zahl zwischen 0 und 1, ab 0,5 gilt die Einstellung als gleich:

| Situation | Übereinstimmung |
|---|---|
| Gleiche Einstellung, laufendes Spiel | ab 0,5 |
| Kamera um 2 Punkte verschoben (bei 1280 Breite) | etwa 0,96 |
| Kamera um 8 Punkte verschoben | etwa 0,6 |
| Kamera um 16 Punkte verschoben | 0,1 bis 0,3 |
| Andere Kamera | unter 0,2 |

Gemessen mit 160 × 90 Punkten an 3049 Einzelbildern aus acht Videos. Mit 80 × 45 Punkten erkannte der Ablauf dieselben Kameras gleich gut. Nur 24 von 2943 Vergleichen lagen zwischen 0,2 und 0,5, meist Überblendungen oder ein verdeckter Tisch.

### Bekannte Kamera: gemerkte Kalibrierung laden

Streams wechseln oft zwischen wenigen festen Kameras. Zu jeder Kalibrierung bleibt deshalb ihr Referenzbild gespeichert. Wechselt das Bild, werden zuerst alle Referenzbilder verglichen. Passt eines, gilt dessen Kalibrierung sofort wieder, auch mit allen Korrekturen von Hand. Erst wenn keines passt, läuft das Netz.

| | Dauer | Ergebnis |
|---|---|---|
| Referenzbilder vergleichen | rund 0,1 ms | Exakt die alte Kalibrierung |
| Netz neu lesen lassen | rund 20 ms | Neue Kalibrierung, weicht um einige Punkte ab |
| Netz und Kantensuche | rund 220 ms | Neue Kalibrierung, weicht um einige Punkte ab |

Der Vergleich ist also gut hundertmal schneller. Wichtiger als das Tempo ist die Ruhe: Nach jedem Schnitt liegt das Feld wieder auf denselben Punkten.

Durchgespielt an 1577 Einzelbildern aus vier Streams mit Kamerawechseln, jeweils mit einem Netz, das dieses Video nicht kannte:

| Stream | Gefundene Kameras mit ganzem Tisch | Rückkehr aus dem Gedächtnis | Hauptkamera richtig kalibriert |
|---|---|---|---|
| Leonhart | 2 | 33 | 124 von 124 |
| Garlando | 2 | 24 | 197 von 197 |
| Tornado A | 3 | 81 | 286 von 286 |
| Tornado B | 2 | 88 | 239 von 242 |

Neun Kalibrierungen genügten für alle vier Streams. Kein Bild einer anderen Kamera bekam die Kalibrierung der Hauptkamera. Die drei falschen Bilder bei Tornado B zeigen Überblendungen. Für die Nebenkameras gibt es keine geprüfte Kalibrierung zum Vergleich, ihre Genauigkeit ist deshalb nicht enthalten.

Das Gedächtnis gilt, solange die Aufnahme geöffnet ist. Dauerhaft gespeichert wird wie bisher eine Kalibrierung je Video oder Kamera. Die übrigen Kameras lernt die App beim nächsten Öffnen neu, das dauert je Kamera etwa eine Sekunde.

### Tore und Wiederholungen

Die App wertet jede Kamera mit ganzem Tisch aus. Übertragungen zeigen Tore aber gern ein zweites Mal aus einem anderen Winkel. Trifft dieselbe Mannschaft innerhalb von zwölf Sekunden in zwei verschiedenen Kameras, zählt deshalb nur das erste Tor. Zwei echte Tore in so kurzer Zeit gehen dabei verloren, wenn dazwischen die Kamera wechselt.

Verglichen an zwölf Ausschnitten aus sieben Videos, zusammen gut sieben Minuten: Kein Tor wurde doppelt gezählt. In einem Garlando-Spiel fiel ein Tor in der Draufsicht. Bisher stand dort nur die Wiederholung vier Sekunden später in der Liste, jetzt das Tor selbst. Eine Nahaufnahme mit halbem Tisch wertete die App bisher 13 Sekunden lang mit der falschen Kalibrierung aus, jetzt pausiert sie.

### Neue Kamera: erst merken, wenn alles stimmt

Eine falsche gemerkte Kalibrierung würde bei jeder Rückkehr stören. Deshalb gelten drei Bedingungen:

- **Ganzer Tisch.** Alle vier Ecken und alle 16 Stangenenden liegen im Bild, und das Netz hat mindestens 16 der 20 Punkte wirklich gesehen. Alle 301 vollständigen Testbilder echter Tische haben das bestanden. Nahaufnahmen mit halbem Tisch werden abgelehnt. Im Simulator fielen 43 von 50 abgeschnittenen Tischen auf. Von den sieben übersehenen ragten sechs nur um 2 bis 4 % der Bildbreite hinaus.
- **Ruhige Kamera.** Das Netz liest ein zweites Bild, das eine halbe Sekunde später kommt. Beide Bilder und beide Ergebnisse müssen übereinstimmen. Ohne diese Prüfung merkte sich der Ablauf auch Überblendungen, bei denen zwei Kameras ineinanderlaufen.
- **Punkte passen zusammen.** Weichen die 20 Punkte im Mittel um mehr als 10 Bildpunkte vom starren Tisch ab, übernimmt die Kantensuche. Bei normaler Ansicht sind es im Mittel 4 bis 5, bei Bildern von oben 13 bis 15.

Die Kantensuche `calibrateReading` in `vision/auto-calibration.ts` nutzt auch „Mit KI erkennen“. Diese Erkennung über die Schnittstelle von Mistral bleibt für den Hersteller des Tisches zuständig. Sie braucht je Bild 12 bis 16 Sekunden, das Tischmodell rund 20 Millisekunden.

## Aufbau

Beide Varianten haben den gleichen Aufbau: Blau wird das Bild schrittweise kleiner und die Bedeutung größer, grün geht es zurück zur genauen Stelle, orange sind die Ausgaben. Sie unterscheiden sich in Bildgröße, Zahl der Kanäle und Zahl der Blöcke. Ein Kanal ist eine Karte, die auf ein bestimmtes Merkmal reagiert, etwa auf helle schräge Linien.

### Klein, in der App

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart TD
    I["Bild 320 × 192, 3 Farben"] --> S0["Eingang: Faltung 3×3<br/>160 × 96, 16 Kanäle"]
    S0 --> S1["Stufe 1: 2 Blöcke 3×3<br/>80 × 48, 24 Kanäle"]
    S1 --> S2["Stufe 2: 2 Blöcke 3×3<br/>40 × 24, 32 Kanäle"]
    S2 --> S3["Stufe 3: 3 Blöcke 5×5<br/>20 × 12, 64 Kanäle"]
    S3 --> S4["Stufe 4: 2 Blöcke 5×5<br/>10 × 6, 96 Kanäle"]
    S4 --> G["Gesamteindruck<br/>1 × 1, 64 Kanäle"]
    S4 --> M0["10 × 6, 48 Kanäle"]
    G --> M0
    M0 -- "2× größer" --> M1["Mischen<br/>20 × 12, 48 Kanäle"]
    M1 -- "2× größer" --> M2["Mischen<br/>40 × 24, 48 Kanäle"]
    M2 -- "2× größer" --> M3["Mischen<br/>80 × 48, 48 Kanäle"]
    S3 -. Details .-> M1
    S2 -. Details .-> M2
    S1 -. Details .-> M3
    M3 --> H["22 Karten 80 × 48<br/>Ecken, Stangenenden, Trikots"]
    G --> Z["25 Zahlen<br/>nicht im Bild, Kicker ja/nein, quer, Torwart"]

    classDef ein fill:#e4e7ec,stroke:#56606e,color:#1c222b
    classDef runter fill:#d6e6fb,stroke:#2b62a8,color:#0c2647
    classDef rauf fill:#d7f0dd,stroke:#2f7d46,color:#10331c
    classDef aus fill:#fde9c8,stroke:#b3741a,color:#3d2604
    class I ein
    class S0,S1,S2,S3,S4 runter
    class G,M0,M1,M2,M3 rauf
    class H,Z aus
```

### Mittel, nur zum Vergleich

Diese Variante ist trainiert und gemessen, aber [nicht eingebaut](#genauigkeit).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart TD
    I["Bild 384 × 224, 3 Farben"] --> S0["Eingang: Faltung 3×3<br/>192 × 112, 16 Kanäle"]
    S0 --> S1["Stufe 1: 2 Blöcke 3×3<br/>96 × 56, 24 Kanäle"]
    S1 --> S2["Stufe 2: 3 Blöcke 3×3<br/>48 × 28, 40 Kanäle"]
    S2 --> S3["Stufe 3: 4 Blöcke 5×5<br/>24 × 14, 80 Kanäle"]
    S3 --> S4["Stufe 4: 3 Blöcke 5×5<br/>12 × 7, 160 Kanäle"]
    S4 --> G["Gesamteindruck<br/>1 × 1, 64 Kanäle"]
    S4 --> M0["12 × 7, 64 Kanäle"]
    G --> M0
    M0 -- "2× größer" --> M1["Mischen<br/>24 × 14, 64 Kanäle"]
    M1 -- "2× größer" --> M2["Mischen<br/>48 × 28, 64 Kanäle"]
    M2 -- "2× größer" --> M3["Mischen<br/>96 × 56, 64 Kanäle"]
    S3 -. Details .-> M1
    S2 -. Details .-> M2
    S1 -. Details .-> M3
    M3 --> H["22 Karten 96 × 56<br/>Ecken, Stangenenden, Trikots"]
    G --> Z["25 Zahlen<br/>nicht im Bild, Kicker ja/nein, quer, Torwart"]

    classDef ein fill:#e4e7ec,stroke:#56606e,color:#1c222b
    classDef runter fill:#d6e6fb,stroke:#2b62a8,color:#0c2647
    classDef rauf fill:#d7f0dd,stroke:#2f7d46,color:#10331c
    classDef aus fill:#fde9c8,stroke:#b3741a,color:#3d2604
    class I ein
    class S0,S1,S2,S3,S4 runter
    class G,M0,M1,M2,M3 rauf
    class H,Z aus
```

| | Klein | Mittel |
|---|---|---|
| Verwendung | In der App, auf allen Geräten | Nur Vergleich |
| Eingangsbild | 320 × 192 | 384 × 224 |
| Gelernte Werte | 290.751 | 842.287 |
| Rechenschritte je Bild (Multiplikation und Addition) | 138 Mio. | 317 Mio. |
| Modelldatei, Gewichte mit 16 Bit | 0,6 MB | 1,7 MB |
| Rasterweite der Karten im Eingangsbild | 4 Punkte | 4 Punkte |
| Sichtfeld eines Werts nach Stufe 3 / 4 | 199 / 391 Punkte | 279 / 599 Punkte |

### Ein Block

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart LR
    A["n Kanäle"] --> B["Faltung 1×1<br/>auf 4n Kanäle"] --> C["Faltung 3×3 oder 5×5,<br/>jeder Kanal für sich"] --> D["Faltung 1×1<br/>zurück auf n Kanäle"] --> E(("+")) --> F["n Kanäle"]
    A -- "Abkürzung" --> E
```

Eine normale Faltung verrechnet jeden Kanal mit jedem Nachbarpunkt aller Kanäle. Hier ist das getrennt: Zuerst schaut jeder Kanal nur in seine eigene Nachbarschaft, danach mischt ein billiger 1×1-Schritt die Kanäle. Das spart bei 5×5-Fenstern den größten Teil der Rechenarbeit. Der erste Block jeder Stufe halbiert die Bildgröße und hat deshalb keine Abkürzung.

### Was in den Stufen passiert

![Ausgewählte Kanäle jeder Stufe: am Eingang einzelne Kanten, in der Mitte grobe Tischteile, am Ende helle Flecken an Ecken und Stangenenden](bilder/tischmodell-innenleben.webp)

Am Eingang reagieren die Kanäle auf Kanten und Stangen. Mit jeder Stufe wird das Bild gröber und die Bedeutung größer, bis die letzte Stufe nur noch 10 × 6 Felder kennt, dafür aber den ganzen Tisch überblickt. Danach geht es zurück: Das grobe Wissen „hier ist die linke Tischseite“ wird Schritt für Schritt mit den feinen Kanten der früheren Stufen verbunden. Die unterste Reihe zeigt das Ergebnis. Dort leuchten bereits die gesuchten Stellen.

### Warum das schnell ist

- Das Netz läuft nur, wenn weder die aktuelle noch eine gemerkte Kameraeinstellung passt.
- Es arbeitet auf einem kleinen Bild. Die Genauigkeit kommt aus dem starren Tisch, den alle 20 Punkte gemeinsam festlegen.
- Es enthält nur Rechenarten, die Prozessoren und Grafikchips im Browser schnell ausführen: Faltungen, Addition, ReLU und Vergrößern durch Verdoppeln.
- Die Gewichte sind mit 16 Bit gespeichert. Das halbiert den Download ohne messbaren Verlust. Gewichte mit 8 Bit wären noch kleiner, waren im Browser aber langsamer (47 statt 17 ms) und werden deshalb nicht verwendet.
- Den starren Tisch einzupassen ist eine kleine Ausgleichsrechnung mit neun Unbekannten. Sie dauert auf demselben Laptop rund 1,5 ms.

## Tempo und Browser

Gemessen am 23. Dezember 2026 auf einem Laptop mit AMD Ryzen 7 7840HS unter Linux, mittlere Zeit je Bild aus 30 Durchläufen. Alle vier Browser haben mit demselben Modell und demselben Testbild das gleiche Ergebnis geliefert.

| Browser | Klein, 1 Kern | Mittel, 1 Kern | Klein, 4 Kerne | Mittel, 4 Kerne | Grafikchip (WebGPU) |
|---|---|---|---|---|---|
| Chrome 157 | 19 ms | 36 ms | 8 ms | 16 ms | 10 ms / 11 ms |
| Firefox 159 | 19 ms | 41 ms | 9 ms | 17 ms | unter Linux nicht nutzbar |
| WebKitGTK 2.54 (Technik von Safari) | 17 ms | 36 ms | 18 ms | 35 ms | nicht vorhanden |
| Ladybird 2026.52 (Alpha) | 37 ms | 66 ms | 37 ms | 59 ms | nicht vorhanden |

Das kleine Modell braucht überall etwa die halbe Zeit. Ein Kern reicht aus, weil das Netz nur nach einem Kamerawechsel läuft.

| Browser | Tischmodell | Einschränkung |
|---|---|---|
| Chrome, Edge, Android-Chrome | ja | Keine bekannt. WebGPU gibt es auf Android ab Chrome 121. |
| Firefox | ja, über den Prozessor | WebGPU gibt es unter Windows ab Version 141 und auf Apple-Chips ab 145. Unter Linux war es nur testweise einschaltbar und mit 200 ms je Bild unbrauchbar. |
| Safari auf Mac und iPhone | voraussichtlich ja | Nur mit WebKitGTK geprüft, nicht mit Safari selbst. |
| Ladybird | ja, etwa halb so schnell | Der Browser ist seit November 2026 als Alpha für macOS und Linux verfügbar. Das Netz rechnet dort richtig. Es fehlt aber `VideoDecoder` (WebCodecs), das die App für den schnellen Videoscan nutzt. Die ganze App ist dort ungeprüft. |

**Voraussetzungen.** Nötig sind WebAssembly mit SIMD und ein Web Worker. WebGPU ist freiwillig. Mehrere Kerne stehen erst zur Verfügung, wenn der Server die Kopfzeilen `Cross-Origin-Opener-Policy: same-origin` und `Cross-Origin-Embedder-Policy: require-corp` sendet. Das tut er derzeit nicht. Die App rechnet deshalb mit einem Kern.

**Download.** Zum Modell kommt einmalig die Laufzeit [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html) mit etwa 2,4 MB (Brotli). Beides lädt die App erst, wenn sie zum ersten Mal einen Tisch sucht. Danach hält der Service Worker es offline vor. Der Server muss `.wasm` komprimiert ausliefern, sonst sind es 15 MB.

**Handys.** Dort ist noch nichts gemessen. Ein aktuelles Spitzengerät dürfte auf einem Kern ähnlich schnell sein wie der Laptop, ein Mittelklassegerät zwei- bis dreimal langsamer. Für das kleine Modell wären das grob 20 bis 60 ms je Kamerawechsel.

Quellen zur Verfügbarkeit: [WebGPU in den großen Browsern](https://web.dev/blog/webgpu-supported-major-browsers), [Umsetzungsstand von WebGPU](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status), [Ladybird Alpha](https://www.omgubuntu.co.uk/2026/11/ladybird-browser-enters-alpha).

## Genauigkeit

Geprüft mit Bildern aus sieben Spielvideos mit Tischen von Leonhart, Garlando, Tornado, Bonzini und Ullrich. Ein Bild gilt als richtig, wenn Ecken und Stangenenden im Mittel höchstens 12 Bildpunkte neben der geprüften Kalibrierung liegen, gerechnet auf 1280 Punkte Bildbreite. Das ist knapp ein Prozent der Bildbreite. **Jedes Video hat eine Modellfassung gelesen, die dieses Video im Training nie gesehen hat.**

| | Bisher, ohne KI | Klein | Mittel |
|---|---|---|---|
| 15 ausgesuchte schwierige Bilder | 8 | 14 | 15 |
| 175 zufällige Spielbilder | 135 | 170 | 174 |
| 6 Bilder von oben | 6 | 6 | 6 |
| 38 Bilder ohne sichtbaren Tisch richtig abgelehnt | 38 | 38 | 38 |
| Mittlere Abweichung der Kalibrierungen | 4 Punkte | 6 Punkte | 5 Punkte |

Gemessen mit dem Programmcode der App: Netz, starrer Tisch und bei Bedarf Kantensuche. Verglichen werden die vier Ecken und die vier Enden der Torwartstangen.

**Entscheidung: Das mittlere Modell entfällt.** Es löst fünf von 196 Bildern mehr. Bei drei davon liegt das kleine Modell mit 12,1 bis 12,3 Punkten nur knapp über der Grenze von 12. Dafür braucht das mittlere Modell die doppelte Zeit und den dreifachen Download. In der App läuft deshalb auf allen Geräten das kleine.

Was der starre Tisch bringt, gemessen mit dem kleinen Modell an 295 normalen Bildern:

| | Ecken, mittlere Abweichung | Stangenenden, mittlere Abweichung |
|---|---|---|
| Jeder Punkt für sich, wie vom Netz geliefert | 13 Punkte | 5 Punkte |
| Starrer Tisch durch alle Punkte | 5 Punkte | 4 Punkte |

Drei Beobachtungen:

- **Die Kantensuche wird selten gebraucht.** Mit ihr allein nach dem Netz waren 181 von 190 Bildern richtig, mit dem starren Tisch sind es 184. Sie rückte mehrmals eine gute Lage auf eine falsche Kante und braucht auf demselben Laptop rund 200 ms. Für Bilder von oben bleibt sie nötig: Dort liegt das Netz mehr als 20 Punkte daneben, danach sind es 3.
- **Die Handkamera bleibt offen.** Bei einer Aufnahme mit bewegter Weitwinkelkamera findet das Netz den Tisch in 22 von 24 Bildern, das Ergebnis ist aber zu ungenau. Der Ablauf erkennt das an der hohen Abweichung und gibt keine Kalibrierung aus. Eine ruhige Kamera ist Voraussetzung.
- **Echte Bilder helfen.** Nur mit Simulatorbildern trainiert lag das Netz an echten Tischen bei den Stangen im Mittel 8 Punkte daneben. Mit zusätzlichen Bildern aus anderen echten Videos sind es unter 6.

## Training

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart LR
    R["3D-Simulator<br/>24.320 Tische mit exakten Punkten"] --> X["Montage<br/>andere Hintergründe, Personen vor dem Tisch"]
    F["Fotos aus COCO val2017"] --> X
    X --> A["Stufe A<br/>130.000 Bilder, nur Simulator"]
    A --> B["Stufe B<br/>zusätzlich Bilder aus echten Spielen"]
    Q["1222 Bilder aus sieben Spielvideos<br/>bleiben auf dem Rechner"] --> B
    B --> O["ONNX-Datei, 16 Bit"]
```

- **Simulator statt Handarbeit.** Der Simulator der App kennt jede Stange exakt. Er zeichnet Tische in vielen Farben, Bauarten, Blickwinkeln und Lichtverhältnissen, auch von oben und in Nahaufnahme. So entstehen fehlerfreie Vorgaben, ohne Bilder von Hand zu markieren.
- **Störungen.** Beim Training werden Bilder gedreht, gespiegelt, beschnitten, unscharf gemacht, komprimiert und mit Armen und Personen überdeckt.
- **Vorgabe.** Jede Karte soll genau an der richtigen Stelle hell sein. Liegt der Punkt außerhalb des Bildes, soll stattdessen die Zahl „nicht im Bild“ ansteigen. Dadurch kann das Netz einen Punkt offenlassen, statt zu raten.
- **Auslieferung.** Die Modelldatei der App hat zum Schluss alle sieben Videos gesehen. Die Zahlen oben stammen von den Fassungen, denen das jeweilige Video fehlte.
- **Prüfung an fremden Tischen.** Für die Messung wird jeweils mindestens ein ganzes Video zurückgehalten. Das Netz kennt diesen Tisch und diese Halle dann nicht.
- **Rechte.** Die Hintergründe stammen aus [COCO val2017](https://cocodataset.org/#termsofuse), Fotos mit unterschiedlichen Lizenzen der jeweiligen Urheber. Sie dienen nur dem Training und werden nicht mit der App verteilt.

## Grenzen

- Das Netz bestimmt die Lage des Tisches. Es erkennt die Marke nicht sicher. Ob drei Torwartfiguren zu sehen sind, ist ein Hinweis, die Auswahl des Tischprofils bleibt eine eigene Aufgabe.
- Der Tisch muss vollständig im Bild und die Kamera ruhig sein. Sonst pausiert die Auswertung, und die gemerkten Kalibrierungen bleiben unverändert.
- Der starre Tisch braucht das richtige Tischprofil. Bei falschen Maßen im Profil verschieben sich vor allem die Ecken.
- Folgt die App einer anderen Kamera, ordnet sie die Tore über die Trikotfarben zu. Bei sehr ähnlichen Farben können Heim und Gast dort vertauscht sein.
- Die Grenzwerte für Ruhe und Übereinstimmung sind an denselben Videos gewählt, an denen sie gemessen wurden. Neue Streams können andere Werte brauchen.
- Die Prüfung stützt sich auf wenige Videos. Neue Hallen, Tische und Kameras können schlechter abschneiden.
