/**
 * Filesystem + CLI discovery of every skill Claude Code can see.
 *
 * Nothing here is AI-driven and nothing touches the network: this runs on a
 * SessionStart hook, so it has to be fast, silent and free. It reads the same
 * places the runtime reads, plus `claude plugin list --json` for the authoritative
 * installed-plugin inventory (scope, enabled state, install path, version).
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';

import { splitFrontmatter } from './yaml.mjs';
import {
  extractTables, outline, stripInline, linkTargets,
  codeTokens, leadParagraph, firstHeading,
} from './markdown.mjs';

const REFERENCE_DIRS = ['reference', 'references', 'commands', 'playbooks'];
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.in_use', 'dist', 'build', '__pycache__',
  '.venv', 'venv', '.next', 'target', 'vendor', 'coverage',
]);

const warnings = [];
const warn = (msg) => { if (!warnings.includes(msg)) warnings.push(msg); };

const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const listDir = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const mtimeMs = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return null; } };
const modifiedIso = (p) => { const m = mtimeMs(p); return m == null ? null : new Date(m).toISOString(); };
const ageInDays = (p) => { const m = mtimeMs(p); return m == null ? null : Math.floor((Date.now() - m) / 86400000); };

/* ---------------------------------------------------------------- sub-skills */

/**
 * A "sub-skill" is one of a skill's internal modes. Two independent signals point
 * at them and they are merged, because each carries something the other lacks:
 * the command table knows the category and the human-written one-liner, the
 * reference file knows that the mode actually exists and ships content.
 */
function collectSubSkills(skillDir, body, frontmatter) {
  const byName = new Map();

  const upsert = (name, patch) => {
    const key = name.toLowerCase();
    const prev = byName.get(key) ?? { name, sources: [] };
    const next = { ...prev, ...patch, name: prev.name || name };
    next.sources = [...new Set([...(prev.sources ?? []), ...(patch.sources ?? [])])];
    byName.set(key, next);
    return next;
  };

  // --- signal 1: a documented command table in SKILL.md
  for (const table of extractTables(body)) {
    const head = table.header.map((h) => stripInline(h).toLowerCase());
    const idxOf = (...names) => head.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));

    const cmdIdx = idxOf('command', 'sub-command', 'subcommand', 'skill', 'sub-skill', 'mode', 'name');
    const descIdx = idxOf('description', 'what it does', 'purpose', 'does');
    if (cmdIdx === -1 || descIdx === -1) continue;

    const catIdx = idxOf('category', 'group', 'phase', 'stage', 'kind');
    const refIdx = idxOf('reference', 'ref', 'file', 'playbook', 'docs');

    for (const row of table.rows) {
      const rawCmd = row[cmdIdx] ?? '';
      // Prefer the backticked token; the cell often reads `polish [target]`.
      const token = (codeTokens(rawCmd)[0] ?? stripInline(rawCmd)).trim();
      const name = token.split(/\s+/)[0].replace(/^\//, '').trim();
      if (!name || name.length > 60 || /^[-–—]$/.test(name)) continue;

      const argHint = token.slice(name.length).trim();
      const refCell = refIdx === -1 ? '' : row[refIdx] ?? '';
      const refs = [...linkTargets(refCell), ...linkTargets(rawCmd)]
        .filter((t) => t.endsWith('.md'));

      upsert(name, {
        summary: stripInline(row[descIdx] ?? ''),
        category: catIdx === -1 ? '' : stripInline(row[catIdx] ?? ''),
        argHint,
        files: refs,
        sources: ['command-table'],
      });
    }
  }

  // --- signal 2: reference files on disk
  for (const dirName of REFERENCE_DIRS) {
    const dir = path.join(skillDir, dirName);
    if (!isDir(dir)) continue;
    for (const entry of listDir(dir)) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const base = entry.name.replace(/\.md$/, '');
      // `audit.native.md` is a platform variant of `audit`, not its own mode.
      const [name, ...variant] = base.split('.');
      if (!name) continue;

      const text = readText(path.join(dir, entry.name)) ?? '';
      const rel = `${dirName}/${entry.name}`;

      if (variant.length) {
        const host = byName.get(name.toLowerCase());
        if (host) {
          host.variants = [...new Set([...(host.variants ?? []), variant.join('.')])];
          host.files = [...new Set([...(host.files ?? []), rel])];
          continue;
        }
      }

      const existing = byName.get(name.toLowerCase());
      upsert(name, {
        summary: existing?.summary || leadParagraph(text, 200),
        headline: firstHeading(text),
        files: [...new Set([...(existing?.files ?? []), rel])],
        lines: text.split('\n').length,
        outline: outline(text).filter((h) => h.level <= 2).map((h) => h.title).slice(0, 8),
        sources: ['reference-file'],
        _text: text,
      });
    }
  }

  const subSkills = [...byName.values()];

  // --- edges: which mode points at which other mode
  const names = new Set(subSkills.map((s) => s.name.toLowerCase()));
  for (const sub of subSkills) {
    const text = sub._text ?? '';
    const related = new Set();
    for (const target of linkTargets(text)) {
      const base = path.basename(target).replace(/\.md$/, '').split('.')[0].toLowerCase();
      if (names.has(base) && base !== sub.name.toLowerCase()) related.add(base);
    }
    for (const token of codeTokens(text)) {
      const cand = token.replace(/^\//, '').split(/\s+/)[0].toLowerCase();
      if (names.has(cand) && cand !== sub.name.toLowerCase()) related.add(cand);
    }
    sub.related = [...related].sort();
    delete sub._text;
  }

  // A mode the author documented as a command is a different thing from a reference
  // doc that merely happens to live in the same folder (`schemas.md`, `routing.md`).
  // Both are worth listing; conflating them would make every skill look like it has
  // sub-commands it does not have.
  for (const sub of subSkills) {
    sub.kind = sub.sources.includes('command-table') ? 'command' : 'reference';
    sub.orphan = sub.kind === 'command' && !(sub.files ?? []).length;
  }

  const hintOrder = phaseGroupsFromHint(frontmatter['argument-hint']).flat();
  subSkills.sort((a, b) => {
    const ia = hintOrder.indexOf(a.name.toLowerCase());
    const ib = hintOrder.indexOf(b.name.toLowerCase());
    if (ia !== ib) return (ia === -1 ? 1e6 : ia) - (ib === -1 ? 1e6 : ib);
    return a.name.localeCompare(b.name);
  });

  return subSkills;
}

