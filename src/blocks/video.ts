/**
 * First-party block "mailcraft/video" (ROADMAP 3-5): a video teaser. Email cannot play video, so the block is a linked
 * thumbnail with a play prompt under it (a button or a caption link) that opens the video page. Built on the public
 * custom-block API (`defineBlocks`), so it renders the same way on the server and needs no core change.
 *
 *   import { createEditor, defineBlocks, renderHtml } from 'mailcraft';
 *   import { videoBlock, createVideoBlock } from 'mailcraft/blocks';
 *   const blocks = defineBlocks([videoBlock]);
 *   createEditor(el, { blocks });   renderHtml(design, { blocks });
 *
 * - No play mark is drawn over the image: that needs a CSS background or VML, which untrusted plugin markup cannot use
 *   and Outlook would not show. The prompt sits under the thumbnail instead.
 * - The export uses only what is stored. Typing or pasting a YouTube link in the panel fills in the thumbnail
 *   (https://i.ytimg.com/vi/<id>/hqdefault.jpg; recipients then load it from YouTube's image server), in the same undo
 *   step (`derive`). A thumbnail other than YouTube's own for the previous link is kept. For a YouTube link without a thumbnail (a design made
 *   elsewhere), the checks show the exact URL to paste. Hosts that want neither use
 *   `createVideoBlock({ youtubeThumbnails: false })`.
 */
import type { CustomAuditCtx, CustomBlockDefinition, CustomRenderCtx, SafeHtml } from '../core/index.js';
// a leaf module (no imports): the same alt-text check as the image block's (file names, camera names, generic words)
import { altLooksUnhelpful } from '../core/alt-text.js';

// a type, not an interface: `CustomBlockDefinition<A extends Attrs>` needs the implicit index signature of a type alias
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type VideoAttrs = {
  url: string; thumbnail: string; alt: string; title: string; duration: string;
  play: string; buttonText: string; buttonColor: string; buttonTextColor: string; radius: number; align: string; width: number;
};

export interface VideoBlockOptions {
  /**
   * Use YouTube's own thumbnail for a YouTube link (default true): fill it in when the link is typed or pasted in the
   * panel, and name it in the checks when a block has a YouTube link but no thumbnail.
   */
  youtubeThumbnails?: boolean;
  /**
   * The prompt text of a new block, e.g. `VIDEO_BUTTON_TEXT.ja` for a Japanese editor (default
   * `VIDEO_BUTTON_TEXT.en`). Stored in the block like any edit, so the export does not depend on the editor language.
   */
  buttonText?: string;
}

/** Default prompt texts per language, for `createVideoBlock({ buttonText })`. */
export const VIDEO_BUTTON_TEXT = { en: '▶ Watch the video', ja: '▶ 動画を見る' } as const;

/**
 * The video id of a YouTube watch / share / shorts / embed URL (11 characters of A-Z a-z 0-9 - _), or null. Only these
 * hosts and shapes are recognized, so nothing else ends up in the thumbnail URL.
 */
export function youtubeVideoId(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 500) return null;
  const m = /^https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/.exec(url.trim());
  return m ? m[1] : null;
}

/** The thumbnail of a YouTube video (480x360, letterboxed 16:9) on YouTube's image server. */
export const youtubeThumbnailUrl = (id: string): string => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

const hasLink = (url: string) => !!url.trim() && url.trim() !== '#';
/** Alt text that says nothing about the video. */
const WEAK_ALT = /^(image|img|picture|photo|thumbnail|thumb|video|movie|play|画像|写真|サムネイル|サムネ|動画|ビデオ|再生)$/i;
const SAYS_VIDEO = /video|movie|watch|play|youtube|vimeo|clip|film|動画|ビデオ|ムービー|再生|映像|視聴|ユーチューブ/i;

