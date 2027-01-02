//! 操作は二重送信を拒否し、読み取りは通信中の同一リクエストだけを共有する。

use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    sync::{Arc, Mutex, Weak},
};
use tokio::sync::OnceCell;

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

type Reading = OnceCell<AppResult<Value>>;

#[derive(Default)]
pub struct Reads(Mutex<HashMap<String, Weak<Reading>>>);

impl Reads {
    /// キーは機器 ID、または ID に使えないスラッシュで始まる一覧のパス。
    /// 待ち手が全員いなくなった場合は次回の呼び出しで取り直す。
    pub async fn get<F: Future<Output = AppResult<Value>>>(
        &self,
        key: &str,
        fetch: impl FnOnce() -> F,
    ) -> AppResult<Value> {
        let reading = {
            let mut active = self.0.lock().map_err(super::lock_err)?;
            let slot = active.entry(key.to_owned()).or_default();
            slot.upgrade().unwrap_or_else(|| {
                let reading = Arc::new(Reading::new());
                *slot = Arc::downgrade(&reading);
                reading
            })
        };
        // 通信中に別の機器の読み取りや操作を止めない。失敗も同じ待ち手にだけ返す。
        reading.get_or_init(fetch).await;
        let mut active = self.0.lock().map_err(super::lock_err)?;
        if active
            .get(key)
            .is_some_and(|current| current.as_ptr() == Arc::as_ptr(&reading))
        {
            active.remove(key);
        }
        drop(active);
        match Arc::try_unwrap(reading) {
            Ok(cell) => cell.into_inner().expect("取得済みの応答"),
            Err(cell) => cell.get().expect("取得済みの応答").clone(),
        }
    }

    /// 操作や再連携の前から続いている読み取りに、新しい確認を合流させない。
    pub fn invalidate(&self, id: Option<&str>) {
        if let Ok(mut active) = self.0.lock() {
            if let Some(id) = id {
                active.remove(id);
            } else {
                active.clear();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::task::{Context, Waker};
    use tauri::async_runtime::block_on;
    use tokio::sync::oneshot;

    #[test]
    fn 二重送信だけを拒否して完了後は再操作できる() {
        let ops = Operations::default();
        let first = ops.start("light").unwrap();
        assert!(ops.start("light").is_err());
        assert!(ops.start("other").is_ok());
        drop(first);
        assert!(ops.start("light").is_ok());
    }

    #[test]
    fn 同じ通信の待ち手にだけ成功も失敗も共有する() {
        let reads = Reads::default();
        let mut cx = Context::from_waker(Waker::noop());
        for fail in [false, true] {
            let (tx, rx) = oneshot::channel();
            let mut main = Box::pin(reads.get("A", || async { rx.await.unwrap() }));
            assert!(main.as_mut().poll(&mut cx).is_pending());
            let mut tray = Box::pin(reads.get("A", || async { panic!("重複取得") }));
            assert!(tray.as_mut().poll(&mut cx).is_pending());
            assert_eq!(
                block_on(reads.get("B", || async { Ok(json!(2)) })).unwrap(),
                json!(2)
            );
            if fail {
                tx.send(Err(AppError::new("rateLimit"))).unwrap();
                assert_eq!(block_on(main).unwrap_err().code, "rateLimit");
                assert_eq!(block_on(tray).unwrap_err().code, "rateLimit");
            } else {
                tx.send(Ok(json!(1))).unwrap();
                assert_eq!(block_on(main).unwrap(), json!(1));
                assert_eq!(block_on(tray).unwrap(), json!(1));
            }
            assert_eq!(
                block_on(reads.get("A", || async { Ok(json!(3)) })).unwrap(),
                json!(3)
            );
        }
    }

    #[test]
    fn 操作前の通信が遅れて完了しても操作後の確認には合流しない() {
        let reads = Reads::default();
        let mut cx = Context::from_waker(Waker::noop());
        for key in [Some("A"), None] {
            let (tx, rx) = oneshot::channel();
            let mut old = Box::pin(reads.get("A", || async { rx.await.unwrap() }));
            assert!(old.as_mut().poll(&mut cx).is_pending());
            reads.invalidate(key);
            let (tx2, rx2) = oneshot::channel();
            let mut new = Box::pin(reads.get("A", || async { rx2.await.unwrap() }));
            assert!(new.as_mut().poll(&mut cx).is_pending());
            tx.send(Ok(json!("old"))).unwrap();
            assert_eq!(block_on(old).unwrap(), json!("old"));
            let mut other = Box::pin(reads.get("A", || async { panic!("新しい取得を上書き") }));
            assert!(other.as_mut().poll(&mut cx).is_pending());
            tx2.send(Ok(json!("new"))).unwrap();
            assert_eq!(block_on(new).unwrap(), json!("new"));
            assert_eq!(block_on(other).unwrap(), json!("new"));
        }
    }

    #[test]
    fn 取得元が終了したら待ち手が引き継ぐ() {
        let reads = Reads::default();
        let mut cx = Context::from_waker(Waker::noop());
        let mut old = Box::pin(reads.get("A", std::future::pending));
        let mut next = Box::pin(reads.get("A", || async { Ok(json!(2)) }));
        assert!(old.as_mut().poll(&mut cx).is_pending());
        assert!(next.as_mut().poll(&mut cx).is_pending());
        drop(old);
        assert_eq!(block_on(next).unwrap(), json!(2));
    }
}
