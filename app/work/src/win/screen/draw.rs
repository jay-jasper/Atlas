//! 在屏幕上画，或者定住屏幕放大了画。画完按 Esc 收起，什么都不存。

use std::sync::atomic::AtomicU64;

use serde_json::{Value, json};
use windows::Win32::{
    Foundation::HWND,
    Graphics::Direct2D::{Common::*, ID2D1GeometrySink},
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::{IDC_CROSS, IDC_IBEAM}},
};
use windows_numerics::Vector2;

use super::{desk::*, frozen::Cover, hint::Hint, ink::*};
use crate::{
    Done, Trouble, Work,
    win::screen_rules::{Area, At, area, at, draw::*, keys::{ALT, CTRL, SHIFT, WIN}, prompt::Spot},
};

/// 一块屏幕上的画板。定住的有图，能放大；直接画的是透明的一层。
enum Sheet {
    Clear(Pane),
    Frozen(Cover),
}
struct Board {
    sheet: Sheet,
    marks: Marks,
    view: View,
}
impl Board {
    fn pane(&self) -> &Pane {
        match &self.sheet {
            Sheet::Clear(pane) => pane,
            Sheet::Frozen(cover) => &cover.pane,
        }
    }
    fn frozen(&self) -> bool {
        matches!(self.sheet, Sheet::Frozen(_))
    }
    /// `now` 是正在画的一笔，`typing` 是正在打字。`dirty` 是只有这一块变了。
    fn draw(&mut self, now: Option<&Mark>, typing: bool, dirty: Option<Area>) {
        let Board { sheet, marks, view } = self;
        let all = |pen: &Pen| pen.turned(view.zoom, view.x, view.y, false, || {
            marks.all.iter().for_each(|one| paint(pen, one, false));
            now.iter().for_each(|one| paint(pen, one, typing));
        });
        match sheet {
            Sheet::Clear(pane) => pane.draw(dirty, |pen| {
                // 全透明的地方点不到，留一点点
                pen.fill(pen.room, black(1.0 / 255.0));
                all(pen);
            }),
            Sheet::Frozen(cover) => cover.draw(|pen, image| pen.turned(view.zoom, view.x, view.y, false, || pen.picture(image, pen.room, true)), |pen, _| all(pen)),
        }
    }
}

fn dot(p: At) -> Vector2 {
    Vector2 { X: p.x as f32, Y: p.y as f32 }
}
fn paint(pen: &Pen, one: &Mark, typing: bool) {
    let color = rgb(one.color, if one.kind == Kind::Light { 0.38 } else { 1.0 });
    let (a, b) = (one.points[0], one.points[one.points.len() - 1]);
    let point = |a: At, b: At| {
        let (end, head) = arrow(a, b, one.width);
        pen.line(a, end, one.thick(), color);
        // SAFETY: `sink` 正开着，点都是当场给的
        pen.path(head[0], 0.0, true, color, |sink: &ID2D1GeometrySink| head[1..].iter().for_each(|p| unsafe { sink.AddLine(dot(*p)) }));
    };
    match one.kind {
        Kind::Box => pen.edge(one.rect(), 3.0, one.thick(), color),
        Kind::Oval => pen.oval(one.rect(), one.thick(), color),
        Kind::Line => pen.line(a, b, one.thick(), color),
        Kind::Arrow => point(a, b),
        // SAFETY: `sink` 正开着，点都是当场给的
        Kind::Pen | Kind::Light => pen.path(a, one.thick(), false, color, |sink| unsafe {
            for bend in one.bends() {
                sink.AddBezier(&D2D1_BEZIER_SEGMENT { point1: dot(bend.by), point2: dot(bend.by), point3: dot(bend.to) });
            }
            sink.AddLine(dot(b));
        }),
        Kind::Text => {
            let size = one.letters();
            let Some(words) = pen.ink.lay(&one.text, size, 600, 100_000.0) else { return };
            // 垫一点影子，压在什么颜色上都看得清
            pen.put(&words, at(a.x + 1.0, a.y + 1.0), black(0.35));
            pen.put(&words, a, color);
            if typing {
                let (w, h) = extent(&words);
                pen.fill(area(a.x + w + 1.0, a.y + h * 0.1, 1.5, if h > 0.0 { h * 0.8 } else { size }), color);
            }
        }
        Kind::Number => {
            one.tip().iter().for_each(|tip| point(a, *tip));
            let r = area(a.x - one.radius(), a.y - one.radius(), one.radius() * 2.0, one.radius() * 2.0);
            pen.oval(r, 0.0, color);
            pen.center(pen.ink.lay(&one.number.to_string(), one.radius() * 1.15, 700, 1000.0), r, rgb(inked(one.color), 1.0));
        }
    }
}

