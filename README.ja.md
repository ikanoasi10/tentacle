<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle のアイコン" />
</p>

# Tentacle

[English](./README.md) | 日本語

Nostr のテキスト投稿（text note）を購読して雰囲気を楽しむ Web ビューワーです。事前に設定されたリレーだけを対象に、見つかった投稿をその出元になったリレーと結びつけて表示します。

同じ投稿が複数のリレーで見つかった場合は、ひとつにまとめて、見つかったリレーすべてと結びつけます。

公開中のサイト: https://ikanoasi10.github.io/tentacle/

## Embed

埋め込める要素は2種類あります。どちらか1つだけをページに置き、CSS で高さを指定してください。

- `<tentacle-viewer>` は About カードとリレーノードのドラッグ以外は表示専用です。フィード切り替え、リレー設定、テーマ操作、ログイン、設定の保存は埋め込み先ページ（ホスト）の担当で、ホストは以下の属性・プロパティ・メソッド・イベントでビューワーを操作します。
- `<tentacle-host>` はビューワーを内包し、公式ページの操作 UI（フィード、リレー設定、テーマ、ログイン、同一オリジンへの設定保存）を提供します。

1ページで動くビューワーは1つだけです。両方の要素を置いたり、どちらかを複数置いたりするのは対象外で、コンソールに警告が出ます。2つ目のビューワー（ホスト内包分を含む）や2つ目のホストは inert になるため、ビューワーの後に置いたホストは操作 UI が出ても投稿を表示できません。inert な要素は、先行要素が消えても自動では有効化されません。再接続してください。

どちらのスクリプトも依存パッケージを含む自己完結したファイルです。同梱したライブラリのライセンスは、ビューワーの About カードから確認できます。

### ビューワー: `<tentacle-viewer>`

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

ビューワーは以下の属性・プロパティの値を保存しません。保存はホストの担当です。ただし、プロフィール・プロフィールのミス・リレーリストのキャッシュは同一オリジンの IndexedDB（`tentacle`）に保持し、`clearCache()` で消せます。

#### 属性とプロパティ

属性とプロパティは、要素へ値を渡す方法が違います。

- 属性は HTML の文字列です（`data-saver` は有無だけです）。マークアップに書くか、`setAttribute()` / `removeAttribute()` で変更します。スクリプトの読み込み前から書いておけます。接続後に変更すると、すぐ反映されます（`data-saver` では購読と新しく表示するカードに反映され、表示中のカードは退場までそのままです）。
- プロパティは要素オブジェクトへ代入する JavaScript の値です。HTML 属性に入らない配列やオブジェクトを渡すために使います。`tentacle-viewer.js` の読み込み後に、接続前・接続後のどちらでも代入できます。代入すると値全体が置き換わります。プロパティから読み取った配列やオブジェクトを変更しても、ビューワーには反映されません。
- 属性とプロパティの両方があるのは `relays` だけで、どちらも同じリレー集合を操作します（下記）。他の属性に対応する Tentacle のプロパティはなく、`viewer.feed = "follow"` のように代入しても効果はありません。例外は標準の `lang` プロパティで、`lang` 属性を反映します。`customTheme` / `relayPositions` はプロパティだけで、同名の属性を書いても効果はありません。

```js
const viewer = document.querySelector("tentacle-viewer");
viewer.relays = ["wss://relay.example.com", "wss://relay2.example.com"];
viewer.setAttribute("theme", "custom");
viewer.customTheme = { bg: "#101418", surface: "#1b222b", accent: "#57a7ff" };
```

#### 属性

属性はすべて省略可です。

- `relays`
  - とりうる形式: `wss://relay.example.com,wss://relay2.example.com`（カンマ区切りのリレー URL。`ws://` やスキームなしのホストも受け付け、正規化して重複を取り除きます）
  - 説明: 現在のリレー集合で、`relays` プロパティと同じ集合です。属性を変更すると集合が置き換わり、接続中に削除する（または空にする）とリレーなしになります。ただし現在の集合がカンマを含む `relays` プロパティ由来で属性が既に無い場合は、`viewer.relays = []` を代入して消してください。空の要素は無視します。不正な URL を含む値のときはコンソールエラーを出して、不正な属性をすべて直すか削除するまで表示しません。省略すると、接続前に `relays` プロパティへ代入していない限りリレーなしで始まります
- `pubkey`
  - とりうる形式: 64文字の小文字 hex、`npub1...`、`nprofile1...`（`nprofile` のリレーヒントは使いません）
  - 説明: ユーザーの公開鍵で、フォローフィードと `fetchReadRelays()` に使います。属性を変更するとユーザーが切り替わり、削除・空・空白のみ・不正な値では公開鍵設定なし扱いになります（不正な値ではコンソール警告を出します。空・空白のみでは出しません）。ビューワーは `window.nostr` を読まず、鍵も保存しません。省略すると公開鍵設定なし扱いです
