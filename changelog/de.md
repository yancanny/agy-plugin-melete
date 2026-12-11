# Änderungsprotokoll
## 0.3.3 — 2026.12.12

- Die Modellkapsel auf der Melete-Startseite synchronisiert sich nun automatisch mit dem aktiven Cloud-Modell von Antigravity beim Wechsel in Melete, beim direkten Wechsel in Antigravity oder beim erneuten Öffnen des Panels und behält beim Abbrechen das aktuelle Modell bei.
- Liest nur noch den sichtbaren aktiven Modellwähler des Hosts, fällt auf die allgemeine Statusbezeichnung zurück, wenn das Modell nicht bestätigt werden kann, verhindert das Überschreiben neuerer Auswahlen durch langsame Statusantworten und hält den lokalen LiteRT-Modus unabhängig.

## 0.3.2 — 2026.12.12

- Nach dem Abbruch einer Nachlese zeigt das Panel zuverlässig den Fortschritt der nächsten Nachlese an.
- Eine laufende Nachlese lässt sich jetzt jederzeit unterbrechen, ohne ein Teilergebnis zu speichern, und direkt neu starten. Bei Fehlern erscheinen unter dem Hinweis sichere Diagnoseangaben (Phase, HTTP-Status oder Fehlercode).
- Auf der Startseite drehen sich die Figuren um und fliehen weiter, wenn der Mauszeiger ihnen folgt. Danach kehren sie langsam zurück.
- Danke an @Clever530 für die erste Implementierung und die Tests zum Abbruch und zur Fehlerdiagnose.

## 0.3.1 — 2026.12.10

- Belege werden vor dem Speichern mit dem Originaltext abgeglichen. Fehlt das Änderungsprotokoll in der gewählten Sprache, erscheint die englische Fassung.
- Verbessert das plattformübergreifende Öffnen von Ordnern, sodass Verzeichnisse direkt statt ihres Überordners geöffnet werden.
- Vollständige Unterstützung für Koreanisch (`한국어`) in Oberfläche, Seitenleiste (`복기`), Prompts, 16-Methoden-Katalog, Offline-HTML-Export und allen 62 Stimmen-Einträgen.
- 9-sprachiges integriertes Änderungsprotokoll (`CHANGELOG.md` + `changelog/<lang>.md`) mit automatischer Sprachwahl und englischem Fallback.
- Glättet die Sonnen- und Mondbahn zu einem durchgehenden Himmelsbogen mit sanfter Transparenz am Horizont ohne Sprünge um 12:00/0:00 oder harte Schnitte um 6:00/18:00.
- Beschleunigt die Erstellung durch speicherinterne Kurzreferenzen (`[E01]` + Ankerprüfung, abwärtskompatibel), gemeinsamen Präfix der drei öffentlichen Bereiche für Prefix Cache (Selbstbeobachtung bleibt strikt isoliert) und lokalen inkrementellen Sitzungs-Cache.

## 0.3.0 — 2026.12.09 Kairos Pro

- Verschlankt die Startseite mit Zeitkapsel, Modellkapsel und dem Übergang „Raumzeit betreten“ mit acht Zivilisations-Zifferblättern.
- Vereint Teilen und detaillierten interaktiven HTML-Export in einem Panel und behebt das Öffnen von Ordnern unter Windows, macOS und Linux.

## 0.2.0

- Jahres- oder benutzerdefinierter Rückblick in vier Bereichen, lokaler PNG/HTML-Export, Methodenbibliothek und Update-Prüfung.
