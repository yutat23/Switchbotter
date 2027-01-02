//! SwitchBot API v1.1 クライアント
//! https://github.com/OpenWonderLabs/SwitchBotAPI

use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, Mac};
use reqwest::{Client, Method, StatusCode};
use serde_json::Value;
use sha2::Sha256;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::credentials::Credentials;
use crate::error::{AppError, AppResult};

const BASE_URL: &str = "https://api.switch-bot.com/v1.1";

/// URL の 1 セグメント、履歴ファイルの名前として扱える ID だけを受け付ける。
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

pub fn check_id(id: &str) -> AppResult<()> {
    if valid_id(id) {
        Ok(())
    } else {
        Err(AppError::new("invalidId"))
    }
}

fn parse_response(mut v: Value) -> AppResult<Value> {
    match v["statusCode"].as_i64() {
        Some(100) => Ok(v["body"].take()),
        Some(code) => Err(AppError::api(code, v["message"].as_str().unwrap_or(""))),
        None => Err(AppError::new("invalidResponse")),
    }
}

/// 連携を確定する前に、ホームで一覧として使える応答かを確認する。
pub fn check_devices(body: &Value) -> AppResult<()> {
    let mut seen = std::collections::HashSet::new();
    for (list, kind) in [
        ("deviceList", "deviceType"),
        ("infraredRemoteList", "remoteType"),
    ] {
        if list == "infraredRemoteList" && body[list].is_null() {
            continue;
        }
        let items = body[list]
            .as_array()
            .ok_or_else(|| AppError::new("invalidResponse"))?;
        for item in items {
            let id = item["deviceId"].as_str().unwrap_or_default();
            if id.trim().is_empty()
                || !seen.insert(id)
                || !item["deviceName"].is_string()
                || !item[kind].is_string()
                || !(item["enableCloudService"].is_null()
                    || item["enableCloudService"].is_boolean())
            {
                return Err(AppError::new("invalidResponse"));
            }
        }
    }
    Ok(())
}

/// オフライン時の前回値や、別の機器の値を履歴へ記録しない。
pub fn check_status(id: &str, status: &Value) -> AppResult<()> {
    if status.as_object().is_none_or(|obj| obj.is_empty())
        || status
            .get("deviceId")
            .is_some_and(|v| v.as_str() != Some(id))
    {
        return Err(AppError::new("invalidResponse"));
    }
    if status["onlineStatus"] == "offline" {
        return Err(AppError::api(161, ""));
    }
    Ok(())
}

/// 署名付きリクエストを送り、成功時はレスポンスの `body` を返す
pub async fn request(
    client: &Client,
    creds: &Credentials,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> AppResult<Value> {
    // 署名: base64(HMAC-SHA256(secret, token + t + nonce))
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| AppError::with("internal", e))?
        .as_millis()
        .to_string();
    let nonce = uuid::Uuid::new_v4().to_string();
    let mut mac = Hmac::<Sha256>::new_from_slice(creds.secret.as_bytes())
        .map_err(|e| AppError::with("internal", e))?;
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
        .map_err(|e| AppError::with("network", e.without_url()))?;

    match res.status() {
        // 401 は認証失敗だけでなく、1日の呼び出し上限（10,000回）超過でも返る（公式 README の Request limit）。
        // どちらかは呼び出し側（AppState::call）で判断する
        StatusCode::UNAUTHORIZED => return Err(AppError::new("unauthorized")),
        StatusCode::FORBIDDEN => return Err(AppError::new("auth")),
        StatusCode::TOO_MANY_REQUESTS => return Err(AppError::new("rateLimit")),
        s if !s.is_success() => return Err(AppError::with("http", s.as_u16())),
        _ => {}
    }

    parse_response(
        res.json()
            .await
            .map_err(|e| AppError::with("parse", e.without_url()))?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn 連携前に空の一覧と欠損や重複のある応答を区別する() {
        let meter = json!({"deviceId":"A", "deviceType":"Meter", "deviceName":"部屋"});
        assert!(check_devices(&json!({"deviceList":[]})).is_ok());
        assert!(check_devices(&json!({"deviceList":[meter], "infraredRemoteList":[]})).is_ok());
        for invalid in [
            Value::Null,
            json!({}),
            json!({"deviceList":[{}]}),
            json!({"deviceList":[meter, meter]}),
            json!({"deviceList":[], "infraredRemoteList":[meter]}),
            json!({"deviceList":[meter], "infraredRemoteList":[{"deviceId":"A", "remoteType":"TV", "deviceName":"TV"}]}),
        ] {
            assert_eq!(check_devices(&invalid).unwrap_err().code, "invalidResponse");
        }
    }

    #[test]
    fn 機器とシーンのidはパスの一部だけを許可する() {
        for id in ["210", "T02-20200804130110", "remote_2"] {
            assert!(check_id(id).is_ok());
        }
        for id in ["", "../config", "x?param", "/devices", "x#y", "%2f"] {
            assert_eq!(check_id(id).unwrap_err().code, "invalidId");
        }
    }

    #[test]
    fn 不明な応答と機器のエラーを区別する() {
        assert_eq!(
            parse_response(json!({"statusCode":100, "body":[]})).unwrap(),
            json!([])
        );
        assert_eq!(
            parse_response(json!({})).unwrap_err().code,
            "invalidResponse"
        );
        let err = parse_response(json!({"statusCode":171, "message":"offline"})).unwrap_err();
        assert_eq!(err.status, Some(171));
        assert_eq!(err.detail.as_deref(), Some("offline"));
        assert!(check_status("a", &json!({"deviceId":"a","temperature":21})).is_ok());
        assert!(check_status("a", &json!({"deviceId":"b"})).is_err());
        assert_eq!(
            check_status("a", &json!({"onlineStatus":"offline"}))
                .unwrap_err()
                .status,
            Some(161)
        );
        assert!(check_status("a", &json!({})).is_err());
    }
}
