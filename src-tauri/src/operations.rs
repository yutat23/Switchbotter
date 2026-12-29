//! 個別操作、グループ操作、トレイからの同一機器への同時送信を防ぐ。

use std::{collections::HashSet, sync::Mutex};

use crate::error::{AppError, AppResult};

#[derive(Default)]
pub struct Operations(Mutex<HashSet<String>>);

pub struct Operation<'a> {
    active: &'a Operations,
    id: String,
}

impl Operations {
    pub fn start(&self, id: &str) -> AppResult<Operation<'_>> {
        let mut active = self.0.lock().map_err(super::lock_err)?;
        if !active.insert(id.to_owned()) {
            return Err(AppError::new("busy"));
        }
        Ok(Operation {
            active: self,
            id: id.to_owned(),
        })
    }
}

impl Drop for Operation<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.active.0.lock() {
            active.remove(&self.id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 二重送信だけを拒否して完了後は再操作できる() {
        let ops = Operations::default();
        let first = ops.start("light").unwrap();
        assert!(ops.start("light").is_err());
        assert!(ops.start("other").is_ok());
        drop(first);
        assert!(ops.start("light").is_ok());
    }
}
