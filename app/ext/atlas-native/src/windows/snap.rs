//! 把窗口拖到屏幕边缘：先显示预览框，松手才移动。都在主线程上。

use std::{
    cell::RefCell,
    collections::BTreeMap,
    sync::atomic::{AtomicBool, Ordering},
};

use block2::RcBlock;
use dispatch2::{DispatchQoS, DispatchQueue, GlobalQueueIdentifier};
use objc2::{rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSEvent, NSEventMask, NSEventType, NSRunningApplication, NSScreen};
use objc2_foundation::MainThreadMarker;
use serde::Deserialize;

use super::{
    ax::{self, Listed},
    geometry::{Rect, edge_at, followers, place},
    overlay::Preview,
};

#[derive(Debug, Clone, Deserialize)]
pub struct Zone {
    /// 碰到哪里，见 `edge_at`。
    pub at: String,
    pub frame: Rect,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Rules {
    pub zones: Vec<Zone>,
    #[serde(default)]
    pub gap: f64,
    #[serde(default)]
    pub margin: f64,
    /// 不管的应用。
    #[serde(default)]
    pub ignore: Vec<String>,
    /// 甩窗口：每个方向放到哪；空的是关掉。
    #[serde(default)]
    pub throw: BTreeMap<String, Rect>,
    /// 标题栏上两指轻扫。
    #[serde(default)]
    pub swipe: bool,
    /// 按住这些键拖动窗口，例如 `ctrl+alt`；空的是关掉。
    #[serde(default)]
    pub drag: String,
    /// 并排的两个窗口一起调大小。
    #[serde(default)]
    pub link: bool,
}

/// 松手以后要做的：把哪个窗口放到哪，`None` 是最小化；最后是哪种手势。
pub type Dropped = std::rc::Rc<dyn Fn(u32, Option<Rect>, &'static str)>;

struct Snap {
    rules: Rules,
    dropped: Dropped,
    monitor: Option<Retained<AnyObject>>,
    /// 按下时指针底下的窗口。
    held: Option<Listed>,
    /// 这次拖动不管：系统自己会贴靠，或者应用在忽略名单里。
    skip: bool,
    target: Option<Rect>,
    preview: Preview,
    /// 按下时，Atlas 放好、还在原处的其他窗口。
    linking: Vec<(u32, Rect)>,
}

thread_local! {
    static SNAP: RefCell<Option<Snap>> = const { RefCell::new(None) };
}

/// 换一套规则。`None` 是停掉。
pub fn set(rules: Option<(Rules, Dropped)>) {
    SNAP.with_borrow_mut(|snap| {
        if let Some(mut old) = snap.take() {
            if let Some(mtm) = MainThreadMarker::new() {
                old.preview.show(mtm, 0.0, None);
            }
            if let Some(monitor) = old.monitor {
                unsafe { NSEvent::removeMonitor(&monitor) };
            }
        }
        let Some((rules, dropped)) = rules else { return };
        let handler = RcBlock::new(|event: std::ptr::NonNull<NSEvent>| {
            // 系统给的事件，在这次调用里一直有效
            let kind = unsafe { event.as_ref() }.r#type();
            SNAP.with_borrow_mut(|snap| {
                if let (Some(snap), Some(mtm)) = (snap, MainThreadMarker::new()) {
                    snap.event(mtm, kind);
                }
            });
        });
        let mask = NSEventMask::LeftMouseDown | NSEventMask::LeftMouseDragged | NSEventMask::LeftMouseUp;
        let monitor = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &handler);
        *snap = Some(Snap { rules, dropped, monitor, held: None, skip: false, target: None, preview: Preview::default(), linking: vec![] });
    });
}

impl Snap {
    fn event(&mut self, mtm: MainThreadMarker, kind: NSEventType) {
        let (height, x, y) = pointer(mtm);
        match kind {
            NSEventType::LeftMouseDown => {
                let all = ax::listed();
                // 拖右边或下边时，指针可能刚好在窗口外面一点
                let close = |r: Rect| Rect { x: r.x - 5.0, y: r.y - 5.0, w: r.w + 10.0, h: r.h + 10.0 };
                self.held = all.iter().find(|w| w.bounds.contains(x, y)).or_else(|| all.iter().find(|w| close(w.bounds).contains(x, y))).copied();
                self.linking = match self.held.filter(|h| self.rules.link && super::is_placed(h.id, h.bounds)) {
                    Some(held) => all.iter().filter(|w| w.id != held.id && super::is_placed(w.id, w.bounds)).map(|w| (w.id, w.bounds)).collect(),
                    None => vec![],
                };
                self.skip = false;
                self.target = None;
            }
            NSEventType::LeftMouseDragged => self.drag(mtm, height, x, y),
            _ => {
                match (self.held.take(), self.target.take()) {
                    (Some(held), Some(target)) => (self.dropped)(held.id, Some(target), "edge"),
                    (Some(held), None) => self.link(held),
                    _ => {}
                }
                self.preview.show(mtm, height, None);
            }
        }
    }