export function createVideoBlock(opts: VideoBlockOptions = {}): CustomBlockDefinition<VideoAttrs> {
  const ytHint = opts.youtubeThumbnails !== false;
  const defaultText = (opts.buttonText ?? '').trim().slice(0, 60) || VIDEO_BUTTON_TEXT.en;
  return {
    type: 'mailcraft/video',
    title: { en: 'Video', ja: '動画' },
    description: { en: 'A video thumbnail that links to the video', ja: '動画へリンクするサムネイル' },
    keywords: ['video', 'youtube', 'vimeo', 'movie', 'play', 'thumbnail', '動画', 'ビデオ', 'ムービー', 'ユーチューブ', '再生'],
    icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z"/>',
    attributes: {
      url: { type: 'url', default: '' },
      thumbnail: { type: 'url', default: '' },
      alt: { type: 'string', maxLength: 200 },
      title: { type: 'string', maxLength: 120 },
      duration: { type: 'string', maxLength: 12 },
      play: { type: 'enum', options: ['button', 'caption', 'none'], default: 'button' },
      buttonText: { type: 'string', default: defaultText, maxLength: 60 },
      buttonColor: { type: 'color', default: '#cc0000' },
      buttonTextColor: { type: 'color', default: '#ffffff' },
      radius: { type: 'number', min: 0, max: 40, default: 6 },
      align: { type: 'enum', options: ['left', 'center', 'right'], default: 'center' },
      width: { type: 'number', min: 20, max: 100, default: 100 },
    },
    panel: [
      { id: 'video', title: { en: 'Video', ja: '動画' }, fields: [
        { kind: 'url', key: 'url', label: { en: 'Video link', ja: '動画のリンク' }, placeholder: { en: 'https://www.youtube.com/watch?v=…', ja: 'https://www.youtube.com/watch?v=…' } },
        { kind: 'url', key: 'thumbnail', label: { en: 'Thumbnail image URL', ja: 'サムネイル画像の URL' }, placeholder: { en: 'https://', ja: 'https://' }, image: true },
        { kind: 'hint', text: ytHint
          ? { en: 'Email cannot play video: the thumbnail links to it. A YouTube link fills in YouTube\'s own thumbnail (recipients then load it from YouTube). You can also upload your own and paste its URL; it is kept when the link changes.', ja: 'メールでは動画を再生できないため、サムネイルから動画へリンクします。YouTube のリンクを入れると、YouTube のサムネイルが自動で入ります(受信者は YouTube の画像サーバーから読み込みます)。自前の画像の URL を貼っても構いません。その場合はリンクを変えてもそのまま残します。' }
          : { en: 'Email cannot play video: the thumbnail links to it.', ja: 'メールでは動画を再生できないため、サムネイルから動画へリンクします。' } },
        { kind: 'text', key: 'alt', label: { en: 'Alt text (what the video is)', ja: '代替テキスト(何の動画か)' }, mergeTags: false },
        { kind: 'text', key: 'title', label: { en: 'Title under the thumbnail (optional)', ja: 'サムネイルの下の見出し(任意)' } },
        { kind: 'text', key: 'duration', label: { en: 'Length, e.g. 3:12 (optional)', ja: '長さ(例 3:12、任意)' }, mergeTags: false },
        { kind: 'number', key: 'width', label: { en: 'Width (%)', ja: '幅(%)' } },
        { kind: 'align', key: 'align' },
      ] },
      { id: 'play', title: { en: 'Play prompt', ja: '再生の案内' }, fields: [
        { kind: 'select', key: 'play', label: { en: 'Prompt', ja: '案内' }, options: [['button', { en: 'Button', ja: 'ボタン' }], ['caption', { en: 'Text link', ja: '文字のリンク' }], ['none', { en: 'None', ja: 'なし' }]] },
        { kind: 'text', key: 'buttonText', label: { en: 'Text', ja: '文言' } },
        { kind: 'color', key: 'buttonColor', label: { en: 'Button color', ja: 'ボタンの色' } },
        { kind: 'color', key: 'buttonTextColor', label: { en: 'Button text color', ja: 'ボタンの文字色' } },
        { kind: 'number', key: 'radius', label: { en: 'Button corner radius (px)', ja: 'ボタンの角丸(px)' } },
      ] },
    ],
    render: (a, ctx) => renderVideo(a, ctx, defaultText),
    plainText(a, ctx) {
      // without a title, the alt text is the only thing that says what the video is (as a reader without images sees it)
      const label = [a.title.trim() || a.alt.trim(), promptText(a, defaultText)].filter(Boolean).join(': ');
      return ctx.line(hasLink(a.url) ? `${label} ${ctx.link(a.url.trim())}` : label);
    },
    audit: (a, ctx) => { auditVideo(a, ctx, ytHint); },
    derive: (a, { key, previous }) => (ytHint && key === 'url' ? deriveThumbnail(a, previous) : undefined),
    // the caption link and the title use the email's colors; the button has its own
    inheritsColor: (a) => ({ text: !!a.title.trim() || !!a.duration.trim(), link: a.play === 'caption' }),
  };
}

/** The default block (with the YouTube thumbnail hint). */
export const videoBlock: CustomBlockDefinition<VideoAttrs> = /* @__PURE__ */ createVideoBlock();

/**
 * The thumbnail after the video link changed: YouTube's own when the thumbnail is empty or is the previous link's YouTube
 * thumbnail (filled in before, so not chosen by the person editing); cleared when the link no longer is that video.
 * A thumbnail of the person's own is kept as it is.
 */
function deriveThumbnail(a: Pick<VideoAttrs, 'url' | 'thumbnail'>, previous: Pick<VideoAttrs, 'url'>): Partial<VideoAttrs> | undefined {
  const thumb = a.thumbnail.trim();
  const prevId = youtubeVideoId(previous.url);
  const ours = !thumb || (prevId !== null && thumb === youtubeThumbnailUrl(prevId));
  if (!ours) return undefined;
  const id = youtubeVideoId(a.url);
  const next = id ? youtubeThumbnailUrl(id) : '';
  return next === thumb ? undefined : { thumbnail: next };
}

