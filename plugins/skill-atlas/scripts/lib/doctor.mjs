/**
 * Health checks — "ist der Skill wirklich einsatzbereit?"
 *
 * A skill can be installed and still never fire. The failure modes are boringly
 * consistent and all of them are detectable from disk:
 *
 *   - it has no description, so the model never has a reason to pick it;
 *   - its plugin is disabled;
 *   - another skill claims the same invocation name and wins on precedence;
 *   - it ships Python scripts and the machine has no python3, or no numpy, or no
 *     `pip install -r requirements.txt` was ever run — the skill loads, tries to
 *     run its script, fails, and the model quietly works around it;
 *   - its command table points at reference files that do not exist.
 *
 * Environment probing is batched: every interpreter, binary and Python module that
 * any skill needs is resolved in a handful of subprocess calls, not one per skill.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const listDir = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => fs.existsSync(p);

/** Modules that ship with CPython — never flag these as missing dependencies. */
const STDLIB_FALLBACK = new Set(`abc argparse array ast asyncio base64 bisect builtins bz2 calendar cmath codecs
collections colorsys concurrent configparser contextlib copy csv ctypes datetime decimal difflib dis email enum
errno fileinput fnmatch fractions ftplib functools gc getpass gettext glob gzip hashlib heapq hmac html http
importlib inspect io ipaddress itertools json keyword linecache locale logging lzma math mimetypes mmap
multiprocessing numbers operator os pathlib pickle pkgutil platform plistlib pprint queue random re shlex shutil
signal site smtplib socket sqlite3 ssl stat statistics string stringprep struct subprocess sys tarfile tempfile
textwrap threading time timeit tkinter token tokenize traceback types typing unicodedata unittest urllib uuid
venv warnings wave weakref webbrowser xml xmlrpc zipfile zipimport zlib zoneinfo`.split(/\s+/).filter(Boolean));

/** Binaries so ubiquitous that flagging them would be noise. */
const ASSUMED_BINARIES = new Set([
  'echo', 'cd', 'ls', 'cat', 'grep', 'sed', 'awk', 'head', 'tail', 'sort', 'uniq', 'wc', 'cut', 'tr',
  'mkdir', 'rm', 'cp', 'mv', 'find', 'test', 'true', 'false', 'printf', 'date', 'pwd', 'env', 'which',
  'bash', 'sh', 'true',
]);

const IMPORT_RE = /^\s*(?:import\s+([A-Za-z0-9_.]+)|from\s+([A-Za-z0-9_.]+)\s+import)/gm;
const REQ_LINE_RE = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:[<>=!~[;].*)?$/;

/* Distribution name → import name, for the cases where they differ. Only the ones
   that actually show up in skills; anything unknown is checked under its own name. */
const DIST_TO_MODULE = {
  'pillow': 'PIL', 'beautifulsoup4': 'bs4', 'pyyaml': 'yaml', 'python-docx': 'docx',
  'python-pptx': 'pptx', 'opencv-python': 'cv2', 'scikit-learn': 'sklearn', 'pymupdf': 'fitz',
  'pypdf2': 'PyPDF2', 'msoffcrypto-tool': 'msoffcrypto', 'python-dateutil': 'dateutil',
  'attrs': 'attr', 'protobuf': 'google.protobuf', 'markdown-it-py': 'markdown_it',
};

function walkFiles(dir, exts, out = [], depth = 0) {
  if (depth > 3) return out;
  for (const entry of listDir(dir)) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '__pycache__') continue;
      walkFiles(p, exts, out, depth + 1);
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(p);
    }
  }
  return out;
}