    /// 拖着边的时候，相邻的先跟着动，松手再对准一次。
    fn follow(&self, held: Listed) {
        static BUSY: AtomicBool = AtomicBool::new(false);
        if self.linking.is_empty() || BUSY.swap(true, Ordering::AcqRel) {
            return;
        }
        let (others, gap) = (self.linking.clone(), self.rules.gap);
        DispatchQueue::global_queue(GlobalQueueIdentifier::QualityOfService(DispatchQoS::UserInteractive)).exec_async(move || {
            if let Some(now) = ax::listed_one(held.id).filter(|now| now.bounds.w != held.bounds.w || now.bounds.h != held.bounds.h) {
                for (id, to) in followers(held.bounds, now.bounds, &others, gap) {
                    _ = ax::handle(id).map(|w| w.put(to, true));
                }
            }
            BUSY.store(false, Ordering::Release);
        });
    }

    fn drag(&mut self, mtm: MainThreadMarker, height: f64, x: f64, y: f64) {
        _ = self.held.map(|held| self.follow(held));
        let Some(held) = self.held.filter(|_| !self.skip) else { return };
        let screen = ax::screens().into_iter().find(|s| s.frame.contains(x, y));
        let hit = screen.and_then(|s| {
            let at = edge_at(s.frame, x, y)?;
            let zone = self.rules.zones.iter().find(|z| z.at == at)?;
            Some(place(s.area, zone.frame, self.rules.gap, self.rules.margin))
        });
        if hit.is_some() && self.target.is_none() {
            // 窗口真的跟着动了、大小没变，才是在拖窗口；选文字、拖文件都不算
            let Some(now) = ax::listed_one(held.id) else { return };
            let moved = now.bounds.x != held.bounds.x || now.bounds.y != held.bounds.y;
            if !moved || now.bounds.w != held.bounds.w || now.bounds.h != held.bounds.h {
                return;
            }
            self.skip = ax::system_snap() || ax::allowed() == ax::Allowed::None || ignored(&self.rules.ignore, held.pid);
            if self.skip {
                return;
            }
        }
        if hit != self.target {
            self.target = hit;
            self.preview.show(mtm, height, hit);
        }
    }

    /// 拖的是并排窗口中间那条边：另一个跟着变。
    fn link(&mut self, held: Listed) {
        if self.linking.is_empty() {
            return;
        }
        let Some(now) = ax::listed_one(held.id) else { return };
        // 整个拖走了，不是在调大小
        if now.bounds.near(&held.bounds, 1.0) || (now.bounds.w == held.bounds.w && now.bounds.h == held.bounds.h) {
            return;
        }
        super::placed(held.id, Some(now.bounds));
        for (id, to) in followers(held.bounds, now.bounds, &self.linking, self.rules.gap) {
            (self.dropped)(id, Some(to), "link");
        }
    }
}

/// 主屏的高度，和指针在哪。坐标从主屏左上角算。
pub fn pointer(mtm: MainThreadMarker) -> (f64, f64, f64) {
    let height = NSScreen::screens(mtm).firstObject().map_or(0.0, |s| s.frame().size.height);
    let at = NSEvent::mouseLocation();
    (height, at.x, height - at.y)
}

/// 这个窗口的应用在不管的名单里。
pub fn ignored(ignore: &[String], pid: i32) -> bool {
    let app = NSRunningApplication::runningApplicationWithProcessIdentifier(pid).and_then(|a| a.bundleIdentifier());
    app.is_some_and(|id| ignore.contains(&id.to_string()))
}