- `feed`
  - とりうる形式: `public`、`follow`、`buzz`
  - 説明: 表示するフィードです。`follow` には `pubkey` が必要で、無い間は属性の値を保ったままパブリックフィードを表示します。不正な値（前後に空白がある値を含む）のときはコンソールエラーを出して、不正な属性をすべて直すか削除するまで表示しません。省略する（または空・空白のみにする）とパブリックフィードです
- `theme`
  - とりうる形式: `light`、`dark`、`custom`
  - 説明: テーマです。`custom` では `customTheme` プロパティを使い、未設定または不正な場合は組み込みのカスタムテーマを使います。不正な値（前後に空白がある値を含む）のときはコンソールエラーを出して、不正な属性をすべて直すか削除するまで表示しません。省略する（または空・空白のみにする）とシステムに従います。ビューワーは、解決したテーマがライトの場合に要素へ `data-theme="light"` を設定し（それ以外では削除し）、`custom` では inline style の `--t-*` カスタムプロパティと `color-scheme` も書き込みます
- `data-saver`
  - とりうる形式: 有無（値は問いません。`data-saver="false"` でも有効になります）
  - 説明: あると画像とリアクションを省略します。省略すると表示します
- `lang`
  - とりうる形式: `ja` や `en` などの言語タグ
  - 説明: UI の表示言語です（対応は `ja` と `en` で、他の有効な言語タグでは英語になります）。属性を変更すると切り替わります。省略すると、接続時に要素自身や祖先（`<html lang>` を含む）で最も近い `lang` 属性、次にブラウザの言語に従い、言語を決められなければ日本語になります。最も近い `lang` が空・不正な場合はブラウザの言語へ落ちます。接続後の変更を追うのは要素自身と `<html lang>` だけで、他の祖先は追いません

#### プロパティ

- `relays`
  - とりうる形式: リレー URL の `string[]`（`ws://` やスキームなしのホストも受け付け、正規化して重複を取り除きます）
  - 説明: `relays` 属性と同じリレー集合を配列で渡すもので、カンマを含む URL でも使えます。接続後に読み取ると現在の正規化済み URL が返ります。接続前は、まだ読んでいない属性ではなく、最後に代入したプロパティ値が返ります。代入すると集合がカンマ区切りで `relays` 属性へ反映されます。ただしカンマを含む URL がある場合は属性が削除されるため、属性が無いことが常に空集合を意味するわけではありません。実際の集合はプロパティで読んでください。接続前・接続後のどちらでも、属性とプロパティのうち最後に値を設定した方が優先されます。接続前や切断中に属性を削除しても、プロパティで代入した集合は消えないため、`[]` を代入して消してください。`null` や `undefined` の代入はリレーなしを意味し、空文字列の要素は不正です。接続中に不正な要素を含む値を代入するとコンソールエラーを出して、正常な `relays` プロパティを代入するか、属性を変更・削除するまで表示しません（他の不正な属性も直す必要があります）。接続前の不正な代入は、接続時に捨てられます。代入していない間は、接続後に `relays` 属性をそのまま反映します
- `customTheme`
  - とりうる形式: `#rrggbb` 形式の hex カラーを持つ `{ bg, surface, accent }`、または `undefined`
  - 説明: `theme="custom"` のときに使う色で、導出とコントラストの下限はビューワーが適用します。不正な値（または `undefined`）を代入すると未設定になり、組み込みのカスタムテーマを使います。`customTheme` 属性はありません。代入していない間は `undefined` です
- `relayPositions`
  - とりうる形式: `{ [url]: { x, y } }` 形式のノード位置（ステージに対する割合）
  - 説明: ノード位置の初期値または置き換えで、キーは正規化済みリレー URL です。有限な `x` / `y` の数値を持たない要素は無視します。プロパティを読むと、代入またはドラッグで決まった位置だけが返り、自動配置の位置は含まれないので、ホストはそれらを保存して復元できます。`relayPositions` 属性はありません。代入していない間は自動で配置します

#### メソッド

`closeAbout()` 以外は接続後に呼んでください。接続前、または `relays` / `theme` / `feed` が不正な間に呼ぶとエラーになります。inert な追加ビューワーでは何もしません（`fetchReadRelays()` は `[]` で解決し、`relayStatus()` は `"closed"` を返し、`clearCache()` は解決します）。

