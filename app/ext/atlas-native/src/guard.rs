//! 兜底。交给系统的回调里一 panic，系统那层接不住，整个 Atlas 会当场退出；包一层，只丢这一件事。

use std::panic::{AssertUnwindSafe, catch_unwind};

/// 做一件事，出错就写进日志，返回 `None`。
pub fn guard<R>(what: &str, f: impl FnOnce() -> R) -> Option<R> {
    let done = catch_unwind(AssertUnwindSafe(f)).ok();
    if done.is_none() {
        eprintln!("{what}出错，已拦下");
    }
    done
}

#[cfg(test)]
mod tests {
    use std::{sync::mpsc, time::Duration};

    use super::*;

    #[test]
    fn keeps_going_after_a_panic() {
        assert_eq!(guard("试", || 1), Some(1));
        assert_eq!(guard("试", || -> i32 { panic!("故意的") }), None);
    }

    /// 没兜住的话，这里不是测试失败，是整个测试程序退出。
    #[test]
    fn one_broken_job_does_not_stop_the_next() {
        let (to, from) = mpsc::channel();
        crate::tools::calls::work("a.broken", || panic!("故意的"));
        crate::tools::calls::work("a.broken", move || to.send(7).unwrap());
        assert_eq!(from.recv_timeout(Duration::from_secs(5)), Ok(7));
        let (to, from) = mpsc::channel();
        crate::tools::runner::aside(|| panic!("故意的"));
        crate::tools::runner::aside(move || to.send(8).unwrap());
        assert_eq!(from.recv_timeout(Duration::from_secs(5)), Ok(8));
    }
}
