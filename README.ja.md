<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle のアイコン" />
</p>

# Tentacle

[English](./README.md) | 日本語

Nostr のテキスト投稿（text note）を購読して雰囲気を楽しむ Web ビューワーです。事前に設定されたリレーだけを対象に、見つかった投稿をその出元になったリレーと結びつけて表示します。

同じ投稿が複数のリレーで見つかった場合は、ひとつにまとめて、見つかったリレーすべてと結びつけます。

公開中のサイト: https://ikanoasi10.github.io/tentacle/

## Embed

このビューワーは Web Component（`<tentacle-viewer>` 要素）として、任意のページに埋め込めます。1ページに置けるのは1つだけです。2つ目以降の要素は動作せず、コンソールに警告が出ます。

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

ライブラリ（`build:lib` で生成）は依存パッケージを含む自己完結した単一ファイルです。同梱したライブラリのライセンスは、ビューアの About カードから確認できます。

要素には高さの指定が必要です。

### 属性

属性はすべて省略可です。

- `relays`：カンマ区切りのリレー URL。指定するとそのリレー集合になり、画面上では変更できません。省略すると、見ている人が画面上でリレーを変更できます（同じオリジンに保存された設定が使われます）
- `pubkey`：hex または npub。鍵の出所をこの属性に固定します（下の「鍵の出所」参照）。省略すると、この属性からは鍵を取りません
- `auto-login`：付けると鍵の出所をホストページのログインセッションに固定します（下の「鍵の出所」参照）。省略すると、`window.nostr` は読みません
- `theme`：`light` / `dark` でテーマを固定します（テーマ切り替えボタンは表示されません）。省略すると、保存されたテーマ設定が使われます
- `lang`：UI の表示言語（`ja` / `en`）。省略すると、ページの `<html lang>` に従い、それも無ければ日本語になります。対応していない言語の場合は英語になります

### 鍵の出所

鍵の出所は、要素が最初に接続された時点で次の3つのうち1つに決まり、以後変わりません。

1. `pubkey` 属性がある場合：その鍵を使います。属性を変更すると鍵が切り替わり、削除・不正な値ではゲストになります。鍵は保存されず、保存済みの鍵も上書きしません
2. `auto-login` 属性がある場合：ホストページの `window.nostr`（NIP-07 / nostr-login）を `getPublicKey()` だけで読み（署名はしません）、その鍵を使います。`nlAuth` の logout や属性の削除でゲストに戻ります。鍵は保存されず、保存済みの鍵も上書きしません
3. どちらも無い場合：保存済みの鍵（あれば）を使います。`setPubkey()` で設定した鍵は保存され、`clearPubkey()` で消えます。ログイン UI は `enableLogin()` を呼んだときだけ表示されます

`pubkey` と `auto-login` は併用できません。最初の接続時点で両方あると要素は動作せず、コンソールにエラーが出ます（片方を外して再接続すると動作します）。属性は有無で判定するため、`pubkey=""` や `auto-login="false"` でもその出所に固定されます。接続後に後から付けた `pubkey` / `auto-login` 属性は、出所が一致する場合にだけ効きます（1では `pubkey` の変更、2では `auto-login` の付け外し）。

### メソッド

メソッドは接続後に呼んでください。接続前に呼ぶとエラーになります。

- `setPubkey(pubkey)` / `clearPubkey()`：公開鍵の設定と解除（hex または npub）。出所3の場合だけ使え、設定した鍵は保存されます。不正な値では `setPubkey()` は `false` を返し、鍵は変わりません。出所1・2ではエラーになります
- `enableLogin()`：ログイン UI を表示します。出所3の場合だけ使えます。nostr-login はホストページが読み込み、ログインボタンを押すと標準の `nlLaunch` イベント（`detail: "welcome-login"`）が `document` に発火します。ログイン結果の反映もホスト側の仕事で、`nlAuth` の login / signup で `window.nostr.getPublicKey()` の鍵を `setPubkey()` に渡し、logout で `clearPubkey()` を呼んでください
- `addRelays(urls)`：リレーの追加

### イベント

- `tentacle-ready`：要素が接続されるたびに発火します。`detail: { pubkey, keyMode, relays }`（ゲストのとき `pubkey` は `null`、`keyMode` は `"host"` / `"auto"` / `"self"` のいずれか。出所2では鍵の取得が終わるまで `pubkey` は `null` で、取得できると `tentacle-pubkey-change` が発火します）
- `tentacle-pubkey-change`：実効の公開鍵が変わったときに発火します。`detail: { pubkey }`（ゲストのとき `null`）

どちらも bubbles / composed です。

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
