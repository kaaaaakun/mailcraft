# カスタムブロック(プラグイン)🧩

mailcraft に **独自のブロック** を足す仕組みです(ROADMAP Phase 3 の第 1 段階)。WordPress の `registerBlockType`、Unlayer の
`registerTool` に相当します。完成例は [`examples/plugins/acme-product-card.ts`](../examples/plugins/acme-product-card.ts)
(商品カード)で、デモ(`npm run dev`)にも組み込まれています(`?plugins=0` で外した状態も確認できます)。

```ts
import { createEditor, defineBlocks, renderHtml, renderPlainText, auditDesign } from 'mailcraft';
import { productCard } from './acme-product-card';

const blocks = defineBlocks([productCard]);          // 検証 + コンパイル(凍結されたレジストリ)
const editor = createEditor(el, { blocks });          // パレット・「+」・「/」・リスト表示・プロパティパネル
renderHtml(design, { blocks });                       // サーバー側でも同じ出力(DOM 不要)
renderPlainText(design, { blocks });
auditDesign(design, { blocks });
```

![パレットとプロパティパネルに出たカスタムブロック](images/plugins/custom-block-panel.png)

## 全体像

```mermaid
flowchart LR
  subgraph Plugin["プラグイン(ホストが読み込むコード)"]
    D["CustomBlockDefinition<br/>type / title / icon / attributes / panel<br/>render / plainText / audit / migrate"]
  end
  D -->|"defineBlocks([...], { trustedBlocks })"| R["BlockRegistry<br/>(エディタ / レンダリングごと。グローバル登録なし)"]
  R --> E["createEditor(el, { blocks })"]
  R --> H["renderHtml / renderPlainText / auditDesign<br/>(…, { blocks })"]
  E --> P["パレット・「+」・「/」<br/>リスト表示・パンくず・履歴ラベル"]
  E --> Panel["プロパティパネル<br/>(panel の宣言から自動生成)"]
  E --> C["キャンバス<br/>(書き出しと同じ render + サニタイズ)"]
  H --> Out["書き出し HTML<br/>(Outlook / ダークモード対策は ctx の部品が担当)"]
  J[("Design JSON<br/>{ type: 'acme/product-card', v, attrs }")] --> E
  J --> H
```

- **登録はエディタごと・レンダリングごと** です。`registerBlock` のようなグローバル登録はありません。同じページの 2 つのエディタ(テナント)で、
  別々のブロック集合を使えます。
- 書き出しに使うのは **同じ `BlockRegistry`** です。エディタで見えたものと、サーバーで `renderHtml` したものが一致します。

## ブロックの定義

