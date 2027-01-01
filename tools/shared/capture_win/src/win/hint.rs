//! 一小条提示，浮在所有窗口上面，不收点击，也不拍进图里。

use std::{cell::RefCell, rc::Rc};

use super::{here, mouse, paint::{WHITE, sheet}, ui::{Event, Look, View, Win}};
use crate::{geo::{Point, pt, rect}, marks::measure};

struct Quiet;
impl View for Quiet {
    fn event(&mut self, _: Win, _: Event) {}
}
/// 只给看、不理人的窗口。
pub fn quiet() -> Option<Win> {
    Win::open(Rc::new(RefCell::new(Quiet)), "", rect(0.0, 0.0, 1.0, 1.0), Look { layered: true, top: true, shy: true, through: true, hidden: true, framed: false })
}
pub struct Hint {
    win: Option<Win>,
    points: f64,
}
impl Hint {
    pub fn new(points: f64) -> Hint {
        Hint { win: quiet(), points }
    }
    /// `middle` 是正中间放哪，不写就在鼠标右下边。整个桌面的像素。
    pub fn show(&self, text: &str, middle: Option<Point>) {
        let (Some(win), Some(screen)) = (self.win, here()) else { return };
        let (k, pad) = (screen.dpi, self.points * 0.75);
        let all = measure(text, self.points, true);
        let (w, h) = (all.w + pad * 2.0, all.h + pad * 1.2);
        let Ok(image) = sheet((w * k).ceil() as usize, (h * k).ceil() as usize, k, None, |on| {
            super::face::glass(on, rect(0.0, 0.0, w, h), self.points * 0.6);
            on.text(text, pt(pad, pad * 0.6), self.points, true, WHITE);
        }) else { return };
        let at = middle.map_or_else(|| mouse().shift(14.0 * k, 14.0 * k), |m| m.shift(-w * k / 2.0, -h * k / 2.0));
        win.layer(&image, at, 1.0);
        win.show();
    }
    pub fn hide(&self) {
        if let Some(win) = self.win { win.hide() }
    }
}
