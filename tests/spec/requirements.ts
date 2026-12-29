/**
 * Reads a requirements document (docs/requirements/*.md) so that it runs as tests. How to write one: docs/spec-as-test.md.
 *
 *   ## SEC-1 <one sentence>      a requirement: id + sentence (the sentence becomes the test name)
 *   確かめ方: 契約 | 例           契約 = a clause of a contract, run against every implementation; 例 = the table below, row by row
 *   確かめ方: 契約(未実装)        agreed but not built yet: listed as a todo instead of failing
 *   | `"in"` | `"out"` |         table cells are JSON in backticks, so spaces and escapes are exact
 *
 * Deliberately small and strict: a line that looks like a heading, a "確かめ方" or a table row but is not written exactly
 * so throws, so a typo can never drop a requirement or an example silently. Other lines are prose. Code fences and HTML
 * comments are refused: what is in them could be taken for a requirement, or hide one.
 */
export type Cell = string | number | boolean | null | string[];
export interface Requirement {
  id: string;
  title: string;
  /** `contract`: checked on every implementation of an interface; `examples`: checked row by row. */
  by: 'contract' | 'examples';
  /** `(未実装)`: agreed, not built yet. */
  todo: boolean;
  /** Table rows of an `examples` requirement (without the header); empty for `contract`. */
  rows: Cell[][];
}

const HEADING = /^## ([A-Z]+-\d+) (\S.*)$/;
const HOW = /^確かめ方: (契約|例)(\(未実装\))?$/;
const HEADER = /^\|(?:[^|`]+\|)+$/;
const SEPARATOR = /^\|(?: *-{3,} *\|)+$/;
const ROW = /^\|(?: *`[^`]*` *\|)+$/;

function cells(line: string, id: string): Cell[] {
  if (!ROW.test(line)) throw new Error(`${id}: every cell of a table row must be JSON in backticks: ${line}`);
  return [...line.matchAll(/`([^`]*)`/g)].map(([, json]) => {
    try { return JSON.parse(json) as Cell; } catch { throw new Error(`${id}: not JSON: ${json}`); }
  });
}

function table(lines: readonly string[], id: string): Cell[][] {
  const [header, separator, ...body] = lines;
  const width = header.split('|').length - 2;
  if (!HEADER.test(header) || !SEPARATOR.test(separator) || separator.split('|').length - 2 !== width) {
    throw new Error(`${id}: a table starts with a header row and a "| --- |" row of the same width`);
  }
  return body.map((l) => {
    const row = cells(l, id);
    if (row.length !== width) throw new Error(`${id}: ${row.length} cells under ${width} columns: ${l}`);
    return row;
  });
}

export function parseRequirements(markdown: string): Requirement[] {
  const found: { id: string; title: string; how: RegExpExecArray[]; table: string[] }[] = [];
  let inTable = false;
  for (const [i, raw] of markdown.split(/\r?\n/).entries()) {
    const line = raw.trimEnd();
    const current = found.at(-1);
    if (!line) inTable = false;
    const prose = line.replace(/`[^`]*`/g, ''); // without `code`
    if (/^\s*(```|~~~)/.test(line) || prose.includes('<!--')) throw new Error(`${current?.id ?? 'Before the first requirement'}: no code fences or comments in a requirements document: ${line}`);
    if (i === 0 && line.startsWith('# ') && !/^# *[A-Z]+-\d/.test(line)) continue; // the document's own title
    if (/^\s*#/.test(line)) {
      const h = HEADING.exec(line);
      if (!h) throw new Error(`Not a requirement heading ("## ABC-1 sentence"): ${line}`);
      if (found.some((r) => r.id === h[1])) throw new Error(`${h[1]}: used twice`);
      found.push({ id: h[1], title: h[2], how: [], table: [] });
    } else if (/^\s*確かめ方/.test(line)) {
      const how = HOW.exec(line);
      if (!current || !how) throw new Error(`${current?.id ?? 'Before the first requirement'}: write "確かめ方: 契約" or "確かめ方: 例", not: ${line}`);
      current.how.push(how);
    } else if (current && line && (inTable || prose.includes('|'))) {
      inTable = true; // up to the next empty line, as Markdown reads it: a row that lost its bars must not become prose
      current.table.push(line); // checked in table()
    }
  }
  if (!found.length) throw new Error('No requirements found');
  return found.map(({ id, title, how, table: lines }) => {
    if (how.length !== 1) throw new Error(`${id}: needs exactly one "確かめ方" line, has ${how.length}`);
    const by = how[0][1] === '例' ? 'examples' : 'contract';
    if (by === 'contract' && lines.length) throw new Error(`${id}: a table under "契約" would not run; use "例"`);
    if (by === 'examples' && lines.length < 3) throw new Error(`${id}: "例" needs a table with at least one row`);
    return { id, title, by, todo: !!how[0][2], rows: by === 'examples' ? table(lines, id) : [] };
  });
}

/**
 * The document and the code must name the same requirements: nothing written but unchecked, nothing checked but unwritten
 * (a requirement that is checked must not say 未実装 any more).
 */
export function pairUp(reqs: readonly Requirement[], by: Requirement['by'], implemented: object): { missing: string[]; unwritten: string[] } {
  const written = reqs.filter((r) => r.by === by && !r.todo).map((r) => r.id);
  const have = Object.keys(implemented);
  return { missing: written.filter((id) => !have.includes(id)), unwritten: have.filter((id) => !written.includes(id)) };
}
