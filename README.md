# わんこ中戦争

ブラウザで遊ぶタワーディフェンス。オンライン機能は **Supabase**(Auth / PostgreSQL / Edge Functions)、ゲーム画面は **GitHub Pages** で公開できるので、PCの電源を切っても遊べます。
開発には Node.js 22.13 以上を使います(`npm install` は不要)。

## 3つの動かし方

| 方法 | オンライン機能 | 用途 |
|---|---|---|
| GitHub Pages + Supabase | Supabase | 公開。PC不要 |
| `npm start` | `.env` があればSupabase、なければPC内のSQLite | 開発・テスト |
| `py play.py` | なし(オフライン) | Node.jsなしで遊ぶ |

## Supabaseの初期構築(最初の1回)

1. https://supabase.com でプロジェクトを作成(リージョンは Tokyo がおすすめ)。データベースのパスワードは控えておきます。
2. ダッシュボードの **Authentication → Sign In / Providers** で **Allow anonymous sign-ins** をONにします。メール認証は使いません。
3. **Project Settings → API Keys** で publishable key と secret key を確認します。
4. このフォルダの `.env.example` をコピーして `.env` を作り、Project URL と2つのキーを入れます。
5. このフォルダで順に実行します(`プロジェクトID` は URL の `https://○○○.supabase.co` の ○○○)。
   ```bash
   npx supabase login
   npx supabase link --project-ref プロジェクトID
   npx supabase db push
   npx supabase functions deploy game --use-api
   npm run publish-content
   ```
6. `npm start` → http://localhost:3000 で名前を入力して始められれば成功です。

## GitHubへの公開

