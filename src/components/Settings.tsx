import { useEffect, useState } from "react";
import { api, errorMessage, isMac } from "../api";
import { Segmented, Toggle } from "./Controls";
import { Icon } from "./Icon";

interface Props {
  open: boolean;
  interval: number;
  statusDeviceCount: number;
  hiddenItems: { id: string; name: string }[];
  onIntervalChange: (min: number) => void;
  onUnhide: (id: string) => void;
  onResetOrder: () => void;
  onLogout: () => void;
  onClose: () => void;
}

const INTERVALS = [
  { value: 0, label: "オフ" },
  { value: 1, label: "1分" },
  { value: 5, label: "5分" },
  { value: 15, label: "15分" },
  { value: 30, label: "30分" },
];

/** macOS のシート風の設定ダイアログ */
export function Settings({
  open,
  interval,
  statusDeviceCount,
  hiddenItems,
  onIntervalChange,
  onUnhide,
  onResetOrder,
  onLogout,
  onClose,
}: Props) {
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [autostartError, setAutostartError] = useState("");

  useEffect(() => {
    if (!open) {
      setConfirmLogout(false);
      return;
    }
    api.getAutostart().then(setAutostart).catch(() => setAutostart(null));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const perDay = interval ? Math.round((1440 / interval) * statusDeviceCount) : 0;

  const changeAutostart = async (v: boolean) => {
    setAutostartError("");
    try {
      await api.setAutostart(v);
      setAutostart(v);
    } catch (e) {
      setAutostartError(errorMessage(e));
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="設定" onClick={(e) => e.stopPropagation()}>
        <h2>設定</h2>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">ステータスの自動更新</div>
              <div className="row-sub">
                {interval
                  ? `1日あたり約 ${perDay.toLocaleString()} 回の API 呼び出し（上限 10,000 回）`
                  : "手動で更新したときだけ取得します"}
              </div>
            </div>
            <Segmented options={INTERVALS} value={interval} onChange={onIntervalChange} />
          </div>
          {perDay > 8000 && (
            <div className="group-row warn">更新間隔が短すぎると API の上限に達する可能性があります。</div>
          )}
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">ログイン時に起動</div>
              <div className="row-sub">
                {isMac ? "メニューバー" : "タスクトレイ"}に常駐した状態で起動します
                {autostartError && <span className="err-text"> — {autostartError}</span>}
              </div>
            </div>
            <Toggle checked={!!autostart} disabled={autostart === null} onChange={changeAutostart} label="ログイン時に起動" />
          </div>
          <div className="group-row">
            <div>
              <div className="row-title">ウィンドウの表示切り替え</div>
              <div className="row-sub">どのアプリを使っていても呼び出せます</div>
            </div>
            <kbd>{isMac ? "⌘ ⌥ S" : "Ctrl + Alt + S"}</kbd>
          </div>
          <div className="group-row">
            <div>
              <div className="row-title">クイックパネル</div>
              <div className="row-sub">
                {isMac ? "メニューバー" : "タスクトレイ"}のアイコンをクリックすると、お気に入りとシーンをすぐ操作できます。
                ウィンドウを閉じても常駐し、終了はアイコンの右クリックメニューから行います。
              </div>
            </div>
          </div>
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">タイルの並び順</div>
              <div className="row-sub">ドラッグで変更した並び順を初期状態に戻します</div>
            </div>
            <button className="pill" onClick={onResetOrder}>
              リセット
            </button>
          </div>
          <div className="group-row column">
            <div>
              <div className="row-title">非表示のデバイス</div>
              <div className="row-sub">
                {hiddenItems.length ? "再表示するデバイスを選んでください" : "なし（デバイスを右クリックすると非表示にできます）"}
              </div>
            </div>
            {hiddenItems.length > 0 && (
              <div className="hidden-list">
                {hiddenItems.map((h) => (
                  <button key={h.id} className="pill" onClick={() => onUnhide(h.id)} title="再表示">
                    <Icon name="eye" size={13} />
                    {h.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">SwitchBot との連携</div>
              <div className="row-sub">保存されているトークンとシークレットを削除します</div>
            </div>
            <button
              className={`pill ${confirmLogout ? "danger" : ""}`}
              onClick={() => (confirmLogout ? onLogout() : setConfirmLogout(true))}
            >
              <Icon name="logout" size={14} />
              {confirmLogout ? "本当に解除する" : "連携を解除"}
            </button>
          </div>
        </section>

        <div className="sheet-footer">
          <span className="muted">
            Switchbotter 0.2.0 · {isMac ? "⌘R 更新 · ⌘F 検索 · ⌘, 設定" : "Ctrl+R 更新 · Ctrl+F 検索 · Ctrl+, 設定"}
          </span>
          <button className="primary-btn compact" onClick={onClose}>完了</button>
        </div>
      </div>
    </div>
  );
}
