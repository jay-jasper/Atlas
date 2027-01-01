//! 实时字幕：一条能拖的字幕，上面原文，下面译文；也能让鼠标穿过去。听写在 `win/hear.rs`，翻译在 `models/translate.rs`，都在这台电脑上。
//! Mac 的在 `senses/Captions.swift`。没在真机上跑过。

use std::{
    path::PathBuf,
    rc::Rc,
    sync::{Arc, Mutex, mpsc::{Receiver, Sender, channel}},
    thread,
};

use serde_json::{Value, json};
use windows::Win32::{Graphics::DirectWrite::DWRITE_TEXT_ALIGNMENT_CENTER, UI::WindowsAndMessaging::*};

use super::{desk::*, ink::*};
use crate::{
    Done, Trouble, Work,
    models::{self, fetch, hear::Ears, live::Said as Heard, packs, translate},
    win::{hear::{follow, prepare}, language_rules, screen_rules::{area, at}, sound::{Com, roots}, sound_hear::From, translate::simple},
};

const YELLOW: u32 = 0xFFD60A;
/// 一行最多留最后这么多字，再长也放不下。
const LAST: usize = 160;

/// 别的线告诉窗口的。
enum News {
    /// 上面一行写什么。
    First(String),
    Second(String),
    Failed(Trouble),
}
/// 能随时换的几样。
#[derive(Clone, PartialEq)]
struct Look {
    to: String,
    size: f64,
    through: bool,
}
impl Look {
    fn take(&mut self, now: &Value) {
        if let Some(to) = now["to"].as_str() {
            self.to = to.into();
        }
        if let Some(size) = now["size"].as_f64() {
            self.size = size.clamp(12.0, 60.0);
        }
        self.through = now["through"].as_bool().unwrap_or(self.through);
    }
}

struct Strip {
    pane: Pane,
    look: Look,
    first: String,
    second: String,
    /// 用户拖过了，换大小时留在那里。
    moved: bool,
}
impl Strip {
    fn open(ink: &Rc<Ink>, look: Look) -> Result<Self, Trouble> {
        let pane = Pane::new(Window::open(How { through: look.through, ..How::default() }, "Atlas Captions")?, ink, false);
        let mut strip = Self { pane, look, first: words("正在听", "Listening").into(), second: String::new(), moved: false };
        strip.lay();
        Ok(strip)
    }
    /// 一行写两排，有译文就是两行。
    fn lay(&mut self) {
        let screen = screen_at(if self.moved { self.pane.at.middle() } else { mouse() });
        let (s, room) = (screen.scale, screen.work);
        let rows = if self.look.to.is_empty() { 1.0 } else { 2.0 };
        let (w, h) = ((room.w / s * 0.7).min(900.0), self.look.size * rows * 2.7 + 26.0);
        let (w, h) = ((w * s).round(), (h * s).round());
        let (x, y) = if self.moved { (self.pane.at.x, self.pane.at.y) } else { (room.middle().x - w / 2.0, room.bottom() - 40.0 * s - h) };
        let keep = |n: f64, from: f64, room: f64, own: f64| n.min(from + room - own).max(from).round();
        self.pane.place(area(keep(x, room.x, room.w, w), keep(y, room.y, room.h, h), w, h), s);
        // SAFETY: 只改自己窗口的一个样式：鼠标穿不穿得过去
        unsafe {
            let (own, flag) = (self.pane.window.0, WS_EX_TRANSPARENT.0 as isize);
            let now = GetWindowLongPtrW(own, GWL_EXSTYLE);
            SetWindowLongPtrW(own, GWL_EXSTYLE, if self.look.through { now | flag } else { now & !flag });
        }
        self.draw();
    }
    fn draw(&mut self) {
        let (size, ink) = (self.look.size, self.pane.ink.clone());
        let wide = self.pane.room().w - 40.0;
        let lines = [(&self.first, white(1.0)), (&self.second, rgb(YELLOW, 1.0))];
        let shown = if self.look.to.is_empty() { 1 } else { 2 };
        let laid: Vec<_> = lines.iter().take(shown).map(|(text, color)| (fitted(&ink, text, size, wide), *color)).collect();
        self.pane.draw(None, |pen| {
            pen.round(pen.room, 14.0, black(0.72));
            let row = (pen.room.h - 20.0) / laid.len() as f64;
            for (n, (words, color)) in laid.iter().enumerate() {
                let Some(words) = words else { continue };
                // SAFETY: 刚排好的这一份，只有这里在用
                _ = unsafe { words.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER) };
                pen.put(words, at(20.0, 10.0 + row * n as f64 + ((row - extent(words).1) / 2.0).max(0.0)), *color);
            }
        });
    }
}
/// 最后的两排。放不下就从头上去掉，最新的总在。
fn fitted(ink: &Ink, text: &str, size: f64, wide: f64) -> Option<windows::Win32::Graphics::DirectWrite::IDWriteTextLayout> {
    let all: Vec<char> = text.chars().collect();
    let mut from = all.len().saturating_sub(LAST);
    loop {
        let part: String = (if from > 0 { "…" } else { "" }).chars().chain(all[from..].iter().copied()).collect();
        let laid = ink.lay(&part, size, 500, wide)?;
        // 一排大约 1.33 倍字号，三排就超了
        if extent(&laid).1 < size * 3.4 || from + 4 >= all.len() {
            return Some(laid);
        }
        from += 4;
    }
}

