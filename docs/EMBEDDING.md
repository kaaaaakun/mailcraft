# 🧩 埋め込みガイド(Embed SDK)

Mailcraft を「Unlayer のように」自分のアプリへ埋め込むための SDK(`src/embed/`)の解説です。
Unlayer の `unlayer.init()` / `editor.exportHtml(cb)` に慣れた人がそのまま書けることと、Promise・型付きで素直に使えることの両立を目指しています。

> 低レベル API の `createEditor()`(README「Usage」)はそのまま使えます。SDK はその上に載る薄いアダプターです。

---

## 1. 全体像

```
 ┌──────────────────────── ホストアプリ (あなたのページ) ─────────────────────────┐
 │                                                                              │
 │   your code ──init / loadDesign / exportHtml──▶ ┌────────────────────────┐   │
 │             ◀──── events (design:updated …) ─── │ MailcraftInstance (SDK) │   │
 │                                                 └───────────┬────────────┘   │
 │                                     isolation: 'none'      │  isolation: 'iframe'
 │                              ┌──────────────────────────────┼──────────────┐ │
 │                              ▼                              ▼              │ │
 │                    ┌──────────────────┐          ┌───────────────────┐     │ │
 │                    │ backend.ts        │          │ host.ts (Peer)     │     │ │
 │                    │ createEditor() を │          │ postMessage client │     │ │
 │                    │ 同じページに直接  │          └─────────┬─────────┘     │ │
 │                    └──────────────────┘                    │ postMessage    │ │
 └────────────────────────────────────────────────────────────┼──────────────┘ │
                                                               ▼
                                      ┌─────────── <iframe> (同一 or 別オリジン) ──────────┐
                                      │ frame.ts startFrame() ── Peer ── backend.ts        │
                                      │                                   └ createEditor() │
                                      └───────────────────────────────────────────────────┘
```

- **どちらのモードでもインスタンス API は同じ**です。`isolation` を切り替えてもホスト側のコードは変わりません(全メソッドが Promise を返すのはこのため)。
- `backend.ts` が「リクエスト名 → 処理」の表を持ち、インラインでは直接呼び、iframe では postMessage 越しに呼びます。処理は 1 か所だけです。

### どちらのモードを選ぶ?

| | `isolation: 'none'`(既定) | `isolation: 'iframe'` |
| --- | --- | --- |
| 導入の手軽さ | ◎ script タグ 1 本 | ○ エディタ用ページ(`frameUrl`)を用意 or `scriptUrl` で srcdoc |
| CSS の干渉 | ホストの CSS と同じ DOM(`.mc-` 接頭辞で回避) | 完全に分離 |
| JS の分離 | 同じ realm | 別 realm。**セキュリティ境界になるのは別オリジンの `frameUrl` だけ**(エディタ側の不具合がホストの Cookie/DOM に届かない)。srcdoc や同一オリジンの `frameUrl` は CSS / グローバル変数の分離のみ |
| 速度 | 最速 | メッセージ往復ぶん(数 ms) |

---

## 2. 使い方

### 2.1 script タグ(UMD)

```html
<link rel="stylesheet" href="mailcraft.css">
<div id="editor-container" style="height: 100vh"></div>
<script src="mailcraft.umd.js"></script>   <!-- dist/mailcraft.umd.cjs をリネーム可 -->
<script>
  const editor = mailcraft.init({           // window.mailcraft === window.Mailcraft
    id: 'editor-container',
    displayMode: 'email',
    locale: 'ja',
    appearance: { theme: 'modern_dark' },
  });

  editor.addEventListener('editor:ready', () => editor.loadDesign(savedJson));
  editor.addEventListener('design:updated', ({ design }) => autosave(design)); // 300ms デバウンス

  // Unlayer と同じコールバック形式
  editor.exportHtml((data) => { const { html, design } = data; send(html); });
</script>
```

### 2.2 ESM / TypeScript

```ts
import { createMailcraft } from 'mailcraft';
import 'mailcraft/style.css';

const editor = createMailcraft({ container: el, design, updateDebounceMs: 500 });
await editor.ready;
const { html, design: json, warnings } = await editor.exportHtml({ title: 'Newsletter' });
if (warnings.length) console.warn(warnings); // 例: data-image(base64 画像)、html-sanitized、custom-block-missing(プラグインの無いカスタムブロック。出力されない)
```

### 2.2.1 React(`mailcraft/react`)

`react-email-editor` に相当するラッパーです。中身は 2.2 の `createMailcraft` なので、`mode="iframe"` でも同じ API で使えます。

```tsx
import { MailcraftEditor, type MailcraftEditorApi } from 'mailcraft/react';
import 'mailcraft/style.css';

const ref = useRef<MailcraftEditorApi>(null);
<MailcraftEditor ref={ref} design={initial} onChange={(design) => save(design)} onReady={(api) => api.setLocale('ja')} />;
const { html } = await ref.current!.exportHtml();
```

```
 React                                  mailcraft/react                     mailcraft(コア)
 ─────                                  ───────────────                     ──────────────
 render ──▶ <div data-mailcraft-react>  (SSR ではここまで。window に触れない)
 useEffect(mount) ─────────────────────▶ createMailcraft({ container, ... }) ─▶ createEditor / iframe
 props: locale/theme/appearance/layout ▶ setLocale / setTheme / setAppearance / setLayout(作り直さない)
 props: statusBar/messages/maxImageBytes/updateDebounceMs ▶ setOptions(作り直さない)
 props: mergeTags/mergeTagSyntax ────────▶ setMergeTags(作り直さない)
 props: media / sections / revisions(アダプタ)、autosave の関数 ─▶ 毎回新しいオブジェクトでも作り直さない(呼び出しは常に最新のアダプタへ)
 props: mode / frameUrl / scriptUrl / styleUrl / frameOrigin / iframeAttributes、templates / patterns の id、media / sections の有無と任意メソッド(delete / update / rename)の有無、live prop を undefined に戻す
        ──▶ saveDesign(保留中の onChange を先に通知)→ destroy → createMailcraft({ design: 取得したデザイン })
            (作業内容は引き継ぐ。undo 履歴だけリセット)
            saveDesign は 2 秒(timeoutMs が小さければそれ)でタイムアウト。応答がなければ最後の onChange の
            デザインから作り直すので、その onChange 以降の編集はすべて失われ(編集し続けると onChange は
            後ろへずれ続けるので updateDebounceMs 分とは限らない)、onError に MailcraftError('recreate-save-timeout')
            が届く(アンマウント時も同じで、最大 2 秒後に届く。インラインでは起きない)
 props: design 変更 ───────────────────▶ onChange で返したものと同じなら無視、違えば loadDesign
 SDK 'design:updated' ─────────────────▶ onChange(design, type) → onAudit(差分があれば)
 useEffect(cleanup) ───────────────────▶ destroy()(StrictMode の 2 回マウントでも 1 つだけ残る。仮のアンマウント前の ref 呼び出しは次のエディタへ回す)
```

