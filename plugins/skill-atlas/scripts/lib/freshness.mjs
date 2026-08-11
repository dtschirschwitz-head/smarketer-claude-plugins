/**
 * "Sind meine Skills aktuell?" — vier verschiedene Fragen, unterschiedlich gut prüfbar.
 *
 * Ein Skill hat kein Update-Konzept. Ein *Plugin* hat eines, und zwar an zwei Stellen:
 * die installierte Version im Cache und die im Marketplace deklarierte. Persönliche
 * und Projekt-Skills haben dagegen keine Quelle, gegen die man vergleichen könnte —
 * für sie ist das Änderungsdatum die einzige ehrliche Auskunft.
 *
 * Alles hier ist offline. Der Marketplace-Klon wird gelesen, nicht geholt: ob er
 * selbst hinter dem Remote liegt, lässt sich ohne Netz nicht wissen, deshalb wird
 * stattdessen sein Alter berichtet. `--online` holt den Vergleich nach.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const listDir = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return null; } };

/** Numeric-aware version compare; falls back to string order for non-semver tags. */
export function compareVersions(a, b) {
  const parse = (v) => String(v ?? '').split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x < y ? -1 : 1;
    } else if (String(x) !== String(y)) {
      return String(x) < String(y) ? -1 : 1;
    }
  }
  return 0;
}

const days = (ms) => (ms == null ? null : Math.floor((Date.now() - ms) / 86_400_000));

/** Where does this marketplace's content actually come from? */
function marketplaceSources(claudeHomes) {
  const out = new Map();
  for (const home of claudeHomes) {
    const settings = readJson(path.join(home, 'settings.json')) ?? {};
    for (const [name, entry] of Object.entries(settings.extraKnownMarketplaces ?? {})) {
      const src = entry?.source ?? {};
      out.set(name, {
        name,
        kind: src.source ?? 'unbekannt',
        repo: src.repo ?? '',
        localPath: src.path ?? '',
        clonePath: path.join(home, 'plugins', 'marketplaces', name),
      });
    }
  }
  return out;
}

/** The manifest that declares which version *should* be installed. */
function declaredVersions(source) {
  const roots = [source.kind === 'directory' && source.localPath, source.clonePath].filter(Boolean);
  for (const root of roots) {
    const manifest = readJson(path.join(root, '.claude-plugin', 'marketplace.json'));
    if (!manifest) continue;
    const map = new Map();
    for (const plugin of manifest.plugins ?? []) {
      if (!plugin?.name) continue;
      // A plugin.json under the declared source is the more authoritative version;
      // a marketplace entry that disagrees with it is itself a finding.
      const src = typeof plugin.source === 'string' ? plugin.source : '.';
      const pluginJson = readJson(path.resolve(root, src, '.claude-plugin', 'plugin.json'));
      map.set(plugin.name, {
        declared: plugin.version ?? '',
        inPluginJson: pluginJson?.version ?? '',
        sourceDir: path.resolve(root, src),
      });
    }
    return { root, versions: map };
  }
  return { root: roots[0] ?? '', versions: new Map() };
}

/** Git facts about a clone, without touching the network. */
function gitState(dir, { online = false } = {}) {
  if (!isDir(path.join(dir, '.git'))) return null;
  const git = (args) => {
    try {
      return execFileSync('git', ['-C', dir, ...args], {
        encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
      }).trim();
    } catch { return ''; }
  };

  const head = git(['rev-parse', 'HEAD']);
  const state = {
    head: head.slice(0, 7),
    lastCommitAt: git(['log', '-1', '--format=%cI']),
    lastFetchDays: days(mtime(path.join(dir, '.git', 'FETCH_HEAD'))),
    behind: null,
    remoteHead: '',
  };

  if (online && head) {
    const ls = git(['ls-remote', 'origin', 'HEAD']);
    const remote = ls.split(/\s+/)[0] ?? '';
    state.remoteHead = remote.slice(0, 7);
    if (remote) state.behind = remote !== head;
  }
  return state;
}

/**
 * Has someone edited the installed copy? Those edits are silently discarded by the
 * next update, and — as this project found out the hard way — editing the cache is
 * the first instinct when a plugin misbehaves.
 */