/**
 * `argument-hint` is the most underrated piece of metadata in a skill: authors write
 * it for autocomplete, but the way they write it encodes phase order.
 * "[shape · audit|critique · animate|…|typeset · harden|polish] [target]"
 * → middot separates ordered phases, pipe separates interchangeable options.
 */
export function phaseGroupsFromHint(hint) {
  if (typeof hint !== 'string' || !hint.trim()) return [];
  const inner = (hint.match(/\[([^\]]*)\]/g) ?? [])
    .map((s) => s.slice(1, -1))
    .filter((s) => /[·|]/.test(s))
    .sort((a, b) => b.length - a.length)[0];
  if (!inner) return [];
  if (!inner.includes('·')) return [];

  return inner
    .split('·')
    .map((group) => group.split('|').map((t) => t.trim().toLowerCase()).filter(Boolean))
    .filter((g) => g.length);
}

/* -------------------------------------------------------------------- skills */

function readSkill(skillDir, origin) {
  const skillFile = path.join(skillDir, 'SKILL.md');
  const raw = readText(skillFile);
  if (raw === null) return null;

  const { frontmatter, body, hasFrontmatter } = splitFrontmatter(raw);
  const dirName = path.basename(skillDir);
  const name = String(frontmatter.name || dirName);

  const subSkills = collectSubSkills(skillDir, body, frontmatter);
  const phaseGroups = phaseGroupsFromHint(frontmatter['argument-hint']);

  const asList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(/[\s,]+/).filter(Boolean) : []);

  const id = origin.kind === 'plugin' ? `${origin.plugin}:${name}` : name;
  const invocation = origin.kind === 'plugin' ? `/${origin.plugin}:${name}` : `/${name}`;

  const extras = [];
  for (const dirName2 of ['scripts', 'assets', 'agents', 'evals', 'templates']) {
    const p = path.join(skillDir, dirName2);
    if (isDir(p)) extras.push({ dir: dirName2, files: listDir(p).filter((e) => e.isFile()).length });
  }

  return {
    id,
    name,
    dirName,
    invocation,
    path: skillDir,
    origin,
    description: String(frontmatter.description ?? ''),
    whenToUse: String(frontmatter.when_to_use ?? frontmatter.whenToUse ?? ''),
    argumentHint: String(frontmatter['argument-hint'] ?? ''),
    version: frontmatter.version == null ? '' : String(frontmatter.version),
    license: frontmatter.license == null ? '' : String(frontmatter.license),
    model: frontmatter.model == null ? '' : String(frontmatter.model),
    effort: frontmatter.effort == null ? '' : String(frontmatter.effort),
    context: frontmatter.context == null ? '' : String(frontmatter.context),
    agent: frontmatter.agent == null ? '' : String(frontmatter.agent),
    userInvocable: frontmatter['user-invocable'] !== false,
    modelInvocable: frontmatter['disable-model-invocation'] !== true,
    allowedTools: asList(frontmatter['allowed-tools']),
    disallowedTools: asList(frontmatter['disallowed-tools']),
    paths: asList(frontmatter.paths),
    frontmatterKeys: Object.keys(frontmatter),
    hasFrontmatter,
    bodyLines: body.split('\n').length,
    outline: outline(body).filter((h) => h.level <= 2).map((h) => h.title).slice(0, 12),
    subSkills,
    phaseGroups,
    extras,
    modifiedAt: modifiedIso(skillFile),
    modifiedDays: ageInDays(skillFile),
    hash: sha1(raw + subSkills.map((s) => s.name).join(',')),
  };
}