| メンバー | 必須 | 内容 |
| --- | --- | --- |
| `type` | ✅ | `vendor/name`(小文字・数字・ハイフン)。組み込み(`text` など)とは名前空間で衝突しない |
| `title` | ✅ | 文字列 または `{ en, ja, … }`。ロケールは「完全一致 → 言語部分 → `en` → 最初のもの」の順で選ぶ |
| `description` / `keywords` | | 「+」「/」の説明行と検索語(どの言語でもヒット) |
| `icon` | | 組み込みアイコン名、または 24×24 の SVG の中身(`path` / `circle` / `rect` / `line` / `polyline` / `polygon` / `ellipse` だけ、32 図形まで、`fill` / `stroke` は `none` / `currentColor` のみ) |
| `attributes` | ✅ | 属性の宣言: `string`(`maxLength`)/ `number`(`min` / `max` / `integer`)/ `boolean` / `color`(`allowEmpty`)/ `url` / `enum`(`options`)。**render の前に必ずこの宣言で正規化**(型変換・範囲・許可リスト)される |
| `panel` | | プロパティパネルの宣言: セクション → フィールド(`text` / `url` / `textarea` / `number` / `color` / `toggle` / `select` / `align` / `hint`) |
| `render(attrs, ctx)` | ✅ | `ctx.html\`…\`` と ctx の部品だけで組んだ `SafeHtml` を返す(ただの文字列は受け付けない) |
| `plainText(attrs, ctx)` | | プレーンテキスト版の行(`ctx.line` / `heading` / `link` / `paragraphs`) |
| `audit(attrs, ctx)` | | 送信前チェックに `ctx.report('warning', { en, ja })` で指摘を足す(`block-custom` として出る) |
| `version` / `migrate` | | 属性の形を変えたら `version` を上げ、`migrate(attrs, fromVersion)` で古いデータを変換。保存データの `v` が古いと読み込み時に通す |
| `padding` | | 新規ブロックの余白(既定 10px 20px) |
| `inheritsColor(attrs)` | | ダークモードの既定色(issue #59)で、色を継承する文字 / リンクがあるか。省略時は `{ text: true, link: true }`(安全側) |

### render の ctx(安全な部品)

| 部品 | 用途 |
| --- | --- |
| `html\`…\`` | タグ付きテンプレート。埋め込んだ値は **すべてエスケープ**。`SafeHtml` や配列はそのまま入る。タグの中(属性名の位置など)に `SafeHtml` を入れると例外 |
| `esc` / `url` / `imageSrc` / `color` | エスケープ、リンク URL・画像 URL の許可リスト、色の検証 |
| `button(o)` | 組み込みと同じボタン(Outlook 用 VML、ダーク色つき) |
| `image(o)` | 組み込みと同じ画像(Outlook 用のピクセル幅、リンク) |
| `box(o, content)` | 背景色・文字色・余白・角丸のセル(ダーク色つき) |
| `mso(c)` / `notMso(c)` | Outlook(Word エンジン)だけに見せる / 隠す |
| `export` / `width` / `fontFamily` | 書き出し中か(キャンバスでは false)、使える幅(px)、メールのフォント |

## 安全モデル 🔒

```mermaid
flowchart TB
  A["保存された attrs(信頼しない)"] -->|"attributes の宣言で正規化"| B["attrs(型・範囲・許可リスト済み)"]
  B --> R["render(attrs, ctx)"]
  R -->|"ctx.html: 値はエスケープ"| S["SafeHtml 文字列"]
  R -->|"ctx.button / image / box / mso"| I["島(island)<br/>Outlook の条件コメント・VML・ダーク用クラス"]
  S --> Z{"ホストが trustedBlocks に<br/>この type を入れたか"}
  Z -- いいえ(既定) --> SAN["sanitizeHtml(Custom HTML と同じ許可リスト)"]
  Z -- はい --> PASS["そのまま"]
  SAN --> M["島を差し戻す(トークンは描画ごとの乱数)"]
  PASS --> M
  M --> OUT["書き出し HTML / キャンバス"]
```

- **プラグインのコードは信頼しても、出力は信頼しない** のが既定です。`render` の結果は Custom HTML ブロックと同じ許可リストで
  サニタイズされます。メールクライアント対策で必要なのに、サニタイザが消してしまうマークアップ(`<!--[if mso]>`、VML、ダーク用クラス)は
  **ctx の部品だけが「島」として作れます**。島はサニタイズ後に差し戻すので、プラグインが生の条件コメントを書く必要はありません。
  島のトークンは描画ごとの乱数で、属性値やユーザー入力で偽造しても差し戻されません(テスト済み)。
- **素通しはホストが決めます**: `defineBlocks(defs, { trustedBlocks: ['acme/legacy'] })`。ブロック自身が「信頼して」と宣言する手段は
  ありません。
- 属性は render の前に必ず正規化します。`url` は `http(s)` / `mailto` / `tel` / `#` / `/path` / `{{merge_tag}}` 以外なら既定値に、
  `color` は検証済みの色だけ、`enum` は選択肢だけになります。
- `render` / `plainText` / `audit` / `migrate` が例外を投げても、エディタや書き出しは止まりません(そのブロックが空になる / 指摘なし)。

## プラグインが無いとき(未知のブロック)

![プラグインが無いブロックのプレースホルダ](images/plugins/custom-block-missing.png)

- `vendor/name` 形式の type は、プラグインが読み込まれていなくても **捨てずにそのまま保持** します(`attrs` と `v` も)。
  保存し直してもデータは変わりません。
- エディタ: キャンバスに「プラグインがありません」のプレースホルダ、パネルに説明が出ます。移動・複製・削除はできます。
- 書き出し: そのブロックは **出力しません**。`auditDesign` は `block-unknown` の警告、埋め込み SDK の `exportHtml` は
  `custom-block-missing` の警告を返します。
- `vendor/name` でない未知の type(`video` など)は、これまでどおり正規化で取り除きます。

## スキーマ

`designJsonSchema` は組み込みブロックだけの固定値です。カスタムブロックを含むスキーマは `getDesignJsonSchema(blocks)` で作ります
(登録済みの type ごとに 1 件と、未知のプラグインを受ける `vendor/name` の 1 件が足されます)。`getBlockTypes(blocks)` も同じ考え方です。

## 埋め込み(`mailcraft.init`)

| モード | 登録する場所 |
| --- | --- |
| `isolation: 'none'`(既定) | `mailcraft.init({ …, blocks })`(ホストのページで `defineBlocks`) |
| `isolation: 'iframe'` | **フレーム側のページ** で `mailcraft.startFrame({ allowedOrigins, blocks })`。関数は postMessage を越えられないため。ホストにプラグインのコードは不要で、`exportHtml` / `audit` はフレーム内のレジストリで動く |

```html
<!-- frameUrl のページ(examples/embed-frame.html を参照) -->
<script src="mailcraft.umd.cjs"></script>
<script src="acme-blocks.umd.js"></script>   <!-- window.acmeBlocks = [productCard, …] -->
<script>
  mailcraft.startFrame({ allowedOrigins: ['https://app.example.com'], blocks: mailcraft.defineBlocks(window.acmeBlocks) });
</script>
```

## バンドルサイズ

`renderHtml` だけを使うバンドルには、プラグインの仕組み(`defineBlocks`・ctx の部品・アイコンの解析)は入りません。
増えるのは「`vendor/name` のブロックを保持してレジストリに回す」約 0.5 KB だけです(`tests/bundle.test.ts` で確認)。

## まだ無いもの(第 2 段階以降)

- 独自のプロパティ部品(`registerControl`)、フック(`addFilter` / `addAction`)、プラグインのまとめ登録(`plugins: [...]`、i18n 辞書の統合)
  → ROADMAP 3-2〜3-4。
- キャンバス上での直接編集(テキストのインライン編集)。いまはプロパティパネルから編集します。
- 組み込みブロックを公開 API で作り直すこと(ドッグフーディング)。

## 確認方法 🧪

- 単体: `tests/custom-blocks.test.ts`(描画・島・VML・往復保持・migrate・プレーンテキスト・監査・サニタイズ / trusted・トークン偽造・
  定義エラー・アイコン・レジストリの独立性・inheritsColor)、`tests/custom-blocks-editor.test.ts`(パレット・キャンバス・書き出し・
  プラグイン無し・「+」検索・埋め込みの警告・スキーマ)。
- 実ブラウザ: `tests/e2e/custom-blocks-real.mjs`(パレット → 追加 → パネル編集 → キャンバス / 書き出し、履歴ラベル、「+」「/」、
  リスト表示・パンくず、日本語、プラグイン無しのプレースホルダと保持、migrate)。結果は JSON Lines でも残します。
