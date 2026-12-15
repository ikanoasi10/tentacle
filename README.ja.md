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
- `pubkey`：hex または npub。フォロー表示の対象を固定します。ログイン UI は出ません。変更するとフォロー表示が切り替わり、削除するとその鍵が解除されます（保存済みの鍵があればそちらに戻ります）。不正な値は無視されます。鍵はホスト所有として保存されません
- `auto-login`：付けると、ホストページの `window.nostr`（NIP-07 / nostr-login）を `getPublicKey()` だけで読み（署名はしません）、その公開鍵をフォロー表示に使います。鍵はホスト所有として保存されず、`nlAuth` の logout で解除されます。付けなければ何も読みません。`pubkey` 属性や `setPubkey()` で固定した鍵が優先されます
- `theme`：`light` / `dark` でテーマを固定します（テーマ切り替えボタンは表示されません）
- `lang`：UI の表示言語（`ja` / `en`）。省略するとページの `<html lang>` に従い、それも無ければ日本語になります。対応していない言語の場合は英語になります

属性がなくても、見ている人が画面上でリレーを変更できます。ログインボタンは既定では表示されません（公開中のサイトが nostr-login を読み込み、`enableLogin()` で有効化しています）。埋め込みでは `pubkey` 属性や `setPubkey()` を使ってください。

### メソッド

`setPubkey()` / `clearPubkey()` は要素が接続される前でも呼べます。最後の呼び出しがキューされ、接続時に適用されます（`setPubkey()` の戻り値は値が妥当な鍵かどうかです）。その他のメソッドは接続前に呼ぶとエラーになります。`setPubkey()` で設定した鍵は、`enableLogin()` を呼んだかどうかによらずホスト所有として保存されません。保存されるのは `setPubkey(pubkey, { persist: true })` と明示した場合だけです。`pubkey` 属性の削除や auto-login の logout でホスト所有の鍵を解除すると保存済みの鍵（あれば）に戻りますが、`clearPubkey()` は保存済みの鍵も消してゲストに戻ります。

- `setPubkey(pubkey, { persist }?)` / `clearPubkey()`：公開鍵の設定と解除（hex または npub）。`persist: true` のときだけ保存され、それ以外はホスト所有として保存されません
- `enableLogin()`：ログイン UI を表示します。nostr-login はホストページが読み込み、ログインボタンを押すと標準の `nlLaunch` イベント（`detail: "welcome-login"`）が `document` に発火します
- `addRelays(urls)`：リレーの追加

### イベント

- `tentacle-ready`：要素の接続完了時に発火します。`detail: { pubkey, relays }`（ゲストのとき `pubkey` は `null`）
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
