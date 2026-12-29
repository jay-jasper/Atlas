//! 把窗口拖到屏幕边缘：先显示预览框，松手才移动。都在主线程上。

use std::{
    cell::RefCell,
    collections::BTreeMap,
    sync::atomic::{AtomicBool, Ordering},
};

use serde::Deserialize;

use crate::tools::runner::{Main, aside};

use super::{
    ax::{self, Listed},
    geometry::{Rect, edge_at, followers, place},
    mouse::{Kind, Watch, pointer, watch},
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
    _watch: Option<Watch>,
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
pub fn set(main: Main, rules: Option<(Rules, Dropped)>) {
    SNAP.with_borrow_mut(|snap| {
        if let Some(mut old) = snap.take() {
            old.preview.show(main, 0.0, None);
        }
        let Some((rules, dropped)) = rules else { return };
        let _watch = watch("drag", true, |main, kind| SNAP.with_borrow_mut(|snap| _ = snap.as_mut().map(|snap| snap.event(main, kind))));
        *snap = Some(Snap { rules, dropped, _watch, held: None, skip: false, target: None, preview: Preview::default(), linking: vec![] });
    });
}

impl Snap {
    fn event(&mut self, mtm: Main, kind: Kind) {
        let (height, x, y) = pointer(mtm);
        match kind {
            Kind::Down => {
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
            Kind::Drag => self.drag(mtm, height, x, y),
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
        aside(move || {
            if let Some(now) = ax::listed_one(held.id).filter(|now| now.bounds.w != held.bounds.w || now.bounds.h != held.bounds.h) {
                for (id, to) in followers(held.bounds, now.bounds, &others, gap) {
                    _ = ax::handle(id).map(|w| w.put(to, true));
                }
            }
            BUSY.store(false, Ordering::Release);
        });
    }

    fn drag(&mut self, mtm: Main, height: f64, x: f64, y: f64) {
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

/// 这个窗口的应用在不管的名单里。
pub fn ignored(ignore: &[String], pid: i32) -> bool {
    !ignore.is_empty() && ax::program(pid).is_some_and(|app| ignore.contains(&app.id))
}
