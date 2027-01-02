//! 同じディレクトリに新規ファイルを確保してから置き換える。
//! 書き込みが途中で失敗しても、既存ファイルや同名の .tmp を上書きしない。

use std::{
    fs,
    io::{self, Write},
    path::Path,
};

pub fn replace(path: &Path, text: &str) -> io::Result<()> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.is_file() => return Err(io::ErrorKind::InvalidInput.into()),
        Ok(meta) if meta.permissions().readonly() => {
            return Err(io::ErrorKind::PermissionDenied.into())
        }
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(text.as_bytes())?;
    tmp.as_file().sync_all()?;
    tmp.persist(path).map_err(|e| e.error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 置き換えても既存の一時ファイルやフォルダーには触れない() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let other = path.with_extension("tmp");
        fs::write(&other, "keep").unwrap();
        replace(&path, "previous").unwrap();
        replace(&path, "new").unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), "new");
        assert_eq!(fs::read_to_string(other).unwrap(), "keep");
        assert!(replace(dir.path(), "other").is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }
}
