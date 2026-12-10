/**
 * Render matrix: every starter template / pattern and the fixture designs (tests/fixtures/render-matrix.ts), exported
 * and run through scripts/email-lint.mjs (caniemail-style rules, Outlook VML / conditional comments, Gmail limits).
 *
 * KNOWN lists every finding the exporter produces today, per case, as "rule/severity" → count. The test asserts the
 * findings EXACTLY: a new finding fails (regression), and a fix fails too until its entry is removed here, so the list
 * only shrinks. Each entry says why it is there: `bug` = to be fixed in core/render, `accepted` = the fixture asks for it.
 */
import { describe, expect, it } from 'vitest';
import { matrixCases, renderCase } from './fixtures/render-matrix';
import { renderPlainText } from '../src/core/render/plaintext';
import { lintEmail, GMAIL_CLIP } from '../scripts/email-lint.mjs';

type Known = Record<string, { findings: Record<string, number>; why: string }>;

const ALL_BLOCKS = {
  findings: { 'link-href/warn': 1, 'img-src/warn': 1, 'vml-merge-label/warn': 1 },
  why: 'bug: sms: links are dropped by the sanitizer (<a> without href). accepted: the 1×1 data: PNG (img-src) and the {{cta_label}} button (vml-merge-label).',
};

export const KNOWN: Known = {
  'fixture/all-blocks': ALL_BLOCKS,
  'fixture/all-blocks/minify': ALL_BLOCKS,
  'fixture/all-blocks/light-only': ALL_BLOCKS,
  'fixture/rtl': ALL_BLOCKS,
  'fixture/merge-tags': {
    findings: { 'link-href/warn': 4, 'vml-merge-label/warn': 2 },
    why: 'bug: Mailchimp *|TAG|* and %%tag%% URLs are dropped (2 text links lose href; the *|CTA_URL|* button becomes "#" in VML and HTML). accepted: merge-tag button labels.',
  },
  'fixture/hostile': {
    findings: { 'link-href/warn': 10 },
    why: 'accepted: unsafe links keep their text without href (5 text + 1 html block); the 2 buttons with unsafe URLs become "#" (VML + HTML each = 4). Nothing unsafe reaches the output (separate test).',
  },
};

const tally = (findings: { rule: string; severity: string }[]) => {
  const out: Record<string, number> = {};
  for (const f of findings) out[`${f.rule}/${f.severity}`] = (out[`${f.rule}/${f.severity}`] ?? 0) + 1;
  return out;
};

describe('render matrix', () => {
  const cases = matrixCases();

  it('covers every starter template, pattern and fixture', () => {
    expect(cases.length).toBeGreaterThan(40);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const id of Object.keys(KNOWN)) expect(cases.map((c) => c.id), `KNOWN has a stale case ${id}`).toContain(id);
  });

  it.each(cases.map((c) => [c.id, c] as const))('%s: findings match the known-issues list exactly', (id, c) => {
    const html = renderCase(c);
    const r = lintEmail(html);
    expect(r.errors, JSON.stringify(r.findings.filter((f) => f.severity === 'error'), null, 1)).toBe(0);
    expect(tally(r.findings), JSON.stringify(r.findings, null, 1)).toEqual(id in KNOWN ? KNOWN[id].findings : {});
    expect(r.bytes).toBeLessThan(GMAIL_CLIP * 0.9);
  });

  it.each(cases.filter((c) => !c.options.minify && !c.options.colorScheme).map((c) => [c.id, c] as const))('%s: plain-text part is readable', (_id, c) => {
    const text = renderPlainText(c.design(), { blocks: c.options.blocks });
    expect(text.trim().length).toBeGreaterThan(0);
    expect(text).not.toMatch(/<\/?[a-z][^>]*>|&(?:amp|lt|gt|quot|nbsp);|javascript:/i);
  });

  it('hostile input: nothing unsafe reaches the output', () => {
    const c = cases.find((x) => x.id === 'fixture/hostile');
    if (!c) throw new Error('no hostile case');
    const html = renderCase(c);
    expect(html).not.toMatch(/javascript:|vbscript:|data:text|data:image\/svg|<script|onerror|position:\s*(?:absolute|fixed)|display:\s*(?:flex|grid)|@import|evil\.example/i);
  });
});
