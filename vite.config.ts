import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri 向けの Vite 設定
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
