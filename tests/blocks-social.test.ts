// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { auditDesign, createDesign, createEditor, createRow, defineBlocks, renderHtml, renderPlainText, type Design, type EditorInstance } from '../src';
import { createSocialBlock, socialBlock, socialIconBaseUrl, SOCIAL_ITEMS, SOCIAL_SERVICES, type SocialAttrs, type SocialLink } from '../src/blocks';
import { contrastRatio } from '../src/core/color';
import { lintEmail } from '../scripts/email-lint.mjs';

const text = defineBlocks([socialBlock]);
const ICONS = 'https://icons.test/social';
const icons = defineBlocks([createSocialBlock({ iconBaseUrl: `${ICONS}/` })]);
const L = (service: string, url = '', label = ''): SocialLink => ({ service, url, label });

function withSocial(attrs: Partial<SocialAttrs> = {}, more: (d: Design) => void = () => {}): Design {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push({ id: 's1', type: 'mailcraft/social', padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs });
  d.rows.push(r);
  more(d);
  return d;
}
const issues = (d: Design, blocks = text) => auditDesign(d, { blocks }).filter((i) => i.code === 'block-custom').map((i) => i.message);
/** The non-Outlook part of the block (between <!--[if !mso]><!--> and <!--<![endif]-->). */
const notMso = (html: string) => /<!--\[if !mso\]><!-->(<div style="text-align:[^"]*;line-height:0">[\s\S]*?<\/div>)<!--<!\[endif\]-->/.exec(html)?.[1] ?? '';
const mso = (html: string) => /<!--\[if mso\]>(<table role="presentation" align[\s\S]*?<\/table>)<!\[endif\]-->/.exec(html)?.[1] ?? '';

describe('mailcraft/social: render', () => {
  it('default: text buttons (no images) with the service names, AA colors, in Outlook table cells (no VML) and wrapping inline blocks', () => {
    const html = renderHtml(withSocial({ links: [L('x', 'https://x.com/a'), L('instagram', 'https://instagram.com/a'), L('line', 'https://line.me/x', 'LINE 公式')] }), { blocks: text });
    const rest = notMso(html);
    expect(rest).toContain('>X</a>');
    expect(rest).toContain('>Instagram</a>');
    expect(rest).toContain('>LINE 公式</a>');
    expect(rest).toContain('href="https://instagram.com/a"');
    expect(rest).not.toContain('<img');
    expect((rest.match(/display:inline-block;padding:4px/g) ?? []).length).toBe(3); // one unit per item
    const o = mso(html);
    expect(o).toContain('bgcolor="#c13584"');
    expect(o).toContain('>Instagram</a>');
    expect(html).not.toMatch(/v:roundrect|<v:/);
  });
  it('every service\'s button color has AA contrast (4.5:1) with its white text', () => {
    for (const [k, s] of Object.entries(SOCIAL_SERVICES)) expect(contrastRatio(s.color, '#ffffff'), k).toBeGreaterThanOrEqual(4.5);
  });
  it('icons when the host gives an https iconBaseUrl: fixed file names per variant, alt text, width / height, radius by shape', () => {
    const html = renderHtml(withSocial({ links: [L('x', 'https://x.com/a'), L('website', 'https://example.com', 'Our blog')], size: 40, shape: 'rounded', color: 'white' }), { blocks: icons });
    const rest = notMso(html);
    expect(rest).toContain(`<img src="${ICONS}/x-white.png" alt="X" width="40" height="40" style="display:block;width:40px;height:40px;border:0;border-radius:10px">`);
    expect(rest).toContain(`src="${ICONS}/website-white.png" alt="Our blog"`);
    expect(mso(html)).toContain(`src="${ICONS}/x-white.png"`);
    const brand = renderHtml(withSocial({ links: [L('youtube', 'https://youtube.com/a')] }), { blocks: icons });
    expect(brand).toContain(`src="${ICONS}/youtube.png"`);
  });
  it('iconBaseUrl must be plain https (no query / fragment / credentials / quotes / tags); otherwise text buttons', () => {
    expect(socialIconBaseUrl('https://cdn.example.com/social/')).toBe('https://cdn.example.com/social');
    expect(socialIconBaseUrl('https://cdn.example.com:8443/a/b')).toBe('https://cdn.example.com:8443/a/b');
    for (const bad of ['http://cdn.example.com', 'https://cdn.example.com/a?x=1', 'https://cdn.example.com/#x', 'https://u:p@cdn.example.com', 'https://cdn.example.com/a"b', 'https://cdn.example.com/{{x}}', 'javascript:alert(1)', '//cdn.example.com', 'https://cdn.example.com/a b', 42, undefined]) {
      expect(socialIconBaseUrl(bad), String(bad)).toBe('');
    }
    const html = renderHtml(withSocial({ links: [L('x', 'https://x.com/a')] }), { blocks: defineBlocks([createSocialBlock({ iconBaseUrl: 'http://cdn.example.com' })]) });
    expect(html).not.toContain('<img');
    expect(notMso(html)).toContain('>X</a>');
  });
  it('hostile attrs: an unknown service becomes the default (website), unsafe links neutralized, label escaped', () => {
    const html = renderHtml(withSocial({ links: [L('myspace', 'https://x'), L('x', 'javascript:alert(1)', '<img src=x onerror=alert(1)>'), L('__proto__', 'https://y')] }), { blocks: text });
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toMatch(/myspace|__proto__/i);
    expect((notMso(html).match(/>Website<\/a>/g) ?? []).length).toBe(2);
  });
  it('the list is capped at SOCIAL_ITEMS; empty block = nothing exported', () => {
    const many = Array.from({ length: 20 }, () => L('x', 'https://x.com/a'));
    expect((notMso(renderHtml(withSocial({ links: many }), { blocks: text })).match(/<a /g) ?? []).length).toBe(SOCIAL_ITEMS);
    expect(renderHtml(withSocial({ links: [] }), { blocks: text })).not.toContain('<!--[if !mso]><!--><div style="text-align');
  });
  it('email-lint: no findings (text buttons and icons)', () => {
    const links = Object.keys(SOCIAL_SERVICES).map((s) => L(s, s === 'email' ? 'mailto:hi@example.com' : `https://example.com/${s}`));
    for (const blocks of [text, icons]) {
      const r = lintEmail(renderHtml(withSocial({ links }), { blocks, title: 'Social' }));
      expect(r.findings.filter((f: { severity: string }) => f.severity !== 'info'), JSON.stringify(r.findings.slice(0, 3))).toEqual([]);
    }
  });
  it('plain text: "Name: (url)" per item, the name alone without a link', () => {
    const t = renderPlainText(withSocial({ links: [L('x', 'https://x.com/a'), L('facebook', '')] }), { blocks: text, links: 'inline' });
    expect(t).toContain('X: (https://x.com/a)');
    expect(t).toMatch(/^Facebook$/m);
  });
});

