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

要素には高さの指定が必要です。

### 属性

- `relays`：カンマ区切りのリレー URL。指定すると、読み込みのたびにその内容がリレーセットになります。省略すると、同じオリジンに保存された設定（画面上で追加・削除した内容）が使われます
- `pubkey`：hex または npub。リレーセットが空の場合、その人の kind:10002（リレーリスト）を lookup リレー経由で取り込みます
- `theme`：`light` / `dark` でテーマを固定します（テーマ切り替えボタンは表示されません）

属性がなくても、見ている人が画面上でリレーを変更できます。ログイン UI はコンポーネントには含まれません（公開中のサイトでのみ有効です）。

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