struct Drawing {
    boards: Vec<Board>,
    /// 键盘和撤销归最后用过的那一块。
    on: usize,
    kind: Kind,
    color: u32,
    width: f64,
    now: Option<Mark>,
    typing: bool,
    hint: Hint,
}
impl Drawing {
    fn say(&mut self, text: &str) {
        self.hint.show(text, None, 1.0);
    }
    fn help(&mut self, seconds: f64) {
        let screen = screen_at(mouse());
        self.hint.show(words("P 画笔　H 荧光笔　A 箭头　L 直线　R 方框　O 圆　T 文字　N 编号\n1–6 换颜色　+ − 粗细　Ctrl+Z 撤销　Backspace 全清　? 再看一次　Esc 退出", "P Pen   H Highlighter   A Arrow   L Line   R Box   O Ellipse   T Text   N Number\n1–6 Color   + − Width   Ctrl+Z Undo   Backspace Clear   ? Help   Esc Quit"),
            Some(at(screen.work.middle().x, screen.work.bottom() - 60.0 * screen.scale)), seconds);
    }
    fn draw(&mut self, n: usize, dirty: Option<Area>) {
        let now = self.now.as_ref().filter(|_| n == self.on);
        if let Some(board) = self.boards.get_mut(n) {
            board.draw(now, self.typing, dirty);
        }
    }
    fn keep(&mut self) {
        if let Some(one) = self.now.take() {
            self.boards[self.on].marks.keep(one);
        }
        if std::mem::take(&mut self.typing) {
            let window = &self.boards[self.on].pane().window;
            window.typing(None);
            window.point(IDC_CROSS);
        }
        self.draw(self.on, None);
    }
    fn down(&mut self, n: usize, p: At) {
        if self.typing {
            return self.keep();
        }
        self.on = n;
        let inside = self.boards[n].view.inside(p);
        let mut one = Mark::new(self.kind, inside, self.color, self.width);
        if self.kind == Kind::Number {
            one.number = self.boards[n].marks.number();
        }
        self.now = Some(one);
        if self.kind == Kind::Text {
            self.typing = true;
            self.boards[n].pane().window.point(IDC_IBEAM);
            self.caret();
        }
        self.draw(n, None);
    }
    /// 输入法的候选框跟着字尾走。
    fn caret(&self) {
        let (board, Some(one)) = (&self.boards[self.on], &self.now) else { return };
        let pane = board.pane();
        let wide = pane.ink.measure(&one.text, one.letters(), 600).0;
        let r = board.view.outside(area(one.points[0].x + wide, one.points[0].y, 0.0, 0.0));
        pane.window.typing(Some(at(r.x * pane.scale, r.y * pane.scale)));
    }
    fn moved(&mut self, n: usize, p: At) {
        let board = &mut self.boards[n];
        if self.typing {
            return;
        }
        let Some(one) = self.now.as_mut().filter(|_| n == self.on) else {
            // 还没开始画，画面就跟着鼠标走
            if board.frozen() && board.view.zoom > 1.0 && board.marks.all.is_empty() {
                let room = board.pane().room();
                board.view = board.view.follow(p, room.w, room.h);
                self.draw(n, None);
            }
            return;
        };
        // 画笔只有最后几点附近变了，别的整笔重画
        let tail = |one: &Mark| if matches!(one.kind, Kind::Pen | Kind::Light) { Mark { points: one.points[one.points.len().saturating_sub(4)..].to_vec(), ..one.clone() }.touch() } else { one.touch() };
        let old = tail(one);
        one.drag(board.view.inside(p), held() & SHIFT != 0);
        let dirty = old.joined(tail(one));
        self.draw(n, Some(dirty));
    }
    fn wheel(&mut self, n: usize, by: f64) {
        let board = &mut self.boards[n];
        if !board.frozen() {
            self.width = (self.width + by).clamp(1.0, 20.0);
            return;
        }
        let (pane, spot) = (board.pane(), mouse());
        let (p, room) = (pane.inside(at(spot.x - pane.at.x, spot.y - pane.at.y)), pane.room());
        board.view = board.view.scale(board.view.zoom * (1.0 + by * 0.15), p, room.w, room.h);
        self.draw(n, None);
    }
    /// 返回要不要收起。
    fn key(&mut self, code: u16, held: u8) -> bool {
        let key = VIRTUAL_KEY(code);
        if self.typing {
            if matches!(key, VK_RETURN | VK_ESCAPE) {
                self.keep();
            }
            return false;
        }
        let marks = &mut self.boards[self.on].marks;
        match key {
            VK_ESCAPE => return true,
            VK_BACK | VK_DELETE => marks.clear(),
            VK_Z if held & CTRL != 0 && held & SHIFT != 0 => marks.redo(),
            VK_Y if held & CTRL != 0 => marks.redo(),
            VK_Z if held & CTRL != 0 => marks.undo(),
            _ => return false,
        }
        self.draw(self.on, None);
        false
    }
    fn typed(&mut self, c: char) {
        if self.typing {
            if let Some(one) = &mut self.now {
                match c {
                    '\u{8}' => _ = one.text.pop(),
                    c if !c.is_control() => one.text.push(c),
                    _ => return,
                }
            }
            self.caret();
            return self.draw(self.on, None);
        }
        if held() & (CTRL | ALT | WIN) != 0 {
            return;
        }
        let c = c.to_ascii_lowercase();
        if let Some((_, kind, zh, en)) = KINDS.iter().find(|(key, ..)| *key == c) {
            self.kind = *kind;
            self.say(words(zh, en));
        } else if let Some((_, color, zh, en)) = COLORS.iter().find(|(key, ..)| *key == c) {
            self.color = *color;
            self.say(words(zh, en));
        } else {
            match c {
                '?' | '/' => self.help(6.0),
                '=' | '+' => self.width = (self.width + 1.0).min(20.0),
                '-' => self.width = (self.width - 1.0).max(1.0),
                _ => {}
            }
        }
    }
}

