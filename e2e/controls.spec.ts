import { test, expect } from "@playwright/test";

test("初回接続の一覧を一度だけ使い、連携解除時にデバイスのキャッシュを残さない", async ({ page }) => {
  await page.goto("/?lang=ja&setup&keychain-error&catalog-error");
  await page.getByRole("button", { name: "再試行" }).click();
  await page.getByRole("button", { name: "デモを開く" }).click();
  await expect(page.locator('[data-id="M1"]')).toContainText("23.4");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.locator(".toolbar button[title*='更新']").click();
  await expect(page.getByRole("alert")).toContainText("機器一覧を更新できませんでした");
  await page.locator(".sidebar-footer button").click();
  await page.getByRole("button", { name: "連携を解除" }).click();
  await page.getByRole("button", { name: "本当に解除する" }).click();
  await expect(page.getByRole("button", { name: "デモを開く" })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cache:")))).toEqual([]);
});

test("機器の非表示を取り消して、元のお気に入り・部屋・状態を復元できる", async ({ page }) => {
  await page.goto("/?lang=ja&rooms");
  const meter = page.locator('[data-id="M1"]');
  await expect(meter).toContainText("23.4");
  const prefs = () => page.evaluate(() => ["favorites", "rooms", "order", "demo:historyCount"].map((k) => localStorage.getItem(k)));
  const before = await prefs();
  await meter.getByRole("button", { name: /のメニュー/ }).click();
  await page.getByRole("menuitem", { name: "非表示にする" }).click();
  await expect(meter).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(meter).toContainText("23.4");
  await expect(meter.locator('[aria-pressed="true"]')).toHaveCount(1);
  expect(await prefs()).toEqual(before);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("要確認は電池残量と取得失敗を絞り込み、検索に一致する機器だけを再試行する", async ({ page }) => {
  await page.goto("/?lang=ja&offline=L2,M1");
  await expect(page.getByRole("button", { name: "取得失敗の2台を再試行" })).toBeVisible();
  await expect(page.locator(".nav-attention")).toContainText("3");
  await page.locator(".nav-attention").click();
  await page.getByRole("button", { name: /電池20%以下/ }).click();
  await expect(page.locator("[data-id]")).toHaveCount(1);
  await expect(page.locator('[data-id="K1"]')).toContainText("15%");
  await page.getByRole("button", { name: "取得失敗 2" }).click();
  await expect(page.locator("[data-id]")).toHaveCount(2);
  await page.getByRole("textbox", { name: "検索" }).fill("りびんぐ");
  await expect(page.locator("[data-id]")).toHaveCount(1);
  const retry = page.getByRole("button", { name: "取得失敗の1台を再試行" });
  await retry.click();
  await expect(retry).toBeEnabled();
  await expect(page.locator('[data-id="M1"]')).toBeVisible();
});

test("クイックパネルのシーン実行後、ホームの機器を最新状態に戻す", async ({ page, context }) => {
  await page.goto("/?lang=ja&rooms");
  const light = page.locator('[data-id="L1"] [role=switch]');
  const lock = page.locator('[data-id="K1"]');
  await expect(light).toBeChecked();
  await expect(lock.getByText("施錠中")).toBeVisible();
  const tray = await context.newPage();
  await tray.setViewportSize({ width: 340, height: 520 });
  await tray.goto("/?lang=ja#tray");
  await tray.getByRole("button", { name: "おやすみ" }).click();
  await expect(tray.getByRole("status")).toContainText("実行");
  await expect(lock).toContainText("確認中");
  await expect(lock.getByRole("button", { name: "解錠する" })).toHaveCount(0);
  await expect(light).not.toBeChecked({ timeout: 9000 });
  await expect(page.locator('[data-id="L3"] [role=switch]')).not.toBeChecked();
  await expect(lock.getByText("施錠中")).toBeVisible();
  await expect(tray.getByRole("switch", { name: /リビング照明/ })).not.toBeChecked();
});

test("解錠は2回の明示的な操作が必要。Esc、フォーカス移動、期限切れで確認を解除する", async ({ page }) => {
  await page.goto("/?lang=ja");
  const tile = page.locator('[data-id="K1"]');
  const unlock = tile.getByRole("button", { name: "解錠する" });
  await unlock.click();
  await expect(tile).toContainText("もう一度");
  await page.keyboard.press("Escape");
  await expect(unlock).toBeVisible({ timeout: 1500 });
  await unlock.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(tile).toContainText("もう一度");
  await page.keyboard.press("Escape");
  await expect(unlock).toBeVisible({ timeout: 1500 });
  await unlock.click();
  await page.keyboard.press("Tab");
  await expect(unlock).toBeVisible({ timeout: 1500 });
  await unlock.click();
  await expect(unlock).toBeVisible({ timeout: 5000 });
  await unlock.click();
  await tile.getByRole("button", { name: "もう一度押して解錠" }).click();
  await expect(tile).toContainText("確認中");
  await expect(tile.getByRole("button", { name: "施錠する" })).toBeVisible({ timeout: 7000 });
  await expect(page.locator(".nav-attention")).toContainText("1");
});
