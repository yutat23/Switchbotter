import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// 通常のブラウザーデモを通らず、Tauri の画面から発行されるコマンドを公式モックで受ける。
async function launch(page: Page, handle: (cmd: string, args: Record<string, unknown>) => unknown, label = "main") {
  const result = await build({
    configFile: false, publicDir: false, logLevel: "silent",
    build: {
      lib: { entry: fileURLToPath(import.meta.resolve("@tauri-apps/api/mocks")), name: "bridge", formats: ["iife"] },
      write: false,
    },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Tauri モックのビルドに失敗しました");
  await page.exposeFunction("handleCommand", (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "plugin:window|is_visible") return true;
    if (cmd === "configure_history") return { count: 2, background: false, failed: [] };
    return handle(cmd, args ?? {}) ?? (cmd === "get_scenes" ? [] : false);
  });
  await page.addInitScript({ content: `
    ${bundle.output[0].code}
    bridge.mockWindows("${label}");
    bridge.mockIPC(async (cmd, args) => {
      const result = await window.handleCommand(cmd, args);
      if (result.error) throw result.error;
      return result;
    }, { shouldMockEvents: true });
    localStorage.setItem("lang", '"ja"');
    localStorage.setItem("autoUpdate", "false");
  ` });
  await page.goto("/");
}

test("機器が0台でも自動更新で失敗した一覧だけを再試行し、復旧後は再取得を止める", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("refreshMinutes", "1"));
  let lists = 0;
  let scenes = 0;
  const failure = { error: { code: "network", detail: "timeout" } };
  await launch(page, (cmd) => {
    if (cmd === "has_credentials") return true;
    if (cmd === "get_devices") return ++lists === 2 ? failure : { deviceList: [] };
    if (cmd === "get_scenes") return ++scenes === 1 ? failure : [{ sceneId: "a", sceneName: "朝" }];
  });
  const refresh = page.locator(".toolbar button[title*='更新']");
  await expect(page.getByRole("alert")).toContainText("シーンを更新できませんでした");
  await expect(refresh).toBeEnabled();
  await page.clock.fastForward(61_000);
  await expect(page.getByRole("button", { name: "朝", exact: true })).toBeVisible();
  expect([lists, scenes]).toEqual([1, 2]);
  await refresh.click();
  await expect(page.getByRole("alert")).toContainText("機器一覧を更新できませんでした");
  await expect(refresh).toBeEnabled();
  await page.clock.fastForward(61_000);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.clock.fastForward(61_000);
  expect([lists, scenes]).toEqual([3, 3]);
});

test("認証情報はウィンドウを離れると隠す。解錠の応答が届かなくても再送せず実測値を確認する", async ({ page }) => {
  await page.clock.install();
  const sent: string[] = [];
  let reads = 0;
  let listRequests = 0;
  await launch(page, (cmd, args) => {
    if (cmd === "get_devices") listRequests++;
    if (cmd === "save_credentials") {
      return { deviceList: [{ deviceId: "K", deviceType: "Smart Lock Pro", deviceName: "玄関" }] };
    }
    if (cmd === "get_device_status") {
      reads++;
      return { lockState: "locked", doorState: "closed" };
    }
    if (cmd === "send_command") {
      sent.push(String(args.command));
      return { error: { code: "network", detail: "timeout" } };
    }
  });
  const token = page.getByLabel("トークン", { exact: true });
  const secret = page.locator(".input-with-btn input");
  await token.fill("dummy-token");
  await secret.fill("dummy-secret");
  await page.getByRole("button", { name: "表示する" }).click();
  await expect(secret).toHaveAttribute("type", "text");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(token).toHaveAttribute("type", "password");
  await expect(secret).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "接続する" }).click();
  const tile = page.locator('[data-id="K"]');
  await expect(tile).toContainText("施錠中");
  expect(listRequests).toBe(0);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("dummy-");
  await tile.getByRole("button", { name: "解錠する" }).click();
  await tile.getByRole("button", { name: "もう一度押して解錠" }).click();
  await expect(tile).toContainText("確認中");
  for (const [i, delay] of [4_000, 8_000, 15_000, 30_000].entries()) {
    await expect(tile).toContainText("確認中");
    await page.clock.fastForward(delay);
    await expect.poll(() => reads).toBe(i + 2);
  }
  await expect(tile.getByRole("alert")).toContainText("操作の反映を確認できません");
  await expect(tile).toContainText("施錠中");
  await expect(page.locator(".nav-attention")).toContainText("1");
  expect(sent).toEqual(["unlock"]);
  expect(reads).toBe(5);
});

