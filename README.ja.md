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

- `relays`
  - とりうる形式: `wss://relay.example.com,wss://relay2.example.com`（カンマ区切りのリレー URL。`ws://` やスキームなしのホストも受け付けて正規化します）
  - 説明: 指定するとそのリレー集合になり、画面上では変更できません。属性を変更すると集合が置き換わり、削除する（または空にする）と、同じオリジンに保存された設定に戻ります。不正な値のときはコンソールエラーを出して、属性を直すか削除するまで表示しません。この属性のリレーは保存されません。省略すると、見ている人が画面上でリレーを変更できます（同じオリジンに保存された設定が使われ、保存された設定が無ければリレーなしで始まります）
- `pubkey`
  - とりうる形式: 64文字の hex、`npub1...`、`nprofile1...`、または `session`
  - 説明: ユーザーの公開鍵で、フォローフィードを使えるようにしたり、らくらく追加に使ったりします。属性を変更するとユーザーが切り替わり、削除・空・空白のみ・不正な値では公開鍵設定なし扱いになります（不正な値ではコンソール警告を出します。空・空白のみでは出しません）。`session` の場合は、接続時または属性が `session` に変わったときに埋め込み先ページの `window.nostr`（NIP-07）を `getPublicKey()` だけで一度読み（現れるまで最大12秒待ちます。署名はしません）、その公開鍵を使います。現れない・読めない場合は公開鍵設定なし扱いのままで、その後の埋め込み先ページでのログイン／ログアウトには追随しません（読み直すには再接続するか、属性を一度別の値にして戻してください）。鍵は保存されません（旧設定に残った鍵が公式ページで移行されるまで残る場合を除きます）。省略すると、この属性が設定されるまで公開鍵設定なし扱いで、`window.nostr` は読みません
- `theme`
  - とりうる形式: `light` または `dark`
  - 説明: テーマを固定します（テーマ切り替えボタンは表示されません）。属性を変更するとテーマが変わり、削除すると保存されたテーマ設定に戻ります。不正な値のときはコンソールエラーを出して、属性を直すか削除するまで表示しません。この属性のテーマは保存されません。省略すると、保存されたテーマ設定が使われます（保存された設定が無ければシステムに従います）
- `lang`
  - とりうる形式: `ja` や `en` などの言語タグ
  - 説明: UI の表示言語で、属性を変更すると切り替わります。対応していない言語の場合は英語になります。省略すると、要素自身や祖先（`<html lang>` を含む）で最も近い `lang` 属性、次にブラウザの言語に従い、言語を決められなければ日本語になります

### メソッド

メソッドは接続後に呼んでください。接続前に呼ぶとエラーになります（2個目の無効な要素では `clearLocalData()` は何もしません）。

- `clearLocalData()`：このコンポーネントが保存した設定とキャッシュ（プロフィール・プロフィールのミス・リレーリスト）を全部消します。保存先は同一オリジンの localStorage（`tentacle-settings`）と IndexedDB（`tentacle`）と Cache Storage（`tentacle-*`）で、同じキーを使う同一オリジン上のものすべて（公式ページや他の埋め込みを含む）で共有されるため、それらの保存された設定とキャッシュも一緒に消えます。`pubkey` 属性のユーザー、`relays` 属性のリレー、`theme` 属性のテーマはそのままです。設定にはリレーとその位置、フィードの選択、テーマ、データセーバーが含まれるため、ユーザー向けに追加したリレーやフィードの選択は、鍵自体が無くなった後も残ることがあります。公式ページはログイン鍵を `tentacle-pubkey` に別に保存します。埋め込みから消してもその埋め込み先側の鍵は消えず、公式ページで消すと消えます。同じオリジンで開いている他のタブも消去に追随します。消去が終わると解決する Promise を返します

### イベント

- `tentacle-ready`：要素が接続されて表示されるときに発火します（2個目の無効な要素、不正な属性の間、不正な属性からの復帰時には発火しません）。`detail: { pubkey, keyMode, relays }`（公開鍵がないとき `pubkey` は `null`、`keyMode` は `pubkey` 属性が `session` なら `"session"`、それ以外は `"pubkey"` で、公開鍵がない場合も入ります。`pubkey="session"` では鍵の取得が終わるまで `pubkey` は `null` で、取得できると `tentacle-pubkey-change` が発火します）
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
