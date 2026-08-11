#!/usr/bin/env node
/**
 * skill-atlas — build a browsable map of every skill Claude Code can see.
 *
 *   node scripts/atlas.mjs              scan + render (silent enough for a hook)
 *   node scripts/atlas.mjs --open       …and open it in the default browser
 *   node scripts/atlas.mjs --report     …and print a short summary to stdout
 *   node scripts/atlas.mjs --out <dir>  write somewhere other than ~/.claude/skill-atlas
 *
 * The scan is pure filesystem + `claude plugin list --json`: no network, no model
 * calls, so it is safe to run on every SessionStart. The optional AI enrichment
 * lives in a separate cached file that this script only ever reads.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import { scan } from './lib/scan.mjs';
import { categorise, deriveChains, applyEnrichment } from './lib/chains.mjs';
import { runDoctor } from './lib/doctor.mjs';
import { checkFreshness } from './lib/freshness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = { open: false, report: false, online: false, out: null, cwd: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--open') opts.open = true;
    else if (a === '--report') opts.report = true;
    else if (a === '--online') opts.online = true;
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--cwd') opts.cwd = argv[++i];
    else if (a === '--help' || a === '-h') opts.help = true;
  }
  return opts;
}

function defaultOutDir() {
  for (const home of [process.env.HOME, os.homedir()].filter(Boolean)) {
    if (fs.existsSync(path.join(home, '.claude'))) return path.join(home, '.claude', 'skill-atlas');
  }
  return path.join(os.homedir(), '.claude', 'skill-atlas');
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function openInBrowser(file) {
  const cmd = process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'cmd'
      : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', file] : [file];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch {
    return false;
  }
}

function build({ cwd, online }) {
  const result = scan({ cwd });

  for (const skill of result.skills) {
    const { category, confidence } = categorise(skill);
    skill.category = category;
    skill.categoryConfidence = confidence;
    skill.categorySource = 'heuristic';
  }

  const atlas = {
    generatedAt: new Date().toISOString(),
    generator: 'skill-atlas',
    cwd,
    skills: result.skills,
    plugins: result.plugins,
    roots: result.roots,
    chains: deriveChains(result.skills),
    warnings: result.warnings,
    enrichedAt: null,
  };
  runDoctor(atlas);
  atlas.freshness = checkFreshness(atlas, { claudeHomes: result.claudeHomes ?? [], online });
  return atlas;
}

/**
 * The payload for the AI pass: only skills whose content hash is not already
 * covered by the cached enrichment, and only the fields a summary needs. Keeping
 * it minimal is the whole point — re-running /skill-atlas after installing one
 * plugin should cost one small pass, not a full re-read of everything.
 */
function enrichInput(atlas, cached) {
  const have = new Map(Object.entries(cached?.skills ?? {}));
  const pending = atlas.skills.filter((s) => have.get(s.id)?.hash !== s.hash);

  return {
    note: 'Nur diese Skills brauchen eine Anreicherung. Alles andere ist bereits im Cache.',
    pending: pending.map((s) => ({
      id: s.id,
      name: s.name,
      hash: s.hash,
      heuristicCategory: s.category,
      description: s.description,
      whenToUse: s.whenToUse,
      argumentHint: s.argumentHint,
      outline: s.outline,
      subSkills: s.subSkills.map((x) => ({
        name: x.name, category: x.category, summary: x.summary, related: x.related,
      })),
    })),
    knownCategories: [...new Set(atlas.skills.map((s) => s.category))].sort(),
    existingChainIds: atlas.chains.map((c) => c.id),
    allSkills: atlas.skills.map((s) => ({
      id: s.id, name: s.name, category: s.category,
      subSkills: s.subSkills.map((x) => x.name),
    })),
  };
}