const promptText = (a: VideoAttrs, fallback: string) => {
  const t = a.buttonText.trim() || fallback;
  return a.duration.trim() ? `${t} (${a.duration.trim()})` : t;
};

function renderVideo(a: VideoAttrs, ctx: CustomRenderCtx, defaultText: string): SafeHtml {
  const html: CustomRenderCtx['html'] = (strings, ...values) => ctx.html(strings, ...values);
  const align = (['left', 'center', 'right'].includes(a.align) ? a.align : 'center') as 'left' | 'center' | 'right';
  const href = hasLink(a.url) ? a.url.trim() : '#';
  const alt = a.alt.trim() || a.title.trim() || 'Video';
  const thumb = ctx.imageSrc(a.thumbnail.trim());
  const image = thumb
    ? ctx.image({ src: thumb, alt, href, widthPercent: Math.round(a.width), align })
    // no thumbnail yet: a placeholder on the canvas, nothing in the export (the checks say why)
    : ctx.export ? html`` : html`<p style="margin:0;padding:48px 12px;text-align:center;background-color:#f3f4f6;color:#6b7280;font-size:13px;">${'▶ ' + (a.alt.trim() || 'Video thumbnail')}</p>`;
  const title = a.title.trim() ? html`<p style="margin:12px 0 0;text-align:${align};font-size:16px;font-weight:700;line-height:1.4;">${a.title.trim()}</p>` : null;
  let prompt: SafeHtml | null = null;
  if (a.play === 'button') {
    prompt = html`<div style="padding-top:12px;">${ctx.button({ text: promptText(a, defaultText), href, backgroundColor: ctx.color(a.buttonColor, '#cc0000'), color: ctx.color(a.buttonTextColor, '#ffffff'), borderRadius: Math.round(a.radius), align, fontSize: 15 })}</div>`;
  } else if (a.play === 'caption') {
    prompt = html`<p style="margin:10px 0 0;text-align:${align};font-size:15px;line-height:1.5;"><a href="${ctx.url(href)}" style="font-weight:700;">${promptText(a, defaultText)}</a></p>`;
  } else if (a.duration.trim()) {
    prompt = html`<p style="margin:8px 0 0;text-align:${align};font-size:13px;">${a.duration.trim()}</p>`;
  }
  return html`${image}${title}${prompt}`;
}

function auditVideo(a: VideoAttrs, ctx: CustomAuditCtx, ytHint: boolean): void {
  // (the core puts the block title in front: "Video: ...")
  if (!hasLink(a.url)) ctx.report('warning', { en: 'The video link is missing.', ja: '動画のリンクがありません。' });
  if (!a.thumbnail.trim()) {
    const id = ytHint ? youtubeVideoId(a.url) : null;
    if (id) {
      const u = youtubeThumbnailUrl(id);
      ctx.report('warning', { en: `No thumbnail, so nothing is shown. For this YouTube video, paste ${u} into "Thumbnail image URL" (recipients load it from YouTube), or use your own image.`, ja: `サムネイルが無いため、何も表示されません。この YouTube の動画なら「サムネイル画像の URL」に ${u} を貼ってください(受信者は YouTube から読み込みます)。自前の画像でも構いません。` });
    } else ctx.report('warning', { en: 'No thumbnail, so nothing is shown. Add a thumbnail image URL.', ja: 'サムネイルが無いため、何も表示されません。サムネイル画像の URL を入れてください。' });
  }
  const pageId = a.thumbnail.trim() ? youtubeVideoId(a.thumbnail) : null;
  if (pageId) {
    // the video page pasted as the image (an easy mistake here): the panel says it cannot be loaded; say which image to use
    ctx.report('warning', { en: `The thumbnail is the YouTube page, not an image. Use ${youtubeThumbnailUrl(pageId)} (recipients load it from YouTube), or your own image.`, ja: `サムネイルが YouTube のページで、画像ではありません。${youtubeThumbnailUrl(pageId)} を使ってください(受信者は YouTube から読み込みます)。自前の画像でも構いません。` });
  }
  const alt = a.alt.trim();
  if (!alt && !a.title.trim()) ctx.report('warning', { en: 'Add alt text that says what the video is (it is also the link\'s name).', ja: '何の動画かを表す代替テキストを入れてください(リンクの名前にもなります)。' });
  else if (alt && (WEAK_ALT.test(alt) || altLooksUnhelpful(alt, a.thumbnail))) ctx.report('warning', { en: `The alt text "${alt}" does not say what the video is.`, ja: `代替テキスト「${alt}」では、何の動画かが伝わりません。` });
  if (a.play === 'none' && !SAYS_VIDEO.test(`${alt} ${a.title}`)) ctx.report('info', { en: 'Without a play prompt, say in the alt text or title that this opens a video.', ja: '再生の案内が無いときは、代替テキストか見出しで動画が開くことを伝えてください。' });
  if (a.play !== 'none' && !a.buttonText.trim()) ctx.report('warning', { en: 'The play prompt has no text.', ja: '再生の案内の文言が空です。' });
}
