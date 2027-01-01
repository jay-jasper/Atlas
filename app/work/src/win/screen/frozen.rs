//! 把每块屏幕定住，盖一层，让用户在上面量距离、取颜色、框一块。截的图只在这里，工具只拿到结果。

use std::{sync::atomic::AtomicU64, time::Duration};

use serde_json::{Value, json};
use windows::Win32::{
    Foundation::HWND,
    Graphics::{Direct2D::ID2D1Bitmap, Gdi::*},
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::{IDC_CROSS, SetCursorPos}},
};

use super::{desk::*, ink::*};
use crate::{
    Done, Trouble, Work, held,
    win::screen_rules::{Area, area, at, keys::SHIFT, prompt::Spot, shot::{Measured, Shot, hex, p3, sized, written}},
};

/// 一块屏幕现在的样子。HDR 的屏幕上，系统给的是换算成普通范围的颜色。
pub fn grab(r: Area) -> Result<Shot, Trouble> {
    let (w, h) = (r.w as i32, r.h as i32);
    let trouble = || Trouble("failed:capture".into());
    if w <= 0 || h <= 0 {
        return Err(trouble());
    }
    let mut dots = vec![0u32; w as usize * h as usize];
    // 高度写成负的，第一行就是最上面那行
    let mut about = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
    // SAFETY: 缓冲区的大小和写给系统的一致；拿到的句柄都在返回前放掉
    let read = unsafe {
        let from = GetDC(None);
        let to = CreateCompatibleDC(Some(from));
        let sheet = CreateCompatibleBitmap(from, w, h);
        let before = SelectObject(to, sheet.into());
        let copied = BitBlt(to, 0, 0, w, h, Some(from), r.x as i32, r.y as i32, SRCCOPY | CAPTUREBLT).is_ok();
        SelectObject(to, before);
        let read = if copied { GetDIBits(to, sheet, 0, h as u32, Some(dots.as_mut_ptr().cast()), &mut about, DIB_RGB_COLORS) } else { 0 };
        _ = DeleteObject(sheet.into());
        _ = DeleteDC(to);
        ReleaseDC(None, from);
        read
    };
    if read == h { Ok(Shot { width: w as usize, height: h as usize, dots }) } else { Err(trouble()) }
}

/// 定住的一块。
pub struct Cover {
    pub pane: Pane,
    pub screen: Spot,
    pub shot: Shot,
    /// 载进显卡的图，和是第几次载的。
    image: Option<(u32, ID2D1Bitmap)>,
}
impl Cover {
    pub fn all() -> Result<Vec<Cover>, Trouble> {
        let ink = Ink::new()?;
        // 先全拍好再盖，不然后拍的会拍到先盖的
        let shots = screens().into_iter().map(|screen| Ok((screen, grab(screen.all)?))).collect::<Result<Vec<_>, Trouble>>()?;
        shots.into_iter().map(|(screen, shot)| {
            let window = Window::open(How { keys: true, solid: true, ..How::default() }, "")?;
            window.point(IDC_CROSS);
            let mut pane = Pane::new(window, &ink, true);
            pane.place(screen.all, screen.scale);
            Ok(Cover { pane, screen, shot, image: None })
        }).collect()
    }
    /// 先画定住的画面，再画 `draw`。
    pub fn draw(&mut self, base: impl FnOnce(&Pen, &ID2D1Bitmap), draw: impl FnOnce(&Pen, &Shot)) {
        let Cover { pane, shot, image, .. } = self;
        // 显卡重来过，图要重新载；第几次要等开始画才知道，所以在里面看
        let round = pane.round + u32::from(pane.stale());
        pane.draw(None, |pen| {
            if image.as_ref().is_none_or(|(old, _)| *old != round) {
                *image = pen.load(&shot.dots, shot.width, shot.height).map(|made| (round, made));
            }
            if let Some((_, image)) = image {
                base(pen, image);
            }
            draw(pen, shot);
        });
    }
}

