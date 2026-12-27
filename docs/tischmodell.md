# Das Tischmodell: Kicker im Bild finden, lokal im Browser

Das Tischmodell ist ein kleines neuronales Netz. Es bekommt ein einzelnes Bild und sagt, wo darin der Kicker steht: die vier Ecken des Spielfelds und beide Enden aller acht Stangen. Es läuft vollständig im Browser. Kein Bild verlässt das Gerät, es gibt keine Kosten pro Bild und keine Wartezeit auf einen Server.

> **Stand: 23. Dezember 2026.** Das kleine Modell ist in die App eingebaut, zusammen mit dem Gedächtnis für Kameraeinstellungen. Der Code liegt in `frontend/src/app/vision/`: `table-net.ts` liest das Bild und passt den Tisch ein, `camera-analyzer.ts` merkt sich die Kameras, `net-runtime.ts` lädt Modell und Laufzeit, aber erst nach der Zustimmung in `live/table-ai.ts`. Das Modell selbst ist `frontend/public/models/tischmodell.onnx`.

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

Das Tischnetz sucht weder den Ball noch jede einzelne Figur. Beides erledigt die vorhandene Bilderkennung in `frontend/src/app/vision/`, sobald sie die Lage des Tisches kennt. Dieser Weg ist schneller und genauer: Die Figuren sitzen auf bekannten Stangen, und der Ball ist im verkleinerten Bild oft nur ein bis zwei Bildpunkte groß. Für verdeckte Bälle gibt es eigene [Zusatznetze](#zusatznetze).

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

Ohne heruntergeladenes Modell sucht die App den Tisch allein über die Kanten des Spielfelds und folgt keinen Kamerawechseln. Alles andere funktioniert auch so.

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
| Netz neu lesen lassen | rund 26 ms | Neue Kalibrierung, weicht um einige Punkte ab |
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

„Mit KI erkennen“ in der Kalibrierung nutzt denselben Ablauf für ein einzelnes Bild.

## Aufbau

Beide Varianten haben den gleichen Aufbau: Blau wird das Bild schrittweise kleiner und die Bedeutung größer, grün geht es zurück zur genauen Stelle, orange sind die Ausgaben. Sie unterscheiden sich in der Zahl der Kanäle und Blöcke. Ein Kanal ist eine Karte, die auf ein bestimmtes Merkmal reagiert, etwa auf helle schräge Linien.

### Klein, in der App

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart TD
    I["Bild 384 × 224, 3 Farben"] --> S0["Eingang: Faltung 3×3<br/>192 × 112, 16 Kanäle"]
    S0 --> S1["Stufe 1: 2 Blöcke 3×3<br/>96 × 56, 24 Kanäle"]
    S1 --> S2["Stufe 2: 2 Blöcke 3×3<br/>48 × 28, 32 Kanäle"]
    S2 --> S3["Stufe 3: 3 Blöcke 5×5<br/>24 × 14, 64 Kanäle"]
    S3 --> S4["Stufe 4: 2 Blöcke 5×5<br/>12 × 7, 96 Kanäle"]
    S4 --> G["Gesamteindruck<br/>1 × 1, 64 Kanäle"]
    S4 --> M0["12 × 7, 48 Kanäle"]
    G --> M0
    M0 -- "2× größer" --> M1["Mischen<br/>24 × 14, 48 Kanäle"]
    M1 -- "2× größer" --> M2["Mischen<br/>48 × 28, 48 Kanäle"]
    M2 -- "2× größer" --> M3["Mischen<br/>96 × 56, 48 Kanäle"]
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
| Eingangsbild | 384 × 224 | 384 × 224 |
| Gelernte Werte | 290.751 | 842.287 |
| Rechenschritte je Bild (Multiplikation und Addition) | 193 Mio. | 317 Mio. |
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

Am Eingang reagieren die Kanäle auf Kanten und Stangen. Mit jeder Stufe wird das Bild gröber und die Bedeutung größer, bis die letzte Stufe nur noch 12 × 7 Felder kennt, dafür aber den ganzen Tisch überblickt. Danach geht es zurück: Das grobe Wissen „hier ist die linke Tischseite“ wird Schritt für Schritt mit den feinen Kanten der früheren Stufen verbunden. Die unterste Reihe zeigt das Ergebnis. Dort leuchten bereits die gesuchten Stellen. Das Bild stammt aus der ersten Fassung mit 320 × 192 Punkten, das Prinzip ist gleich geblieben.

### Warum das schnell ist

- Das Netz läuft nur, wenn weder die aktuelle noch eine gemerkte Kameraeinstellung passt.
- Es arbeitet auf einem kleinen Bild. Die Genauigkeit kommt aus dem starren Tisch, den alle 20 Punkte gemeinsam festlegen.
- Es enthält nur Rechenarten, die Prozessoren und Grafikchips im Browser schnell ausführen: Faltungen, Addition, ReLU und Vergrößern durch Verdoppeln.
- Die Gewichte sind mit 16 Bit gespeichert. Das halbiert den Download ohne messbaren Verlust. Gewichte mit 8 Bit wären noch kleiner, waren im Browser aber langsamer (47 statt 17 ms) und werden deshalb nicht verwendet.
- Den starren Tisch einzupassen ist eine kleine Ausgleichsrechnung mit neun Unbekannten. Sie dauert auf demselben Laptop rund 1,5 ms.

## Tempo und Browser

Gemessen am 23. Dezember 2026 auf einem Laptop mit AMD Ryzen 7 7840HS unter Linux, mittlere Zeit je Bild aus 30 Durchläufen. Alle vier Browser haben mit demselben Modell und demselben Testbild das gleiche Ergebnis geliefert. Die Spalten „Klein“ zeigen die erste Fassung mit 320 × 192 Punkten. Die heutige Fassung braucht im direkten Vergleich auf einem Kern das 1,4-Fache, in Chrome also rund 26 ms.

| Browser | Klein, 1 Kern | Mittel, 1 Kern | Klein, 4 Kerne | Mittel, 4 Kerne | Grafikchip (WebGPU) |
|---|---|---|---|---|---|
| Chrome 157 | 19 ms | 36 ms | 8 ms | 16 ms | 10 ms / 11 ms |
| Firefox 159 | 19 ms | 41 ms | 9 ms | 17 ms | unter Linux nicht nutzbar |
| WebKitGTK 2.54 (Technik von Safari) | 17 ms | 36 ms | 18 ms | 35 ms | nicht vorhanden |
| Ladybird 2026.52 (Alpha) | 37 ms | 66 ms | 37 ms | 59 ms | nicht vorhanden |

Das kleine Modell braucht heute rund 70 % der Zeit des mittleren. Ein Kern reicht aus, weil das Netz nur nach einem Kamerawechsel läuft.

| Browser | Tischmodell | Einschränkung |
|---|---|---|
| Chrome, Edge, Android-Chrome | ja | Keine bekannt. WebGPU gibt es auf Android ab Chrome 121. |
| Firefox | ja, über den Prozessor | WebGPU gibt es unter Windows ab Version 141 und auf Apple-Chips ab 145. Unter Linux war es nur testweise einschaltbar und mit 200 ms je Bild unbrauchbar. |
| Safari auf Mac und iPhone | voraussichtlich ja | Nur mit WebKitGTK geprüft, nicht mit Safari selbst. |
| Ladybird | ja, etwa halb so schnell | Der Browser ist seit November 2026 als Alpha für macOS und Linux verfügbar. Das Netz rechnet dort richtig. Es fehlt aber `VideoDecoder` (WebCodecs), das die App für den schnellen Videoscan nutzt. Die ganze App ist dort ungeprüft. |

**Voraussetzungen.** Nötig sind WebAssembly mit SIMD und ein Web Worker. WebGPU ist freiwillig. Mehrere Kerne stehen erst zur Verfügung, wenn der Server die Kopfzeilen `Cross-Origin-Opener-Policy: same-origin` und `Cross-Origin-Embedder-Policy: require-corp` sendet. Das tut er derzeit nicht. Die App rechnet deshalb mit einem Kern.

**Download.** Zum Modell kommt einmalig die Laufzeit [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html), zusammen rund 4,4 MB, und die [Zusatznetze](#zusatznetze) mit rund 0,6 MB. Die App lädt nichts davon von selbst. Erst wer „Mit KI erkennen“ antippt und im Dialog zustimmt, startet den Download. Die Dateien liegen danach im Cache des Browsers und funktionieren offline. Unter „Mehr“ › „Tisch-KI“ lassen sie sich wieder entfernen. `pack-runtime.mjs` packt die Laufzeit vor dem Bau mit gzip, damit es nicht vom Server abhängt, ob 3,8 oder 15 MB übertragen werden. Nach einem Austausch muss die Versionsnummer in `MODEL` oder bei den Zusatznetzen in `HELPERS` (`net-runtime.ts`) steigen, dann holen Geräte mit Zustimmung die neue Datei.

**Handys.** Dort ist noch nichts gemessen. Ein aktuelles Spitzengerät dürfte auf einem Kern ähnlich schnell sein wie der Laptop, ein Mittelklassegerät zwei- bis dreimal langsamer. Für das kleine Modell wären das grob 25 bis 80 ms je Kamerawechsel.

Quellen zur Verfügbarkeit: [WebGPU in den großen Browsern](https://web.dev/blog/webgpu-supported-major-browsers), [Umsetzungsstand von WebGPU](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status), [Ladybird Alpha](https://www.omgubuntu.co.uk/2026/11/ladybird-browser-enters-alpha).

## Genauigkeit

Geprüft mit Bildern aus sieben Spielvideos mit Tischen von Leonhart, Garlando, Tornado, Bonzini und Ullrich. Ein Bild gilt als richtig, wenn Ecken und Stangenenden im Mittel höchstens 12 Bildpunkte neben der geprüften Kalibrierung liegen, gerechnet auf 1280 Punkte Bildbreite. Das ist knapp ein Prozent der Bildbreite. **Jedes Video hat eine Modellfassung gelesen, die dieses Video im Training nie gesehen hat.**

| | Ohne KI | Klein, erste Fassung | **Klein, heute** | Mittel |
|---|---|---|---|---|
| 15 ausgesuchte schwierige Bilder | 8 | 14 | **15** | 15 |
| 175 zufällige Spielbilder | 135 | 170 | **173** | 174 |
| 6 Bilder von oben | 6 | 6 | **6** | 6 |
| 38 Bilder ohne sichtbaren Tisch richtig abgelehnt | 38 | 38 | **38** | 38 |

Gemessen mit dem Programmcode der App: Netz, starrer Tisch und bei Bedarf Kantensuche. Verglichen werden die vier Ecken und die vier Enden der Torwartstangen.

Eine zweite Messung nimmt 1066 Bilder derselben Videos und prüft nur einen Durchlauf des Netzes mit dem starren Tisch, ohne Kantensuche:

| | Klein, erste Fassung | **Klein, heute** | Mittel |
|---|---|---|---|
| Richtig | 1046 (98,1 %) | **1059 (99,3 %)** | 1058 (99,2 %) |
| Mittlere Abweichung | 5,6 Punkte | **4,7 Punkte** | 4,8 Punkte |
| 90 % der Bilder liegen unter | 8,5 Punkten | **6,2 Punkten** | 6,6 Punkten |

**Entscheidung: Das mittlere Modell entfällt.** Das kleine ist inzwischen gleich genau, bei einem Drittel der Dateigröße. Zwei Änderungen haben das gebracht: Das Eingangsbild wuchs von 320 × 192 auf 384 × 224 Punkte, und das mittlere Modell diente dem kleinen beim Training als Lehrer. Die Modelldatei blieb bei 0,6 MB.

### Fremde Videos

Die sieben Videos oben bestimmten auch Aufbau und Grenzwerte. Deshalb folgte eine Prüfung an 32 Aufnahmen von YouTube, die weder im Training noch bei der Entwicklung vorkamen, mit je bis zu 40 Bildern über die ganze Länge verteilt. Für 25 davon gibt es eine geprüfte Lage des Tisches. Sie ist der Mittelwert vieler übereinstimmender Bilder je Kamera und wurde mit dem Auge am Bild kontrolliert. Welche Kamera ein Bild zeigt, entscheidet ein Bildvergleich, nicht das Netz.

| 790 Bilder mit ganzem Tisch, 175 ohne | Ohne KI | Klein, erste Fassung | **Klein, heute** | Mittel |
|---|---|---|---|---|
| Leonhart, Garlando, Tornado, Bonzini, Lehmacher (23 Videos, 710 Bilder) | 286 | 700 | **703 (99,0 %)** | 672 |
| Fireball und Roberto Sport (2 Videos, 80 Bilder) | 1 | 33 | **38** | 36 |
| Bilder ohne ganzen Tisch, fälschlich kalibriert | 0 | 0 | **0** | 0 |
| Mittlere Abweichung | 7,2 Punkte | 3,9 Punkte | **4,2 Punkte** | 3,9 Punkte |

- **Bekannte Bauarten klappen auch in fremden Hallen.** Die Genauigkeit ist dieselbe wie an den eigenen Videos.
- **Unbekannte Bauarten sind die Schwäche.** Für Fireball und Roberto Sport hat die App keine Maße. Die Stangen trifft das Netz, der Rand des Spielfelds liegt oft um 20 Punkte daneben, oder die App gibt keine Kalibrierung aus.
- **Das mittlere Modell** ist hier mit einer der drei Prüffassungen vertreten, die weniger Videos kannte als die ausgelieferte kleine Fassung. Der Rückstand entsteht fast nur an einem Bonzini-Video.
- **Nicht gewertet** sind sieben Videos mit bewegter Kamera, abgeschnittenem Tisch oder zu dunklem Bild. Dort findet die App den Tisch selten oder gar nicht, zum Beispiel in 5 von 40 Bildern eines Bonzini-Spiels.

### Was der starre Tisch bringt

Gemessen mit der ersten Fassung des kleinen Modells an 295 normalen Bildern:

| | Ecken, mittlere Abweichung | Stangenenden, mittlere Abweichung |
|---|---|---|
| Jeder Punkt für sich, wie vom Netz geliefert | 13 Punkte | 5 Punkte |
| Starrer Tisch durch alle Punkte | 5 Punkte | 4 Punkte |

Drei Beobachtungen:

- **Die Kantensuche wird selten gebraucht.** Mit ihr allein nach dem Netz waren 181 von 190 Bildern richtig, mit dem starren Tisch sind es 184. Sie rückte mehrmals eine gute Lage auf eine falsche Kante und braucht auf demselben Laptop rund 200 ms. Für Bilder von oben bleibt sie nötig: Dort liegt das Netz mehr als 20 Punkte daneben, danach sind es 3.
- **Die Handkamera bleibt offen.** Bei einer Aufnahme mit bewegter Weitwinkelkamera findet das Netz den Tisch in 22 von 24 Bildern, das Ergebnis ist aber zu ungenau. Der Ablauf erkennt das an der hohen Abweichung und gibt keine Kalibrierung aus. Eine ruhige Kamera ist Voraussetzung.
- **Echte Bilder helfen.** Nur mit Simulatorbildern trainiert lag das Netz an echten Tischen bei den Stangen im Mittel 8 Punkte daneben. Mit zusätzlichen Bildern aus anderen echten Videos sind es unter 6.

## Vergleich mit einem bezahlten KI-Dienst

Bis Dezember 2026 konnte die App Bilder zur Erkennung an Mistral schicken. Beide Wege lasen dieselben 196 Bilder mit Tisch und 38 ohne Tisch. Die Modelle von Mistral bekamen danach dieselbe Kantensuche wie das eigene Netz.

| | Eigenes Netz, klein | Mistral 5 Flash | Mistral 5 Nano | Ohne KI |
|---|---|---|---|---|
| Tisch richtig kalibriert | **194 von 196** | 184, mit zweitem Versuch 188 | 180, mit zweitem Versuch 181 | 149 |
| Bilder ohne Tisch abgelehnt | 38 von 38 | 38 von 38 | 37 von 38 | 38 von 38 |
| Dauer je Bild | **rund 0,03 s** | 12 bis 15 s | 12 bis 15 s | 0,2 s |
| Keine Antwort nach 45 s | nie | 6 bis 9 % | 6 bis 9 % | nie |
| Kosten je Bild | keine | rund 0,2 Cent | rund 0,1 Cent | keine |
| Bild verlässt das Gerät | nein | ja | ja | nein |
| Hersteller erkannt, mit zweitem Versuch | nein | 196 von 196 | 195 von 196 | eigener Baustein, siehe unten |

**Entscheidung: Die Anbindung an Mistral ist entfernt.** Das eigene Netz ist mindestens so genau, mehrere hundertmal schneller, kostenlos und braucht weder Schlüssel noch Internet. Nur den Hersteller erkennt der Dienst besser.

### Hersteller erkennen

Den Hersteller erkennt ein eigener kleiner Baustein (`live/table-make.ts`). Er rückt den kalibrierten Tisch gerade, liest 41 Farbwerte von Banden, Kopfenden, Ecken und Feld und ordnet sie mit 210 gelernten Gewichten zu. Das ergibt rund 2 KB im Programm und 4 ms je Bild. Ein Download ist nicht nötig, der Baustein arbeitet auch ohne das Tischnetz.

Mögliche Antworten sind Leonhart, Garlando, Tornado, Bonzini und „andere Marke“. Die App mittelt mindestens acht Bilder und schlägt nur einen Hersteller vor, der im Mittel mindestens 50 % erreicht. Die App stellt dann einmal je Quelle um und bietet den Weg zurück an.

Geprüft mit 38 Videos. Jedes Video fehlte beim Lernen der Gewichte, mit denen es bewertet wurde. Die Schwelle von 50 % ist an denselben Videos gewählt, neue Videos können etwas schlechter abschneiden:

| | Farbregel vorher | gelernt |
|---|---|---|
| Bekannte Marke richtig (29 Videos) | 19 | 26 |
| Bekannte Marke falsch | 2 | 0 |
| Bekannte Marke offen | 8 | 3 |
| Andere Marke fälschlich zugeordnet (9 Videos) | 1 | 1 |

Der verbleibende Fehler ist ein Tisch von Fireball, der als Leonhart durchgeht. Für Ullrich gibt es nur ein Video. Das reicht nicht zum Lernen, Ullrich zählt deshalb zu „andere Marke“ und bleibt von Hand wählbar. Neue Gewichte müssen mit den Farbwerten aus `table-make.ts` gelernt werden, sonst passen sie nicht zur App.

## Zusatznetze

Neben dem Tischnetz gibt es kleine Netze für Ball und Griff. Sie ergänzen fehlende Orte, prüfen Ballmessungen und streichen falsche Tore. Ohne sie läuft die Bilderkennung wie bisher.

| Netz | Aufgabe | Datei | Dauer |
|---|---|---|---|
| Verdeckter Ball (`vision/hidden-ball.ts`) | Schätzt aus Ballweg und Stangen, bei welcher Figur der Ball liegt, solange ihn niemand sieht | `verdeckt.onnx`, 64 KB | 0,5 ms je Bild ohne Ball |
| Ballnetz (`vision/ball-net.ts`) | Prüft Messungen und Tore und sucht bei fehlendem Ball an bis zu drei Stellen je Bild | `ball.onnx`, 327 KB | 3 ms je Stelle |
| Griff (`vision/grip-net.ts`) | Sieht, wie die Hand den Griff hält, und unterscheidet so Pinshot und Jet | `griff.onnx`, 173 KB | 1 bis 2 ms, fünfmal pro Sekunde |

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart TD
    M{"Ball gemessen?"} -- "ja" --> W["Weg und Stangen merken"]
    W --> R{"Zweimal am Messort<br/>keinen Ball gefunden?"}
    R -- "ja" --> V["Einen anderen Ort suchen<br/>und zweimal bestätigen"]
    V -- "bestätigt" --> D["Anderen Ort anzeigen"]
    R -- "ja, viermal" --> X["Stelle 5 s lang ignorieren"]
    M -- "nein" --> K{"Kanten eines<br/>verdeckten Balls?"}
    K -- "ja" --> B
    K -- "nein" --> H["Verdeckter Ball:<br/>56 Plätze bewerten"]
    H --> B["Ballnetz: letzte und vermutete<br/>Stellen ansehen, sonst reihum<br/>das übrige Feld"]
    B --> S{"Ball zu sehen?"}
    S -- "ja" --> A["Stelle anzeigen,<br/>dort weitersuchen"]
    S -- "nein" --> P{"Kanten gefunden oder<br/>ein Platz mindestens<br/>50 % wahrscheinlich?"}
    P -- "ja" --> A
    P -- "nein" --> N["Nichts anzeigen"]
```

**Was die Netze ändern dürfen.** Ein geschätzter Ort steht in `FrameResult.guess` und dient nur der Anzeige. 3D-Ansicht und Wiederholung zeigen ihn durchscheinend, das Livebild mit „≈“. Er zählt nicht als Messung und erzeugt weder Ballbesitz noch Tore, Abwehr oder Statistik. Das Ballnetz darf aber etwas wegnehmen, und das wirkt auch auf Tore und Statistik: eine [falsche Messung](#messungen-pruefen), ein [falsches Tor](#tore-pruefen), eine [falsch gelernte Ballfarbe](#ballfarbe-pruefen) und einen falsch vermuteten verdeckten Ball.

**Verdeckter Ball.** Das Netz vergleicht Plätze: vor und hinter jeder Figur, dazu die letzte Stelle, die Stelle mit der Stange mitbewegt und die weitergerollte Stelle. Jeder Platz hat 34 Zahlen, etwa Abstand, Richtung des letzten Ballwegs, Dauer der Lücke, Bewegung und Neigung der Stange. Alle Plätze laufen durch dieselben zwei Schichten, danach vergleicht das Netz jeden mit dem Besten aus allen. Die Reihenfolge der Zahlen in `hidden-ball.ts` gehört zum Training und darf sich nur zusammen mit dem Modell ändern. Nach 6 s ohne Ball gibt es keine Schätzung mehr.

<a id="ballnetz-im-einzelnen"></a>**Ballnetz.** Es bekommt einen Ausschnitt von 96 × 96 Punkten, in dem der Ball immer 14 Punkte breit ist, und als vierte Ebene die Nähe zur eingestellten Ballfarbe. Es antwortet mit einer Karte von 24 × 24 Stellen und dem Wert „kein Ball“. Beides zusammen ergibt 100 %, das Netz kann also ablehnen.

Fehlt die Messung, sieht das Netz zuerst dort nach, wo es den Ball zuletzt sah, dann an den vermuteten Stellen. Bleibt Zeit für weitere Blicke, kommt reihum das übrige Feld dran. Meist reichen zwei Blicke. Bei einer freien Suche oder einer vermuteten Verdeckung sind es bis zu drei. An einer vermuteten Stelle genügen 50 %. Einen neuen Ort bei der freien Suche muss das Netz in zwei Bildern nacheinander mit jeweils mindestens 90 % bestätigen. Treffer weniger als 5 mm vom Spielfeldrand werden verworfen.

<a id="messungen-pruefen"></a>**Messungen prüfen.** Die Bilderkennung kann etwa einen Glanzpunkt für den Ball halten. Deshalb prüft das Ballnetz jedes fünfte Bild mit Messwert. Fehlt zweimal eine Bestätigung am Messort, sucht es pro Bild an einer weiteren Stelle und prüft die Messung nur noch jedes achte Bild. Eine Alternative mehr als 6 cm vom Messort entfernt zeigt es erst nach zweimaliger Bestätigung an.

Lehnt das Netz viermal nacheinander ab und hat sich der angebliche Ball dabei weniger als 3 cm bewegt, ignoriert die Bilderkennung diese Stelle im Umkreis von 2,5 cm für 5 s (`FrameAnalyzer.ignore`). Das dauert bei 30 Bildern pro Sekunde knapp eine Sekunde. Danach kann sie den wirklichen Ball an anderer Stelle messen. Sieht das Netz den Ball vorher dort, gilt die Stelle sofort wieder. Ein bewegter Ball wird nie ignoriert. Bestätigt das Netz bei einer eingestellten Ballfarbe weniger als ein Drittel der Orte, kennt es diesen Ball vermutlich nicht und ignoriert nichts.

<a id="tore-pruefen"></a>**Tore prüfen.** Ein Tor zählt, wenn der Ball auf dem Weg ins Tor verschwindet. Er kann aber auch nur unter einer Figur oder im Schatten liegen. Meldet die Bilderkennung ein Tor, sieht das Ballnetz deshalb einmal über das ganze Feld. Ist es sich irgendwo zu mindestens 90 % sicher, entfällt das Tor. Der Blick dauert rund 0,1 s.

<a id="ballfarbe-pruefen"></a>**Ballfarbe prüfen.** Ohne eingestellte Farbe lernt die Bilderkennung sie selbst. Dabei kann sie gelbe Figuren oder gelbliches Licht für einen gelben Ball halten. Dieselben Prüfungen zeigen das: Bei richtiger Farbe bestätigte das Ballnetz in neun Aufnahmen 81 bis 100 % der Messungen, bei falscher in zwei Aufnahmen 2 und 25 %. Sinkt der Anteil im Mittel über rund zehn verschiedene Orte unter ein Drittel, verwirft die App die gelernte Farbe und sucht ohne sie weiter. Das ändert auch die Messung selbst, also was für Tore und Statistik zählt. Eine eingestellte Farbe bleibt immer bestehen.

Eine eigene Regel gilt, wenn die Bilderkennung den Ball aus Kanten hinter einer Figur schließt (`estimatedPin`, `coveredBall`). Sieht das Netz ihn mehr als 5 cm daneben, war der Schluss falsch und entfällt samt Ballbesitz. Sieht es ihn näher, zählt sein genauerer Ort.

**Griff.** Liegt der Ball an einer Sturmstange, sieht das Netz fünfmal pro Sekunde das Ende ihres Griffs an: 96 × 64 Punkte, die Stange immer waagerecht mit dem Tisch rechts. Es unterscheidet Faust, offene Hand, Griff am Handgelenk, keine Hand und verdeckt. Vor einem Schuss mit geklemmtem Ball zählt der Mittelwert der letzten 1,3 s. Sind offene Hand oder Handgelenk wahrscheinlicher als alles andere zusammen, heißt der Schuss „Pinshot“ oder „Jet“, sonst bleibt es bei „Pin“. Gesichter oder Personen erkennt das Netz nicht.

**Training.** Der verdeckte Ball lernt aus echten Spielen: Gemessene Bälle werden für 0,15 bis 12 s versteckt, der wahre Ort ist dann bekannt. Dazu kommen echte Lücken, bei denen der Ball später wieder auftaucht. Das Ballnetz lernt zu einem Drittel aus Simulatorbildern mit verdeckten und verwischten Bällen und zu zwei Dritteln aus Ausschnitten echter Aufnahmen, darunter gelbe Bälle und Bonzini-Tische. Seit der zweiten Fassung kommt ein schlecht beleuchteter Tisch mit harten Schatten dazu, mit rund 560 von Hand geprüften Bällen halb unter Figuren und im Schatten, dazu Köpfe, Füße und Banden, auf die die erste Fassung hereinfiel. Der Griff lernt nur aus echten Ausschnitten, die von Hand beschriftet sind. Die Aufnahmen bleiben auf dem Rechner.

### Was die Zusatznetze bringen

Gemessen an echten Lücken in sieben Aufnahmen, die beim Training des jeweiligen Netzes fehlten. Der wahre Ort ist die Stelle, an der der Ball wieder auftaucht.

Der verdeckte Ball allein, 1220 Lücken ab 0,3 s:

| | bleibt liegen | mit Netz | davon mindestens 50 % sicher |
|---|---|---|---|
| Höchstens 5 cm daneben | 36 % | 44 % | 62 % |
| Mittlerer Fehler | 82 mm | 62 mm | 38 mm |

Beide Netze zusammen in der ganzen Analyse, 13 Abschnitte von je 40 s:

| Dauer der Lücke | Lücken | Ort gezeigt, ohne Netze | Ort gezeigt, mit Netzen | Fehler am Ende | höchstens 5 cm | über 15 cm |
|---|---|---|---|---|---|---|
| 0,1 bis 0,3 s | 100 | 42 % | 99 % | 12 mm | 85 % | 7 % |
| 0,3 bis 0,6 s | 30 | 45 % | 97 % | 9 mm | 83 % | 14 % |
| 0,6 bis 1 s | 11 | 26 % | 83 % | 7 mm | 80 % | 20 % |
| 1 bis 2 s | 13 | 24 % | 90 % | 9 mm | 77 % | 23 % |
| 2 bis 12 s | 11 | 72 % | 99 % | 11 bis 16 mm | 70 % | 30 % |

Bei langen Lücken liegt jede vierte Schätzung also deutlich daneben. Deshalb bleibt sie erkennbar und zählt nirgends. Die ausgelieferten Dateien haben alle Aufnahmen gesehen, die Zahlen stammen von den Fassungen, denen das jeweilige Video fehlte.

Dunkler Tisch mit harten Schatten, 116 Sekunden Spiel, je Sekunde ein von Hand gesetzter Ball. Die beiden Aufnahmen fehlten beim Training, Tisch, Kamera und Licht kannte das Netz aber. Die Kamera hat ein Weitwinkelobjektiv, das gerade Linien krümmt. Für die Messungen an diesem Tisch, auch bei den Toren weiter unten, war diese Krümmung herausgerechnet und die Linienmaße waren angepasst. Beides kann die App nicht selbst:

| | erste Fassung | heute |
|---|---|---|
| Ballnetz allein auf dem ganzen Feld | 70 | **110** |
| Angezeigter Ort in der ganzen Analyse | 84 (72 %) | **103 (89 %)** |

Die Prüfungen unten ändern an diesem Tisch fast nichts an der Anzeige, streichen aber falsche Tore. Auf sechs weiteren Aufnahmen lagen vorher 52 von 60 angezeigten Lückenenden höchstens 5 cm daneben, jetzt 51 von 59. Von insgesamt 64 Lücken blieben damit fünf am Ende ohne Anzeige, vorher vier.

**Sieben neue öffentliche Aufnahmen.** Je 36 Sekunden, ein Bild pro Sekunde, von Hand beurteilt. Zwei gut beleuchtete Spiele, zwei Aufnahmen mit rötlichem Ball und drei mit weißem Ball bei schwierigem Licht. Ein Ort bis 5 cm vom markierten Ball gilt als richtig. Bei 85 unklaren Bildern war keine Wertung möglich.

| Ballanalyse mit automatischer Farbwahl | Richtig | Falsch | Keine Anzeige | Fehlanzeigen bei 23 Bildern ohne sichtbaren Ball |
|---|---|---|---|---|
| Ballnetz 2 ohne Prüfung | 98 | 43 | 3 | 21 |
| Ballnetz 2 mit Prüfung | 104 | 36 | 4 | 21 |
| Dazu falsche Stellen ignorieren | **108** | **32** | 4 | 21 |

Deutlicher ist der Gewinn bei den Messungen, die für Ballbesitz und Statistik zählen:

| Nur gemessene Bälle | Richtig | Falsch | Auf leeren Bildern |
|---|---|---|---|
| Ohne Ignorieren | 76 | 33 | 17 |
| Mit Ignorieren | **86** | **10** | **8** |

In 15 weiteren Aufnahmen, an denen zum Teil schon entwickelt wurde, sanken die falschen Messungen von 79 auf 58, die richtigen stiegen von 163 auf 167.

**Blindtest.** Erst danach liefen beide Fassungen auf elf Abschnitten von sechs weiteren Kameras, vier davon mit schlechtem Licht. 188 Bilder zeigen den Ball, 59 nicht, 149 unklare zählen nicht.

| | Angezeigt: richtig | falsch | nichts | Gemessen: richtig | falsch | auf leeren Bildern |
|---|---|---|---|---|---|---|
| Vorher | 105 | 61 | 22 | 91 | 26 | 51 |
| Mit Ignorieren | **115** | **55** | 18 | 91 | **15** | **16** |

Auf leeren Bildern zeigt die Analyse weiterhin fast immer einen Ort, jetzt aber meist als Schätzung statt als Messung. Bei sehr schlechtem Licht bleibt über die Hälfte der Orte falsch. Die Stichproben sind klein und benachbarte Bilder hängen zusammen.

**Tore.** Auf dem dunklen Tisch zählte die Bilderkennung in rund acht Minuten sechs Tore. Fünf davon waren falsch, der Ball lag jedes Mal unter einer Figur. Die Prüfung streicht alle fünf und lässt das echte stehen. An diesen Aufnahmen ist die Regel entstanden. Zur Gegenprobe liefen sieben Turniervideos mit 37 von Hand bestätigten Toren: Alle zählen weiter, höchstens zu 87 % war sich das Netz dabei auf dem Feld eines Balls sicher.

Die Prüfung der Ballfarbe griff in keiner dieser sieben Aufnahmen ein, auch nicht in zehn weiteren mit bekanntem Ballort. Sie hilft nur dort, wo die Farbe falsch gelernt wird: Bei weißem Ball in gelbem Licht stiegen die richtigen Orte von 1 auf 12 von 26. Bei rotem Ball zwischen gelben Figuren waren es nur 2 statt 0 von 27, mit der Einstellung „Rot“ dagegen 16. An diesen beiden Aufnahmen ist die Regel auch entstanden, ein unabhängiger Test mit falsch gelernter Farbe fehlt noch.

Der Griff, geprüft an 113 Schüssen mit geklemmtem Ball, deren Videos beim Training des jeweiligen Netzes fehlten. Die Griffe sind von Hand abgelesen:

| Wirklicher Griff | Schüsse | „Pinshot“ | „Jet“ | bleibt „Pin“ |
|---|---|---|---|---|
| Offene Hand (Pinshot) | 31 | 9 | 0 | 22 |
| Handgelenk (Jet) | 25 | 0 | 11 | 14 |
| Faust, verdeckt oder unklar | 57 | 0 | 0 | 57 |

Alle 20 Namen stimmten. Die Grenze von 50 % ist an denselben Schüssen geprüft, neue Videos können etwas schlechter abschneiden. An älteren Schüssen aus der ganzen Analyse nannte das Netz sechs von 39 beim Namen, ebenfalls ohne Fehler. Zwei von drei Schüssen bleiben also „Pin“. Es fehlen noch Beispiele von mehr Spielern, vor allem für den Jet.

### Rechenzeit

Vier Abschnitte von je 30 s, dieselben Bilder abwechselnd ohne und mit allen drei Netzen, ein Kern eines Ryzen 7 7840HS in Node.js:

| | ohne Netze | mit allen Netzen |
|---|---|---|
| Mittel je Bild | 2,3 bis 4,0 ms | 3,1 bis 4,3 ms |
| 95 % der Bilder unter | 4,1 bis 7,3 ms | 4,7 bis 12,2 ms |

Die Tabelle stammt aus der Zeit, als das Ballnetz nur vermutete Stellen ansah. Für die sieben neuen Aufnahmen liefen beide Fassungen abwechselnd auf demselben CPU-Kern in Node.js. Gemessen wurde die Ballanalyse mit beiden Ballnetzen für je 3.684 Bilder, ohne Dekodierung, Laden oder Zeichnen.

| Ballnetz 2 | Mittel je Bild | 95 % der Bilder unter | Über 16,7 ms |
|---|---|---|---|
| Ohne Prüfung | 9,07 ms | 21,35 ms | 19,60 % |
| Mit Prüfung | 9,25 ms | 17,53 ms | 7,25 % |

Je nach Tisch kann die Prüfung zusätzliche Zeit kosten. Bei 60 Bildern pro Sekunde stehen 16,7 ms zur Verfügung. Handys sind nicht gemessen, dafür gibt es „Automatisch“.

### Geprüft und weggelassen

Ein Netz kommt nur in die App, wenn es auf Videos besser ist, die beim Training fehlten.

| Idee | Ergebnis |
|---|---|
| Automatische Auswahl zwischen Weiß, Gelb und Rot mit dem Ballnetz | Erkannte die Farbfamilie, verlor aber mit festem Rot Treffer bei blassen Bällen. Insgesamt 89 von 144 richtigen Orten statt 98. Geblieben ist nur das Verwerfen einer falsch gelernten Farbe. |
| Nachtraining des Ballnetzes mit zusätzlichen schwierigen Spielen | Bei bekannter Ballfarbe fand das Netz allein 111 statt 100 von 144 Bällen bei 90 % Sicherheit. Zugleich stiegen die falschen Orte von drei auf sieben. In der bisherigen Ballanalyse waren es 100 richtige und 44 falsche Orte. Ein Netz ohne Farbeingabe schnitt schon in der Prüfung schlechter ab. |
| Größeres Ballnetz und langes Training | Acht neue Netze mit 16 bis 32 Kanälen, trainiert mit bis zu 32.000 Ausschnitten. Im Blindtest fanden sie bei 90 % Sicherheit 89 bis 105 von 188 Bällen, das heutige Netz 96. Die Rangfolge wechselte schon mit einem anderen Startwert. Das größte Netz braucht 8,4 statt 3,2 ms je Stelle. Auf dem dunklen Tisch mit den harten Schatten fielen alle neuen Netze zurück, auf 93 bis 101 statt 104 richtige Anzeigen von 116. |
| Figuren-Netz für Lage und Neigung | Die Lage trifft die Bilderkennung im Simulator schon auf 3 mm. Bei der Neigung war das Netz im Simulator viel besser (hochgeklappte Stangen zu 92 % statt 44 % erkannt), auf echten Bildern aber nicht: Von 112 Stangen, bei denen sich beide deutlich widersprachen, lag das Netz bei 57 richtig und die Bilderkennung bei 55. Ein zweites Training mit echten Bildern änderte daran nichts. |
| Szenen-Wächter für Spiel, Pause, Wiederholung und Publikum | Unter 227 zufälligen Bildern aus 38 Videos, in denen die App einen Tisch meldet, war kein Publikum und kein Logo, nur fünf Überblendungen. Eine Wiederholung sieht im Einzelbild aus wie das Spiel. |
| Ereignis-Netz für die Schussart | Die Regeln aus der Ballbahn erkennen 72 von 73 geklemmten Schüssen und halten 5 von 22 anderen zu Unrecht für geklemmt. Zieher, Schieber und Bande folgen aus der Bewegung. Offen war nur, wie die Hand den Griff hält. Das beantwortet das Griffnetz. |

### Einstellungen und Download

Unter „Analyse“ › „Einstellungen“ › „Zusatznetze“ gibt es „Aus“, „Automatisch“ und „Alles“, unter „Erweitert“ einzelne Schalter. „Automatisch“ ist voreingestellt und lässt zuerst das Griffnetz weg, wenn ein Bild im Mittel länger als 28 ms dauert, ab 33 ms auch das Ballnetz (`TOO_SLOW` in `net-runtime.ts`).

Die Dateien kommen mit der Tisch-KI, also erst nach Klick und Zustimmung. Wer die Tisch-KI schon früher geladen hat, wird einmal gefragt, ob er die Zusatznetze (rund 0,6 MB) nachladen möchte. Nichts davon geschieht von selbst.

## Training

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart LR
    R["3D-Simulator<br/>24.320 Tische mit exakten Punkten"] --> X["Montage<br/>andere Hintergründe, Personen vor dem Tisch"]
    F["Fotos aus COCO val2017"] --> X
    X --> A["Stufe A<br/>130.000 Bilder, nur Simulator"]
    A --> B["Stufe B<br/>zusätzlich Bilder aus echten Spielen"]
    Q["1222 Bilder aus sieben Spielvideos<br/>bleiben auf dem Rechner"] --> B
    B --> C["Stufe C, nur klein<br/>mittleres Modell als Lehrer"]
    C --> O["ONNX-Datei, 16 Bit"]
```

- **Simulator statt Handarbeit.** Der Simulator der App kennt jede Stange exakt. Er zeichnet Tische in vielen Farben, Bauarten, Blickwinkeln und Lichtverhältnissen, auch von oben und in Nahaufnahme. So entstehen fehlerfreie Vorgaben, ohne Bilder von Hand zu markieren.
- **Störungen.** Beim Training werden Bilder gedreht, gespiegelt, beschnitten, unscharf gemacht, komprimiert und mit Armen und Personen überdeckt.
- **Vorgabe.** Jede Karte soll genau an der richtigen Stelle hell sein. Liegt der Punkt außerhalb des Bildes, soll stattdessen die Zahl „nicht im Bild“ ansteigen. Dadurch kann das Netz einen Punkt offenlassen, statt zu raten.
- **Lehrer.** In Stufe C lernt das kleine Modell zur Hälfte aus den bekannten Punkten und zur Hälfte aus den Karten des mittleren. Der Lehrer kannte die zurückgehaltenen Videos ebenfalls nicht.
- **Auslieferung.** Die Modelldatei der App hat zum Schluss alle sieben Videos gesehen. Die Zahlen oben stammen von den Fassungen, denen das jeweilige Video fehlte.
- **Prüfung an fremden Tischen.** Für die Messung wird jeweils mindestens ein ganzes Video zurückgehalten. Das Netz kennt diesen Tisch und diese Halle dann nicht.
- **Rechte.** Die Hintergründe stammen aus [COCO val2017](https://cocodataset.org/#termsofuse), Fotos mit unterschiedlichen Lizenzen der jeweiligen Urheber. Sie dienen nur dem Training und werden nicht mit der App verteilt.

## Grenzen

- Das Tischnetz bestimmt die Lage des Tisches. Die Marke erkennt ein [eigener Baustein](#hersteller-erkennen), das Tischprofil wählst du selbst.
- Der Tisch muss vollständig im Bild und die Kamera ruhig sein. Sonst pausiert die Auswertung, und die gemerkten Kalibrierungen bleiben unverändert.
- Der starre Tisch braucht das richtige Tischprofil. Bei falschen Maßen im Profil verschieben sich vor allem die Ecken.
- Folgt die App einer anderen Kamera, ordnet sie die Tore über die Trikotfarben zu. Bei sehr ähnlichen Farben können Heim und Gast dort vertauscht sein.
- Die Grenzwerte für Ruhe und Übereinstimmung sind an denselben Videos gewählt, an denen sie gemessen wurden. Neue Streams können andere Werte brauchen.
- Tische ohne eigenes Maßprofil in der App werden oft ungenau eingepasst, siehe [fremde Videos](#fremde-videos).
- Sehr flache, dunkle oder abgeschnittene Ansichten erkennt die App selten.
