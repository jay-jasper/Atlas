//! 换窗口的面板里只判断、不碰系统的那些，对应 `app/senses/SwitcherRules.swift`、`Switcher.swift`、`SwitcherBoard.swift`：
//! 排成什么样、按了键怎么办、打的字算什么、记得上次选了谁。要做的事写成 `Do` 交出去。
//! 长度都是点，时间都是秒。
// Mac 上只为了跑测试
#![cfg_attr(not(windows), allow(dead_code))]

use std::collections::HashMap;

use serde_json::Value;

use super::menus_rules::searchable;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Box {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}
impl Box {
    pub fn new(x: f32, y: f32, w: f32, h: f32) -> Box {
        Box { x, y, w, h }
    }
    pub fn right(self) -> f32 {
        self.x + self.w
    }
    pub fn bottom(self) -> f32 {
        self.y + self.h
    }
    pub fn has(self, x: f32, y: f32) -> bool {
        x >= self.x && x < self.right() && y >= self.y && y < self.bottom()
    }
    pub fn meets(self, other: Box) -> bool {
        self.x < other.right() && other.x < self.right() && self.y < other.bottom() && other.y < self.bottom()
    }
    /// 四边各缩进去这么多。
    pub fn inset(self, by: f32) -> Box {
        Box::new(self.x + by, self.y + by, self.w - by * 2.0, self.h - by * 2.0)
    }
    /// 把 `w`×`h` 的图照原来的比例放进来，居中，不放大。
    pub fn fit(self, w: f32, h: f32, scale: f32) -> Box {
        let by = (self.w / w.max(1.0)).min(self.h / h.max(1.0)).min(1.0 / scale.max(0.1));
        let (w, h) = (w * by, h * by);
        Box::new(self.x + (self.w - w) / 2.0, self.y + (self.h - h) / 2.0, w, h)
    }
}
/// 活的小图不会自己裁边。滚着时只露出一截的，算出画在哪一块、取原图的哪一块；全在外面是空的。
pub fn crop(at: Box, view: Box, source: (f32, f32)) -> Option<(Box, Box)> {
    if !at.meets(view) || at.w < 1.0 || at.h < 1.0 {
        return None;
    }
    let (left, top) = (at.x.max(view.x), at.y.max(view.y));
    let seen = Box::new(left, top, at.right().min(view.right()) - left, at.bottom().min(view.bottom()) - top);
    let (x, y) = (source.0 / at.w, source.1 / at.h);
    Some((seen, Box::new((seen.x - at.x) * x, (seen.y - at.y) * y, seen.w * x, seen.h * y)))
}

/// 窗口在哪。Windows 没有“隐藏应用”，也没有开着却没有窗口的应用。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Spot {
    Here,
    Minimized,
    Away,
}
impl Spot {
    pub fn name(self) -> &'static str {
        match self {
            Spot::Here => "here",
            Spot::Minimized => "minimized",
            Spot::Away => "away",
        }
    }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Pane {
    pub id: u32,
    pub pid: u32,
    /// 应用的编号和名字。
    pub app: String,
    pub name: String,
    pub title: String,
    pub spot: Spot,
    /// 屏幕上的像素。
    pub frame: Box,
}
/// 屏幕上的照前后，别的桌面的在后，收着的最后。
pub fn ordered(mut all: Vec<Pane>) -> Vec<Pane> {
    all.sort_by_key(|one| match one.spot { Spot::Here => 0, Spot::Away => 1, Spot::Minimized => 2 });
    all
}
/// 有没有一个窗口盖满一整块屏。
pub fn fills(window: Box, screens: &[Box]) -> bool {
    screens.iter().any(|s| [window.x - s.x, window.y - s.y, window.w - s.w, window.h - s.h].iter().all(|n| n.abs() < 1.0))
}

// 排成什么样