/// 用户弄完了：`Some(None)` 是不要了，`Some(Some(…))` 是给出了结果。
type Flow<T> = Option<Option<T>>;
type Dot = (i64, i64);
/// 定住以后在上面做什么。`n` 是第几块屏，位置都是那块屏上的像素。
trait Look {
    type Out;
    fn draw(&self, pen: &Pen, n: usize, cover: (&Shot, f64), mouse: Option<Dot>);
    fn down(&mut self, _: usize, _: Dot) {}
    fn drag(&mut self, _: usize, _: Dot) {}
    fn up(&mut self, n: usize, shot: &Shot, p: Dot, double: bool) -> Flow<Self::Out>;
    /// 按了回车或空格。
    fn choose(&mut self, n: usize, shot: &Shot, p: Dot) -> Flow<Self::Out>;
    fn typed(&mut self, _: char) {}
    fn wheel(&mut self, _: f64) {}
    /// 按了 Esc。
    fn quit(&mut self) -> Flow<Self::Out> {
        Some(None)
    }
}
/// 屏幕只有一个，再来一次就把上一次收掉。
fn over<L: Look>(data: &Value, work: &Work, look: &mut L) -> Result<Option<L::Out>, Trouble> {
    static ONE: AtomicU64 = AtomicU64::new(0);
    let turn = Turn::take(&ONE);
    let _stage = Stage::open(data);
    let mut all = Cover::all()?;
    let find = |all: &[Cover], window: HWND| all.iter().position(|one| one.pane.window.0 == window);
    let first = all.iter().position(|one| one.screen.all.contains(mouse())).unwrap_or(0);
    let start = mouse();
    let mut here: Option<(usize, Dot)> = all.get(first).map(|one| (first, ((start.x - one.screen.all.x) as i64, (start.y - one.screen.all.y) as i64)));
    let (mut dirty, mut pressing, mut double) = (true, false, false);
    let mut keys: Option<Keys> = None;
    let done = loop {
        if work.stopped() || turn.lost() {
            break None;
        }
        if std::mem::take(&mut dirty) {
            for (n, one) in all.iter_mut().enumerate() {
                let (scale, mouse) = (one.pane.scale, here.filter(|(on, _)| *on == n).map(|(_, p)| p));
                one.draw(|pen, image| pen.picture(image, pen.room, false), |pen, shot| look.draw(pen, n, (shot, scale), mouse));
            }
            // 露出来以后才拿得到键盘
            keys = keys.or_else(|| all.get(first).map(|one| Keys::take(one.pane.window.0)));
        }
        let mut flow = None;
        for (window, said) in pump(IDLE) {
            let Some(n) = find(&all, window) else { continue };
            let dot = |p: crate::win::screen_rules::At| ((p.x as i64).clamp(0, all[n].shot.width as i64 - 1), (p.y as i64).clamp(0, all[n].shot.height as i64 - 1));
            dirty = true;
            flow = match said {
                Said::Move(p) => {
                    here = Some((n, dot(p)));
                    if pressing {
                        look.drag(n, dot(p));
                    }
                    None
                }
                Said::Leave => {
                    here = here.filter(|(on, _)| *on != n);
                    None
                }
                Said::Down { p, right: false, double: twice } => {
                    (pressing, double) = (true, twice);
                    look.down(n, dot(p));
                    None
                }
                Said::Up { p, right: false } if std::mem::take(&mut pressing) => look.up(n, &all[n].shot, dot(p), double),
                Said::Wheel(by) => {
                    look.wheel(by);
                    None
                }
                Said::Key { code, held } => {
                    let step = if held & SHIFT != 0 { 10 } else { 1 };
                    let nudge = |x: i64, y: i64| if let Some((on, p)) = here {
                        let from = all[on].screen.all;
                        // SAFETY: 只挪指针；挪了系统会再发一次移动
                        _ = unsafe { SetCursorPos(from.x as i32 + (p.0 + x) as i32, from.y as i32 + (p.1 + y) as i32) };
                    };
                    match VIRTUAL_KEY(code) {
                        VK_ESCAPE => look.quit(),
                        VK_RETURN | VK_SPACE => here.and_then(|(on, p)| look.choose(on, &all[on].shot, p)),
                        VK_LEFT => { nudge(-step, 0); None }
                        VK_RIGHT => { nudge(step, 0); None }
                        VK_UP => { nudge(0, -step); None }
                        VK_DOWN => { nudge(0, step); None }
                        _ => None,
                    }
                }
                Said::Char(c) => {
                    look.typed(c);
                    None
                }
                // 屏幕变了，定住的画面对不上了
                Said::Close | Said::Screens => Some(None),
                _ => None,
            };
            if flow.is_some() {
                break;
            }
        }
        if let Some(done) = flow {
            break done;
        }
    };
    drop(keys);
    drop(all);
    Ok(done)
}

