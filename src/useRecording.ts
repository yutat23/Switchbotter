import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, inTauri, type Recording } from "./api";
import { historyRecorded, refreshVisibleHistory } from "./useHistory";

function onWrite(name: "history-recorded" | "history-write-failed", handle: (id: string) => void) {
  if (inTauri) {
    const off = listen<string>(name, (event) => handle(event.payload)).catch(() => () => {});
    return () => { void off.then((stop) => stop()); };
  }
  const receive = (event: Event) => handle((event as CustomEvent<string>).detail);
  window.addEventListener(name, receive);
  return () => window.removeEventListener(name, receive);
}

/** グラフが閉じている間の失敗も通知し、ウィンドウ再生成時には Rust 側の状態を引き継ぐ。 */
export function useRecording() {
  const [historyError, setHistoryError] = useState<unknown>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [recording, setRecording] = useState<Recording>();
  const [historyBusy, setHistoryBusy] = useState(false);
  const configured = useRef<{ key: string; done: Promise<void> }>();

  // 初回は状態取得よりも先に設定する。並び替えだけではファイルに書き込まない。
  const configure = useCallback((targets?: string[]) => {
    const ids = targets?.slice().sort();
    const key = JSON.stringify(ids ?? null);
    if (configured.current?.key === key) return configured.current.done;
    const done = api.configureHistory(undefined, ids).then((saved) => {
      if (configured.current?.done !== done) return;
      // 一覧取得の遅い応答で、その後に変更したスイッチを巻き戻さない。
      setRecording((current) => current ? { ...saved, background: current.background } : saved);
      setHistoryError(null);
    }).catch((e) => {
      if (configured.current?.done === done) {
        configured.current = undefined;
        setHistoryError(e);
      }
    });
    configured.current = { key, done };
    return done;
  }, []);

  const changeHistoryBg = async (enabled: boolean) => {
    if (historyBusy) return;
    setHistoryBusy(true);
    try {
      // 保存済みの対象には触れない。保存エラーは一覧の再同期では消さない。
      setRecording(await api.configureHistory(enabled));
      setSaveError(null);
    } catch (e) {
      setSaveError(e);
    } finally {
      setHistoryBusy(false);
    }
  };

  useEffect(() => {
    const stopFailure = onWrite("history-write-failed", (id) => {
      setRecording((cur) => !cur || cur.failed.includes(id) ? cur : { ...cur, failed: [...cur.failed, id] });
    });
    const stopSuccess = onWrite("history-recorded", (id) => {
      setRecording((cur) => !cur?.failed.includes(id) ? cur : { ...cur, failed: cur.failed.filter((x) => x !== id) });
      historyRecorded(id);
    });
    return () => { stopFailure(); stopSuccess(); };
  }, []);

  const clearHistory = async () => {
    try {
      await api.clearHistory();
    } catch (e) {
      // 一部のファイルだけ消せた場合も、残った記録と画面を一致させる。
      refreshVisibleHistory();
      throw e;
    }
    setRecording((cur) => cur && { ...cur, failed: [] });
    window.dispatchEvent(new Event("history-cleared"));
  };

  return {
    configure, clearHistory, historyFailures: recording?.failed ?? [],
    historyDeviceCount: recording?.count ?? 0,
    historyBg: recording?.background, historyBusy,
    historyError, historySaveError: saveError, changeHistoryBg,
  };
}
