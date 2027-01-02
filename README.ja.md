# Switchbotter

[English](README.md)

SwitchBot のデバイスを PC（Windows / macOS）から操作するデスクトップアプリです。
Tauri v2 ＋ React ＋ TypeScript で作っており、SwitchBot 公式 API v1.1 を使用します。

![メイン画面](docs/screenshots/ja/main.png)

| ダークモード | クイックパネル（トレイ） |
| --- | --- |
| <img src="docs/screenshots/ja/main-dark.png" alt="ダークモード" width="560"> | <img src="docs/screenshots/ja/panel.png" alt="クイックパネル" width="220"> |

<details>
<summary>リスト表示</summary>

![リスト表示](docs/screenshots/ja/main-list.png)

</details>

<details>
<summary>環境履歴の比較とCSV出力</summary>

![4台の温度と測定元ごとの集計](docs/screenshots/ja/compare.png)

![測定値の履歴](docs/screenshots/ja/history.png)

</details>

<details>
<summary>設定画面</summary>

![設定画面](docs/screenshots/ja/settings.png)

</details>

<sub>このブランチの画面をデモデータで撮影しました。公開中のバージョンと異なる場合があります。</sub>

## ダウンロード

[Releases](https://github.com/yutat23/Switchbotter/releases/latest) から最新版のインストーラーをダウンロードしてください。

| OS | ファイル |
| --- | --- |
| Windows 10 / 11 | `Switchbotter_<バージョン>_x64-setup.exe`（または `.msi`） |
| macOS 10.15 以降（Apple シリコン / Intel） | `Switchbotter_<バージョン>_universal.dmg` |

初回起動時に [トークンとシークレット](#トークンとシークレットの取得方法) を入力します。新しいバージョンが見つかると通知が届きます。[自動アップデート](#自動アップデート) で配布の仕組みを確認できます。

> 配布用の OS コード署名は未設定です。OS の警告が出た場合は、入手元とファイルを確認してください。手元でソースからビルドする手順は [開発](#開発) にあります。

## 主な機能

### ホームと部屋

- **ホーム**の上部には、温度の範囲や電源オンの台数、施錠状態などが並びます。項目を選ぶと、その種類の機器を一覧できます。星を付けた機器やグループはホームの「お気に入り」に表示し、状態を優先して取得します。
- **部屋**の「新しい部屋」で名前を入力し、機器と赤外線リモコンを選びます。1台を割り当てられるのは1部屋です。「未設定」や機器名のメニューから移動できます。部屋の順番はドラッグか編集画面で変更できます。部屋を削除しても機器の履歴とグループは残ります。
- **部屋ごとの測定値**には、温度・湿度・CO₂・明るさと、記録がある場合は過去24時間の推移を表示します。測定元は項目ごとに選べます。部屋名を押すとその部屋の機器を操作でき、警告を押すと要確認の機器に絞り込めます。
- **電源オン**にはオンになっている実機が並びます。赤外線リモコンは対象外です。
- **要確認**では機器の警告（未施錠、ドアの開放など）、電池残量20%以下、取得失敗で絞り込めます。理由が重なっても合計では1台です。ホームから失敗した機器をまとめて再試行できます。「要確認」で検索すると、一致する機器だけを再試行できます。
- **検索**は機器名、型名、カテゴリ、部屋名を対象にします。「りびんぐ 照明」のように空白で区切ると、すべての語が一致する項目だけに絞り込めます。ホームでは折りたたんだ項目も検索できます。全角・半角とひらがな・カタカナの違いは無視します。

### 操作

- **機器**の電源、明るさ、光の色、カーテンの開閉・開度、施錠・解錠、ロボット掃除機、ラジエーターサーモスタットを操作できます。[Relay Switch 2PM](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/plugs-switches/relay-switch-2pm.md) は2回路を別々に切り替えます。
- **解錠**は3秒以内に2回押すと実行します。Esc、フォーカス移動、ウィンドウを隠す操作で確認を解除できます。施錠・解錠後は、クラウドへの反映が遅れる場合に備えて最長約1分、状態を確認します。それでも指示と違う場合は、取得した状態と警告を表示します。通信が途中で切れても、コマンドは自動で再送しません。
- **グループ**は「＋」から作成できます。照明とカーテンが混在する場合も、電源・調光・開閉は対応する機器にだけ送信します。非表示やクラウド無効の機器、押すモードの Bot、2回路のリレー、ロックは一括操作の対象外です。
- **赤外線リモコン**はエアコン、テレビ、照明や、ボタン名を指定する DIY リモコンに対応します。赤外線の送信後は最後に送った設定を表示します。
- **シーン**では SwitchBot アプリで作成したシーンを実行できます。実行から約4秒後に、ホームとクイックパネルで操作対象になり得る実機の状態を再取得します。対象台数に応じて API 呼び出しが増えます。短時間に続けて実行した場合は確認をまとめます。
- **クイックパネル**はトレイアイコン（macOS はメニューバー）をクリックすると開きます。お気に入りとシーンを操作できます。閉じたメイン画面はトレイに常駐します。終了はトレイアイコンの右クリックメニューから選びます。

### 履歴と更新

- サイドバーの**環境履歴**では、測定項目と期間を選び、最大4台を同じ時間軸で比較できます。部屋名や機器名で検索し、表のチェックで表示する機器を変更します。明るさは同じ段階数の機器同士で比較します。45分を超える欠測は線でつなぎません。
- グラフ上でポインターを動かすと各機器の近い時刻の実測値が表示されます。表の右端から、同じ期間と測定項目で1台の詳細を開けます。
- 部屋または機器の測定値から**履歴**を開きます。24時間・7日・30日・90日を選び、グラフと表で推移や最低・平均・最高を確認できます。グラフ上では左右の矢印キー、Home、End で記録をたどれます。
- **CSVを保存**で選んだ期間の全項目を出力します。画面の時刻は現地時間、CSVは UTC です。最初の列は日時、以降は温度（℃）、湿度（%）、CO₂（ppm）、明るさ、明るさの上限です。欠測は空欄で、機器名や ID は出力しません。
- 明るさはハブ2と [Presence Sensor](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/sensors/presence-sensor.md) が1〜20、ハブ3・4が1〜10、[Home Climate Panel](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/climate-control/home-climate-panel.md) が1〜100です。「明るい／暗い」のみを返すセンサーは現在の状態を表示します。
- **自動更新**はオフ / 1 / 5 / 15 / 30分から選べます。メイン画面が非表示の間は定期更新を休止します。手動操作、パネルの表示、操作後の確認でも API を呼び出します。
- **記録**は機器の状態を取得したときに約10分間隔で行い、この PC に90日間保存します。**連携を解除しても履歴と部屋設定は残ります**。履歴も消す場合は先に設定で「記録を削除」を選びます。
- 起動時に機器一覧を取得できなくても、以前の一覧がこの PC に残っていれば、保存済みの履歴を表示して CSV に書き出せます。この一覧は操作や記録対象の変更には使いません。連携を解除すると一覧のキャッシュは消えます。
- 記録の保存に失敗したときは、現在値と別に対象の機器名を表示します。空き容量と書き込み権限を確認し、「再取得して記録」で新しい測定値を保存できます。
- **バックグラウンドで環境データを記録**をオンにすると、自動更新がオフでも、トレイに常駐している間は対象のセンサーを約10分ごとに取得します。対象は前回の機器一覧にある環境データ対応機器のうち、非表示の機器とクラウドサービスが無効な機器を除いたものです。直近の記録があれば重ねて取得しません。初期値はオフです。アプリの終了中や PC のスリープ中は記録できません。

### 表示とショートカット

- **タイルとリスト**をツールバーで切り替え、ホームの見出しで折りたためます。機器名を押すかタイルを右クリックすると、部屋の割り当て、非表示、再取得などを選べます。非表示の直後に「元に戻す」を押すとお気に入りの登録も復元します。後から設定で再表示もできます。並び順はドラッグまたはメニューから変更できます。
- **外観**は自動・ライト・ダークから選べます。Windows ではウィンドウボタンも変更できます。ウィンドウの位置とサイズ、表示形式、並び順は PC ごとに保存します。
- **言語**は日本語 / English / 简体中文 / 繁體中文 / 한국어 / Deutsch / Français に対応しています。既定では OS の言語に合わせます。
- **ログイン時の起動**では、最初に開くまでメイン画面もクイックパネルも読み込みません。バックグラウンド記録は保存済みの設定で再開します。
- **メニューバー常駐時にメモリを節約**（macOS）と **トレイ常駐時にメモリを節約**（Windows）は初期設定でオンです。閉じたメイン画面とクイックパネルをそれぞれ約5分後に解放し、次に開くときに再読み込みします。オフにすると両方の画面を保持します。バックグラウンド記録はどちらの場合も設定どおりに続きます。
  - Dock やタスクバーへの最小化、macOS の「隠す」（⌘H）ではメイン画面を保持します。
  - 設定・履歴・メニューの表示中、部屋の選択中、検索や編集の途中、操作の確認中は画面を保持します。未保存の設定が残る画面や、認証情報の読み込みに失敗したメイン画面も保持します。
- **自動アップデート**はホームの読み込み時と、画面を保持している間は6時間ごとに新しいバージョンを確認します。「アップデート」を押すとダウンロード、署名検証、インストールを行います。手動での確認や自動確認の停止、ログイン時の起動は設定で変更できます。

| 操作 | Windows | macOS |
| --- | --- | --- |
| ウィンドウの表示を切り替える | `Ctrl + Alt + S` | `⌘ ⌥ S` |
| すべて更新 | `Ctrl + R` | `⌘ R` |
| 現在の画面を検索 | `Ctrl + F` | `⌘ F` |
| 設定 | `Ctrl + ,` | `⌘ ,` |
| 選択したタイルのメニューを開く | `Shift + F10` | `Shift + F10` |
| メニューの選択・決定・取消 | `↑ ↓` / `Enter` / `Esc` | `↑ ↓` / `Enter` / `Esc` |

## 必要なもの

Bot やカーテンなどの BLE 機器をクラウドから操作する場合は、対応する SwitchBot ハブが必要です。機器ごとにクラウドサービスを有効にしてください。

ソースからビルドする場合は以下を用意します。

- Node.js 18、20 または 22 以降（画面テストには 20.6 以降が必要です。22 以降を推奨します）
- Rust（stable）
- Windows：WebView2（Windows 11 には標準で入っています）、Visual Studio C++ Build Tools
- macOS：Xcode Command Line Tools

## 開発

```bash
npm ci
npm run dev                           # ブラウザーでデモを開くための開発サーバー
npm run tauri dev                     # デスクトップアプリを起動
npm run tauri build -- --no-bundle    # インストーラーを作らず実行ファイルだけをビルド
```

デモは [localhost:1420](http://localhost:1420) で開けます。機器と履歴は `src/mock.ts` のサンプルです。トークンは不要で、実機への操作も行いません。設定はブラウザーに残ります。部屋のデモを最初から試すときは新しいプライベートウィンドウを使います。

| 確認する画面 | デモ |
| --- | --- |
| リビングと寝室、パネル、在室センサー、2回路のリレー | [追加機器と部屋](http://localhost:1420/?rooms&extra&lang=ja) |
| 最大4台のグラフと測定元ごとの集計 | [環境履歴](http://localhost:1420/?rooms&extra&lang=ja#compare) |
| 一覧を取得できないときの履歴表示（上のデモを開いた後） | [保存済みの履歴](http://localhost:1420/?catalog-error&lang=ja) |
| 記録設定を読み込めなかった場合の再試行 | [記録設定の再読み込み](http://localhost:1420/?config-error&lang=ja) |
| 履歴の保存に失敗した機器の再取得 | [記録の再試行](http://localhost:1420/?write-error=M1&lang=ja) |
| 温度・湿度・CO₂のグラフ、表、CSV | [履歴](http://localhost:1420/?rooms&lang=ja#history) |
| 機器を取得できなかった場合の再試行 | [オフライン](http://localhost:1420/?rooms&offline=L2,M1&lang=ja) |
| お気に入りとシーン | [クイックパネル](http://localhost:1420/?lang=ja#tray) |
| 認証情報の読み出しに失敗した場合と初回画面 | [再試行とデモ開始](http://localhost:1420/?keychain-error&setup&lang=ja) |

### テストとビルド

```bash
npm test
npm run build
npx playwright install chromium webkit     # 初回のみ
npm run test:ui                           # ビルド後に Chromium で画面テスト
npx playwright test --browser=webkit      # 直前のビルドで WebKit も確認
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
```

`npm run test:ui` は `127.0.0.1:14639` でプレビューサーバーを起動します。画面テストはサンプルデータと Tauri 公式のモックを使うため、実際の認証情報や機器にはアクセスしません。Windows の Microsoft Edge で試すときは、このコマンドの実行時だけ環境変数 `PLAYWRIGHT_CHANNEL` に `msedge` を指定してください。

フロントエンドのテストは部屋、検索、履歴、操作後の状態確認、ウィンドウ間の同期、画面の解放条件、翻訳と権限を検査します。Rust のテストは一時ディレクトリとサンプルデータを使い、macOS では解放タイマーの開始と取り消しも検査します。配布用インストーラーは署名鍵を設定した環境で `npm run tauri build` を実行すると、`src-tauri/target/release/bundle/` に生成されます。

### スクリーンショットの更新

```bash
npm run screenshots   # Windows 専用（PowerShell 7 と Edge または Chrome が必要）
```

`scripts/screenshots.ps1` がビルドし、`vite preview` で配信して、デモ画面を英語と日本語でヘッドレスブラウザで撮影します。ウィンドウ枠を合成して `docs/screenshots/` に保存します。

### リリースの手順

1. バージョンを上げます。`package.json`・`src-tauri/Cargo.toml`・`Cargo.lock` が更新され、コミットと `v<バージョン>` タグが作られます。
   ```bash
   npm version patch    # または minor / major / 1.2.3
   ```
2. コミットとタグを push します。
   ```bash
   git push --follow-tags
   ```
3. [`.github/workflows/release.yml`](.github/workflows/release.yml) が Windows 版と macOS 版（ユニバーサル）のインストーラーをビルドし、両方揃ったら自動でリリースを公開します。公開された時点から、インストール済みのアプリに更新が配信されます。

#### 自動アップデート

- アプリは公開済みの最新リリースにある `latest.json`（`tauri.conf.json` の `plugins.updater.endpoints`）を確認し、対応する鍵で署名された更新だけをインストールします。
- ワークフローには、リポジトリの次のシークレットが必要です。
  - `TAURI_SIGNING_PRIVATE_KEY`：秘密鍵
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：秘密鍵のパスワード
- 鍵は `npx tauri signer generate -w ~/.tauri/switchbotter.key` で作り、公開鍵を `plugins.updater.pubkey` に設定します。
- 秘密鍵はなくさないように保管してください。なくすと、インストール済みのアプリを自動アップデートできなくなります。
- リリースのファイルを誰でもダウンロードできる必要があるため、リポジトリ（またはリリースを置く場所）は公開してください。
- ブラウザのデモで更新の画面を確認するには `http://localhost:1420/?update` を開きます。

## トークンとシークレットの取得方法

1. スマホの SwitchBot アプリで「プロフィール」→「設定」を開く
2. 「アプリバージョン」を10回タップする
3. 表示される「開発者向けオプション」からトークンとクライアントシークレットをコピーする

> デバイスごとに SwitchBot アプリで「クラウドサービス」を有効にしてください。無効なデバイスはタイルが薄く表示されます。

## 翻訳の追加・修正

- 辞書は `src/i18n/` にあり、`ja.ts` が基準です。
- キーを追加したら、すべての言語ファイルに同じキーを追加してください。抜けていると `npm run build`（型チェック）がエラーになります。
- 新しい言語を足すときは、辞書ファイルを作ってから、`src/i18n/index.tsx` の `LANGS` と `DICTS` に登録します。
- Rust 側はエラーコード（`code` / `status` / `detail`）だけを返し、表示する文言はフロントエンドで組み立てます。

## 構成

```
src/                     フロントエンド（React）
  api.ts                 Rust コマンドの呼び出しと型
  devices.ts             デバイス種別の分類・カテゴリ定義・状態の要約
  home.ts                ホームの並び・絞り込み・状態の取得順
  useHomeData.ts         一覧・自動更新と記録対象の同期
  useRecording.ts        記録の設定・削除・保存結果の通知
  useHistory.ts          グラフ間での読み込みの共有と追記時の更新
  idle.ts                常駐中の画面解放と未保存の編集の保護
  status.ts              状態の取得、操作後の再確認と共有キャッシュ
  queue.ts               状態取得・操作・履歴読み込みの同時実行数の制限
  commands.ts            個別操作、グループ操作とシーン
  useRemoteState.ts      赤外線リモコンとサーモスタットの設定値
  history.ts             グラフと表の集計、期間別のCSV出力
  comparison.ts          同一期間の集計、比較する機器とカーソル位置の選択
  storage.ts             ローカル設定の保存と再試行
  theme.ts               外観設定とOSテーマの同期
  rooms.ts               部屋への割り当てと測定元の選択
  prefs.ts               部屋・お気に入り・非表示・並び順の保存
  windowControls.ts      ウィンドウボタンのスタイル設定
  updater.ts             アップデートの確認・ダウンロード・インストール
  mock.ts                ブラウザ確認用のデモデータ
  i18n/                  翻訳
  components/
    Home.tsx             メイン画面とタイルのメニュー
    Attention.tsx        要確認の理由別の絞り込みと再試行
    GroupEditor.tsx      グループの編集と対象機器の選択
    Sheet.tsx            ダイアログとフォーカス管理
    RoomTrend.tsx        部屋ごとの過去24時間の推移
    DeviceCard.tsx       実デバイスのタイル
    Rooms.tsx            部屋一覧とモニタリング、部屋ごとの機器表示
    RoomEditor.tsx       部屋の作成・編集と機器の移動
    HistorySheet.tsx     環境データの履歴（グラフと表）
    HistoryOverview.tsx  複数機器の環境履歴の比較
    HistoryPlot.tsx      履歴グラフ共通の期間選択・軸と目盛り
    ThermostatControls.tsx  サーモスタットのモードと設定温度
    RemoteCard.tsx       赤外線リモコンのタイル
    Onboarding.tsx       初回セットアップ
    Settings.tsx         設定シート
    SortableGrid.tsx     ドラッグによる並べ替えと項目ごとのメニュー
    TrayPanel.tsx        トレイのクイックパネル（同じフロントエンドを別ウィンドウで表示）
    UpdateBanner.tsx     「新しいバージョンがあります」の通知
    WindowControls.tsx   閉じる・最小化・最大化ボタン
src-tauri/               バックエンド（Rust）
  src/switchbot.rs       API クライアント（HMAC-SHA256 署名）
  src/credentials.rs     資格情報ストアへの保存（keyring）
  src/error.rs           フロントエンドに返すエラーコード
  src/history.rs         環境データの保存とバックグラウンド記録の間隔管理
  src/history/storage.rs 履歴ファイルの識別と追記
  src/files.rs           一時ファイルを使った保存
  src/export.rs          CSVの検証と保存ダイアログ
  src/operations.rs      操作の重複防止と進行中の取得の共有
  capabilities/          ウィンドウ別の権限
  permissions/           コマンドの許可リスト
  src/lib.rs             Tauri コマンド・トレイ・ショートカット・すりガラス
  src/macos_idle.rs      macOS で閉じた画面を解放するタイマー
tests/                   フロントエンドと権限のテスト
e2e/                     デモ画面と Tauri コマンドのモックを使う Playwright テスト
scripts/
  sync-version.mjs       バージョンを Cargo.toml に反映する（npm version から実行される）
  screenshots.ps1        README のスクリーンショットを撮影する
.github/workflows/
  release.yml            タグの push でインストーラーをビルドし、リリースを自動公開する
```

初回に入力したトークンとシークレットは、Rust 側で API 接続を確認したあと Windows 資格情報マネージャーまたは macOS キーチェーンに保存します。ブラウザーのローカルストレージには保存しません。API リクエストの署名は Rust が行います。[Tauri の権限設定](https://v2.tauri.app/security/capabilities/) で、アカウントの変更、履歴の読み出し・保存・削除、自動起動の設定とアップデートをメイン画面に限定しています。

## 注意事項

- [SwitchBot API](https://github.com/OpenWonderLabs/SwitchBotAPI) の呼び出し回数に注意してください。設定に表示する自動更新とバックグラウンド記録の回数は目安です。実際の使用量は手動操作や表示時間によって変わります。
- 赤外線リモコンは状態を取得できないため、最後に操作した状態を表示しています。
- macOS で透過ウィンドウを使うため `macOSPrivateApi` を有効にしています。そのため Mac App Store には提出できません（通常の配布は問題ありません）。