- **非制御を推奨**: `design` は初期値として渡し、保存は `onChange` で行う。`onChange` の値を state 経由で `design` に戻しても、エコーは検出されて再読み込みしない。外部から別のデザインを入れたときだけ `loadDesign`(undo 履歴はリセット)。1 秒に 5 回を超えて再読み込みが続くと、開発時に警告を出す。
- **テンプレートの内容変更**: `templates` は作成時に 1 回だけ読む。作り直しの判定は id だけなので、同じ id のまま内容を変えても反映されない。新しい内容を出すには id を変えるか、再マウントする(React の `key` を変えるなど)。
- **`media` / `sections`**: アダプタはホストのページ(React 側)で動き、iframe モードでもフレームへは postMessage の中継だけが渡る(§3.5 / §3.6)。描画ごとに新しいオブジェクトを渡しても作り直さず、呼び出しは常に最新のアダプタへ届く。
- 詳細(props / ref メソッド / フック `useMailcraft`)は README の「React」を参照。サンプル: `examples/react`(`npm run build:examples`)。

### 2.3 iframe 分離

**(a) エディタ用ページを別に置く(推奨・別オリジン可)** — 例: `examples/embed-frame.html`

```html
<!-- https://editor.example.com/frame.html -->
<link rel="stylesheet" href="mailcraft.css">
<script src="mailcraft.umd.js"></script>
<script>
  mailcraft.startFrame({ allowedOrigins: ['https://app.example.com'] }); // 埋め込みを許すホストを列挙(必須)
</script>
```

```js
// https://app.example.com
const editor = mailcraft.init({
  id: 'editor-container',
  isolation: 'iframe',
  frameUrl: 'https://editor.example.com/frame.html', // frameOrigin は既定でこの URL のオリジン
});
```

**(b) 同一オリジンの srcdoc を SDK に作らせる** — ファイルを増やしたくない場合

```js
mailcraft.init({ id: 'editor-container', isolation: 'iframe', scriptUrl: '/assets/mailcraft.umd.js', styleUrl: '/assets/mailcraft.css' });
```

> (b) は srcdoc 内でインライン `<script>` を 1 つ実行します。ホストの CSP が `script-src 'unsafe-inline'` を許さない場合は (a) を使ってください。
>
> ⚠️ **srcdoc 方式はセキュリティ境界ではありません。** srcdoc の iframe はホストと同じオリジンなので、iframe 内のコードは `window.parent.document` や Cookie にそのままアクセスできます。得られるのは CSS とグローバル変数の分離だけです。エディタを信頼できないコードから隔離したい場合は、(a) で**別オリジン**の `frameUrl` を使ってください。

**エディタ側ページの推奨設定(多層防御)**: (a) のフレームページは、HTTP レスポンスヘッダーで埋め込みを許すホストを限定してください。

```
Content-Security-Policy: frame-ancestors https://app.example.com
```

`allowedOrigins` のチェックで、許可されていないホストに埋め込まれてもエディタは起動しません。`frame-ancestors` を付けると、そもそもページが表示されなくなります(クリックジャッキング対策にもなります)。

---

## 3. API リファレンス

### 3.1 `mailcraft.init(options)` / `createMailcraft(options)`

| オプション | 型 | 説明 |
| --- | --- | --- |
| `id` / `container` | `string` / `HTMLElement` | どちらか必須。`id` は `#` 付きでも可 |
| `design` | `Design` | 初期デザイン。`validateDesign` で検証・正規化され、修正内容は `design:loaded` の `warnings` に入る |
| `locale` / `messages` | | UI 言語・辞書の上書き(`createEditor` と同じ) |
| `appearance` | `{ theme }` | `'light' \| 'dark'` と Unlayer 名(`modern_light` / `modern_dark` / `classic_*` / `default`)、または部分テーマ |
| `theme` | `Partial<MailcraftTheme>` | エディタ外観(`appearance` より優先してマージ) |
| `layout` | `MailcraftLayoutInput` | ペイン配置(README「Layout」) |
| `statusBar` | `boolean` | `false` でキャンバス下のステータスバー(選択位置のパンくず)を出さない(既定 `true`) |
| `updateDebounceMs` | `number` | `design:updated` のデバウンス(既定 300、上限 10000。0 でも非同期に 1 回へまとめる) |
| `maxImageBytes` | `number` | 受け付ける画像の最大サイズ(既定 5 MB。形式は PNG / JPEG / GIF / WebP)。iframe モードでは、ホスト側でも同じ条件で再チェックする |
| `templates` | `EditorTemplate[]` | テンプレートギャラリーに出すテンプレート(`mailcraft/templates` の `starterTemplates` や独自のもの。README「Template gallery」)。指定すると空のキャンバスに「テンプレートから始める」が出る。**SDK 側で純粋なデータに変換してから渡す**(`create()` はここで `locale` を渡して 1 回だけ呼ぶ。関数は postMessage を越えられないため)。エディタ側は `id` / `name` / `description` / `category` / `tags`(文字列、長さ上限あり)と、`validateDesign` を通したデザインだけを受け取る(最大 200 件)。**データ化は初期化時の 1 回だけ**なので、あとで `setLocale` してもテンプレートの文面(`create({ locale })` で作った本文)は切り替わらない(名前・説明が `{ en, ja }` なら表示は切り替わる) |
| `patterns` | `EditorPattern[]` | インサーターの「パターン」タブとスラッシュに出すパターン(`mailcraft/templates` の `starterPatterns` や独自のもの。README「Patterns」)。`templates` と同じく **SDK 側で純粋なデータに変換**(`create({ locale })` を 1 回だけ呼んで行にする)。**文言の言語は init 時の `locale` で固定**: 後から `setLocale('ja')` しても、パターン名の表示は切り替わるが挿入される本文は init 時の言語のまま(行はもう関数ではなくデータのため)。言語ごとに文言を変えたいときは、`setLocale` と一緒に作り直す(React なら `locale` を `key` に含める / 素の SDK なら `destroy()` して `patterns` を含め新しい `locale` で `init` し直す)。インラインモードは挿入のたびに `create({ locale })` を呼ぶので、現在の言語になる。エディタ側は `id` / `name` / `description` / `category` / `tags` と、検証・無害化した行だけを受け取る(最大 200 件)。React では `patterns` プロパティ(id が変わると作り直し) |
| `imageUploader` | `(file) => Promise<string>` | 画像アップロード(`registerCallback('image')` が優先) |
| `imageEditor` | `boolean \| { webp?: boolean }` | 画像の簡易編集(切り抜き・回転・注目点・表示幅と 2 倍画素。README「Image editing lite」)。既定はオン、`false` で隠す。`{ webp: true }` で出力形式に WebP を加える(既定は JPEG / PNG のみ)。編集はエディタ側(iframe モードではフレーム内)の canvas で行い、結果は通常のアップロード経路(`media` → `imageUploader` → data URL)で新しい画像として保存する。元画像のサーバーが CORS で読み取りを許可していないと編集できない |
| `media` | `MediaAdapter` | メディアライブラリ(§3.5)。指定するとアップロードもこれを通る(`imageUploader` / `registerCallback('image')` より優先)。iframe モードでもアダプタは **ホスト側** で動く |
| `displayMode` | `'email'` | Unlayer 互換。`'email'` 以外はエラー |
| `projectId` | | Unlayer 互換。受け取って無視(アカウント不要) |
| `blocks` | `BlockRegistry` | カスタムブロック(`defineBlocks`、[PLUGINS.md](PLUGINS.md))。**inline モードだけ**。iframe モードではフレーム側のページで `startFrame({ allowedOrigins, blocks })` に渡す(関数は postMessage を越えられないため。ホストにプラグインのコードは不要) |
| `isolation` | `'none' \| 'iframe'` | 既定 `'none'` |
| `frameUrl` | `string` | iframe モード: `startFrame` を実行するページ(http(s) のみ) |
| `scriptUrl` / `styleUrl` | `string` | iframe モード: srcdoc 方式 |
| `frameOrigin` | `string` | 受け付ける iframe のオリジン。既定は `frameUrl` のオリジン(srcdoc ならこのページのオリジン)。`'*'` はチェック無効(非推奨・明示オプトイン)。`'null'`(不透明オリジン)を指定すると `opaque-origin` エラーになる |
| `timeoutMs` / `readyTimeoutMs` | `number` | 1 リクエストの待ち時間(既定 10 秒) / 起動待ち(既定 30 秒) |
| `iframeAttributes` | `Record<string,string>` | `title` / `allow` / `sandbox` 等。`src` `srcdoc` `name` と `on*` は無視する。**`sandbox` を付ける場合は `allow-scripts allow-same-origin` が必須**。どちらかが欠けると `opaque-origin` エラーを即座に投げる(不透明オリジンのフレームは postMessage の宛先を安全に指定できないため非対応) |

