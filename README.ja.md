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

属性はすべて省略可で、必須のものはありません。

- `relays`（省略可）：カンマ区切りのリレー URL。要素の接続時に読みます。指定するとそのリレー集合で固定され、画面上では追加・削除できません。同じオリジンに保存されたリレー設定も上書きしません。空の値は省略扱いですが、妥当な URL がひとつも無い値では空集合で固定され、画面上でも変更できません。省略すると、同じオリジンに保存されたリレー（初回は空）が使われ、見ている人が画面上で追加・削除できます
- `pubkey`（省略可）：hex または npub。ログイン UI を出さずにフォロー表示の対象を固定します。接続後に変更するとフォロー表示が切り替わり、削除すると、現在の鍵がこの属性由来の場合だけ解除されて、保存済みの鍵があればそちらに戻ります。不正な値は無視され、鍵はホスト所有として保存されません。省略すると属性では鍵を固定しないため、保存済みの鍵や `auto-login` が使われることがあります
- `auto-login`（省略可、真偽値属性）：付けると、ホストページの `window.nostr`（NIP-07 / nostr-login）を `getPublicKey()` だけで読み（署名はしません）、その公開鍵をフォロー表示に使います。`nlAuth` の logout や属性の削除でその鍵は解除され、保存済みの鍵があればそちらに戻ります。鍵はホスト所有として保存されません。省略すると、ホストページに nostr-login があっても、鍵のために `window.nostr` や `nlAuth` を読むことはありません
- `theme`（省略可）：`light` または `dark`。要素の接続時に読み、テーマを固定してテーマ切り替えボタンを表示しません。接続後に変更しても効かず、固定したテーマは保存されません。それ以外の値でもボタンは表示されず、保存済みテーマではなく OS のカラースキームに従います。省略すると、同じオリジンに保存されたテーマが使われ、保存が無ければ OS のカラースキームに従います
- `lang`（省略可）：UI の表示言語（`ja` / `en`）。接続後に変更すると表示言語が切り替わります（要素が再接続されるため、`enableLogin()` を有効化していた場合は再度呼んでください）。省略するとページの `<html lang>` に従い、それも無ければ日本語になり、対応していない言語の場合は英語になります

### 鍵の優先順位

接続時の実効の公開鍵は、次の順で決まります（後が優先）。

1. 同じオリジンに保存済みの鍵（あれば）
2. `pubkey` 属性（妥当な鍵が指定されている場合）
3. 接続前に呼ばれた最後の妥当な `setPubkey()` / `clearPubkey()`（あれば。不正な `setPubkey()` はキューされず、先にキューされた呼び出しも置き換えません）

`auto-login` はその後に始まります。保存済みの鍵（`{ persist: true }` で保存したものを含む）は上書きしますが、`pubkey` 属性や保存しない `setPubkey()` でホストが固定した鍵は上書きしません。接続後に `pubkey` 属性を変更したり `setPubkey()` を呼んだりすると鍵が切り替わりますが、`auto-login` から守られるのはホストが固定した鍵（属性、または保存しない `setPubkey()`）だけです。接続後に `{ persist: true }` で設定した鍵は、その後の `nlAuth` login で上書きされることがあります。

`enableLogin()` 自体は鍵を選びません。ログイン UI を表示するだけです（メソッド参照）。ログインをどう扱うかはホストページが決め、`nlAuth` を受けて `setPubkey()` を（`{ persist: true }` 付きでも無しでも）呼ぶと、その呼び出しが上記の `setPubkey()` の規則に従います。

`pubkey` 属性の削除、`auto-login` の削除、`nlAuth` の logout は、その出所の鍵だけを解除し、保存済みの鍵があればそちらに戻ります。`clearPubkey()` は保存済みの鍵も消してゲストに戻ります。ただし `auto-login` がある場合、その後の `nlAuth` login でその鍵が再び適用されます（接続前にキューした `clearPubkey()` の後でも同じです）。

鍵については、同じオリジンに保存されるのは `setPubkey(pubkey, { persist: true })` で設定した鍵だけです。`pubkey` 属性、通常の `setPubkey()`、`auto-login` の鍵はホスト所有として保存されず、`enableLogin()` を呼んだかどうかで変わりません。同様に、`relays` / `theme` 属性の値や `addRelays()` で追加したリレーも、ビューア自身の保存設定を上書きしません。

### メソッド

- `setPubkey(pubkey, { persist }?)`：公開鍵を設定します（hex または npub。`pubkey` は必須、`persist` は省略可）。戻り値は値が妥当な鍵かどうかで、不正な値では何も変わりません。接続前でも呼べますが、キューされるのは接続前の最後の呼び出しだけで、接続時に適用されます。鍵はホスト所有として保存されず、保存されるのは `persist: true` を明示した場合だけで、`persist` を省略すると既定は `false` です
- `clearPubkey()`：保存済みの鍵も含めて公開鍵を解除し、ゲストに戻ります。接続前でも呼べて、同じようにキューされます
- `enableLogin()`：既定では表示されないログイン UI を表示します。接続前に呼ぶとエラーになります。nostr-login はホストページが読み込み、ログインボタンを押すと標準の `nlLaunch` イベント（`detail: "welcome-login"`）が `document` に発火します。その後の `nlAuth` の処理と `setPubkey()` の呼び出しはホストページが行います。`enableLogin()` を呼ばなければログインボタンは表示されません
- `addRelays(urls)`：リレーを追加します（`urls` は必須）。接続前に呼ぶとエラーになります。追加したリレーはホスト提供として保存されません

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
