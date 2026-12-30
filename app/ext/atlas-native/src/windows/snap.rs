//! 把窗口拖到屏幕边缘：先显示预览框，松手才移动。都在主线程上。

use std::{
    cell::RefCell,
    collections::BTreeMap,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

use serde::Deserialize;

use crate::tools::runner::{Main, aside, later};

use super::{
    ax::{self, Listed},
    geometry::{Rect, Screen, Touch, centered, followers, place, touch, under},
    mouse::{Kind, Watch, pointer, shift, watch},
    overlay::Preview,
};

#[derive(Debug, Clone, Deserialize)]
pub struct Zone {
    /// 碰到哪条边、哪个角，见 `touch`。
    pub at: String,
    /// 只管这条边的一截，从左或从上算的几分之几；不写是整条。
    #[serde(default)]
    pub part: Option<[f64; 2]>,
    pub frame: Rect,
}

/// 碰到这里该放到哪。角上没写的，看碰到的那条边。
fn zone_at<'a>(zones: &'a [Zone], touch: &Touch) -> Option<&'a Zone> {
    let on = |z: &&Zone| z.at == touch.side && z.part.is_none_or(|[from, to]| touch.along >= from && touch.along < to);
    zones.iter().find(|z| Some(z.at.as_str()) == touch.corner).or_else(|| zones.iter().find(on))
}

/// 在两块屏之间的边上停多久，才算要贴，不是路过。
const STAY: Duration = Duration::from_millis(180);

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
    /// 拖到屏幕正中附近时画线，松手对准。
    #[serde(default)]
    pub center: bool,
    /// 按住 `⇧` 拖，能放进这几块。
    #[serde(default)]
    pub areas: Vec<Rect>,
    /// 按住 `⌃⌥` 不动，告诉工具一声。
    #[serde(default)]
    pub hold: bool,
}