### 3.2 インスタンス

| メソッド | 戻り値 | 備考 |
| --- | --- | --- |
| `ready` | `Promise<void>` | `editor:ready` で解決。起動失敗(`timeout` / `opaque-origin`)や、ready 前の `destroy()`(`destroyed`。React StrictMode の mount → unmount など)で reject。起動に失敗した時点でメッセージの受信も止まる |
| `loadDesign(json)` | `Promise<{ warnings }>` | 細かな不正(範囲外の値、未知のブロックなど)は正規化して `warnings` で報告する。**オブジェクトでない値や `rows` が配列でない値は `invalid-design` で reject し、現在のデザインを保つ**(編集中の内容が黙って消えるのを防ぐ)。`design:updated` は発火しない。初期オプションの `design` も同じ基準で、`init` が同期的に例外を投げる |
| `saveDesign(cb?)` | `Promise<Design>` | Unlayer 互換のコールバックも可 |
| `exportHtml(cb?, opts?)` / `exportHtml(opts?)` | `Promise<{ html, design, warnings }>` | `opts`: `title`, `trustedHtml` |
| `undo()` / `redo()` | `Promise<void>` | |
| `getHistory()` / `goToHistory(index)` | `Promise` | undo 履歴(翻訳済みラベル・時刻、古い順)と適用済みの数 / 指定位置へ移動(0 = 読み込んだ時点) |
| `setLocale(code)` / `setTheme(partial)` / `setAppearance({ theme })` / `setLayout(partial)` / `getLayout()` | `Promise` | |
| `setMergeTags(mergeTags, syntax?)` | `Promise` | 差し込みタグの一覧を差し替え(デザインは変えない)。初期値は `mergeTags` / `mergeTagSyntax` オプション |
| `setOptions({ statusBar, messages, maxImageBytes, updateDebounceMs })` | `Promise` | 作成時オプションを作り直さずに変更(デザイン・選択・undo 履歴はそのまま)。指定したキーだけ変わり、`undefined` は既定値に戻す。`updateDebounceMs` を変えると保留中の `design:updated` は先に送られる |
| `audit({ subject?, locale?, disable?, placeholders? })` | `Promise<{ issues, counts }>` | 送信前チェック(`auditDesign`)を現在のデザインに実行。`exportHtml` の前に呼んでエラーがあれば止める、などに使う。メッセージはプレーンテキスト(`textContent` で表示)。postMessage 越しでは上記 4 項目だけが通る。`createEditor().audit()` は `AuditIssue[]` を返すが、SDK は `exportHtml`(エディタは文字列、SDK は `{ html, design, warnings }`)と同じく結果をオブジェクト `{ issues, counts }` で返す |
| `openTemplateGallery()` | `Promise<void>` | テンプレートギャラリーを開く(`templates` オプションがなければ何もしない)。適用は undo 1 回で戻せ、`design:updated` が発火する |
| `openRevisions()` | `Promise<void>` | 版の履歴ダイアログを開く(`revisions` が無ければ何もしない)。復元は undo 1 回で戻せる |
| `saveNow()` | `Promise<void>` | `autosave.save` を今すぐ呼ぶ(reason `'manual'`)。失敗すると reject |
| `showPreview('desktop' \| 'mobile' \| { device })` / `hidePreview()` | | 書き出し HTML を `sandbox=""` の iframe でオーバーレイ表示(スクリプト不可)。Esc で閉じる |
| `on(ev, fn)` → `off()` / `off(ev, fn)` | | `addEventListener` / `removeEventListener` は別名 |
| `registerCallback('image', fn)` / `unregisterCallback('image')` | | 下記 |
| `destroy()` | | DOM / iframe / リスナーを破棄する。以降の呼び出しは `destroyed` で reject。iframe モードでは、応答待ちの要求も reject |

**エラー**: SDK が投げる / reject するエラーは `MailcraftError` で、`code` を持ちます。iframe 越しでも `code` は保たれます。

| `code` | 意味 |
| --- | --- |
| `invalid-design` | `loadDesign` / `design` にデザインでない値が渡された |
| `destroyed` | 破棄済み(ready 前の破棄を含む) |
| `timeout` | 要求、または起動ハンドシェイクのタイムアウト(`TimeoutError`) |
| `opaque-origin` | 不透明オリジン(`sandbox` に `allow-same-origin` がない、`'null'` を指定した) |
| `invalid-file` | 画像コールバックに渡されたファイルの形式またはサイズが不正 |
| `invalid-options` | `frameUrl` / `scriptUrl` / `styleUrl` が http(s) でない、など |

