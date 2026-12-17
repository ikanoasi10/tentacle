<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle のアイコン" />
</p>

# Tentacle

[English](./README.md) | 日本語

Nostr のテキスト投稿（text note）を購読して雰囲気を楽しむ Web ビューワーです。事前に設定されたリレーだけを対象に、見つかった投稿をその出元になったリレーと結びつけて表示します。

同じ投稿が複数のリレーで見つかった場合は、ひとつにまとめて、見つかったリレーすべてと結びつけます。

公開中のサイト: https://ikanoasi10.github.io/tentacle/

## Embed

`<tentacle-viewer>` を1つだけページに置いてください。About カード（アプリ情報とライセンスのカード。ビューワーの外側を押すと閉じます）とリレーノードのドラッグ以外は表示専用で、フィード切り替え、リレー設定、テーマ操作、ログイン、設定の保存は埋め込み先ページの担当です。ログインは必須ではなく、リレーが無ければ何も表示しません。2つ目以降のビューワーは inert（無効。置かれてはいても投稿を表示せず、コンソールに警告が出ます）になり、先行するビューワーが消えても自動では有効化されません。有効化するには、先行するビューワーを取り除いたうえで、inert なビューワーを一度外して入れ直してください。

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

  const readRelays = await viewer.fetchReadRelays();
  const status = viewer.relayStatus("wss://relay.example.com");
  await viewer.clearCache();
</script>
```

スクリプトは依存パッケージを含む自己完結したファイルです。代入する Tentacle のプロパティはありません（`viewer.feed = "follow"` のように代入しても効果はなく、標準の `lang` プロパティは属性を反映するだけです）。属性はスクリプトの読み込み前から書いておけ、接続後の変更はすぐ反映されます。`relays`、`feed`、`theme` のいずれかが不正な間はコンソールエラーを出して、不正な属性をすべて直すか削除するまで表示しません。`feed` と `theme` の値は完全一致で判定し、前後に空白があると不正になります。

- `relays` — `ws://` やスキームなしのホストも受け付けます。値は正規化（スキームなしのホストに `wss://` を付け、前後の空白・末尾のスラッシュ・フラグメント・userinfo を取り除き、ホスト名を小文字化）して重複を取り除き、空の要素は無視します。カンマを含むリレー URL は指定できません。省略した場合や、接続中に削除する（または空にする）とリレーなしになります。
- `pubkey` — `nprofile` のリレーヒントは使いません。ビューワーは `window.nostr` を読みません。省略・削除・空・空白のみ・不正な値では公開鍵設定なし扱いになります（コンソール警告が出るのは不正な値のときだけです）。
- `feed` — `public` はリレーから届く投稿、`follow` は `pubkey` のユーザーとそのフォロー先の投稿、`buzz`（急上昇）はリアクションで評価した過去の投稿を表示します。**`follow` でも有効な `pubkey` が無い間は、属性の値を `follow` のまま保ってパブリックフィードを表示し、画面上で切り替わりを知らせるものはありません。**
- `theme` — 解決したテーマがライトの場合に要素へ `data-theme="light"` を設定し、それ以外では削除します。`custom` では inline style の `--t-*` カスタムプロパティと `color-scheme` も書き込みます。
- `custom-theme` — カンマの前後の空白は許容し、`#fff` は不正です。背景は1つ目の色からのグラデーション、カードやパネルは2つ目と1つ目の色の混合になり、3つ目は線・リンク・ボタンの色です。文字色・落ち着いた色・アクセント色は、コントラストの下限を満たすよう導出・調整されます。背景は不透明で、透過背景の設定はありません。不正な値や省略の場合は組み込みのカスタムテーマを使います。
- `data-saver` — あると画像とリアクションを省略します。変更は購読と新しく表示するカードに反映され、表示中のカードは退場までそのままです。
- `lang` — 他の有効な言語タグでは英語になります。最も近い `lang` が空・不正な場合はブラウザの言語へ落ち、接続後の変更を追うのは要素自身と `<html lang>` だけです。

### メソッド

接続後に呼んでください。接続前、または `relays` / `theme` / `feed` が不正な間に呼ぶとエラーになります。inert なビューワーでは何もしません（`fetchReadRelays()` は `[]` で解決し、`relayStatus()` は `"closed"` を返し、`clearCache()` は解決します）。

- `fetchReadRelays()` — `pubkey` のユーザーの kind:10002 の読み取りリレーを、現在のリレー集合から（集合が空の場合は組み込みの lookup リレーから）取得し、正規化した URL の配列で返します。リレー集合は変更しません。取り込むかどうかや取り込み方（ローカルリレーをどこまで受け入れるかを含む）は埋め込み先ページが決めます。公開鍵がない場合や取得できない場合は `[]` を返します。
- `relayStatus(url)` — `connecting`、`open`、`closed`、`error` のいずれかを返します。不正な URL や現在の集合に無いリレーでは `"closed"` を返します。
- `clearCache()` — 下記のキャッシュを消し、表示中カードを除去して取得中の処理をキャンセルします。消去が終わると解決する Promise を返します。消去は best-effort（できる範囲で消します）で、失敗しても警告を出すだけで、一部が残ったまま Promise が解決する場合があります。

### イベント

すべて bubbles / composed です。つまり祖先要素のリスナー（ビューワーの shadow DOM の外側を含む）にも届きます。最初の `tentacle-ready` が必要なら、要素を接続する前にリスナーを付けてください。

- `tentacle-ready` — 要素が接続されて表示されるときに発火します（inert なビューワーや不正な属性の間は発火しません。最初から不正だったビューワーを直したときは発火しますが、表示後に不正化して復帰したときは再発火しません）。`detail.relays` には現在の正規化済みリレー URL が入ります。
- `tentacle-relay-status` — リレーの接続状態が変わったときに発火します。
- `tentacle-relay-move` — リレーノードのドラッグが終わったときに、動いていなくても発火します。`detail.positions` には現在の全リレーノード位置が `{ [url]: { x, y } }` 形式（ステージに対する割合）で入ります。
- `tentacle-cards-change` — カードの数が変わったときのほか、接続時やフィード・リレー集合・キャッシュのリセット時にも発火します。

### 保存されるものと消し方

ビューワーは `pubkey` を含む属性の値を保存しません。保存するのは IndexedDB（`tentacle`）のキャッシュだけで、中身はプロフィール（名前と画像）・プロフィールのミス（プロフィールが見つからなかった記録）・著者のリレーリストです。各1000件までで、取得時刻を基準に、プロフィールとリレーリストは30日、ミスは6時間を過ぎたものが次回接続時などに整理されます。ページを開かない間は残る場合があります。このキャッシュは同一オリジン（スキーム・ホスト・ポートが同じ範囲。パスでは分かれません）のページ同士で共有されますが、ブラウザのストレージ分割や設定によっては共有・保存されない場合があります。Tentacle 自身は Cookie を設定せず、埋め込みスクリプトは Service Worker を登録しません。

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
