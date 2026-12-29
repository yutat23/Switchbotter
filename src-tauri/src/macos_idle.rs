//! 非表示の WKWebView では JavaScript タイマーが止まるため、格納時間は Rust で計る。
//! 期限になったら対象の画面だけを起こし、未保存の編集や機器操作の有無を再確認する。

use std::time::{Duration, Instant};
use tauri::async_runtime::{self, JoinHandle};

const DELAY: Duration = Duration::from_secs(5 * 60);

pub(super) enum Change {
    Stowed(bool),
    Ready(bool),
    Destroyed,
}

#[derive(Default)]
pub(super) struct IdleTimer {
    stowed: bool,
    ready: bool,
    generation: u32,
    pending: Option<Pending>,
}

struct Pending {
    deadline: Instant,
    task: JoinHandle<()>,
}

impl Drop for Pending {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl IdleTimer {
    pub fn update(&mut self, change: Change, notify: impl Fn(u32) + Send + 'static) {
        match change {
            Change::Stowed(stowed) => self.stowed = stowed,
            Change::Ready(ready) => self.ready = ready,
            Change::Destroyed => {
                self.stowed = false;
                self.ready = false;
            }
        }
        if !self.ready || !self.stowed {
            self.pending = None;
        } else if self.pending.is_none() {
            // 同じラベルで再作成した場合も、以前の画面の応答では解放しない。
            self.generation = self.generation.wrapping_add(1);
            let generation = self.generation;
            self.pending = Some(Pending {
                deadline: Instant::now() + DELAY,
                task: async_runtime::spawn(async move {
                    loop {
                        tokio::time::sleep(DELAY).await;
                        // 操作の確認中などで見送った場合は次の期限に再確認する。
                        notify(generation);
                    }
                }),
            });
        }
    }

    pub fn accepts(&self, generation: Option<u32>, now: Instant) -> bool {
        generation == Some(self.generation)
            && self.pending.as_ref().is_some_and(|p| now >= p.deadline)
    }
}

#[cfg(test)]
mod tests {
    use super::{Change::*, *};

    #[test]
    fn 格納と画面の準備が両方揃ってから五分待つ() {
        let mut idle = IdleTimer::default();
        idle.update(Stowed(true), |_| {});
        assert!(idle.pending.is_none());
        let start = Instant::now();
        idle.update(Ready(true), |_| {});
        let deadline = idle.pending.as_ref().unwrap().deadline;
        assert!(deadline >= start + Duration::from_secs(300));
        let ticket = Some(idle.generation);
        idle.update(Stowed(true), |_| {});
        assert!(!idle.accepts(ticket, deadline - Duration::from_millis(1)));
        assert!(!idle.accepts(None, deadline));
        assert!(idle.accepts(ticket, deadline));
    }

    #[test]
    fn 再表示や設定変更や再作成の前に届いた解放通知は無効() {
        let mut idle = IdleTimer::default();
        idle.update(Ready(true), |_| {});
        assert!(idle.pending.is_none());
        idle.update(Stowed(true), |_| {});
        for cancel in [Stowed(false), Ready(false), Destroyed] {
            let old = Some(idle.generation);
            idle.update(cancel, |_| {});
            assert!(idle.pending.is_none());
            idle.update(Ready(true), |_| {});
            idle.update(Stowed(true), |_| {});
            let deadline = idle.pending.as_ref().unwrap().deadline;
            assert!(!idle.accepts(old, deadline));
            assert!(idle.accepts(Some(idle.generation), deadline));
        }
    }
}