function cacheDrift(installPath, sourceDir, limit = 300) {
  if (!isDir(installPath) || !isDir(sourceDir)) return null;
  const differing = [];
  let compared = 0;
  let sourceNewer = 0;
  let cacheNewer = 0;

  const walk = (rel) => {
    if (compared >= limit) return;
    for (const entry of listDir(path.join(sourceDir, rel))) {
      if (compared >= limit) return;
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.in_use') continue;
      const next = rel ? path.join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) { walk(next); continue; }
      compared++;

      let a = null;
      let b = null;
      try { a = fs.statSync(path.join(sourceDir, next)); } catch { /* gone from source */ }
      try { b = fs.statSync(path.join(installPath, next)); } catch { /* missing in cache */ }
      if ((a?.size ?? -1) === (b?.size ?? -2)) continue;

      differing.push(next);
      // Size alone cannot say who moved. The timestamps can, and the two directions
      // mean opposite things: a newer source is an update you have not installed, a
      // newer cache is a local edit the next update will throw away.
      if (a && b) (a.mtimeMs > b.mtimeMs ? sourceNewer++ : cacheNewer++);
      else if (a) sourceNewer++;
      else cacheNewer++;
    }
  };
  walk('');

  if (!differing.length) return null;
  const direction = sourceNewer > cacheNewer ? 'quelle-neuer'
    : cacheNewer > sourceNewer ? 'cache-neuer'
      : 'gemischt';

  return {
    compared,
    differing: differing.slice(0, 12),
    count: differing.length,
    direction,
    sourceNewer,
    cacheNewer,
    truncated: compared >= limit,
  };
}

/* ---------------------------------------------------------------------- main */

