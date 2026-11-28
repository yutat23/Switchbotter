//! SwitchBot API v1.1 クライアント
//! https://github.com/OpenWonderLabs/SwitchBotAPI

use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, Mac};
use reqwest::{Client, Method, StatusCode};
use serde_json::Value;
use sha2::Sha256;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::credentials::Credentials;

const BASE_URL: &str = "https://api.switch-bot.com/v1.1";

/// 署名付きリクエストを送り、成功時はレスポンスの `body` を返す
pub async fn request(
    client: &Client,
    creds: &Credentials,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    // 署名: base64(HMAC-SHA256(secret, token + t + nonce))
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis()
        .to_string();
    let nonce = uuid::Uuid::new_v4().to_string();
    let mut mac = Hmac::<Sha256>::new_from_slice(creds.secret.as_bytes())
        .map_err(|e| format!("署名の生成に失敗しました: {e}"))?;
    mac.update(format!("{}{}{}", creds.token, t, nonce).as_bytes());
    let sign = STANDARD.encode(mac.finalize().into_bytes());

    let mut req = client
        .request(method, format!("{BASE_URL}{path}"))
        .header("Authorization", &creds.token)
        .header("sign", sign)
        .header("nonce", nonce)
        .header("t", t)
        .header("Content-Type", "application/json; charset=utf8");
    if let Some(b) = body {
        req = req.body(b.to_string());
    }

    let res = req
        .send()
        .await
        .map_err(|e| format!("SwitchBot サーバーに接続できませんでした: {e}"))?;

    match res.status() {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            return Err("認証に失敗しました。トークンとシークレットを確認してください。".into())
        }
        StatusCode::TOO_MANY_REQUESTS => {
            return Err("API の呼び出し上限（1日10,000回）に達しました。".into())
        }
        s if !s.is_success() => return Err(format!("サーバーエラーが発生しました（HTTP {s}）")),
        _ => {}
    }

    let v: Value = res
        .json()
        .await
        .map_err(|e| format!("レスポンスを解析できませんでした: {e}"))?;
    let code = v["statusCode"].as_i64().unwrap_or(-1);
    if code == 100 {
        Ok(v["body"].clone())
    } else {
        Err(describe_error(code, v["message"].as_str().unwrap_or("")))
    }
}

/// SwitchBot の statusCode を日本語メッセージに変換する
fn describe_error(code: i64, message: &str) -> String {
    let text = match code {
        151 => "このデバイスタイプは操作に対応していません",
        152 => "デバイスが見つかりません",
        160 => "このコマンドはデバイスでサポートされていません",
        161 => "デバイスがオフラインです",
        171 => "ハブがオフラインです",
        190 => "デバイス内部エラー（パラメータが不正か、デバイスが応答しません）",
        _ => "不明なエラー",
    };
    if message.is_empty() {
        format!("{text}（コード {code}）")
    } else {
        format!("{text}（コード {code}: {message}）")
    }
}
