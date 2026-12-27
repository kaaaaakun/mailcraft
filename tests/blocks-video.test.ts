// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { auditDesign, createDesign, createEditor, createRow, defineBlocks, renderHtml, renderPlainText, type Design, type EditorInstance } from '../src';
import { createVideoBlock, VIDEO_BUTTON_TEXT, videoBlock, youtubeThumbnailUrl, youtubeVideoId, type VideoAttrs } from '../src/blocks';
import { lintEmail } from '../scripts/email-lint.mjs';

const blocks = defineBlocks([videoBlock]);
const noHint = defineBlocks([createVideoBlock({ youtubeThumbnails: false })]);
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const THUMB = 'https://cdn.example.com/video-thumb.jpg';

function withVideo(attrs: Partial<VideoAttrs> = {}): Design {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push({ id: 'v1', type: 'mailcraft/video', padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs });
  d.rows.push(r);
  return d;
}
const issues = (d: Design, b = blocks) => auditDesign(d, { blocks: b }).filter((i) => i.code === 'block-custom').map((i) => i.message);
const html = (attrs: Partial<VideoAttrs>, b = blocks) => renderHtml(withVideo(attrs), { blocks: b, title: 'Video' });

describe('mailcraft/video: YouTube ids', () => {
  it('recognizes watch / youtu.be / shorts / embed / live links; nothing else', () => {
    for (const u of [YT, 'https://youtu.be/dQw4w9WgXcQ?t=42', 'https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://youtube.com/embed/dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ']) {
      expect(youtubeVideoId(u), u).toBe('dQw4w9WgXcQ');
    }
    for (const u of ['https://evil.example/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://youtu.be/short', 'https://youtu.be/dQw4w9WgXcQx', 'https://youtu.be/dQw4w9WgX"Q', 'https://evilyoutube.com/watch?v=dQw4w9WgXcQ', 'https://evil.example/?u=https://youtu.be/dQw4w9WgXcQ', 'https://evil.example/r?to=https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', '{{video_url}}', 42, null]) {
      expect(youtubeVideoId(u), String(u)).toBeNull();
    }
    expect(youtubeThumbnailUrl('dQw4w9WgXcQ')).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  });
});

