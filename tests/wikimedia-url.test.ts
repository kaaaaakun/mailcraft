import { describe, expect, it } from 'vitest';
import { toDirectImageUrl } from '../src/core/wikimedia-url';

const fp = (host: string, file: string): string =>
  `https://${host}/wiki/Special:FilePath/${encodeURIComponent(file)}?width=1200`;

describe('toDirectImageUrl', () => {
  it('converts the owner-reported ja.wikipedia MediaViewer URL (percent-encoded ファイル:)', () => {
    const u =
      'https://ja.wikipedia.org/wiki/%E3%83%9A%E3%83%B3%E3%82%AE%E3%83%B3#/media/%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB:African_Penguin_at_Boulders_Beach_1.jpg';
    expect(toDirectImageUrl(u)).toBe(
      'https://ja.wikipedia.org/wiki/Special:FilePath/African_Penguin_at_Boulders_Beach_1.jpg?width=1200',
    );
  });

  it.each([
    ['https://en.wikipedia.org/wiki/Penguin#/media/File:Emperor_Penguin_Manchot_empereur.jpg', 'en.wikipedia.org', 'Emperor_Penguin_Manchot_empereur.jpg'],
    ['https://de.wikipedia.org/wiki/Pinguine#/media/Datei:Pygoscelis_papua.jpg', 'de.wikipedia.org', 'Pygoscelis_papua.jpg'],
    ['https://fr.wikipedia.org/wiki/Manchot#/media/Fichier:Manchot.png', 'fr.wikipedia.org', 'Manchot.png'],
    ['https://ru.wikipedia.org/wiki/X#/media/Файл:Пингвин.jpg', 'ru.wikipedia.org', 'Пингвин.jpg'],
    ['https://ja.wikipedia.org/wiki/ペンギン#/media/ファイル:ペンギン 写真.JPG', 'ja.wikipedia.org', 'ペンギン_写真.JPG'],
    ['https://ja.m.wikipedia.org/wiki/X#/media/File:A.webp', 'ja.wikipedia.org', 'A.webp'],
    ['http://en.wikipedia.org/wiki/X#/media/File:Logo.svg', 'en.wikipedia.org', 'Logo.svg'],
  ])('MediaViewer %s', (u, host, file) => {
    expect(toDirectImageUrl(u)).toBe(fp(host, file));
  });

  it.each([
    ['https://commons.wikimedia.org/wiki/File:African_Penguin_at_Boulders_Beach_1.jpg', 'commons.wikimedia.org', 'African_Penguin_at_Boulders_Beach_1.jpg'],
    ['https://commons.wikimedia.org/wiki/File:A%20b%20(c).jpeg?uselang=ja#Summary', 'commons.wikimedia.org', 'A_b_(c).jpeg'],
    ['https://commons.m.wikimedia.org/wiki/File:A.gif', 'commons.wikimedia.org', 'A.gif'],
    ['https://en.wikipedia.org/wiki/File:Local_only.png', 'en.wikipedia.org', 'Local_only.png'],
    ['https://ja.wikipedia.org/wiki/%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB:X.tif', 'ja.wikipedia.org', 'X.tif'],
    ['https://commons.wikimedia.org/w/index.php?title=File:A+b.png&oldid=1', 'commons.wikimedia.org', 'A_b.png'],
  ])('file page %s', (u, host, file) => {
    expect(toDirectImageUrl(u)).toBe(fp(host, file));
  });

  it('a + in the path or the fragment is a plus (C++), in title= a space (query encoding)', () => {
    expect(toDirectImageUrl('https://en.wikipedia.org/wiki/File:C++_logo.png')).toBe(fp('en.wikipedia.org', 'C++_logo.png'));
    expect(toDirectImageUrl('https://en.wikipedia.org/wiki/C%2B%2B#/media/File:C++.svg')).toBe(fp('en.wikipedia.org', 'C++.svg'));
    expect(toDirectImageUrl('https://en.wikipedia.org/w/index.php?title=File:A+b.png')).toBe(fp('en.wikipedia.org', 'A_b.png'));
  });
  it('localized file namespaces, any case; zh-yue / simple editions', () => {
    expect(toDirectImageUrl('https://de.wikipedia.org/wiki/Bild:A.png')).toBe(fp('de.wikipedia.org', 'A.png'));
    expect(toDirectImageUrl('https://en.wikipedia.org/wiki/image:A.png')).toBe(fp('en.wikipedia.org', 'A.png'));
    expect(toDirectImageUrl('https://zh-yue.wikipedia.org/wiki/X#/media/File:A.png')).toBe(fp('zh-yue.wikipedia.org', 'A.png'));
    expect(toDirectImageUrl('https://simple.m.wikipedia.org/wiki/File:A.png')).toBe(fp('simple.wikipedia.org', 'A.png'));
  });

  it('encodes characters that would break the path or query', () => {
    expect(toDirectImageUrl('https://commons.wikimedia.org/wiki/File:A%3Fb%23c%26d.jpg')).toBe(
      'https://commons.wikimedia.org/wiki/Special:FilePath/A%3Fb%23c%26d.jpg?width=1200',
    );
  });

  it.each([
    '',
    'not a url',
    'https://example.com/a.jpg',
    'https://upload.wikimedia.org/wikipedia/commons/b/b1/African_Penguin_at_Boulders_Beach_1.jpg',
    'https://commons.wikimedia.org/wiki/Special:FilePath/A.jpg?width=1200',
    'https://en.wikipedia.org/wiki/Penguin',
    'https://en.wikipedia.org/wiki/File:Document.pdf',
    'https://en.wikipedia.org/wiki/Penguin#/media/File:Clip.ogv',
    'https://en.wikipedia.org/wiki/Penguin#History',
    'https://en.wikipedia.org/wiki/X#/media/%E0%A4%A',
    'https://wikipedia.org.evil.example/wiki/File:A.jpg',
    'https://evilwikipedia.org/wiki/File:A.jpg',
    'javascript:alert(1)//en.wikipedia.org/wiki/File:A.jpg',
    'ftp://en.wikipedia.org/wiki/File:A.jpg',
    'data:image/png;base64,AAAA',
    // PR #139 review nits: only the file namespace, only wiki hosts
    'https://en.wikipedia.org/wiki/Category:Penguin.jpg',
    'https://en.wikipedia.org/wiki/Talk:A.png',
    'https://en.wikipedia.org/wiki/X#/media/Template:A.png',
    'https://phabricator.wikimedia.org/wiki/File:A.jpg',
    'https://meta.wikimedia.org/wiki/File:A.jpg',
    'https://upload.wikimedia.org/wiki/File:A.jpg',
  ])('leaves %j unchanged', (u) => {
    expect(toDirectImageUrl(u)).toBe(u);
  });

  it('returns the very same string when nothing matched (callers compare by !==)', () => {
    const u = '  https://example.com/a.png  ';
    expect(toDirectImageUrl(u)).toBe(u);
  });
});
