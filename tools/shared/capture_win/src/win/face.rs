//! 把编辑器画出来：定住的画面、压暗、标注、放大镜、工具条。样子和 Mac 上的一样，只是图标换成系统自带的。

use std::sync::Arc;

use tool::say;

use super::paint::{BLUE, Canvas, Color, ORANGE, Sheet, WHITE, gray, solid, white};
use crate::{
    bar::{Button, Style, goal},
    bench::{BACKS, Side, What, slide_at},
    editor::{Editor, Shared},
    geo::{Point, Rect, pt, rect},
    marks::{Kind, Mark, hidden, measure},
    pixels::{Ink, Pixels, ink},
};

/// 玻璃条的底色。
pub const GLASS: Color = [0.17, 0.17, 0.18, 0.97];
pub const LINE: Color = [1.0, 1.0, 1.0, 0.14];

/// 存着的图，换了才重新交给显卡。
#[derive(Default)]
pub struct Art {
    base: Option<Sheet>,
    alone: Option<(usize, Sheet)>,
    /// 打过码的底图，只有放大镜要。
    ground: Option<(Vec<Mark>, Arc<Pixels>)>,
}
impl Art {
    fn ground(&mut self, image: &Arc<Pixels>, place: Rect, marks: &[Mark]) -> Arc<Pixels> {
        let covers: Vec<Mark> = marks.iter().filter(|m| matches!(m.kind, Kind::Hide | Kind::Mosaic)).cloned().collect();
        if covers.is_empty() || !marks.iter().any(|m| m.kind == Kind::Loupe) { return image.clone() }
        if let Some((old, made)) = &self.ground && *old == covers { return made.clone() }
        let made = Arc::new(hidden(image, place, &covers));
        self.ground = Some((covers, made.clone()));
        made
    }
}
/// `under` 是图下面垫的，编辑窗口用。
pub fn editor(on: &mut Canvas, e: &Editor, s: &Shared, art: &mut Art, fresh: bool, under: impl FnOnce(&mut Canvas), round: f64) {
    if fresh { *art = Art::default() }
    under(on);
    if art.base.is_none() { art.base = Sheet::new(on, &e.image).ok() }
    if let Some(base) = &art.base {
        let chosen = e.chosen.unwrap_or(e.place);
        let draw = |on: &Canvas| base.draw(on, e.place, !e.whole || e.scale > 1.0);
        if e.dressed { on.masked(chosen, Some(round), 1.0, || draw(on)) } else { draw(on) }
    }
    let all = rect(0.0, 0.0, e.bounds.w, e.bounds.h);
    let light = e.light();
    let dark = if e.whole { if e.cropped() && !e.dressed { 0.5 } else { 0.0 } } else { 0.38 };
    if dark > 0.0 { on.shade(all, &light.filter(|_| e.alone.is_none()).map(|l| (l, 0.0)).into_iter().collect::<Vec<_>>(), gray(0.0, dark)) }
    if let Some(light) = light {
        if e.whole && e.chosen.is_some_and(|c| c != light) {
            // 画到图外的，那几边先把加的边画出来
            let [b, g, r, a] = e.image.edge();
            on.shade(light, &[(e.place, 0.0)], if a < 128 { gray(0.5, 0.35) } else { solid([r, g, b]) });
        }
        let (image, place) = e.ground();
        if let Some(alone) = &e.alone {
            // 窗口外面是透明的，后面的画面压暗，看得出不在图里
            let id = Arc::as_ptr(alone) as usize;
            if art.alone.as_ref().is_none_or(|a| a.0 != id) { art.alone = Sheet::new(on, alone).ok().map(|s| (id, s)) }
            if let Some((_, sheet)) = &art.alone { sheet.draw(on, place, true) }
        }
        let mut marks: Vec<Mark> = e.marks.iter().chain(&e.active).cloned().collect();
        let ground = art.ground(&image, place, &marks);
        if let Some(t) = &e.typing { marks.push(t.mark.clone()) }
        // 裁进来的那块里才画
        on.within(light, |on| {
            for (small, part) in marks.iter().filter(|m| m.kind == Kind::Mosaic).filter_map(|m| m.blocks(&image, place)) { on.image(&small, part, false) }
            on.marks(&marks, &ground, place);
        });
        if let Some(t) = &e.typing { caret(on, t.caret, &t.mark) }
        if !e.whole || e.tool.is_none() {
            on.ring(light.inset(-0.5, -0.5), 0.0, 1.0, WHITE);
            if e.chosen.is_some() && e.tool.is_none() { for b in e.handles() { on.disc(b, WHITE); on.circle(b, 1.0, BLUE) } }
        }
        for b in &e.twins { on.fill(*b, [ORANGE[0], ORANGE[1], ORANGE[2], 0.3]); on.ring(*b, 0.0, 1.5, ORANGE) }
        if let Some(mark) = e.picked.and_then(|n| e.marks.get(n)) { on.dashed(mark.bounds().inset(-3.0, -3.0), 1.0, BLUE) }
        if e.size_bar.is_none() && (e.active.is_none() || e.chosen.is_none()) { pixels(on, e, light) }
    }
    for bar in [e.bar, e.size_bar, e.strip].into_iter().flatten() { glass(on, bar, 12.0) }
    for (n, b) in e.buttons.iter().enumerate() { button(on, b, e.hovered == Some(n), e.sizes.fresh) }
    if let Some(b) = e.hovered.and_then(|n| e.buttons.get(n)).filter(|b| b.live()) { tip(on, b, [e.bar, e.size_bar, e.strip].into_iter().flatten().find(|r| r.has(b.frame.mid())).unwrap_or(b.frame), all) }
    lens(on, e, s);
}
/// 光标在第几个字后面。
fn caret(on: &Canvas, at: usize, m: &Mark) {
    let before: String = m.text.chars().take(at).collect();
    let line = before.rsplit('\n').next().unwrap_or("");
    let row = before.matches('\n').count() as f64;
    let one = measure("|", m.font(), true).h * m.zoom;
    let x = m.points[0].x + measure(line, m.font(), true).w * m.zoom + 0.5;
    let y = m.points[0].y + row * one;
    on.line(pt(x, y + 2.0), pt(x, y + one - 2.0), 1.5, if m.plate { solid(m.inked()) } else { solid(m.color) });
}
/// 正在打的字，光标在窗口的哪里，点。输入法的候选框放那。
pub fn caret_at(e: &Editor) -> Option<Point> {
    let t = e.typing.as_ref()?;
    let before: String = t.mark.text.chars().take(t.caret).collect();
    let row = before.matches('\n').count() as f64;
    let one = measure("|", t.mark.font(), true).h * t.mark.zoom;
    Some(pt(t.mark.points[0].x + measure(before.rsplit('\n').next().unwrap_or(""), t.mark.font(), true).w * t.mark.zoom, t.mark.points[0].y + row * one))
}
pub fn glass(on: &Canvas, b: Rect, radius: f64) {
    on.round(b, radius, GLASS);
    on.ring(b.inset(0.5, 0.5), radius - 0.5, 1.0, LINE);
}
/// 框有多大，按像素写。
fn pixels(on: &Canvas, e: &Editor, b: Rect) {
    let (w, h) = e.dots(b);
    let text = format!("{w} × {h}");
    let all = measure(&text, 12.0, false);
    let y = if b.y - all.h - 14.0 > 0.0 { b.y - all.h - 14.0 } else { b.y + 6.0 };
    let back = rect(b.x.max(4.0), y, all.w + 14.0, all.h + 8.0);
    on.round(back, 6.0, gray(0.1, 0.85));
    on.text(&text, pt(back.x + 7.0, back.y + 4.0), 12.0, false, WHITE);
}
pub fn button(on: &Canvas, b: &Button, hovered: bool, fresh: bool) {
    let f = b.frame;
    match b.style {
        Style::Line => return on.fill(f, white(0.16)),
        Style::Words => {
            // 一句话靠左，数字居中
            if f.w > 60.0 { on.words(&b.text, f.at(), 12.0, false, Some(f.w), WHITE); } else { on.centered(&b.text, f, 11.0, false, white(0.8)) }
            return;
        }
        Style::Field => {
            on.round(f, 5.0, white(if b.on { 0.24 } else { 0.12 }));
            let all = measure(&b.text, 12.0, false);
            // 刚点进来的整个选着
            if b.on && fresh { on.fill(rect(f.mid().x - all.w / 2.0 - 1.0, f.y + 3.0, all.w + 2.0, f.h - 6.0), [BLUE[0], BLUE[1], BLUE[2], 0.7]) }
            on.centered(&b.text, f, 12.0, false, WHITE);
            if b.on && !fresh { let x = f.mid().x + all.w / 2.0 + 1.0; on.line(pt(x, f.y + 5.0), pt(x, f.bottom() - 5.0), 1.0, WHITE) }
            return;
        }
        Style::Main => {
            on.round(f, 8.0, if hovered { gray(0.88, 1.0) } else { WHITE });
            let (one, two) = (measure(&b.text, 13.0, true), measure(&b.key, 11.0, false));
            let x = f.mid().x - (one.w + 8.0 + two.w) / 2.0;
            on.text(&b.text, pt(x, f.mid().y - one.h / 2.0), 13.0, true, gray(0.0, 1.0));
            on.text(&b.key, pt(x + one.w + 8.0, f.mid().y - two.h / 2.0), 11.0, false, gray(0.0, 0.5));
            return;
        }
        Style::Dot(_) | Style::Plain => {}
    }
    if b.on { on.round(f, 6.0, white(0.24)) } else if hovered { on.round(f, 6.0, white(0.1)) }
    if let Style::Dot(color) = b.style {
        let d = rect(f.mid().x - 7.0, f.mid().y - 7.0, 14.0, 14.0);
        on.disc(d, solid(color));
        return on.circle(d, 0.8, white(0.35));
    }
    if b.text.is_empty() { return on.icon(b.icon, f.mid(), 14.0, WHITE) }
    if b.icon.is_empty() { return on.centered(&b.text, f, 11.0, b.on, WHITE) }
    let (one, two) = (measure(&b.text, 13.0, false), measure(&b.key, 11.0, false));
    on.icon(b.icon, pt(f.x + 17.0, f.mid().y), 14.0, WHITE);
    on.text(&b.text, pt(f.x + 30.0, f.mid().y - one.h / 2.0), 13.0, false, WHITE);
    on.text(&b.key, pt(f.x + 30.0 + one.w + 8.0, f.mid().y - two.h / 2.0), 11.0, false, white(0.55));
}
/// 停在按钮上时写的那句：名字，后面淡一点的是键。放在条外面，不挡别的按钮。
pub fn tip(on: &Canvas, b: &Button, bar: Rect, all: Rect) {
    if b.name.is_empty() { return }
    let key = if b.style == Style::Main { goal('c').map_or(String::new(), |_| "C  Enter".into()) } else { b.key.clone() };
    let (one, two) = (measure(&b.name, 12.0, false), measure(&key, 11.0, false));
    let wide = one.w + if key.is_empty() { 0.0 } else { two.w + 10.0 } + 18.0;
    let y = if bar.bottom() + 32.0 < all.bottom() - 4.0 { bar.bottom() + 6.0 } else { bar.y - 32.0 };
    let f = rect((b.frame.mid().x - wide / 2.0).min(all.right() - wide - 6.0).max(6.0), y, wide, 26.0);
    on.round(f, 7.0, gray(0.08, 0.94));
    on.text(&b.name, pt(f.x + 9.0, f.mid().y - one.h / 2.0), 12.0, false, WHITE);
    if !key.is_empty() { on.text(&key, pt(f.x + 19.0 + one.w, f.mid().y - two.h / 2.0), 11.0, false, white(0.65)); }
}
/// 一块说明，放在 `at` 旁边，靠边时换到另一侧。
fn label(on: &Canvas, text: &str, at: Point, swatch: Option<Color>, all: Rect) {
    let one = measure(text, 13.0, false);
    let extra = if swatch.is_some() { 22.0 } else { 0.0 };
    let mut b = rect(at.x + 16.0, at.y + 16.0, one.w + 20.0 + extra, one.h + 12.0);
    if b.right() > all.right() - 8.0 { b.x = at.x - 16.0 - b.w }
    if b.bottom() > all.bottom() - 8.0 { b.y = at.y - 16.0 - b.h }
    on.round(b, 8.0, gray(0.1, 0.92));
    if let Some(c) = swatch { on.round(rect(b.x + 10.0, b.mid().y - 7.0, 14.0, 14.0), 4.0, c) }
    on.text(text, pt(b.x + 10.0 + extra, b.y + 6.0), 13.0, false, WHITE);
}
/// 放大镜：一格一个像素，中间那格是鼠标下面的。
fn lens(on: &Canvas, e: &Editor, s: &Shared) {
    let Some(p) = e.looking.filter(|_| !e.whole) else { return };
    let all = rect(0.0, 0.0, e.bounds.w, e.bounds.h);
    let (x, y) = e.pixel(p);
    let hint = e.told.as_ref().unwrap_or(&s.hint);
    // 放在鼠标右下，靠边就换到另一侧，不挡住要看的地方
    let far = 94.0;
    let m = pt(if p.x + far + 70.0 > all.w { p.x - far } else { p.x + far }, if p.y + far + if hint.is_empty() { 104.0 } else { 138.0 } > all.h { p.y - far } else { p.y + far });
    let (cell, count) = (9.0, 15i64);
    let side = cell * count as f64;
    let b = rect(m.x - side / 2.0, m.y - side / 2.0, side, side);
    let mut dots = Pixels::filled(count as usize, count as usize, [0; 3]);
    for row in 0..count { for column in 0..count {
        let (px, py) = (x + column - count / 2, y + row - count / 2);
        if (0..e.image.w as i64).contains(&px) && (0..e.image.h as i64).contains(&py) { let at = ((row * count + column) * 4) as usize; dots.data[at..at + 4].copy_from_slice(&e.image.dot(px, py)) }
    } }
    on.masked(b, None, 1.0, || on.image(&dots, b, false));
    for (c, wide) in [(gray(0.0, 0.5), 4.0), (WHITE, 2.0)] {
        on.circle(b, wide, c);
        on.ring(rect(m.x - cell / 2.0, m.y - cell / 2.0, cell, cell), 0.0, wide / 2.0, c);
    }
    let at = pt(b.mid().x - 62.0, b.bottom() - 10.0);
    if let Some((_, name)) = s.preset.and_then(goal) { return label(on, &name, at, None, all) }
    label(on, &e.image.hex(x, y), at, Some(solid(e.image.rgb(x, y))), all);
    if e.chosen.is_none() && !e.cutting() && !hint.is_empty() { label(on, hint, at.shift(0.0, 34.0), None, all) }
}

