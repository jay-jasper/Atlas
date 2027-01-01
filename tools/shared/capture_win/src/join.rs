//! 把一帧帧接成长图。顶栏、底栏、侧栏、悬着的按钮不跟着滚，每接上一次就投一次票认出来，不拿它们比，长图里也只留一份。
//! 和 Mac 上 `capture/native/scroll/Join.swift`、`Auto.swift` 是同一套算法。

use std::{cell::Cell, collections::HashMap, rc::Rc};

use image::imageops::FilterType;

use crate::{geo::rect, pixels::Pixels};

/// 横向压成这么多格，纵向不动：比起来快，小字也还分得开。
const W: usize = 96;

/// 一帧，留着灰度的行，用来找重叠。
pub struct Page {
    image: Pixels,
    /// 每行 `W` 个亮度。
    rows: Vec<u8>,
    /// 和上一行差得多的格子。空白到处都一样，只有这些能拿来对。
    edges: Vec<bool>,
}
impl Page {
    fn new(image: Pixels) -> Page {
        let mut rows = Vec::with_capacity(W * image.h);
        for line in image.data.chunks_exact(image.w * 4) {
            for c in 0..W {
                let (from, to) = (c * image.w / W, ((c + 1) * image.w / W).max(c * image.w / W + 1).min(image.w));
                let sum: u32 = line[from * 4..to * 4].chunks_exact(4).map(|p| u32::from(p[0]) * 29 + u32::from(p[1]) * 150 + u32::from(p[2]) * 77).sum();
                rows.push((sum / 256 / (to - from).max(1) as u32) as u8);
            }
        }
        let edges = (0..rows.len()).map(|n| n >= W && rows[n].abs_diff(rows[n - W]) > 8).collect();
        Page { image, rows, edges }
    }
}
/// 接不上的原因：滚过头了，上一帧是一片空白，画面自己一直在变。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Why { Fast, Blank, Restless }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Match { Same, Moved(i64), Lost(Why) }

/// 从 `old` 到 `new`，内容往上走了几行。`skip` 是不跟着滚的格子，`expect` 是大概会走多少，几处一样像时用。
///
/// 只比同一个位置上变了的格子：没变的不是空白就是不动的栏，拿来比只会把分数拖低。
/// `strict` 用在隔得远的两帧，要更像才算。
fn compare(old: &Page, new: &Page, skip: &[bool], expect: i64, strict: bool) -> Match {
    let h = old.image.h;
    let (a, b) = (&old.rows, &new.rows);
    let (mut live, mut starts, mut rows) = (vec![], vec![], vec![]);
    let (mut changed, mut still, mut full, mut fresh) = (0, 0usize, 0usize, 0usize);
    for y in 0..h {
        let start = live.len();
        let (mut had, mut has) = (false, false);
        for c in (y * W..(y + 1) * W).filter(|c| !skip[*c]) {
            let moved = a[c].abs_diff(b[c]) > 6;
            changed += usize::from(moved);
            had |= old.edges[c];
            if new.edges[c] { has = true; if moved { live.push(c) } else { still += 1 } }
        }
        // 前后各有几行有东西
        full += usize::from(had);
        fresh += usize::from(has);
        if live.len() > start { rows.push(y as i64); starts.push(start) }
    }
    starts.push(live.len());
    if changed == 0 { return Match::Same }
    let resting = still as f64 / (still + live.len()).max(1) as f64;
    let step = (rows.len() / 160).max(1);
    let mut best = (-1.0, 0.0, 0i64);
    let mut shares: Vec<(i64, f64)> = vec![];
    // 至少要有八分之一重叠，不然对上了也可能是碰巧
    let most = (h * 7 / 8) as i64;
    if live.len() >= 12 {
        for by in (-most..=most).filter(|by| *by != 0) {
            let (mut good, mut count, mut lines) = (0u32, 0u32, 0);
            for n in (0..rows.len()).step_by(step) {
                if !(0..h as i64).contains(&(rows[n] + by)) { continue }
                lines += 1;
                for c in &live[starts[n]..starts[n + 1]] {
                    let from = (*c as i64 + by * W as i64) as usize;
                    if skip[from] { continue }
                    count += 1;
                    good += u32::from(b[*c].abs_diff(a[from]) <= 4);
                }
                // 已经比最好的差很多，不用算完
                if count > 300 && f64::from(good) / f64::from(count) < best.1 - 0.25 { break }
            }
            if count < 12 || lines < 6 { continue }
            let share = f64::from(good) / f64::from(count);
            shares.push((by, share));
            // 比的格子少，碰巧对上的可能就大
            let score = share - 0.5 / f64::from(count).sqrt() - 0.03 * (by - expect).abs() as f64 / h as f64;
            if score > best.0 { best = (score, share, by) }
        }
    }
    // 有动图、半透明的栏时分数会低，但仍然比别的位置高出一大截。一行行的字隔几行也有些像，光看分数会认错
    let next = shares.iter().filter(|s| (s.0 - best.2).abs() > 3).map(|s| s.1).fold(0.0, f64::max);
    if best.1 >= 0.9 || !strict && best.1 >= 0.5 && best.1 > next * 1.15 { return Match::Moved(best.2) }
    if resting >= 0.75 { return Match::Same }
    Match::Lost(if full.min(fresh) < h / 8 { Why::Blank } else { Why::Fast })
}

