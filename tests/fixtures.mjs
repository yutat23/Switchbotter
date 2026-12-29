import { createServer } from "vite";

// Vite の TS 変換だけを使う。ネットワーク、実機、ユーザーの保存領域には触れない。
export const storage = new Map();
globalThis.window = new EventTarget();
globalThis.navigator ??= { userAgent: "", language: "ja" };
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  },
});
export async function loadModules(...paths) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    return await Promise.all(paths.map((path) => vite.ssrLoadModule(`/src/${path}`)));
  } finally {
    await vite.close();
  }
}
