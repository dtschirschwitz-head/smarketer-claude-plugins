# Befunde und was dahinter steckt

Jeder Skill bekommt einen Status: `error` (läuft so nicht oder greift nie), `warn` (kann sich
unerwartet verhalten), `ok`. Die Codes unten stehen in `atlas.json` unter
`skills[].health.findings[].code`.

## Warum ein Skill nie greift

**`no-description`** · Fehlt die `description` im Frontmatter, sieht Claude nur den Namen.
Skills werden ausschließlich über die Beschreibung ausgewählt — ohne sie bleibt der Skill
unsichtbar, egal wie korrekt er installiert ist. Häufigste Ursache für „ich dachte, der ist
installiert". Behebung: `description` ergänzen und darin ausdrücklich die Auslöser nennen
("Nutze dies, wenn …"). Beschreibungen dürfen ruhig fordernd formuliert sein; Skills werden
in der Praxis eher zu selten als zu oft gezogen.

**`description-short`** · Unter etwa 40 Zeichen bleibt zu viel offen. Der Skill wird
sporadisch gezogen und wirkt dadurch unzuverlässig.

**`description-long`** · Oberhalb von rund 1.500 Zeichen (`description` und `when_to_use`
zusammen) wird abgeschnitten. Steht die entscheidende Auslösebedingung hinten, geht sie
verloren.

**`plugin-disabled`** · Das Plugin ist installiert, aber abgeschaltet. `claude plugin enable
<name>` behebt es. `claude plugin list --json` zeigt `enabled` im Klartext.

**`name-collision-divergent`** · Zwei Skills beanspruchen denselben Namen *und ihre
Fassungen unterscheiden sich*. Es greift nur der mit der höheren Priorität — die Reihenfolge
ist **Enterprise → persönlich (`~/.claude/skills/`) → Projekt (`.claude/skills/`) →
Plugin**. Die persönliche Fassung schlägt also die im Projekt, was oft anders vermutet wird.
Der Befund nennt die wirksame Fassung beim Namen; die andere Anleitung ist wirkungslos, ohne
dass irgendwo eine Warnung erscheint. Typisch beim Kopieren
eines Skills aus einem Projekt ins Home-Verzeichnis, ohne das Original zu entfernen — und
dann wird nur eine der beiden Kopien weitergepflegt. Beim Aufräumen nicht nach Länge
entscheiden: die längere Fassung ist oft die ältere, aus der später Ballast entfernt wurde.
Änderungsdatum und Inhalt vergleichen.

**`name-collision-identical`** · Derselbe Name, aber byte-gleiche Kopien. Nur ein Hinweis:
welche Variante greift, ist sachlich gleichgültig. Deshalb `info` und nicht `warn` — die
Unterscheidung existiert, damit eine harmlose Dopplung nicht wie ein Problem aussieht.

**`unreachable`** · `user-invocable: false` zusammen mit `disable-model-invocation: true`
schließt beide Aufrufwege aus. Fast immer ein Versehen.

**`no-frontmatter`** · Ohne YAML-Block am Dateianfang ist es keine SKILL.md, sondern eine
Markdown-Datei. Wird nicht registriert.

## Warum ein Skill greift und dann scheitert

Das ist die tückischere Klasse: der Skill wird geladen, sein Skript bricht ab, und das Modell
arbeitet stillschweigend um den Fehler herum. Von außen sieht es aus, als würde der Skill
ignoriert.

**`missing-python3` / `missing-node`** · Der Skill bringt Skripte mit, aber der Interpreter
fehlt im PATH. Wichtig: der PATH der Claude-Code-Sitzung kann sich von dem der eigenen Shell
unterscheiden — insbesondere bei über `pyenv`, `nvm`, `asdf` oder Homebrew installierten
Interpretern, die erst durch die Shell-Konfiguration in den PATH kommen.