### 3.3 イベント

| イベント | データ | タイミング |
| --- | --- | --- |
| `editor:ready` | `{}` | 1 回だけ。後から登録したリスナーにも即座に通知 |
| `design:loaded` | `{ design, warnings }` | 初期 `design` / `loadDesign` の適用後 |
| `design:updated` | `{ type, design }` | ユーザー操作の変更後(デバウンス)。`loadDesign` では発火しない。`type` は下表 |
| `html:exported` | `{ html, design, warnings }` | `exportHtml` の完了時 |
| `layout:changed` | `{ layout }` | ペイン配置(wide / compact / stacked)の切替時 |
| `history:changed` | `{ history }` | undo 履歴の変化時(新しい手順・undo・redo・移動・読み込み)。`history` は `getHistory()` と同じ形。連続入力でまとめられた変更では発火しない |
| `save:status` | `{ status, savedAt }` | 自動保存の状態の変化(`autosave` 指定時)。`status` は `idle` / `pending` / `saving` / `saved` / `error` |
| `test:sent` | `{ to, subject, sampleData, idempotencyKey }` | テストメールを 1 通送ったとき(`sendTest.send` の完了後)。ホストが捨てた重複要求では発火しない |
| `error` | `{ message }` | 起動失敗・不正メッセージの破棄など、呼び出し元に返せないエラー |

`design:updated` の `type`(Unlayer と同じ名前)。デバウンス中に複数の変更があった場合は、上の行ほど優先して 1 つを報告します。

| `type` | 条件 |
| --- | --- |
| `content:added` / `content:removed` | ブロックが増えた / 減った |
| `row:added` / `row:removed` | 行が増えた / 減った(ブロックの増減を伴わない) |
| `content:modified` | ブロックの中身が変わった |
| `row:modified` | 行の設定・並び順、ブロックの移動 |
| `body:modified` | メール全体の設定 |
| `design:updated` | 構造上の差がない(undo で元に戻った場合など) |

Unlayer の `item` / `changes` は未提供です。

### 3.4 画像コールバック

```js
// Unlayer 形式: done() を呼ぶ(progress < 100 の途中経過は無視される)
editor.registerCallback('image', (file, done) => {
  upload(file.attachments[0]).then((url) => done({ progress: 100, url }));
});
// Promise 形式: URL か { url } を返す
editor.registerCallback('image', async ({ file }) => (await upload(file)).url);
```

iframe モードでは、エディタ(iframe)側のアップロード要求が `callback:image` リクエストとしてホストに届き、**ホスト側で**このコールバックが実行されます(File は構造化複製で渡る)。認証付きのアップロード API をホストのまま使えます。

フレーム側のオリジンが侵害された場合に備え、**ホスト側でもファイルを再チェック**します(**申告された MIME タイプ**(空なら拡張子)が PNG / JPEG / GIF / WebP であること、`maxImageBytes` 以下であること)。条件を満たさない要求は、コールバックを呼ばずに `invalid-file` を返します。

この確認は送信側が申告した MIME と拡張子を見るだけで、**ファイルの中身は見ません**(`new File(['<script>'], 'x.png', { type: 'image/png' })` も通ります)。アップロード先のサーバーでは、中身(マジックバイト)で画像形式を検証し、可能なら画像として再エンコードしてから、正しい `Content-Type` と `X-Content-Type-Options: nosniff` を付けて配信してください。

### 3.5 メディアライブラリ(`media`)

```js
const editor = mailcraft.init({
  id: 'editor-container',
  isolation: 'iframe', frameUrl: 'https://editor.example.com/frame.html',
  media: {
    list: ({ cursor, query, limit, signal }) => myApi.list({ cursor, query, limit }, signal), // { items, nextCursor }
    upload: (file, { onProgress, signal }) => myApi.upload(file, onProgress, signal),          // MediaAsset
    delete: (id) => myApi.remove(id),          // 任意
    update: (id, { alt }) => myApi.patch(id, { alt }), // 任意
  },
});
```

- アダプタの型・エラーコード・セキュリティ上の扱いは README「Media Library」。自前の API(S3 / R2 / MinIO の署名付きアップロード)には組み込みの `mailcraft.createHttpMediaAdapter({ baseUrl, headers, onUnauthorized })` が使えます(HTTP プロトコル v1、README「Your own storage over HTTP」)。API 呼び出しは **リダイレクトを追いません**(`redirect: 'error'`。`X-Api-Key` などの独自ヘッダーが別オリジンへ再送されるのを防ぐ)。`https:` のページで `http:` のアップロード URL が返ると、ブラウザの mixed content ブロックより先に分かりやすいエラーで失敗します(`localhost` / `127.0.0.1` / `[::1]` は許可。それ以外の開発用には `allowInsecure: true`)。サーバー側の流れとバケットの lifecycle 設定は `examples/media-s3-presigned.js`(資格情報は含まない。署名は必ずサーバー側)。
- **アダプタは常にホストのページで動きます。** iframe モードでは、フレームのエディタが `media:*` リクエストでホストに頼みます(下図)。認証付きの API をホストのまま使え、資格情報がフレームに渡ることはありません。

```mermaid
sequenceDiagram
    participant F as Frame (エディタ + createMediaProxy)
    participant H as Host (createMediaHost + あなたのアダプタ)
    H->>F: req init { options, media: { delete, update } }
    Note over F: 能力が届いたときだけ「ライブラリから選ぶ」を出す
    F->>H: req media:list { opId, cursor, query, limit }
    H-->>F: res { items, nextCursor } (sanitizeList 済み)
    F->>H: req media:upload { opId, file (File を構造化複製) }
    Note over H: checkUploadFile: 形式 / maxImageBytes を再確認
    H-->>F: evt media:progress { opId, loaded, total } (100ms 間引き)
    F->>H: req media:abort { opId } (キャンセル時)
    H-->>F: res { asset } または { error: code }
```

