//! 截屏、录屏拍哪里，和拍一张。坐标和 `windows.list` 给的一样，是整个桌面的像素。受保护的画面（例如付费影片）系统给的就是黑的，这是正常的。
//! 抓屏用 `tools/shared/capture_win`。没在真机上跑过。

use std::fs;

use capture_win::{geo::{Rect, rect}, pixels::Pixels, win::{Monitor, frame_of, grab, monitors, mouse, windows}};
use serde_json::{Value, json};
use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};

use crate::{
    Done, Trouble, Work, held,
    win::{line, screen_rules::{Area, area, film::{What, most, shared, what}}, who},
};

pub struct Aim {
    pub screen: Monitor,
    /// 在整个桌面的哪里。
    pub area: Rect,
    /// 只拍这一个窗口，挡住它的不进来。
    pub window: Option<HWND>,
}
pub fn of(r: Rect) -> Area {
    area(r.x, r.y, r.w, r.h)
}
/// Atlas 开的这个程序，所以它就是上一级。
fn atlas() -> u32 {
    let me = std::process::id();
    who::table().into_iter().find(|one| one.pid == me).map_or(0, |one| one.parent)
}
/// 平常的窗口，不是应用自己的小零件。
fn plain(window: HWND) -> bool {
    // SAFETY: 只问样子，窗口没了就是 0
    let style = unsafe { GetWindowLongPtrW(window, GWL_EXSTYLE) } as u32;
    style & WS_EX_APPWINDOW.0 != 0 || style & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) == 0
}
impl Aim {
    pub fn find(data: &Value) -> Result<Aim, Trouble> {
        // 坐标要真的像素
        line::aware();
        let mut all = monitors();
        let areas: Vec<Area> = all.iter().map(|one| of(one.all)).collect();
        let gone = |what: &str| Trouble(format!("gone:{what}"));
        let on = |r: Rect| most(&areas, of(r));
        let (n, r, window) = match what(&data["what"])? {
            What::Screen => {
                let named = |one: &Monitor| String::from_utf16_lossy(&one.name).trim_end_matches('\0').to_owned();
                let n = match data["display"].as_str() {
                    Some(name) => all.iter().position(|one| named(one) == name),
                    None => all.iter().position(|one| one.all.has(mouse())).or((!all.is_empty()).then_some(0)),
                };
                let n = n.ok_or_else(|| gone("display"))?;
                (n, all[n].all, None)
            }
            What::Area(r) => {
                let n = most(&areas, r).ok_or_else(|| gone("display"))?;
                let both = shared(areas[n], r).ok_or_else(|| gone("display"))?;
                (n, rect(both.x, both.y, both.w, both.h).round(), None)
            }
            kind => {
                let own = atlas();
                let found = windows().into_iter().map(|one| (HWND(one.id as *mut _), one.top)).filter(|(window, _)| who::pid_of(*window) != own).find(|(window, top)| match kind {
                    What::Window(id) => window.0 as isize == id,
                    _ => !top && plain(*window),
                });
                let window = found.ok_or_else(|| gone("window"))?.0;
                let r = frame_of(window);
                (on(r).ok_or_else(|| gone("window"))?, r, Some(window))
            }
        };
        Ok(Aim { screen: all.swap_remove(n), area: r, window })
    }
    /// 是这块屏上的哪里。
    pub fn inside(&self) -> Rect {
        self.area.shift(-self.screen.all.x, -self.screen.all.y)
    }
}
/// 存进 Atlas 替工具拿着的文件夹。
pub fn hold(image: &Pixels, scale: f64, data: &Value) -> Done {
    let path = held::fresh(data, "png")?;
    let bytes = image.png(scale).map_err(|_| Trouble("failed:write".into()))?;
    fs::write(&path, &bytes)?;
    Ok(json!({ "path": path, "kind": "image", "size": bytes.len(), "width": image.w, "height": image.h }))
}
/// 拍一张。单独拍窗口时没有指针。
pub fn shot(data: &Value, _: &Work) -> Done {
    let aim = Aim::find(data)?;
    line::com();
    let black = |_| Trouble("failed:capture".into());
    let image = match aim.window {
        Some(window) => grab::window(window.0 as isize, data["clear"] != false).map_err(black)?,
        None => grab::screen(&aim.screen, data["cursor"] == true).map_err(black)?.crop(aim.inside()).ok_or_else(|| Trouble("failed:capture".into()))?,
    };
    hold(&image, aim.screen.dpi, data)
}
