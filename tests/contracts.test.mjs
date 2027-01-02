import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadModules } from "./fixtures.mjs";

const source = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const json = (path) => JSON.parse(source(path));

test("常駐起動時にはどちらの OS でも WebView が自動生成されない", () => {
  for (const file of ["tauri.conf.json", "tauri.macos.conf.json"]) {
    const { windows } = json("src-tauri/" + file).app;
    assert.deepEqual(windows.map((w) => w.label), ["main"]);
    assert.equal(windows[0].create, false, file);
    assert.equal(windows[0].visible, false, file);
  }
});

test("Rust の登録コマンド、画面からの呼び出し、Tauri の権限が一致する", () => {
  const definitions = json("src-tauri/permissions/commands.json").permission;
  const commands = definitions.flatMap((d) => d.commands.allow);
  const rust = source("src-tauri/src/lib.rs").match(/generate_handler!\[([^\]]+)\]/)[1]
    .split(",").map((name) => name.trim().split("::").pop()).filter(Boolean);
  const api = [...source("src/api.ts").matchAll(/\binvoke(?:<[^>]*>)?\("([a-z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual(commands.sort(), rust.sort());
  assert.deepEqual([...new Set(api)].sort(), commands);

  const main = json("src-tauri/capabilities/default.json");
  const tray = json("src-tauri/capabilities/tray.json");
  assert.deepEqual(tray.windows, ["tray"]);
  assert.deepEqual(main.windows, ["main"]);
  assert.ok(main.permissions.includes("allow-management"));
  const allowed = definitions.filter((d) => tray.permissions.includes(d.identifier)).flatMap((d) => d.commands.allow);
  for (const name of ["save_credentials", "clear_credentials", "get_history", "save_history_csv",
    "clear_history", "configure_history", "set_autostart", "set_tray_labels", "open_github"]) assert.ok(!allowed.includes(name), name);
  assert.ok(!tray.permissions.some((p) => /^(updater|process):/.test(p)));
  assert.ok(allowed.includes("send_command") && allowed.includes("open_main_window"));
});

test("7言語の翻訳でキー・差し込み変数・空文字を検査する", async () => {
  const langs = ["ja", "en", "de", "fr", "ko", "zh-CN", "zh-TW"];
  const modules = await loadModules(...langs.map((lang) => "i18n/" + lang + ".ts"));
  const base = modules[0].default;
  const params = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [i, { default: dict }] of modules.entries()) {
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(base).sort(), langs[i]);
    for (const [key, value] of Object.entries(dict)) {
      const label = langs[i] + " " + key;
      assert.ok(value.trim(), label);
      assert.deepEqual(params(value), params(base[key]), label);
    }
  }
});
