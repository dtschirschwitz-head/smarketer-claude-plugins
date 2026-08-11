/**
 * Minimal YAML-frontmatter parser.
 *
 * Deliberately not a full YAML implementation — SKILL.md frontmatter uses a small
 * subset: scalars (often containing colons, middots and pipes, so we never split
 * naively past the first colon), block scalars, flow and block sequences, and
 * shallow maps. Anything exotic is preserved as a raw string rather than dropped,
 * so a viewer can still show it.
 */

const KEY_RE = /^([A-Za-z_][A-Za-z0-9_.-]*)\s*:(.*)$/;

function indentOf(line) {
  const m = line.match(/^(\s*)/);
  return m ? m[1].length : 0;
}

function stripQuotes(raw) {
  const s = raw.trim();
  if (s.length >= 2) {
    if ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'")) {
      return s.slice(1, -1).replace(/\\"/g, '"').replace(/''/g, "'");
    }
  }
  return s;
}

function coerce(raw) {
  const s = stripQuotes(raw);
  if (s === '') return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  // Only coerce numbers that round-trip, so "4.0.4" and "1.2.3" stay strings.
  if (/^-?\d+(\.\d+)?$/.test(s) && String(Number(s)) === s) return Number(s);
  return s;
}

function parseFlowSeq(raw) {
  const inner = raw.trim().slice(1, -1);
  if (!inner.trim()) return [];
  const out = [];
  let buf = '';
  let quote = null;
  let depth = 0;
  for (const ch of inner) {
    if (quote) {
      if (ch === quote) quote = null;
      buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(coerce(buf)); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim()) out.push(coerce(buf));
  return out;
}

/** Parse a block of lines that all share (at least) `baseIndent` into an object. */
function parseBlock(lines, start, end, baseIndent) {
  const obj = {};
  let i = start;

  while (i < end) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) { i++; continue; }
    const ind = indentOf(line);
    if (ind < baseIndent) break;

    const m = line.slice(ind).match(KEY_RE);
    if (!m) { i++; continue; }

    const key = m[1];
    const rest = m[2].trim();

    // Block scalar: `key: |` or `key: >` (with optional chomp indicator)
    if (/^[|>][-+]?\d*$/.test(rest)) {
      const fold = rest[0] === '>';
      const buf = [];
      let j = i + 1;
      let childIndent = null;
      while (j < end) {
        if (!lines[j].trim()) { buf.push(''); j++; continue; }
        const cInd = indentOf(lines[j]);
        if (cInd <= ind) break;
        if (childIndent === null) childIndent = cInd;
        buf.push(lines[j].slice(childIndent));
        j++;
      }
      obj[key] = fold
        ? buf.join('\n').replace(/(?<!\n)\n(?!\n)/g, ' ').trim()
        : buf.join('\n').replace(/\n+$/, '');
      i = j;
      continue;
    }

    if (rest.startsWith('[') && rest.endsWith(']')) { obj[key] = parseFlowSeq(rest); i++; continue; }
    if (rest.startsWith('{') && rest.endsWith('}')) { obj[key] = rest; i++; continue; }

    if (rest !== '') { obj[key] = coerce(rest); i++; continue; }

    // Empty value: look ahead for a nested sequence or map.
    let j = i + 1;
    while (j < end && (!lines[j].trim() || lines[j].trim().startsWith('#'))) j++;
    if (j >= end || indentOf(lines[j]) <= ind) { obj[key] = ''; i = j; continue; }

    const childIndent = indentOf(lines[j]);
    if (lines[j].slice(childIndent).startsWith('- ') || lines[j].slice(childIndent).trim() === '-') {
      const arr = [];
      let k = j;
      while (k < end) {
        if (!lines[k].trim()) { k++; continue; }
        const cInd = indentOf(lines[k]);
        if (cInd < childIndent) break;
        const body = lines[k].slice(cInd);
        if (cInd === childIndent && body.startsWith('-')) {
          arr.push(coerce(body.replace(/^-\s*/, '')));
        }
        k++;
      }
      obj[key] = arr;
      i = k;
      continue;
    }

    // Nested map — recurse, but find its extent first.
    let k = j;
    while (k < end) {
      if (!lines[k].trim()) { k++; continue; }
      if (indentOf(lines[k]) < childIndent) break;
      k++;
    }
    obj[key] = parseBlock(lines, j, k, childIndent);
    i = k;
  }

  return obj;
}

/**
 * Split a markdown file into { frontmatter, body }.
 * A missing or malformed frontmatter block yields an empty object rather than throwing —
 * a broken skill should still show up in the atlas, flagged, not vanish from it.
 */
export function splitFrontmatter(text) {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---')) return { frontmatter: {}, body: normalized, hasFrontmatter: false };

  const lines = normalized.split('\n');
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^---\s*$/.test(lines[i])) { close = i; break; }
  }
  if (close === -1) return { frontmatter: {}, body: normalized, hasFrontmatter: false };

  const frontmatter = parseBlock(lines, 1, close, 0);
  return { frontmatter, body: lines.slice(close + 1).join('\n'), hasFrontmatter: true };
}

export const _internals = { coerce, parseFlowSeq, stripQuotes };
