<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle のアイコン" />
</p>

# Tentacle

[English](./README.md) | 日本語

Nostr のテキスト投稿（text note）を購読して雰囲気を楽しむ Web ビューワーです。事前に設定されたリレーだけを対象に、見つかった投稿をその出元になったリレーと結びつけて表示します。

同じ投稿が複数のリレーで見つかった場合は、ひとつにまとめて、見つかったリレーすべてと結びつけます。

公開中のサイト: https://ikanoasi10.github.io/tentacle/

## 公開サイトのクエリパラメータ

公開サイトは起動時にクエリパラメータを1回だけ取り込み、設定として保存して、URL から取り除きます。名前と値は下の埋め込み属性と同じですが、`pubkey` は受け付けず、`data-saver` は値なし・`1`・`true` で有効、`0`・`false` で無効になり、`lang` はその訪問だけに効きます。空の値を指定すると、その設定をリセットします（`data-saver` は空の値で有効になります）。`relays` は繰り返し指定でき、保存済みの集合を置き換え、ローカル向けリレーと、https では `ws://` のリレーを除いて最大32件まで取り込みます。すべて除外対象の場合は `relays` を無視します。不正な値はキーごとに無視します。`relays` 以外は最初の値を使います。`custom-theme` の色の `#` は `%23` にエンコードしてください。

```
https://ikanoasi10.github.io/tentacle/?relays=wss%3A%2F%2Frelay.example.com&feed=buzz&theme=dark
```

## Embed

ページに1つだけ置く表示専用要素です。操作 UI と設定の保存は埋め込み先ページの担当です。秘密鍵（`nsec1...` や hex）は書かないでください。必要なのは公開鍵だけです。

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer style="height: 100vh" relays="wss://relay.example.com"></tentacle-viewer>
```

### 属性

変更は動的に反映されます。`relays`、`pubkey`、`feed`、`theme`、`custom-theme` のいずれかが不正な間は、直すか削除するまで表示しません。

- `relays` — 空白区切りのリレー URL。接続先のリレーです。省略すると、リレーなしで投稿は表示されません。
- `pubkey` — `npub1...`、64文字の小文字 hex、`nprofile1...` のいずれか。フォロー中フィード表示の対象ユーザーです。省略すると、公開鍵設定なしになります。
- `feed` — `public`、`follow`、`buzz` のいずれか。`public` は全投稿、`follow` は pubkeyのユーザーとフォロー中のユーザーによる投稿、`buzz` はアルゴリズムに基づいて評価された直近の人気投稿です（`pubkey` がなければ `follow` でも `public` を表示）。省略すると、`public` になります。
- `theme` — `light`、`dark`、`custom` のいずれか。表示テーマです。省略すると、システムに従います。
- `custom-theme` — `"#背景,#地色,#アクセント"` 形式の6桁 hex。`theme="custom"` の色です。省略すると、組み込みのカスタムテーマになります。
- `lang` — 言語タグ。表示言語です（`ja` で始まらなければ英語）。省略すると、ページの言語、次にブラウザの言語に従い、どちらもなければ日本語になります。
- `data-saver` — 値なし（有無だけ）。付けると画像とリアクションを省略します。省略すると、画像とリアクションを表示します。

### イベント

イベントは `document` まで伝わります。`detail` のリレー URL は正規化済みです。

- `tentacle-relay-status` — `detail.url` と `detail.status`（`connecting` / `open` / `closed` / `error`）。
- `tentacle-relay-move` — ドラッグ終了時。`detail.positions` に全ノード位置が `{ [url]: { x, y } }` 形式で入ります（ステージの大きさに対する割合）。
- `tentacle-cards-change` — `detail.count` にカードの数が入ります。

### メソッド

- `clearCache()` — `document.querySelector("tentacle-viewer").clearCache()` で IndexedDB のプロフィールとリレーリストのキャッシュを消します。Promise を返し、消去はできる範囲で行います。

## Develop

```sh
mise install   # node 26 (see engines / mise.toml), hk
hk install     # git hooks: staged check on commit, full check + test on push
npm ci
npm run dev    # dev server (regenerates licenses first, like build)
npm run build  # static build in dist/
npm run build:lib # library build in dist-lib/
mise run check # lint + format check (same as npm run check)
mise run test  # tests (same as npm test)
```

## Napplet（Experimental）

NIP-5D napplet としても公開しています（kind 35129、d は `tentacle`）。

`naddr1qqy8getww3skxmr9qythwumn8ghj7un9d3shjtnwv9c8qmr9wsh8xmmeqyxhwumn8ghj7mn0wvhxcmmvqgsznvar8m4x8qszf0sp86aj4v838a8gtfsf26c2dqsw29erkq9pc0srqsqqpzfeaafv4x`

## 免責

このプロジェクトは100% Vibecodedです。

[![AI Slop](https://narusenia.github.io/ai-slop-badge/badges/ai-slop-mini-clean.svg)](https://narusenia.github.io/ai-slop-badge/)