**`broken-python3` / `broken-node`** · Der Interpreter liegt im PATH, lässt sich aber nicht
ausführen. Der wichtigste Fall, und auf Windows der Regelfall: `python3.exe` und
`python.exe` existieren dort standardmäßig als **App-Ausführungsalias** — 0-Byte-Dateien
unter `%LOCALAPPDATA%\Microsoft\WindowsApps`, die beim Aufruf den Microsoft Store öffnen und
mit Exit-Code 9009 oder 49 abbrechen.

Das ist deshalb so hartnäckig, weil jede Prüfung auf *Vorhandensein* — `which python3`,
`where python3`, ein Existenztest auf den Pfad — erfolgreich ist. Nur der tatsächliche
Aufruf entlarvt es. Der Atlas führt darum `--version` aus und verlangt Exit-Code 0 mit
Ausgabe, statt nur nach der Datei zu sehen.

Behebung unter Windows: Einstellungen → Apps → Erweiterte App-Einstellungen →
App-Ausführungsaliase, dort die Einträge für `python.exe` und `python3.exe` abschalten. Dann
echtes Python von python.org installieren, „Add python.exe to PATH" anhaken, und die
Konsole neu öffnen — ein laufender Terminal erbt den alten PATH.

Steht im Befund „ein funktionierendes `python` ist vorhanden", gibt es einen brauchbaren
Interpreter unter anderem Namen. Die Skripte rufen aber `python3` auf, also hilft das nur,
wenn man entweder den Alias einrichtet oder die Skripte anpasst.

**`missing-python-modules`** · Der häufigste echte Ausfall. `requirements.txt` liegt dabei,
wurde aber nie installiert, oder die Pakete stecken in einer virtuellen Umgebung, die
Claude Code nicht benutzt. Der vorgeschlagene `pip install`-Befehl gilt für den Interpreter,
der beim Scan gefunden wurde — bei mehreren Python-Installationen sicherer:
`python3 -m pip install -r <pfad>/requirements.txt`.

**`node-deps-missing`** · `package.json` deklariert Abhängigkeiten, `node_modules` fehlt.
Einmal `npm install` im Skill-Verzeichnis.

**`missing-binaries`** · Der Skill ruft Programme auf, die nicht im PATH sind — erkannt aus
`allowed-tools: Bash(...)` und aus eingebetteten Befehlen. Gelegentlich falsch positiv, wenn
das Programm erst zur Laufzeit installiert wird; dann ist der Befund als Hinweis zu lesen.

**`python-unverifiable`** · Es gibt Python-Abhängigkeiten, aber keinen Interpreter zum
Prüfen. Der eigentliche Befund ist der fehlende Interpreter.

## Struktur und Kosten

**`missing-reference-files`** · SKILL.md verweist auf Dateien, die nicht existieren. Claude
folgt dem Verweis, findet nichts und improvisiert — der Skill verhält sich dann teilweise
richtig, was schwerer zu diagnostizieren ist als ein klarer Fehler. Klassisch nach dem
Umbenennen einer Datei ohne Anpassen der Tabelle.

**`orphan-commands`** · In der Command-Tabelle dokumentiert, ohne eigene reference-Datei.
Kein Fehler, wenn die Anleitung vollständig in SKILL.md steht.

**`empty-body`** · Außer der Beschreibung keine Anleitung. Der Skill wird gezogen und trägt
dann nichts bei.

**`large-body`** · Über 600 Zeilen landen vollständig im Kontext, sobald der Skill greift.
Auslagern in reference-Dateien, auf die SKILL.md gezielt verweist, spart Tokens bei jedem
Aufruf. `claude plugin details <plugin>` zeigt die geschätzten Kosten pro Komponente.

**`name-mismatch`** · Ordnername und `name` im Frontmatter weichen ab. Zulässig, aber der
Aufruf richtet sich nach dem Frontmatter — Grund für „ich habe /ordnername probiert und es
kam nichts".