// MARK: 量一量

struct Ruler {
    /// 按点还是按像素。
    points: bool,
    /// 颜色差多少以内算一样，滚轮调。
    slack: i32,
    /// 留在屏幕上的，照先后：在第几块屏、量的、那块屏的缩放。
    kept: Vec<(usize, Measured, f64)>,
    from: Option<(usize, Dot)>,
    drawn: Option<(usize, Area)>,
    scales: Vec<f64>,
    /// 触摸板一次走很小一步，攒够了才动一格。
    rolled: f64,
}
impl Ruler {
    fn gap(&self, shot: &Shot, p: Dot) -> Measured {
        Measured { area: shot.gap(p.0, p.1, self.slack), point: Some(p) }
    }
    fn keep(&mut self, n: usize, one: Measured) {
        self.kept.push((n, one, self.scales.get(n).copied().unwrap_or(1.0)));
    }
    fn answer(&self) -> Value {
        let sizes: Vec<_> = self.kept.iter().map(|(_, one, scale)| sized(one.area, *scale, self.points)).map(|(w, h)| json!({ "width": w, "height": h })).collect();
        json!({ "unit": if self.points { "points" } else { "pixels" }, "sizes": sizes })
    }
    /// 留着的是蓝的，正在量的是红的。
    fn paint(&self, pen: &Pen, one: &Measured, s: f64, color: u32) {
        let r = area(one.area.x / s, one.area.y / s, one.area.w / s, one.area.h / s);
        let Some(p) = place(one, s) else {
            pen.fill(r, rgb(color, 0.12));
            return pen.edge(r.inset(-0.5, -0.5), 0.0, 1.0, rgb(color, 1.0));
        };
        let line = |a, b| [(3.0, white(0.8)), (1.0, rgb(color, 1.0))].into_iter().for_each(|(width, color)| pen.line(a, b, width, color));
        line(at(r.x, p.y), at(r.right(), p.y));
        line(at(p.x, r.y), at(p.x, r.bottom()));
        [r.x, r.right()].into_iter().for_each(|x| line(at(x, p.y - 5.0), at(x, p.y + 5.0)));
        [r.y, r.bottom()].into_iter().for_each(|y| line(at(p.x - 5.0, y), at(p.x + 5.0, y)));
    }
    fn write(&self, pen: &Pen, one: &Measured, s: f64, number: Option<usize>) {
        let unit = if self.points { words("点", "pt") } else { words("像素", "px") };
        let text = format!("{}{} {unit}", number.map(|n| format!("{n}   ")).unwrap_or_default(), written(sized(one.area, s, self.points)));
        pen.note(&text, place(one, s).unwrap_or(at(one.area.right() / s - 8.0, one.area.bottom() / s - 8.0)), None);
    }
    /// 底下一条说明，鼠标过来就让到上面去。
    fn help(&self, pen: &Pen, y: f64) {
        let level = format!("{} {}", words("灵敏", "sensitivity"), 60 - self.slack);
        let mut keys = vec![(words("点", "Click"), words("保留此段", "keep it")), (words("拖", "Drag"), words("测量区域", "an area")), (words("滚轮", "Scroll"), &level), ("P", words("切换单位", "units"))];
        keys.extend(if self.kept.is_empty() { vec![("Enter", words("复制", "copy")), ("Esc", words("退出", "quit"))] } else {
            vec![("Backspace", words("移除上一段", "remove last")), ("Esc", words("全部清除", "clear all")), (words("双击或 Enter", "Double-click or Enter"), words("复制并收起", "copy and close"))]
        });
        let sizes: Vec<_> = keys.iter().map(|(key, what)| (pen.ink.measure(key, 12.0, 600).0, pen.ink.measure(what, 12.0, 400).0)).collect();
        let wide: f64 = sizes.iter().map(|(a, b)| a + 7.0 + b).sum::<f64>() + 22.0 * (keys.len() - 1) as f64;
        let mut bar = area((pen.room.w - wide) / 2.0 - 18.0, pen.room.h - 74.0, wide + 36.0, 34.0);
        if y > bar.y - 60.0 {
            bar.y = 48.0;
        }
        pen.round(bar, 17.0, plate());
        let mut x = bar.x + 18.0;
        for ((key, what), (a, b)) in keys.iter().zip(sizes) {
            pen.text(key, 12.0, 600, white(1.0), area(x, bar.y, a + 2.0, bar.h), Side::Left);
            pen.text(what, 12.0, 400, white(0.72), area(x + a + 7.0, bar.y, b + 2.0, bar.h), Side::Left);
            x += a + 7.0 + b + 22.0;
        }
    }
}
fn place(one: &Measured, s: f64) -> Option<crate::win::screen_rules::At> {
    one.point.map(|(x, y)| at((x as f64 + 0.5) / s, (y as f64 + 0.5) / s))
}
impl Look for Ruler {
    type Out = Value;
    fn draw(&self, pen: &Pen, n: usize, (shot, s): (&Shot, f64), mouse: Option<Dot>) {
        let mine = || self.kept.iter().enumerate().filter(|(_, (on, ..))| *on == n);
        mine().for_each(|(_, (_, one, _))| self.paint(pen, one, s, 0x007AFF));
        // 刚留下的那一段还指着，不在上面再叠一份
        let near = |p: Dot| self.kept.last().filter(|(on, ..)| *on == n).and_then(|(_, one, _)| one.point).is_some_and(|last| ((last.0 - p.0) as f64).hypot((last.1 - p.1) as f64) < 8.0 * s);
        let live = mouse.and_then(|p| match self.drawn {
            Some((on, r)) if on == n => Some(Measured { area: r, point: None }),
            _ => (!near(p)).then(|| self.gap(shot, p)),
        });
        live.iter().for_each(|one| self.paint(pen, one, s, 0xFF3B30));
        mine().for_each(|(k, (_, one, _))| self.write(pen, one, s, (self.kept.len() > 1).then_some(k + 1)));
        live.iter().for_each(|one| self.write(pen, one, s, None));
        mouse.iter().for_each(|p| self.help(pen, p.1 as f64 / s));
    }
    fn down(&mut self, n: usize, p: Dot) {
        (self.from, self.drawn) = (Some((n, p)), None);
    }
    fn drag(&mut self, n: usize, p: Dot) {
        if let Some((_, from)) = self.from.filter(|(on, _)| *on == n) {
            let r = Area::between(at(from.0 as f64, from.1 as f64), at(p.0 as f64, p.1 as f64));
            self.drawn = Some((n, area(r.x, r.y, r.w + 1.0, r.h + 1.0)));
        }
    }
    /// 框完自动贴紧里面的东西；没拖动就是点了一下。两样都留在屏幕上。
    fn up(&mut self, n: usize, shot: &Shot, p: Dot, double: bool) -> Flow<Value> {
        self.from.take()?;
        if let Some((_, r)) = self.drawn.take().filter(|(_, r)| r.w > 4.0 || r.h > 4.0) {
            self.keep(n, Measured { area: shot.shrink(r, self.slack), point: None });
            return None;
        }
        // 双击的第一下已经留好了
        if double && !self.kept.is_empty() {
            return Some(Some(self.answer()));
        }
        let one = self.gap(shot, p);
        self.keep(n, one);
        None
    }
    /// 回车：复制留着的；还没留过，就是现在指着的这一段。
    fn choose(&mut self, n: usize, shot: &Shot, p: Dot) -> Flow<Value> {
        if self.kept.is_empty() {
            let one = self.gap(shot, p);
            self.keep(n, one);
        }
        Some(Some(self.answer()))
    }
    fn typed(&mut self, c: char) {
        match c {
            'p' | 'P' => self.points = !self.points,
            '\u{8}' => _ = self.kept.pop(),
            _ => {}
        }
    }
    fn wheel(&mut self, by: f64) {
        self.rolled += by;
        let steps = self.rolled.trunc();
        self.rolled -= steps;
        self.slack = (self.slack + steps as i32).clamp(0, 60);
    }
    /// 先一下全清掉，再按才退出。
    fn quit(&mut self) -> Flow<Value> {
        if self.from.take().is_some() {
            self.drawn = None;
        } else if self.kept.is_empty() {
            return Some(None);
        }
        self.kept.clear();
        None
    }
}
pub fn measure(data: &Value, work: &Work) -> Done {
    let scales = {
        let _stage = Stage::open(data);
        screens().iter().map(|one| one.scale).collect()
    };
    let mut ruler = Ruler { points: data["unit"] != "pixels", slack: 6, kept: vec![], from: None, drawn: None, scales, rolled: 0.0 };
    Ok(over(data, work, &mut ruler)?.unwrap_or_default())
}

