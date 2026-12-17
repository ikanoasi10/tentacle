<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle のアイコン" />
</p>

# Tentacle

[English](./README.md) | 日本語

Nostr のテキスト投稿（text note）を購読して雰囲気を楽しむ Web ビューワーです。事前に設定されたリレーだけを対象に、見つかった投稿をその出元になったリレーと結びつけて表示します。

同じ投稿が複数のリレーで見つかった場合は、ひとつにまとめて、見つかったリレーすべてと結びつけます。

公開中のサイト: https://ikanoasi10.github.io/tentacle/

## Embed

ページに1つだけ置く表示専用要素です。操作 UI と設定の保存は埋め込み先ページの担当です。秘密鍵（`nsec1...` や hex）は書かないでください。必要なのは公開鍵だけです。

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer style="height: 100vh" relays="wss://relay.example.com"></tentacle-viewer>
```

### 属性

すべて省略可能で、変更はすぐ反映されます。`relays`、`pubkey`、`feed`、`theme`、`custom-theme` のいずれかが不正な間は、直すか削除するまで表示しません。

- `relays` — カンマ区切りのリレー URL（カンマを含む URL は指定不可）。省略・空: リレーなしで何も表示しません。
- `pubkey` — `npub1...`、64文字の小文字 hex、`nprofile1...`（リレーヒントは使わず、`window.nostr` は読みません）。省略・空: 公開鍵設定なし。
- `feed` — `public`（既定）、`follow`（`pubkey` のユーザーとフォロー先。`pubkey` がなければ `public` を表示）、`buzz`（リアクションで評価した過去の投稿）。
- `theme` — `light`、`dark`、`custom`。省略: システムに従います。
- `custom-theme` — `"#背景,#地色,#アクセント"`、6桁 hex。省略・空: 組み込みのカスタムテーマ。
- `lang` — `ja` または `en`。他の言語タグでは英語になります。
- `data-saver` — あると画像とリアクションを省略します。

### イベント

イベントは `document` まで伝わります。最初の `tentacle-ready` を受け取るには、上のスクリプトタグを、リスナー登録後にビューワーを読み込むモジュールに置き換えてください。

```html
<script type="module">
  document.addEventListener("tentacle-ready", (e) => console.log(e.detail.relays));
  await import("https://ikanoasi10.github.io/tentacle/tentacle-viewer.js");
</script>
```

- `tentacle-ready` — 接続されて表示されたとき。`detail.relays` に現在のリレー URL が入ります。
- `tentacle-relay-status` — `detail.url` と `detail.status`（`connecting` / `open` / `closed` / `error`）。
- `tentacle-relay-move` — ドラッグ終了時。`detail.positions` に全ノード位置が `{ [url]: { x, y } }` 形式で入ります。
- `tentacle-cards-change` — `detail.count` にカードの数が入ります。

### メソッド

- `clearCache()` — `document.querySelector("tentacle-viewer").clearCache()` で IndexedDB のプロフィールとリレーリストのキャッシュを消します。Promise を返し、消去はできる範囲で行います。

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