pub const GAP: f32 = 8.0;
pub const PAD: f32 = 14.0;
pub const NOTE: f32 = 28.0;
pub const LIST: f32 = 330.0;
pub const PREVIEW: f32 = 400.0;
pub const HEAD: f32 = 26.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Tier {
    Large,
    Small,
    List,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Plan {
    pub tier: Tier,
    pub cell: (f32, f32),
    pub columns: usize,
    /// 整个面板多大，和里面的卡片一共多高；放不下就滚。
    pub size: (f32, f32),
    pub tall: f32,
}
/// 窗口多了自己变小：12 个以内大图，40 个以内小图，再多是一列字加一张大预览。怎样都不超过屏幕高的八成。`heads` 是一共几个应用。
pub fn planned(count: usize, room: (f32, f32), heads: usize) -> Plan {
    let most = (room.0 * 0.9, room.1 * 0.8);
    let grid = |tier, cell: (f32, f32)| {
        let columns = (((most.0 - PAD * 2.0 + GAP) / (cell.0 + GAP)) as usize).clamp(1, count.max(1));
        let tall = count.max(1).div_ceil(columns) as f32 * (cell.1 + GAP) - GAP;
        let wide = columns as f32 * (cell.0 + GAP) - GAP + PAD * 2.0;
        Plan { tier, cell, columns, size: (wide.max(most.0.min(440.0)), most.1.min(tall + PAD * 2.0 + NOTE)), tall }
    };
    let large = grid(Tier::Large, (200.0, 170.0));
    if count <= 12 && large.tall + PAD * 2.0 + NOTE <= most.1 {
        return large;
    }
    if count <= 40 {
        return grid(Tier::Small, (150.0, 128.0));
    }
    let tall = count as f32 * 28.0 + heads as f32 * HEAD;
    Plan { tier: Tier::List, cell: (LIST, 28.0), columns: 1, size: (most.0.min(LIST + PREVIEW + PAD * 3.0), most.1.min(tall + PAD * 2.0 + NOTE)), tall }
}
/// 每一张在面板里的哪里。
#[derive(Clone, Debug)]
pub struct Board {
    pub plan: Plan,
    count: usize,
    /// 滚下去多少。
    top: f32,
    /// 一列字时，每一行从哪开始；`heads` 是应用名的那几行，和它下面第一张是第几张。
    lines: Vec<f32>,
    pub heads: Vec<(f32, usize)>,
}
impl Board {
    pub fn new(cards: &[Pane], room: (f32, f32)) -> Board {
        let new = |n: usize| n == 0 || cards[n - 1].pid != cards[n].pid;
        let plan = planned(cards.len(), room, (0..cards.len()).filter(|n| new(*n)).count());
        let (mut y, mut lines, mut heads) = (0.0, vec![], vec![]);
        if plan.tier == Tier::List {
            for n in 0..cards.len() {
                if new(n) {
                    heads.push((y, n));
                    y += HEAD;
                }
                lines.push(y);
                y += plan.cell.1;
            }
        }
        Board { plan, count: cards.len(), top: 0.0, lines, heads }
    }
    /// 放卡片的那一块。
    pub fn view(&self) -> Box {
        Box::new(0.0, PAD, self.plan.size.0, self.plan.size.1 - PAD * 2.0 - NOTE)
    }
    pub fn cell(&self, n: usize) -> Box {
        let (view, (w, h)) = (self.view(), self.plan.cell);
        if self.plan.tier == Tier::List {
            return Box::new(PAD, view.y + self.lines.get(n).copied().unwrap_or(0.0) - self.top, w, h);
        }
        let columns = self.plan.columns;
        let wide = columns as f32 * (w + GAP) - GAP;
        Box::new(((view.w - wide) / 2.0).max(PAD) + (n % columns) as f32 * (w + GAP), view.y + (n / columns) as f32 * (h + GAP) - self.top, w, h)
    }
    pub fn head(&self, y: f32) -> f32 {
        self.view().y + y - self.top
    }
    /// 选中的滚到看得见的地方。
    pub fn reveal(&mut self, chosen: usize) {
        let view = self.view();
        if chosen < self.count {
            let cell = self.cell(chosen);
            let headed = self.heads.iter().any(|(_, n)| *n == chosen);
            let first = if headed { cell.y - HEAD } else { cell.y };
            if first < view.y {
                self.top += first - view.y;
            } else if cell.bottom() > view.bottom() {
                self.top += cell.bottom() - view.bottom();
            }
        }
        self.top = self.top.clamp(0.0, (self.plan.tall - view.h).max(0.0));
    }
    pub fn seen(&self, n: usize) -> bool {
        self.cell(n).meets(self.view())
    }
    /// 关闭按钮在图的左上角。
    pub fn cross(&self, n: usize) -> Box {
        let cell = self.cell(n);
        if self.plan.tier == Tier::List { Box::new(cell.right() - 25.0, cell.y + (cell.h - 18.0) / 2.0, 18.0, 18.0) } else { Box::new(cell.x + 5.0, cell.y + 5.0, 21.0, 21.0) }
    }
    /// 小图画在哪；一列字时没有。
    pub fn picture(&self, n: usize) -> Option<Box> {
        let (side, foot) = match self.plan.tier { Tier::Large => (10.0, 46.0), Tier::Small => (8.0, 36.0), Tier::List => return None };
        let cell = self.cell(n);
        Some(Box::new(cell.x + side, cell.y + side, cell.w - side * 2.0, cell.h - foot - side))
    }
    /// 一列字时右边的大预览，连下面两行字。
    pub fn preview(&self) -> Box {
        let view = self.view();
        Box::new(PAD * 2.0 + LIST, view.y, view.w - LIST - PAD * 3.0, view.h)
    }
    pub fn at(&self, x: f32, y: f32) -> Option<usize> {
        self.view().has(x, y).then(|| (0..self.count).find(|n| self.cell(*n).has(x, y))).flatten()
    }
    /// 还有没露出来的：右边一条细线说明在哪一段。
    pub fn bar(&self) -> Option<Box> {
        let (view, tall) = (self.view(), self.plan.tall);
        (tall > view.h + 1.0).then(|| {
            let long = (view.h * view.h / tall).max(28.0);
            let x = if self.plan.tier == Tier::List { PAD + LIST + 5.0 } else { view.w - 7.0 };
            Box::new(x, view.y + (view.h - long) * self.top / (tall - view.h), 3.0, long)
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Way {
    Left,
    Right,
    Up,
    Down,
}
/// 方向键：左右是前后一个，上下真的换行。最下面一行短的，落在最后一个；到头了从另一头出来。
pub fn step(at: usize, way: Way, columns: usize, count: usize) -> usize {
    if count == 0 {
        return 0;
    }
    match way {
        Way::Left => (at + count - 1) % count,
        Way::Right => (at + 1) % count,
        Way::Up if columns == 1 => (at + count - 1) % count,
        Way::Down if columns == 1 => (at + 1) % count,
        _ => {
            let rows = count.div_ceil(columns);
            if rows < 2 {
                return at;
            }
            let next = (at / columns + if way == Way::Up { rows - 1 } else { 1 }) % rows;
            (next * columns + at % columns).min(count - 1)
        }
    }
}
/// 同一个应用的排在一起，应用的先后不变。
pub fn grouped(all: Vec<Pane>) -> Vec<Pane> {
    let mut first: HashMap<u32, usize> = HashMap::new();
    for one in &all {
        let next = first.len();
        first.entry(one.pid).or_insert(next);
    }
    let mut all = all;
    all.sort_by_key(|one| first[&one.pid]);
    all
}

/// 面板冒到鼠标下面时不能抢：挪过 6 点以上才算指。
#[derive(Default)]
pub struct Nudge {
    from: Option<(f32, f32)>,
    on: bool,
}
impl Nudge {
    pub fn moved(&mut self, x: f32, y: f32) -> bool {
        let from = *self.from.get_or_insert((x, y));
        self.on |= (x - from.0).hypot(y - from.1) > 6.0;
        self.on
    }
}

// 按住修饰键时打的字

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step {
    Filter,
    Close,
    Minimize,
    Hide,
    Ask,
    Quit,
    Wait,
}
/// 是在找窗口，还是 W、M、H、Q 要做的事。
#[derive(Default)]
pub struct Typing {
    pub text: String,
    /// 按过 `/`：从头就是在找，W 也只是字。
    finding: bool,
    held: Option<(char, f64)>,
    asked: Option<f64>,
}
/// 连着打字最多隔这么久。单按 W 要等这一会儿，才知道后面还有没有字。
pub const PAUSE: f64 = 0.4;
impl Typing {
    pub fn busy(&self) -> bool {
        self.finding || !self.text.is_empty()
    }
    /// 等着的 W、M、H 还没做。
    fn pending(&self) -> Option<char> {
        self.held.map(|held| held.0).filter(|c| *c != 'q')
    }
    fn job(one: char) -> Step {
        match one {
            'w' => Step::Close,
            'm' => Step::Minimize,
            'h' => Step::Hide,
            _ => Step::Quit,
        }
    }
    pub fn add(&mut self, one: char, now: f64, matches: impl Fn(&str) -> bool) -> Step {
        if self.busy() {
            self.text.push(one);
            return Step::Filter;
        }
        if one == '/' {
            self.finding = true;
            return Step::Filter;
        }
        if let Some((letter, at)) = self.held && now - at < PAUSE {
            // 连打 QQ，有叫这个的窗口就是在找它，没有才是退出
            let both: String = [letter, one].iter().collect();
            if letter != one || matches(&both) {
                (self.text, self.held, self.asked) = (both, None, None);
                return Step::Filter;
            }
            self.held = (one != 'q').then_some((one, now));
            return Self::job(one);
        }
        self.held = None;
        if !"wmhq".contains(one) {
            self.asked = None;
            self.text = one.into();
            return Step::Filter;
        }
        if one == 'q' && self.asked.take().is_some_and(|at| now - at < 4.0) {
            return Step::Quit;
        }
        self.asked = (one == 'q').then_some(now);
        self.held = Some((one, now));
        if one == 'q' { Step::Ask } else { Step::Wait }
    }
    /// 等够了，或者按了别的键：把等着的那件事做掉。
    pub fn settle(&mut self) -> Option<Step> {
        let one = self.pending()?;
        self.held = None;
        Some(Self::job(one))
    }
    /// 等够了没有。
    fn due(&self, now: f64) -> bool {
        self.pending().is_some() && self.held.is_some_and(|held| now - held.1 >= PAUSE)
    }
    /// 换了一张，问过的退出就不算了。
    fn moved(&mut self) {
        (self.held, self.asked) = (None, None);
    }
    fn erase(&mut self) {
        if self.text.pop().is_none() {
            self.finding = false;
        }
    }
}

/// 找窗口时打过的字，下次先给上次选的那个应用。只记字和应用的编号，不记窗口标题。
pub fn learn(all: &mut Vec<[String; 2]>, text: &str, app: &str) {
    all.retain(|one| one[0] != text);
    all.push([text.into(), app.into()]);
    // 新的放最后，太多了丢最旧的
    let extra = all.len().saturating_sub(200);
    all.drain(..extra);
}

// 整个面板

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Hit {
    Tab { back: bool, same: bool },
    Go,
    Esc,
    Erase,
    Turn(Way),
    /// 打了一个字；按着不放重复的不给。
    Type(char),
}
#[derive(Clone, Debug, PartialEq)]
pub enum Do {
    /// 去列窗口，列好了交给 `arrived`。
    List,
    Draw,
    Hide,
    Go(Pane),
    Close(u32),
    Minimize(u32),
    /// 把这个应用的窗口都收起来。
    HideApp(u32),
    /// 请这个应用退出，它自己会问要不要存。
    Quit(u32),
    /// 打过的字记下来。
    Learn(Vec<[String; 2]>),
}
/// 没按 Tab、等着列好、开着。
#[derive(Default)]
pub struct Switch {
    options: Value,
    pub habits: Vec<[String; 2]>,
    /// 工具说中文。
    pub chinese: bool,
    all: Vec<Pane>,
    pub list: Vec<Pane>,
    texts: HashMap<u32, String>,
    pub chosen: usize,
    pub open: bool,
    /// 按了 Tab，窗口还没列好：该往前走几步，松手没有。
    waiting: Option<(isize, bool)>,
    typing: Typing,
    /// 只看现在这个应用的，和它是谁。
    same: bool,
    front: u32,
    quitting: Option<(u32, String)>,
    /// 做不了的事，说一句为什么。
    sorry: String,
    /// 什么时候露面、什么时候再列一遍。
    show: Option<f64>,
    again: Option<f64>,
    shown: bool,
    nudge: Nudge,
    room: (f32, f32),
    pub board: Option<Board>,
}
impl Switch {
    /// 换设置，没写的不变。
    pub fn set(&mut self, new: &Value) {
        if !self.options.is_object() {
            self.options = Value::Object(Default::default());
        }
        for (name, value) in new.as_object().into_iter().flatten() {
            self.options[name] = value.clone();
        }
    }
    pub fn options(&self) -> &Value {
        &self.options
    }
    pub fn idle(&self) -> bool {
        !self.open && self.waiting.is_none()
    }
    pub fn shown(&self) -> bool {
        self.shown
    }
    fn say(&self, zh: &str, en: &str) -> String {
        if self.chinese { zh } else { en }.into()
    }
    fn matches(&mut self, text: &str) -> Vec<bool> {
        let texts = &mut self.texts;
        self.all.iter().map(|one| texts.entry(one.id).or_insert_with(|| format!("{}\n{}", searchable(&one.title), searchable(&one.name))).contains(text)).collect()
    }
    fn wanted(&self, panes: Vec<Pane>) -> Vec<Pane> {
        if self.same { panes.into_iter().filter(|one| one.pid == self.front).collect() } else { panes }
    }
    /// 照打的字留下对得上的。窗口多了，同一个应用的排在一起。
    fn sift(&mut self, ranked: bool) {
        let text = self.typing.text.clone();
        let mut list: Vec<Pane> = if text.is_empty() { self.all.clone() } else {
            let fits = self.matches(&text);
            self.all.iter().zip(fits).filter(|(_, fits)| *fits).map(|(one, _)| one.clone()).collect()
        };
        if ranked && !text.is_empty() && let Some(habit) = self.habits.iter().rev().find(|one| one[0] == text) {
            list.sort_by_key(|one| one.app != habit[1]);
        }
        self.list = if list.len() > 12 { grouped(list) } else { list };
    }

    /// 按了一下。`front` 是现在最前面的应用。
    pub fn hit(&mut self, hit: Hit, front: u32, now: f64) -> Vec<Do> {
        if let Hit::Tab { back, same } = hit {
            let by = if back { -1 } else { 1 };
            if let Some(waiting) = self.waiting.as_mut() {
                waiting.0 += by;
                return vec![];
            }
            if !self.open {
                (self.same, self.front, self.waiting) = (same, front, Some((by, false)));
                self.show = Some(now + 0.12);
                return vec![Do::List];
            }
            let mut acts = self.settle(now);
            if self.open {
                acts.extend(self.select(self.chosen as isize + by));
            }
            return acts;
        }
        if !self.open {
            return vec![];
        }
        match hit {
            Hit::Go => self.finish(true, now),
            Hit::Esc if self.typing.busy() || self.quitting.is_some() => {
                // 先清掉打的字，再按才取消
                self.typing = Typing::default();
                self.act(Step::Filter, now)
            }
            Hit::Esc => self.finish(false, now),
            Hit::Erase => {
                self.typing.erase();
                self.act(Step::Filter, now)
            }
            Hit::Turn(way) => {
                let columns = self.board.as_ref().map_or(1, |board| board.plan.columns);
                self.select(step(self.chosen, way, columns, self.list.len()) as isize)
            }
            Hit::Type(one) => {
                let double: String = [one, one].iter().collect();
                let found = self.matches(&double).contains(&true);
                let step = self.typing.add(one, now, |_| found);
                self.act(step, now)
            }
            Hit::Tab { .. } => vec![],
        }
    }
    /// 列好了。`room` 是那块屏能用的大小。
    pub fn arrived(&mut self, panes: Vec<Pane>, front: u32, room: (f32, f32), now: f64) -> Vec<Do> {
        self.room = room;
        if self.open {
            return self.replace(panes, now);
        }
        let Some((steps, released)) = self.waiting.take() else { return vec![] };
        self.all = self.wanted(panes);
        (self.typing, self.quitting, self.nudge) = (Typing::default(), None, Nudge::default());
        (self.texts, self.sorry) = (HashMap::new(), String::new());
        if self.all.is_empty() {
            return self.rest();
        }
        // 第一个是现在这个，从它数起。现在的应用不在里面时，第一个就是上一个用的，少走一步
        let here = self.all.iter().any(|one| one.pid == front);
        let steps = if here || steps < 1 { steps } else { steps - 1 };
        let one = self.all[steps.rem_euclid(self.all.len() as isize) as usize].clone();
        if released {
            let mut acts = self.rest();
            acts.push(Do::Go(one));
            return acts;
        }
        self.sift(false);
        self.chosen = self.list.iter().position(|pane| pane.id == one.id).unwrap_or(0);
        self.open = true;
        self.lay();
        vec![]
    }
    /// 换一批窗口，指着的还是原来那个。
    fn replace(&mut self, panes: Vec<Pane>, now: f64) -> Vec<Do> {
        let id = self.list.get(self.chosen).map(|one| one.id);
        self.all = self.wanted(panes);
        self.texts.clear();
        if self.all.is_empty() {
            return self.finish(false, now);
        }
        self.sift(false);
        self.chosen = self.list.iter().position(|one| Some(one.id) == id).unwrap_or(self.chosen.min(self.list.len().saturating_sub(1)));
        self.redraw()
    }
    /// 拿掉几张。一张不剩就收起来。
    fn drop(&mut self, gone: impl Fn(&Pane) -> bool, now: f64) -> Vec<Do> {
        self.all.retain(|one| !gone(one));
        self.list.retain(|one| !gone(one));
        if self.all.is_empty() {
            return self.finish(false, now);
        }
        self.chosen = self.chosen.min(self.list.len().saturating_sub(1));
        self.redraw()
    }
    fn lay(&mut self) {
        let mut board = Board::new(&self.list, self.room);
        board.reveal(self.chosen);
        self.board = Some(board);
    }
    /// 已经出来了才重画。
    fn redraw(&mut self) -> Vec<Do> {
        self.lay();
        if self.shown { vec![Do::Draw] } else { vec![] }
    }
    fn select(&mut self, n: isize) -> Vec<Do> {
        if self.list.is_empty() {
            return vec![];
        }
        self.chosen = n.rem_euclid(self.list.len() as isize) as usize;
        self.typing.moved();
        (self.quitting, self.sorry) = (None, String::new());
        if let Some(board) = self.board.as_mut() {
            board.reveal(self.chosen);
        }
        if self.shown { vec![Do::Draw] } else { vec![] }
    }
    fn settle(&mut self, now: f64) -> Vec<Do> {
        self.typing.settle().map(|step| self.act(step, now)).unwrap_or_default()
    }
    fn finish(&mut self, go: bool, now: f64) -> Vec<Do> {
        if let Some(waiting) = self.waiting.as_mut() {
            if go {
                waiting.1 = true;
                return vec![];
            }
            return self.rest();
        }
        if !self.open {
            return vec![];
        }
        let mut acts = if go { self.settle(now) } else { vec![] };
        if !self.open {
            return acts; // 关的是最后一个
        }
        let one = self.list.get(self.chosen).filter(|_| go).cloned();
        let text = std::mem::take(&mut self.typing.text);
        acts.extend(self.rest());
        if let Some(one) = one {
            if !text.is_empty() {
                learn(&mut self.habits, &text, &one.app);
                acts.push(Do::Learn(self.habits.clone()));
            }
            acts.push(Do::Go(one));
        }
        acts
    }
    /// 收起来，标题、打的字什么都不留着。
    fn rest(&mut self) -> Vec<Do> {
        (self.open, self.waiting, self.show, self.again, self.quitting, self.board) = (false, None, None, None, None, None);
        (self.all, self.list, self.texts, self.typing) = (vec![], vec![], HashMap::new(), Typing::default());
        if std::mem::take(&mut self.shown) { vec![Do::Hide] } else { vec![] }
    }
    /// 松开了修饰键。
    pub fn released(&mut self, now: f64) -> Vec<Do> {
        self.finish(true, now)
    }
    /// 不要了。
    pub fn cancel(&mut self, now: f64) -> Vec<Do> {
        self.finish(false, now)
    }
    fn act(&mut self, step: Step, now: f64) -> Vec<Do> {
        (self.quitting, self.sorry) = (None, String::new());
        if step == Step::Filter {
            self.sift(true);
            let second = self.all.get(1.min(self.all.len().saturating_sub(1))).map(|one| one.id);
            self.chosen = if self.typing.text.is_empty() { self.list.iter().position(|one| Some(one.id) == second).unwrap_or(0) } else { 0 };
            return self.redraw();
        }
        let Some(one) = self.list.get(self.chosen).cloned() else { return vec![] };
        let mut acts = vec![];
        match step {
            Step::Close if one.spot == Spot::Away => {
                self.sorry = self.say("窗口在其他桌面，请先切换过去再关闭", "It’s on another desktop. Switch to it before closing");
                return self.redraw();
            }
            Step::Close => {
                acts.push(Do::Close(one.id));
                acts.extend(self.drop(|pane| pane.id == one.id, now));
            }
            Step::Minimize => acts.push(Do::Minimize(one.id)),
            Step::Hide => acts.push(Do::HideApp(one.pid)),
            Step::Ask => {
                self.quitting = Some((one.pid, one.name));
                return self.redraw();
            }
            Step::Quit => {
                acts.push(Do::Quit(one.pid));
                acts.extend(self.drop(|pane| pane.pid == one.pid, now));
            }
            Step::Wait | Step::Filter => return self.redraw(),
        }
        // 要一会儿才生效；没存的窗口会先问，那就还在。过一下照真的再列
        self.again = self.open.then_some(now + 0.5);
        acts
    }
    /// 隔一会儿看一次，只在不 `idle` 时叫。`holding` 是修饰键还按着：松手的消息漏了，也收得起来。
    pub fn tick(&mut self, holding: bool, now: f64) -> Vec<Do> {
        if !holding {
            return self.released(now);
        }
        let mut acts = vec![];
        if self.open && self.typing.due(now) {
            acts.extend(self.settle(now));
        }
        // 按一下就松手的，不闪出来
        if self.open && self.show.is_some_and(|at| now >= at) {
            (self.show, self.shown) = (None, true);
            acts.push(Do::Draw);
        }
        if self.again.is_some_and(|at| now >= at) {
            self.again = None;
            acts.push(Do::List);
        }
        acts
    }

    // 鼠标

    pub fn pointed(&mut self, x: f32, y: f32) -> Vec<Do> {
        let moved = self.nudge.moved(x, y);
        let at = self.board.as_ref().and_then(|board| board.at(x, y)).filter(|n| *n != self.chosen);
        match at {
            Some(n) if moved && self.options["point"] != false => self.select(n as isize),
            _ => vec![],
        }
    }
    /// 左键松开；`middle` 是中键，点哪张关哪张。
    pub fn clicked(&mut self, x: f32, y: f32, middle: bool, now: f64) -> Vec<Do> {
        let Some((n, cross)) = self.board.as_ref().and_then(|board| board.at(x, y).map(|n| (n, board.cross(n).has(x, y)))) else { return vec![] };
        let crossed = cross && n == self.chosen && self.closable(n);
        self.chosen = n;
        self.typing.moved();
        if middle || crossed { self.act(Step::Close, now) } else { self.finish(true, now) }
    }
    pub fn wheeled(&mut self, by: isize) -> Vec<Do> {
        self.select(self.chosen as isize + by)
    }
    /// 选中的、能关的才有叉。
    pub fn closable(&self, n: usize) -> bool {
        n == self.chosen && self.list.get(n).is_some_and(|one| one.spot != Spot::Away)
    }

    // 写的字

    pub fn note(&self) -> String {
        if let Some((_, name)) = &self.quitting {
            return if self.chinese { format!("再按一次 Q，退出“{name}”") } else { format!("Press Q again to quit {name}") };
        }
        if !self.sorry.is_empty() {
            return self.sorry.clone();
        }
        let text = &self.typing.text;
        match (self.typing.busy(), text.is_empty(), self.list.is_empty()) {
            (true, true, _) => self.say("查找窗口：继续输入", "Find a window: keep typing"),
            (true, _, true) => if self.chinese { format!("没有匹配“{text}”的窗口") } else { format!("No window matches “{text}”") },
            (true, ..) => if self.chinese { format!("查找：{text}") } else { format!("Find: {text}") },
            _ if self.list.len() > 40 => self.say("窗口较多，输入名称查找更快　　W 关闭窗口　　Q 退出", "Lots of windows. Typing is quicker     W close     Q quit"),
            _ => self.say("输入以查找　　W 关闭窗口　　M 最小化　　H 全部最小化　　Q 退出", "Type to find     W close     M minimize     H minimize all     Q quit"),
        }
    }
    /// 标题里已经有应用名的，不再写一遍。
    pub fn under(&self, one: &Pane) -> String {
        if one.title.is_empty() || one.title.to_lowercase().contains(&one.name.to_lowercase()) { String::new() } else { one.name.clone() }
    }
}

/// `#rrggbb` 或 `#rrggbbaa`，每个 0 到 1。
pub fn color(given: &Value) -> Option<[f32; 4]> {
    let hex = given.as_str()?.strip_prefix('#').filter(|hex| hex.len() == 6 || hex.len() == 8)?;
    let n = u32::from_str_radix(hex, 16).ok()?;
    let n = if hex.len() == 6 { n << 8 | 255 } else { n };
    Some(n.to_be_bytes().map(|part| f32::from(part) / 255.0))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn pane(id: u32, pid: u32, title: &str) -> Pane {
        Pane { id, pid, app: format!("app{pid}.exe"), name: format!("应用{pid}"), title: title.into(), spot: Spot::Here, frame: Box::new(0.0, 0.0, 800.0, 600.0) }
    }
    fn four() -> Vec<Pane> {
        ["城市漫步路线", "第三章 初稿", "收件箱", "购物清单"].iter().enumerate().map(|(n, title)| pane(n as u32 + 1, n as u32 % 2 + 1, title)).collect()
    }
    const ROOM: (f32, f32) = (1440.0, 870.0);
    const TAB: Hit = Hit::Tab { back: false, same: false };
    const BACK: Hit = Hit::Tab { back: true, same: false };
    /// 按下 Tab、列好、露面。
    fn opened(panes: Vec<Pane>) -> Switch {
        let mut one = Switch { chinese: true, ..Switch::default() };
        assert_eq!(one.hit(TAB, 1, 0.0), [Do::List]);
        assert_eq!(one.arrived(panes, 1, ROOM, 0.01), []);
        assert_eq!(one.tick(true, 0.05), [], "还不露面");
        assert_eq!(one.tick(true, 0.2), [Do::Draw]);
        one
    }
    fn ids(one: &Switch) -> Vec<u32> {
        one.list.iter().map(|pane| pane.id).collect()
    }

    #[test]
    fn a_whole_round() {
        let mut one = opened(four());
        assert_eq!((ids(&one), one.chosen), (vec![1, 2, 3, 4], 1), "指着上一个用的");
        assert_eq!(one.hit(TAB, 1, 0.3), [Do::Draw]);
        assert_eq!(one.chosen, 2);
        one.hit(BACK, 1, 0.4);
        one.hit(Hit::Turn(Way::Right), 1, 0.5);
        assert_eq!(one.chosen, 2);
        assert_eq!(one.released(0.6), [Do::Hide, Do::Go(four()[2].clone())]);
        assert!(one.idle() && one.list.is_empty() && one.texts.is_empty(), "什么都不留");
        assert_eq!(one.hit(Hit::Type('a'), 1, 0.7), [], "没开着时不收");
    }
    #[test]
    fn a_quick_tap_never_flashes() {
        let mut one = Switch::default();
        one.hit(TAB, 1, 0.0);
        assert_eq!(one.released(0.02), [], "列好了再切");
        assert_eq!(one.arrived(four(), 1, ROOM, 0.03), [Do::Go(four()[1].clone())]);
        assert!(one.idle());
        // 列好以前连着按的也算；往回是最后一个
        one.hit(TAB, 1, 1.0);
        one.hit(TAB, 1, 1.01);
        one.arrived(four(), 1, ROOM, 1.02);
        assert_eq!(one.chosen, 2);
        one.cancel(1.1);
        one.hit(BACK, 1, 2.0);
        one.arrived(four(), 1, ROOM, 2.1);
        assert_eq!(one.chosen, 3);
        one.cancel(2.2);
        // 现在的应用没有窗口，第一个就是上一个用的
        one.hit(TAB, 9, 3.0);
        one.arrived(four(), 9, ROOM, 3.1);
        assert_eq!(one.chosen, 0);
        one.cancel(3.2);
        one.hit(TAB, 1, 4.0);
        assert_eq!(one.arrived(vec![], 1, ROOM, 4.1), []);
        assert!(one.idle(), "没有窗口就算了");
        // 松手的消息漏了
        let mut one = opened(four());
        assert_eq!(one.tick(false, 0.3), [Do::Hide, Do::Go(four()[1].clone())]);
    }
    #[test]
    fn typing_finds_and_remembers() {
        let mut one = opened(four());
        one.hit(Hit::Type('g'), 1, 0.3);
        assert_eq!((ids(&one).len(), one.note()), (4, "查找：g".into()));
        one.hit(Hit::Type('w'), 1, 0.4);
        assert_eq!(ids(&one), [4], "gw 是购物");
        one.hit(Hit::Type('x'), 1, 0.5);
        assert_eq!((ids(&one), one.note()), (vec![], "没有匹配“gwx”的窗口".into()));
        assert_eq!(one.hit(Hit::Turn(Way::Left), 1, 0.5), []);
        for _ in 0..3 {
            one.hit(Hit::Erase, 1, 0.6);
        }
        assert_eq!((ids(&one).len(), one.chosen), (4, 1), "删光了又全在");
        one.hit(Hit::Type('y'), 1, 0.7);
        one.hit(Hit::Esc, 1, 0.8);
        assert!(one.open && one.list.len() == 4, "Esc 先清掉打的字");
        one.hit(Hit::Type('y'), 1, 0.9);
        one.hit(Hit::Type('y'), 1, 1.0);
        one.hit(Hit::Erase, 1, 1.0);
        let picked = one.list[0].clone();
        let acts = one.released(1.1);
        assert_eq!(acts, [Do::Hide, Do::Learn(vec![["y".into(), picked.app.clone()]]), Do::Go(picked)]);
        // 上次选的排第一
        let mut one = opened(four());
        one.habits = vec![["y".into(), "app2.exe".into()]];
        one.hit(Hit::Type('y'), 1, 0.3);
        assert_eq!(one.list[0].app, "app2.exe");
        one.hit(Hit::Esc, 1, 0.4);
        assert_eq!(one.hit(Hit::Esc, 1, 0.5), [Do::Hide], "再按才取消，哪也不去");
        let mut habits = vec![];
        (0..205).for_each(|n| learn(&mut habits, &format!("w{n}"), "a"));
        learn(&mut habits, "w9", "b");
        assert_eq!((habits.len(), &habits[0][0][..], &habits[199][..]), (200, "w5", &["w9".to_owned(), "b".to_owned()][..]));
    }
    #[test]
    fn letters_that_do_things() {
        let mut one = opened(four());
        assert_eq!(one.hit(Hit::Type('w'), 1, 1.0), [Do::Draw], "先等着");
        assert_eq!(one.tick(true, 1.2), []);
        assert_eq!(one.tick(true, 1.5), [Do::Close(2), Do::Draw]);
        assert_eq!(ids(&one), [1, 3, 4]);
        assert_eq!(one.tick(true, 2.1), [Do::List], "照真的再列");
        // 它先问了要不要存，窗口还在
        one.arrived(four(), 1, ROOM, 2.2);
        assert_eq!((ids(&one), one.list[one.chosen].id), (vec![1, 2, 3, 4], 3), "指着的还是那个");
        one.hit(Hit::Type('m'), 1, 3.0);
        assert_eq!(one.hit(TAB, 1, 3.1), [Do::Minimize(3), Do::Draw], "按了别的，等着的先做");
        assert_eq!(one.hit(Hit::Type('q'), 1, 5.0), [Do::Draw]);
        assert_eq!(one.note(), "再按一次 Q，退出“应用2”");
        assert_eq!(one.hit(Hit::Type('q'), 1, 6.0), [Do::Quit(2), Do::Draw]);
        assert_eq!(ids(&one), [1, 3]);
        one.hit(Hit::Type('/'), 1, 7.0);
        one.hit(Hit::Type('w'), 1, 7.1);
        assert_eq!(one.note(), "没有匹配“w”的窗口", "按过 / 以后 W 只是字");
        // 关掉最后一个就收起来，松手不再切
        let mut one = opened(vec![pane(1, 1, "一")]);
        one.hit(Hit::Type('w'), 1, 1.0);
        assert_eq!(one.released(1.1), [Do::Close(1), Do::Hide]);
        // 别的桌面上的关不了
        let mut one = opened(vec![pane(1, 1, "一"), Pane { spot: Spot::Away, ..pane(2, 2, "二") }]);
        one.hit(Hit::Type('w'), 1, 1.0);
        assert_eq!(one.tick(true, 1.5), [Do::Draw]);
        assert!(one.note().starts_with("窗口在其他桌面") && !one.closable(1));
    }
    #[test]
    fn what_was_typed_is_told_apart() {
        let run = |keys: &[(char, f64)], known: bool| {
            let (mut typing, mut at) = (Typing::default(), 0.0);
            let steps: Vec<Step> = keys.iter().map(|(key, wait)| { at += wait; typing.add(*key, at, |_| known) }).collect();
            (steps, typing.text)
        };
        assert_eq!(run(&[('b', 0.0), ('w', 0.1), ('l', 0.1)], false).1, "bwl");
        assert_eq!(run(&[('w', 0.0), ('x', 0.2)], false).1, "wx");
        assert_eq!(run(&[('w', 0.0), ('w', 0.2)], false).0, [Step::Wait, Step::Close]);
        assert_eq!(run(&[('q', 0.0), ('q', 1.0)], false).0, [Step::Ask, Step::Quit]);
        assert_eq!(run(&[('q', 0.0), ('q', 0.2)], false).0, [Step::Ask, Step::Quit]);
        assert_eq!(run(&[('q', 0.0), ('q', 0.2)], true).1, "qq", "有 QQ 时是在找它");
        assert_eq!(run(&[('q', 0.0), ('q', 5.0)], false).0, [Step::Ask, Step::Ask]);
        assert_eq!(run(&[('/', 0.0), ('w', 1.0), ('m', 1.0)], false).1, "wm");
    }
    #[test]
    fn it_always_fits_the_screen() {
        let tier = |n, room| planned(n, room, 5).tier;
        assert_eq!([1, 12, 13, 40, 41].map(|n| tier(n, ROOM)), [Tier::Large, Tier::Large, Tier::Small, Tier::Small, Tier::List]);
        assert_eq!(tier(12, (1024.0, 640.0)), Tier::Small);
        for room in [(1024.0, 640.0), ROOM, (3440.0, 1400.0), (720.0, 1200.0)] {
            for n in 1..=160 {
                let panes: Vec<Pane> = (0..n).map(|id| pane(id, id / 3, "")).collect();
                let mut board = Board::new(&panes, room);
                assert!(board.plan.size.0 <= room.0 * 0.9 + 0.5 && board.plan.size.1 <= room.1 * 0.8 + 0.5, "{n} {room:?}");
                // 选中的总看得见，点得到
                for chosen in [0, n as usize / 2, n as usize - 1] {
                    board.reveal(chosen);
                    let cell = board.cell(chosen);
                    assert!(cell.y >= board.view().y - 0.5 && cell.bottom() <= board.view().bottom() + 0.5, "{n} {chosen} {room:?}");
                    assert_eq!(board.at(cell.x + 40.0, cell.y + cell.h / 2.0), Some(chosen));
                }
            }
        }
        let list = Board::new(&(0..60).map(|id| pane(id, id / 3, "")).collect::<Vec<_>>(), ROOM);
        assert!(list.heads.len() == 20 && list.bar().is_some() && list.picture(0).is_none() && list.preview().w > 300.0);
        assert_eq!(Box::new(0.0, 0.0, 180.0, 114.0).fit(1800.0, 900.0, 1.0), Box::new(0.0, 12.0, 180.0, 90.0));
        assert_eq!(Box::new(0.0, 0.0, 180.0, 114.0).fit(100.0, 100.0, 2.0).w, 50.0, "小窗口不放大");
    }
    #[test]
    fn arrows_really_change_rows() {
        // 0 1 2 / 3 4 5 / 6 7
        let go = |at, way| step(at, way, 3, 8);
        assert_eq!([go(1, Way::Down), go(5, Way::Down), go(7, Way::Down), go(1, Way::Up), go(2, Way::Up), go(7, Way::Right), go(0, Way::Left)], [4, 7, 1, 7, 7, 0, 7]);
        assert_eq!([step(2, Way::Down, 5, 5), step(0, Way::Up, 1, 5), step(4, Way::Down, 1, 5), step(0, Way::Up, 1, 0)], [2, 4, 0, 0]);
        let all = grouped(vec![pane(1, 7, ""), pane(2, 8, ""), pane(3, 7, ""), pane(4, 9, ""), pane(5, 8, "")]);
        assert_eq!(all.iter().map(|one| one.id).collect::<Vec<_>>(), [1, 3, 2, 5, 4]);
        let spots = |spot, id| Pane { spot, ..pane(id, 1, "") };
        assert_eq!(ordered(vec![spots(Spot::Minimized, 1), spots(Spot::Away, 2), spots(Spot::Here, 3), spots(Spot::Here, 4)]).iter().map(|one| one.id).collect::<Vec<_>>(), [3, 4, 2, 1]);
    }
    #[test]
    fn the_mouse_only_counts_when_it_moves() {
        let mut one = opened(four());
        let cell = one.board.as_ref().unwrap().cell(3);
        let (x, y) = (cell.x + 50.0, cell.y + 100.0);
        assert_eq!(one.pointed(x, y), [], "面板冒到鼠标下面，不算指");
        assert_eq!(one.pointed(x + 8.0, y), [Do::Draw]);
        assert_eq!(one.chosen, 3);
        let cross = one.board.as_ref().unwrap().cross(3);
        assert_eq!(one.clicked(cross.x + 5.0, cross.y + 5.0, false, 1.0), [Do::Close(4), Do::Draw]);
        let first = one.board.as_ref().unwrap().cell(0);
        assert_eq!(one.clicked(first.x + 60.0, first.y + 90.0, true, 1.1)[0], Do::Close(1));
        assert_eq!(one.wheeled(1), [Do::Draw]);
        let cell = one.board.as_ref().unwrap().cell(0);
        assert!(matches!(&one.clicked(cell.x + 60.0, cell.y + 90.0, false, 1.2)[..], [Do::Hide, Do::Go(_)]));
        let mut one = opened(four());
        one.set(&json!({ "point": false }));
        one.pointed(x, y);
        assert_eq!(one.pointed(x + 9.0, y), []);
    }
    #[test]
    fn only_this_app_and_giving_way() {
        let mut one = Switch::default();
        one.hit(Hit::Tab { back: false, same: true }, 2, 0.0);
        one.arrived(four(), 2, ROOM, 0.1);
        assert_eq!((ids(&one), one.chosen), (vec![2, 4], 1));
        let screens = [Box::new(0.0, 0.0, 1920.0, 1080.0), Box::new(-1280.0, 0.0, 1280.0, 1024.0)];
        assert!(fills(screens[1], &screens) && !fills(Box::new(-8.0, -8.0, 1936.0, 1056.0), &screens) && !fills(Box::new(0.0, 0.0, 800.0, 600.0), &screens));
    }
    #[test]
    fn half_hidden_pictures_are_cropped() {
        let view = Box::new(0.0, 0.0, 100.0, 100.0);
        assert_eq!(crop(Box::new(10.0, 10.0, 50.0, 40.0), view, (500.0, 400.0)), Some((Box::new(10.0, 10.0, 50.0, 40.0), Box::new(0.0, 0.0, 500.0, 400.0))));
        assert_eq!(crop(Box::new(10.0, -20.0, 50.0, 40.0), view, (500.0, 400.0)), Some((Box::new(10.0, 0.0, 50.0, 20.0), Box::new(0.0, 200.0, 500.0, 200.0))));
        assert_eq!(crop(Box::new(10.0, 120.0, 50.0, 40.0), view, (500.0, 400.0)), None);
    }
    #[test]
    fn colors_are_read() {
        assert_eq!([color(&json!("#ff0000")), color(&json!("#0000ff00"))], [Some([1.0, 0.0, 0.0, 1.0]), Some([0.0, 0.0, 1.0, 0.0])]);
        assert_eq!([color(&json!("red")), color(&json!("#fff")), color(&Value::Null), color(&json!("#zzzzzz"))], [None; 4]);
    }
}
