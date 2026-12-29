//! 用户在别的应用里刚用鼠标选中一段文字时说一声。只在他打开“选中文字后显示小图标”以后才听。
//! 只直接问应用，不替用户按复制，也不动剪贴板。

use std::{
    cell::RefCell,
    time::{Duration, Instant},
};

use serde_json::json;

use super::mouse::{Kind, Watch, pointer, watch};
use crate::{selection, tools::emit};

/// 拖了这么远才算在选字，不是点了一下。
const DRAG: f64 = 5.0;
/// 两下隔这么久以内算双击，双击会选中一个词。
const TWICE: Duration = Duration::from_millis(500);

#[derive(Default)]
struct Presses {
    down: (f64, f64),
    last: Option<Instant>,
    twice: bool,
}

impl Presses {
    /// 松开时像不像刚选了字。
    fn event(&mut self, kind: Kind, at: (f64, f64), now: Instant) -> bool {
        let near = (at.0 - self.down.0).hypot(at.1 - self.down.1) < DRAG;
        match kind {
            Kind::Down => {
                self.twice = near && self.last.is_some_and(|last| now - last < TWICE);
                (self.down, self.last) = (at, Some(now));
                false
            }
            Kind::Up => self.last.is_some() && (self.twice || !near),
            _ => false,
        }
    }
}

thread_local! {
    static WATCH: RefCell<Option<Watch>> = const { RefCell::new(None) };
}

/// 开始听，或者不听了。在主线程上调。
pub fn set(on: bool) {
    WATCH.with_borrow_mut(|slot| {
        *slot = None;
        if !on {
            return;
        }
        let presses = RefCell::new(Presses::default());
        *slot = watch("pick", true, move |main, kind| {
            let (_, x, y) = pointer(main);
            if kind == Kind::Down {
                emit("", "pickOver", json!(null));
            }
            if presses.borrow_mut().event(kind, (x, y), Instant::now()) {
                std::thread::spawn(|| {
                    std::thread::sleep(Duration::from_millis(90)); // 等应用自己先选好
                    if let Some(text) = selection::text() {
                        emit("", "pick", json!({ "text": text }));
                    }
                });
            }
        });
    });
}

#[test]
fn only_drags_and_double_clicks_count() {
    let start = Instant::now();
    let mut p = Presses::default();
    let after = |ms| start + Duration::from_millis(ms);
    assert!(!p.event(Kind::Up, (90.0, 0.0), start), "没按下过的不算");
    p.event(Kind::Down, (10.0, 10.0), start);
    assert!(!p.event(Kind::Up, (11.0, 10.0), after(50)), "点一下不算");
    p.event(Kind::Down, (11.0, 10.0), after(200));
    assert!(p.event(Kind::Up, (11.0, 10.0), after(250)), "双击算");
    p.event(Kind::Down, (11.0, 10.0), after(2000));
    assert!(!p.event(Kind::Up, (11.0, 10.0), after(2050)), "隔太久不算双击");
    p.event(Kind::Down, (11.0, 10.0), after(4000));
    assert!(p.event(Kind::Up, (80.0, 10.0), after(4400)), "拖着选算");
}
