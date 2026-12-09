import { describe, expect, it } from 'vitest';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { createSampleDesign } from '../src/templates/sample';
import { estimateTextWidth, msoFontStack, vmlColor } from '../src/core/render/mso';
import { renderBlockContent, renderHtml } from '../src/core/render';
import type { Block, Design } from '../src/core/types';
import { assertSafe } from './helpers/assertSafe';
import { htmlProblems } from './helpers/htmlCheck';

const one = (b: Block, ratios = [1], width = 600): Design => {
  const d = createDesign();
  d.body.contentWidth = width;
  const r = createRow(ratios);
  r.columns[0].blocks.push(b);
  d.rows.push(r);
  return d;
};
const count = (s: string, sub: string) => s.split(sub).length - 1;

describe('Outlook (MSO) document head', () => {
  const html = renderHtml(createSampleDesign());
  it('declares the VML / Office namespaces and 96 DPI', () => {
    expect(html).toMatch(/<html [^>]*xmlns:v="urn:schemas-microsoft-com:vml"/);
    expect(html).toMatch(/<html [^>]*xmlns:o="urn:schemas-microsoft-com:office:office"/);
    expect(html).toContain('<o:PixelsPerInch>96</o:PixelsPerInch>');
    expect(html).toContain('mso-line-height-rule:exactly');
  });
  it('conditional comments are balanced and the document has no parse errors', () => {
    expect(htmlProblems(html)).toEqual([]);
    expect(count(html, '<!--[if mso]>') + count(html, '<!--[if !mso]>')).toBe(count(html, '<![endif]-->'));
  });
  it('the MSO font rule targets only renderer-owned cells, so inline fonts set by authors still win', () => {
    const t = createBlock('text') as Extract<Block, { type: 'text' }>;
    t.html = '<p>a <span style="font-family:Georgia, serif">serif</span> <font face="Courier New">mono</font></p>';
    const out = renderHtml(one(t));
    const msoStyles = [...out.matchAll(/<!--\[if mso\]>[\s\S]*?<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('');
    // every rule that sets font-family must use only the .mc-font class selector (never span / p / a / div / font ...)
    const fontRules = [...msoStyles.matchAll(/([^{}]+)\{[^}]*font-family[^}]*\}/g)].map((m) => m[1].trim());
    expect(fontRules).toEqual(['.mc-font']);
    expect(out).toContain('<span style="font-family:Georgia, serif">serif</span>');
    expect(out).toContain('<tr><td class="mc-font" style="padding:');
    expect(out).toContain('<div class="mc-font" style="font-size:');
    const h = createBlock('heading') as Extract<Block, { type: 'heading' }>;
    expect(renderHtml(one(h))).toMatch(/<h1 class="mc-font" style="margin:0;/);
  });
  it('MSO font stack drops CSS-only system font keywords and anything outside the safe charset', () => {
    expect(msoFontStack("-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif")).toBe("'Segoe UI', Roboto, sans-serif");
    expect(msoFontStack('Arial;}</style><script>')).toBe('Arialstylescript');
  });
});

describe('multi-column rows', () => {
  it('stacking rows: inline-block columns with px max-width + MSO ghost table with px cells', () => {
    const d = createDesign();
    const r = createRow([1, 2]);
    r.padding = { top: 0, right: 30, bottom: 0, left: 30 };
    d.rows.push(r);
    const html = renderHtml(d);
    expect(html).toContain('<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="540"><tr><td width="180" valign="top" style="width:180px;"><![endif]-->');
    expect(html).toContain('<!--[if mso]></td><td width="360" valign="top" style="width:360px;"><![endif]-->');
    expect(html).toContain('<!--[if mso]></td></tr></table><![endif]-->');
    expect(html).toContain('class="mc-col" style="display:inline-block;width:100%;max-width:180px;');
    expect(htmlProblems(html)).toEqual([]);
  });
  it('column px widths never exceed the inner width (rounding down)', () => {
    const d = createDesign();
    d.rows.push(createRow([1, 1, 1]));
    const widths = [...renderHtml(d).matchAll(/max-width:(\d+)px;vertical-align:top/g)].map((m) => Number(m[1]));
    expect(widths).toEqual([200, 200, 200]);
    d.rows[0].ratios = [1, 1, 1, 1, 1, 1, 1];
    d.rows[0].columns = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, blocks: [] }));
    const w7 = [...renderHtml(d).matchAll(/max-width:(\d+)px;vertical-align:top/g)].map((m) => Number(m[1]));
    expect(w7.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(600);
  });
  it('non-stacking rows stay a percentage table (no ghost table needed)', () => {
    const d = createDesign();
    const r = createRow([1, 1]);
    r.stackOnMobile = false;
    d.rows.push(r);
    const html = renderHtml(d);
    expect(html).toContain('<td width="50%" valign="top"');
    expect(html).not.toContain('class="mc-col"');
  });
});

