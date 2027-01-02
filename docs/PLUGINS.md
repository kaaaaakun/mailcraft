# カスタムブロック(プラグイン)🧩

mailcraft に **独自のブロック** を足す仕組みです(ROADMAP Phase 3 の第 1 段階)。WordPress の `registerBlockType`、Unlayer の
`registerTool` に相当します。完成例は [`examples/plugins/acme-product-card.ts`](../examples/plugins/acme-product-card.ts)
(商品カード)で、デモ(`npm run dev`)にも組み込まれています(`?plugins=0` で外した状態も確認できます)。

```ts
import { createEditor, defineBlocks, renderHtml, renderPlainText, auditDesign } from 'mailcraft';
import { productCard } from './acme-product-card';

const blocks = defineBlocks([productCard]);          // 検証 + コンパイル(凍結されたレジストリ)
const editor = createEditor(el, { blocks });          // パレット・「+」・「/」・⌘K・リスト表示・プロパティパネル
renderHtml(design, { blocks });                       // サーバー側でも同じ出力(DOM 不要)
renderPlainText(design, { blocks });
auditDesign(design, { blocks });
```

![パレットとプロパティパネルに出たカスタムブロック](images/plugins/custom-block-panel.png)

コマンドパレット(⌘K / Ctrl+K)にも「Insert ‹title›」として出ます。title はどの言語で検索しても当たり、`keywords` /
`description` / type id でも検索でき、アイコンは定義の `icon` です。並びは組み込みブロックの後(#97)。

![コマンドパレットに出たカスタムブロック](images/plugins/custom-block-command-palette.png)

`text` / `url` / `textarea` のフィールドには、組み込みのフィールドと同じ差し込みタグの `{ }` ボタンが付きます(エディタに `mergeTags`
があるとき。フィールドごとに `mergeTags: false` で外せます。サンプルの商品カードは画像 URL で外しています)。
画像の URL を入れる `text` / `url` フィールドには `image: true` を付けてください。組み込みの画像ブロックと同じく、使えない URL・Web ページらしい URL・読み込めない画像・差し込みタグのとき、欄の下に理由が出ます(日英、読み上げは 1 回)。Enter か欄を離れたときに `https://` の補完・全角→半角・空白の `%20` 化も行います。`image` の指定がなくても、次の場合は無言になりません: `ctx.image` が使えない URL を受け取ったとき・キャンバス上で画像が読み込めないとき(理由つきの枠に置き換わる)、`url` フィールドに入れた値を定義が捨てたとき(欄の下にエラー)。読み込めない画像は、プラグインやカスタム HTML の画像でも送信前チェックの `image-not-loaded` に出ます。

![カスタムブロックのフィールドで差し込みタグを選ぶ](images/plugins/custom-block-merge-tags.png)

`string` 属性の `maxLength`(既定 5000)はパネルの入力欄でも守られます。上限に近づくと欄の下に「110 / 120」と出て、スクリーン
リーダーには「120 文字まで」が `aria-describedby` で伝わります。ブラウザ標準の `maxlength` は使いません(貼り付け・IME の確定・自動入力を
ちょうど上限で切るため、`…{{first_na` のような半端なタグが残る)。代わりに、上限を超えた入力は **入れた部分だけ** を差し込みタグの手前・
文字(絵文字・結合文字)の切れ目で切り、残りの文字はそのまま残して、理由を欄の下と読み上げで知らせます。入りきらない差し込みタグは
`{ }` ボタンからも挿入しません。API や `loadDesign` で上限を超えた値が来たときも、書き出し・正規化で同じように切ります(#115)。

何を差し込みタグとみなすかは、長い文字列の折り返し(#95)と同じ判定(`src/core/merge-tag-scan.ts`)です: `{{ }}` `{{{ }}}`
`{{{{ }}}}` `{% %}` `*| |*` `%%x%%`(中に空白なし。「50%% off and 20%% more」は文字列)、中身は 500 文字まで、それにエディタ /
`renderHtml` の `mergeTagSyntax: { open, close }`。

![上限に入りきらない差し込みタグ](images/plugins/custom-block-maxlength.png)

## 全体像

```mermaid
flowchart LR
  subgraph Plugin["プラグイン(ホストが読み込むコード)"]
    D["CustomBlockDefinition<br/>type / title / icon / attributes / panel<br/>render / plainText / audit / migrate"]
  end
  D -->|"defineBlocks([...], { trustedBlocks })"| R["BlockRegistry<br/>(エディタ / レンダリングごと。グローバル登録なし)"]
  R --> E["createEditor(el, { blocks })"]
  R --> H["renderHtml / renderPlainText / auditDesign<br/>(…, { blocks })"]
  E --> P["パレット・「+」・「/」・⌘K<br/>リスト表示・パンくず・履歴ラベル"]
  E --> Panel["プロパティパネル<br/>(panel の宣言から自動生成)"]
  E --> C["キャンバス<br/>(書き出しと同じ render + サニタイズ)"]
  H --> Out["書き出し HTML<br/>(Outlook / ダークモード対策は ctx の部品が担当)"]
  J[("Design JSON<br/>{ type: 'acme/product-card', v, attrs }")] --> E
  J --> H
```

- **登録はエディタごと・レンダリングごと** です。`registerBlock` のようなグローバル登録はありません。同じページの 2 つのエディタ(テナント)で、
  別々のブロック集合を使えます。
- 書き出しに使うのは **同じ `BlockRegistry`** です(サーバーでは `mailcraft/core` から `defineBlocks` と `renderHtml` を読み込めます)。エディタで見えたものと、サーバーで `renderHtml` したものが一致します。

## ブロックの定義

| メンバー | 必須 | 内容 |
| --- | --- | --- |
| `type` | ✅ | `vendor/name`(小文字・数字・ハイフン)。組み込み(`text` など)とは名前空間で衝突しない |
| `title` | ✅ | 文字列 または `{ en, ja, … }`。ロケールは「完全一致 → 言語部分 → `en` → 最初のもの」の順で選ぶ |
| `description` / `keywords` | | 「+」「/」の説明行と検索語(どの言語でもヒット) |
| `icon` | | 組み込みアイコン名、または 24×24 の SVG の中身(`path` / `circle` / `rect` / `line` / `polyline` / `polygon` / `ellipse` だけ、32 図形まで、`fill` / `stroke` は `none` / `currentColor` のみ) |
| `attributes` | ✅ | 属性の宣言: `string`(`maxLength`)/ `number`(`min` / `max` / `integer`)/ `boolean` / `color`(`allowEmpty`)/ `url` / `enum`(`options`)/ `list`(繰り返し。下記)/ `table`(文の表。下記)。**render の前に必ずこの宣言で正規化**(型変換・範囲・許可リスト)される |
| `panel` | | プロパティパネルの宣言: セクション → フィールド(`text` / `url` / `textarea` / `number` / `color` / `toggle` / `select` / `align` / `hint` / `list` / `table`)。`text` / `url` / `textarea` には、エディタに差し込みタグ(`mergeTags`)があるとき組み込みのフィールドと同じ `{ }` ボタンが付きます(#91。フィールドごとに `mergeTags: false` で外せます) |
| `render(attrs, ctx)` | ✅ | `ctx.html\`…\`` と ctx の部品だけで組んだ `SafeHtml` を返す(ただの文字列は受け付けない) |
| `plainText(attrs, ctx)` | | プレーンテキスト版の行(`ctx.line` / `heading` / `link` / `paragraphs`) |
| `audit(attrs, ctx)` | | 送信前チェックに `ctx.report('warning', { en, ja })` で指摘を足す(`block-custom` として出る。先頭にブロック名が付くので、メッセージにブロック名は不要)。`ctx.darkContrast(color)` は、その色をブロックのある **行** のダークモードの背景(行のダーク背景色、無ければコンテンツの背景)に置いたときのコントラスト比(丸めない値。ダークモードが無い / 背景が変わらないときは null)。比較は丸めずに行い、丸めるのはメッセージの表示だけにしてください(4.495 を 4.5 と扱わないため)。必須のメンバーなので、プラグイン自身のテストで ctx をモックするときも `darkContrast: () => null` などを入れてください。**独自の色はダークモードでもそのまま書き出される**ので、4.5:1(大きな文字は 3:1)未満なら警告するのがおすすめ。`ctx.lightContrast?.(color)`(任意のメンバー)は、同じ行の **通常(ライト)** の背景に置いたときのコントラスト比です。自前の背景を持たない印(白いアイコンなど)の確認に使います。どちらも 2 つ目の引数に **ブロック自身の背景色** を渡すと、行の背景の上にその色を重ねた上で比べます(`ctx.darkContrast(color, background)`) |
| `version` / `migrate` | | 属性の形を変えたら `version` を上げ、`migrate(attrs, fromVersion)` で古いデータを変換。保存データの `v` が古いと読み込み時に通す |
| `padding` | | 新規ブロックの余白(既定 10px 20px) |
| `inheritsColor(attrs)` | | ダークモードの既定色(issue #59)で、色を継承する文字 / リンクがあるか。省略時は `{ text: true, link: true }`(安全側) |
| `derive(attrs, { key, previous })` | | パネルで属性 `key` を編集したとき、ほかの属性をそれに合わせて埋める(下の「`derive`」) |

### 繰り返しの一覧(`list`)🔁

メニューのリンク、SNS アイコン、特徴の箇条書きのように **数が決まっていない項目** は、`list` 属性とパネルの `list` フィールドで宣言します。

```ts
attributes: {
  links: {
    type: 'list', min: 1, max: 8,                                   // 既定 min 0 / max 50(上限 200)
    item: { label: { type: 'string', maxLength: 40 }, url: { type: 'url', default: '#' } }, // 項目の値(入れ子の list は不可)
    default: [{ label: 'Shop', url: 'https://example.com/shop' }],
  },
},
panel: [{ id: 'links', title: 'Links', fields: [
  { kind: 'list', key: 'links', label: { en: 'Links', ja: 'リンク' },
    itemLabel: { en: 'Link', ja: 'リンク' },  // カードの見出し「Link 1」・追加ボタン「Link を追加」
    titleKey: 'label',                        // 見出しと読み上げに使う項目の値(「Link 2 · Blog」)
    fields: [{ kind: 'text', key: 'label', label: 'Text' }, { kind: 'url', key: 'url', label: 'URL' }] },
] }],
render: (a, ctx) => ctx.html`${a.links.map((l) => ctx.html`<a href="${ctx.url(l.url)}">${l.label}</a> `)}`,
```

```
fieldset「Links  3 / 8」
├─ ┌ ⠿ Link 1 · Shop        ↑ ↓ 🗑 ┐   ⠿ = つまみ(ドラッグ / 矢印キー)
│  └ Text [Shop]  URL [https://…]  ┘
├─ ┌ ⠿ Link 2 · Blog        ↑ ↓ 🗑 ┐
│  └ …                             ┘
└─ [+ Link を追加]
```

- **正規化**: 項目ごとに `item` の宣言で正規化(単一の値と同じ型変換・許可リスト)。配列でない値は `default`、`max` を超えた分は切り捨て、
  `min` に足りない分は既定値の項目で埋めます。JSON Schema には `type: 'array'`(`minItems` / `maxItems`)で出ます。
- **操作**: 追加(`max` で無効)・削除(`min` で無効)・並べ替え。並べ替えは ↑ ↓ ボタン、つまみにフォーカスして ↑ ↓ / Home / End、
  カードの中で Alt+↑ / Alt+↓(文字入力中は除く)、つまみのドラッグ(マウス・タッチ・ペン。挿入位置に線、Esc で取り消し)。
- **取り消し**: 追加・削除・移動は **1 操作 = 1 ステップ**。項目の入力欄への入力は、欄ごとに 1 ステップにまとまります。
- **フォーカスと読み上げ**: 操作の後も同じ項目の同じボタンにフォーカスが残ります(端に着いて ↑ / ↓ が無効になったらつまみ、
  削除後は隣の項目、追加後は新しい項目の最初の欄)。結果は aria-live で読み上げます(英語 / 日本語。例「Blog を 3 件中 1 番目に移動しました。」)。

![list フィールド(カード・件数・追加ボタン)](images/plugins/list-field.png)
![ドラッグ中(持ち上がったカードと挿入位置の線)](images/plugins/list-field-drag.png)

### 文の表(`table`)

料金表のように **行と列のある文** は、`table` 属性とパネルの `table` フィールドで宣言します。値は `string[][]`(行の並び)です。

```ts
attributes: { cells: { type: 'table', maxRows: 50, maxColumns: 6, maxLength: 200, default: [['Item', 'Price'], ['Tea', '$3']] } },
// 既定 maxRows 50(上限 200)/ maxColumns 6(上限 12)/ maxLength 5000
panel: [{ id: 'cells', title: 'Cells', fields: [{ kind: 'table', key: 'cells', label: { en: 'Cells', ja: 'セル' } }] }],
```

- **正規化**: 文でない値は文にするか空にします。行と列は **切り捨てません**。`maxRows` / `maxColumns` を超えた分も、長さの違う行も、そのまま `render` に渡ります。どこまで出すかは `render` が決めます。JSON Schema には上限(`maxItems`)が付くので、超えた分のある保存データは Schema に合いません。
- **操作**: セルの入力欄と、行を足す・列を足す・行を消す・列を消すボタン。ボタンは最後にフォーカスしたセルに働き、名前もそれに合わせて変わります(「2 行目の下に行を足す」)。最後の 1 行と 1 列は消せません。ほかより短い行は、その行に無い所への列の追加では変わりません。差し込みタグの `{ }` ボタンも、そのセルに入れます。
- **キーボード**: 格子は Tab 1 回で出入りします。中は上下の矢印キーと Enter で上下へ、文の端での左右の矢印キーで左右へ動きます。Tab でボタンへ移っても、対象のセルは変わりません。
- **文字数**: `maxLength` を超えた分は入力欄で切り、そのことを知らせます(`text` と同じ)。
- **型**: 属性の値の型 `Attrs` に `string[][]` が加わりました。`Array.isArray(v)` だけで `ListItem[]` とみなしている TypeScript のコードは、型の書き足しが要ります。
- **取り消し**: ボタン 1 回で 1 ステップ。セルへの入力は、セルごとに 1 ステップにまとまります。
- **上限を超えた分** はパネルに出ません。残っていることを説明で知らせます。

### render の ctx(安全な部品)

| 部品 | 用途 |
| --- | --- |
| `html\`…\`` | タグ付きテンプレート。埋め込んだ値は **すべてエスケープ**。`SafeHtml` や配列はそのまま入る。タグの中(属性名の位置など)に `SafeHtml` を入れると例外 |
| `esc` / `url` / `imageSrc` / `color` | エスケープ、リンク URL・画像 URL の許可リスト、色の検証 |
| `button(o)` | 組み込みと同じボタン(Outlook 用 VML、ダーク色つき) |
| `image(o)` | 組み込みと同じ画像(Outlook 用のピクセル幅、リンク) |
| `box(o, content)` | 背景色・文字色・余白・角丸のセル(ダーク色つき) |
| `mso(c)` / `notMso(c)` | Outlook(Word エンジン)だけに見せる / 隠す。**中身は通常どおりサニタイズ**され(信頼された type を除く)、中に `<!--` / `-->` / `<![endif]` があると例外(条件コメントを抜け出せないように)。`mso(button(…))` のような入れ子も可。**`mso()` の中で開いたタグは `mso()` の中で閉じる**(ゴースト表のように 2 回の `mso()` に分けて開き / 閉じるのは可、`notMso()` も同様)。釣り合わないと例外(サニタイザが補う閉じタグが条件コメントの外に出て、周りの表を閉じてしまうため) |
| `export` / `width` / `fontFamily` | 書き出し中か(キャンバスでは false)、使える幅(px)、**Outlook 用**のフォント(Web フォントを除いたスタック)。文字には通常 `font-family` 不要: ブロックのセルがメールのフォント(Web フォント込み)を持っていて継承されます。`fontFamily` を要素に付けると、Web フォントが表示できるクライアントでも Web フォントが消えます。VML など Outlook 専用のマークアップ用です |

## 安全モデル 🔒

```mermaid
flowchart TB
  A["保存された attrs(信頼しない)"] -->|"attributes の宣言で正規化"| B["attrs(型・範囲・許可リスト済み)"]
  B --> R["render(attrs, ctx)"]
  R -->|"ctx.html: 値はエスケープ"| S["SafeHtml 文字列"]
  R -->|"ctx.button / image / box / mso"| I["島(island)<br/>部品の固定マークアップだけ<br/>(条件コメントの開き / 閉じ・VML・ダーク用クラス)"]
  I -->|"中身は本文と一緒に"| S
  S --> Z{"ホストが trustedBlocks に<br/>この type を入れたか"}
  Z -- いいえ(既定) --> SAN["sanitizeHtml(Custom HTML と同じ許可リスト)"]
  Z -- はい --> PASS["そのまま"]
  SAN --> M["島を差し戻す(トークンは描画ごとの暗号学的乱数。<br/>サニタイズで片方が消えた組は両方捨てる)"]
  PASS --> M
  M --> OUT["書き出し HTML / キャンバス"]
```

- **脅威モデル**: 守る対象は「**うっかりしたプラグイン + 信頼しないデザインデータ**」です。デザイン(`attrs`)を書く人は、
  ホストのページでスクリプトを実行できてはいけません(レビューの攻撃例をテストで再現: `tests/custom-blocks.test.ts`)。
  一方、**プラグインのコードそのものは、ホストのページと同じ realm で動く信頼されたコード** です。悪意のあるプラグインは DOM や
  グローバルを直接触れるので、この仕組みでは防げません。信頼できるプラグインだけを読み込んでください。
- **出力は信頼しない** のが既定です。`render` の結果は Custom HTML ブロックと同じ許可リストでサニタイズされます。メールクライアント対策で
  必要なのに、サニタイザが消してしまうマークアップ(条件コメント、VML、ダーク用クラス)は **ctx の部品だけが「島」として作れます**。
  島に入るのは部品の固定マークアップ(`<!--[if mso]>` と `<![endif]-->`、VML のボタンなど)だけです。`box` / `mso` / `notMso` の
  **中身は島に入らず、本文と一緒にサニタイズ** されます。そのため、中身でイベント属性や引用符なしの属性を使っても除去 / 正規化されます。
  島のトークンは描画ごとの乱数(`crypto.getRandomValues`)です。属性値やユーザー入力で偽造しても差し戻されません。開きと閉じの一方が
  サニタイズで消えた組は両方とも捨てるので、条件コメントが開いたまま残ることもありません。
- `ctx.html` の中で、タグや属性の位置に `SafeHtml`(配列の中も含む)を入れると例外になります。`box` / `mso` / `notMso` の中身が
  タグや属性値の途中で終わる(`c.mso(c.html\`<a title="\`)` など)場合も例外です。さらに、サニタイズ後にタグの内側へ移った島の
  トークンは差し戻さず、その組ごと捨てます(島のマークアップが属性値に入ることはありません)。
- **素通しはホストが決めます**: `defineBlocks(defs, { trustedBlocks: ['acme/legacy'] })`。ブロック自身が「信頼して」と宣言する手段は
  ありません。信頼された type では `mso` / `notMso` の中身もサニタイズしません(コメント記号の検査だけは残ります)。
- 属性は render の前に必ず正規化します。`url` は `http(s)` / `mailto` / `tel` / `sms` / `#` / `/path` / `{{merge_tag}}` 以外なら既定値に、
  `color` は検証済みの色だけ、`enum` は選択肢だけになります。`migrate` の結果が壊れていても(例外を投げる getter など)既定値になります。
- `render` / `plainText` / `audit` / `migrate` が例外を投げても、エディタや書き出しは止まりません(そのブロックが空になる / 指摘なし)。
- **render の約束**: 同期で、速く、副作用なし。キャンバスでは編集のたびに呼ばれます。無限ループは防げません。
- パネルでの編集は、`migrate` と正規化を済ませた値に対して行い、その時点で `v` を現在の版にします(古い形のまま書き込んで
  データを失うことはありません)。
- 定義に無い属性(プラグインの新しい版が書いたもの)は、一覧の項目の中のものも含めて、パネルで編集してもブロックに残ります。
  `render` / `derive` などプラグインのコードには渡りません。`derive` が一覧の中身を変えて返したときは、その一覧の項目の分は残りません。
- `v` が定義より新しいブロックは、編集しても `v` を下げません(新しい版の `migrate` がもう一度走ると、変換済みの値を失うため)。新しい版で
  名前の変わった属性を古い版で編集しても、新しい版には反映されません。
- 定義より古い `v` のブロックでは、`migrate` の後に定義に無い属性は、これまでどおり編集したときに捨てます。

## `derive`: 入力に合わせてほかの属性を埋める

```ts
derive(attrs, { key, previous }) {
  // key: パネルで編集した属性。attrs: 編集後の値(正規化済み)。previous: 編集前の値
  if (key === 'url' && !attrs.thumbnail) return { thumbnail: thumbnailFor(attrs.url) };
}
```

- パネルでトップレベルの属性を編集するたびに、つまり **1 文字入力するごとに** 呼ばれます。軽く、何度呼んでも同じ結果になるようにしてください。返した値は **同じ取り消し単位** で保存され、正規化されます
  (取り消すと、編集した欄と埋めた欄が一緒に戻ります)。
- 使われるのは **宣言した属性だけ** です。編集した属性そのもの(`key`)と `undefined` は無視します。何も変えないときは何も返しません。
- 正規化でエラーになる値(安全でない URL、型の違い、範囲外の数値、長すぎる文字列など)は既定値に置き換えず **捨てます**
  (`console.error` に出ます)。入っていた値を消さないためです。前後の空白を取る、リスト項目のキーの順番、最小件数までの補充は
  エラーではないので、そのまま使います。
- 呼ばれないとき: 読み込み・ブロックの貼り付け・取り消し・リストの項目の編集やリストの操作・API での変更。保存値は書き出しの前に勝手には変わりません。
- 埋めた欄はスクリーンリーダーに「サムネイル画像の URL も更新しました。」のように伝えます。埋めた欄だけを
  その場で作り直して新しい値を表示します(欄の下の注意や文字数、チップも新しい値に合わせます)。パネル全体は作り直さないので、
  入力中の欄のフォーカスや、次にクリックした操作は失われません(例外: 欄を離れたときに保存する欄(数値など)から、
  その編集で埋められる欄そのものをクリックしたときは、そのクリックが失われることがあります)。
- 内容だけを編集できるロック(`lock.edit: 'content'`)でも呼ばれます。凍結(`'none'`)ではパネルの欄が使えないので呼ばれません。
- 例外を投げても編集はそのまま保存され(埋める分だけなし)、`console.error` に出ます。同期で、副作用なしにしてください。
- ユーザーが自分で入れた値を上書きしないよう、`previous` を見て「前に自分で埋めた値か」を確かめてください(動画ブロックが例です)。

## プラグインが無いとき(未知のブロック)

![プラグインが無いブロックのプレースホルダ](images/plugins/custom-block-missing.png)

- `vendor/name` 形式の type は、プラグインが読み込まれていなくても **捨てずに保持** します。`attrs` と、ほかのトップレベルのキーは
  JSON として(関数・循環は落ちます。2^53 を超える整数は JS の数値の精度になります)、`v` は正の整数のときだけ残します。
  `id` / `padding` は組み込みと同じく検証されます(不正な id は作り直し、padding は範囲に丸める)。キーの並びは変わることがあります。
- エディタ: キャンバスに「プラグインがありません」のプレースホルダ、パネルに説明が出ます。移動・複製・削除はできます。
- 書き出し: そのブロックは **出力しません**。`auditDesign` は `block-unknown` の警告、埋め込み SDK の `exportHtml` は
  `custom-block-missing` の警告を返します。
- `vendor/name` でない未知の type(`video` など)も、新しい版の mailcraft が作ったブロックとして同じように保持します
  ([NFR-1](requirements/non-functional.md))。プレースホルダは「この版では編集できないブロックです」と出ます。
  名前として読めない type(空、空白や記号入りなど)のブロックは、これまでどおり取り除きます。

## スキーマ

`designJsonSchema` は組み込みブロックだけの固定値です。カスタムブロックを含むスキーマは `getDesignJsonSchema(blocks)` で作ります
(登録済みの type ごとに 1 件と、未知のプラグインを受ける `vendor/name` の 1 件が足されます)。`getBlockTypes(blocks)` も同じ考え方です。

## 埋め込み(`mailcraft.init`)

| モード | 登録する場所 |
| --- | --- |
| `isolation: 'none'`(既定) | `mailcraft.init({ …, blocks })`(ホストのページで `defineBlocks`) |
| React(`mailcraft/react`、`mode="inline"`) | `<MailcraftEditor blocks={registry}>`。レジストリは作成時に読む。**同じ type・version・信頼の新しいレジストリ**(描画のたびに `defineBlocks` した場合など)では作り直さない。type の追加 / 削除、`version` や `trustedBlocks` の変更で作り直す(デザインは引き継ぐ)。モジュールの最上位か `useMemo` で作るのがおすすめ。`mode="iframe"` では無視(フレーム側で `startFrame({ blocks })`) |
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

## 同梱ブロック(`mailcraft/blocks`)🧩

公開 API だけで作ったブロックを、別エントリ `mailcraft/blocks` で同梱しています(ROADMAP 3-5)。使うエディタ・書き出しで
`defineBlocks` に渡したときだけ有効になります。グローバル登録はしません。各ブロックはコアのコードを import しない
ただのオブジェクトなので、`mailcraft` 本体や `renderHtml` だけのバンドルは増えません。

```ts
import { createEditor, defineBlocks, renderHtml } from 'mailcraft';
import { listBlock, menuBlock, socialBlock, tableBlock, videoBlock } from 'mailcraft/blocks';
const blocks = defineBlocks([listBlock, tableBlock, menuBlock, socialBlock, videoBlock]);
createEditor(el, { blocks });
renderHtml(design, { blocks });
```

| ブロック | type | 内容 |
| --- | --- | --- |
| リスト | `mailcraft/list` | 箇条書きと番号付きの一覧(最大 50 個)。マークの色・文字サイズ・項目の間隔 |
| 表 | `mailcraft/table` | 料金や日程を並べる、文だけの表(6 列、50 行まで)。見出し行・見出しの色・枠線の色・文字サイズ・セルの余白 |
| メニュー | `mailcraft/menu` | 横に並んだナビゲーションのリンク(最大 12 個)。区切り(縦線 / 中黒 / スラッシュ / なし)・揃え・文字サイズ・間隔・太字・大文字・下線・リンクと区切りの色 |
| SNS リンク | `mailcraft/social` | SNS アカウントへのリンク(最大 12 個。X / Facebook / Instagram / LinkedIn / YouTube / TikTok / LINE / Pinterest / Threads / メール / ウェブサイト)。既定は文字のボタン。アイコンはホストが URL を渡したときだけ。揃え・形・色(ブランド / 黒 / 白)・高さ・間隔 |
| 動画 | `mailcraft/video` | 動画へリンクするサムネイルと、その下の再生の案内(ボタン / 文字のリンク / なし)。見出し・長さ・幅・揃え・ボタンの色 |

- **リスト**: 守ることは [requirements/list-block.md](requirements/list-block.md) にあり、そのままテストとして動きます(`tests/list-block.spec.test.ts`)。
  - 項目は「繰り返しの一覧」(`list`)で編集します。入れられるのは文字と差し込みタグだけです(太字とリンクはまだありません)。
  - `<ul>` ではなく、1 項目 = 1 行の表で書き出します。`<li>` はマークと文を一緒にしか塗れず、文の色を指定し直すとダークモードで固定されてしまうためです。長い項目の 2 行目は、文の先頭にそろいます。
  - そのため、読み上げソフトは「リスト」とは読み上げず、「• りんご」「1. りんご」と 1 行ずつ読みます。
  - `createListBlock({ items: LIST_TEXT.ja })` で、新しいブロックの項目が日本語になります(既定は英語)。

![書き出したリスト(箇条書き、番号付き、色なし)](images/blocks-list/export.png)

- **表**: 守ることは [requirements/table-block.md](requirements/table-block.md) にあり、そのままテストとして動きます(`tests/table-block.spec.test.ts`)。
  - セルは「文の表」(`table`)で編集します。入れられるのは文字と差し込みタグだけです(太字、リンク、セルの結合はまだありません)。
  - 列の幅はすべて同じです。狭い画面でも表の形のまま縮み、セルの中で折り返します。
  - 6 列、50 行を超えた分はメールに出ませんが、保存データには残ります。超えた所に文があると、送信前チェックで知らせます。**この知らせだけを止める** には `createTableBlock({ overLimitNotice: false })` を使います(既定は `true`)。
  - 見出しの文字色は、見出しの背景色と比べて確かめます(通常とダークモード。4.5:1)。
  - `createTableBlock({ cells: TABLE_TEXT.ja })` で、新しいブロックの中身が日本語になります(既定は英語)。
- **メニュー**:
  - リンクは「繰り返しの一覧」(`list`)で編集します。追加・削除・並べ替え(ボタン / キーボード / ドラッグ)ができ、それぞれ取り消し 1 回分です。文言が空のリンクは表示されません。
  - 以前の版(v1: 6 個の固定の枠 `label1`〜`label6` / `url1`〜`url6`)で保存されたメニューは、読み込み時に `migrate` で一覧(v2)に変換されます。文言のある枠だけが順番どおりに残ります。
  - 狭い画面では、項目の途中ではなく **項目と項目の間** で折り返します(区切りと文言を 1 つの単位にしています)。メディアクエリを使わないので、どのクライアントでも同じです。
  - 色を空にすると、リンクと区切りはメールの既定の色を使い、ダークモードでも読める色が書き出されます。色を指定するとダークモードでもその色のままなので、ダークの背景で読みにくい色(リンク 4.5:1 未満、区切り 3:1 未満)は監査が警告します。
  - フォントはメール全体のもの(Web フォント込み)を継承します。
  - 項目の間隔: Outlook(Word エンジン)はインライン要素の余白を無視するため、Outlook にだけ見える改行しないスペースで間隔を付けます(ほぼ同じ幅)。
  - 監査では、リンクが無い(空 / `#`)項目と、項目が 1 つも無いメニューを警告します。テキスト版では、リンクの無い項目は文言だけになります。
  - 既知の制限: Mailchimp の `*|ARCHIVE|*` や SFMC の `%%view_email_url%%` のような URL は、いまはコア(`ctx.url`)が `#` に置き換えます(#123)。`{{…}}` 形式は使えます。
  - 文言と URL には差し込みタグ(`{ }` ボタン)が使えます。

![メニューのブロックとプロパティパネル](images/blocks/menu-panel.png)

- **SNS リンク**:
  - **既定は文字のボタン**です。サービス名(または項目の表示名、例「LINE 公式」)を色付きの角丸ボタンで書き出すので、どのメールアプリでも表示され、スクリーンリーダーにも名前が伝わります。
    - Outlook には表のセルで書き出します(VML は使いません)。それ以外のアプリには、項目単位で折り返すインライン要素で書き出します。
    - ブランド色はどれも白い文字と 4.5:1 以上のコントラストがあります。
  - **mailcraft はロゴ画像を同梱しません。** アイコンを使う場合は、ホストが **自分で使用許諾を得たアイコン** を https で配信し、そのフォルダを渡します:
    `createSocialBlock({ iconBaseUrl: 'https://cdn.example.com/social' })`(`renderHtml` にも同じ定義を渡します)。
    - ファイル名は固定です: `<service>.png`(ブランド色)、`<service>-black.png`、`<service>-white.png`。
    - `<service>` は `x facebook instagram linkedin youtube tiktok line pinterest threads email website` のどれかです。
    - 画像は正方形で、表示サイズの 2 倍を推奨します(既定 32px なら 64×64)。
  - `iconBaseUrl` は、クエリ・フラグメント・認証情報・差し込みタグを含まない `https:` の URL に限ります。それ以外の値は無視され、文字のボタンになります。
  - デザインの JSON はどちらの表示でも同じです。
  - **監査が警告するもの:**
    - リンクの無い項目;
    - `mailto:` で始まらないメールの項目(差し込みタグだけの URL は可);
    - 項目が 1 つも無いブロック;
    - ダークモードの背景での黒いアイコン;
    - 明るい背景(行の背景、無ければコンテンツの背景)での白いアイコン。

    項目の URL は、必須の特殊リンクとしても数えられます。

![SNS リンクのブロックとプロパティパネル](images/blocks-social/panel-en.png)

- **動画**:
  - メールでは動画を再生できないため、**サムネイル画像(リンク)+ その下の再生の案内** にします。
    - 案内は、組み込みのボタン(Outlook 対応)、文字のリンク、なしの 3 種類です。
  - テキスト版は「見出し: 案内 (URL)」です。見出しが空のときは、代わりに代替テキストを使います。
  - **画像の上に再生マークは重ねません。** CSS の背景画像か VML が必要で、プラグインの出力では使えず、Outlook でも表示されないためです。
  - **書き出しは保存された値だけを使います。**
    - パネルで YouTube のリンクを入れると、サムネイルに YouTube の画像(`https://i.ytimg.com/vi/<ID>/hqdefault.jpg`)が入ります(`derive`。リンクと同じ取り消し単位)。
      - 前のリンクの YouTube のサムネイル以外の値(自分の画像など)は上書きしません。前のリンクの YouTube のサムネイル(自動で入れたもの、または手で貼ったもの)は、リンクを別の動画に変えると追従し、YouTube 以外にすると空に戻します。
      - 受信者は YouTube の画像サーバー(i.ytimg.com)から読み込みます。自前の画像に差し替えても構いません。
    - ほかで作ったデザインなど、YouTube のリンクでサムネイルが空のときは、送信前チェックに貼るべき URL をそのまま表示します。
    - `createVideoBlock({ youtubeThumbnails: false })` で、自動入力と案内の両方を止められます。
  - **サムネイルの欄は画像 URL の欄です**(`image: true`)。Web ページの URL や読み込めない URL は欄の下で理由を示し、全角の文字や `https://` の抜けは直します。YouTube のページそのものを貼ったときは、送信前チェックが使うべき画像の URL を示します。
  - **案内の文言の言語:** `createVideoBlock({ buttonText: VIDEO_BUTTON_TEXT.ja })` で、新しいブロックの文言が「▶ 動画を見る」になります(既定は「▶ Watch the video」)。文言はブロックに保存されるので、書き出しはエディタの言語に左右されません。
  - **監査が警告するもの:**
    - リンクやサムネイルが無い;
    - 代替テキストが無い、または意味の無い語(「画像」「サムネイル」、`IMG_1234.jpg` のようなファイル名など。画像ブロックと同じ判定);
    - 案内の文言が空。

    案内が「なし」で、代替テキストや見出しからも動画だと分からないときはヒントを出します。
  - **制限:** サムネイルは URL で入力します。プラグインのパネルからは、まだメディアライブラリを使えません。

![動画のブロックとプロパティパネル](images/blocks-video/panel-en.png)

## まだ無いもの(第 2 段階以降)

- 独自のプロパティ部品(`registerControl`)、フック(`addFilter` / `addAction`)、プラグインのまとめ登録(`plugins: [...]`、i18n 辞書の統合)
  → ROADMAP 3-2〜3-4。
- キャンバス上での直接編集(テキストのインライン編集)。いまはプロパティパネルから編集します。
- 組み込みブロックを公開 API で作り直すこと(ドッグフーディング)。同梱ブロック(`mailcraft/blocks`)は公開 API だけで作っています。
- 同梱ブロックの続き: SNS アイコン(アイコン画像の配信元をホストが指定する `iconBaseUrl`。data URI は Gmail / Outlook で表示されないため)など。

## 確認方法 🧪

- 共通の要件: 組み込みと同梱のブロックは、すべて [requirements/blocks.md](requirements/blocks.md) の要件を守ります(`tests/blocks.spec.test.ts`)。
  mailcraft に同梱するブロックを増やすときは、同じテストの一覧に 1 件足します。足し忘れると赤になります。
- 単体: `tests/custom-blocks.test.ts`(描画・島・VML・往復保持・migrate・プレーンテキスト・監査・サニタイズ / trusted・トークン偽造・
  定義エラー・アイコン・レジストリの独立性・inheritsColor)、`tests/custom-blocks-editor.test.ts`(パレット・キャンバス・書き出し・差し込みタグの `{ }` ボタン・
  プラグイン無し・「+」検索・埋め込みの警告・スキーマ)、`tests/shortcuts.test.ts`(⌘K に出る・組み込みの後・Enter で挿入)。
- 実ブラウザ(list フィールド): `tests/e2e/list-field-real.mjs`(ボタン・キーボード・マウス / タッチのドラッグ・Esc、min / max、フォーカス、取り消し、読み上げ 英 / 日。ライブラリのビルドとその場のテストページで動く)。
- 実ブラウザ: `tests/e2e/custom-blocks-real.mjs`(パレット → 追加 → パネル編集 → キャンバス / 書き出し、履歴ラベル、「+」「/」、⌘K(英語 / 日本語の title で検索 → Enter)、フィールドの `{ }` で差し込みタグを挿入、
  リスト表示・パンくず、日本語、プラグイン無しのプレースホルダと保持、migrate)。結果は JSON Lines でも残します。