#[derive(Clone)]
struct Frame {
    page: Rc<Page>,
    /// 上边在长图的哪里。
    at: i64,
}
/// 不动的有多大：上下各几行，左右各几格。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Fixed {
    pub top: usize,
    pub bottom: usize,
    pub left: usize,
    pub right: usize,
}

/// 边滚边接。往回滚就接着对，不重复加。
#[derive(Default)]
pub struct Joiner {
    /// 隔三分之一屏留一帧，最后才接：滚得再慢也不会攒下几千张，两帧重叠得多，才找得到不切开东西的地方换。
    keys: Vec<Frame>,
    /// 到过最远的那一帧。
    tip: Option<Frame>,
    last: Option<Frame>,
    before: Option<Rc<Page>>,
    expect: i64,
    /// 每个格子跟着滚的、不跟着滚的各几次。
    flow: Vec<u16>,
    stay: Vec<u16>,
    skip: Vec<bool>,
    rounds: usize,
    restless: usize,
    /// 停在这里已经和留着的帧都对过了，画面没变就不再对一遍。
    tried: bool,
    /// 刚加的那一帧怎么样。
    pub seen: Option<Match>,
}
impl Joiner {
    pub fn why(&self) -> Option<Why> {
        match self.seen { Some(Match::Lost(why)) => Some(why), _ => None }
    }
    pub fn height(&self) -> usize {
        self.tip.as_ref().map_or(0, |t| t.at as usize + t.page.image.h)
    }
    /// 滚过、接上过。
    pub fn grown(&self) -> bool {
        self.tip.as_ref().is_some_and(|t| t.at > 0)
    }
    /// 加一帧，长图变长了是 `true`。
    pub fn add(&mut self, image: Pixels) -> bool {
        let page = Rc::new(Page::new(image));
        let before = self.before.replace(page.clone());
        let Some(old) = self.last.clone() else {
            let first = Frame { page: page.clone(), at: 0 };
            let cells = page.rows.len();
            (self.last, self.tip, self.keys) = (Some(first.clone()), Some(first.clone()), vec![first]);
            (self.flow, self.stay, self.skip) = (vec![0; cells], vec![0; cells], vec![false; cells]);
            self.seen = Some(Match::Same);
            return true;
        };
        if (page.image.w, page.image.h) != (old.page.image.w, old.page.image.h) { self.before = before; return false }
        let seen = compare(&old.page, &page, &self.skip, self.expect, false);
        self.seen = Some(seen);
        match seen {
            Match::Same => { (self.expect, self.restless) = (0, 0); false }
            Match::Moved(by) => {
                (self.expect, self.restless, self.tried) = (by, 0, false);
                self.vote(&old.page, &page, by);
                self.reach(Frame { page, at: old.at + by })
            }
            Match::Lost(why) => {
                // 留着上一帧，往回滚一点就能接上
                let Some(before) = before else { return false };
                if compare(&before, &page, &self.skip, 0, false) != Match::Same {
                    self.restless += 1;
                    self.tried = false;
                    if self.restless > 4 && why == Why::Fast { self.seen = Some(Match::Lost(Why::Restless)) }
                    return false;
                }
                self.restless = 0;
                if std::mem::replace(&mut self.tried, true) { return false }
                // 停下来了：一下滚回很上面的，和以前留的帧对
                for key in self.keys.clone().into_iter().rev() {
                    let by = match compare(&key.page, &page, &self.skip, 0, true) { Match::Moved(by) => by, Match::Same => 0, Match::Lost(_) => continue };
                    self.seen = Some(Match::Moved(by));
                    return self.reach(Frame { page, at: key.at + by });
                }
                false
            }
        }
    }
    fn reach(&mut self, now: Frame) -> bool {
        self.last = Some(now.clone());
        let (Some(old), Some(key)) = (&self.tip, self.keys.last()) else { return false };
        if now.at <= old.at { return false }
        if old.at > key.at && now.at - key.at > now.page.image.h as i64 / 3 { let old = old.clone(); self.keys.push(old) }
        self.tip = Some(now);
        true
    }
    /// 接上以后回头看：哪些格子照着位移走了，哪些没有。正着看一遍，再从旧的那帧看一遍，底下新露出来的几行也能认。
    fn vote(&mut self, old: &Page, new: &Page, by: i64) {
        if by.abs() <= 1 { return }
        self.rounds += 1;
        for (here, there, by) in [(new, old, by), (old, new, -by)] {
            let h = here.image.h as i64;
            for y in 0.max(-by)..h.min(h - by) {
                for c in y as usize * W..(y as usize + 1) * W {
                    let from = (c as i64 + by * W as i64) as usize;
                    if !(here.edges[c] || there.edges[from]) || self.skip[from] { continue }
                    let off = here.rows[c].abs_diff(there.rows[from]);
                    let still = here.rows[c].abs_diff(there.rows[c]) <= 6;
                    if off <= 10 { if !still { self.flow[c] = self.flow[c].saturating_add(1) } continue }
                    // 对不上也可能是来的那一格不动，不怪这一格；自己有东西又没变，才肯定是它不动
                    let fault = still && here.edges[c] || here.rows[from].abs_diff(there.rows[from]) > 6;
                    if off > 12 && fault { self.stay[c] = self.stay[c].saturating_add(1) }
                }
            }
        }
        for c in 0..self.skip.len() { self.skip[c] = u32::from(self.stay[c]) > 2 * u32::from(self.flow[c]) }
    }
    /// 上下宁可多算，多算的那几行别的帧里有。
    pub fn fixed(&self) -> Fixed {
        let Some(h) = self.last.as_ref().map(|l| l.page.image.h).filter(|_| self.grown()) else { return Fixed::default() };
        let moving: Vec<usize> = (0..W).map(|x| (0..h).map(|y| usize::from(self.flow[y * W + x])).sum()).collect();
        let most = moving.iter().copied().max().unwrap_or(0);
        let flows: Vec<bool> = moving.iter().map(|m| m * 50 > most).collect();
        // 每次都在那里的：悬着的按钮，几格就算。一整行大多不动的：可能是栏，也可能只是动图路过，要连着好几行才算
        let (mut sure, mut likely) = (vec![false; h], vec![false; h]);
        for y in 0..h {
            let (mut stays, mut goes, mut always) = (0, 0, 0);
            for c in (0..W).filter(|x| flows[*x]).map(|x| y * W + x) {
                if self.skip[c] { stays += 1; if self.stay[c] > 5 && usize::from(self.stay[c]) * 10 > self.rounds * 7 { always += 1 } } else if self.flow[c] > 0 { goes += 1 }
            }
            (sure[y], likely[y]) = (always > 1, stays > 0 && stays >= goes);
        }
        let stuck = |y: usize| sure[y] || likely[y] && likely[y.saturating_sub(6)..=(y + 6).min(h - 1)].iter().filter(|l| **l).count() > 4;
        let third = h * 35 / 100;
        let top = (0..third).rev().find(|y| stuck(*y)).map_or(0, |y| (y + 9).min(third));
        let bottom = (0..third).rev().find(|y| stuck(h - 1 - y)).map_or(0, |y| (y + 9).min(third));
        // 侧栏：靠边的几格里有东西，却从来没动过
        let still: Vec<bool> = (0..W).map(|x| !flows[x] && (top..h - bottom).map(|y| usize::from(self.stay[y * W + x])).sum::<usize>() > 3 + moving[x] * 8).collect();
        // 字的边可能只占了下一格的一点点，那一格没在滚就也算上
        let side = |at: &dyn Fn(usize) -> usize| {
            let quiet = (0..W * 45 / 100).take_while(|n| !flows[at(*n)]).count();
            (0..quiet).rev().find(|n| still[at(*n)]).map_or(0, |n| (n + 2).min(quiet))
        };
        Fixed { top, bottom, left: side(&|x| x), right: side(&|x| W - 1 - x) }
    }
    /// 两帧在哪一行换：重叠的地方里最像的那一行，靠近中间。动图、录像就不会被切成两半。
    fn seam(a: &Frame, b: &Frame, f: Fixed) -> i64 {
        let h = a.page.image.h as i64;
        let (low, high) = (b.at + f.top as i64, a.at + h - f.bottom as i64);
        if high - low <= 8 { return ((b.at + a.at + h) / 2).max(b.at).min(a.at + h) }
        let off: Vec<u32> = (low..high).map(|y| {
            let (one, two) = ((y - a.at) as usize * W, (y - b.at) as usize * W);
            (f.left..W - f.right).map(|x| u32::from(a.page.rows[one + x].abs_diff(b.page.rows[two + x]))).sum()
        }).collect();
        let cost = |n: usize| f64::from(off[n.saturating_sub(3)..=(n + 3).min(off.len() - 1)].iter().sum::<u32>()) + n.abs_diff(off.len() / 2) as f64 * 0.2;
        low + (0..off.len()).min_by(|a, b| cost(*a).total_cmp(&cost(*b))).unwrap_or(0) as i64
    }
    /// 接好的长图。
    pub fn image(&self) -> Option<Pixels> {
        let (first, tip) = (self.keys.first()?, self.tip.as_ref()?);
        let mut all = self.keys.clone();
        if tip.at > self.keys.last()?.at { all.push(tip.clone()) }
        let (f, w, tall, height) = (self.fixed(), first.page.image.w, first.page.image.h, self.height());
        let mut out = Pixels::new(w, height);
        let mut from = 0i64;
        for (n, one) in all.iter().enumerate() {
            let to = all.get(n + 1).map_or(height as i64, |next| from.max(Joiner::seam(one, next, f)));
            let (a, b) = ((from - one.at) as usize * w * 4, (to - one.at) as usize * w * 4);
            out.data[from as usize * w * 4..to as usize * w * 4].copy_from_slice(&one.page.image.data[a..b]);
            from = to;
        }
        if all.len() < 2 { return Some(out) }
        // 侧栏只留第一屏的，下面接着它的底色
        for (x, wide) in [(0, f.left), (W - f.right, f.right)].into_iter().filter(|s| s.1 > 0) {
            let (x0, x1) = (x * w / W, (x + wide) * w / W);
            let Some(part) = first.page.image.crop(rect(x0 as f64, 0.0, (x1 - x0) as f64, (tall - f.bottom) as f64)) else { continue };
            let [b, g, r, _] = common(&part);
            out.fill(rect(x0 as f64, part.h as f64, (x1 - x0) as f64, (height - part.h) as f64), [r, g, b]);
            for y in 0..part.h { let to = (y * w + x0) * 4; out.data[to..to + part.w * 4].copy_from_slice(&part.data[y * part.w * 4..(y + 1) * part.w * 4]) }
        }
        Some(out)
    }
}
/// 用得最多的颜色，就是底色。
fn common(image: &Pixels) -> [u8; 4] {
    let small = image.resized(image.w.min(60), image.h.min(200), FilterType::Nearest);
    let mut counts: HashMap<[u8; 4], usize> = HashMap::new();
    for dot in small.data.chunks_exact(4) { *counts.entry([dot[0], dot[1], dot[2], 255]).or_default() += 1 }
    counts.into_iter().max_by_key(|(dot, n)| (*n, *dot)).map_or([255; 4], |c| c.0)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum End { Bottom, Stuck, Lost(Why) }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Do { Wait, Scroll(i64), Stop(End) }
/// 自动滚动：滚一点，等画面停稳，再滚一点。到底了、接不上了自己停。这里只拿主意。
pub struct Auto {
    /// 一次滚多少，像素。
    step: i64,
    looks: usize,
    moving: bool,
    tries: usize,
    /// 一次都没滚动过，说明这里不能滚。
    ever: bool,
    started: bool,
    /// 一共退回去几次。不清零，不然会在同一处来回滚。
    backs: usize,
}
impl Auto {
    pub fn new(height: i64) -> Auto {
        Auto { step: (height * 2 / 5).max(40), looks: 0, moving: false, tries: 0, ever: false, started: false, backs: 0 }
    }
    /// 每看一眼问一次。
    pub fn next(&mut self, seen: Match) -> Do {
        if !std::mem::replace(&mut self.started, true) { return Do::Scroll(self.step) }
        self.looks += 1;
        match seen {
            Match::Moved(_) => { (self.looks, self.moving, self.ever, self.tries) = (0, true, true, 0); Do::Wait }
            Match::Same if self.moving => { (self.looks, self.moving) = (0, false); Do::Scroll(self.step) }
            Match::Same => {
                // 有的页面到底才接着载入，多等一会儿再试一次
                if self.looks < if self.tries == 0 { 5 } else { 8 } { return Do::Wait }
                if self.tries > 0 { return Do::Stop(if self.ever { End::Bottom } else { End::Stuck }) }
                (self.looks, self.tries) = (0, 1);
                Do::Scroll(self.step)
            }
            Match::Lost(why) => {
                if self.looks < 4 { return Do::Wait }
                if self.backs > 5 { return Do::Stop(End::Lost(why)) }
                // 往回退一点，接上以后每次少滚些
                let back = self.step;
                (self.looks, self.backs, self.step) = (0, self.backs + 1, (back / 2).max(40));
                Do::Scroll(-back / 2)
            }
        }
    }
}
/// 滚轮只能一格一格滚，一格多少行由用户定。攒够了才发，差的留到下次；`rest` 是还差多少。
pub fn notches(want: i64, rest: &Cell<i64>, one: i64) -> i64 {
    let all = want + rest.get();
    let n = (all as f64 / one.max(1) as f64).round() as i64;
    rest.set(all - n * one.max(1));
    n
}

#[cfg(test)]
#[path = "join_tests.rs"]
mod tests;
