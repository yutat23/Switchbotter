//! 履歴フォルダー内の他のファイルに触れず、旧形式（ヘッダーなし4列）にも追記する。

use super::{Sample, CO2, HUMIDITY, TEMPERATURE};
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};

fn open(path: &Path, append: bool) -> io::Result<Option<File>> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
        Ok(meta) if !meta.is_file() => return Err(io::ErrorKind::InvalidInput.into()),
        _ => {}
    }
    File::options()
        .read(true)
        .append(append)
        .open(path)
        .map(Some)
}

/// 整理・削除・追記の対象は先頭から記録形式のものだけ。
/// 連番の列を Unix 秒と取り違えず、無関係な CSV は全体を読み込まない。
fn first_sample(file: &mut File) -> io::Result<Option<Sample>> {
    const LIMIT: usize = 2048;
    let mut prefix = Vec::new();
    file.take(LIMIT as u64).read_to_end(&mut prefix)?;
    let first = prefix.split(|&b| b == b'\n').next().unwrap_or_default();
    if first.len() == LIMIT {
        return Ok(None);
    }
    Ok(std::str::from_utf8(first)
        .ok()
        .and_then(|s| Sample::parse(s.trim_end_matches('\r'))))
}

fn recognized(file: &mut File) -> io::Result<bool> {
    Ok(first_sample(file)?.is_some_and(|s| {
        s.0 >= 1_000_000_000
            && s.1.is_none_or(|t| TEMPERATURE.contains(&t))
            && s.2.is_none_or(|h| HUMIDITY.contains(&h))
            && s.3.is_none_or(|c| CO2.contains(&c))
    }))
}

pub(super) fn recording(path: &Path) -> io::Result<Option<File>> {
    if let Some(mut file) = open(path, false)? {
        if recognized(&mut file)? {
            file.rewind()?;
            return Ok(Some(file));
        }
    }
    Ok(None)
}

pub(super) fn read(path: &Path) -> io::Result<Vec<u8>> {
    let mut data = Vec::new();
    if let Some(mut file) = open(path, false)? {
        if file.metadata()?.len() > 0 && first_sample(&mut file)?.is_none() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        file.rewind()?;
        file.read_to_end(&mut data)?;
    }
    Ok(data)
}

pub(super) fn append(path: &Path, sample: &Sample) -> io::Result<()> {
    let mut line = sample.line();
    let mut file = match open(path, true)? {
        None => File::options().write(true).create_new(true).open(path)?,
        Some(mut file) => {
            if file.metadata()?.len() > 0 {
                if !recognized(&mut file)? {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                // 書き込みが途切れた行と新しい測定値が連結されないようにする。
                file.seek(SeekFrom::End(-1))?;
                let mut last = [0];
                file.read_exact(&mut last)?;
                if last[0] != b'\n' {
                    line.insert(0, '\n');
                }
            }
            file
        }
    };
    file.write_all(line.as_bytes())
}
