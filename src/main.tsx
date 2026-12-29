import React from "react";
import ReactDOM from "react-dom/client";
import App, { IS_PANEL } from "./App";
import { api, isMac } from "./api";
import { initTheme, setVibrancy } from "./theme";
import "./styles.css";
import "./wc.css";

const root = document.documentElement;
initTheme();
root.classList.toggle("mac", isMac);
root.classList.toggle("is-panel", IS_PANEL);
// すりガラス効果が使えたときだけ背景を透過させる
api
  .isVibrancy()
  .then(setVibrancy)
  .catch(() => {});

// ネイティブアプリらしく、入力欄以外ではブラウザの右クリックメニューを出さない
document.addEventListener("contextmenu", (e) => {
  if (!(e.target as Element | null)?.closest("input, textarea")) e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
