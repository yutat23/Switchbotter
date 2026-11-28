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
    WindowControls.tsx   閉じる・最小化・最大化ボタン
src-tauri/               バックエンド（Rust）
  src/switchbot.rs       API クライアント（HMAC-SHA256 署名）
  src/credentials.rs     資格情報ストアへの保存（keyring）
  src/error.rs           フロントエンドに返すエラーコード
  src/lib.rs             Tauri コマンド・トレイ・ショートカット・すりガラス
```

API 通信と署名はすべて Rust 側で行うため、シークレットが WebView（JavaScript）に渡ることはありません。

## 注意事項

- API の呼び出しは1日10,000回までです。設定画面に1日あたりの推定呼び出し回数が表示されます。
- 赤外線リモコンは状態を取得できないため、最後に操作した状態を表示しています。
- macOS で透過ウィンドウを使うため `macOSPrivateApi` を有効にしています。そのため Mac App Store には提出できません（通常の配布は問題ありません）。