| 項目 | 約束 |
| --- | --- |
| 許可リスト | Frame → Host: `media:list` `media:upload` `media:delete` `media:update` `media:abort`、Host → Frame (evt): `media:progress` のみ。アダプタが無ければ `media:*` はエラー応答 |
| 能力 | `init` で `{ delete, update }` を通知。無い操作はフレーム側に出さない(削除ボタンなし) |
| 上限 | `query` 200 文字、`cursor` 2,048 文字、`limit` 1〜100、`id` 200 文字、`alt` 1,000 文字、`opId` は `[A-Za-z0-9_-]{1,64}`。1 ページ最大 200 件 |
| 同時アップロード | ホスト側でアダプタの `upload` を同時に 4 件まで実行し、16 件まで待たせる。それを超える要求は `rate_limited` で断る(フレームを信用しない)。エディタ自身も 4 件ずつしか送らないので、通常の操作でこの上限に当たることはない |
| ファイル | `File` は構造化複製で渡る(コピーは 1 回)。ホスト側で PNG / JPEG / GIF / WebP・`maxImageBytes` を再確認し、満たさなければアダプタを呼ばない |
| 戻り値 | ホスト側 **とフレーム側の両方** で `sanitizeAsset` を通す(URL は `safeImgSrc` 相当、名前は制御 / bidi 文字を除去)。エラーは **コードだけ** が渡り、サーバーのメッセージは渡らない |
| キャンセル | フレームの `AbortSignal` → `media:abort {opId}` → ホストの `AbortController.abort()`。`destroy()` でも進行中の操作を中断 |
| タイムアウト | アップロードは 120 秒(`timeoutMs` 既定)。タイムアウトは `network` として表示 |

#### 独自の画像ピッカー(`onSelectImage`)

自社 CMS や Cloudinary などのピッカーを使う場合は `onSelectImage` を渡します。「ライブラリから選ぶ」は内蔵ダイアログの代わりにこれを呼びます(`media` と両方あればこちらが優先。アップロードは従来どおり `media` / `imageUploader`)。

```js
mailcraft.init({
  id: 'editor-container', isolation: 'iframe', frameUrl: 'https://editor.example.com/frame.html',
  onSelectImage: async ({ blockId, src, alt, assetId, columnWidth, signal }) => {
    const pick = await myCms.openPicker({ signal });   // ホストのページで動く
    return pick ? { src: pick.url, alt: pick.alt, width: pick.width, assetId: pick.id } : null; // null = キャンセル
  },
});
```

```mermaid
sequenceDiagram
    participant F as Frame (エディタ + createSelectProxy)
    participant H as Host (createSelectHost + あなたの onSelectImage)
    H->>F: req init { options, media, selectImage: true }
    F->>H: req image:select { opId, blockId, src, alt, assetId?, columnWidth }
    Note over H: 値は上限で切り詰めてから関数へ(src 1MB, alt 1,000, columnWidth 1〜10,000)
    F->>H: req image:select-abort { opId } (別のピック開始 / destroy 時)
    H-->>F: res { selection: { src, alt?, width?, assetId? } | null } または { error: 'failed' }
    Note over F: sanitizeSelection をもう一度通し、undo 1 段で src / alt / assetId / 幅を設定
```

| 項目 | 約束 |
| --- | --- |
| 許可リスト | Frame → Host: `image:select` `image:select-abort`。ホストに `onSelectImage` が無ければエラー応答(フレームは `selectImage` が届いたときだけ使う) |
| 戻り値 | ホスト側とフレーム側の両方で `sanitizeSelection`(`src` は `safeImgSrc` を通るもの、`alt` 1,000 文字、`width` は正の整数、`assetId` は 200 文字以内で制御文字・双方向制御文字(U+202A–202E / U+2066–2069)を含まないもの。満たさない id は書き換えずに保存しない。別の id が同じ値に化けないため)。不正な答えやホストの関数の例外は、フレームには `failed` だけが渡り、利用者には汎用のメッセージを表示 |
| 同時実行 | 1 件ずつ。新しいピックが始まると前のものの `signal` を中断 |
| タイムアウト | ピッカーは開いたままになりうるので 1 時間(`SELECT_TIMEOUT_MS`) |
| フォーカス | **ホストのピッカーは閉じるとき(選択・キャンセルとも)フォーカスを元に戻すのがホストの責任です**(例: ダイアログを開く前の `document.activeElement` に `focus()`)。エディタ側の保険として、フォーカスが失われている(`body`、削除された要素、`display:none` / `hidden` / `inert` の中の要素)なら、エディタは「ライブラリから選ぶ」ボタン(再描画後は同じボタン、無ければ画像ブロック)へ戻します。判定は答えの時点に加え、その要素の focusout・次のフレーム・**300ms 後**まで行います(フェードアウトして閉じるピッカー向け)。**300ms より遅く閉じるピッカーではフォーカスが失われたままになり得るので、ホスト自身で戻してください**。透明(opacity:0)や画面外の要素(スキップリンクなど)はフォーカスありとみなします。ホストが自分の入力欄などへ意図して移したフォーカス、エディタ内へ移したフォーカスは奪いません。iframe モードでは、ホスト側(`createSelectHost`)が同じ判定でホストのフォーカスが失われているかエディタの iframe 上にあるときだけ `refocus: true` を返してフレームは `window.focus()` し、`refocus: false` のときはフレームもフォーカスを戻しません |

---

### 3.6 保存セクション(`sections`)

```js
const editor = mailcraft.init({
  id: 'editor-container',
  isolation: 'iframe', frameUrl: 'https://editor.example.com/frame.html',
  sections: {
    list: ({ query, signal }) => myApi.listSections({ query }, signal), // { items: [{ id, name, category?, rows }] }
    save: ({ name, category, rows }) => myApi.createSection({ name, category, rows }), // SavedSection
    rename: (id, { name, category }) => myApi.renameSection(id, { name, category }), // 任意
    delete: (id) => myApi.deleteSection(id), // 任意
  },
});
```

- 型・エラーコード・上限は README「Saved sections」。アダプタが無ければ「セクションとして保存」「マイセクション」は出ません。
- React(`mailcraft/react`)では `sections` プロパティで渡します。一覧は「マイセクション」を開くたび(Rows タブ・インサーター)に取り直すので、別のアダプタ(ワークスペースの切り替えなど)に替えるとその内容が出ます。
- メディアと同じく **アダプタは常にホストのページで動きます**。iframe モードではフレームが `sections:*` で頼みます。

```mermaid
sequenceDiagram
    participant F as Frame (エディタ + createSectionsProxy)
    participant H as Host (createSectionsHost + あなたのアダプタ)
    H->>F: req init { options, sections: { delete, rename } }
    F->>H: req sections:list { opId, query }
    H-->>F: res { items } (sanitizeSectionList 済み)
    F->>H: req sections:save { name, category, rows }
    Note over H: sanitizeDraft: 行を検証・テキスト / HTML を無害化・上限を再確認
    H-->>F: res { section } または { error: code }
    F->>H: req sections:abort { opId } (一覧の中断)
```

| 項目 | 約束 |
| --- | --- |
| 許可リスト | Frame → Host: `sections:list` `sections:save` `sections:rename` `sections:delete` `sections:abort`。アダプタが無ければエラー応答 |
| 能力 | `init` で `{ delete, rename }` を通知。無い操作はフレーム側に出さない |
| 上限 | 200 件、1 セクション 20 行・JSON 2 MB、名前 120 文字、カテゴリ 60 文字、`query` 200 文字、`id` 200 文字、`opId` は `[A-Za-z0-9_-]{1,64}` |
| 戻り値・保存内容 | ホスト側 **とフレーム側の両方** で検証・無害化(フレームが乗っ取られても、ホストのアダプタには検証済みの行しか届かない)。エラーは **コードだけ** |

