import { useState } from "react";
import { api, errorMessage } from "../api";
import { Spinner } from "./Controls";
import { Icon } from "./Icon";
import { WindowControls } from "./WindowControls";

/** 初回セットアップ：トークンとシークレットを登録する */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.saveCredentials(token, secret);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="onboarding">
      <div className="onboarding-drag" data-tauri-drag-region>
        <WindowControls />
      </div>
      <form className="onboarding-card" onSubmit={submit}>
        <img src="/app-icon.svg" alt="" className="app-icon" width={72} height={72} />
        <h1>Switchbotter へようこそ</h1>
        <p className="lead">SwitchBot アカウントと連携して、PC からデバイスを操作します。</p>

        <ol className="steps">
          <li>スマホの SwitchBot アプリで「プロフィール」→「設定」を開く</li>
          <li>「アプリバージョン」を10回タップすると「開発者向けオプション」が表示されます</li>
          <li>「開発者向けオプション」に表示されるトークンとクライアントシークレットを下に入力</li>
        </ol>

        <label className="field">
          <span>トークン</span>
          <input
            className="text-input"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            type={reveal ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
        </label>
        <label className="field">
          <span>クライアントシークレット</span>
          <div className="input-with-btn">
            <input
              className="text-input"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              type={reveal ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => setReveal((r) => !r)}
              title={reveal ? "隠す" : "表示する"}
            >
              <Icon name={reveal ? "eyeOff" : "eye"} size={16} />
            </button>
          </div>
        </label>

        {error && <div className="form-error">{error}</div>}

        <button className="primary-btn" type="submit" disabled={busy || !token.trim() || !secret.trim()}>
          {busy ? <Spinner /> : null}
          {busy ? "確認しています…" : "接続する"}
        </button>
        <p className="note">
          認証情報はこの PC の資格情報ストア（Windows 資格情報マネージャー / macOS キーチェーン）に保存され、
          SwitchBot の公式 API にだけ送信されます。
        </p>
      </form>
    </div>
  );
}
