---
name: skill-atlas
description: Zeigt eine durchsuchbare Übersicht aller installierten Claude-Code-Skills — kategorisiert, mit Sub-Skills, logischen Ketten und einer Installations-Diagnose. Nutze diesen Skill immer, wenn nach vorhandenen Skills, Plugins oder Sub-Commands gefragt wird ("welche Skills habe ich", "was kann X", "Skill-Übersicht", "which skills are installed"), und ebenso bei jedem Verdacht, dass ein Skill nicht greift ("Skill wird nicht benutzt", "Skill funktioniert nicht", "ist das richtig installiert", "fehlt da eine Abhängigkeit"). Auch nach dem Installieren oder Entfernen eines Plugins aufrufen, um den Atlas aktuell zu halten.
argument-hint: "[refresh · diagnose · share]"
allowed-tools:
  - Bash(node *)
---

# Skill Atlas

Baut aus allem, was auf der Platte liegt, eine Übersichtsseite: Skills nach Kategorie
gruppiert, ihre Sub-Skills, die logischen Ketten dazwischen und pro Skill eine Diagnose,
ob er wirklich einsatzbereit ist.

Der Scan selbst ist reine Dateisystem-Arbeit und läuft schon per SessionStart-Hook — das
Dashboard ist also immer aktuell. Deine Aufgabe hier ist der Teil, den ein Skript nicht
kann: Kategorien und Ketten erschließen, und Befunde erklären.

## Ablauf

**1. Scannen.** `${CLAUDE_SKILL_DIR}` ist das Verzeichnis dieses Skills:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/atlas.mjs" --report
```

Der Report nennt Zahlen, Kategorien, Skills mit Sub-Skills und alle harten Befunde.
Ausgabeverzeichnis ist standardmäßig `~/.claude/skill-atlas/`.

**2. Anreichern** (überspringen, wenn das Argument `diagnose` war). Lies
`~/.claude/skill-atlas/atlas.enrich-input.json`. Ist `pending` leer, ist der Cache aktuell —
direkt zu Schritt 3. Sonst: für jeden Eintrag in `pending` einen Anreicherungsdatensatz
schreiben und 2–5 sinnvolle Ketten über Skill-Grenzen hinweg vorschlagen. Format und
Regeln stehen in [reference/enrich.md](reference/enrich.md) — lies die Datei, bevor du
schreibst, insbesondere wegen des Zusammenführens mit bereits vorhandenen Einträgen.

**3. Öffnen.**

```bash
node "${CLAUDE_SKILL_DIR}/scripts/atlas.mjs" --open --report
```

**4. Berichten.** Kurz halten, das Dashboard zeigt die Details selbst. Was in die Antwort
gehört: Anzahl Skills und Sub-Skills, welche Kategorien es gibt — und vor allem jeder Skill
mit Status `error`, mit dem konkreten Befehl zur Behebung. Das ist der Teil, den man im
Browser leicht übersieht und der erklärt, warum ein Skill nie greift.
[reference/diagnose.md](reference/diagnose.md) erklärt jeden Befund-Code und wie er zu
beheben ist; lies sie, wenn ein Befund auftritt, den du erläutern sollst.

## Argumente

| Argument | Verhalten |
|---|---|
| *(leer)* | Voller Durchlauf: scannen, anreichern, öffnen, berichten |
| `refresh` | Wie oben, aber `atlas.enrich.json` vorher löschen — erzwingt eine komplette Neu-Anreicherung |
| `diagnose` | Nur scannen und die Befunde besprechen, keine Anreicherung, kein Browser |
| `share` | Dashboard bauen und erklären, wie es weitergegeben wird — siehe [reference/sharing.md](reference/sharing.md) |

## Warum ein Skill „installiert" ist und trotzdem nie benutzt wird

Die Diagnose prüft genau diese Fälle, weil sie alle still scheitern: keine `description`
im Frontmatter (dann hat das Modell keinen Anlass, den Skill zu wählen), deaktiviertes
Plugin, Namenskollision mit einem Skill höherer Priorität, fehlender Interpreter, fehlende
Python-Pakete trotz `requirements.txt`, deklarierte npm-Abhängigkeiten ohne
`node_modules`, aufgerufene Programme, die nicht im PATH sind, und Verweise auf
`reference/`-Dateien, die es nicht gibt.

Wenn jemand berichtet, ein Skill werde nicht benutzt: erst `diagnose` laufen lassen, dann
antworten. Rate nicht.

## Wenn Node fehlt

Die Skripte brauchen Node 18 oder neuer. Ist `node` nicht im PATH, sag das direkt — dann
gibt es keinen Atlas, und der SessionStart-Hook läuft ebenfalls ins Leere.