test("履歴の一部しか削除できなかった場合はエラーを表示し、残った記録を読み直す", async ({ page }) => {
  let partial = false;
  await launch(page, (cmd, args) => {
    if (cmd === "has_credentials") return true;
    if (cmd === "get_devices") return { deviceList: ["A", "B"].map((id) => ({
      deviceId: id, deviceType: "Meter", deviceName: id,
    })) };
    if (cmd === "get_device_status") return { temperature: 20 };
    if (cmd === "get_history") {
      return partial && args.deviceId === "A" ? [] : [[Math.floor(Date.now() / 1000) - 60, 20, null, null, null]];
    }
    if (cmd === "clear_history") {
      partial = true;
      return { error: { code: "history", detail: "read only" } };
    }
  });
  await page.locator(".nav-history").click();
  const legend = page.locator(".compare-legend > div");
  await expect(legend).toHaveCount(2);
  await page.locator(".sidebar-footer button").click();
  await page.getByRole("button", { name: "記録を削除" }).click();
  await page.getByRole("button", { name: "本当に削除する" }).click();
  await expect(page.getByRole("alert")).toContainText("read only");
  await page.keyboard.press("Escape");
  await expect(legend).toHaveCount(1);
  await expect(legend).toContainText("B");
});

test("設定からリポジトリと新しい Issue を開き、失敗した場合だけエラーを表示する", async ({ page }) => {
  const calls: Record<string, unknown>[] = [];
  await launch(page, (cmd, args) => {
    if (cmd === "has_credentials") return true;
    if (cmd === "get_devices") return { deviceList: [] };
    if (cmd === "open_github") {
      calls.push(args);
      if (calls.length === 1) return { error: { code: "openLink", detail: "no browser" } };
    }
  });
  await page.getByRole("button", { name: "設定", exact: true }).click();
  const button = page.getByRole("button", { name: "GitHubで見る" });
  await button.click();
  const alert = page.getByRole("alert").filter({ hasText: "ブラウザーを開けませんでした" });
  await expect(alert).toBeVisible();
  await button.click();
  await expect(alert).toBeHidden();
  await page.getByRole("button", { name: "Issueを書く" }).click();
  await expect.poll(() => calls).toEqual([{ page: "repository" }, { page: "repository" }, { page: "newIssue" }]);
});

test("詰まりや半施錠のロックも、ホームとクイックパネルから施錠し直せる", async ({ page, context }) => {
  const sent: unknown[] = [];
  const states: Record<string, string> = { J: "jammed", B: "latchBoltLocked", H: "halfLocked" };
  const handle = (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "has_credentials") return true;
    if (cmd === "get_devices") {
      return { deviceList: Object.keys(states).map((deviceId) => ({ deviceId, deviceType: "Smart Lock Ultra", deviceName: deviceId })) };
    }
    if (cmd === "get_device_status") return { lockState: states[String(args.deviceId)] };
    if (cmd === "send_command") sent.push([args.deviceId, args.command]);
  };
  await launch(page, handle);
  for (const [id, label] of [["J", "エラー（詰まり）"], ["B", "ラッチ施錠"], ["H", "半施錠"]]) {
    const tile = page.locator(`[data-id="${id}"]`);
    await expect(tile).toContainText(label);
    await expect(tile.getByRole("button", { name: "状態を更新" })).toBeVisible();
    await tile.getByRole("button", { name: "施錠する" }).click();
    await expect(tile).toContainText("確認中");
  }
  expect(sent).toEqual([["J", "lock"], ["B", "lock"], ["H", "lock"]]);

  await page.evaluate(() => {
    localStorage.removeItem("cache:statuses");
    localStorage.setItem("favorites", JSON.stringify(["J"]));
  });
  await page.close();
  const panel = await context.newPage();
  await launch(panel, handle, "tray");
  await expect(panel.getByText("エラー（詰まり）")).toBeVisible();
  await panel.getByRole("button", { name: "施錠", exact: true }).click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]).toEqual(["J", "lock"]);
});