### 3.7 自動保存と版の履歴(`autosave` / `revisions`)

```js
const editor = mailcraft.init({
  id: 'editor-container',
  isolation: 'iframe', frameUrl: 'https://editor.example.com/frame.html',
  autosave: {
    save: (design, { reason, time }) => myApi.saveDraft(design), // reason: 'idle' | 'hidden' | 'manual'
    recover: () => myApi.loadDraft(),   // 任意: { design, savedAt? } | null
    discard: () => myApi.deleteDraft(), // 任意
    warnUnsaved: true,                  // 未保存のままホストのページを離れるときに確認
    onStatus: (s) => showSaveState(s),  // 'save:status' イベントと同じ
  },
  revisions: {
    list: ({ signal }) => myApi.listVersions(signal),     // { items: [{ id, createdAt, label?, author? }] }
    load: (id, { signal }) => myApi.getVersion(id, signal), // { design }
    save: ({ design, label }) => myApi.createVersion({ design, label }), // 任意
    delete: (id) => myApi.deleteVersion(id), // 任意
  },
});
await editor.saveNow();     // ホストの「保存」ボタンから(reason 'manual')
await editor.openRevisions();
editor.addEventListener('save:status', ({ status, savedAt }) => {}); // idle / pending / saving / saved / error
```

- 型・エラーコード・上限は README「Autosave & versions」。どちらも無ければ状態表示・下書きバナー・「版の履歴…」は出ません。
- 関数は **常にホストのページで動きます**。iframe モードではフレームが `autosave:*` / `revisions:*` で頼み、フレームへは「どの関数があるか」と `debounceMs` だけが渡ります。
- `warnUnsaved` は iframe モードではホスト側の SDK が `save:status` を見て処理します(フレームの `beforeunload` はホストのページ離脱を止められないため)。ページを閉じる直前の保存については、フレームからの `'hidden'` 保存は postMessage を経由するため届かないことがあります。そこでホスト側の SDK も、ホストのページの `pagehide` で、フレームが最後に知らせたデザイン(`design:updated`、最大 `updateDebounceMs` 前のもの)を同期的に `autosave.save(design, { reason: 'hidden' })` へ渡します(未保存の状態のときだけ)。`autosave:save` には通常の要求タイムアウトを使わず、10 分まで待ちます。失敗後の再試行は同じ `meta.id` で届くので、サーバー側で重複を捨てられます。
  - このホスト側の保存は **最善努力の予備** です。渡すのはフレームが最後に知らせたデザインなので、最大 `updateDebounceMs`(既定 300 ms)ぶん古いことがあります。その間の編集は、フレーム自身の `'hidden'` 保存が届いたときだけ残ります。
  - `meta.id` には、フレームがそのデザインに付けた保存 id(`design:updated` と一緒に届く)を使います。同じ内容をフレーム自身の保存も送ってきた場合は同じ id になるので、サーバー側で重複を捨てられます。この id は SDK が取り除くので、ホストの `design:updated` リスナーには届きません。

```mermaid
sequenceDiagram
    participant F as Frame (エディタ + createAutosaveProxy / createRevisionsProxy)
    participant H as Host (createRevisionsHost + あなたの関数)
    H->>F: req init { options, autosave: { recover, discard, debounceMs }, revisions: { save, delete } }
    F->>H: req autosave:recover
    H-->>F: res { draft } (sanitizeDraftResult 済み)
    F->>H: req autosave:save { design, reason, time }
    Note over H: sanitizeStoredDesign: 検証・テキスト / HTML の無害化・5 MB 上限
    F-->>H: event save:status { status, savedAt }
    F->>H: req revisions:list { opId } / revisions:load { opId, id }
    F->>H: req revisions:save { design, label } / revisions:delete { id }
    F->>H: req revisions:abort { opId } (一覧・読み込みの中断)
```

| 項目 | 約束 |
| --- | --- |
| 許可リスト | Frame → Host: `autosave:save` `autosave:recover` `autosave:discard` `revisions:list` `revisions:load` `revisions:save` `revisions:delete` `revisions:abort`。関数が無ければエラー応答。Frame → Host のイベントに `save:status`(ホストで既知の状態だけ通す) |
| 上限 | 一覧 200 件、デザイン JSON 5 MB、ラベル 120 文字、作成者 80 文字、`id` 200 文字、`opId` は `[A-Za-z0-9_-]{1,64}` |
| 戻り値・保存内容 | ホスト側 **とフレーム側の両方** で検証・無害化。エラーは **コードだけ** |

### 3.8 テスト送信(`sendTest`)

`sendTest`(README「Send test」)を渡すと、ツールバーに「テスト送信」が出ます。`send` / `defaultRecipients` / `rememberRecipients` / `subject` はいつもホストのページで動きます。`isolation: 'iframe'` のときは、エディタのフレームが postMessage で呼びます。

```
frame (エディタ)                       host page (SendTestOptions)
defaultRecipients() / subject() ── sendTest:defaults ──▶ { to, subject }(無害化・上限付き)
send(req)                       ── sendTest:send ──▶ checkSendTestRequest ─▶ send ─▶ rememberRecipients
        ◀── { ok } | { error: code }(エラーはコードだけ)
```

| 項目 | 約束 |
| --- | --- |
| 許可リスト | Frame → Host: `sendTest:defaults` `sendTest:send`。`sendTest` が無ければエラー応答 |
| 能力 | `init` で `{ allowedRecipients, maxRecipients }` だけを通知(ヒント表示と早めのチェック用) |
| ホストでの再チェック | 宛先の形式・許可ドメイン・件数(既定 5、最大 20)・件名 250 文字・HTML 5 MB。フレームが乗っ取られても、許可された宛先にしか送れない |
| 重複 | `idempotencyKey` は同じ試行の再送で同じ値(ダイアログを閉じて開き直しても、送れるまで同じ)。ホスト側でも、送信中の同じキーは 1 回にまとめ、送信済みのキーは送らずに成功を返す。別のメールは 10 秒あけないと送れない(`rate_limited`) |

## 4. postMessage プロトコル(iframe モード)

### 4.1 シーケンス

