# Testdaten für die Ballerkennung

Ein vorhandenes Video mit drei bis fünf Zeitmarken reicht. Es muss weder geschnitten noch hochgeladen werden. Für die erste Diagnose genügt eine Stelle, an der der echte Ball sichtbar ist, die App aber einen Stangenreflex markiert.

| Szene                                                             | Was sie zeigt                                                                    |
|-------------------------------------------------------------------|----------------------------------------------------------------------------------|
| Ball sichtbar, Erkennungskreis auf einem Stangenreflex            | Ob die Erkennung den Ball übersieht oder der Tracker den Reflex auswählt         |
| Ecke einer Spielfeldmarkierung beim Torwart wird als Ball erkannt | Ob die Markierungsmaske versetzt ist oder die helle Ecke die Formprüfung besteht |
| Ball verschwindet kurz hinter einer Stange und taucht wieder auf  | Ob die Spur plausibel weiterläuft und der Ball wiedergefunden wird               |
| Ruhender Ball und schneller Schuss ohne Fehlmarkierung            | Ob eine Änderung bisher funktionierende Fälle verschlechtert                     |

Pro Zeitmarke die Videoposition, die tatsächliche Lage des Balls und die Lage des Erkennungskreises notieren. Beispiel: `00:12.400 – Ball links neben der Heim-2er; Kreis auf dem Reflex an der Stange.`

**Ohne Video:** Screenshots aus dem Einzelbildmodus reichen für einen ersten Vergleich. Ideal sind Bilder, auf denen der echte Ball und der falsche Erkennungskreis gleichzeitig sichtbar sind. Fürs Tracking helfen mehrere aufeinanderfolgende Bilder vor, während und nach der Verdeckung.