describe('images', () => {
  it('get a px width attribute from the column width, border=0 and display:block', () => {
    const img = createBlock('image') as Extract<Block, { type: 'image' }>;
    img.src = 'https://x.test/a.png';
    img.widthPercent = 50;
    img.padding = { top: 0, right: 10, bottom: 0, left: 10 };
    const html = renderHtml(one(img, [1, 1]));
    // column = 300px, minus 20px padding = 280px, 50% = 140px
    expect(html).toContain('width="140" border="0" class="mc-img" style="display:block;width:50%;max-width:140px;height:auto;margin:0 auto;');
  });
  it('the canvas (no export context) keeps the plain markup', () => {
    const img = createBlock('image') as Extract<Block, { type: 'image' }>;
    img.src = 'https://x.test/a.png';
    expect(renderBlockContent(img)).toContain('width="100%"');
    expect(renderBlockContent(img)).not.toContain('border="0"');
  });
});

describe('VML bulletproof buttons', () => {
  const btn = (o: Partial<Extract<Block, { type: 'button' }>> = {}) => ({ ...(createBlock('button') as Extract<Block, { type: 'button' }>), ...o });

  it('wrap a v:roundrect for Outlook and keep the HTML button for everyone else', () => {
    const html = renderHtml(one(btn({ text: 'Buy', href: 'https://x.test/?a=1&b=2', borderRadius: 6, fontSize: 16, innerPaddingY: 12, innerPaddingX: 28 })));
    expect(html).toMatch(/<!--\[if mso\]><table[^>]*><tr><td><v:roundrect [^>]*href="https:\/\/x\.test\/\?a=1&amp;b=2"[^>]*style="height:43px;v-text-anchor:middle;width:\d+px;" arcsize="14%" stroke="f" fillcolor="#2f6fed"><w:anchorlock\/><center [^>]*>Buy<\/center><\/v:roundrect><\/td><\/tr><\/table><!\[endif\]-->/);
    expect(html).toContain('<!--[if !mso]><!--><table role="presentation" align="center"');
    expect(html).toContain('</table><!--<![endif]-->');
  });
  it('escape the label and the URL inside the VML (no raw user data in the MSO comment)', () => {
    const html = renderHtml(one(btn({ text: '<![endif]--><script>x</script>', href: 'https://x.test/"><b>' })));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('"><b>');
    expect(html).toContain('&lt;![endif]--&gt;&lt;script&gt;');
    assertSafe(html);
    expect(htmlProblems(html)).toEqual([]);
  });
  it('drop unsafe URLs in the VML too', () => {
    const html = renderHtml(one(btn({ href: 'javascript:alert(1)' })));
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="#"');
  });
  it('size: never wider than the column, pill radius capped at 50%', () => {
    const html = renderHtml(one(btn({ text: 'x'.repeat(200), borderRadius: 100 }), [1, 1]));
    const m = /style="height:(\d+)px;v-text-anchor:middle;width:(\d+)px;" arcsize="(\d+)%"/.exec(html)!;
    expect(Number(m[2])).toBeLessThanOrEqual(300 - 40);
    expect(Number(m[3])).toBe(50);
  });
  it('transparent backgrounds become filled="f" (no solid black in Outlook)', () => {
    for (const bg of ['transparent', 'rgba(0,0,0,0)', 'rgb(0 0 0 / 0%)', '#0000', '#11223300', 'hsla(0, 0%, 0%, 0)']) {
      const html = renderHtml(one(btn({ backgroundColor: bg })));
      expect(html, bg).toContain('stroke="f" filled="f">');
      expect(html, bg).not.toContain('fillcolor=');
    }
    expect(renderHtml(one(btn({ backgroundColor: 'rgba(0,0,0,0.5)' })))).toContain('fillcolor="#000000"');
  });
  it('width is clamped to the column even when the column is narrower than the button height', () => {
    const d = one(btn({ fontSize: 60, innerPaddingY: 60, text: 'x' }), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 200);
    const m = /style="height:(\d+)px;v-text-anchor:middle;width:(\d+)px;"/.exec(renderHtml(d))!;
    expect(Number(m[1])).toBeGreaterThan(16);
    expect(Number(m[2])).toBe(1); // column 16px - 40px block padding -> 1px available
  });
  it('VML colors are converted to #rrggbb', () => {
    expect(vmlColor('hsl(0.5turn, 50%, 50%)')).toBe('#40bfbf');
    expect(vmlColor('hsl(3.14159rad, 50%, 50%)')).toBe('#40bfbf');
    expect(vmlColor('hsl(200grad 50% 50%)')).toBe('#40bfbf');
    expect(vmlColor('hsl(180deg, 50%, 50%)')).toBe('#40bfbf');
    expect(vmlColor('#abc')).toBe('#aabbcc');
    expect(vmlColor('#AABBCC80')).toBe('#aabbcc');
    expect(vmlColor('rgb(220, 38, 38)')).toBe('#dc2626');
    expect(vmlColor('rgba(0,0,0,.5)')).toBe('#000000');
    expect(vmlColor('hsl(0, 100%, 50%)')).toBe('#ff0000');
    expect(vmlColor('navy')).toBe('navy');
  });
  it('estimates CJK and upper-case / wide labels wider than lower-case ones', () => {
    expect(estimateTextWidth('特典を受け取る', 16)).toBeGreaterThan(estimateTextWidth('Claim it', 16));
    expect(estimateTextWidth('SUBSCRIBE NOW', 16)).toBeGreaterThan(estimateTextWidth('subscribe now', 16));
    expect(estimateTextWidth('WWW', 10)).toBeGreaterThanOrEqual(Math.ceil(3 * 0.95 * 10));
  });
  it('the canvas (no export context) has no MSO markup', () => {
    expect(renderBlockContent(btn())).not.toContain('<!--');
  });
});

describe('spacer / preheader', () => {
  it('spacer is a table cell with height (Outlook ignores div height)', () => {
    const sp = createBlock('spacer') as Extract<Block, { type: 'spacer' }>;
    sp.height = 40;
    expect(renderHtml(one(sp))).toContain('<td height="40" style="height:40px;');
  });
  it('preheader is hidden and followed by filler characters', () => {
    const d = createDesign();
    d.body.preheader = 'Hello <b>';
    const html = renderHtml(d);
    expect(html).toContain('mso-hide:all;">Hello &lt;b&gt;&zwnj;&#847;&nbsp;');
  });
  it('MSO comments in user html are still removed (only the renderer emits them)', () => {
    const h = createBlock('html') as Extract<Block, { type: 'html' }>;
    h.html = '<!--[if mso]><v:rect>evil</v:rect><![endif]--><p>ok</p>';
    const html = renderHtml(one(h));
    expect(html).not.toContain('v:rect');
    expect(html).toContain('<p>ok</p>');
  });
});
