<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle のアイコン" />
</p>

# Tentacle

[English](./README.md) | 日本語

Nostr のテキスト投稿（text note）を購読して雰囲気を楽しむ Web ビューワーです。事前に設定されたリレーだけを対象に、見つかった投稿をその出元になったリレーと結びつけて表示します。

同じ投稿が複数のリレーで見つかった場合は、ひとつにまとめて、見つかったリレーすべてと結びつけます。

公開中のサイト: https://ikanoasi10.github.io/tentacle/

## Embed

このビューワーは Web Component（`<tentacle-viewer>` 要素）として、任意のページに埋め込めます。About カード以外は表示専用で、フィード切り替え、リレー設定、テーマ、ログイン、設定の保存は埋め込み先ページ（ホスト）の担当です。ホストは属性・プロパティ・メソッド・イベントでビューワーを操作します。1ページに置けるのは1つだけです。2つ目以降の要素は動作せず、コンソールに警告が出ます。

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

公式ページと同じ操作 UI（フィード、リレー設定、テーマ、ログイン、同一オリジンへの設定保存）付きで埋め込む場合は、代わりに `tentacle-host.js` を読み込んで `<tentacle-host>` 要素を置いてください。ホストがビューワーを内包し、ログイン画面を含めその UI をすべて提供します。高さの指定が必要で、`lang` 属性を受け付け、`clearLocalData()` メソッドで保存した設定・ログイン鍵・キャッシュを消せます。`<tentacle-host>` と `<tentacle-viewer>` は1ページに1つだけ置いてください。2個目は inert になり警告が出ます。

ライブラリ（`build:lib` で生成）は依存パッケージを含む自己完結したファイルです。同梱したライブラリのライセンスは、ビューアの About カードから確認できます。

要素には高さの指定が必要です。

### 属性

属性はすべて省略可です。ビューワーはどれも保存しません。保存はホストの担当です。

- `relays`
  - とりうる形式: `wss://relay.example.com,wss://relay2.example.com`（カンマ区切りのリレー URL。`ws://` やスキームなしのホストも受け付けて正規化します）
  - 説明: 現在のリレー集合です。属性を変更すると集合が置き換わり、削除する（または空にする）とリレーなしになります。不正な値のときはコンソールエラーを出して、属性を直すか削除するまで表示しません。省略するとリレーなしで始まります
- `pubkey`
  - とりうる形式: 64文字の hex、`npub1...`、`nprofile1...`
  - 説明: ユーザーの公開鍵で、フォローフィードと `fetchReadRelays()` に使います。属性を変更するとユーザーが切り替わり、削除・空・空白のみ・不正な値では公開鍵設定なし扱いになります（不正な値ではコンソール警告を出します。空・空白のみでは出しません）。ビューワーは `window.nostr` を読まず、鍵も保存しません。省略すると公開鍵設定なし扱いです
- `feed`
  - とりうる形式: `public`、`follow`、`buzz`
  - 説明: 表示するフィードです。`follow` には `pubkey` が必要で、無い間は属性の値を保ったままパブリックフィードを表示します。不正な値のときはコンソールエラーを出して、属性を直すか削除するまで表示しません。省略するとパブリックフィードです
- `theme`
  - とりうる形式: `light`、`dark`、`custom`
  - 説明: テーマです。`custom` では `customTheme` プロパティを使います。不正な値のときはコンソールエラーを出して、属性を直すか削除するまで表示しません。省略するとシステムに従います
- `data-saver`
  - とりうる形式: 有無
  - 説明: あると画像とリアクションを省略します。省略すると表示します
- `lang`
  - とりうる形式: `ja` や `en` などの言語タグ
  - 説明: UI の表示言語で、属性を変更すると切り替わります。対応していない言語の場合は英語になります。省略すると、要素自身や祖先（`<html lang>` を含む）で最も近い `lang` 属性、次にブラウザの言語に従い、言語を決められなければ日本語になります

### プロパティ

- `relays`: リレー URL の配列。`relays` 属性と同じ集合で、カンマを含む URL でも使えます
- `customTheme`: `theme="custom"` のときに使う `{ bg, surface, accent }` の hex カラー。導出とコントラストの下限はビューワーが適用します
- `relayPositions`: `{ [url]: { x, y } }` 形式のノード位置（ステージに対する割合）。ノードをドラッグすると `tentacle-relay-move` が発火するので、ホストが保存できます

### メソッド

メソッドは接続後に呼んでください。接続前、または属性が不正な間に呼ぶとエラーになります（2個目の無効な要素では何もしません）。

- `fetchReadRelays()`: `pubkey` のユーザーの kind:10002 の読み取りリレーを取得し、正規化した URL の配列で返します。リレー集合は変更しません。取り込み方（ローカルリレーをどこまで受け入れるかを含む）はホストが決めます。公開鍵がない場合や取得できない場合は空配列を返します
- `closeAbout()`: About カードが開いていれば閉じます
- `relayStatus(url)`: リレーの接続状態（`connecting`、`open`、`closed`、`error`）を返します
- `clearCache()`: ビューワー自身のキャッシュ（IndexedDB `tentacle` のプロフィール・プロフィールのミス・リレーリスト）を消します。設定と鍵はホストのものなので触りません。消去が終わると解決する Promise を返します

### イベント

すべて bubbles / composed です。

- `tentacle-ready`: 要素が接続されて表示されるときに発火します（2個目の無効な要素、不正な属性の間、不正な属性からの復帰時には発火しません）。`detail: { relays }`
- `tentacle-relay-status`: リレーの接続状態が変わったときに発火します。`detail: { url, status }`
- `tentacle-relay-move`: リレーノードがドラッグで移動したときに発火します。`detail: { url, x, y }`
- `tentacle-cards-change`: カードの数が変わったときに発火します。`detail: { count }`
- `tentacle-about-activate`: About カードのアバターがタップされたときに発火します。`detail: { egg }`
- `tentacle-about-change`: About カードが開閉したときに発火します。`detail: { open }`
- `tentacle-boot-done`: 起動画面が終わったときに発火します
- `tentacle-busy-change`: 読み込み表示が切り替わったときに発火します。`detail: { busy }`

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
