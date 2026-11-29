# Switchbotter

[English](README.md)

SwitchBot のデバイスを PC（Windows / macOS）から操作するデスクトップアプリです。
Tauri v2 ＋ React ＋ TypeScript で作っており、SwitchBot 公式 API v1.1 を使用します。

![メイン画面](docs/screenshots/ja/main.png)

| ダークモード | クイックパネル（トレイ） |
| --- | --- |
| <img src="docs/screenshots/ja/main-dark.png" alt="ダークモード" width="560"> | <img src="docs/screenshots/ja/panel.png" alt="クイックパネル" width="220"> |

<details>
<summary>設定画面</summary>

![設定画面](docs/screenshots/ja/settings.png)

</details>

<sub>スクリーンショットはデモデータで撮影しています。</sub>

## ダウンロード

[Releases](https://github.com/yutat23/Switchbotter/releases/latest) から最新版のインストーラーをダウンロードしてください。

| OS | ファイル |
| --- | --- |
| Windows 10 / 11 | `Switchbotter_<バージョン>_x64-setup.exe`（または `.msi`） |
| macOS 10.15 以降（Apple シリコン / Intel） | `Switchbotter_<バージョン>_universal.dmg` |

インストール後は自動でアップデートされます（[自動アップデート](#自動アップデート)を参照）。

> まだコード署名をしていないため、初回起動時に OS の警告が出ます。
> - **Windows**：SmartScreen が表示されたら「詳細情報」→「実行」を押してください。
> - **macOS**：「壊れているため開けません」「開けません」と表示されたら、アプリを「アプリケーション」フォルダに移してから、ターミナルで
>   `xattr -dr com.apple.quarantine /Applications/Switchbotter.app` を実行してください。

## 主な機能

- **初回セットアップ**：トークンとシークレットを入力して連携します。認証情報は OS の資格情報ストアに保存されます。
- **デバイス一覧**：カテゴリ別にタイルで表示します（照明、プラグ、カーテン、ロック、温湿度計など）。
- **操作**：ON/OFF、明るさ、カーテンの開閉と開度、施錠/解錠（解錠は2回押しで実行）、ロボット掃除機
- **赤外線リモコン**：エアコン（温度・モード・風量）、テレビ、照明、DIY リモコン（ボタン名を指定して送信）
- **シーン実行**
- **自動更新**：オフ / 1 / 5 / 15 / 30分から選べます。ウィンドウが隠れている間は API を呼びません。
- **並べ替え**：タイルやシーンをドラッグ＆ドロップで並べ替えられ、順番は保存されます。
- **お気に入り・非表示**：タイルを右クリックして設定します。非表示にしたデバイスは設定画面から再表示できます。
- **状態サマリー**：「すべて」画面の上部に「照明 2台オン」「すべて施錠」などを表示します。
- **クイックパネル**：トレイアイコン（macOS ではメニューバー）を左クリックすると、お気に入りとシーンをすぐ操作できます。右クリックではメニューを表示します。
- **常駐**：ウィンドウを閉じるとトレイに格納されます。「ログイン時に起動」にも対応しています。多重起動はしません。
- **ショートカット**：
  - `Ctrl + Alt + S`（macOS は `⌘ ⌥ S`）：ウィンドウの表示切り替え（どのアプリからでも使えます）
  - `Ctrl + R`：すべて更新
  - `Ctrl + F`：検索
  - `Ctrl + ,`：設定
- **見た目**：macOS 風のデザイン。すりガラス（Windows 11 は Mica、macOS は vibrancy）とダークモードに対応しています。
- **ウィンドウボタン**：Windows / Linux では、オリジナル（既定）・macOS・グラファイト・Windows・GNOME から選べます。macOS では標準のボタンを使います。
- ウィンドウの位置とサイズを記憶します。
- **自動アップデート**：起動時と6時間ごとに新しいバージョンを確認し、ダウンロード・検証・インストールまで行います。設定画面から手動で確認したり、自動確認をオフにしたりできます。
- **多言語対応**：日本語 / English / 简体中文 / 繁體中文 / 한국어 / Deutsch / Français。既定では OS の言語に合わせ、設定画面から切り替えることもできます。

## 必要なもの

- Node.js 18 以上
- Rust（stable）
- Windows：WebView2（Windows 11 には標準で入っています）、Visual Studio C++ Build Tools
- macOS：Xcode Command Line Tools
- SwitchBot ハブ（Bot やカーテンなどの BLE デバイスをクラウドから操作するのに必要です）

## 開発

```bash
npm install
npm run tauri dev     # アプリを起動（ホットリロードあり）
npm run tauri build   # インストーラーを作成（src-tauri/target/release/bundle/）
```

`npm run dev` で起動した Vite の画面（http://localhost:1420）をブラウザで開くと、**デモデータ**（`src/mock.ts`）で UI を確認できます。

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
3. [`.github/workflows/release.yml`](.github/workflows/release.yml) が Windows 版と macOS 版（ユニバーサル）のインストーラーをビルドし、**下書き**のリリースに添付します。
4. GitHub で下書きを確認して公開します。公開した時点から、インストール済みのアプリに更新が配信されます。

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
  prefs.ts               お気に入り・非表示・並び順の保存
  windowControls.ts      ウィンドウボタンのスタイル設定
  updater.ts             アップデートの確認・ダウンロード・インストール
  mock.ts                ブラウザ確認用のデモデータ
  i18n/                  翻訳
  components/
    Home.tsx             メイン画面（取得・自動更新・コマンド送信）
    DeviceCard.tsx       実デバイスのタイル
    RemoteCard.tsx       赤外線リモコンのタイル
    Onboarding.tsx       初回セットアップ
    Settings.tsx         設定シート
    SortableGrid.tsx     ドラッグ＆ドロップで並べ替えられるグリッド（@dnd-kit）
    TrayPanel.tsx        トレイのクイックパネル（同じフロントエンドを別ウィンドウで表示）
    UpdateBanner.tsx     「新しいバージョンがあります」の通知
    WindowControls.tsx   閉じる・最小化・最大化ボタン
src-tauri/               バックエンド（Rust）
  src/switchbot.rs       API クライアント（HMAC-SHA256 署名）
  src/credentials.rs     資格情報ストアへの保存（keyring）
  src/error.rs           フロントエンドに返すエラーコード
  src/lib.rs             Tauri コマンド・トレイ・ショートカット・すりガラス
scripts/
  sync-version.mjs       バージョンを Cargo.toml に反映する（npm version から実行される）
  screenshots.ps1        README のスクリーンショットを撮影する
.github/workflows/
  release.yml            タグの push でインストーラーをビルドし、下書きのリリースを作る
```

API 通信と署名はすべて Rust 側で行うため、シークレットが WebView（JavaScript）に渡ることはありません。

## 注意事項

- API の呼び出しは1日10,000回までです。設定画面に1日あたりの推定呼び出し回数が表示されます。
- 赤外線リモコンは状態を取得できないため、最後に操作した状態を表示しています。
- macOS で透過ウィンドウを使うため `macOSPrivateApi` を有効にしています。そのため Mac App Store には提出できません（通常の配布は問題ありません）。