function report(atlas, files) {
  const lines = [];
  const nSub = atlas.skills.reduce((n, s) => n + s.subSkills.length, 0);
  lines.push(`skill-atlas: ${atlas.skills.length} Skills, ${nSub} Sub-Skills, ${atlas.chains.length} Ketten`);

  const byCat = new Map();
  for (const s of atlas.skills) byCat.set(s.category, (byCat.get(s.category) ?? 0) + 1);
  for (const [cat, n] of [...byCat].sort((a, b) => b[1] - a[1])) lines.push(`  ${String(n).padStart(3)}  ${cat}`);

  const withSubs = atlas.skills.filter((s) => s.subSkills.length).sort((a, b) => b.subSkills.length - a.subSkills.length);
  if (withSubs.length) {
    lines.push('  Skills mit Sub-Skills:');
    for (const s of withSubs.slice(0, 8)) lines.push(`    ${s.name} (${s.subSkills.length}): ${s.subSkills.slice(0, 8).map((x) => x.name).join(', ')}${s.subSkills.length > 8 ? ' …' : ''}`);
  }

  const h = atlas.healthSummary ?? { ok: 0, warn: 0, error: 0 };
  lines.push(`  Zustand: ${h.ok} einsatzbereit, ${h.warn} mit Hinweisen, ${h.error} mit Problemen`);
  for (const s of atlas.skills.filter((x) => x.health?.status === 'error')) {
    for (const f of s.health.findings.filter((f) => f.level === 'error')) {
      lines.push(`    ✗ ${s.name}: ${f.message}`);
      if (f.fix) lines.push(`      → ${f.fix}`);
    }
  }
  const f = atlas.freshness;
  if (f) {
    const parts = [];
    if (f.summary.current) parts.push(`${f.summary.current} aktuell`);
    if (f.summary.updates) parts.push(`${f.summary.updates} mit Update`);
    if (f.summary.unknown) parts.push(`${f.summary.unknown} ohne Versionsangabe`);
    lines.push(`  Aktualität der Plugins: ${parts.join(', ') || 'keine Plugins installiert'}`);

    for (const m of f.marketplaces) {
      const age = m.git?.lastFetchDays;
      const bits = [m.kind];
      if (m.git?.lastCommitAt) bits.push(`letzter Commit ${m.git.lastCommitAt.slice(0, 10)}`);
      if (age != null) bits.push(`zuletzt geholt vor ${age} Tag${age === 1 ? '' : 'en'}`);
      if (m.git?.behind === true) bits.push('HINTER origin');
      if (m.git?.behind === false) bits.push('auf origin-Stand');
      lines.push(`    ${m.name}: ${bits.join(' · ')}`);
    }
    for (const i of f.issues) lines.push(`    ${i.level === 'warn' ? '!' : '·'} ${i.message}${i.fix ? `\n      → ${i.fix}` : ''}`);
    if (!f.online) lines.push('    (ob die Klone hinter ihrem Remote liegen, sagt nur --online)');
  }

  for (const w of atlas.warnings) lines.push(`  ! ${w}`);
  lines.push(`  → ${files.html}`);
  return lines.join('\n');
}

/* ---------------------------------------------------------------------- main */

const opts = parseArgs(process.argv.slice(2));

if (opts.help) {
  process.stdout.write(`skill-atlas
  node scripts/atlas.mjs [--open] [--report] [--out <dir>] [--cwd <dir>]

  --open    Dashboard im Standardbrowser öffnen
  --report  Kurzzusammenfassung auf stdout
  --online  Marketplace-Klone zusätzlich gegen ihr Remote prüfen (braucht Netz)
  --out     Zielverzeichnis (Standard: ~/.claude/skill-atlas)
`);
  process.exit(0);
}

const outDir = path.resolve(opts.out ?? defaultOutDir());
fs.mkdirSync(outDir, { recursive: true });

const files = {
  json: path.join(outDir, 'atlas.json'),
  html: path.join(outDir, 'atlas.html'),
  enrich: path.join(outDir, 'atlas.enrich.json'),
  enrichInput: path.join(outDir, 'atlas.enrich-input.json'),
};

const atlas = build({ cwd: opts.cwd, online: opts.online });
const cached = readJson(files.enrich);
applyEnrichment(atlas, cached);

const template = fs.readFileSync(path.join(HERE, 'lib', 'template.html'), 'utf8');
// </script> inside embedded JSON would end the host script tag early.
const payload = JSON.stringify(atlas).replace(/</g, '\\u003c');

fs.writeFileSync(files.json, JSON.stringify(atlas, null, 2));
fs.writeFileSync(files.html, template.replace('__ATLAS_JSON__', payload));
fs.writeFileSync(files.enrichInput, JSON.stringify(enrichInput(atlas, cached), null, 2));

if (opts.report) process.stdout.write(report(atlas, files) + '\n');
if (opts.open && !openInBrowser(files.html)) {
  process.stdout.write(`Konnte den Browser nicht öffnen. Datei: ${files.html}\n`);
}