describe('mailcraft/video: render', () => {
  it('a linked thumbnail (alt, pixel width for Outlook) and the built-in button under it; no overlay, no background image', () => {
    const out = html({ url: YT, thumbnail: THUMB, alt: 'Autumn collection film', title: 'Behind the seams', duration: '3:12' });
    expect(out).toMatch(new RegExp(`<a href="${YT.replace(/[?.]/g, '\\$&')}"[^>]*><img [^>]*src="${THUMB}"[^>]*alt="Autumn collection film"`));
    expect(out).toMatch(/<img [^>]*width="\d+"/);
    expect(out).toContain('>Behind the seams</p>');
    expect(out).toContain('▶ Watch the video (3:12)');
    expect(out).not.toMatch(/background(-image)?:\s*url|background="/i);
  });
  it('export uses only what is stored: a YouTube link without a thumbnail exports no image (never i.ytimg implicitly)', () => {
    const out = html({ url: YT, alt: 'Film' });
    expect(out).not.toContain('i.ytimg.com');
    expect(out).not.toMatch(/<img [^>]*alt="Film"/);
  });
  it('the export never contains the canvas placeholder (no thumbnail)', () => {
    const out = html({ url: YT, alt: 'Autumn film' });
    expect(out).not.toContain('▶ Autumn film');
    expect(out).not.toContain('Video thumbnail');
  });
  it('a thumbnail that is a link but not an image URL (mailto: / tel:) exports no image', () => {
    for (const thumbnail of ['mailto:a@b.example', 'tel:+81312345678']) {
      const out = html({ url: YT, thumbnail, alt: 'Film' });
      expect(out, thumbnail).not.toMatch(/<img [^>]*alt="Film"/);
      expect(out, thumbnail).not.toContain(thumbnail);
      // the canvas treats it as "no thumbnail yet" (the placeholder), not as an image
      const blk = { id: 'v', type: 'mailcraft/video', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { url: YT, thumbnail, alt: 'Film' } } as never;
      const canvas = blocks.get('mailcraft/video')!.html(blk, undefined);
      expect(canvas, thumbnail).toContain('▶ Film</p>');
      expect(canvas, thumbnail).not.toMatch(/<img|data-mc-img-bad/);
    }
  });
  it('the default prompt text per host (createVideoBlock({ buttonText })); stored, so the export does not depend on the editor language', () => {
    const ja = defineBlocks([createVideoBlock({ buttonText: VIDEO_BUTTON_TEXT.ja })]);
    expect(html({ url: YT, thumbnail: THUMB, alt: 'Film' }, ja)).toContain('▶ 動画を見る');
    expect(ja.get('mailcraft/video')!.create('n1').attrs).toMatchObject({ buttonText: '▶ 動画を見る' });
    expect(html({ url: YT, thumbnail: THUMB, alt: 'Film', buttonText: 'Play' }, ja)).not.toContain('動画を見る');
  });
  it('caption / none prompts; width and align', () => {
    const cap = html({ url: YT, thumbnail: THUMB, alt: 'Film', play: 'caption', buttonText: '▶ Play' });
    expect(cap).toMatch(/<a href="[^"]+" style="font-weight:700">▶ Play<\/a>/);
    const none = html({ url: YT, thumbnail: THUMB, alt: 'Film', play: 'none', width: 50, align: 'left' });
    expect(none).not.toContain('Watch the video');
    expect(none).toMatch(/<img [^>]*width="\d+"/);
  });
  it('hostile input: unsafe links neutralized, text escaped', () => {
    const out = html({ url: 'javascript:alert(1)', thumbnail: 'javascript:alert(2)', alt: '"><script>x</script>', title: '<img src=x onerror=alert(1)>' });
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('<script>x');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
  it('email-lint: no findings for the three prompts', () => {
    for (const play of ['button', 'caption', 'none']) {
      const r = lintEmail(html({ url: YT, thumbnail: THUMB, alt: 'Film', title: 'Title', play }));
      expect(r.findings.filter((f: { severity: string }) => f.severity !== 'info'), play).toEqual([]);
    }
  });
  it('plain text without a title: the alt text says what the video is', () => {
    const text = (attrs: Record<string, unknown>) => renderPlainText(withVideo({ url: YT, thumbnail: THUMB, ...attrs }), { blocks, links: 'inline' });
    expect(text({ alt: 'Behind the seams' })).toContain('Behind the seams: ▶ Watch the video');
    expect(text({ alt: 'Same thing in other words', title: 'Behind the seams' })).not.toContain('other words'); // not said twice
    expect(text({})).toMatch(/^▶ Watch the video/);
  });

  it('plain text: "Title: prompt (url)"', () => {
    const t = renderPlainText(withVideo({ url: YT, thumbnail: THUMB, title: 'Behind the seams', duration: '3:12' }), { blocks, links: 'inline' });
    expect(t.replace(/\s+/g, " ")).toContain(`Behind the seams: ▶ Watch the video (3:12) (${YT})`);
  });
});

describe('mailcraft/video: audit', () => {
  it('a YouTube link without a thumbnail: the exact i.ytimg URL to paste; suppressed with youtubeThumbnails:false', () => {
    const d = withVideo({ url: YT, alt: 'Autumn film' });
    expect(issues(d)).toEqual([`Video: No thumbnail, so nothing is shown. For this YouTube video, paste https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg into "Thumbnail image URL" (recipients load it from YouTube), or use your own image.`]);
    expect(issues(d, noHint)).toEqual(['Video: No thumbnail, so nothing is shown. Add a thumbnail image URL.']);
  });
  it('missing link, missing / weak alt, prompt without text, none without saying video', () => {
    expect(issues(withVideo({ thumbnail: THUMB }))).toEqual([
      'Video: The video link is missing.',
      'Video: Add alt text that says what the video is (it is also the link\'s name).',
    ]);
    expect(issues(withVideo({ url: YT, thumbnail: THUMB, alt: 'thumbnail', buttonText: ' ' }))).toEqual([
      'Video: The alt text "thumbnail" does not say what the video is.',
      'Video: The play prompt has no text.',
    ]);
    expect(issues(withVideo({ url: YT, thumbnail: THUMB, alt: 'Autumn collection', play: 'none' }))).toEqual(['Video: Without a play prompt, say in the alt text or title that this opens a video.']);
    expect(issues(withVideo({ url: YT, thumbnail: THUMB, alt: 'Autumn collection film' }))).toEqual([]);
  });
  it('the YouTube page pasted as the thumbnail: points to the image URL', () => {
    expect(issues(withVideo({ url: YT, thumbnail: 'https://youtu.be/dQw4w9WgXcQ', alt: 'Autumn film' }))).toEqual([
      'Video: The thumbnail is the YouTube page, not an image. Use https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg (recipients load it from YouTube), or your own image.',
    ]);
  });
  it('file / camera names as alt text are flagged like on the image block; video words count as saying it is a video', () => {
    for (const alt of ['IMG_1234.jpg', 'DSC_0042', 'video-thumb']) {
      expect(issues(withVideo({ url: YT, thumbnail: THUMB, alt })), alt).toEqual([`Video: The alt text "${alt}" does not say what the video is.`]);
    }
    for (const alt of ['Our YouTube clip of the launch', 'Launch film', 'Vimeo: the launch', '新作の映像', '3 分で視聴できます']) {
      expect(issues(withVideo({ url: YT, thumbnail: THUMB, alt, play: 'none' })), alt).toEqual([]);
    }
  });
  it('the video link counts for a required special link', () => {
    const d = withVideo({ url: '{{video_url}}', thumbnail: THUMB, alt: 'Film' });
    expect(auditDesign(d, { blocks, specialLinks: [{ label: 'Video', url: '{{video_url}}', required: true }] }).filter((i) => i.code === 'link-required-missing')).toEqual([]);
  });
});

describe('mailcraft/video: derive (the thumbnail follows a YouTube link)', () => {
  const derive = (b = blocks) => (a: Partial<VideoAttrs>, prev: Partial<VideoAttrs>) => b.get('mailcraft/video')!.derive({ url: '', thumbnail: '', ...a }, { url: '', thumbnail: '', ...prev }, 'url');
  const AUTO = youtubeThumbnailUrl('dQw4w9WgXcQ');
  const OTHER = 'https://youtu.be/9bZkp7q19f0';
  it('fills an empty thumbnail; follows a new YouTube link; clears its own when the link is no longer YouTube', () => {
    expect(derive()({ url: YT }, {})).toEqual({ thumbnail: AUTO });
    expect(derive()({ url: OTHER, thumbnail: AUTO }, { url: YT, thumbnail: AUTO })).toEqual({ thumbnail: youtubeThumbnailUrl('9bZkp7q19f0') });
    expect(derive()({ url: 'https://vimeo.com/1', thumbnail: AUTO }, { url: YT, thumbnail: AUTO })).toEqual({ thumbnail: '' });
  });
  it('keeps a thumbnail of your own; nothing when nothing changes; nothing with youtubeThumbnails:false', () => {
    expect(derive()({ url: YT, thumbnail: THUMB }, { url: '', thumbnail: THUMB })).toBeNull();
    expect(derive()({ url: 'https://vimeo.com/1', thumbnail: THUMB }, { url: YT, thumbnail: THUMB })).toBeNull();
    // the same video, another form of its link: the thumbnail is already right
    expect(derive()({ url: 'https://youtu.be/dQw4w9WgXcQ', thumbnail: AUTO }, { url: YT, thumbnail: AUTO })).toBeNull();
    expect(derive()({ url: 'https://vimeo.com/1' }, {})).toBeNull();
    expect(derive(noHint)({ url: YT }, {})).toBeNull();
  });
});

describe('mailcraft/video: in the editor', () => {
  let ed: EditorInstance | null = null;
  afterEach(() => { ed?.destroy(); ed = null; document.body.replaceChildren(); });
  it('palette tile (ja); the canvas placeholder without a thumbnail; a panel edit is one undo step', () => {
    const el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { locale: 'ja', design: withVideo({ url: YT, alt: '秋の新作ムービー' }), blocks });
    expect(el.querySelector('.mc-palette [data-block-type="mailcraft/video"]')?.textContent).toContain('動画');
    expect(el.querySelector('.mc-block[data-id="v1"]')!.textContent).toContain('▶ 秋の新作ムービー');
    el.querySelector<HTMLElement>('.mc-block[data-id="v1"]')!.click();
    const thumb = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="thumbnail"]')!;
    thumb.value = THUMB;
    thumb.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.querySelector(`.mc-block[data-id="v1"] img[src="${THUMB}"]`)).not.toBeNull();
    ed.undo();
    expect(el.querySelector('.mc-block[data-id="v1"] img')).toBeNull();
  });
  it('the thumbnail is an image URL field (`image: true`): web page warning, full-width fixed and kept', () => {
    const el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { locale: 'en', design: withVideo({ url: YT, alt: 'Film' }), blocks });
    el.querySelector<HTMLElement>('.mc-block[data-id="v1"]')!.click();
    const thumb = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="thumbnail"]')!;
    const commit = (v: string) => { thumb.value = v; thumb.dispatchEvent(new Event('input', { bubbles: true })); thumb.dispatchEvent(new Event('change', { bubbles: true })); };
    // the thumbnail's own message box (the video link field has its own one above it)
    const box = () => el.querySelector(`.mc-panel .mc-imgurl-msg[id^="mc-imgurl-"]`)!;
    const stored = () => (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: VideoAttrs }).attrs.thumbnail;
    expect(box()).not.toBeNull();
    expect(thumb.getAttribute('aria-describedby')).toContain(box().id);
    commit('https://en.wikipedia.org/wiki/Video');
    expect(stored()).toBe('https://en.wikipedia.org/wiki/Video');
    expect(box().textContent).toContain('looks like a web page');
    commit('ｈｔｔｐｓ：／／ｃｄｎ．ｅｘａｍｐｌｅ．ｃｏｍ/t.jpg');
    expect(stored()).toBe('https://cdn.example.com/t.jpg');
    expect(box().textContent).toContain('full-width');
  });

  // ROADMAP 3-3 (stage 1): the plugin's `derive` fills the thumbnail in the same undo step as the link
  const mountWith = (attrs: Partial<VideoAttrs>, opts: { lock?: 'content' | 'none'; b?: typeof blocks } = {}) => {
    const el = document.createElement('div');
    document.body.append(el);
    const d = withVideo(attrs);
    if (opts.lock) (d.rows[0].columns[0].blocks[0] as unknown as { lock: object }).lock = { edit: opts.lock };
    ed = createEditor(el, { locale: 'en', design: d, blocks: opts.b ?? blocks, ...(opts.lock ? { locking: 'enforce' as const } : {}) });
    el.querySelector<HTMLElement>('.mc-block[data-id="v1"]')!.click();
    return el;
  };
  const stored = () => (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: VideoAttrs }).attrs;
  const typeUrl = (el: HTMLElement, v: string, commit = false) => {
    const url = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="url"]')!;
    url.value = v;
    url.dispatchEvent(new Event('input', { bubbles: true }));
    if (commit) url.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const live = (el: HTMLElement) => el.querySelector('.mc-live')?.textContent.replace(/\u200b/g, '') ?? '';
  const AUTO = youtubeThumbnailUrl('dQw4w9WgXcQ');
  it('a YouTube link fills the thumbnail in the same undo step, said once; only the thumbnail field is rebuilt', () => {
    const el = mountWith({ alt: 'Film' });
    const url = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="url"]')!;
    const thumb = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="thumbnail"]')!;
    const scroll = el.querySelector('.mc-panel > .mc-panel-scroll');
    url.focus();
    typeUrl(el, YT);
    expect(stored()).toMatchObject({ url: YT, thumbnail: AUTO });
    expect(el.querySelector(`.mc-block[data-id="v1"] img[src="${AUTO}"]`)).not.toBeNull();
    expect(live(el)).toBe('Also updated: Thumbnail image URL.');
    // the thumbnail field shows it at once; the panel is not re-rendered (that would swallow the next click), and the
    // field being typed in keeps focus
    expect(el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="thumbnail"]')!.value).toBe(AUTO);
    expect(el.querySelector('.mc-panel input[data-attr="thumbnail"]')).not.toBe(thumb);
    expect(el.querySelector('.mc-panel input[data-attr="url"]')).toBe(url);
    expect(document.activeElement).toBe(url);
    expect(el.querySelector('.mc-panel > .mc-panel-scroll')).toBe(scroll);
    ed!.undo(); // one step: both back as they were (not stored at all)
    expect(stored()).toEqual({ alt: 'Film' });
  });
  it('the rebuilt thumbnail field drops the message of the value it held before', () => {
    const el = mountWith({ alt: 'Film' });
    const thumb = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="thumbnail"]')!;
    thumb.value = 'javascript:alert(1)';
    thumb.dispatchEvent(new Event('input', { bubbles: true }));
    thumb.dispatchEvent(new Event('change', { bubbles: true }));
    const box = () => el.querySelector(`.mc-panel .mc-imgurl-msg[id^="mc-imgurl-"]`)!;
    expect(box().textContent).not.toBe('');
    typeUrl(el, YT);
    const fresh = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="thumbnail"]')!;
    expect(fresh.value).toBe(AUTO);
    expect(fresh.getAttribute('aria-invalid')).toBeNull();
    expect(box().textContent).toBe('');
  });
  it('a thumbnail of your own is kept; a link that is no longer YouTube clears the filled-in one', () => {
    let el = mountWith({ thumbnail: THUMB, alt: 'Film' });
    typeUrl(el, YT);
    expect(stored().thumbnail).toBe(THUMB);
    expect(live(el)).toBe('');
    ed!.destroy();
    document.body.replaceChildren();
    el = mountWith({ url: YT, thumbnail: AUTO, alt: 'Film' });
    typeUrl(el, 'https://vimeo.com/76979871');
    expect(stored().thumbnail).toBe('');
  });
  it('content-only locked: the link is content, so the thumbnail still follows it; youtubeThumbnails:false fills nothing', () => {
    let el = mountWith({ alt: 'Film' }, { lock: 'content' });
    typeUrl(el, YT);
    expect(stored()).toMatchObject({ url: YT, thumbnail: AUTO });
    ed!.destroy();
    document.body.replaceChildren();
    el = mountWith({ alt: 'Film' }, { b: noHint });
    typeUrl(el, YT);
    expect(stored()).toMatchObject({ url: YT, thumbnail: '' });
  });
});
