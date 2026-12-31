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

どちらも、始める前に次の2つを選べます。

- **ルール**：初期設定は公式ルールだけ。11バック・7渡し・10捨て・5飛ばしなど、[8種類のローカルルール](docs/rules.md#選べるローカルルール)を1つずつ加えられます
- **CPUの強さ**：やさしい・ふつう・つよい。どの強さでも、CPUが見るのは自分の手札と場に出たカードだけです

サーバーがない場所で開くと「それぞれの端末で遊ぶ」は表示されず、「この端末で遊ぶ」だけになります。

## 公開のしかた（iPhoneで開けるようにする）

[Cloudflare](https://dash.cloudflare.com/) の無料アカウントを使います。支払い方法の登録も、パソコンへのインストールも不要です。

### 1. アカウントを守る

1. Cloudflare に登録し、届いたメールでアドレスを確認する（確認前に2段階認証を設定すると、入れなくなることがあります）
2. **My Profile** → **Authentication** で2段階認証をオンにし、バックアップコードを紙などに控える
3. GitHub も **Settings** → **Password and authentication** で2段階認証をオンにする

### 2. URLに個人情報を出さない

**Workers & Pages** を開き、**Your subdomain** を確認します。この文字は一緒に遊ぶ人にも見えます。本名やメールアドレスが入っていたら、**Change** で関係のない文字に変えてください。

### 3. つなぐ

1. **Workers & Pages** → **Create application** → **GitHub**
2. GitHub の許可画面では **Only select repositories** を選び、`daihugou` だけを許可する
3. `daihugou` を選び、次のとおり設定する

   | 項目 | 設定 |
   |---|---|
   | 名前 | `daihugou` |
   | Git branch | `main`（公開専用） |
   | Build command | 空のまま |
   | Deploy command | `npx wrangler deploy` |
   | Variables / Secrets | 何も入れない（このアプリに秘密の値はありません） |

4. **Save and Deploy** を押す

### 4. 公開直後にすること

1. `daihugou` の概要に「No URLs enabled」と出ていたら、**Settings** → **Domains & Routes** で `workers.dev` だけを有効にする（Preview URLs は無効のまま）
2. **Settings** → **Build** → **Branch control** で **Builds for Preview branches**（表示によっては **Enable Preview Builds**）をオフにする（公開用以外のブランチが、別のURLで公開されるのを防ぎます）
3. 同じ **Branch control** で、公開元のブランチ（Production branch）が `main` になっているか確認する。GitHub の標準ブランチが自動で選ばれ、`main` 以外になっていることがある
4. 外から点検する：`npm run check:live -- https://daihugou.（サブドメイン）.workers.dev`
5. iPhone の Safari で URL を開き、共有ボタン →「ホーム画面に追加」

以後は、`main` が更新されるたびに自動で公開されます。作業は別のブランチで行い、確認して了承した内容だけを `main` に入れます。
無料プランの1日の上限を超えると、追加料金はかからず、翌日（日本時間の朝9時）まで対戦が止まります。

### すぐに止めたいとき

Cloudflare の **Workers & Pages** → `daihugou` → **Settings** → **Domains & Routes** で、`workers.dev` の **Disable** を押すと、だれも開けなくなります。

## 開発

Node.js 22 以上が必要です。画面側・サーバー側とも、実行時に使う外部パッケージはありません。

```bash
npm ci                # 開発用の wrangler を入れる
npm run dev           # 手元で動かす（http://localhost:8787）
npm test              # ルールのテストと、自動対戦912ゲーム
npm run test:server   # 本物のサーバーを起動して、通信と安全性をテスト
npm run check:live -- https://…   # 公開したサイトを外から点検
```

| 場所 | 内容 |
|---|---|
| `public/js/engine/` | ルールの本体。画面とサーバーの両方が同じものを使う |
| `public/` | 画面 |
| `server/` | 部屋と通信 |
| `test/`、`tools/` | テストと、公開後の点検 |
| [`docs/rules.md`](docs/rules.md) | 採用したルールと、このアプリで決めたこと |
| [`docs/security.md`](docs/security.md) | 安全のためにしていること、残る注意点 |

QRコードの生成に [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)（MIT License, Kazuhiko Arase）を同梱しています。