// MARK: 取色

struct Picker;
impl Look for Picker {
    type Out = u32;
    fn draw(&self, pen: &Pen, _: usize, (shot, s): (&Shot, f64), mouse: Option<Dot>) {
        let Some((x, y)) = mouse else { return };
        let (cell, count) = (9.0, 15i64);
        let (side, middle) = (cell * count as f64, at((x as f64 + 0.5) / s, (y as f64 + 0.5) / s));
        let r = area(middle.x - side / 2.0, middle.y - side / 2.0, side, side);
        // 一格一个像素；圆外面的不画
        for (row, column) in (0..count * count).map(|n| (n / count, n % count)) {
            let (dx, dy) = ((column - count / 2) as f64, (row - count / 2) as f64);
            if dx.hypot(dy) > count as f64 / 2.0 - 0.2 {
                continue;
            }
            let (px, py) = (x + column - count / 2, y + row - count / 2);
            pen.fill(area(r.x + column as f64 * cell, r.y + row as f64 * cell, cell, cell), rgb(if shot.holds(px, py) { shot.dot(px, py) } else { 0 }, 1.0));
        }
        for (width, color) in [(4.0, black(0.5)), (2.0, white(1.0))] {
            pen.oval(r, width, color);
            pen.edge(area(middle.x - cell / 2.0, middle.y - cell / 2.0, cell, cell), 0.0, width / 2.0, color);
        }
        let color = shot.dot(x, y);
        pen.note(&hex(color), at(r.right() - 12.0, r.bottom() - 12.0), Some(color));
    }
    fn up(&mut self, n: usize, shot: &Shot, p: Dot, _: bool) -> Flow<u32> {
        self.choose(n, shot, p)
    }
    fn choose(&mut self, _: usize, shot: &Shot, p: Dot) -> Flow<u32> {
        Some(Some(shot.dot(p.0, p.1)))
    }
}
pub fn color(data: &Value, work: &Work) -> Done {
    Ok(over(data, work, &mut Picker)?.map_or(Value::Null, |dot| json!(p3(dot))))
}