- `fetchReadRelays()`: `pubkey` のユーザーの kind:10002 の読み取りリレーを、現在のリレー集合から（集合が空の場合は組み込みの lookup リレーから）取得し、正規化した URL の配列で返します。リレー集合は変更しません。取り込み方（ローカルリレーをどこまで受け入れるかを含む）はホストが決めます。公開鍵がない場合や取得できない場合は空配列を返します
- `closeAbout()`: About カードが開いていれば閉じます。開いていなければ何もしません
- `relayStatus(url)`: リレーの接続状態（`connecting`、`open`、`closed`、`error`）を返します。不正な URL や現在の集合に無いリレーでは `"closed"` を返します
- `clearCache()`: ビューワー自身のキャッシュ（IndexedDB `tentacle` のプロフィール・プロフィールのミス・リレーリスト）を消し、表示中カードを除去して取得中の処理をキャンセルします。設定と鍵はホストのものなので触りません。消去が終わると解決する Promise を返します。消去は best-effort で、失敗しても警告を出すだけです

#### イベント

すべて bubbles / composed です。最初の `tentacle-ready` が必要なら、要素を接続する前にリスナーを付けてください。

- `tentacle-ready`: 要素が接続されて表示されるときに発火します（inert な追加ビューワーや不正な属性の間は発火しません。最初から不正だったビューワーを直したときは発火しますが、表示後に不正化して復帰したときは再発火しません）。`detail: { relays }` には現在の正規化済みリレー URL が入ります
- `tentacle-relay-status`: リレーの接続状態が変わったときに発火します。`detail: { url, status }`
- `tentacle-relay-move`: リレーノードのドラッグが終わったときに、動いていなくても発火します。`detail: { url, x, y }`
- `tentacle-cards-change`: カードの数が変わったときのほか、接続時やフィード・リレー集合・キャッシュのリセット時にも発火します。`detail: { count }`
- `tentacle-about-activate`: About カードのアバターがタップされたときに発火します。`detail: { egg }`
- `tentacle-about-change`: About カードが開閉したときに発火します。`detail: { open }`
- `tentacle-boot-done`: 起動画面が終わったときに要素ごとに1回だけ発火し、再接続では再発火しません
- `tentacle-busy-change`: 読み込み表示が切り替わったときに発火します。`detail: { busy }`

### ホスト: `<tentacle-host>`

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-host.js"></script>
<tentacle-host style="height: 100vh"></tentacle-host>
```

ホストはログイン画面を含む公式ページの UI を提供し、設定とログイン鍵を同一オリジンの local storage（`tentacle-settings` と `tentacle-pubkey`）へ保存します。ビューワーと違い、`relays` / `pubkey` / `feed` / `theme` / `data-saver` 属性は受け付けず、対応するプロパティもありません。これらはホストの UI と保存設定で管理します。入力として受け付ける属性は `lang` だけです。ビューワーと同様に、解決したテーマがライトの場合に自身へ `data-theme="light"` を設定し（それ以外では削除し）、カスタムテーマでは inline style の `--t-*` カスタムプロパティと `color-scheme` を書き込みます。祖先の `lang` は内包ビューワーへ同じようには届かない場合があるため、ホストとビューワーの言語を揃えるにはホスト要素自身へ設定してください。`clearLocalData()` メソッドは Promise を返し、Tentacle の保存設定・ログイン鍵・ビューワーのキャッシュ・アプリシェルのキャッシュを消します（best-effort で、同梱する nostr-login 自身が保存したものは消しません）。ビューワーのキャッシュも消すには、ホストが接続している間に呼んでください。接続前や切断後ではビューワーのキャッシュが残る場合があります。inert な2つ目のホストでは何もせず解決します。ビューワーのイベントはホストを target として外側へ bubbles します。ホスト要素の他のプロパティやメソッドは埋め込み API ではありません。

## Develop

```sh
mise install   # node, hk
vp dev         # dev server
vp build       # static build in dist/
npm run build:lib # library build in dist-lib/
mise run check # lint + format check
mise run test  # tests
```

## Napplet（Experimental）

NIP-5D napplet としても公開しています（kind 35129、d は `tentacle`）。

`naddr1qqy8getww3skxmr9qythwumn8ghj7un9d3shjtnwv9c8qmr9wsh8xmmeqyxhwumn8ghj7mn0wvhxcmmvqgsznvar8m4x8qszf0sp86aj4v838a8gtfsf26c2dqsw29erkq9pc0srqsqqpzfeaafv4x`

## 免責

このプロジェクトは100% Vibecodedです。

[![AI Slop](https://narusenia.github.io/ai-slop-badge/badges/ai-slop-mini-clean.svg)](https://narusenia.github.io/ai-slop-badge/)
