//! フロントエンドに返すエラー。
//! 表示文言は多言語化のためフロントエンド側で `code` から組み立てる。

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct AppError {
    /// エラーの種類（auth / authOrLimit / unauthorized / rateLimit / network / api など）
    pub code: &'static str,
    /// SwitchBot API の statusCode（code = "api" のとき）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<i64>,
    /// 補足情報（原因となったエラーの内容など）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl AppError {
    pub fn new(code: &'static str) -> Self {
        Self {
            code,
            status: None,
            detail: None,
        }
    }

    pub fn with(code: &'static str, detail: impl ToString) -> Self {
        Self {
            code,
            status: None,
            detail: Some(detail.to_string()),
        }
    }

    pub fn api(status: i64, message: &str) -> Self {
        Self {
            code: "api",
            status: Some(status),
            detail: (!message.is_empty()).then(|| message.to_string()),
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;