```mermaid
sequenceDiagram
    participant H as Host (host.ts)
    participant F as Frame (frame.ts)
    H->>H: iframe 作成 (name = "mailcraft:<channel>")
    F->>H: hello (targetOrigin = allowedOrigins の各要素)
    Note over H: source === iframe.contentWindow<br/>origin === frameOrigin を確認しロック
    H->>F: req init { options }
    Note over F: origin ∈ allowedOrigins を確認しロック<br/>createEditor()
    F-->>H: res { initial }
    H->>H: emit editor:ready → design:loaded
    H->>F: req exportHtml { opts }
    F-->>H: res { html, design, warnings }
    F->>H: evt design:updated { design } (デバウンス後)
    F->>H: req callback:image { file }
    H-->>F: res { url }
```

ASCII 版:

```
 Host                                         Frame
  │  <iframe name="mailcraft:ab12…">            │
  │ ◀──────────── hello ─────────────────────── │  allowedOrigins それぞれへ送信
  │  origin/source 確認 → ロック                 │
  │ ───────────── req init {options} ─────────▶ │  origin 確認 → ロック → createEditor
  │ ◀──────────── res {initial} ─────────────── │
  │  editor:ready / design:loaded               │
  │ ───────────── req exportHtml ─────────────▶ │
  │ ◀──────────── res {html,design,warnings} ── │
  │ ◀──────────── evt design:updated ────────── │
  │ ◀──────────── req callback:image {file} ─── │
  │ ───────────── res {url} ──────────────────▶ │
```

### 4.2 メッセージ形式(v1)

```ts
{ mailcraft: 'mailcraft-embed', v: 1, channel: string, type: 'hello' }
{ ..., type: 'req', id: string, method: string, params: object }
{ ..., type: 'res', id: string, ok: true, result } | { ..., ok: false, error: string, code?: MailcraftErrorCode }
{ ..., type: 'evt', event: string, data }
```

| 方向 | リクエスト / イベント(許可リスト) |
| --- | --- |
| Host → Frame (req) | `init` `destroy` `loadDesign` `saveDesign` `exportHtml` `undo` `redo` `setLocale` `setTheme` `setAppearance` `setLayout` `getLayout` `getHistory` `goToHistory` `audit` `setOptions` `setMergeTags` `openTemplateGallery` |
| Frame → Host (req) | `callback:image` `media:list` `media:upload` `media:delete` `media:update` `media:abort` `image:select` `image:select-abort` |
| Frame → Host (evt) | `design:loaded` `design:updated` `layout:changed` `history:changed` |
| Host → Frame (evt) | `media:progress` |

### 4.3 セキュリティ上の約束

1. **送信元ウィンドウの確認**: `event.source` が相手のウィンドウ(ホスト側は `iframe.contentWindow`、フレーム側は `window.parent`)以外は無視。
2. **オリジンの確認とロック**: 最初に受け付けたメッセージのオリジンに固定し、以後は受信も送信もそのオリジンのみ。送信の `targetOrigin` は常に具体的なオリジンで、`'*'` を使うのは `frameOrigin: '*'` / `allowedOrigins: '*'` を**明示した場合の hello だけ**。
3. **形の検証**: `parseMessage` が型・id(`[A-Za-z0-9_-]{1,64}`)・名前・`params` がプレーンオブジェクトかを検査。バージョン違い・別チャネルは破棄。メソッド/イベントは許可リストで照合し、未知のメソッドにはエラー応答。
4. **評価しない**: メッセージ内の文字列を `eval` / `Function` / `innerHTML` に渡すことはない。デザイン JSON はフレーム側で `validateDesign` を通り、HTML は既存のサニタイザで処理される。
5. **タイムアウト**: 全リクエストに id とタイムアウト(既定 10 秒、画像は 120 秒)。遅れて届いた応答は無視。`destroy()` で保留中の要求と `ready` を reject。起動に失敗(タイムアウト)したら message リスナーを外す。
6. `startFrame` の `allowedOrigins` を **URL のクエリなどから組み立てないこと**(誰でも埋め込めてしまう)。
7. **不透明オリジン(`'null'`)は扱わない**。`allowedOrigins` / `frameOrigin` に `'null'` を指定するとエラーになる。`allow-same-origin` のない sandbox もエラーになる。`'null'` から届いたメッセージは受け付けず、起動待ちなら即座に `opaque-origin` で失敗させる(30 秒のタイムアウトを待たない)。
8. **ホストは、フレームから届く `design` / `html` / イベントのデータを再検証しない**(`frameOrigin` のオリジンを信頼する前提)。例外は画像アップロードで、申告された MIME タイプ(と拡張子)とサイズをホスト側でも確認する。中身(マジックバイト)の検証はアップロード先のサーバーで行うこと(§3)。フレームページは信頼できるオリジンに置き、`frame-ancestors` を設定すること。
9. メッセージは `Object.prototype` か `null` をプロトタイプに持つプレーンオブジェクトだけを受け付ける(構造化複製は常に受信側 realm の `Object.prototype` を使う)。

---

## 5. Unlayer からの移行

| Unlayer | Mailcraft | メモ |
| --- | --- | --- |
| `<script src="https://editor.unlayer.com/embed.js">` | `<script src="mailcraft.umd.js">` + `mailcraft.css` | 自前ホスティング。外部通信なし |
| `unlayer.init({ id, displayMode: 'email' })` | `mailcraft.init({ id, displayMode: 'email' })` | **戻り値がインスタンス**(グローバル単一インスタンスではない) |
| `unlayer.createEditor({...})` | `mailcraft.init` / `createMailcraft` | 同じ |
| `projectId` | 不要(受け取って無視) | |
| `appearance: { theme: 'modern_dark' }` | 同じ | `panels.tools.dock` は未対応 → `layout` を使う |
| `locale: 'ja-JP'` | `locale: 'ja'`(`ja-JP` も可) | 内蔵は en / ja。`messages` で追加 |
| `editor.loadDesign(json)` | 同じ(Promise で `warnings`) | **デザイン JSON の形式は互換ではない**(要変換) |
| `editor.saveDesign(cb)` | 同じ / `await saveDesign()` | |
| `editor.exportHtml(cb, opts)` | 同じ / `await exportHtml(opts)` | `data.html` `data.design` は同名。`chunks` は未提供、代わりに `warnings` |
| `editor.addEventListener('design:updated', fn)` | 同じ | データは `{ type, design }`。`type` は Unlayer と同じ名前(`content:added` など)。`item` / `changes` はない。デバウンス済み |
| `editor.addEventListener('editor:ready', fn)` | 同じ | |
| `editor.addEventListener('design:loaded', fn)` | 同じ | `{ design, warnings }` |
| `editor.registerCallback('image', (file, done) => …)` | 同じ | `file.attachments[0]` も同じ。Promise 返しも可 |
| `editor.setMergeTags([...])` / `mergeTags` | 同じ(`setMergeTags(tags, syntax?)` / `mergeTags` + `mergeTagSyntax`) | Unlayer のオブジェクト形式(入れ子の `mergeTags`、`name` / `value` / `sample`)をそのまま渡せる。書式バーの `{ }`・`{{` 入力・パネルの `{ }` で挿入、キャンバスではチップ表示、プレビューでサンプル値。書き出しはタグ文字列のまま。リンク URL は `{{…}}` 形式のみ(`*\|X\|*` は書き出しで除去) |
| `registerCallback('selectImage')` / File Manager / S3 | `media: MediaAdapter`(§3.5) | 画像の選択 UI はエディタ内蔵のメディアライブラリ。保存先はアダプタで差し替え(HTTP: `createHttpMediaAdapter`)。独自 UI を出すなら `onSelectImage`(§3.5、`selectImage` 相当) |
| `registerCallback('linkClick')` 等 | 未対応 | 要望があれば追加 |
| `editor.setAppearance({ theme })` | 同じ | |
| `editor.setLocale(code)` | 同じ | |
| `editor.showPreview(device)` / `hidePreview()` | 同じ | |
| `editor.undo()` / `redo()` | 同じ | |
| `tools` / `customJS` / `customCSS` | 未対応 | iframe モードで分離した上で `startFrame` 側ページに CSS を足すのが代替 |
| `unlayer.init` の iframe(常に unlayer.com) | `isolation: 'iframe'` は任意 | 既定はインライン |

