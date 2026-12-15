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

- `relays`：カンマ区切りのリレー URL。指定するとそのリレー集合になり、画面上では変更できません。省略すると同じオリジンに保存された設定（画面上で追加・削除したもの）が使われます
- `pubkey`：hex または npub。フォロー表示の対象を固定します。ログイン UI は出ません
- `auto-login`：付けると、ホストページの `window.nostr`（NIP-07 / nostr-login）を `getPublicKey()` だけで読み（署名はしません）、その公開鍵をフォロー表示に使います。鍵はホスト所有として保存されず、`nlAuth` の logout で解除されます。付けなければ何も読みません。`pubkey` 属性や `setPubkey()` で固定した鍵が優先されます
- `theme`：`light` / `dark` でテーマを固定します（テーマ切り替えボタンは表示されません）
- `lang`：UI の表示言語（`ja` / `en`）。省略するとページの `<html lang>` に従い、それも無ければ日本語になります。対応していない言語の場合は英語になります

属性がなくても、見ている人が画面上でリレーを変更できます。ログインボタンは既定では表示されません（公開中のサイトが nostr-login を読み込み、`enableLogin()` で有効化しています）。埋め込みでは `pubkey` 属性や `setPubkey()` を使ってください。

### メソッド

埋め込み側のスクリプトからは次のメソッドを呼べます。

- `setPubkey(pubkey)` / `clearPubkey()`：公開鍵の設定と解除
- `addRelays(urls)`：リレーの追加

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
