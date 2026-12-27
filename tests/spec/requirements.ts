/**
 * Reads a requirements document (docs/requirements/*.md) so that it runs as tests. How to write one: docs/spec-as-test.md.
 *
 *   ## SEC-1 <one sentence>      a requirement: id + sentence (the sentence becomes the test name)
 *   確かめ方: 契約 | 例           契約 = a clause of a contract, run against every implementation; 例 = the table below, row by row
 *   確かめ方: 契約(未実装)        agreed but not built yet: listed as a todo instead of failing
 *   | `"in"` | `"out"` |         table cells are JSON in backticks, so spaces and escapes are exact
 *
 * Deliberately small and strict: anything it does not understand throws, so a typo can never drop a requirement silently.
 */
export type Cell = string | number | boolean | null;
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
const BY: Partial<Record<string, Requirement['by']>> = { 契約: 'contract', 例: 'examples' };

function cells(line: string, where: string): Cell[] {
  // split on the pipes outside backticks
  const parts = [...line.trim().slice(1, -1).matchAll(/((?:`[^`]*`|[^`|])+)(?:\||$)/g)].map((m) => m[1].trim());
  return parts.map((p) => {
    const m = /^`([^`]*)`$/.exec(p);
    if (!m) throw new Error(`${where}: a table cell must be JSON in backticks, got: ${p}`);
    try { return JSON.parse(m[1]) as Cell; } catch { throw new Error(`${where}: not JSON: ${p}`); }
  });
}

export function parseRequirements(markdown: string): Requirement[] {
  const out: Requirement[] = [];
  for (const section of markdown.split(/^(?=## )/m).slice(1)) {
    const lines = section.trimEnd().split('\n');
    const h = HEADING.exec(lines[0]);
    if (!h) throw new Error(`Not a requirement heading ("## ABC-1 sentence"): ${lines[0]}`);
    const [, id, title] = h;
    if (out.some((r) => r.id === id)) throw new Error(`${id}: used twice`);
    const [, how = '', todo] = /^確かめ方: ([^(\s]+)(\(未実装\))?\s*$/m.exec(section) ?? [];
    const by = BY[how];
    if (!by) throw new Error(`${id}: needs a line "確かめ方: 契約" or "確かめ方: 例"`);
    const table = lines.filter((l) => l.startsWith('|'));
    const rows = table.slice(2).map((l) => cells(l, id)); // header and separator first
    if (by === 'examples' && !rows.length) throw new Error(`${id}: "例" needs a table with at least one row`);
    if (by === 'contract' && table.length) throw new Error(`${id}: a table under "契約" would not run; use "例"`);
    out.push({ id, title, by, todo: !!todo, rows });
  }
  if (!out.length) throw new Error('No requirements found');
  return out;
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
