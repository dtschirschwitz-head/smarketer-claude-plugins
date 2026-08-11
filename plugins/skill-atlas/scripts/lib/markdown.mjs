/**
 * Markdown mining helpers.
 *
 * The interesting structure in a real skill is not just frontmatter: skills that
 * grew sub-commands almost always document them in a pipe table ("Command |
 * Category | Description | Reference") and put the body of each one in
 * reference/<name>.md. Those two conventions are what this file reads.
 */

/** Extract every GitHub-flavoured pipe table as { header: string[], rows: string[][] }. */
export function extractTables(body) {
  const lines = body.split('\n');
  const tables = [];
  let i = 0;

  const isRow = (l) => l.trim().startsWith('|') && l.trim().endsWith('|') && l.includes('|');
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const isDivider = (l) => isRow(l) && cells(l).every((c) => /^:?-{2,}:?$/.test(c));

  while (i < lines.length) {
    if (isRow(lines[i]) && i + 1 < lines.length && isDivider(lines[i + 1])) {
      const header = cells(lines[i]);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && isRow(lines[j])) {
        const r = cells(lines[j]);
        if (!isDivider(lines[j])) rows.push(r);
        j++;
      }
      tables.push({ header, rows, line: i + 1 });
      i = j;
      continue;
    }
    i++;
  }
  return tables;
}

/** Headings, so the detail view can show a skill's shape without dumping its body. */
export function outline(body) {
  const out = [];
  let inFence = false;
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = line.match(/^(#{1,4})\s+(.*?)\s*#*$/);
    if (m) out.push({ level: m[1].length, title: stripInline(m[2]) });
  }
  return out;
}

/** Strip the markdown inline syntax that would otherwise leak into card labels. */
export function stripInline(s) {
  return String(s ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '$1')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** All markdown link targets in a chunk of text. */
export function linkTargets(text) {
  const out = [];
  const re = /\[[^\]]*\]\(([^)\s]+)[^)]*\)/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1]);
  return out;
}

/** All `backticked` tokens — how skills name their own sub-commands in prose. */
export function codeTokens(text) {
  const out = [];
  const re = /`([^`\n]{1,80})`/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1].trim());
  return out;
}

/**
 * First real prose paragraph after the H1 — the best one-line summary a reference
 * file offers when no table describes it.
 */
export function leadParagraph(body, maxLen = 260) {
  const lines = body.split('\n');
  const buf = [];
  let started = false;
  let inFence = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    if (/^#{1,6}\s/.test(line)) { if (started) break; continue; }
    if (/^(\||>|<!--)/.test(line)) continue;
    if (!line) { if (started) break; continue; }
    started = true;
    buf.push(line);
    if (buf.join(' ').length > maxLen) break;
  }

  const text = stripInline(buf.join(' '));
  return text.length > maxLen ? text.slice(0, maxLen - 1).replace(/\s+\S*$/, '') + '…' : text;
}

/** First H1/H2 title in a file. */
export function firstHeading(body) {
  const m = body.match(/^#{1,2}\s+(.+)$/m);
  return m ? stripInline(m[1]) : '';
}
