// package.json のバージョンを Rust 側（Cargo.toml / Cargo.lock）に反映する
//
// `npm version <patch|minor|major|x.y.z>` の途中で自動的に実行される（package.json の "version" スクリプト）。
// tauri.conf.json は "version": "../package.json" で package.json を直接参照しているので書き換え不要。
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const { version, name } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

/** ファイルの1か所を置換する（見つからなければ失敗させる） */
function replaceOnce(file, pattern, replacement) {
  const url = new URL(file, root);
  const before = readFileSync(url, "utf8");
  if (!pattern.test(before)) throw new Error(`${file} のバージョンが見つかりません`);
  writeFileSync(url, before.replace(pattern, replacement));
}

// [package] セクションの最初の version
replaceOnce("src-tauri/Cargo.toml", /(\[package\][^[]*?\nversion\s*=\s*")[^"]+(")/, `$1${version}$2`);
// Cargo.lock のこのアプリ自身のエントリ
replaceOnce(
  "src-tauri/Cargo.lock",
  new RegExp(`(\\[\\[package\\]\\]\\nname = "${name}"\\nversion = ")[^"]+(")`),
  `$1${version}$2`,
);

console.log(`バージョンを ${version} に揃えました`);
