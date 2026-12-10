/** examples/render-matrix.html: the render matrix (tests/fixtures/render-matrix.ts) with lint results and previews. */
import { matrixCases, renderCase, type MatrixCase } from '../tests/fixtures/render-matrix';
import { lintEmail, RULES, type EmailLintResult } from '../scripts/email-lint.mjs';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

const results = matrixCases().map((c) => {
  const html = renderCase(c);
  return { c, html, lint: lintEmail(html) };
});
type Row = { c: MatrixCase; html: string; lint: EmailLintResult };

/** The email as a dark-mode client shows it: its prefers-color-scheme:dark rules always apply. */
export const forceDark = (html: string) => html.replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, 'all');

const badge = (r: EmailLintResult) => {
  const kind = r.errors ? 'error' : r.warnings ? 'warn' : 'ok';
  return el('span', { className: `badge ${kind === 'ok' ? '' : kind}`, textContent: r.errors ? `${r.errors}E` : r.warnings ? `${r.warnings}W` : '✓', title: `${r.errors} errors, ${r.warnings} warnings` });
};

function show(row: Row) {
  for (const b of document.querySelectorAll('#cases button')) b.setAttribute('aria-current', String(b.getAttribute('data-id') === row.c.id));
  history.replaceState(null, '', `?case=${encodeURIComponent(row.c.id)}`);
  const { lint } = row;
  const detail = $('#detail');
  const list = lint.findings.length
    ? el('table', { className: 'findings' },
        el('thead', {}, el('tr', {}, el('th', { textContent: 'Rule' }), el('th', { textContent: 'Severity' }), el('th', { textContent: 'Finding' }))),
        el('tbody', {}, ...lint.findings.map((f) => el('tr', {},
          el('td', { title: RULES[f.rule] }, el('code', { textContent: f.rule })),
          el('td', { textContent: f.severity }),
          el('td', {}, f.message, ...(f.at ? [el('br'), el('code', { textContent: f.at })] : []))))))
    : el('p', { textContent: 'No findings.' });
  const frame = (w: number, dark: boolean) => {
    const f = el('iframe', { title: `${row.c.id} at ${w}px, ${dark ? 'dark' : 'light'}`, className: dark ? 'dark' : '' });
    f.style.width = `${w}px`;
    f.srcdoc = dark ? forceDark(row.html) : row.html;
    return el('figure', {}, el('figcaption', { textContent: `${w} px · ${dark ? 'dark' : 'light'}` }), f);
  };
  detail.replaceChildren(
    el('h2', { textContent: row.c.id }),
    el('div', { className: 'meta', textContent: `${lint.bytes.toLocaleString()} bytes · ${lint.errors} errors · ${lint.warnings} warnings · options ${JSON.stringify({ ...row.c.options, blocks: row.c.options.blocks ? '…' : undefined })}` }),
    list,
    el('div', { className: 'frames' }, frame(600, false), frame(600, true), frame(320, false), frame(320, true)),
  );
}

const errors = results.reduce((n, r) => n + r.lint.errors, 0);
const warnings = results.reduce((n, r) => n + r.lint.warnings, 0);
$('#summary').textContent = `${results.length} cases · ${errors} errors · ${warnings} warnings`;
$('#cases').append(...results.map((r) => {
  const b = el('button', { type: 'button', onclick: () => { show(r); } }, el('span', { textContent: r.c.id }), badge(r.lint));
  b.dataset.id = r.c.id;
  return b;
}));
const want = new URLSearchParams(location.search).get('case');
show(results.find((r) => r.c.id === want) ?? results[0]);
