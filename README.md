# Claude-Code-Plugins der Smarketer Group

Ein Marketplace: einmal hinzufügen, danach stehen alle Plugins daraus zur Verfügung.

```bash
claude plugin marketplace add dtschirschwitz-head/smarketer-claude-plugins
claude plugin install skill-atlas@smarketer
```

Aktualisieren mit `claude plugin marketplace update smarketer`, danach
`claude plugin install skill-atlas@smarketer` erneut ausführen.

## Enthaltene Plugins

| Plugin | Was es tut |
|---|---|
| [**skill-atlas**](plugins/skill-atlas/) | Durchsuchbare Übersicht aller installierten Skills — kategorisiert, mit Sub-Skills, logischen Ketten und einer Diagnose, ob jeder Skill wirklich einsatzbereit ist. |

## Ein Plugin hinzufügen

1. Ordner unter `plugins/<name>/` anlegen, darin `.claude-plugin/plugin.json` und die
   Skill-Dateien.
2. Einen Eintrag in `.claude-plugin/marketplace.json` ergänzen, mit
   `"source": "./plugins/<name>"`.
3. Vor dem Push lokal prüfen — das findet Fehler im Manifest, bevor jemand anders sie findet:

```bash
claude plugin marketplace add .
claude plugin install <name>@smarketer
claude plugin details <name>
```

Voraussetzung für skill-atlas ist Node 18 oder neuer. MIT-Lizenz.