export function checkFreshness(atlas, { claudeHomes = [], online = false } = {}) {
  const sources = marketplaceSources(claudeHomes);
  const settings = claudeHomes.map((h) => readJson(path.join(h, 'settings.json')) ?? {}).find((s) => s.enabledPlugins) ?? {};
  const usage = claudeHomes.map((h) => readJson(path.join(h, '..', '.claude.json')) ?? {}).find((s) => s.pluginUsage) ?? {};
  const enabledPlugins = settings.enabledPlugins ?? {};
  const pluginUsage = usage.pluginUsage ?? {};

  const marketplaces = [];
  const declaredByMarket = new Map();

  for (const [name, source] of sources) {
    const { root, versions } = declaredVersions(source);
    declaredByMarket.set(name, versions);
    const git = source.kind === 'github' || isDir(path.join(source.clonePath, '.git'))
      ? gitState(source.clonePath, { online })
      : null;

    marketplaces.push({
      name,
      kind: source.kind,
      origin: source.repo || source.localPath || root,
      pluginsDeclared: [...versions.keys()],
      git,
      note: source.kind === 'directory'
        ? 'Lokaler Ordner — es gibt keinen Klon; die Quelle ist immer aktuell, weil direkt gelesen wird.'
        : git
          ? null
          : 'Kein Git-Klon gefunden — Aktualität nicht feststellbar.',
    });
  }

  const plugins = [];
  const issues = [];

  for (const plugin of atlas.plugins ?? []) {
    const market = plugin.marketplace;
    const versions = declaredByMarket.get(market) ?? new Map();
    const entry = versions.get(plugin.name);
    const installed = plugin.version ?? '';
    const declared = entry?.declared ?? '';

    let state = 'unbekannt';
    if (declared && installed) {
      const cmp = compareVersions(installed, declared);
      state = cmp < 0 ? 'update' : cmp > 0 ? 'neuer-als-quelle' : 'aktuell';
    }

    // Old version folders left behind by past updates.
    const cacheParent = path.dirname(plugin.installPath ?? '');
    const cached = isDir(cacheParent)
      ? listDir(cacheParent).filter((e) => e.isDirectory()).map((e) => e.name)
      : [];
    const stale = cached.filter((v) => v !== installed);

    const drift = entry?.sourceDir ? cacheDrift(plugin.installPath, entry.sourceDir) : null;
    const use = pluginUsage[plugin.id] ?? pluginUsage[`${plugin.name}@${market}`] ?? null;

    plugins.push({
      id: plugin.id,
      name: plugin.name,
      marketplace: market,
      installed,
      declared,
      state,
      enabledInSettings: enabledPlugins[plugin.id] !== false,
      staleVersions: stale,
      drift: drift && drift.count ? drift : null,
      usageCount: use?.usageCount ?? 0,
      lastUsedDays: use?.lastUsedAt ? days(use.lastUsedAt) : null,
      declaredMismatch: entry && entry.inPluginJson && entry.declared && entry.inPluginJson !== entry.declared
        ? { marketplaceJson: entry.declared, pluginJson: entry.inPluginJson }
        : null,
    });

    if (state === 'update') {
      issues.push({
        level: 'warn',
        plugin: plugin.id,
        message: `${plugin.id}: installiert ${installed}, im Marketplace steht ${declared}.`,
        fix: `claude plugin marketplace update ${market} && claude plugin install ${plugin.id}`,
      });
    }
    if (state === 'neuer-als-quelle') {
      issues.push({
        level: 'warn',
        plugin: plugin.id,
        message: `${plugin.id}: installiert ist ${installed}, die Quelle deklariert nur ${declared}. Der Marketplace-Klon ist älter als das, was du installiert hast — vermutlich wurde nach dem Klonen im Repo eine höhere Version veröffentlicht und nie nachgezogen, oder umgekehrt lokal installiert.`,
        fix: `claude plugin marketplace update ${market}`,
      });
    }
    if (stale.length) {
      issues.push({
        level: 'info',
        plugin: plugin.id,
        message: `${plugin.id}: ${stale.length} alte Version${stale.length === 1 ? '' : 'en'} liegen noch im Cache (${stale.join(', ')}).`,
        fix: 'claude plugin prune',
      });
    }
    if (drift && drift.count) {
      const files = `${drift.differing.slice(0, 4).join(', ')}${drift.count > 4 ? ' …' : ''}`;
      const n = `${drift.count} Datei${drift.count === 1 ? '' : 'en'}`;
      const byDirection = {
        // The dangerous direction must not be outvoted: one locally edited file among
        // twenty updated ones is still work that an update destroys.
        'quelle-neuer': drift.cacheNewer
          ? {
            level: 'warn',
            message: `${plugin.id}: die Quelle ist in ${drift.sourceNewer} Datei${drift.sourceNewer === 1 ? '' : 'en'} weiter — aber ${drift.cacheNewer} Datei${drift.cacheNewer === 1 ? '' : 'en'} im Cache ist neuer als die Quelle, wurde also lokal bearbeitet. Ein Update spielt beides gegeneinander aus und verwirft die lokale Bearbeitung.`,
            fix: 'Zuerst die lokal bearbeiteten Dateien sichern, dann aktualisieren.',
          }
          : {
            level: 'info',
            message: `${plugin.id}: die Quelle ist in ${n} weiter als die installierte Kopie (${files}). Das ist eine Änderung, die du noch nicht installiert hast — auch wenn die Versionsnummer gleich geblieben ist.`,
            fix: `claude plugin marketplace update ${market} && claude plugin install ${plugin.id}`,
          },
        'cache-neuer': {
          level: 'warn',
          message: `${plugin.id}: die installierte Kopie ist in ${n} neuer als die Quelle (${files}) — es wurde also direkt im Plugin-Cache editiert. Das nächste Update verwirft diese Änderungen stillschweigend.`,
          fix: 'Änderungen in die Quelle zurückspielen und von dort neu installieren.',
        },
        gemischt: {
          level: 'warn',
          message: `${plugin.id}: Quelle und installierte Kopie weichen in ${n} voneinander ab, in beide Richtungen (${files}). Vor dem nächsten Update vergleichen, sonst gehen lokale Änderungen verloren.`,
          fix: 'Unterschiede prüfen und eine der beiden Seiten zur Wahrheit erklären.',
        },
      }[drift.direction];
      issues.push({ ...byDirection, plugin: plugin.id });
    }
    const mismatch = plugins.at(-1).declaredMismatch;
    if (mismatch) {
      issues.push({
        level: 'warn',
        plugin: plugin.id,
        message: `${plugin.id}: marketplace.json nennt Version ${mismatch.marketplaceJson}, die plugin.json des Plugins aber ${mismatch.pluginJson}. Beide Dateien müssen beim Veröffentlichen mitgezogen werden, sonst zeigt der Marketplace eine Version an, die nicht drin ist.`,
        fix: 'Beide Manifeste auf dieselbe Version setzen.',
      });
    }
    if (use && use.usageCount === 0) {
      issues.push({
        level: 'info',
        plugin: plugin.id,
        message: `${plugin.id} ist installiert, wurde aber noch nie benutzt.`,
      });
    }
  }

  // Personal and project skills have no upstream — age is the only honest signal.
  const localSkills = (atlas.skills ?? [])
    .filter((s) => s.origin.kind !== 'plugin' && s.modifiedDays != null)
    .sort((a, b) => b.modifiedDays - a.modifiedDays)
    .map((s) => ({ id: s.id, name: s.name, scope: s.origin.label ?? s.origin.kind, modifiedDays: s.modifiedDays }));

  const rank = { warn: 2, info: 1 };
  issues.sort((a, b) => rank[b.level] - rank[a.level]);

  return {
    checkedAt: new Date().toISOString(),
    online,
    marketplaces,
    plugins,
    localSkills,
    issues,
    summary: {
      updates: plugins.filter((p) => p.state === 'update').length,
      unknown: plugins.filter((p) => p.state === 'unbekannt').length,
      current: plugins.filter((p) => p.state === 'aktuell').length,
    },
  };
}