/// 松手以后要做的：把哪个窗口放到哪，`None` 是最小化；最后是哪种手势。
pub type Dropped = std::rc::Rc<dyn Fn(u32, Option<Rect>, &'static str)>;

struct Snap {
    rules: Rules,
    dropped: Dropped,
    _watch: Option<Watch>,
    /// 按下时指针底下的窗口。
    held: Option<Listed>,
    /// 看清楚了是在拖窗口，不是在选字、拖文件。
    dragging: bool,
    /// 这次拖动不管：应用在忽略名单里。
    skip: bool,
    /// 系统自己会贴靠，屏幕边让给它。
    system: bool,
    target: Option<Rect>,
    preview: Preview,
    /// 在哪块屏的哪条相接的边上，从什么时候开始的。
    seam: Option<(usize, &'static str, Instant)>,
    /// 对准正中以后在哪。
    middle: Option<Rect>,
    lines: [Preview; 2],
    lines_at: [Option<Rect>; 2],
    /// 按着 `⇧` 时，用户自己的几块。
    areas: Vec<Preview>,
    areas_at: Vec<Rect>,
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
            old.clear(main, 0.0);
        }
        let Some((rules, dropped)) = rules else { return };
        let _watch = watch("drag", true, |main, kind| SNAP.with_borrow_mut(|snap| _ = snap.as_mut().map(|snap| snap.event(main, kind))));
        let areas = rules.areas.iter().map(|_| Preview::default()).collect();
        *snap = Some(Snap {
            rules, dropped, _watch, held: None, dragging: false, skip: false, system: false, target: None, preview: Preview::default(), seam: None, middle: None,
            lines: Default::default(), lines_at: [None; 2], areas, areas_at: vec![], linking: vec![],
        });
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
                (self.dragging, self.skip, self.seam, self.middle, self.target) = (false, false, None, None, None);
            }
            Kind::Drag => self.drag(mtm, height, x, y),
            _ => {
                match (self.held.take(), self.target.take(), self.middle.take()) {
                    (Some(held), Some(target), _) => (self.dropped)(held.id, Some(target), "edge"),
                    (Some(held), None, Some(middle)) => (self.dropped)(held.id, Some(middle), "center"),
                    (Some(held), None, None) => self.link(held),
                    _ => {}
                }
                self.clear(mtm, height);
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

    fn clear(&mut self, mtm: Main, height: f64) {
        self.preview.show(mtm, height, None);
        self.lines.iter_mut().chain(&mut self.areas).for_each(|one| one.show(mtm, height, None));
        (self.lines_at, self.areas_at) = ([None; 2], vec![]);
    }

    fn drag(&mut self, mtm: Main, height: f64, x: f64, y: f64) {
        _ = self.held.map(|held| self.follow(held));
        let Some(held) = self.held.filter(|_| !self.skip) else { return };
        let screens = ax::screens();
        let shift = !self.rules.areas.is_empty() && shift();
        let touched = touch(&screens, x, y).filter(|t| zone_at(&self.rules.zones, t).is_some());
        if !self.dragging {
            if !shift && !self.rules.center && touched.is_none() {
                return;
            }
            // 窗口真的跟着动了、大小没变，才是在拖窗口；选文字、拖文件都不算
            let Some(now) = ax::listed_one(held.id) else { return };
            let moved = now.bounds.x != held.bounds.x || now.bounds.y != held.bounds.y;
            if !moved || now.bounds.w != held.bounds.w || now.bounds.h != held.bounds.h {
                return;
            }
            self.dragging = true;
            self.system = ax::system_snap();
            self.skip = ax::allowed() == ax::Allowed::None || ignored(&self.rules.ignore, held.pid);
            if self.skip {
                return;
            }
        }
        let Some(area) = screens.iter().find(|s| s.frame.contains(x, y)).map(|s| s.area) else { return };
        let fit = |frame: Rect| place(area, frame, self.rules.gap, self.rules.margin);
        let own: Vec<Rect> = if shift { self.rules.areas.iter().map(|frame| fit(*frame)).collect() } else { vec![] };
        let hit = if shift { under(&own, x, y).map(|i| own[i]) } else { self.edge(&screens, touched.filter(|_| !self.system)) };
        let areas_changed = own != self.areas_at;
        if areas_changed {
            for (i, shown) in self.areas.iter_mut().enumerate() {
                shown.show(mtm, height, own.get(i).copied());
            }
            self.areas_at = own;
        }
        // 后显示的在上面，选中的那块要盖住它们
        if hit != self.target || areas_changed {
            self.target = hit;
            self.preview.show(mtm, height, hit);
        }
        if self.rules.center {
            let now = ax::listed_one(held.id).filter(|_| hit.is_none() && !shift);
            let found = now.map(|now| (now.bounds, centered(area, now.bounds)));
            let lines = found.map_or([None; 2], |(.., (_, lines))| lines);
            // 已经正好在中间的不用再挪
            self.middle = found.filter(|(now, (to, _))| !to.near(now, 0.5)).map(|(_, (to, _))| to);
            if lines != self.lines_at {
                self.lines_at = lines;
                self.lines.iter_mut().zip(lines).for_each(|(shown, line)| shown.show(mtm, height, line));
            }
        }
    }

    /// 碰到的边该放到哪。两块屏之间的边要停一下才算。
    fn edge(&mut self, screens: &[Screen], touched: Option<Touch>) -> Option<Rect> {
        let seam = touched.filter(|t| t.seam).map(|t| (t.screen, t.side));
        if self.seam.map(|(screen, side, _)| (screen, side)) != seam {
            self.seam = seam.map(|(screen, side)| (screen, side, Instant::now()));
            if seam.is_some() {
                // 停住不动就没有新的消息，到时候自己再看一次
                later(STAY, |main| SNAP.with_borrow_mut(|snap| _ = snap.as_mut().filter(|snap| snap.seam.is_some()).map(|snap| snap.event(main, Kind::Drag))));
            }
        }
        if self.seam.is_some_and(|(.., since)| since.elapsed() < STAY) {
            return None;
        }
        let touched = touched?;
        Some(place(screens[touched.screen].area, zone_at(&self.rules.zones, &touched)?.frame, self.rules.gap, self.rules.margin))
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

#[test]
fn an_edge_can_be_split() {
    let zone = |at: &str, part, x| Zone { at: at.into(), part, frame: Rect { x, y: 0.0, w: 0.5, h: 1.0 } };
    let zones = [zone("top", Some([0.0, 0.5]), 0.1), zone("top", Some([0.5, 1.0]), 0.2), zone("left", None, 0.3), zone("topRight", None, 0.4)];
    let at = |side, corner, along| zone_at(&zones, &Touch { screen: 0, corner, side, along, seam: false }).map(|z| z.frame.x);
    assert_eq!([at("top", None, 0.49), at("top", None, 0.5), at("left", None, 0.9), at("right", None, 0.5)], [Some(0.1), Some(0.2), Some(0.3), None]);
    // 角上有自己的就用自己的，没有就看碰到的边
    assert_eq!([at("top", Some("topRight"), 0.99), at("top", Some("topLeft"), 0.01), at("left", Some("topLeft"), 0.01)], [Some(0.4), Some(0.1), Some(0.3)]);
}
