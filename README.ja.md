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

| 属性名   | とりうる形式                                                                   | 説明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relays` | `wss://relay.example.com,wss://relay2.example.com`（カンマ区切りのリレー URL） | 指定するとそのリレー集合になり、画面上では変更できません。属性を変更すると集合が置き換わり、削除する（または空にする）と、同じオリジンに保存された設定に戻ります。不正な値のときはコンソールエラーを出して、属性を直すか削除するまで表示しません。省略すると、見ている人が画面上でリレーを変更できます（同じオリジンに保存された設定が使われます）                                                                                                                                                                                                                                                                              |
| `pubkey` | hex、`npub1...`、または `session`                                              | フォローフィードを表示するユーザーの公開鍵。属性を変更するとユーザーが切り替わり、削除・不正な値では公開鍵なしになります。`session` の場合は、接続時または属性が `session` に変わったときに埋め込み先ページの `window.nostr`（NIP-07）を `getPublicKey()` だけで一度読み（現れるまで最大12秒待ちます。署名はしません）、その公開鍵を使います。現れない・読めない場合は公開鍵なしのままで、その後の埋め込み先ページでのログイン／ログアウトには追随しません（読み直すには再接続するか、属性を一度別の値にして戻してください）。鍵は保存されません。省略すると、この属性が設定されるまで公開鍵なしで、`window.nostr` は読みません |
| `theme`  | `light` または `dark`                                                          | テーマを固定します（テーマ切り替えボタンは表示されません）。属性を変更するとテーマが変わり、削除すると保存されたテーマ設定に戻ります。不正な値のときはコンソールエラーを出して、属性を直すか削除するまで表示しません。省略すると、保存されたテーマ設定が使われます                                                                                                                                                                                                                                                                                                                                                              |
| `lang`   | `ja` や `en` などの言語タグ                                                    | UI の表示言語。対応していない言語の場合は英語になります。省略すると、ページの `<html lang>` に従い、それも無ければ日本語になります                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

### メソッド

メソッドは接続後に呼んでください。接続前に呼ぶとエラーになります。

- `clearLocalData()`：このコンポーネントが保存した設定とキャッシュ（プロフィール・リレーリスト）を全部消します。保存先は同一オリジンの localStorage（`tentacle-settings`）と IndexedDB（`tentacle`）で、同じオリジンの埋め込み同士で共有されます。`pubkey` 属性のユーザーと `relays` 属性のリレーはそのままです。消去が終わると解決する Promise を返します

### イベント

- `tentacle-ready`：要素が接続されるたびに発火します。`detail: { pubkey, keyMode, relays }`（公開鍵がないとき `pubkey` は `null`、`keyMode` は `pubkey` 属性が `session` なら `"session"`、それ以外は `"pubkey"` で、公開鍵がない場合も入ります。`pubkey="session"` では鍵の取得が終わるまで `pubkey` は `null` で、取得できると `tentacle-pubkey-change` が発火します）
- `tentacle-pubkey-change`：実効の公開鍵が変わったときに発火します。`detail: { pubkey }`（公開鍵がないとき `null`）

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
