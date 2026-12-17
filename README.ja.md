<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle のアイコン" />
</p>

# Tentacle

[English](./README.md) | 日本語

Nostr のテキスト投稿（text note）を購読して雰囲気を楽しむ Web ビューワーです。事前に設定されたリレーだけを対象に、見つかった投稿をその出元になったリレーと結びつけて表示します。

同じ投稿が複数のリレーで見つかった場合は、ひとつにまとめて、見つかったリレーすべてと結びつけます。

公開中のサイト: https://ikanoasi10.github.io/tentacle/

## Embed

`<tentacle-viewer>` を1つだけページに置いてください。About カード（アプリ情報とライセンスのカード。ビューワーの外側を押すと閉じます）とリレーノードのドラッグ以外は表示専用で、フィード切り替え、リレー設定、テーマ操作、ログイン、設定の保存は埋め込み先ページの担当です。ログインは必須ではなく、リレーが無ければ何も表示しません。

> **秘密鍵（`nsec1...` や秘密鍵の hex）を HTML・JavaScript・属性のどこにも書かないでください。** Tentacle が必要とするのは公開鍵だけです。

```html
<script>
  document.addEventListener("tentacle-ready", (e) => console.log(e.detail.relays));
  document.addEventListener("tentacle-relay-status", (e) =>
    console.log(e.detail.url, e.detail.status),
  );
  document.addEventListener("tentacle-relay-move", (e) => console.log(e.detail.positions));
  document.addEventListener("tentacle-cards-change", (e) => console.log(e.detail.count));
</script>
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  id="viewer"
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
<script type="module">
  const viewer = document.querySelector("#viewer");
  // 属性はすべて省略可で、マークアップに書くか、このように設定します:
  viewer.setAttribute("pubkey", "npub1..."); // 64文字の小文字 hex / nprofile1... でも可
  viewer.setAttribute("feed", "follow"); // public（既定） | follow | buzz
  viewer.setAttribute("theme", "custom"); // light | dark | custom。省略時はシステムに従う
  viewer.setAttribute("custom-theme", "#101418,#1b222b,#57a7ff"); // 背景、地色、アクセント
  viewer.setAttribute("lang", "en"); // ja | en。省略時は最も近い lang、次にブラウザ、最後に日本語
  viewer.toggleAttribute("data-saver", true); // あれば有効で、値は問いません
  viewer.removeAttribute("feed"); // 既定に戻す

  const status = viewer.relayStatus("wss://relay.example.com");
  await viewer.clearCache();
</script>
```

スクリプトは依存パッケージを含む自己完結したファイルです。代入する Tentacle のプロパティはありません。属性はスクリプトの読み込み前から書いておけ、接続後の変更はすぐ反映されます。`relays`、`feed`、`theme`、`custom-theme` のいずれかが不正な間は、直すか削除するまで表示しません。

- `relays` — `ws://` やスキームなしのホストも受け付け、値は正規化して重複を取り除きます。カンマを含むリレー URL は指定できません。省略した場合や、接続中に削除する（または空にする）とリレーなしになります。
- `pubkey` — `nprofile` のリレーヒントは使わず、ビューワーは `window.nostr` を読みません。省略した場合や不正な値では公開鍵設定なし扱いになります。
- `feed` — `public` はリレーから届く投稿、`follow` は `pubkey` のユーザーとそのフォロー先の投稿、`buzz`（急上昇）はリアクションで評価した過去の投稿を表示します。**`follow` でも有効な `pubkey` が無い間は、属性の値を `follow` のまま保ってパブリックフィードを表示し、画面上で切り替わりを知らせるものはありません。**
- `custom-theme` — 色は6桁の hex で、背景は不透明です。省略した場合や空の場合は組み込みのカスタムテーマを使います。
- `data-saver` — あると画像とリアクションを省略します。
- `lang` — 他の言語タグでは英語になります。

### メソッド

- `relayStatus(url)` — `connecting`、`open`、`closed`、`error` のいずれかを返します。不正な URL や現在の集合に無いリレーでは `"closed"` を返します。
- `clearCache()` — キャッシュを消し、表示中カードを除去して取得中の処理をキャンセルします。消去が終わると解決する Promise を返します。消去はできる範囲で行います。

### イベント

最初の `tentacle-ready` が必要なら、要素を接続する前にリスナーを付けてください。

- `tentacle-ready` — 要素が接続されて表示されるときに発火します。`detail.relays` には現在のリレー URL が入ります。
- `tentacle-relay-status` — リレーの接続状態が変わったときに発火します。
- `tentacle-relay-move` — リレーノードのドラッグが終わったときに発火します。`detail.positions` には現在の全リレーノード位置が `{ [url]: { x, y } }` 形式（ステージに対する割合）で入ります。
- `tentacle-cards-change` — カードの数が変わったときに発火します。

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