/// 听的那条线：没下载先下载，然后一直听。
fn hear(data: &Value, from: From, home: &std::path::Path, work: &Work, say: &Sender<News>, lines: &Sender<String>) -> Result<(), Trouble> {
    let _com = Com::new();
    let chinese = data["language"].as_str().is_some_and(|language| language.starts_with("zh"));
    let words = |zh: &str, en: &str| if chinese { zh.to_owned() } else { en.to_owned() };
    let first = |text: String| _ = say.send(News::First(text));
    let app = if let From::App(id) = &from { Some(id.clone()) } else { None };
    prepare(home, data["hears"].as_str().unwrap_or("en-US"), chinese, work, &mut |at| first(words("第一次用，正在下载听写的模型 ", "Downloading the speech model ") + &format!("{:.0}%", at * 100.0)))?;
    first(words("正在听", "Listening"));
    if app.is_some_and(|id| roots(&id).is_empty()) {
        return Err(Trouble("gone:audio.app".into()));
    }
    let (ears, mic) = (Ears::open(home, &[])?, matches!(from, From::Mic(_)));
    let mut last = String::new();
    // 前一句留着，后面接着新的，读得连贯
    let join = |last: &str, text: &str| if last.ends_with(|c: char| c.is_ascii()) && !last.is_empty() { format!("{last} {text}") } else { format!("{last}{text}") };
    follow(ears, from, work, &mut Vec::new, &mut || (), &mut |said| match said {
        Heard::Part(text) => first(join(&last, &text)),
        Heard::Line(line) => {
            first(join(&last, &line.text));
            last.clone_from(&line.text);
            _ = lines.send(line.text);
        }
        Heard::Silent if !mic => first(words("还没有听到声音", "No sound yet")),
        _ => {}
    })
}
/// 翻的那条线：定下来的句子一句一句翻；来不及就几句并一起。
fn turn(language: &str, chinese: bool, to: &Mutex<String>, home: &std::path::Path, work: &Work, lines: &Receiver<String>, say: &Sender<News>) {
    let words = |zh: &str, en: &str| if chinese { zh.to_owned() } else { en.to_owned() };
    while let Ok(line) = lines.recv() {
        let text = lines.try_iter().fold(line, |all, one| all + " " + &one);
        let to = to.lock().unwrap_or_else(|e| e.into_inner()).clone();
        // 中英文能混着说，所以看这一句自己是哪种
        let from = language_rules::detect(&text, |_| false).filter(|found| found.starts_with("zh") || *found == "en").unwrap_or(language);
        if to.is_empty() || work.stopped() || from.get(..2) == to.get(..2) {
            continue;
        }
        let made = translate::plan(Some(from), &to).and_then(|pack| {
            // 用户选了译成什么，就是要它；说清楚在下载，多大
            let size = format!("{} MB ", fetch::left(home, &[&packs::RUNTIME, pack]) / 1_000_000);
            fetch::fetch(home, &[&packs::RUNTIME, pack], work, &mut |at| _ = say.send(News::Second(words("正在下载翻译的模型，", "Downloading the translation model, ") + &size + &format!("{:.0}%", at * 100.0))))?;
            translate::translate(home, pack, &simple(from, &text), &|| work.stopped())
        });
        let shown = made.unwrap_or_else(|Trouble(code)| match code.as_str() {
            "unsupported:translate.pair" => words("还不会翻这两种语言", "Can’t translate between these languages yet"),
            "unsupported:vcruntime" => words("这台电脑少了微软的 VC++ 运行库", "The Microsoft Visual C++ runtime is missing"),
            code if code.starts_with("failed:status") || ["failed:connect", "failed:timeout", "failed:cut", "failed:sum"].contains(&code) => words("翻译的模型没有下载成", "Couldn’t download the translation model"),
            _ => words("这一句没翻成", "Couldn’t translate that line"),
        });
        _ = say.send(News::Second(shown));
    }
}