// 编辑窗口右边那栏

pub fn side(on: &mut Canvas, side: &mut Side, marks: &[Mark], all: Rect) {
    on.fill(all, gray(0.16, 1.0));
    on.line(pt(all.x, 0.0), pt(all.x, all.h), 1.0, gray(0.08, 1.0));
    let items = side.items(marks);
    on.within(all, |on| for item in items {
        let f = item.frame.shift(all.x, 0.0);
        match item.what {
            What::Title(text) => { on.text(&text, f.at(), 13.0, true, WHITE); }
            What::Tip(text) => { on.words(&text, f.at(), 11.0, false, Some(f.w), white(0.6)); }
            What::Back(n, picked) => {
                let tile = f.inset(4.0, 4.0);
                let inks: Vec<Ink> = BACKS[n].0.unwrap_or("").split(',').filter_map(ink).collect();
                match (inks.first(), inks.last()) { (Some(a), Some(b)) => on.blend(tile, 6.0, solid(*a), solid(*b), false), _ => on.round(tile, 6.0, white(0.12)) }
                if inks.is_empty() { on.icon(match BACKS[n].0 { None => "none", Some("auto") => "dropper", _ => "grid" }, tile.mid(), 13.0, WHITE) }
                if picked { on.ring(f.inset(1.0, 1.0), 9.0, 2.0, BLUE) } else { on.ring(tile, 6.0, 1.0, white(0.2)) }
            }
            What::Slide(_, name, now) => {
                on.text(&name, pt(f.x, f.y + 4.0), 12.0, false, white(0.7));
                let (x, w) = slide_at();
                let (x, y) = (x + all.x, f.mid().y);
                on.round(rect(x, y - 2.0, w, 4.0), 2.0, white(0.2));
                on.round(rect(x, y - 2.0, w * now, 4.0), 2.0, BLUE);
                on.disc(rect(x + w * now - 7.0, y - 7.0, 14.0, 14.0), WHITE);
            }
            What::Ratio(_, name, picked) => { on.round(f, 6.0, white(if picked { 0.26 } else { 0.09 })); on.centered(&name, f, 12.0, picked, WHITE) }
            What::Note(_, number, text, typing) => {
                on.centered(&number.to_string(), rect(f.x, f.y, 20.0, f.h), 12.0, true, white(0.7));
                let b = rect(f.x + 26.0, f.y, f.w - 26.0, f.h);
                on.round(b, 6.0, white(if typing { 0.18 } else { 0.1 }));
                let one = measure(&text, 12.0, false);
                on.within(b.inset(8.0, 0.0), |on| {
                    // 写长了看最后那截
                    let x = b.x + 8.0 - if typing { (one.w + 4.0 - (b.w - 16.0)).max(0.0) } else { 0.0 };
                    if text.is_empty() && !typing { on.text(&say("输入修改说明", "What should change"), pt(x, b.y + 6.0), 12.0, false, white(0.4)); }
                    on.text(&text, pt(x, b.y + 6.0), 12.0, false, WHITE);
                    if typing { on.line(pt(x + one.w + 1.0, b.y + 6.0), pt(x + one.w + 1.0, b.bottom() - 6.0), 1.0, WHITE) }
                });
            }
            What::Give(name) => {
                on.round(f, 8.0, BLUE);
                let one = measure(&name, 13.0, true);
                on.icon("code", pt(f.mid().x - one.w / 2.0 - 6.0, f.mid().y), 13.0, WHITE);
                on.text(&name, pt(f.mid().x - one.w / 2.0 + 8.0, f.mid().y - one.h / 2.0), 13.0, true, WHITE);
            }
        }
    });
}
/// 透明的地方画成格子。
pub fn checks(on: &mut Canvas, b: Rect) {
    on.within(b, |on| {
        on.fill(b, WHITE);
        let (across, down) = ((b.w / 8.0) as i32, (b.h / 8.0) as i32);
        for y in 0..=down { for x in (y % 2..=across).step_by(2) { on.fill(rect(b.x + f64::from(x) * 8.0, b.y + f64::from(y) * 8.0, 8.0, 8.0), gray(0.86, 1.0)) } }
    });
}
