# はじめての大富豪

大富豪を遊んだことがない人が、**厳密なルールのまま**遊べるブラウザゲームです。
日本大富豪連盟の[公式ルールブック](https://daifugojapan.com/rule-book)（2026年11月4日改訂版）をもとに、審判をすべて自動化しています。

- 出せるカードだけが明るく見え、出せないときは理由と条文番号が出ます
- 革命・8切り・縛り・スペ3返し・都落ち・反則上がりが起きると、その場で意味を説明します
- 反則上がりになるカードを出そうとすると、出す前に止めて確認します
- カード交換、順位、点数（4ゲームで1セット）まで自動で進みます

> 個人制作の非公認アプリです。日本大富豪連盟とは関係ありません。

## 遊び方は2つ

| | この端末で遊ぶ | それぞれの端末で遊ぶ |
|---|---|---|
| 人数 | 1人（相手はCPU）〜5人 | 3〜5人（足りない席はCPU） |
| やり方 | 番が来た人に端末を渡す。渡すまで手札は隠れます | 1人が部屋を作り、ほかの人はQRコードかリンクで入る |
| 通信 | 使わない | 暗号化された通信だけを使う |
| 必要なもの | 画面を配信する場所 | Cloudflare（無料プランで可） |

サーバーがない場所で開くと「それぞれの端末で遊ぶ」は表示されず、「この端末で遊ぶ」だけになります。

## 公開のしかた（iPhoneで開けるようにする）

[Cloudflare](https://dash.cloudflare.com/) の無料アカウントを使います。パソコンへのインストールは不要です。

1. Cloudflare にログインし、2段階認証をオンにする
2. **Workers & Pages** → **Create application** → GitHub を選び、`daihugou` リポジトリだけを許可する
3. 次のとおり設定する
   - Worker の名前：`daihugou`（`wrangler.jsonc` の `name` と同じにする）
   - ブランチ：このコードが入っているブランチ
   - Build command：空のまま
   - Deploy command：`npx wrangler deploy`
4. **Save and Deploy** を押す
5. 表示された `https://daihugou.（サブドメイン）.workers.dev` を iPhone の Safari で開く
   - サブドメインは一緒に遊ぶ人にも見えます。本名やメールアドレスが入っていたら、Cloudflare の **Workers & Pages** の画面で別の文字に変えてください
6. 共有ボタン →「ホーム画面に追加」で、アプリのように開ける

以後は、選んだブランチが更新されるたびに自動で公開されます。
無料プランの1日の上限を超えると、追加料金はかからず、翌日（日本時間の朝9時）まで対戦が止まります。

## 開発

Node.js 22 以上が必要です。画面側・サーバー側とも、実行時に使う外部パッケージはありません。

```bash
npm ci                # 開発用の wrangler を入れる
npm run dev           # 手元で動かす（http://localhost:8787）
npm test              # ルールのテストと、自動対戦480ゲーム
npm run test:server   # 本物のサーバーを起動して、通信と安全性をテスト
```

| 場所 | 内容 |
|---|---|
| `public/js/engine/` | ルールの本体。画面とサーバーの両方が同じものを使う |
| `public/` | 画面 |
| `server/` | 部屋と通信 |
| `test/` | テスト |
| [`docs/rules.md`](docs/rules.md) | 採用したルールと、このアプリで決めたこと |
| [`docs/security.md`](docs/security.md) | 安全のためにしていること、残る注意点 |

QRコードの生成に [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)（MIT License, Kazuhiko Arase）を同梱しています。