1. GitHubで空のリポジトリを作り、このフォルダをアップロードします(**GitHub Desktop** がおすすめです。ブラウザへのドラッグでは `.github` などが抜けることがあります)。ブランチ名は `main`。
2. リポジトリの **Settings → Pages → Source** を **GitHub Actions** にします。
3. **Settings → Secrets and variables → Actions → Variables** に登録します。
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`(secret key は**登録しないでください**)
4. **Actions** タブで `Deploy game to GitHub Pages` を実行すると、公開URLが表示されます。以後は `main` への反映で自動更新されます。

`.env` は `.gitignore` に入っています。secret key は絶対にコミットしないでください。

## 管理ページの「配布・コード」

`npm run admin` →「配布・コード」。`.env` に `SUPABASE_URL` と `SUPABASE_SECRET_KEY` があれば公開中のゲーム、なければこのPCのテスト用データを操作します。

- **DPRコード**: 70文字。1回だけ使えます。平文は保存しないので、発行直後に控えてください。「復活」で再び使えます(以前に使った人はDPRのままです)。コードをGitHubに書き込まないでください。
- **ログインボーナス**: 日本時間の0時で切り替え。通常75缶、DPR 2000缶(毎日)。
- **配布**: 「停止」するまで、まだ受け取っていない人全員(後から始めた人も)が次のログインで1回受け取ります。

## 管理ページの「ユーザー」

名前で検索して、わんこ缶・XP・クリア済みのステージ番号を変更できます(公開中のゲームは公開済みのデータで番号を数えます)。相手には再読み込みで反映されます。進度を戻してから遊び直すと、初回クリアの缶はもう一度もらえます。城強化の「ちゅ～～る上限」は、戦闘中の上限アップが最大のとき 5,000→最大14,000 になります。

## アプリ化・引き継ぎ

ホーム画面の「アプリをインストール」から追加できます(LINE内ではブラウザで開くよう案内します)。引き継ぎコード(26文字)は設定かインストール画面で発行し、移った先の最初の画面で入力します。1回だけ使え、使うと元の端末はログアウトします。

## スマホ管理

`wanko-admin.html` をスマホに入れて開くと、配布・コード、ユーザー、お知らせを操作できます。準備は、PCで `update.bat` を実行してから `admin-password.bat` でパスワードを決めるだけです。ファイルに secret key は入っていません。パスワードを5回続けて間違えると5分ロックします。

## オンラインの仕組み

- **ランキング**: TIERとクリア数の上位50人と自分の順位を表示します。公開されるのは名前・TIER・クリア数だけです。

- **アカウント**: 名前(12文字まで)を入れると、裏で匿名アカウントを作ります。そのブラウザに紐づくため、ブラウザのデータを消すと戻せません。
- **データ**: `players.save` に今までと同じ形のJSONで保存します。
- **安全性**: RLSで自分のデータだけ参照できます。書き込みはEdge Function経由で、ガチャ抽選・ステージ判定・対戦の勝敗と報酬はサーバーで計算します。
- **対戦**: **1秒ごとに1回の同期**です(1回あたり約200バイト)。送るのは出撃操作だけで、戦闘は両端末が同じ計算をします。そのため操作は押してから約1.5秒後に反映されます(ボタンに「予約」と出ます)。Realtimeは使いません。
- **切断**: 同期が10秒途絶えるか、退出すると敗北です。準備中の離脱は取消になります。

## 更新するとき

| 変えたもの | やること |
|---|---|
| キャラ・ステージなど(管理ページ) | 保存 → 「Supabaseへ公開」(または `npm run publish-content`) |
| `public/` | GitHubへ反映 |
| `shared/` | `npm run sync-shared` → `npx supabase functions deploy game --use-api` → GitHubへ反映 |
| `supabase/functions/` | 再デプロイ |
| データベース | `supabase/migrations/` に新しいSQLを追加して `npx supabase db push` |

## かんたん更新(Windows)

このフォルダに `.env` を置いて `update.bat` をダブルクリックすると、公開中のゲームデータの取り込み、Edge Functionの配置、超章の追加、公開までを行います。事前に `npx supabase login` が必要です。GitHubへの反映は別に行います。

## テスト

```bash
npm test          # 追加ソフト不要
npm run test:db   # PostgreSQL と psql が必要(SQL・RLS・対戦を本物のDBで検証)
```

`test:db` は認証とAPI部分を模擬しています。実際のSupabaseプロジェクトでの確認は、構築後に2台の端末で対戦して行ってください。

## 注意

- 無料プランのプロジェクトは、約1週間ほとんど使われないと**一時停止**します。ダッシュボードから再開できます。
- 以前の `data/wanko.db`(PC版のセーブ)はSupabaseへ引き継がれません。
- ゲーム内データの取得に失敗した場合は、Edge Functionのログ(ダッシュボード → Edge Functions → game → Logs)を確認してください。

## 構成

| 場所 | 内容 |
|---|---|
| `public/` | ゲーム画面 |
| `shared/` | ルール・戦闘・育成・ガチャ |
| `supabase/` | SQL(`migrations/`)、Edge Function(`functions/`)、`config.toml` |
| `admin/` | UPDATE MANAGER(`npm run admin`、このPCからのみ) |
| `server/` | ローカル用サーバー |
| `content/` | ゲームデータJSON |

## データ追加方法(管理ページ)

1. `npm run admin` で開く
2. キャラクター:「+新規作成」→ 4枚のドット絵を描く → 数値と所属ガチャを設定 → 公開状態にチェック →「実装(保存)」
3. ステージ: 章を選んで「+新規作成」→ 敵構成・背景などを設定 → 公開にチェックして保存
4. 宇宙編:「宇宙編管理」で惑星・衛星を作り、保存してから「+ステージ追加」
5. お知らせ・予定:「アップデート」タブ

保存すると manifest のバージョンが上がります。ゲーム側は再読み込み(設定 → データ再読み込み)で反映され、本体の作り直しは不要です。

新規作成したものは最初「非公開」です。

### JSONを直接編集する場合

```bash
npm run manifest -- "更新内容"   # 検証してハッシュを更新
```
これを実行しないと、サーバーは不一致を検出して直前の正常データを使い続けます(起動時に不一致がある場合は起動しません)。

## 仕様で未指定だったため決めた点

| 項目 | 内容 | 変更場所 |
|---|---|---|
| わんこ缶の入手 | 初期1500 / 初回クリア100 / 再クリア10 / 対戦勝利50 | 管理ページ「ガチャ」 |
| 初期所持キャラ | まめしば・ぶるどっく・ダックス | gacha.json `economy.starters` |
| ステージ番号 | 全編通し番号(日本1〜47、世界48〜111、宇宙112〜121、過去・日本122〜168、過去・世界169〜232)。敵城HPと報酬XPに使用 | stages.json |
| 編成枠 | 10体 | shared/rules.js |
| 開始時のちゅ～～る | 100 | shared/rules.js |
| ステージ戦の上限 | 20分で敗北 | shared/rules.js |
| 世界・宇宙の敵構成 | 敵5種の出現確率をステージごとに変更(日本編は指定の50/20/15/10/5) | stages.json |
| 対戦開始30秒未満の切断 | 残った側は勝利表示のみで、XP・TIER・缶なし(稼ぎ対策) | server/match.js |
| 準備時間中の切断 | 試合取消 | server/match.js |

## 追加パック「わんこ職人組」(v1.1)

独自キャラ12体(C4・R4・SR2・UR2)を両方のガチャに追加しています。すでに遊んでいる・管理ページで編集した `content/` がある場合は、そのフォルダを残したまま `tools/add-pack.js` をコピーして次を実行すると追加できます。

```bash
node tools/add-pack.js
```

`seed-content.js --force` で初期化した後も、同じコマンドで追加し直せます。

## BGM・ボス・過去編

- BGM: **魔王魂**(https://maou.audio/)。ファイルは `public/audio/bgm.mp3`。クレジット「BGM:魔王魂」は消さないでください。ブラウザの制限により、最初の操作の後に鳴り始めます。
- ボス: `content/enemies.json` の `boss: true` の敵(`hp` `atk` `appearSeconds` などで調整)を、ステージの `boss` に指定します(管理ページのステージ編集でも選べます)。指定秒数の経過か、敵城への最初のダメージで出現します。
- レアガチャは期間限定イベントの開催中、限定キャラがいるレアリティ(今回はSR・UR)は限定だけを排出します。ほかのレアリティは常設から出ます。
- 城は「体力」と「ちゅ～～る速度」を別々にLv.50まで強化できます(Lv.20以降の必要XPは固定)。
- 超章(6章×5か国×30=900ステージ)は `node tools/add-super.js` → `npm run publish-content` で追加します。過去章を全クリアすると順に開きます。
- 敵を倒すとちゅ～～るが増えます(量は shared/rules.js の `KILL_BONUS`)。
- 第2章(過去編)は、現在編の全121ステージをクリアすると開きます。
- `seed-content.js --force` で初期化するとボスと過去編は消えます。