// MARK: 框一块

#[derive(Default)]
struct Frame {
    from: Option<(usize, Dot)>,
    to: Dot,
}
impl Frame {
    fn area(&self, n: usize) -> Option<Area> {
        let (_, from) = self.from.filter(|(on, _)| *on == n)?;
        let r = Area::between(at(from.0 as f64, from.1 as f64), at(self.to.0 as f64, self.to.1 as f64));
        (r.w >= 2.0 && r.h >= 2.0).then(|| area(r.x, r.y, r.w + 1.0, r.h + 1.0))
    }
}
impl Look for Frame {
    type Out = (u32, u32, Vec<u8>);
    fn draw(&self, pen: &Pen, n: usize, (_, s): (&Shot, f64), mouse: Option<Dot>) {
        let Some(r) = self.area(n) else {
            pen.fill(pen.room, black(0.25));
            if let Some((x, y)) = mouse {
                pen.note(words("拖动以选择区域，按 Esc 取消", "Drag to select an area. Esc cancels"), at(x as f64 / s, y as f64 / s), None);
            }
            return;
        };
        let shown = area(r.x / s, r.y / s, r.w / s, r.h / s);
        pen.shade(pen.room, Hole::Box(shown), black(0.35));
        pen.edge(shown.inset(-0.5, -0.5), 0.0, 1.0, white(1.0));
        pen.note(&written((r.w, r.h)), at(self.to.0 as f64 / s, self.to.1 as f64 / s), None);
    }
    fn down(&mut self, n: usize, p: Dot) {
        (self.from, self.to) = (Some((n, p)), p);
    }
    fn drag(&mut self, _: usize, p: Dot) {
        self.to = p;
    }
    /// 没拖动的不算，接着框。
    fn up(&mut self, n: usize, shot: &Shot, p: Dot, _: bool) -> Flow<Self::Out> {
        self.to = p;
        let r = self.area(n);
        self.from = None;
        r.map(|r| Some(shot.cut(r)))
    }
    fn choose(&mut self, _: usize, _: &Shot, _: Dot) -> Flow<Self::Out> {
        None
    }
}
pub fn pick(data: &Value, work: &Work) -> Done {
    // 等 Atlas 的面板收干净，不然会拍进去
    std::thread::sleep(Duration::from_millis(120));
    let Some((width, height, bytes)) = over(data, work, &mut Frame::default())? else { return Ok(json!(null)) };
    let path = held::fresh(data, "png")?;
    image::save_buffer(&path, &bytes, width, height, image::ColorType::Rgb8).map_err(|error| Trouble(format!("failed:{error}")))?;
    Ok(json!({ "path": path, "kind": "image", "size": path.metadata()?.len(), "width": width, "height": height }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 白底上一块 4×2 的黑，左上角在 3,2。
    fn shot() -> Shot {
        Shot { width: 10, height: 8, dots: (0..80).map(|n| if (3..7).contains(&(n % 10)) && (2..4).contains(&(n / 10)) { 0 } else { 0xFF_FFFF }).collect() }
    }
    fn ruler() -> Ruler {
        Ruler { points: true, slack: 6, kept: vec![], from: None, drawn: None, scales: vec![2.0], rolled: 0.0 }
    }

    #[test]
    fn clicks_and_boxes_are_kept_until_the_user_is_done() {
        let mut one = ruler();
        one.down(0, (1, 2));
        assert!(one.up(0, &shot(), (1, 2), false).is_none());
        one.down(0, (1, 0));
        one.drag(0, (8, 6));
        assert!(one.up(0, &shot(), (8, 6), false).is_none());
        assert_eq!(one.choose(0, &shot(), (0, 0)), Some(Some(json!({ "unit": "points", "sizes": [{ "width": 1.5, "height": 4.0 }, { "width": 2.0, "height": 1.0 }] }))));
        one.typed('p');
        one.typed('\u{8}');
        assert_eq!(one.answer(), json!({ "unit": "pixels", "sizes": [{ "width": 3.0, "height": 8.0 }] }));
    }
    #[test]
    fn escape_clears_first_and_quits_next() {
        let mut one = ruler();
        one.choose(0, &shot(), (1, 2));
        assert_eq!(one.quit(), None);
        assert!(one.kept.is_empty());
        assert_eq!(one.quit(), Some(None));
    }
    #[test]
    fn small_scrolls_add_up() {
        let mut one = ruler();
        (0..3).for_each(|_| one.wheel(0.25));
        assert_eq!(one.slack, 6);
        one.wheel(0.25);
        assert_eq!(one.slack, 7);
        one.wheel(-99.0);
        assert_eq!(one.slack, 0);
    }
    #[test]
    fn a_dragged_area_is_cut_out_and_a_click_is_not() {
        let mut one = Frame::default();
        one.down(0, (3, 2));
        assert!(one.up(0, &shot(), (3, 2), false).is_none());
        one.down(0, (6, 3));
        one.drag(0, (3, 2));
        let (w, h, bytes) = one.up(0, &shot(), (2, 1), false).unwrap().unwrap();
        assert_eq!((w, h, bytes.len()), (5, 3, 45));
    }
}
