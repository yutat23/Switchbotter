import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// アプリのバージョンは package.json を唯一の基準にする（tauri.conf.json も同じものを参照する）
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const config = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8"));
const policy = Object.entries(config.app.security.csp)
  .map(([name, value]) => `${name} ${value}`)
  .join("; ");

// Tauri 向けの Vite 設定
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  // ビルド後のブラウザーデモでも WebView の読み込み制限を検証する。
  preview: { headers: { "Content-Security-Policy": policy } },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
