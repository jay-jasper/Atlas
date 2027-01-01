//! 给用户看一张图的小窗，浮在别的窗口上面，不抢走正在用的应用。`other` 是能换着看的另一张。

use std::path::Path;

use image::{DynamicImage, GenericImageView, ImageDecoder, ImageReader};
use serde_json::{Value, json};
use windows::Win32::{
    Foundation::RECT,
    Graphics::{Direct2D::ID2D1Bitmap, Dwm::{DWMWA_USE_IMMERSIVE_DARK_MODE, DwmSetWindowAttribute}},
    UI::{HiDpi::*, Input::KeyboardAndMouse::VK_ESCAPE, WindowsAndMessaging::*},
};
use windows::core::BOOL;

use super::{desk::*, ink::*};
use crate::{Done, Trouble, Work, place::Roots, win::screen_rules::{Area, At, area}};

/// 底下那条按钮有多高。
const BAR: f64 = 44.0;
/// 显卡一张图最大多少像素。
const MOST: u32 = 8192;

struct Look {
    dots: Vec<u32>,
    w: usize,
    h: usize,
    /// 载进显卡的图，和是第几次载的。
    loaded: Option<(u32, ID2D1Bitmap)>,
}
/// 读一张，已经转正。透明的地方垫上窗口的底色。
fn read(path: &Path, back: u32) -> Result<Look, Trouble> {
    let wrong = |_| Trouble("failed:notImage".into());
    let mut from = ImageReader::open(path)?.with_guessed_format()?.into_decoder().map_err(wrong)?;
    let turn = from.orientation().map_err(wrong)?;
    let mut image = DynamicImage::from_decoder(from).map_err(wrong)?;
    image.apply_orientation(turn);
    if image.width().max(image.height()) > MOST {
        image = image.thumbnail(MOST, MOST);
    }
    let (w, h) = image.dimensions();
    let dots = image.to_rgba8().pixels().map(|dot| {
        let [r, g, b, a] = dot.0.map(u32::from);
        [(16, r), (8, g), (0, b)].iter().fold(0, |all, (by, own)| all | (own * a + (back >> by & 0xFF) * (255 - a)).div_ceil(255).min(255) << by)
    }).collect();
    Ok(Look { dots, w: w as usize, h: h as usize, loaded: None })
}
/// 用户给应用选的是深色。
fn dark() -> bool {
    let own = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");
    own.and_then(|key| key.get_value::<u32, _>("AppsUseLightTheme")).is_ok_and(|light| light == 0)
}

struct Picture {
    pane: Pane,
    looks: Vec<Look>,
    /// 现在看的是第几张。
    on: usize,
    /// 换着看的按钮上写什么：看着第一张时、看着另一张时。
    swap: [String; 2],
    buttons: Vec<String>,
    over: Option<usize>,
    dark: bool,
}
impl Picture {
    /// 从左到右的按钮：换着看的在最前面。
    fn row(&self) -> Vec<(String, Area)> {
        let swap = (self.looks.len() > 1).then(|| self.swap[self.on].clone());
        let all: Vec<String> = swap.into_iter().chain(self.buttons.iter().cloned()).collect();
        let room = self.pane.room();
        let mut x = room.w - 10.0;
        let mut row: Vec<_> = all.into_iter().rev().map(|title| {
            let w = self.pane.ink.measure(&title, 13.0, 400).0.ceil() + 28.0;
            x -= w;
            let at = area(x, room.h - BAR + 7.0, w, BAR - 14.0);
            x -= 8.0;
            (title, at)
        }).collect();
        row.reverse();
        row
    }
    fn hit(&self, p: At) -> Option<usize> {
        let p = self.pane.inside(p);
        self.row().iter().position(|(_, at)| at.contains(p))
    }
    fn draw(&mut self) {
        let row = self.row();
        let (over, ink) = (self.over, if self.dark { 0xFFFFFF } else { 0 });
        let round = self.pane.round + u32::from(self.pane.stale());
        let look = &mut self.looks[self.on];
        let back = rgb(back(self.dark), 1.0);
        self.pane.draw(None, |pen| {
            pen.fill(pen.room, back);
            if look.loaded.as_ref().is_none_or(|(old, _)| *old != round) {
                look.loaded = pen.load(&look.dots, look.w, look.h).map(|made| (round, made));
            }
            let room = area(0.0, 0.0, pen.room.w, (pen.room.h - BAR).max(1.0));
            if let Some((_, image)) = &look.loaded {
                pen.picture(image, crate::win::screen_rules::framed(room, look.w as f64 / look.h as f64), true);
            }
            for (n, (title, at)) in row.iter().enumerate() {
                pen.round(*at, 5.0, rgb(ink, if over == Some(n) { 0.16 } else { 0.09 }));
                pen.text(title, 13.0, 400, rgb(ink, 0.92), *at, Side::Center);
            }
        });
    }
    /// 窗口里面现在多大、在缩放多少的屏上，都问系统。
    fn fit(&mut self) {
        let mut r = RECT::default();
        // SAFETY: 往 `r` 里写；窗口是自己的
        let dpi = unsafe {
            _ = GetClientRect(self.pane.window.0, &mut r);
            GetDpiForWindow(self.pane.window.0).max(96)
        };
        self.pane.fit(of(r), f64::from(dpi) / 96.0);
    }
}
const fn back(dark: bool) -> u32 {
    if dark { 0x202020 } else { 0xF3F3F3 }
}