/** What does this skill need from the machine in order to actually run? */
export function collectRequirements(skill) {
  const dir = skill.origin.kind === 'legacy' ? path.dirname(skill.path) : skill.path;
  const req = {
    interpreters: new Set(),
    binaries: new Set(),
    pythonModules: new Set(),
    manifests: [],
    scriptCounts: {},
    nodeDepsDeclared: false,
    nodeModulesPresent: exists(path.join(dir, 'node_modules')),
    missingFiles: [],
  };

  const py = walkFiles(path.join(dir, 'scripts'), ['.py']).concat(walkFiles(dir, ['.py'], [], 2));
  const js = walkFiles(path.join(dir, 'scripts'), ['.mjs', '.cjs', '.js']);
  const sh = walkFiles(path.join(dir, 'scripts'), ['.sh', '.bash']);
  const uniquePy = [...new Set(py)];

  req.scriptCounts = { python: uniquePy.length, node: js.length, shell: sh.length };
  if (uniquePy.length) req.interpreters.add('python3');
  if (js.length) req.interpreters.add('node');

  // Python puts a script's own directory on sys.path, so a sibling module or package
  // resolves without being installed. Missing that is how a checker ends up telling
  // you to `pip install office helpers validators` — folders that are right there.
  const localNames = new Set();
  const dirsOfInterest = new Set(uniquePy.map((p) => path.dirname(p)));
  dirsOfInterest.add(dir);
  dirsOfInterest.add(path.join(dir, 'scripts'));
  for (const d of dirsOfInterest) {
    for (const entry of listDir(d)) {
      if (entry.isDirectory()) localNames.add(entry.name);
      else if (entry.name.endsWith('.py')) localNames.add(entry.name.slice(0, -3));
    }
  }

  for (const file of uniquePy.slice(0, 60)) {
    const text = readText(file) ?? '';
    for (const m of text.matchAll(IMPORT_RE)) {
      const raw = (m[1] || m[2] || '').split('.')[0];
      if (!raw || raw.startsWith('_')) continue;
      if (STDLIB_FALLBACK.has(raw)) continue;
      if (localNames.has(raw)) continue;
      req.pythonModules.add(raw);
    }
  }

  for (const manifest of ['requirements.txt', 'pyproject.toml', 'package.json', 'Pipfile', 'environment.yml']) {
    const p = path.join(dir, manifest);
    if (!exists(p)) continue;
    req.manifests.push(manifest);
    const text = readText(p) ?? '';
    if (manifest === 'requirements.txt') {
      for (const line of text.split('\n')) {
        if (!line.trim() || line.trim().startsWith('#') || line.trim().startsWith('-')) continue;
        const m = line.match(REQ_LINE_RE);
        if (!m) continue;
        const dist = m[1].toLowerCase();
        req.pythonModules.add(DIST_TO_MODULE[dist] ?? dist.replace(/-/g, '_'));
      }
    }
    if (manifest === 'package.json') {
      try {
        const pkg = JSON.parse(text);
        const deps = { ...(pkg.dependencies ?? {}) };
        if (Object.keys(deps).length) req.nodeDepsDeclared = true;
      } catch { /* a malformed package.json is its own finding below */ }
    }
    if (manifest === 'pyproject.toml') {
      for (const m of text.matchAll(/^\s*"?([A-Za-z0-9][A-Za-z0-9._-]*)"?\s*[>=<~]/gm)) {
        const dist = m[1].toLowerCase();
        if (['python', 'requires-python'].includes(dist)) continue;
        req.pythonModules.add(DIST_TO_MODULE[dist] ?? dist.replace(/-/g, '_'));
      }
    }
  }

  // Binaries the skill pre-authorises or calls inline are binaries it expects to exist.
  const body = readText(path.join(dir, 'SKILL.md')) ?? readText(skill.path) ?? '';
  const candidates = new Set();
  for (const tool of skill.allowedTools ?? []) {
    const m = String(tool).match(/^Bash\(([^\s)*]+)/);
    if (m) candidates.add(m[1]);
  }
  for (const m of body.matchAll(/!`([^`]+)`/g)) candidates.add(m[1].trim().split(/\s+/)[0]);
  for (const m of body.matchAll(/\b(npx|uvx|uv|pipx)\s+([A-Za-z0-9@/._-]+)/g)) candidates.add(m[1]);
  for (const bin of candidates) {
    const clean = bin.replace(/^["']|["']$/g, '');
    if (!clean || ASSUMED_BINARIES.has(clean) || clean.includes('/') || clean.includes('$')) continue;
    if (/^[a-zA-Z][a-zA-Z0-9_.-]{0,30}$/.test(clean)) req.binaries.add(clean);
  }

  // Files the skill points at but that are not there.
  for (const sub of skill.subSkills ?? []) {
    for (const rel of sub.files ?? []) {
      const target = path.resolve(dir, rel.replace(/^\.\//, ''));
      if (!exists(target)) req.missingFiles.push(rel);
    }
  }

  return req;
}

/**
 * Resolve a command against PATH without shelling out.
 *
 * Using `sh -c "command -v x"` would make every check depend on a POSIX shell being
 * present, which on Windows it often is not — and a failing probe there would report
 * every dependency as missing. Reading PATH directly also yields the resolved path,
 * which the executability check below needs.
 */
const dirListings = new Map();

/** Case-insensitive name → real name, one readdir per PATH entry. */
function namesIn(dir) {
  if (!dirListings.has(dir)) {
    const names = new Map();
    try { for (const entry of fs.readdirSync(dir)) names.set(entry.toLowerCase(), entry); } catch { /* unreadable */ }
    dirListings.set(dir, names);
  }
  return dirListings.get(dir);
}

function whichSync(bin) {
  const isWin = process.platform === 'win32';
  if (bin.includes('/') || bin.includes('\\')) {
    return exists(bin) ? { path: path.resolve(bin), unstattable: false } : null;
  }

  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const exts = isWin
    ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];

  for (const raw of dirs) {
    const dir = raw.replace(/^"|"$/g, '');
    const listing = namesIn(dir);
    for (const ext of exts) {
      const name = bin + ext;
      if (!listing.has(name.toLowerCase())) continue;
      const candidate = path.join(dir, listing.get(name.toLowerCase()));
      try {
        if (fs.statSync(candidate).isFile()) return { path: candidate, unstattable: false };
      } catch {
        // Windows App Execution Aliases are reparse points whose target cannot be
        // resolved outside the app container, so statSync throws on them. The
        // directory entry exists all the same — reporting "not in PATH" here would be
        // the exact opposite of the truth, and would send someone off to fix their
        // PATH when the real problem is the alias.
        return { path: candidate, unstattable: true };
      }
    }
  }
  return null;
}

/**
 * Does it actually run? On Windows, `python3` and `python` are usually App Execution
 * Aliases: zero-byte stubs under WindowsApps that resolve on PATH, satisfy any
 * presence check, and then exit with code 49 while opening the Microsoft Store. A
 * skill depending on them looks perfectly installed and fails on every invocation —
 * exactly the silent failure this tool exists to find. So presence is never enough
 * for an interpreter; it has to be executed.
 */
function probeExecutable(exe, args = ['--version']) {
  const found = whichSync(exe);
  if (!found) return { state: 'missing', path: null, version: '' };
  const resolved = found.path;

  let size = null;
  try { size = fs.statSync(resolved).size; } catch { /* an alias; see whichSync */ }
  // Either shape of the Windows alias: a zero-byte stub, or an unstattable reparse point.
  const storeStub = (size === 0 || found.unstattable) && /WindowsApps/i.test(resolved);

  try {
    const out = execFileSync(resolved, args, {
      encoding: 'utf8', timeout: 12_000, stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const version = String(out).trim().split('\n')[0];
    if (!version) {
      return {
        state: 'broken',
        path: resolved,
        version: '',
        reason: storeStub ? 'Microsoft-Store-Platzhalter, kein echter Interpreter' : 'liefert keine Versionsausgabe',
        storeStub,
      };
    }
    return { state: 'ok', path: resolved, version, storeStub: false };
  } catch (err) {
    const code = err?.status ?? err?.code ?? '?';
    return {
      state: 'broken',
      path: resolved,
      version: '',
      reason: storeStub
        ? 'Microsoft-Store-Platzhalter, kein echter Interpreter'
        : `Aufruf endete mit Exit-Code ${code}`,
      storeStub,
    };
  }
}

/** One batched probe of the machine for everything every skill asked about. */
export function resolveEnvironment(allRequirements) {
  const interpreters = new Set();
  const binaries = new Set();
  const modules = new Set();
  for (const r of allRequirements) {
    for (const i of r.interpreters) interpreters.add(i);
    for (const b of r.binaries) binaries.add(b);
    for (const m of r.pythonModules) modules.add(m);
  }

  const env = { binaries: {}, interpreters: {}, modules: {}, pythonExe: null, probeFailed: false, notes: [] };

  // Interpreters are executed; everything else is only located, because running an
  // arbitrary binary from a skill manifest just to see whether it works is not a
  // trade worth making.
  for (const name of ['python3', 'python', 'node']) {
    env.interpreters[name] = probeExecutable(name);
    env.binaries[name] = env.interpreters[name].state === 'ok';
  }
  for (const bin of binaries) {
    if (env.binaries[bin] !== undefined) continue;
    const found = whichSync(bin);
    let stub = false;
    if (found) {
      let size = null;
      try { size = fs.statSync(found.path).size; } catch { /* an alias */ }
      stub = (size === 0 || found.unstattable) && /WindowsApps/i.test(found.path);
    }
    env.binaries[bin] = Boolean(found) && !stub;
    if (stub) env.notes.push(`${bin} ist nur ein Microsoft-Store-Platzhalter.`);
  }

  const usable = ['python3', 'python'].find((n) => env.interpreters[n].state === 'ok');
  env.pythonExe = usable ? env.interpreters[usable].path : null;
  env.pythonName = usable ?? null;

  if (modules.size && env.pythonExe) {
    const wanted = [...modules];
    const probe = `
import importlib.util, json, sys
names = json.loads(sys.argv[1])
try:
    std = set(sys.stdlib_module_names)
except AttributeError:
    std = set()
out = {}
for n in names:
    if n in std:
        out[n] = "stdlib"
        continue
    try:
        out[n] = "ok" if importlib.util.find_spec(n) is not None else "missing"
    except Exception:
        out[n] = "missing"
print(json.dumps(out))
`;
    try {
      const raw = execFileSync(env.pythonExe, ['-c', probe, JSON.stringify(wanted)], {
        encoding: 'utf8', timeout: 25_000, stdio: ['ignore', 'pipe', 'ignore'],
      });
      env.modules = JSON.parse(raw);
    } catch {
      env.probeFailed = true;
      env.notes.push('Python-Module konnten nicht geprüft werden.');
    }
  }

  return env;
}

/* -------------------------------------------------------------------- verdict */

const F = (level, code, message, fix) => ({ level, code, message, fix: fix ?? '' });

export function diagnose(skill, req, env, index) {
  const findings = [];

  // --- will the runtime even see it, and will the model ever choose it?
  if (!skill.hasFrontmatter) {
    findings.push(F('error', 'no-frontmatter',
      'SKILL.md hat keinen YAML-Frontmatter-Block. Ohne ihn wird der Skill nicht als Skill registriert.',
      'Am Dateianfang einen Block --- name: … / description: … --- ergänzen.'));
  }
  if (!skill.description.trim()) {
    findings.push(F('error', 'no-description',
      'Keine description im Frontmatter. Das ist der häufigste Grund, warum ein installierter Skill nie benutzt wird: Claude entscheidet allein anhand der description, ob ein Skill relevant ist.',
      'description ergänzen und darin ausdrücklich schreiben, WANN der Skill greifen soll.'));
  } else if (skill.description.length > 1400) {
    findings.push(F('warn', 'description-long',
      `description ist ${skill.description.length} Zeichen lang; oberhalb von ca. 1.500 Zeichen (description + when_to_use) wird sie abgeschnitten.`,
      'Kürzen oder Teile in when_to_use verschieben.'));
  } else if (skill.description.length < 40) {
    findings.push(F('warn', 'description-short',
      'description ist sehr kurz — Claude hat damit kaum Anhaltspunkte, wann der Skill passt.',
      'Konkrete Auslöser nennen ("Nutze dies, wenn …").'));
  }

  if (skill.origin.enabled === false) {
    findings.push(F('error', 'plugin-disabled',
      `Das Plugin ${skill.origin.plugin} ist deaktiviert — der Skill ist installiert, aber nicht geladen.`,
      `claude plugin enable ${skill.origin.plugin}`));
  }
  if (!skill.userInvocable && !skill.modelInvocable) {
    findings.push(F('error', 'unreachable',
      'user-invocable: false und disable-model-invocation: true — der Skill kann von niemandem aufgerufen werden.',
      'Eine der beiden Angaben entfernen.'));
  }

  const twins = (index.byName.get(skill.name.toLowerCase()) ?? []).filter((s) => s.path !== skill.path);
  if (twins.length) {
    // Whether a duplicate matters depends entirely on whether the copies differ. Two
    // byte-identical copies are noise; two divergent copies mean one set of
    // instructions is silently dead, and that is worth interrupting someone for.
    const identical = twins.every((t) => t.hash === skill.hash);
    const sizes = [skill, ...twins].map((s) => `${s.origin.label ?? s.origin.kind}: ${s.bodyLines} Zeilen`).join(', ');

    // Precedence per the Claude Code docs: enterprise → personal → project → plugin.
    // Naming the winner is the whole point of this finding — get it backwards and
    // someone deletes the copy that was actually in use.
    const RANK = { enterprise: 0, user: 1, 'skills-dir-plugin': 1, project: 2, nested: 2, plugin: 3, legacy: 4 };
    const rankOf = (s) => RANK[s.origin.kind] ?? 5;
    const winner = [skill, ...twins].sort((a, b) => rankOf(a) - rankOf(b))[0];
    const winnerLabel = winner.origin.label ?? winner.origin.kind;
    const wins = winner.path === skill.path;
    findings.push(identical
      ? F('info', 'name-collision-identical',
        `Der Name “${skill.name}” wird ${twins.length + 1}× vergeben (${sizes}), die Kopien sind aber inhaltlich identisch. Es greift die Fassung “${winnerLabel}”; sachlich ändert das nichts.`,
        'Kann so bleiben. Aufräumen nur, wenn du die Dopplung nicht willst.')
      : F('warn', 'name-collision-divergent',
        `Der Name “${skill.name}” wird ${twins.length + 1}× vergeben und die Fassungen unterscheiden sich (${sizes}). `
        + `Wirksam ist “${winnerLabel}”${wins ? ' — also diese hier' : ''}; die Reihenfolge ist Enterprise → persönlich → Projekt → Plugin. `
        + 'Die übrigen Anleitungen sind wirkungslos, ohne dass irgendwo eine Warnung erscheint.',
        `Prüfen, ob “${winnerLabel}” wirklich die aktuelle Fassung ist. Wenn nicht, greift die falsche — dann die veraltete entfernen oder umbenennen. Nicht nach Länge entscheiden: die längere ist oft die ältere, aus der später Ballast entfernt wurde.`));
  }
  if (skill.name !== skill.dirName && skill.origin.kind !== 'legacy') {
    findings.push(F('info', 'name-mismatch',
      `Ordner heißt “${skill.dirName}”, der Skill aber “${skill.name}” — aufgerufen wird ${skill.invocation}.`));
  }

  // --- runtime dependencies: the "installed but silently unusable" class
  for (const interp of req.interpreters) {
    const isPy = interp === 'python3';
    const n = isPy ? req.scriptCounts.python : req.scriptCounts.node;
    const label = isPy ? 'Python' : 'Node';
    const probe = env.interpreters?.[interp] ?? { state: 'missing' };
    const alternative = isPy && env.pythonName && env.pythonName !== interp ? env.pythonName : null;

    if (probe.state === 'ok') continue;

    if (probe.state === 'broken') {
      findings.push(F('error', `broken-${interp}`,
        `${interp} liegt unter ${probe.path}, lässt sich aber nicht ausführen (${probe.reason}). `
        + `Der Skill bringt ${n} ${label}-Skript${n === 1 ? '' : 'e'} mit; sie brechen bei jedem Aufruf ab, ohne dass eine Fehlermeldung zu dir durchkommt.`
        + (probe.storeStub
          ? ' Das ist der App-Ausführungsalias von Windows: eine 0-Byte-Datei, die den Microsoft Store öffnet. Sie besteht jede Pfadprüfung und ist trotzdem kein Interpreter.'
          : '')
        + (alternative ? ` Ein funktionierendes ${alternative} ist vorhanden — die Skripte rufen aber ${interp} auf.` : ''),
        probe.storeStub
          ? 'Windows-Einstellungen → Apps → Erweiterte App-Einstellungen → App-Ausführungsaliase: den Eintrag für python3.exe abschalten, danach echtes Python von python.org installieren und die Konsole neu öffnen.'
          : `${label} neu installieren und die Konsole neu öffnen.`));
      continue;
    }

    findings.push(F('error', `missing-${interp}`,
      `${interp} ist nicht im PATH, der Skill bringt aber ${n} ${label}-Skript${n === 1 ? '' : 'e'} mit. Der Skill lädt, seine Skripte scheitern dann still.`
      + (alternative ? ` Ein funktionierendes ${alternative} ist vorhanden — die Skripte rufen aber ${interp} auf.` : ''),
      isPy ? 'Python 3 installieren und sicherstellen, dass python3 im PATH ist.' : 'Node.js installieren.'));
  }

  const missingModules = [...req.pythonModules].filter((m) => env.modules[m] === 'missing');
  if (missingModules.length && env.pythonExe) {
    findings.push(F('error', 'missing-python-modules',
      `Diese Python-Pakete fehlen: ${missingModules.join(', ')}. Genau daran scheitern Skills, die “installiert” aussehen: das Skript bricht beim Import ab.`,
      req.manifests.includes('requirements.txt')
        ? `pip install -r "${path.join(skill.path, 'requirements.txt')}"`
        : `pip install ${missingModules.join(' ')}`));
  }
  if (req.pythonModules.size && !env.pythonExe && !req.interpreters.has('python3')) {
    findings.push(F('warn', 'python-unverifiable',
      `Der Skill braucht die Python-Pakete ${[...req.pythonModules].slice(0, 6).join(', ')}, es gibt aber keinen lauffähigen Python-Interpreter zum Prüfen.`));
  }

  if (req.nodeDepsDeclared && !req.nodeModulesPresent) {
    findings.push(F('warn', 'node-deps-missing',
      'package.json deklariert Abhängigkeiten, es gibt aber kein node_modules im Skill-Ordner.',
      `cd "${skill.path}" && npm install`));
  }

  const missingBins = [...req.binaries].filter((b) => env.binaries[b] === false);
  if (missingBins.length) {
    findings.push(F('warn', 'missing-binaries',
      `Diese Programme ruft der Skill auf, sie sind aber nicht im PATH: ${missingBins.join(', ')}.`,
      'Fehlende Programme installieren oder den Skill anpassen.'));
  }

  // --- internal consistency
  if (req.missingFiles.length) {
    findings.push(F('warn', 'missing-reference-files',
      `Verwiesene Dateien existieren nicht: ${[...new Set(req.missingFiles)].slice(0, 6).join(', ')}.`,
      'Pfade in SKILL.md korrigieren oder Dateien nachliefern.'));
  }
  const orphans = (skill.subSkills ?? []).filter((s) => s.orphan).map((s) => s.name);
  if (orphans.length) {
    findings.push(F('info', 'orphan-commands',
      `In der Command-Tabelle dokumentiert, ohne eigene reference-Datei: ${orphans.slice(0, 8).join(', ')}.`));
  }
  if (skill.bodyLines < 5) {
    findings.push(F('warn', 'empty-body',
      'SKILL.md hat praktisch keinen Inhalt — außer der description gibt der Skill Claude keine Anleitung.'));
  } else if (skill.bodyLines > 600) {
    findings.push(F('info', 'large-body',
      `SKILL.md hat ${skill.bodyLines} Zeilen. Das landet vollständig im Kontext, sobald der Skill greift — Auslagern in reference-Dateien spart Tokens.`));
  }

  const rank = { error: 3, warn: 2, info: 1 };
  findings.sort((a, b) => rank[b.level] - rank[a.level]);
  const status = findings.some((f) => f.level === 'error') ? 'error'
    : findings.some((f) => f.level === 'warn') ? 'warn' : 'ok';

  return {
    status,
    findings,
    requirements: {
      interpreters: [...req.interpreters],
      pythonModules: [...req.pythonModules],
      binaries: [...req.binaries],
      manifests: req.manifests,
      scriptCounts: req.scriptCounts,
    },
  };
}

/** Run the whole health pass over an atlas, in place. */
export function runDoctor(atlas) {
  const byName = new Map();
  for (const s of atlas.skills) {
    const key = s.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(s);
  }

  const reqs = atlas.skills.map(collectRequirements);
  const env = resolveEnvironment(reqs);

  atlas.environment = {
    python: env.pythonExe,
    binaries: env.binaries,
    modules: env.modules,
    notes: env.notes,
  };

  atlas.skills.forEach((skill, i) => {
    skill.health = diagnose(skill, reqs[i], env, { byName });
  });

  const counts = { ok: 0, warn: 0, error: 0 };
  for (const s of atlas.skills) counts[s.health.status]++;
  atlas.healthSummary = counts;
  return atlas;
}
