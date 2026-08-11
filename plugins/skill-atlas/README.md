# Skill Atlas

Eine Übersichtsseite für alle Skills, die dein Claude Code sehen kann: nach Kategorie
gruppiert, mit Sub-Skills, den logischen Ketten dazwischen — und einer Diagnose, ob jeder
Skill wirklich einsatzbereit ist oder nur installiert aussieht.

Keine VS-Code-Extension nötig. Der Atlas ist selbst ein Skill und aktualisiert sich per
SessionStart-Hook, wenn du Plugins installierst oder entfernst.

## Installation

Voraussetzung ist Node 18 oder neuer. Sonst nichts — keine npm- oder pip-Pakete.

**Variante A — über Git als Marketplace** (für Teams, weil aktualisierbar):

```bash
claude plugin marketplace add <user>/<repo>
claude plugin install skill-atlas@skill-atlas
```

Aktualisieren später mit `claude plugin marketplace update skill-atlas`. Aufruf ist dann
`/skill-atlas:skill-atlas` — Plugins bekommen immer den Plugin-Namen als Namensraum
vorangestellt.

**Variante B — Zip entpacken** (kürzerer Aufrufname, dafür keine Updates):

```bash
mkdir -p ~/.claude/skills && unzip -o skill-atlas.zip -d ~/.claude/skills/
```

Windows (PowerShell):

```powershell
Expand-Archive -Path "$env:USERPROFILE\Downloads\skill-atlas.zip" `
  -DestinationPath "$env:USERPROFILE\.claude\skills" -Force
```

Danach muss `~/.claude/skills/skill-atlas/SKILL.md` existieren. Claude Code lädt den Ordner
als `skills-dir`-Plugin, der Aufruf ist das kurze `/skill-atlas`.

Beide Varianten laden denselben SessionStart-Hook. Nicht beide gleichzeitig installieren —
sonst gibt es zwei Einträge mit gleichem Namen, und der Atlas meldet dir das (zu Recht) als
Namenskollision.

## Benutzung

Aufruf je nach Installationsweg `/skill-atlas` (Zip) oder `/skill-atlas:skill-atlas`
(Marketplace). Unten die kurze Form; Argumente sind identisch.

| Eingabe | Ergebnis |
|---|---|
| `/skill-atlas` | Scannen, per KI anreichern, Dashboard im Browser öffnen |
| `/skill-atlas diagnose` | Nur prüfen und besprechen, welche Skills nicht einsatzbereit sind |
| `/skill-atlas refresh` | Anreicherungs-Cache verwerfen und alles neu erschließen |
| `/skill-atlas share` | Erklärt, wie du Werkzeug oder Ergebnis weitergibst |

Meistens brauchst du den Namen ohnehin nicht zu tippen: der Skill greift von selbst, wenn du
nach vorhandenen Skills fragst oder vermutest, dass einer nicht funktioniert.

Ohne Claude Code geht es auch direkt:

```bash
node ~/.claude/skills/skill-atlas/scripts/atlas.mjs --open --report
```

Ausgabe landet in `~/.claude/skill-atlas/`:

| Datei | Inhalt |
|---|---|
| `atlas.html` | Das Dashboard — eine einzelne Datei, offline lauffähig, teilbar |
| `atlas.json` | Alle Rohdaten, für eigene Auswertungen |
| `atlas.enrich.json` | Von Claude erschlossene Kategorien und Ketten (Cache) |
| `atlas.enrich-input.json` | Was beim nächsten Lauf noch angereichert werden müsste |

## Was gescannt wird

Persönliche Skills aus `~/.claude/skills/`, Projekt-Skills aus `.claude/skills/`
einschließlich verschachtelter Varianten, alle Plugin-Skills über
`claude plugin list --json` samt Aktivierungsstatus, skills-dir-Plugins und die alten
flachen `commands/*.md`.

Pro Skill gelesen: das komplette Frontmatter, die Gliederung des Textes, die Sub-Commands
aus der Command-Tabelle in SKILL.md, alle Dateien in `reference/` und `references/` — und
die Querverweise zwischen ihnen.

## Woher die Ketten kommen

Claude Code kennt kein Frontmatter-Feld für „dieser Skill kommt nach jenem". Die Ketten
werden daher aus dem erschlossen, was Autoren tatsächlich schreiben; jede Kette im Dashboard
ist mit ihrer Quelle beschriftet:

- **`argument-hint`** — die verlässlichste Quelle, weil der Autor die Reihenfolge selbst
  notiert hat. `[shape · audit|critique · layout|delight · polish]`: `·` trennt Phasen,
  `|` gleichrangige Alternativen.
- **Command-Tabelle** — die Kategorie-Spalte in der Reihenfolge ihres ersten Auftretens.
- **Querverweise** — welche `reference/`-Datei auf welche andere zeigt, als gerichteter Graph.
- **Von Claude erschlossen** — Ketten über Skill-Grenzen hinweg. Die findet keine Heuristik;
  sie entstehen beim Aufruf von `/skill-atlas` und werden zwischengespeichert.

## Die Diagnose

Sie beantwortet die Frage, warum ein Skill installiert ist und trotzdem nie greift. Geprüft
wird unter anderem: fehlende `description` (der häufigste Grund — Claude wählt Skills
ausschließlich darüber aus), deaktivierte Plugins, Namenskollisionen mit einem Skill höherer
Priorität, fehlender Python- oder Node-Interpreter, fehlende Python-Pakete trotz
`requirements.txt`, deklarierte npm-Abhängigkeiten ohne `node_modules`, aufgerufene
Programme, die nicht im PATH sind, und Verweise auf `reference/`-Dateien, die es nicht gibt.

Lokale Module und Pakete innerhalb eines Skills werden dabei nicht als fehlende
Abhängigkeiten gemeldet — `reference/diagnose.md` erklärt jeden Befund im Detail.

## Datenschutz

Der Scan geht nicht ins Netz und ruft kein Modell auf; er liest Dateien und
`claude plugin list --json`. `atlas.html` enthält allerdings die absoluten Pfade deiner
Maschine — vor dem Weitergeben an Externe kurz hineinschauen. Details in
`reference/sharing.md`.

## Aufbau

```
skill-atlas/
├── SKILL.md                     Der Skill selbst
├── .claude-plugin/
│   ├── plugin.json              Macht den Ordner zum Plugin (nötig für den Hook)
│   └── marketplace.json         Macht das Repository zum Marketplace
├── hooks/hooks.json             SessionStart → Atlas neu aufbauen
├── reference/
│   ├── enrich.md                Format und Regeln der KI-Anreicherung
│   ├── diagnose.md              Jeder Befund-Code und seine Behebung
│   └── sharing.md               Werkzeug vs. Ergebnis weitergeben
└── scripts/
    ├── atlas.mjs                CLI: scannen, rendern, öffnen
    └── lib/
        ├── scan.mjs             Discovery über alle Skill-Quellen
        ├── doctor.mjs           Health-Checks, gebündelte Umgebungsprüfung
        ├── chains.mjs           Kategorien und Ketten-Heuristik
        ├── markdown.mjs         Tabellen, Gliederungen, Querverweise
        ├── yaml.mjs             Frontmatter-Parser
        └── template.html        Dashboard (eine Datei, kein CDN)
```

MIT-Lizenz.
