<p align="center">
  <img src="./public/icon-512.png" width="140" alt="Tentacle のアイコン" />
</p>

# Tentacle

Nostr のテキスト投稿（text note）を購読して雰囲気を楽しむ Web ビューワーです。事前に設定されたリレーだけを対象に、見つかった投稿をその出元になったリレーと結びつけて表示します。

同じ投稿が複数のリレーで見つかった場合は、ひとつにまとめて、見つかったリレーすべてと結びつけます。

公開中のサイト: https://ikanoasi10.github.io/tentacle/

- リレーは画面右上の「+」から自由に追加・削除できます（初期設定は空です）
- ログインすると、拡張機能や kind:10002 から自分のリレーリストを取り込めます
- テーマはダーク／ライト／カスタム（背景・カード・アクセントの3色）から選べます

## Embed

このビューワーは Web Component（`<tentacle-viewer>` 要素）として、任意のページに埋め込めます。

```html
<script type="module" src="https://ikanoasi10.github.io/tentacle/tentacle-viewer.js"></script>
<tentacle-viewer
  style="height: 100vh"
  relays="wss://relay.example.com,wss://relay2.example.com"
></tentacle-viewer>
```

ライブラリ（`build:lib` で生成）には Tentacle 自身のコードだけが含まれ、依存パッケージは実行時に CDN から読み込まれます。

`relays` 属性は埋め込む側の初期設定で、見ている人が画面上で変更することもできます。要素には高さの指定が必要です。

`theme="light"` / `theme="dark"` 属性でテーマを固定することもできます。

## Develop

```sh
mise install   # node, hk
vp dev         # dev server
vp build       # static build in dist/
npm run build:lib # library build in dist-lib/
mise run check # lint + format check
mise run test  # tests
```
