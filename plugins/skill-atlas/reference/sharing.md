# Weitergeben

Zwei verschiedene Dinge lassen sich teilen, und die Verwechslung ist der häufigste Grund für
Enttäuschung: das **Werkzeug** oder das **Ergebnis**.

## Das Werkzeug — Kollege sieht seine eigenen Skills

Das ist fast immer das Gemeinte. Der andere bekommt den Skill-Atlas und scannt damit seine
eigene Installation.

**Weg 1 — Zip (kein Setup nötig).** `skill-atlas.zip` schicken, Empfänger entpackt nach
`~/.claude/skills/skill-atlas/`, sodass die SKILL.md direkt darin liegt:

```bash
mkdir -p ~/.claude/skills && unzip -o skill-atlas.zip -d ~/.claude/skills/
```

Ab der nächsten Claude-Code-Sitzung ist der Skill als `skill-atlas@skills-dir` geladen, der
SessionStart-Hook läuft, und `/skill-atlas` steht bereit. Voraussetzung ist nur Node 18+.
Unter Windows: entpacken nach `%USERPROFILE%\.claude\skills\skill-atlas\`.

**Weg 2 — Marketplace über Git.** Für ein Team der bessere Weg, weil Aktualisierungen
nachziehbar sind. Ordner in ein Git-Repository legen und pushen; `.claude-plugin/marketplace.json`
ist enthalten, das Repository ist damit sofort ein Marketplace. Empfänger:

```bash
claude plugin marketplace add <user>/<repo>
claude plugin install skill-atlas@skill-atlas
```

Später `claude plugin marketplace update skill-atlas` für Aktualisierungen.

**Weg 3 — gemeinsames Laufwerk.** `claude plugin marketplace add /pfad/zum/ordner` nimmt
auch einen lokalen Pfad, etwa auf einer Netzfreigabe.

## Das Ergebnis — Kollege sieht deine Skills

`~/.claude/skill-atlas/atlas.html` ist eine einzelne, in sich geschlossene Datei ohne
externe Abhängigkeiten. Sie lässt sich per Mail oder Chat verschicken und in jedem Browser
öffnen; niemand braucht Claude Code dafür. Sinnvoll für „so ist unser Setup aufgebaut" oder
für einen Onboarding-Anhang.

Vorher wissen sollte man: die Datei enthält die vollständigen Skill-Beschreibungen und die
**absoluten Dateipfade** der eigenen Maschine — also Benutzername und Projektnamen. Bei
internen Projekten, die nicht nach außen sollen, vor dem Versenden hineinschauen. Das ist
ein Grund, im Zweifel das Werkzeug zu teilen und nicht das Ergebnis.

## Was nicht geteilt wird

`atlas.enrich.json` bleibt besser lokal. Die darin erschlossenen Ketten sind auf die eigenen
installierten Skills und die eigene Arbeitsweise zugeschnitten; beim Empfänger stimmen die
Skill-IDs nicht, und die Ketten erscheinen leer. Er lässt `/skill-atlas` einmal laufen und
bekommt seine eigenen.