/** A skills root can hold skills directly, or hold containers of skills (e.g. `synced/`). */
function harvestSkillsRoot(root, makeOrigin, depth = 0) {
  const found = [];
  if (!isDir(root)) return found;

  for (const entry of listDir(root)) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
    const dir = path.join(root, entry.name);

    if (isFile(path.join(dir, 'SKILL.md'))) {
      const skill = readSkill(dir, makeOrigin(dir, entry.name));
      if (skill) found.push(skill);
      continue;
    }
    // No SKILL.md here — a grouping folder. Recurse one level.
    if (depth < 1) found.push(...harvestSkillsRoot(dir, makeOrigin, depth + 1));
  }
  return found;
}

/* ------------------------------------------------------------------- plugins */

/**
 * The authoritative plugin inventory, including each plugin's enabled state — which
 * the filesystem alone cannot tell you.
 *
 * On Windows `claude` is a `.cmd` shim, and CreateProcess cannot launch a batch file
 * directly, so a plain execFileSync fails with ENOENT and the whole scan silently
 * degrades to reading the cache directory (where disabled plugins look enabled and
 * removed ones may still linger). Hence the shell fallback.
 */
function pluginsFromCli() {
  // The shell attempt passes one command string rather than argv — Node 22 warns
  // (DEP0190) when args are combined with shell:true, since it concatenates instead
  // of escaping them.
  const attempts = process.platform === 'win32'
    ? [{ shell: true }, { shell: false }]
    : [{ shell: false }, { shell: true }];

  for (const { shell } of attempts) {
    try {
      const out = shell
        ? execSync('claude plugin list --json', {
          encoding: 'utf8', timeout: 25_000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
        })
        : execFileSync('claude', ['plugin', 'list', '--json'], {
          encoding: 'utf8', timeout: 25_000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
        });
      // With shell:true a wrapper may prepend noise; take the JSON array itself.
      const start = out.indexOf('[');
      const end = out.lastIndexOf(']');
      if (start === -1 || end <= start) continue;
      const parsed = JSON.parse(out.slice(start, end + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch { /* try the next invocation style */ }
  }

  warn('`claude plugin list --json` war nicht erreichbar — die Plugin-Liste stammt aus dem Cache-Verzeichnis und kann veraltet sein; ob ein Plugin aktiviert ist, lässt sich so nicht feststellen.');
  return null;
}

/** Fallback for when the CLI is unavailable: walk the marketplace cache directly. */
function pluginsFromCache(claudeHome) {
  const cache = path.join(claudeHome, 'plugins', 'cache');
  const out = [];
  for (const mp of listDir(cache)) {
    if (!mp.isDirectory()) continue;
    for (const plug of listDir(path.join(cache, mp.name))) {
      if (!plug.isDirectory()) continue;
      const versions = listDir(path.join(cache, mp.name, plug.name))
        .filter((v) => v.isDirectory())
        .map((v) => v.name)
        .sort();
      const version = versions.at(-1);
      if (!version) continue;
      out.push({
        id: `${plug.name}@${mp.name}`,
        version,
        scope: 'user',
        enabled: null,
        installPath: path.join(cache, mp.name, plug.name, version),
      });
    }
  }
  return out;
}

function pluginSkillDirs(installPath) {
  const manifestPath = path.join(installPath, '.claude-plugin', 'plugin.json');
  let manifest = {};
  try { manifest = JSON.parse(readText(manifestPath) ?? '{}'); } catch { manifest = {}; }

  const declared = manifest.skills ?? './skills/';
  const dirs = (Array.isArray(declared) ? declared : [declared])
    .filter((d) => typeof d === 'string')
    .map((d) => path.resolve(installPath, d));

  return { manifest, dirs: dirs.filter(isDir) };
}

/* ---------------------------------------------------------------------- main */

export function scan({ cwd = process.cwd(), home = os.homedir() } = {}) {
  warnings.length = 0;
  const skills = [];
  const seen = new Set();
  const roots = [];

  // Keyed on the resolved path, not on how we got there: a user skills dir that is
  // also an ancestor's project dir is one skill, not two. A genuine project skill
  // that shadows a personal one has a different path, so both survive — and the
  // name collision is then reported by the health pass, which is the useful outcome.
  const push = (list) => {
    for (const s of list) {
      let key;
      try { key = fs.realpathSync(s.path); } catch { key = path.resolve(s.path); }
      if (seen.has(key)) continue;
      seen.add(key);
      skills.push(s);
    }
  };

  // HOME and os.homedir() can disagree (sudo, launchd, some CI images), so both are
  // tried — but nothing beyond them: guessing at /root would make one user's atlas
  // list another user's skills.
  const homeCandidates = [...new Set([home, process.env.HOME, os.homedir()].filter(Boolean))];
  const claudeHomes = homeCandidates.map((h) => path.join(h, '.claude')).filter(isDir);
  if (!claudeHomes.length) warn('Kein ~/.claude-Verzeichnis gefunden — es wurden nur Projekt-Skills gescannt.');

  // 1) personal skills (and skills-dir plugins, which live in the same place)
  for (const claudeHome of claudeHomes) {
    const root = path.join(claudeHome, 'skills');
    if (!isDir(root)) continue;
    roots.push({ kind: 'user', path: root });
    push(harvestSkillsRoot(root, (dir) => ({
      kind: isFile(path.join(dir, '.claude-plugin', 'plugin.json')) ? 'skills-dir-plugin' : 'user',
      label: isFile(path.join(dir, '.claude-plugin', 'plugin.json')) ? 'skills-dir' : 'persönlich',
      root,
    })));
  }

  // 2) project skills — this repo, plus any ancestor that has a .claude/skills
  const projectRoots = [];
  let dir = path.resolve(cwd);
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, '.claude', 'skills');
    if (isDir(candidate)) projectRoots.push(candidate);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const root of projectRoots) {
    roots.push({ kind: 'project', path: root });
    push(harvestSkillsRoot(root, () => ({ kind: 'project', label: 'Projekt', root })));
  }

  // 3) nested project skills (apps/web/.claude/skills → `/apps/web:deploy`)
  for (const nested of findNestedSkillRoots(cwd)) {
    if (projectRoots.includes(nested)) continue;
    const rel = path.relative(cwd, path.dirname(path.dirname(nested))) || '.';
    roots.push({ kind: 'nested', path: nested });
    push(harvestSkillsRoot(nested, () => ({ kind: 'nested', label: `verschachtelt: ${rel}`, prefix: rel, root: nested })));
  }

  // 4) plugin skills
  let plugins = pluginsFromCli();
  if (plugins === null) plugins = claudeHomes.flatMap((h) => pluginsFromCache(h));

  const pluginInfos = [];
  for (const plugin of plugins) {
    const installPath = plugin.installPath;
    if (!installPath || !isDir(installPath)) {
      warn(`Plugin ${plugin.id ?? '?'} ist installiert, aber ${installPath ?? 'sein Pfad'} existiert nicht.`);
      continue;
    }
    const [pluginName, marketplace = ''] = String(plugin.id ?? path.basename(installPath)).split('@');
    const { manifest, dirs } = pluginSkillDirs(installPath);

    const info = {
      id: plugin.id,
      name: pluginName,
      marketplace,
      version: plugin.version ?? manifest.version ?? '',
      scope: plugin.scope ?? '',
      enabled: plugin.enabled ?? null,
      description: manifest.description ?? '',
      homepage: manifest.homepage ?? '',
      repository: typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url ?? '',
      author: manifest.author?.name ?? (typeof manifest.author === 'string' ? manifest.author : ''),
      installPath,
      skillCount: 0,
    };

    const origin = {
      kind: 'plugin',
      label: `Plugin ${pluginName}`,
      plugin: pluginName,
      marketplace,
      version: info.version,
      enabled: info.enabled,
      homepage: info.homepage,
      repository: info.repository,
    };

    const before = skills.length;
    for (const skillsDir of dirs) {
      roots.push({ kind: 'plugin', path: skillsDir, plugin: pluginName });
      if (isFile(path.join(skillsDir, 'SKILL.md'))) {
        const one = readSkill(skillsDir, origin);
        if (one) push([one]);
      } else {
        push(harvestSkillsRoot(skillsDir, () => origin));
      }
    }
    // A single-skill plugin may keep SKILL.md at its root instead.
    if (skills.length === before && isFile(path.join(installPath, 'SKILL.md'))) {
      const one = readSkill(installPath, origin);
      if (one) push([one]);
    }
    info.skillCount = skills.length - before;
    pluginInfos.push(info);
  }

  // 5) legacy flat commands
  for (const base of [...claudeHomes, path.join(cwd, '.claude')]) {
    const cmdDir = path.join(base, 'commands');
    if (!isDir(cmdDir)) continue;
    for (const entry of listDir(cmdDir)) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const raw = readText(path.join(cmdDir, entry.name)) ?? '';
      const { frontmatter, body } = splitFrontmatter(raw);
      const name = String(frontmatter.name || entry.name.replace(/\.md$/, ''));
      const key = `legacy|${path.join(cmdDir, entry.name)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      skills.push({
        id: `legacy:${name}`, name, dirName: name, invocation: `/${name}`,
        path: path.join(cmdDir, entry.name),
        origin: { kind: 'legacy', label: 'legacy command' },
        description: String(frontmatter.description ?? leadParagraph(body, 200)),
        whenToUse: '', argumentHint: String(frontmatter['argument-hint'] ?? ''),
        version: '', license: '', model: '', effort: '', context: '', agent: '',
        userInvocable: true, modelInvocable: frontmatter['disable-model-invocation'] !== true,
        allowedTools: [], disallowedTools: [], paths: [],
        frontmatterKeys: Object.keys(frontmatter), hasFrontmatter: Boolean(Object.keys(frontmatter).length),
        bodyLines: body.split('\n').length,
        outline: outline(body).filter((h) => h.level <= 2).map((h) => h.title).slice(0, 12),
        subSkills: [], phaseGroups: [], extras: [],
        hash: sha1(raw),
      });
    }
  }

  skills.sort((a, b) => a.name.localeCompare(b.name));
  return { skills, plugins: pluginInfos, roots, claudeHomes, warnings: [...warnings] };
}

/** Bounded walk for `<subdir>/.claude/skills` — deep enough for a monorepo, cheap enough for a hook. */
function findNestedSkillRoots(cwd, maxDepth = 4) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    for (const entry of listDir(dir)) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
      if (entry.name === '.claude') {
        const skillsDir = path.join(dir, '.claude', 'skills');
        if (isDir(skillsDir)) out.push(skillsDir);
        continue;
      }
      if (entry.name.startsWith('.')) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(path.resolve(cwd), 0);
  return out.filter((p) => path.resolve(p) !== path.resolve(cwd, '.claude', 'skills'));
}
