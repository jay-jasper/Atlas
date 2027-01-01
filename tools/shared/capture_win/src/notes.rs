//! 贴在屏幕上的图记在哪、怎么缩；色号认成颜色。

use serde::{Deserialize, Serialize};

use crate::{geo::{Point, Rect, hold, rect}, pixels::Ink};

/// 一张贴图。位置是整个桌面的像素。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    pub at: [f64; 4],
    pub alpha: f64,
    /// 什么时候关掉的，毫秒。没关是空的。
    pub closed: Option<i64>,
    /// 缩成小块时，还原以后的位置。没缩是空的。
    pub full: Option<[f64; 4]>,
}
fn of([x, y, w, h]: [f64; 4]) -> Rect {
    rect(x, y, w, h)
}
impl Note {
    pub fn new(id: String, at: Rect) -> Note {
        Note { id, at: at.list(), alpha: 1.0, closed: None, full: None }
    }
    pub fn frame(&self) -> Rect {
        of(self.at)
    }
    /// 小块挪到哪，还原就在哪。
    pub fn set(&mut self, to: Rect) {
        let (was, now) = (self.frame().mid(), to.mid());
        self.full = self.full.map(|f| of(f).shift(now.x - was.x, now.y - was.y).list());
        self.at = to.list();
    }
    /// 双击：缩成鼠标下面的一小块，再来一次还原。`block` 是小块多大，像素。
    pub fn fold(&mut self, p: Point, block: f64) {
        if let Some(open) = self.full.take() { self.at = open; return }
        let open = self.frame();
        // 小块留在原来的图里面，不会跑到屏幕外
        let inside = |p: f64, low: f64, high: f64| if high - low <= block { (low + high) / 2.0 } else { hold(p, low + block / 2.0, high - block / 2.0) };
        self.at = [inside(p.x, open.x, open.right()) - block / 2.0, inside(p.y, open.y, open.bottom()) - block / 2.0, block, block];
        self.full = Some(open.list());
    }
    /// 以 `p` 为中心缩放，鼠标下面的那一点不动。`full` 是图原来多宽多高。
    pub fn zoom(&mut self, by: f64, p: Point, full: (f64, f64)) {
        if self.full.is_some() { return }
        let b = self.frame();
        let ratio = hold(b.w * by / full.0, 0.1, 8.0);
        let real = full.0 * ratio / b.w;
        self.at = [p.x - (p.x - b.x) * real, p.y - (p.y - b.y) * real, full.0 * ratio, full.1 * ratio];
    }
}
/// 只留最近关掉的 20 张。返回不要了的编号。
pub fn forget(notes: &mut Vec<Note>) -> Vec<String> {
    let mut closed: Vec<(i64, String)> = notes.iter().filter_map(|n| Some((n.closed?, n.id.clone()))).collect();
    closed.sort_by(|a, b| b.0.cmp(&a.0));
    let gone: Vec<String> = closed.into_iter().skip(20).map(|c| c.1).collect();
    notes.retain(|n| !gone.contains(&n.id));
    gone
}
/// 文字只是一个色号：`#RGB`、`#RRGGBB`、`rgb(1, 2, 3)`。
pub fn ink_in(text: &str) -> Option<Ink> {
    let text = text.trim().to_lowercase();
    if let Some(hex) = text.strip_prefix('#') {
        let full = if hex.len() == 3 && hex.is_ascii() { hex.chars().flat_map(|c| [c, c]).collect() } else { hex.to_string() };
        return crate::pixels::ink(&format!("#{full}")).filter(|_| hex.chars().all(|c| c.is_ascii_hexdigit()));
    }
    let parts: Vec<u8> = text.strip_prefix("rgb(")?.strip_suffix(')')?.split(',').map(|p| p.trim().parse().ok()).collect::<Option<_>>()?;
    parts.try_into().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::pt;

    #[test]
    fn folds_moves_and_opens_again() {
        let mut note = Note::new("a".into(), rect(100.0, 200.0, 400.0, 300.0));
        note.fold(pt(110.0, 450.0), 60.0);
        assert_eq!(note.frame(), rect(100.0, 420.0, 60.0, 60.0), "缩在鼠标下面，不出原来的图");
        note.set(note.frame().shift(50.0, 20.0));
        let text = serde_json::to_string(&note).unwrap();
        let mut note: Note = serde_json::from_str(&text).unwrap();
        note.fold(pt(0.0, 0.0), 60.0);
        assert_eq!((note.frame(), note.full), (rect(150.0, 220.0, 400.0, 300.0), None));
        let mut thin = Note::new("b".into(), rect(-20.0, 0.0, 20.0, 500.0));
        thin.fold(pt(0.0, 0.0), 60.0);
        assert_eq!(thin.frame(), rect(-40.0, 0.0, 60.0, 60.0), "比小块还窄的图");
    }
    #[test]
    fn zooms_around_the_pointer() {
        let mut note = Note::new("a".into(), rect(100.0, 100.0, 200.0, 100.0));
        note.zoom(2.0, pt(150.0, 100.0), (200.0, 100.0));
        assert_eq!(note.frame(), rect(50.0, 100.0, 400.0, 200.0));
        note.zoom(1000.0, pt(50.0, 100.0), (200.0, 100.0));
        assert_eq!(note.frame().w, 1600.0);
    }
    #[test]
    fn keeps_twenty_closed_pins() {
        let mut all: Vec<Note> = (0..30).map(|n| Note { closed: (n > 2).then_some(n), ..Note::new(n.to_string(), Rect::default()) }).collect();
        assert_eq!(forget(&mut all).len(), 7);
        assert_eq!((all.len(), all.iter().any(|n| n.id == "9"), all.iter().any(|n| n.id == "10")), (23, false, true));
    }
    #[test]
    fn only_a_color_code_is_a_color() {
        for (text, want) in [("#FF8800", Some([255, 136, 0])), (" #f80\n", Some([255, 136, 0])), ("rgb(1, 2,3)", Some([1, 2, 3])), ("rgb(300,0,0)", None), ("#ff88", None), ("123456", None), ("看 #FF8800", None), ("#+12345", None)] {
            assert_eq!(ink_in(text), want, "{text}");
        }
    }
}
