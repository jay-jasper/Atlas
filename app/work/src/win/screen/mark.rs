//! 录屏标记：录的时候一直在那块屏的角上，谁在录、录了多久、能停。工具没有办法关掉、挪走、盖住它，只有用户能把它拖到别的角。
//! 录像里没有它（Windows 10 2004 以前做不到，会录进去）。对应 `app/senses/ScreenMark.swift`。没在真机上跑过。

use std::{
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;
use windows::Win32::UI::WindowsAndMessaging::*;

use super::{desk::*, ink::*};
use crate::{Trouble, win::{screen_rules::{Area, At, area, at, film::{Corner, clock}}, who}};

const TITLE: &str = "Atlas Recording";
const HIGH: f64 = 34.0;

#[derive(Clone, Copy, Default, PartialEq)]
pub struct Now {
    pub at: f64,
    pub paused: bool,
    pub saving: bool,
}
/// 窗口在另一条线上，写文件再忙它也点得动。放掉就收起来。
pub struct Mark {
    now: Arc<Mutex<Now>>,
    stop: Arc<AtomicBool>,
    over: Arc<AtomicBool>,
    hand: Option<thread::JoinHandle<()>>,
}
impl Mark {
    /// 露出来了才返回：开不了标记就不录。`screen` 是被录的那块屏。
    pub fn open(data: &Value, screen: Area) -> Result<Mark, Trouble> {
        let (now, stop, over) = (Arc::<Mutex<Now>>::default(), Arc::<AtomicBool>::default(), Arc::<AtomicBool>::default());
        let (to, ready) = std::sync::mpsc::channel();
        let mine = (data.clone(), now.clone(), stop.clone(), over.clone());
        let hand = thread::spawn(move || {
            let (data, now, stop, over) = mine;
            let _stage = Stage::open(&data);
            match Pill::open(&data, screen) {
                Ok(mut pill) => {
                    _ = to.send(Ok(()));
                    pill.run(&now, &stop, &over);
                }
                Err(trouble) => _ = to.send(Err(trouble)),
            }
        });
        ready.recv().map_err(|_| Trouble("failed:window".into()))??;
        Ok(Mark { now, stop, over, hand: Some(hand) })
    }
    pub fn show(&self, now: Now) {
        *self.now.lock().unwrap_or_else(|e| e.into_inner()) = now;
    }
    /// 用户按了“停止”。
    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
}
impl Drop for Mark {
    fn drop(&mut self) {
        self.over.store(true, Ordering::Relaxed);
        _ = self.hand.take().map(thread::JoinHandle::join);
    }
}

struct Pill {
    pane: Pane,
    name: String,
    screen: Area,
    corner: Corner,
    hot: bool,
    /// 按下去时按着“停止”，还是在拖：指针离左上角多远。
    press: Option<Option<At>>,
}
impl Pill {
    fn open(data: &Value, screen: Area) -> Result<Pill, Trouble> {
        let ink = Ink::new()?;
        let window = Window::open(How { hidden: Hidden::Gone, ..How::default() }, TITLE)?;
        let name = data["name"].as_str().unwrap_or_default().trim();
        let name = if name.is_empty() { words("一个工具", "A tool").to_owned() } else if name.chars().count() > 24 { name.chars().take(23).chain(['…']).collect() } else { name.to_owned() };
        let mut pill = Pill { pane: Pane::new(window, &ink, false), name, screen, corner: Corner::FIRST, hot: false, press: None };
        pill.lay(Now::default());
        Ok(pill)
    }
    fn time(now: Now) -> String {
        let clock = clock(now.at);
        if now.saving { words("正在保存", "Saving").into() } else if now.paused { format!("{} {clock}", words("已暂停", "Paused")) } else { clock }
    }
    /// 名字、时间、停止各多宽，点。数字按最宽的算，走着不抖。
    fn sizes(&self, now: Now) -> [f64; 3] {
        let wide = |text: &str, weight| self.pane.ink.measure(text, 12.5, weight).0.ceil();
        let time: String = Self::time(now).chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect();
        [wide(&self.name, 600), wide(&time, 400) + 2.0, if now.saving { 0.0 } else { self.pane.ink.measure(words("停止", "Stop"), 12.0, 600).0.ceil() + 20.0 }]
    }
    fn stop(&self, [name, time, stop]: [f64; 3]) -> Area {
        area(32.0 + name + 8.0 + time + 12.0, 6.0, stop, HIGH - 12.0)
    }
    /// 照里面的字定多宽，放到角上。
    fn lay(&mut self, now: Now) {
        let spot = screen_at(self.screen.middle());
        let (s, sizes) = (spot.scale, self.sizes(now));
        let (w, h) = (((self.stop(sizes).right() + if now.saving { 2.0 } else { 6.0 }) * s).round(), (HIGH * s).round());
        let own = self.pane.window.0;
        let others: Vec<Area> = who::windows().into_iter().filter(|window| *window != own && title(*window) == TITLE).map(frame_of).collect();
        self.pane.place(self.corner.place(w, h, spot.work, 12.0 * s, &others), s);
        self.draw(now);
        self.pane.window.show();
    }
    fn draw(&mut self, now: Now) {
        let (sizes, time, name, hot) = (self.sizes(now), Self::time(now), self.name.clone(), self.hot);
        let stop = self.stop(sizes);
        self.pane.draw(None, |pen| {
            pen.round(pen.room, HIGH / 2.0, plate());
            if now.paused {
                [15.0, 20.0].into_iter().for_each(|x| pen.round(area(x, HIGH / 2.0 - 5.0, 3.0, 10.0), 1.0, white(0.7)));
            } else {
                pen.oval(area(14.0, HIGH / 2.0 - 5.0, 10.0, 10.0), 0.0, rgb(0xFF453A, 1.0));
            }
            pen.text(&name, 12.5, 600, white(1.0), area(32.0, 0.0, sizes[0] + 2.0, HIGH), Side::Left);
            pen.text(&time, 12.5, 400, white(0.72), area(40.0 + sizes[0], 0.0, sizes[1] + 2.0, HIGH), Side::Left);
            if !now.saving {
                pen.round(stop, stop.h / 2.0, rgb(if hot { 0xC93A31 } else { 0xFF453A }, 1.0));
                pen.text(words("停止", "Stop"), 12.0, 600, white(1.0), stop, Side::Center);
            }
        });
    }
    fn run(&mut self, now: &Mutex<Now>, stop: &AtomicBool, over: &AtomicBool) {
        let (mut shown, mut top) = (Now::default(), Instant::now());
        while !over.load(Ordering::Relaxed) {
            let next = *now.lock().unwrap_or_else(|e| e.into_inner());
            let mut dirty = false;
            for (_, said) in pump(IDLE) {
                let key = self.stop(self.sizes(shown));
                let over_key = |p: At| !shown.saving && key.contains(self.pane.inside(p));
                match said {
                    Said::Move(_) if matches!(self.press, Some(Some(_))) => {
                        let Some(Some(grip)) = self.press else { continue };
                        let p = mouse();
                        self.pane.place(area(p.x - grip.x, p.y - grip.y, self.pane.at.w, self.pane.at.h), self.pane.scale);
                    }
                    Said::Move(p) => {
                        let hot = over_key(p);
                        dirty |= std::mem::replace(&mut self.hot, hot) != hot;
                    }
                    Said::Leave => dirty |= std::mem::take(&mut self.hot),
                    Said::Down { p, right: false, .. } => self.press = Some((!over_key(p)).then(|| at(p.x, p.y))),
                    Said::Up { p, right: false } => match self.press.take() {
                        Some(None) if over_key(p) => stop.store(true, Ordering::Relaxed),
                        Some(Some(_)) => {
                            self.corner = Corner::near(self.pane.at.middle(), screen_at(self.screen.middle()).work);
                            self.lay(shown);
                        }
                        _ => {}
                    },
                    Said::Screens => self.lay(shown),
                    _ => {}
                }
            }
            let (old, new) = (Self::time(shown), Self::time(next));
            let wider = old.len() != new.len() || (old.contains(char::is_alphabetic), shown.saving) != (new.contains(char::is_alphabetic), next.saving);
            shown = next;
            if wider && self.press.is_none() { self.lay(shown) } else if dirty || old != new { self.draw(shown) }
            // 后来又有别的浮层，也压在它们上面
            if top.elapsed() > Duration::from_millis(250) {
                top = Instant::now();
                // SAFETY: 窗口是自己的，只换前后
                _ = unsafe { SetWindowPos(self.pane.window.0, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
            }
        }
    }
}
fn title(window: windows::Win32::Foundation::HWND) -> String {
    let mut text = [0; 64];
    // SAFETY: 长度就是缓冲区的；窗口没了是空的
    let long = unsafe { GetWindowTextW(window, &mut text) };
    String::from_utf16_lossy(&text[..long.max(0) as usize])
}