describe('mailcraft/social: audit', () => {
  it('warns about items without a link, an email item without mailto:, an empty block', () => {
    expect(issues(withSocial({ links: [L('x', ''), L('facebook', '#'), L('email', 'https://example.com/contact'), L('email', 'mailto:a@example.com'), L('email', '{{contact_email}}'), L('instagram', 'https://instagram.com/a')] }))).toEqual([
      'Social links: "X" has no link yet.',
      'Social links: "Facebook" has no link yet.',
      'Social links: "Email" is an email link but does not start with mailto: (https://example.com/contact).',
    ]);
    expect(issues(withSocial({ links: [] }))).toEqual(['Social links: The block has no links.']);
  });
  it('black icons on a dark-mode background: warned (icons only; text buttons carry their own fill)', () => {
    const d = withSocial({ links: [L('x', 'https://x.com/a')], color: 'black' }, (x) => { x.body.dark = { backgroundColor: '#121212', contentBackgroundColor: '#1e1e1e' }; });
    expect(issues(d, icons).some((m) => m.includes('Black icons are hard to see in dark mode'))).toBe(true);
    expect(issues(d, text).some((m) => m.includes('Black icons'))).toBe(false);
  });
  it('white icons on a light background: warned; on a dark row background: not (icons only; #144 m1)', () => {
    const d = withSocial({ links: [L('x', 'https://x.com/a')], color: 'white' });
    expect(issues(d, icons).some((m) => m.includes('White icons are hard to see on this background (contrast 1.00:1'))).toBe(true);
    expect(issues(d, text).some((m) => m.includes('White icons'))).toBe(false);
    d.rows[0].backgroundColor = '#1e3a5f';
    expect(issues(d, icons).some((m) => m.includes('White icons'))).toBe(false);
  });
  it('the size is at least 24px (target size)', () => {
    expect(notMso(renderHtml(withSocial({ links: [L('x', 'https://x.com/a')], size: 10 }), { blocks: icons }))).toContain('width="24" height="24"');
  });
  it('a required special link in a social item counts (url field of a list item, #125)', () => {
    const d = withSocial({ links: [L('website', '{{prefs_url}}')] });
    const req = (blocks?: typeof text) => auditDesign(d, { specialLinks: [{ label: 'Prefs', url: '{{prefs_url}}', required: true }], ...(blocks ? { blocks } : {}) }).filter((i) => i.code === 'link-required-missing');
    expect(req(text)).toEqual([]);
    expect(req()).toHaveLength(1); // (not registered: not exported)
  });
});

describe('mailcraft/social: in the editor', () => {
  let ed: EditorInstance | null = null;
  afterEach(() => { ed?.destroy(); ed = null; document.body.replaceChildren(); });

  it('palette tile; default items; the list titles show the service name (ja); a panel edit is one undo step', () => {
    const el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { locale: 'ja', design: withSocial({ links: [L('x', 'https://x.com/a'), L('email', 'mailto:a@example.com')] }), blocks: text });
    expect(el.querySelector('.mc-palette [data-block-type="mailcraft/social"]')?.textContent).toContain('SNS リンク');
    el.querySelector<HTMLElement>('.mc-block[data-id="s1"]')!.click();
    expect([...el.querySelectorAll('.mc-panel .mc-list-item .mc-list-title')].map((n) => n.textContent)).toEqual(['リンク 1 · X', 'リンク 2 · メール']);
    const label = el.querySelector<HTMLInputElement>('.mc-panel .mc-list-item[data-index="0"] input[data-attr="label"]')!;
    label.value = 'X(旧 Twitter)';
    label.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.querySelector('.mc-block[data-id="s1"]')!.textContent).toContain('X(旧 Twitter)');
    ed.undo();
    expect(ed.exportHtml()).toContain('>X</a>');
    expect(socialBlock.attributes.links.type === 'list' && socialBlock.attributes.links.default).toEqual([L('x'), L('instagram'), L('facebook')]);
  });
});