pub fn open(data: &Value, work: &Work) -> Done {
    let roots = Roots::of(data);
    let dark = dark();
    let paths = [data["path"].as_str().or(Some("")), data["other"].as_str()];
    let looks = paths.into_iter().flatten().map(|path| read(&roots.whole(path)?, back(dark))).collect::<Result<Vec<_>, _>>()?;
    let word = |name: &str| data["words"][name].as_str().unwrap_or_default().to_owned();
    let buttons = data["buttons"].as_array().into_iter().flatten().filter_map(Value::as_str).take(5).map(str::to_owned).collect();
    let _stage = Stage::open(data);
    let window = Window::open(How { keys: true, solid: true, framed: true, ..How::default() }, data["title"].as_str().unwrap_or_default())?;
    let at: Vec<f64> = data["at"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
    let screen = screen_at(if at.len() == 4 { area(at[0], at[1], at[2], at[3]).middle() } else { mouse() });
    let (work_area, s) = (screen.work, screen.scale);
    // 一个像素对一个像素，放不下才缩小
    let (w, h) = (looks[0].w as f64, looks[0].h as f64);
    let fit = (work_area.w * 0.85 / w).min((work_area.h * 0.85 - BAR * s) / h).min(1.0);
    let (w, h) = ((w * fit).max(360.0 * s).round(), ((h * fit).max(120.0 * s) + BAR * s).round());
    let mut frame = RECT { left: 0, top: 0, right: w as i32, bottom: h as i32 };
    // SAFETY: 往 `frame` 里写；窗口是自己的
    unsafe {
        let night = BOOL::from(dark);
        _ = DwmSetWindowAttribute(window.0, DWMWA_USE_IMMERSIVE_DARK_MODE, (&raw const night).cast(), size_of::<BOOL>() as u32);
        let (style, extra) = (GetWindowLongPtrW(window.0, GWL_STYLE) as u32, GetWindowLongPtrW(window.0, GWL_EXSTYLE) as u32);
        _ = AdjustWindowRectExForDpi(&mut frame, WINDOW_STYLE(style), false, WINDOW_EX_STYLE(extra), (s * 96.0) as u32);
    }
    let outer = of(frame);
    // `at` 是原来在屏幕上的位置：图盖回原处，标题栏在它上面
    let (x, y) = if at.len() == 4 { (at[0] + outer.x, at[1] + outer.y) } else { (work_area.middle().x - outer.w / 2.0, work_area.middle().y - outer.h / 2.0) };
    let keep = |n: f64, from: f64, room: f64, own: f64| n.min(from + room - own).max(from).round();
    window.put(area(keep(x, work_area.x, work_area.w, outer.w), keep(y, work_area.y, work_area.h, outer.h), outer.w, outer.h));
    let mut me = Picture { pane: Pane::new(window, &Ink::new()?, true), looks, on: 0, swap: [word("other"), word("back")], buttons, over: None, dark };
    me.fit();
    me.draw();
    me.pane.window.show();
    while !work.stopped() {
        let mut dirty = false;
        for (window, said) in pump(IDLE) {
            if window != me.pane.window.0 {
                continue;
            }
            match said {
                Said::Move(p) => {
                    let now = me.hit(p);
                    dirty |= now != me.over;
                    me.over = now;
                }
                Said::Leave => dirty |= me.over.take().is_some(),
                Said::Up { p, right: false } => {
                    let Some(n) = me.hit(p) else { continue };
                    // 有另一张时，第一个按钮是换着看的
                    match n.checked_sub(usize::from(me.looks.len() > 1)) {
                        Some(n) => work.say(json!({ "pressed": n })),
                        None => (me.on, dirty) = (1 - me.on, true),
                    }
                }
                Said::Key { code, .. } if code == VK_ESCAPE.0 => return Ok(json!(null)),
                Said::Close => return Ok(json!(null)),
                Said::Size | Said::Screens => {
                    me.fit();
                    dirty = true;
                }
                Said::Paint => dirty = true,
                _ => {}
            }
        }
        if dirty {
            me.draw();
        }
    }
    Ok(json!(null))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clear_parts_take_the_window_color() {
        let (_kept, base) = crate::tests::scratch("screen-picture");
        let path = base.join("x.png");
        image::RgbaImage::from_fn(2, 1, |x, _| image::Rgba([255, 0, 0, if x == 0 { 255 } else { 0 }])).save(&path).unwrap();
        let one = read(&path, 0x202020).unwrap();
        assert_eq!((one.w, one.h, one.dots), (2, 1, vec![0xFF0000, 0x202020]));
        std::fs::write(&path, "not a picture").unwrap();
        assert_eq!(read(&path, 0).err(), Some(Trouble("failed:notImage".into())));
        assert!(read(&base.join("none.png"), 0).err().unwrap().0.starts_with("gone:"));
    }
}
