/**
 * Categorisation and chain derivation — the heuristic half.
 *
 * Claude Code has no frontmatter field for "this skill runs after that one", so
 * chains have to be recovered from what authors *do* write. Three signals turn out
 * to be reliable, in descending order of trust:
 *
 *   1. `argument-hint` phase groups — the author literally typed the order.
 *   2. A Category column in the command table — named buckets, first-appearance order.
 *   3. Cross-links between reference files — a mode that points at another mode.
 *
 * Everything produced here is labelled with its source, so the UI can show *why* a
 * chain exists, and so the AI enrichment pass can be told apart from the facts.
 */

const CATEGORY_RULES = [
  { name: 'Dokumente & Dateien', hits: ['docx', 'pdf', 'xlsx', 'pptx', 'word document', 'spreadsheet', 'presentation', 'slide', 'deck', 'dotx', 'potx', 'csv file'] },
  { name: 'Design & Frontend', hits: ['design', 'frontend', 'interface', ' ui ', ' ux', 'typography', 'layout', 'css', 'visual', 'poster', 'art', 'aesthetic', 'component'] },
  { name: 'Daten & Visualisierung', hits: ['chart', 'graph', 'plot', 'dashboard', 'visualization', 'visualisation', 'data viz', 'analytics', 'metric', 'dataset'] },
  { name: 'Entwicklung & Code', hits: ['refactor', 'test', 'debug', 'lint', 'compile', 'deploy', 'git ', 'pull request', 'codebase', 'repository', 'migration', 'api '] },
  { name: 'Recherche & Web', hits: ['research', 'web search', 'browser', 'scrape', 'crawl', 'documentation lookup', 'competitive'] },
  { name: 'Schreiben & Kommunikation', hits: ['writing style', 'blog', 'email', 'draft', 'copywriting', 'article', 'newsletter', 'memo', 'report'] },
  { name: 'Meta & Tooling', hits: ['skill', 'plugin', 'subagent', 'hook', 'mcp', 'marketplace', 'onboarding', 'eval'] },
  { name: 'Automatisierung', hits: ['schedule', 'cron', 'recurring', 'automation', 'monitor', 'trigger', 'workflow', 'pipeline'] },
];

export function categorise(skill) {
  const haystack = ` ${skill.name} ${skill.description} ${skill.whenToUse} ${skill.outline.join(' ')} `.toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const rule of CATEGORY_RULES) {
    let score = 0;
    for (const hit of rule.hits) if (haystack.includes(hit)) score += hit.length > 6 ? 2 : 1;
    if (score > bestScore) { bestScore = score; best = rule.name; }
  }
  return { category: best ?? 'Sonstiges', confidence: bestScore >= 4 ? 'hoch' : bestScore >= 2 ? 'mittel' : 'niedrig' };
}

const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Chains that live inside one skill, built from its sub-skills. */
function chainsForSkill(skill) {
  const chains = [];
  const byName = new Map(skill.subSkills.map((s) => [s.name.toLowerCase(), s]));
  const label = (name) => {
    const sub = byName.get(name);
    return { skill: skill.id, sub: sub?.name ?? name, summary: sub?.summary ?? '', category: sub?.category ?? '' };
  };

  // 1) author-declared phase order
  if (skill.phaseGroups.length >= 2) {
    const steps = skill.phaseGroups.map((group, i) => {
      const items = group.filter((n) => byName.has(n)).map(label);
      // Name the phase after the categories it actually contains — "Enhance / Refine"
      // says something, "Phase 3" says nothing. Ordered by frequency so the dominant
      // category leads.
      const freq = new Map();
      for (const it of items) if (it.category) freq.set(it.category, (freq.get(it.category) ?? 0) + 1);
      const cats = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
      const stepLabel = cats.length ? cats.slice(0, 2).join(' / ')
        : items.length === 1 ? titleCase(items[0].sub)
          : `Phase ${i + 1}`;
      return { label: stepLabel, items };
    }).filter((s) => s.items.length);

    if (steps.length >= 2) {
      chains.push({
        id: `${skill.id}::phases`,
        title: `${skill.name}: Phasen-Reihenfolge`,
        scope: 'skill', skill: skill.id, source: 'argument-hint',
        why: 'Aus dem argument-hint des Skills — die Reihenfolge, die der Autor selbst notiert hat (· trennt Phasen, | Alternativen).',
        steps,
      });
    }
  }

  // 2) category buckets in first-appearance order
  const catOrder = [];
  const catMembers = new Map();
  for (const sub of skill.subSkills) {
    const cat = (sub.category ?? '').trim();
    if (!cat) continue;
    if (!catMembers.has(cat)) { catMembers.set(cat, []); catOrder.push(cat); }
    catMembers.get(cat).push(label(sub.name.toLowerCase()));
  }
  if (catOrder.length >= 2) {
    const steps = catOrder.map((cat) => ({ label: cat, items: catMembers.get(cat) }));
    const sameAsPhases = chains[0] && JSON.stringify(chains[0].steps.map((s) => s.items.map((i) => i.sub).sort())) ===
      JSON.stringify(steps.map((s) => s.items.map((i) => i.sub).sort()));
    if (!sameAsPhases) {
      chains.push({
        id: `${skill.id}::categories`,
        title: `${skill.name}: Kategorien`,
        scope: 'skill', skill: skill.id, source: 'command-table',
        why: 'Aus der Kategorie-Spalte der Command-Tabelle in SKILL.md, in der Reihenfolge ihres ersten Auftretens.',
        steps,
      });
    }
  }

  // 3) reference cross-links → a real directed graph, not a sequence.
  // Restricted to documented commands where the skill has any: a graph of every
  // reference file mixes playbooks and platform notes into the command flow and
  // becomes unreadable at ~70 edges.
  const commands = skill.subSkills.filter((s) => s.kind === 'command');
  const scope = commands.length >= 2 ? commands : skill.subSkills;
  const inScope = new Set(scope.map((s) => s.name.toLowerCase()));

  const allEdges = [];
  for (const sub of skill.subSkills) {
    for (const target of sub.related ?? []) {
      allEdges.push({ from: sub.name.toLowerCase(), to: target });
    }
  }
  const edges = allEdges.filter((e) => inScope.has(e.from) && inScope.has(e.to));
  const dropped = allEdges.length - edges.length;

  if (edges.length >= 3) {
    chains.push({
      id: `${skill.id}::links`,
      title: `${skill.name}: Verweis-Graph`,
      scope: 'skill', skill: skill.id, source: 'reference-links', kind: 'graph',
      why: 'Wer verweist auf wen: jede Kante ist ein tatsächlicher Link oder eine Nennung einer anderen Sub-Skill in einer reference-Datei.'
        + (dropped ? ` ${dropped} weitere Kanten betreffen Referenz-Dokumente außerhalb der Command-Liste und sind hier ausgeblendet.` : ''),
      edges,
      nodes: [...new Set(edges.flatMap((e) => [e.from, e.to]))].map(label),
    });
  }

  return chains;
}

