//! 一小条提示，浮在所有窗口上面，不收点击，过一会儿自己没。

use std::{
    rc::Rc,
    sync::{Mutex, OnceLock, mpsc},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::Win32::{
    Foundation::{LPARAM, WPARAM},
    System::Threading::GetCurrentThreadId,
    UI::WindowsAndMessaging::{PostThreadMessageW, WM_NULL},
};

use super::{desk::{How, Stage, Window, mouse, pump, screen_at}, ink::{Ink, Pane, extent, plate, white}};
use crate::{Done, Trouble, Work, win::screen_rules::{At, area, at}};

pub struct Hint {
    pane: Pane,
    size: f64,
    until: Option<Instant>,
}
impl Hint {
    pub fn new(ink: &Rc<Ink>, size: f64) -> Result<Hint, Trouble> {
        Ok(Hint { pane: Pane::new(Window::open(How { through: true, ..How::default() }, "")?, ink, false), size, until: None })
    }
    /// `center` 是中心点，像素；不写就在鼠标右下边。
    pub fn show(&mut self, text: &str, center: Option<At>, seconds: f64) {
        let from = center.unwrap_or_else(mouse);
        let screen = screen_at(from);
        let (s, pad) = (screen.scale, self.size * 0.75);
        let Some(words) = self.pane.ink.lay(text, self.size, 500, screen.work.w / s * 0.8) else { return };
        let (w, h) = extent(&words);
        let (w, h) = ((w + pad * 2.0).ceil() * s, (h + pad * 1.2).ceil() * s);
        let wanted = if center.is_some() { at(from.x - w / 2.0, from.y - h / 2.0) } else { at(from.x + 14.0 * s, from.y + 20.0 * s) };
        // 整条都留在屏幕里
        let keep = |n: f64, from: f64, room: f64, own: f64| n.min(from + room - own).max(from).round();
        let (x, y) = (keep(wanted.x, screen.work.x, screen.work.w, w), keep(wanted.y, screen.work.y, screen.work.h, h));
        self.pane.place(area(x, y, w.round(), h.round()), s);
        let corner = self.size * 0.6;
        self.pane.draw(None, |pen| {
            pen.round(pen.room, corner, plate());
            pen.put(&words, at(pad, pad * 0.6), white(1.0));
        });
        self.pane.window.show();
        self.until = Some(Instant::now() + Duration::from_secs_f64(seconds));
    }
    pub fn hide(&mut self) {
        self.pane.window.hide();
        self.until = None;
    }
    /// 到时候了就收起。返回收了没有。
    pub fn tick(&mut self) -> bool {
        let over = self.until.is_some_and(|at| at <= Instant::now());
        if over {
            self.hide();
        }
        over
    }
}

struct Ask {
    text: String,
    at: String,
    size: f64,
    seconds: f64,
}
/// 说完就答，窗口另外一条线管着：第一次用到才开。
fn line() -> Option<&'static (Mutex<mpsc::Sender<Ask>>, u32)> {
    static LINE: OnceLock<Option<(Mutex<mpsc::Sender<Ask>>, u32)>> = OnceLock::new();
    LINE.get_or_init(|| {
        let ((say, asks), (ready, id)) = (mpsc::channel(), mpsc::channel());
        std::thread::Builder::new().name("hints".into()).spawn(move || keep(&asks, &ready)).ok()?;
        Some((Mutex::new(say), id.recv().ok()?))
    }).as_ref()
}
fn keep(asks: &mpsc::Receiver<Ask>, ready: &mpsc::Sender<u32>) {
    let _stage = Stage::open(&Value::Null);
    let Ok(ink) = Ink::new() else { return };
    pump(Duration::ZERO); // 先有消息队列，别的线才叫得醒
    // SAFETY: 没有参数
    _ = ready.send(unsafe { GetCurrentThreadId() });
    // 一种字号一条，再说就换掉上一条，不会叠起来
    let mut all: Vec<Hint> = vec![];
    loop {
        let waiting = all.iter().any(|one| one.until.is_some());
        pump(if waiting { Duration::from_millis(50) } else { Duration::from_secs(60) });
        while let Ok(ask) = asks.try_recv() {
            let n = all.iter().position(|one| one.size == ask.size).or_else(|| {
                all.push(Hint::new(&ink, ask.size).ok()?);
                Some(all.len() - 1)
            });
            let screen = screen_at(mouse());
            let middle = screen.work.middle().x;
            let center = match ask.at.as_str() {
                "top" => Some(at(middle, screen.work.y + 60.0 * screen.scale)),
                "bottom" => Some(at(middle, screen.work.bottom() - 70.0 * screen.scale)),
                _ => None,
            };
            _ = n.map(|n| all[n].show(&ask.text, center, ask.seconds));
        }
        all.iter_mut().for_each(|one| _ = one.tick());
    }
}

pub fn hint(data: &Value, _: &Work) -> Done {
    let text: String = data["text"].as_str().unwrap_or_default().chars().take(200).collect();
    if text.is_empty() {
        return Err(Trouble("failed:text".into()));
    }
    let number = |key: &str, usual: f64, least: f64, most: f64| data[key].as_f64().unwrap_or(usual).clamp(least, most);
    let ask = Ask { text, at: data["at"].as_str().unwrap_or("pointer").into(), size: number("size", 15.0, 11.0, 60.0), seconds: number("seconds", 1.0, 0.3, 10.0) };
    let (say, id) = line().ok_or_else(|| Trouble("failed:window".into()))?;
    say.lock().unwrap_or_else(|e| e.into_inner()).send(ask).map_err(|_| Trouble("failed:window".into()))?;
    // SAFETY: 只叫醒那条线，不带东西
    _ = unsafe { PostThreadMessageW(*id, WM_NULL, WPARAM(0), LPARAM(0)) };
    Ok(json!(true))
}