fn clear(ink: &std::rc::Rc<Ink>, screen: &Spot) -> Result<Board, Trouble> {
    let window = Window::open(How { keys: true, ..How::default() }, "")?;
    window.point(IDC_CROSS);
    let mut pane = Pane::new(window, ink, false);
    pane.place(screen.all, screen.scale);
    Ok(Board { sheet: Sheet::Clear(pane), marks: Marks::default(), view: View::PLAIN })
}
/// 画着的这一次。屏幕只有一个，再开一次就把上一次收掉。
fn open(data: &Value, work: &Work, zoom: bool) -> Done {
    static ONE: AtomicU64 = AtomicU64::new(0);
    let turn = Turn::take(&ONE);
    let _stage = Stage::open(data);
    let ink = Ink::new()?;
    let boards = if zoom {
        Cover::all()?.into_iter().map(|cover| Board { sheet: Sheet::Frozen(cover), marks: Marks::default(), view: View::PLAIN }).collect()
    } else {
        screens().iter().map(|one| clear(&ink, one)).collect::<Result<Vec<_>, _>>()?
    };
    let start = mouse();
    let on = boards.iter().position(|one: &Board| one.pane().at.contains(start)).unwrap_or(0);
    let mut now = Drawing { boards, on, kind: Kind::Pen, color: 0xFF3B30, width: 4.0, now: None, typing: false, hint: Hint::new(&ink, 15.0)? };
    let Some(board) = now.boards.get_mut(on) else { return Err(Trouble("failed:window".into())) };
    if zoom {
        let (pane, room) = (board.pane(), board.pane().room());
        board.view = View::PLAIN.scale(2.0, pane.inside(at(start.x - pane.at.x, start.y - pane.at.y)), room.w, room.h);
    }
    (0..now.boards.len()).for_each(|n| now.draw(n, None));
    let _keys = Keys::take(now.boards[on].pane().window.0);
    now.help(4.0);
    let find = |now: &Drawing, window: HWND| now.boards.iter().position(|one| one.pane().window.0 == window);
    loop {
        if work.stopped() {
            return Ok(json!(null));
        }
        if turn.lost() {
            return Err(Trouble("failed:closed".into()));
        }
        now.hint.tick();
        let mut moved = false;
        for (window, said) in pump(IDLE) {
            let Some(n) = find(&now, window) else { continue };
            let p = |p: At| now.boards[n].pane().inside(p);
            match said {
                Said::Move(at) => { let p = p(at); now.moved(n, p) }
                Said::Down { p: at, right: false, .. } => { let p = p(at); now.down(n, p) }
                // 正在打字时松开鼠标，不算画完
                Said::Up { right: false, .. } if !now.typing => now.keep(),
                Said::Wheel(by) => now.wheel(n, by),
                Said::Key { code, held } => if now.key(code, held) { return Err(Trouble("failed:closed".into())) },
                Said::Char(c) => now.typed(c),
                Said::Close => return Err(Trouble("failed:closed".into())),
                Said::Paint => now.draw(n, None),
                Said::Screens => moved = true,
                _ => {}
            }
        }
        if moved {
            // 定住的画面对不上新的屏幕了；直接画的留着已经画好的
            if zoom {
                return Err(Trouble("failed:closed".into()));
            }
            let all = screens();
            now.boards.truncate(all.len());
            for (n, screen) in all.iter().enumerate() {
                match now.boards.get_mut(n) {
                    Some(Board { sheet: Sheet::Clear(pane), .. }) => pane.place(screen.all, screen.scale),
                    _ => now.boards.push(clear(&ink, screen)?),
                }
                now.draw(n, None);
            }
            now.on = now.on.min(now.boards.len().saturating_sub(1));
            if now.boards.is_empty() {
                return Err(Trouble("failed:closed".into()));
            }
        }
    }
}
pub fn draw(data: &Value, work: &Work) -> Done {
    open(data, work, false)
}
pub fn zoom(data: &Value, work: &Work) -> Done {
    open(data, work, true)
}