### 移行の最小コード例

```diff
- <script src="https://editor.unlayer.com/embed.js"></script>
+ <link rel="stylesheet" href="/assets/mailcraft.css">
+ <script src="/assets/mailcraft.umd.js"></script>
  <script>
-   unlayer.init({ id: 'editor-container', projectId: 1234, displayMode: 'email' });
-   unlayer.addEventListener('design:updated', save);
-   unlayer.exportHtml((data) => send(data.html));
+   const editor = mailcraft.init({ id: 'editor-container', displayMode: 'email' });
+   editor.addEventListener('design:updated', ({ design }) => save(design));
+   editor.exportHtml((data) => send(data.html));
  </script>
```


### `react-email-editor` から `mailcraft/react` へ

| react-email-editor | mailcraft/react | メモ |
| --- | --- | --- |
| `import EmailEditor, { EditorRef } from 'react-email-editor'` | `import { MailcraftEditor, type MailcraftEditorApi } from 'mailcraft/react'` + `import 'mailcraft/style.css'` | default export ではなく名前付き export |
| `<EmailEditor ref={emailEditorRef} />` | `<MailcraftEditor ref={ref} />` | ref はラッパーの API そのもの(`ref.current.exportHtml(...)`) |
| `emailEditorRef.current?.editor?.exportHtml((data) => …)` | `ref.current?.exportHtml((data) => …)` / `const data = await ref.current!.exportHtml()` | `.editor` を挟まなくてよい(`ref.current.editor` は SDK インスタンスとして残る)。コールバックと Promise のどちらも可 |
| `editor.saveDesign((design) => …)` | 同じ / `await ref.current.getDesign()` | |
| `editor.loadDesign(json)`(`onReady` 内で) | `design={json}` prop(初期値)または `ref.current.loadDesign(json)` | **デザイン JSON の形式は互換ではない** |
| `onReady={(unlayer) => …}` / `onLoad` | `onReady={(api) => …}` / `onLoad` | 引数は ref と同じ API |
| `editor.addEventListener('design:updated', …)` | `onChange={(design, type) => …}` | デバウンス済み(`updateDebounceMs`) |
| `minHeight` / `style` | 同じ(`minHeight` 既定 500) | `className` も可 |
| `options={{ locale, appearance, projectId, … }}` | 個別の props(`locale` / `appearance` / `theme` / `layout` …) | `projectId` / `displayMode` は受け取って無視 |
| `options.mergeTags` / `tools` / `customJS` | 未対応 | 5 の表と同じ |
| (なし) | `onAudit` / `onHistoryChange` / `mode="iframe"` / `useMailcraft()` | 送信前チェック、undo 履歴、分離、フック |

```diff
- import EmailEditor, { EditorRef } from 'react-email-editor';
+ import { MailcraftEditor, type MailcraftEditorApi } from 'mailcraft/react';
+ import 'mailcraft/style.css';
- const emailEditorRef = useRef<EditorRef>(null);
- const exportHtml = () => emailEditorRef.current?.editor?.exportHtml(({ html }) => send(html));
- <EmailEditor ref={emailEditorRef} onReady={(unlayer) => unlayer.loadDesign(saved)} />
+ const ref = useRef<MailcraftEditorApi>(null);
+ const exportHtml = () => ref.current?.exportHtml(({ html }) => send(html));
+ <MailcraftEditor ref={ref} design={saved} onChange={save} />
```

---

## 6. デモと検証

- デモ: `npm run build:lib && npx vite` → <http://localhost:5173/examples/embed.html>
  - `?mode=iframe`(同一オリジンの `examples/embed-frame.html`)、`?mode=srcdoc`、`?mode=iframe&frame=<別オリジンの URL>`
  - 画面下部にイベントを JSON Lines で表示(`window.__log` にも保存)
- 単体テスト: `tests/embed.test.ts`(インスタンス API・デバウンス・プロトコル検証・不正オリジン・不正形式・タイムアウト・画像コールバック)
- 実ブラウザ: `npm run build:lib && npm i --no-save playwright-core && OUT=/tmp/embed node tests/e2e/embed-real.mjs`
- メディアのプロキシ: `examples/embed.html?mode=iframe&media=1`(ホスト側アダプタの呼び出しをログに出す)と `tests/e2e/media-real.mjs` の `embed` 節(一覧・進捗・キャンセル・書き出し)
  - localhost:4180 と 127.0.0.1:4181 の 2 オリジンを立て、インライン / 同一オリジン iframe / srcdoc / **別オリジン iframe** / **許可されていないホスト(起動しないこと)** を確認。結果は `OUT/results.jsonl`。

## 7. 既知の制限

- プレビューのオーバーレイは常にライト配色(ホスト側に描画するため、エディタテーマとは独立)。
- マージタグ挿入 UI、カスタムツールは未対応。独自の画像選択 UI は `onSelectImage`、メディアライブラリは `media` で提供。
- iframe モードでフレームがリロードされた場合の自動再接続はしない(`destroy` → `init` し直す)。
- インラインモードで、エディタのコンテナが中身に合わせて伸びる(エディタ内にスクロールする要素がない)配置にすると、ブロックを選んだときのツールバー位置合わせの小さなスクロール(数十 px。選択・再描画時だけで、ユーザーのスクロール中や指を置いている間は動かない)が **ホストページ** のスクロールになる。避けたい場合はコンテナに高さを与える(推奨: `height` 固定や `100dvh`。エディタ内の領域がスクロールする)。
