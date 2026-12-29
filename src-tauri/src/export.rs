//! 画面で確認した期間だけを、ユーザーが選択した CSV ファイルへ保存する。

use crate::error::{AppError, AppResult};

const HEADER: &str = "timestamp_utc,temperature_c,humidity_pct,co2_ppm,light_level,light_max";

fn valid_row(row: &str) -> bool {
    let mut fields = row.split(',');
    let Some(time) = fields.next() else {
        return false;
    };
    if time.len() != 24
        || !time.ends_with('Z')
        || !time.contains('T')
        || chrono::DateTime::parse_from_rfc3339(time).is_err()
    {
        return false;
    }
    for _ in 0..5 {
        let Some(cell) = fields.next() else {
            return false;
        };
        if !cell.is_empty() && !cell.parse::<f64>().is_ok_and(f64::is_finite) {
            return false;
        }
    }
    fields.next().is_none()
}

fn validate(csv: &str) -> AppResult<()> {
    let mut lines = csv.lines();
    if csv.len() > 4 * 1024 * 1024
        || lines.next() != Some(HEADER)
        || !lines.next().is_some_and(valid_row)
        || !lines.all(valid_row)
    {
        return Err(AppError::new("invalidResponse"));
    }
    Ok(())
}

#[tauri::command]
pub async fn save_history_csv(window: tauri::WebviewWindow, csv: String) -> AppResult<bool> {
    if window.label() != "main" {
        return Err(AppError::new("invalidResponse"));
    }
    validate(&csv)?;
    // パスは WebView から受け取らない。保存先をキャンセルした場合はファイルに触れない。
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("CSV", &["csv"])
        .set_file_name("Switchbotter.csv")
        .save_file()
        .await
    else {
        return Ok(false);
    };
    if !file
        .path()
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("csv"))
    {
        return Err(AppError::new("csvExtension"));
    }
    file.write(csv.as_bytes())
        .await
        .map_err(|e| AppError::with("history", e))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 日時と数値と空欄だけをcsvに出力する() {
        let time = "2026-12-29T12:00:00.000Z";
        let row = format!("{time},-1.2,40,,12,20");
        assert!(validate(&format!("{HEADER}\r\n{row}\r\n{time},,20,,,\r\n")).is_ok());
        for bad in ["", "x", "NA,1,2,3,4", "=1+1,,,,", "0,1,2,3,4,5", "1,inf,,,"] {
            assert!(validate(&format!("{HEADER}\n{row}\n{time},{bad}\n")).is_err());
        }
    }

    #[test]
    fn 日時が不正な行やヘッダーだけのcsvは保存しない() {
        assert!(validate(HEADER).is_err());
        for time in [
            "2026-02-29T00:00:00.000Z",
            "2026-01-01T24:00:00.000Z",
            "-----------------------Z",
        ] {
            assert!(validate(&format!("{HEADER}\n{time},1,2,3,,\n")).is_err());
        }
    }
}
