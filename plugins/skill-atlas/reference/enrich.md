# Anreicherung: Kategorien, Kurzbeschreibungen, Ketten

Der Scanner leitet Kategorien aus Stichwörtern ab und Ketten aus drei belastbaren Signalen
(`argument-hint`-Phasen, Kategorie-Spalten, Querverweise). Was er nicht kann: erkennen,
dass „recherchieren → Zahlen prüfen → Word-Dokument bauen" eine Kette über drei
verschiedene Skills hinweg ist. Genau das ist hier deine Aufgabe.

## Datei

Schreibe nach `~/.claude/skill-atlas/atlas.enrich.json`.

**Vorher lesen und zusammenführen.** Existiert die Datei schon, enthält sie Einträge zu
Skills, die diesmal nicht in `pending` stehen. Die müssen erhalten bleiben — lies die Datei,
ergänze deine neuen Einträge und schreibe die Vereinigung. Ein Überschreiben mit nur den
neuen Einträgen macht die vorherige Arbeit zunichte.

```json
{
  "generatedAt": "2026-08-11T09:00:00Z",
  "model": "<Modell-ID dieser Sitzung>",
  "skills": {
    "impeccable:impeccable": {
      "hash": "a1b2c3d4e5f6",
      "category": "Design & Frontend",
      "oneLiner": "Design-Direktor für Frontend: von der Konzeption über Kritik bis zum Feinschliff.",
      "useWhen": "Immer wenn eine Oberfläche entworfen, überarbeitet oder auf Qualität geprüft werden soll.",
      "tags": ["ui", "ux", "typografie", "accessibility"],
      "subSkills": [
        { "name": "delight", "oneLiner": "Verpasst einer korrekten, aber faden Oberfläche Persönlichkeit." }
      ]
    }
  },
  "chains": [
    {
      "id": "ai::landingpage-relaunch",
      "title": "Landingpage-Relaunch",
      "scope": "cross",
      "why": "Reihenfolge, die in der Praxis trägt: erst Substanz und Struktur, dann Ausdruck, zuletzt Härtung.",
      "steps": [
        { "label": "Konzept",     "items": [{ "skill": "impeccable:impeccable", "sub": "shape" }] },
        { "label": "Befund",      "items": [{ "skill": "impeccable:impeccable", "sub": "critique" }] },
        { "label": "Ausdruck",    "items": [
            { "skill": "impeccable:impeccable", "sub": "layout" },
            { "skill": "impeccable:impeccable", "sub": "typeset" },
            { "skill": "impeccable:impeccable", "sub": "delight" }
        ] },
        { "label": "Absichern",   "items": [{ "skill": "impeccable:impeccable", "sub": "polish" }] }
      ]
    }
  ]
}
```

## Feldregeln

`hash` ist Pflicht und muss exakt der Hash aus `pending` sein. Er ist der Cache-Schlüssel:
ändert sich die SKILL.md, verfällt der Eintrag automatisch und das Dashboard zeigt wieder
die Heuristik-Werte statt einer veralteten Zusammenfassung.

`category` — nimm möglichst eine aus `knownCategories` in der Eingabedatei. Eine neue
Kategorie nur anlegen, wenn wirklich keine passt; jede zusätzliche Kategorie kostet eine
Farbe und macht die Übersicht unruhiger. Deutsch, wie die vorhandenen.

`oneLiner` — ein Satz, maximal etwa 110 Zeichen, der sagt, was der Skill *für dich tut*.
Die `description` im Frontmatter ist für das Modell geschrieben ("Use this skill when…");
der `oneLiner` ist für einen Menschen, der die Kachel überfliegt. Nicht die description
umformulieren, sondern den Nutzen benennen.

`useWhen` — ein Satz, wann man danach greift. Nur wenn er wirklich etwas hinzufügt.

`subSkills[].oneLiner` — nur für Sub-Skills, deren Tabellen-Beschreibung nichtssagend ist
oder fehlt. Wo die vorhandene Beschreibung gut ist, nichts schreiben.

## Ketten

Zwei bis fünf pro Durchlauf, nicht mehr. Eine Kette ist nur dann eine, wenn die Reihenfolge
einen Grund hat, den du in `why` in einem Satz benennen kannst. „Diese Skills haben
thematisch miteinander zu tun" ist keine Kette — das deckt die Familien-Heuristik schon ab.

- `id` beginnt mit `ai::` und darf mit keiner ID aus `existingChainIds` kollidieren.
- Nur Skills und Sub-Skills verwenden, die in `allSkills` tatsächlich vorkommen. Ein Schritt
  auf einen nicht installierten Skill erzeugt einen leeren Kasten im Diagramm.
- `sub` weglassen, wenn der Schritt der ganze Skill ist (etwa `docx`).
- Mehrere `items` in einem Schritt heißen „gleichrangig, in beliebiger Reihenfolge".
- Am wertvollsten sind Ketten, die Skill-Grenzen überschreiten — die findet die Heuristik
  grundsätzlich nicht. Ketten, die nur innerhalb eines Skills verlaufen, existieren meist
  schon aus `argument-hint` oder der Command-Tabelle.

Richte die Ketten an den Aufgaben aus, die diese Person tatsächlich hat. Wer Marketing
macht, braucht „Kampagnen-Landingpage" und „Monatsreport", nicht „Refactoring-Pipeline".
Gibt es Hinweise auf das Arbeitsgebiet — aus den installierten Skills, dem Projekt, dem
Gesprächsverlauf — nutze sie und benenne die Ketten in dieser Sprache.