/** Families across skills — shared name prefix or shared plugin. */
function crossSkillGroups(skills) {
  const chains = [];

  const byPrefix = new Map();
  for (const skill of skills) {
    const prefix = skill.name.split(/[-_:]/)[0].toLowerCase();
    if (prefix.length < 4) continue;
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
    byPrefix.get(prefix).push(skill);
  }
  for (const [prefix, members] of byPrefix) {
    if (members.length < 2) continue;
    chains.push({
      id: `family::${prefix}`,
      title: `Familie “${prefix}”`,
      scope: 'cross', source: 'name-prefix', kind: 'family',
      why: `${members.length} Skills teilen das Namenspräfix “${prefix}” und gehören damit sehr wahrscheinlich zusammen.`,
      steps: [{ label: prefix, items: members.map((m) => ({ skill: m.id, sub: '', summary: m.description.slice(0, 120) })) }],
    });
  }

  const byPlugin = new Map();
  for (const skill of skills) {
    if (skill.origin.kind !== 'plugin') continue;
    const key = skill.origin.plugin;
    if (!byPlugin.has(key)) byPlugin.set(key, []);
    byPlugin.get(key).push(skill);
  }
  for (const [plugin, members] of byPlugin) {
    if (members.length < 2) continue;
    chains.push({
      id: `plugin::${plugin}`,
      title: `Plugin-Bundle “${plugin}”`,
      scope: 'cross', source: 'plugin', kind: 'family',
      why: `Diese ${members.length} Skills kommen aus demselben Plugin und sind dafür gebaut, gemeinsam benutzt zu werden.`,
      steps: [{ label: plugin, items: members.map((m) => ({ skill: m.id, sub: '', summary: m.description.slice(0, 120) })) }],
    });
  }

  return chains;
}

export function deriveChains(skills) {
  return [...skills.flatMap(chainsForSkill), ...crossSkillGroups(skills)];
}

/**
 * Merge a cached AI-enrichment file over the heuristic result.
 * Enrichment is keyed by skill id AND content hash, so a skill that changed on disk
 * falls back to heuristics instead of showing a stale AI summary.
 */
export function applyEnrichment(atlas, enrichment) {
  if (!enrichment || typeof enrichment !== 'object') return atlas;

  const bySkill = new Map(Object.entries(enrichment.skills ?? {}));
  for (const skill of atlas.skills) {
    const e = bySkill.get(skill.id);
    if (!e) continue;
    if (e.hash && e.hash !== skill.hash) { skill.enrichmentStale = true; continue; }
    if (e.category) { skill.category = e.category; skill.categorySource = 'ai'; }
    if (e.tags) skill.tags = e.tags;
    if (e.oneLiner) skill.oneLiner = e.oneLiner;
    if (e.useWhen) skill.useWhen = e.useWhen;
    if (Array.isArray(e.subSkills)) {
      const map = new Map(e.subSkills.map((s) => [String(s.name).toLowerCase(), s]));
      for (const sub of skill.subSkills) {
        const es = map.get(sub.name.toLowerCase());
        if (!es) continue;
        if (es.summary && !sub.summary) sub.summary = es.summary;
        if (es.oneLiner) sub.oneLiner = es.oneLiner;
        if (es.category && !sub.category) sub.category = es.category;
      }
    }
  }

  const known = new Set(atlas.chains.map((c) => c.id));
  for (const chain of enrichment.chains ?? []) {
    if (!chain || !chain.id || known.has(chain.id)) continue;
    atlas.chains.push({ ...chain, source: chain.source ?? 'ai' });
  }
  atlas.enrichedAt = enrichment.generatedAt ?? null;
  atlas.enrichmentModel = enrichment.model ?? null;
  return atlas;
}
