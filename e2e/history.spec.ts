import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("記録設定が読めない場合はホームで再試行し、元のバックグラウンド設定を維持する", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("historyBackground", "true"));
  await page.goto("/?lang=ja&config-error");
  const warning = page.getByRole("alert").filter({ hasText: "履歴を読み書きできませんでした" });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "再試行" }).click();
  await expect(warning).toHaveCount(0);
  await page.locator(".sidebar-footer button").click();
  await expect(page.getByRole("switch", { name: "バックグラウンドで環境データを記録" })).toBeChecked();
});

test("記録だけが失敗しても現在値は表示し、対象の機器を再取得したら警告を解消する", async ({ page }) => {
  await page.goto("/?lang=ja&write-error=M1");
  const message = page.getByRole("alert").filter({ hasText: "履歴を保存できませんでした" });
  await expect(message).toContainText("リビング");
  await expect(page.locator('[data-id="M1"]')).toContainText("23.4");
  await page.locator(".sidebar-footer button").click();
  await expect(page.getByRole("dialog")).toContainText("履歴を保存できませんでした");
  await page.getByRole("button", { name: "再取得して記録" }).click();
  await expect(message).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(message).toHaveCount(0);
});

test("履歴の削除は明示的な確認を求め、表示中の比較データと詳細を同時に消去する", async ({ page }) => {
  await page.goto("/?lang=ja&rooms#compare");
  const lines = page.locator(".comparison-chart path.series");
  await expect(lines).toHaveCount(4);
  await page.locator(".sidebar-footer button").click();
  const dialog = page.getByRole("dialog");
  const clear = dialog.getByRole("button", { name: "記録を削除" });
  await clear.click();
  const confirm = dialog.getByRole("button", { name: "本当に削除する" });
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(clear).toBeVisible();
  await expect(lines).toHaveCount(4);
  await clear.click();
  await confirm.click();
  await expect(dialog.getByRole("status")).toContainText("記録を削除しました");
  await page.keyboard.press("Escape");
  await expect(lines).toHaveCount(0);
  await page.getByRole("button", { name: "リビング · 履歴を表示" }).click();
  await expect(dialog).toContainText("まだ記録がありません");
});

test("部屋や機器を検索して測定元を比較し、同じ期間の詳細とCSVを開く", async ({ page }) => {
  await page.goto("/?lang=ja&rooms&extra");
  await page.locator(".nav-history").click();
  const series = page.locator(".comparison-chart path.series");
  await expect(series).toHaveCount(4);
  const devices = page.getByRole("checkbox");
  await expect(devices).toHaveCount(6);
  const bedroom = page.locator(".compare-legend > div").filter({ hasText: "寝室" });
  const originalColor = await bedroom.getAttribute("class");
  await devices.first().click();
  await expect(series).toHaveCount(3);
  await expect(bedroom).toHaveClass(originalColor!);
  await page.getByRole("checkbox", { name: /書斎パネル/ }).click();
  await expect(series).toHaveCount(4);
  await expect(bedroom).toHaveClass(originalColor!);
  const chart = page.locator(".comparison-chart .history-plot svg");
  await chart.press("Home");
  const start = await page.locator(".compare-legend small").first().textContent();
  await chart.press("End");
  await expect(page.locator(".compare-legend small").first()).not.toHaveText(start!);
  await chart.press("Escape");
  await expect(page.locator(".crosshair")).toHaveCount(0);

  await page.getByRole("radio", { name: "明るさ 1–20" }).click();
  await expect(series).toHaveCount(2);
  await page.getByRole("radio", { name: "明るさ 1–100" }).click();
  await expect(series).toHaveCount(1);
  await expect(page.locator(".compare-legend")).toContainText("74/100");
  await page.getByRole("textbox", { name: "検索" }).fill("りびんぐ");
  await expect(devices).toHaveCount(2);
  await page.getByRole("radio", { name: "CO₂" }).click();
  await page.getByRole("radio", { name: "90日" }).click();
  await expect(series).toHaveCount(1);
  await page.getByRole("button", { name: "リビング · 履歴を表示" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "90日" })).toBeChecked();
  await expect(dialog.locator(".metric-co2")).toHaveCount(1);
  await expect(dialog.locator(".history-chart")).toHaveCount(1);
  await dialog.getByRole("radio", { name: "表" }).click();
  await expect(dialog.getByRole("table")).toBeVisible();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "CSVを保存" }).click();
  const file = await download;
  const csv = await readFile(await file.path(), "utf8");
  expect(csv.split("\r\n").length).toBeGreaterThan(12000);
  expect(csv).not.toContain("リビング");
  await dialog.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "90日" })).toBeChecked();
});

test("一覧の通信に失敗しても保存済みの履歴を参照できる。操作や記録対象の変更はしない", async ({ page }) => {
  await page.goto("/?lang=ja&rooms&extra");
  await expect(page.locator(".room-trend").first()).toBeVisible();
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("cache:list")!);
    saved.at -= 86400000;
    localStorage.setItem("cache:list", JSON.stringify(saved));
    localStorage.setItem("hidden", '["M2"]');
    localStorage.setItem("demo:historyCount", "42");
  });
  await page.goto("/?lang=ja&rooms&extra&catalog-error");
  await expect(page.getByRole("alert")).toContainText("履歴だけ");
  await expect(page.locator(".comparison-table tbody tr")).toHaveCount(5);
  await expect(page.locator(".comparison-table")).not.toContainText("寝室");
  await expect(page.locator(".tile, .scene, .nav-all")).toHaveCount(0);
  await page.getByRole("button", { name: "リビング · 履歴を表示" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".metric-temperature")).toHaveCount(1);
  await dialog.getByRole("combobox").selectOption("all");
  await expect(dialog.locator(".history-chart")).toHaveCount(3);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => localStorage.getItem("demo:historyCount"))).toBe("42");
  await page.goto("/?lang=ja&rooms&extra");
  await expect(page.locator(".tile").first()).toBeVisible();
});

test("最小サイズ・ダークモードですべての言語の比較グラフと設定を操作できる", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 500 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => localStorage.setItem("view", '"history"'));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  for (const lang of ["ja", "en", "de", "fr", "ko", "zh-CN", "zh-TW"]) {
    await page.goto("/?lang=" + lang + "&rooms&extra");
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.locator(".comparison-chart path.series")).toHaveCount(4);
    expect(await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.locator(".sidebar-footer button").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
