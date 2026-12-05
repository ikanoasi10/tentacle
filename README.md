<p align="center">
  <img src="./public/icon-512.png" width="70" alt="Tentacle のアイコン" />
</p>

# Tentacle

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

- `relays`：カンマ区切りのリレー URL。指定すると、読み込みのたびにその内容がリレーセットになります。省略すると、同じオリジンに保存された設定（画面上で追加・削除した内容）が使われます
- `pubkey`：hex または npub。リレーセットが空の場合、その人の kind:10002（リレーリスト）を lookup リレー経由で取り込みます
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

## Napplet

NIP-5D napplet としても公開しています。マニフェストは kind 35129 で、d タグは `tentacle` です。

- 著者鍵: 専用鍵を使います。どの鍵が公式かは、本人アカウントからの告知ノートで確認できます（リンクは決まり次第ここに書きます）

### 公開の仕組み

- napplet のソースや設定が main で変わると、GitHub Actions がビルドして自動で公開します。Actions の画面から手動で流すこともできます
- 署名鍵はデプロイ専用の Environment シークレットにだけあり、他のワークフローからは見えません。署名の前に鍵が `.napplet/author` の著者と一致するかを確認し、違う鍵では公開しません。ビルドと公開のジョブは分かれていて、公開のジョブでは依存パッケージを実行しません
- 公開先のリレーと Blossom サーバーは設定ファイルに書かず、デプロイ時に署名鍵の kind:10002 と kind:10063 から引きます。署名鍵の npub は `.napplet/author` に置きます
- 手元から公開するときは `mise run deploy`（成果物のビルドから行い、鍵はその場で入力します）。計画だけ確認するなら `mise run deploy-dry-run`