pub fn open(data: &Value, work: &Work) -> Done {
    let from = From::read(data, "mic")?;
    let home: PathBuf = models::home(data)?;
    let _stage = Stage::open(data);
    let mut look = Look { to: String::new(), size: 22.0, through: false };
    look.take(&data["now"]);
    let mut strip = Strip::open(&Ink::new()?, look.clone())?;
    let to = Arc::new(Mutex::new(look.to.clone()));
    let ((say, news), (lines, turned)) = (channel(), channel());
    // 关窗口时不等它们：听的那条 0.1 秒看一次要不要停，翻的那条等它放手就完
    {
        let (data, home, work, say) = (data.clone(), home.clone(), work.clone(), say.clone());
        thread::spawn(move || if let Err(trouble) = hear(&data, from, &home, &work, &say, &lines) {
            _ = say.send(News::Failed(trouble));
        });
    }
    {
        let (language, to, home, work) = (data["hears"].as_str().unwrap_or("en-US").to_owned(), to.clone(), home.clone(), work.clone());
        let chinese = chinese();
        thread::spawn(move || turn(&language, chinese, &to, &home, &work, &turned, &say));
    }
    let mut down = None;
    while !work.stopped() {
        for said in work.told() {
            let old = strip.look.clone();
            strip.look.take(&said);
            if strip.look != old {
                if strip.look.to != old.to {
                    strip.second.clear();
                    to.lock().unwrap_or_else(|e| e.into_inner()).clone_from(&strip.look.to);
                }
                strip.lay();
            }
        }
        let mut dirty = false;
        for one in news.try_iter() {
            match one {
                News::First(text) => strip.first = text,
                News::Second(text) => strip.second = text,
                News::Failed(trouble) => return Err(trouble),
            }
            dirty = true;
        }
        for (window, said) in pump(IDLE) {
            if window != strip.pane.window.0 {
                continue;
            }
            match said {
                Said::Down { right: false, .. } => down = Some(mouse()),
                Said::Up { right: false, .. } => down = None,
                Said::Move(_) => if let Some(last) = down {
                    let (now, own) = (mouse(), strip.pane.at);
                    strip.pane.place(area(own.x + now.x - last.x, own.y + now.y - last.y, own.w, own.h), strip.pane.scale);
                    (down, strip.moved) = (Some(now), true);
                },
                Said::Screens => strip.lay(),
                Said::Paint => dirty = true,
                Said::Close => {
                    work.stop(); // 听的、翻的也停
                    return Ok(json!(null));
                }
                _ => {}
            }
        }
        if dirty {
            strip.draw();
        }
    }
    Ok(json!(null))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_takes_what_can_change() {
        let mut look = Look { to: String::new(), size: 22.0, through: false };
        look.take(&json!({ "to": "en", "size": 200, "through": true, "from": "mic" }));
        assert!(look == Look { to: "en".into(), size: 60.0, through: true });
        look.take(&json!({ "to": "" }));
        assert!(look == Look { to: String::new(), size: 60.0, through: true });
    }

    #[test]
    fn keeps_the_latest_words() {
        let _stage = Stage::open(&Value::Null);
        let Ok(ink) = Ink::new() else { return };
        let long = "字幕".repeat(300);
        let laid = fitted(&ink, &long, 22.0, 600.0).unwrap();
        assert!(extent(&laid).1 < 22.0 * 3.4);
        assert!(extent(&fitted(&ink, "短", 22.0, 600.0).unwrap()).1 > 0.0);
    }
}
