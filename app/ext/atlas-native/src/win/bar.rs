//! 工具的图标在 Windows 的托盘里怎么画、怎么收点击和滚轮。内容见 `bar.rs`，不碰系统的部分在 `bar_rules.rs`。
//! 资源管理器没开时放不上，等它发 `TaskbarCreated` 再放。

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    path::Path,
    sync::{LazyLock, Mutex, MutexGuard},
    time::{Duration, Instant},
};

use nsh_core::{Color as Ink, desktop::menu_icon, svg};
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{COLORREF, LPARAM, POINT, RECT, SIZE, WPARAM},
        Graphics::Gdi::*,
        System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW},
        UI::{HiDpi::*, Shell::*, WindowsAndMessaging::*},
    },
    core::{HSTRING, PWSTR, w},
};

use super::{Item, Key, Part, Square, Wanted, What, rules::{self, Sign}};
use crate::{
    hooks::{self, What as Heard},
    images,
    tools::{emit, runner::{Main, inbox, on_main}},
    windows::{ax, geometry::{Rect, screen_of}},
};

/// 图标上的事发到 `inbox()` 的消息。`WM_APP + 1` 是它自己的。
const TRAY: u32 = WM_APP + 2;
const KEY_SELECT: u32 = NIN_SELECT | NINF_KEY;
/// 听滚轮时登记的名字。
const EARS: &str = "bar";
/// 菜单是深是浅问不到（NSH 可能改成了跟 Atlas 的主题），图标用两种底上都看得清的灰。
const MENU_INK: [u8; 3] = [0x7F; 3];

/// 画出来会不会不一样，只看这些。
#[derive(PartialEq)]
struct Look {
    face: Face,
    alert: bool,
    side: i32,
    dark: bool,
}
#[derive(PartialEq)]
enum Face {
    Busy(u32),
    Part(Part),
    Own,
}

struct Bar {
    wanted: Wanted,
    id: u32,
    /// 现在画着的。`None` 是要重画。
    look: Option<Look>,
    icon: Option<Icon>,
    tip: Vec<u16>,
    /// 资源管理器收下了。
    there: bool,
}

impl Drop for Bar {
    fn drop(&mut self) {
        if self.there {
            notify(NIM_DELETE, &self.data());
        }
    }
}

thread_local! {
    static BARS: RefCell<HashMap<Key, Bar>> = RefCell::default();
    /// 滚轮攒着的，不够一格。
    static ROLLED: RefCell<(Key, i32)> = RefCell::default();
    /// 上次用键盘点是什么时候。
    static KEYED: Cell<Option<Instant>> = const { Cell::new(None) };
}
/// 要滚轮的图标在哪，单位是像素。鼠标移上来时记下，钩子里只看这个：在那里不能去问资源管理器，会拖慢整个系统的鼠标。
static SPOTS: LazyLock<Mutex<Vec<(Key, Rect)>>> = LazyLock::new(Mutex::default);

fn spots() -> MutexGuard<'static, Vec<(Key, Rect)>> {
    SPOTS.lock().unwrap_or_else(|e| e.into_inner())
}

/// 现在放着哪些。
pub fn placed(_: Main) -> Vec<Key> {
    BARS.with_borrow(|all| all.keys().cloned().collect())
}

pub fn set_all(main: Main, wanted: Vec<Wanted>) {
    BARS.with_borrow_mut(|all| all.retain(|key, _| wanted.iter().any(|w| w.key() == *key)));
    for one in wanted {
        let key = one.key();
        BARS.with_borrow_mut(|all| match all.get_mut(&key) {
            Some(bar) if bar.wanted == one => {}
            Some(bar) => {
                // 只换了菜单的不用重画
                if (&bar.wanted.icon, &bar.wanted.folder) != (&one.icon, &one.folder) {
                    bar.look = None;
                }
                bar.wanted = one;
            }
            None => {
                let id = rules::number(&key, |id| all.values().any(|bar| bar.id == id));
                all.insert(key.clone(), Bar { wanted: one, id, look: None, icon: None, tip: vec![], there: false });
            }
        });
        draw(main, &key);
    }
    listen();
}

pub fn draw(_: Main, key: &Key) {
    let shown = super::shown(key);
    BARS.with_borrow_mut(|all| {
        let Some(bar) = all.get_mut(key) else { return };
        let face = match super::square(&shown) {
            Square::Busy => Face::Busy(super::turn()),
            Square::Part(part) => Face::Part(part.clone()),
            Square::Own => Face::Own,
        };
        let look = Look { face, alert: shown.alert, side: side(), dark: dark() };
        let tip = rules::tip(&super::said(&shown, &bar.wanted.name));
        let mut changed = NOTIFY_ICON_DATA_FLAGS::default();
        // 旧图标等资源管理器抄走新的以后再放掉
        let mut old = None;
        if bar.look.as_ref() != Some(&look) {
            let Some(icon) = Icon::new(paint(&look, &bar.wanted), look.side) else { return };
            old = bar.icon.replace(icon);
            bar.look = Some(look);
            changed |= NIF_ICON;
        }
        if bar.tip != tip {
            bar.tip = tip;
            changed |= NIF_TIP | NIF_SHOWTIP;
        }
        if !bar.there || changed.0 != 0 {
            bar.show(changed);
        }
        drop(old);
    });
}

impl Bar {
    fn data(&self) -> NOTIFYICONDATAW {
        NOTIFYICONDATAW { cbSize: size_of::<NOTIFYICONDATAW>() as u32, hWnd: inbox().unwrap_or_default(), uID: self.id, ..Default::default() }
    }

    fn show(&mut self, changed: NOTIFY_ICON_DATA_FLAGS) {
        let mut data = self.data();
        data.uCallbackMessage = TRAY;
        data.hIcon = self.icon.as_ref().map(|icon| icon.0).unwrap_or_default();
        data.szTip[..self.tip.len()].copy_from_slice(&self.tip);
        data.Anonymous.uVersion = NOTIFYICON_VERSION_4;
        const ALL: NOTIFY_ICON_DATA_FLAGS = NOTIFY_ICON_DATA_FLAGS(NIF_MESSAGE.0 | NIF_ICON.0 | NIF_TIP.0 | NIF_SHOWTIP.0);
        data.uFlags = if self.there { changed } else { ALL };
        self.there = put(self.there, |what| {
            let done = notify(what, &data);
            // 改不动的，后面都要给全
            data.uFlags = ALL;
            done
        });
    }
}

fn notify(what: NOTIFY_ICON_MESSAGE, data: &NOTIFYICONDATAW) -> bool {
    unsafe { Shell_NotifyIconW(what, data) }.as_bool()
}

/// 放上去，或者换掉，返回在不在。资源管理器忙的时候改会失败，图标其实还在，再加也会失败；
/// 所以最后再改一次，改得动就当还在，不然以后每次都只去加，图标再也换不掉。
fn put(there: bool, mut send: impl FnMut(NOTIFY_ICON_MESSAGE) -> bool) -> bool {
    if there && send(NIM_MODIFY) {
        return true;
    }
    if send(NIM_ADD) {
        send(NIM_SETVERSION);
        return true;
    }
    send(NIM_MODIFY)
}

/// `inbox()` 收到的消息。都排到主线程的队里再做：资源管理器发来时，这边可能正等着它回话，`BARS` 还借着。
pub fn hear(kind: u32, w: WPARAM, l: LPARAM) {
    static REBORN: LazyLock<u32> = LazyLock::new(|| unsafe { RegisterWindowMessageW(w!("TaskbarCreated")) });
    match kind {
        TRAY => {
            let (what, id) = (l.0 as u32 & 0xFFFF, l.0 as u32 >> 16 & 0xFFFF);
            let at = POINT { x: i32::from(w.0 as u16 as i16), y: i32::from((w.0 >> 16) as u16 as i16) };
            let wanted = match what {
                NIN_SELECT | KEY_SELECT | WM_CONTEXTMENU | WM_MBUTTONUP => true,
                WM_MOUSEMOVE | NIN_POPUPOPEN => hooks::listening(EARS),
                _ => false,
            };
            if wanted {
                on_main(move |main| told(main, id, what, at));
            }
        }
        // 资源管理器重开了，以前放的它都忘了
        _ if kind == *REBORN => on_main(|main| {
            BARS.with_borrow_mut(|all| all.values_mut().for_each(|bar| bar.there = false));
            redraw(main);
        }),
        // 深浅、缩放可能变了；没变的 `draw` 自己会跳过
        WM_SETTINGCHANGE | WM_DPICHANGED | WM_DISPLAYCHANGE => on_main(redraw),
        _ => {}
    }
}

fn redraw(main: Main) {
    placed(main).iter().for_each(|key| draw(main, key));
}

/// 用户在图标上做了什么。
fn told(_: Main, id: u32, what: u32, at: POINT) {
    let found = BARS.with_borrow(|all| all.iter().find(|(_, bar)| bar.id == id).map(|(key, bar)| (key.clone(), bar.wanted.hears("middle"), bar.wanted.hears("scroll"))));
    let Some((key, middle, scroll)) = found else { return };
    match what {
        // 按一次回车系统会说两次，不管第二次，不然小窗开了又关
        KEY_SELECT if KEYED.replace(Some(Instant::now())).is_some_and(|last| last.elapsed() < Duration::from_millis(300)) => {}
        NIN_SELECT | KEY_SELECT => {
            if let Some(at) = place(id, at) {
                tell(&key, "bar", at);
            }
        }
        WM_CONTEXTMENU => open_menu(&key, at),
        WM_MBUTTONUP if middle => tell(&key, "barMiddle", json!({})),
        WM_MOUSEMOVE | NIN_POPUPOPEN if scroll => remember(&key, id, at),
        _ => {}
    }
}

/// 是哪个图标的事，跟着一起说。
fn tell(key: &Key, name: &'static str, mut what: Value) {
    what["which"] = json!(key.1);
    emit(&key.0, name, what);
}

/// 图标在哪，单位是像素。
fn frame(id: u32) -> Option<Rect> {
    let which = NOTIFYICONIDENTIFIER { cbSize: size_of::<NOTIFYICONIDENTIFIER>() as u32, hWnd: inbox()?, uID: id, ..Default::default() };
    let r = unsafe { Shell_NotifyIconGetRect(&which) }.ok()?;
    Some(rect(r)).filter(|r| r.w > 0.0 && r.h > 0.0)
}
fn rect(r: RECT) -> Rect {
    Rect { x: r.left.into(), y: r.top.into(), w: (r.right - r.left).into(), h: (r.bottom - r.top).into() }
}

/// 图标在哪，和它在的那块屏去掉任务栏的地方，单位是点。问不到图标就用点的地方。
fn place(id: u32, at: POINT) -> Option<Value> {
    let icon = frame(id).unwrap_or(Rect { x: at.x.into(), y: at.y.into(), w: 1.0, h: 1.0 });
    let screens = ax::screens();
    let i = screen_of(&screens, icon);
    let all: Vec<_> = screens.iter().map(|s| (s.frame, ax::scale_at(s.frame.x + s.frame.w / 2.0, s.frame.y + s.frame.h / 2.0))).collect();
    let (&(whole, scale), corner) = (all.get(i)?, *rules::corners(&all).get(i)?);
    let points = |r: Rect| json!({ "x": corner.0 + (r.x - whole.x) / scale, "y": corner.1 + (r.y - whole.y) / scale, "width": r.w / scale, "height": r.h / scale });
    Some(json!({ "icon": points(icon), "screen": points(screens[i].area) }))
}

/// 托盘不给滚轮，只好听全局的鼠标；没有图标要就不听。
fn listen() {
    let wanted = BARS.with_borrow(|all| {
        let scroll = |key: &Key| all.get(key).is_some_and(|bar| bar.wanted.hears("scroll"));
        spots().retain(|(key, _)| scroll(key));
        all.keys().any(scroll)
    });
    if wanted == hooks::listening(EARS) {
        return;
    }
    if !wanted {
        return hooks::forget(EARS);
    }
    hooks::listen(EARS, false, true, |event| {
        if let Heard::Scroll(by) = event.what {
            let (x, y) = (event.x, event.y);
            let hit = spots().iter().find(|(_, r)| r.contains(x, y)).map(|(key, _)| key.clone());
            if let Some(key) = hit {
                on_main(move |_| rolled(key, by, x, y));
            }
        }
        false
    });
}

/// 鼠标到了图标上，记下它在哪。还在记着的地方里就不用再问。
fn remember(key: &Key, id: u32, at: POINT) {
    let inside = |r: &Rect| r.contains(at.x.into(), at.y.into());
    if spots().iter().any(|(one, r)| one == key && inside(r)) {
        return;
    }
    let Some(now) = frame(id) else { return };
    let mut all = spots();
    // 图标挪过，别人以前的位置可能正好是这里
    all.retain(|(one, r)| one != key && !inside(r));
    all.push((key.clone(), now));
}

fn rolled(key: Key, by: i32, x: f64, y: f64) {
    let Some(id) = BARS.with_borrow(|all| all.get(&key).map(|bar| bar.id)) else { return };
    // 记着的位置可能过时了：图标挪了，或者收进了“^”
    if frame(id).is_some_and(|now| !now.contains(x, y)) {
        return spots().retain(|(one, _)| *one != key);
    }
    let steps = ROLLED.with_borrow_mut(|(last, kept)| {
        let (steps, rest) = rules::notches(if *last == key { *kept } else { 0 }, by);
        (*last, *kept) = (key.clone(), rest);
        steps
    });
    if steps != 0 {
        tell(&key, "barScroll", json!({ "steps": steps }));
    }
}

/// 小图标的边长。隐藏窗口在主屏，任务栏也在。
fn side() -> i32 {
    unsafe { GetSystemMetricsForDpi(SM_CXSMICON, inbox().map_or(96, |window| GetDpiForWindow(window)).max(96)) }.max(1)
}

/// 任务栏是深色的。
fn dark() -> bool {
    let (mut light, mut size) = (0_u32, size_of::<u32>() as u32);
    let read = unsafe { RegGetValueW(HKEY_CURRENT_USER, w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"), w!("SystemUsesLightTheme"), RRF_RT_REG_DWORD, None, Some((&raw mut light).cast()), Some(&mut size)) };
    !(read.is_ok() && light == 1)
}

// 画 ——————————————————————————————————————————————
// 图都是 `边长 × 边长`，从上到下，一格四个字节：蓝、绿、红、浓淡，颜色已经乘过浓淡。

/// 一个小方块。画不出来的画工具的图标，工具的也读不出来就画通用的。
fn paint(look: &Look, wanted: &Wanted) -> Vec<u8> {
    let side = look.side as u32;
    let red = Some(super::Color::Red);
    let (drawn, color) = match &look.face {
        Face::Busy(turn) => (shape(&rules::busy(*turn), side), None),
        Face::Part(Part { what: What::Image(image), .. }) => {
            if let Some(image) = super::bytes(&wanted.folder, image).and_then(|data| picture(&data, side)) {
                return image;
            }
            (None, None)
        }
        Face::Part(part) => (one(&part.what, &wanted.folder, side), if part.alert { red } else { part.color }),
        Face::Own => (None, None),
    };
    let own = || wanted.icon.as_deref().and_then(|path| picture(&std::fs::read(path).ok()?, side));
    let mut out = drawn.or_else(own).unwrap_or_else(|| symbol("app", side));
    tint(&mut out, rules::shade(if look.alert { red } else { color }, look.dark), 255);
    out
}

fn tint(image: &mut [u8], [r, g, b]: [u8; 3], a: u8) {
    menu_icon::tint(image, Ink::rgba(r, g, b, a));
}

/// 要上色的一样东西。放不下、读不出来是 `None`。
fn one(what: &What, folder: &Path, side: u32) -> Option<Vec<u8>> {
    match what {
        What::Symbol(name) => Some(symbol(name, side)),
        What::Icon(path) => picture(&super::bytes(folder, path)?, side),
        What::Text(text) => words(text.trim(), side),
        What::Graph(_) | What::Meter(_) | What::Ring(_) => shape(&rules::shape(what)?, side),
        // 两行字一个小方块放不下
        What::Lines(_) | What::Image(_) => None,
    }
}

fn shape(text: &str, side: u32) -> Option<Vec<u8>> {
    picture(text.as_bytes(), side)
}

/// SVG 或别的图，等比放进小方块。
fn picture(data: &[u8], side: u32) -> Option<Vec<u8>> {
    if svg::sniff(data) {
        let mut drawn = svg::rasterize(data, side).ok()?;
        drawn.pixels.as_chunks_mut::<4>().0.iter_mut().for_each(|one| one.swap(0, 2));
        return Some(menu_icon::canvas(&drawn.pixels, drawn.width, drawn.height, side));
    }
    // 先由系统缩到这么大，再取出一格格的颜色
    let small = images::thumbnail(data, side.into())?;
    let (wide, tall) = images::pixels(&small)?;
    let dib = images::to_dib(&small)?;
    let rows = dib.get(size_of::<BITMAPV5HEADER>()..)?.chunks_exact(wide as usize * 4).rev();
    let pixels: Vec<u8> = rows.flatten().copied().collect::<Vec<_>>().as_chunks::<4>().0.iter().flat_map(|&[b, g, r, a]| {
        let part = |v: u8| ((u16::from(v) * u16::from(a) + 127) / 255) as u8;
        [part(b), part(g), part(r), a]
    }).collect();
    Some(menu_icon::canvas(&pixels, wide as u32, tall as u32, side))
}

/// 系统符号。对照表里没有、图标字体没装，画一个圆点，不空着。
fn symbol(name: &str, side: u32) -> Vec<u8> {
    let drawn = match rules::sign(name) {
        Some(Sign::Number(number)) => words(number, side),
        // Windows 11 和 10 各带一种，码位一样
        Some(Sign::Glyph(sign)) => ["Segoe Fluent Icons", "Segoe MDL2 Assets"].into_iter().find_map(|font| letters(&sign.to_string(), font, true, [side as i32], side)),
        None => None,
    };
    drawn.or_else(|| shape(&rules::dot(), side)).unwrap_or_else(|| vec![0; (side * side * 4) as usize])
}

/// 一两个字，从方块那么高缩到一半，放得下就画。
fn words(text: &str, side: u32) -> Option<Vec<u8>> {
    letters(text, "Segoe UI", false, (side.div_ceil(2) as i32..=side as i32).rev(), side)
}

/// 用完放掉的字体和位图。
struct Thing(HGDIOBJ);
impl Drop for Thing {
    fn drop(&mut self) {
        _ = unsafe { DeleteObject(self.0) };
    }
}
struct Canvas(HDC);
impl Drop for Canvas {
    fn drop(&mut self) {
        _ = unsafe { DeleteDC(self.0) };
    }
}

/// 黑底白字画在大一倍的纸上，多白就是多浓，再挪到正中。`exact` 是一定要这种字体里的字。
fn letters(text: &str, font: &str, exact: bool, sizes: impl IntoIterator<Item = i32>, side: u32) -> Option<Vec<u8>> {
    let text: Vec<u16> = text.encode_utf16().collect();
    let name = HSTRING::from(font);
    let wide = side as usize * 2;
    let (paper, bits) = bitmap(wide, &vec![0; wide * wide * 4])?;
    for size in sizes {
        unsafe {
            // 声明在画布前面：画布先放掉，字体才删得掉
            let weight = if exact { FW_NORMAL } else { FW_SEMIBOLD };
            let pen = Thing(CreateFontW(-size, 0, 0, 0, weight.0 as i32, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, 0, &name).into());
            let canvas = Canvas(CreateCompatibleDC(None));
            SelectObject(canvas.0, pen.0);
            if exact {
                // 没装的字体，系统会悄悄换成别的
                let (mut used, mut glyphs) = ([0; 64], vec![0; text.len()]);
                GetTextFaceW(canvas.0, Some(&mut used));
                GetGlyphIndicesW(canvas.0, &HSTRING::from_wide(&text), text.len() as i32, glyphs.as_mut_ptr(), GGI_MARK_NONEXISTING_GLYPHS);
                if used.split(|one| *one == 0).next() != Some(&*name) || glyphs.contains(&0xFFFF) {
                    return None;
                }
            }
            let mut room = SIZE::default();
            _ = GetTextExtentPoint32W(canvas.0, &text, &mut room);
            if room.cx > side as i32 {
                continue;
            }
            SelectObject(canvas.0, paper.0);
            SetBkMode(canvas.0, TRANSPARENT);
            SetTextColor(canvas.0, COLORREF(0xFF_FFFF));
            _ = TextOutW(canvas.0, side as i32 / 2, side as i32 / 4, &text);
            _ = GdiFlush();
            let drawn = std::slice::from_raw_parts(bits, wide * wide * 4);
            let ink: Vec<u8> = drawn.chunks_exact(wide * 4).rev().flat_map(|row| row.chunks_exact(4).map(|one| one[1])).collect();
            return rules::centered(&ink, wide, side as usize);
        }
    }
    None
}

/// 32 位的方图，和它的格子在哪。格子从最下面一行开始放，菜单只认这种。
fn bitmap(side: usize, image: &[u8]) -> Option<(Thing, *mut u8)> {
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: side as i32, biHeight: side as i32, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() },
        ..Default::default()
    };
    let mut bits = std::ptr::null_mut();
    unsafe {
        let made = Thing(CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?.into());
        if bits.is_null() {
            return None;
        }
        // SAFETY: 系统刚给的，正好这么大
        let out = std::slice::from_raw_parts_mut(bits.cast::<u8>(), side * side * 4);
        out.chunks_exact_mut(side * 4).zip(image.chunks_exact(side * 4).rev()).for_each(|(to, from)| to.copy_from_slice(from));
        Some((made, bits.cast()))
    }
}

/// 用完放掉的图标。
struct Icon(HICON);
impl Drop for Icon {
    fn drop(&mut self) {
        _ = unsafe { DestroyIcon(self.0) };
    }
}
impl Icon {
    fn new(mut image: Vec<u8>, side: i32) -> Option<Icon> {
        // 图标要没乘过浓淡的颜色
        for [b, g, r, a] in image.as_chunks_mut::<4>().0 {
            if *a > 0 {
                [b, g, r].into_iter().for_each(|v| *v = ((u16::from(*v) * 255 + u16::from(*a) / 2) / u16::from(*a)).min(255) as u8);
            }
        }
        let (color, _) = bitmap(side as usize, &image)?;
        // 有浓淡的图不看遮罩，但一定要给；每行凑成双字节
        let blank = vec![0_u8; (side as usize).div_ceil(16) * 2 * side as usize];
        unsafe {
            let mask = CreateBitmap(side, side, 1, 1, Some(blank.as_ptr().cast()));
            let mask = (Thing(mask.into()), mask);
            CreateIconIndirect(&ICONINFO { fIcon: true.into(), hbmMask: mask.1, hbmColor: HBITMAP(color.0.0), ..Default::default() }).ok().map(Icon)
        }
    }
}

// 菜单 ————————————————————————————————————————————

fn open_menu(key: &Key, at: POINT) {
    // 菜单开着时主线程在它的循环里，别的事照做，所以先抄一份，不能借着 `BARS` 进去
    let Some((items, folder)) = BARS.with_borrow(|all| all.get(key).map(|bar| (bar.wanted.items.clone(), bar.wanted.folder.clone()))) else { return };
    let (Some(window), Some(menu)) = (inbox(), Menu::new(&items, &folder, side() as u32)) else { return };
    let picked = unsafe {
        // 不到最前面，点别处菜单不会收
        _ = SetForegroundWindow(window);
        let picked = TrackPopupMenuEx(menu.menu, (TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON).0, at.x, at.y, window, None);
        // 微软文档里要的，不然下一次菜单会一闪就没
        _ = PostMessageW(Some(window), WM_NULL, WPARAM(0), LPARAM(0));
        picked.0
    };
    // 0 是什么都没选
    if let Some(id) = (picked as usize).checked_sub(1).and_then(|i| menu.ids.get(i)) {
        tell(key, "barItem", json!({ "id": id }));
    }
}

struct Menu {
    menu: HMENU,
    /// 第几项是哪个编号，从 1 数。
    ids: Vec<String>,
    /// 菜单不管它们，要自己留着，菜单没了再放。
    pictures: Vec<Thing>,
}
impl Drop for Menu {
    fn drop(&mut self) {
        // 子菜单跟着一起没
        _ = unsafe { DestroyMenu(self.menu) };
    }
}
impl Menu {
    fn new(items: &[Item], folder: &Path, side: u32) -> Option<Menu> {
        let mut made = Menu { menu: unsafe { CreatePopupMenu() }.ok()?, ids: vec![], pictures: vec![] };
        made.fill(made.menu, items, folder, side);
        Some(made)
    }

    fn fill(&mut self, menu: HMENU, items: &[Item], folder: &Path, side: u32) {
        for (at, item) in items.iter().enumerate() {
            let mut row = MENUITEMINFOW { cbSize: size_of::<MENUITEMINFOW>() as u32, fMask: MIIM_FTYPE | MIIM_STATE, ..Default::default() };
            let mut text: Vec<u16> = rules::row(item).encode_utf16().chain([0]).collect();
            let plain = item.id.is_empty() && item.items.is_empty();
            if plain && item.title.is_empty() {
                row.fType = MFT_SEPARATOR;
            } else {
                row.fMask |= MIIM_STRING;
                row.dwTypeData = PWSTR(text.as_mut_ptr());
                // 只有字的是小标题
                row.fState = if plain || item.off { MFS_DISABLED } else { MFS_ENABLED } | if item.on { MFS_CHECKED } else { MFS_UNCHECKED };
            }
            if !item.items.is_empty() {
                let Ok(below) = (unsafe { CreatePopupMenu() }) else { continue };
                self.fill(below, &item.items, folder, side);
                row.fMask |= MIIM_SUBMENU;
                row.hSubMenu = below;
            } else if !item.id.is_empty() {
                self.ids.push(item.id.clone());
                row.fMask |= MIIM_ID;
                row.wID = self.ids.len() as u32;
            }
            if let Some((picture, _)) = (!plain).then(|| face(item, folder, side)).flatten().and_then(|image| bitmap(side as usize, &image)) {
                row.fMask |= MIIM_BITMAP;
                row.hbmpItem = HBITMAP(picture.0.0);
                self.pictures.push(picture);
            }
            if unsafe { InsertMenuItemW(menu, at as u32, true, &row) }.is_err() && !row.hSubMenu.is_invalid() {
                // 没接上的，总菜单没的时候不会带走它
                _ = unsafe { DestroyMenu(row.hSubMenu) };
            }
        }
    }
}

/// 一项左边的图。变灰的，系统不会替我们把图也变淡。
fn face(item: &Item, folder: &Path, side: u32) -> Option<Vec<u8>> {
    let faint = if item.off { 110 } else { 255 };
    if let Some(mut image) = item.image.as_deref().and_then(|image| picture(&super::bytes(folder, image)?, side)) {
        menu_icon::fade(&mut image, f32::from(faint) / 255.0);
        return Some(image);
    }
    let mut image = match (&item.symbol, &item.icon) {
        (Some(name), _) if !name.is_empty() => symbol(name, side),
        // 读不出来的给一个圆点
        (_, Some(path)) => std::fs::read(path).ok().and_then(|data| picture(&data, side)).unwrap_or_else(|| symbol("", side)),
        _ => return None,
    };
    tint(&mut image, MENU_INK, faint);
    Some(image)
}

/// 都不往托盘里放东西。
#[cfg(test)]
mod tests {
    use super::*;

    fn wanted() -> Wanted {
        serde_json::from_value(json!({ "tool": "a.b", "icon": null, "folder": "C:\\nowhere", "name": "名字", "items": [] })).unwrap()
    }
    fn drawn(part: Value, dark: bool, side: i32) -> Vec<u8> {
        paint(&Look { face: Face::Part(serde_json::from_value(part).unwrap()), alert: false, side, dark }, &wanted())
    }
    /// 画了几格，和最浓的那格的颜色（红、绿、蓝）和浓淡。
    fn ink(image: &[u8]) -> (usize, [u8; 3], u8) {
        let all = image.as_chunks::<4>().0;
        let most = all.iter().max_by_key(|one| one[3]).unwrap();
        (all.iter().filter(|one| one[3] > 0).count(), [most[2], most[1], most[0]], most[3])
    }

    #[test]
    fn paints_every_kind_in_its_color() {
        for side in [16, 20, 24, 32] {
            for part in [json!({ "symbol": "gearshape" }), json!({ "symbol": "no.such" }), json!({ "symbol": "28.calendar" }), json!({ "text": "5" }), json!({ "text": "37%" }), json!({ "ring": 0.4 }), json!({ "meter": 0.4 }), json!({ "graph": [0.1, 1.0] }), json!({ "lines": ["a", "b"] }), json!({ "icon": "gone.svg" }), json!({ "image": "gone.png" })] {
                let image = drawn(part.clone(), true, side);
                assert_eq!(image.len() as i32, side * side * 4);
                let (count, color, thick) = ink(&image);
                assert!(count > 3 && (count as i32) < side * side, "{part} {side}：{count}");
                assert!(thick > 100, "{part} {side}：{thick}");
                // 颜色乘过浓淡，所以白的和浓淡一样
                assert_eq!((color, ink(&drawn(part.clone(), false, side)).1), ([thick; 3], [0; 3]), "{part} {side}");
            }
        }
        let green = ink(&drawn(json!({ "ring": 1.0, "color": "green" }), true, 32)).1;
        assert_eq!(green, rules::shade(Some(super::super::Color::Green), true));
        let red = ink(&drawn(json!({ "ring": 1.0, "color": "green", "alert": true }), true, 32)).1;
        assert_eq!(red, rules::shade(Some(super::super::Color::Red), true));
    }

    #[test]
    fn keeps_the_colors_of_a_picture() {
        let red = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="red"/></svg>"#;
        assert_eq!(picture(red.as_bytes(), 16).unwrap()[..4], [0, 0, 255, 255]);
        // 一格半透明的红，PNG
        let png = nsh_core::image::rgba_png(1, 1, &[255, 0, 0, 128]);
        let [b, g, r, a] = picture(&png, 16).unwrap()[..4] else { panic!() };
        assert_eq!((b, g, a), (0, 0, 128));
        assert!((127..=129).contains(&r), "{r}");
        assert_eq!(picture(b"not a picture", 16), None);
    }

    #[test]
    fn leaves_out_words_that_do_not_fit() {
        assert!(words("88", 16).is_some());
        assert_eq!((words("88888888", 16), words("", 16)), (None, None));
        assert_eq!(letters("a", "No Such Font", true, [16], 16), None);
    }

    #[test]
    fn makes_an_icon() {
        let icon = Icon::new(drawn(json!({ "ring": 0.5 }), true, 20), 20).unwrap();
        let mut about = ICONINFO::default();
        unsafe { GetIconInfo(icon.0, &mut about) }.unwrap();
        let (_mask, color) = (Thing(about.hbmMask.into()), Thing(about.hbmColor.into()));
        let mut size = BITMAP::default();
        unsafe { GetObjectW(color.0, size_of::<BITMAP>() as i32, Some((&raw mut size).cast())) };
        assert_eq!((size.bmWidth, size.bmHeight), (20, 20));
    }

    #[test]
    fn builds_the_menu() {
        let items: Vec<Item> = serde_json::from_value(json!([
            { "title": "小标题" },
            { "id": "a", "title": "复制 & 粘贴", "symbol": "doc.on.doc", "keys": "mod+c", "on": true },
            {},
            { "title": "更多", "symbol": "ellipsis", "items": [{ "id": "b", "title": "里面", "symbol": "no.such", "off": true }] },
            { "id": "c", "title": "最后", "icon": "C:\\gone.svg" },
        ])).unwrap();
        let menu = Menu::new(&items, Path::new(""), 16).unwrap();
        assert_eq!((menu.ids.as_slice(), menu.pictures.len()), (["a", "b", "c"].map(String::from).as_slice(), 4));
        unsafe {
            assert_eq!(GetMenuItemCount(Some(menu.menu)), 5);
            assert_eq!((GetMenuItemID(menu.menu, 1), GetMenuItemID(menu.menu, 4)), (1, 3));
            assert_eq!(GetMenuItemID(GetSubMenu(menu.menu, 3), 0), 2);
            let state = |at| GetMenuState(menu.menu, at, MF_BYPOSITION);
            assert!(state(0) & MF_GRAYED.0 != 0 && state(1) & MF_CHECKED.0 != 0 && state(2) & MF_SEPARATOR.0 != 0);
            let mut text = [0; 64];
            let long = GetMenuStringW(menu.menu, 1, Some(&mut text), MF_BYPOSITION) as usize;
            assert_eq!(String::from_utf16_lossy(&text[..long]), "复制 && 粘贴\tCtrl+C");
        }
        let raw = menu.menu;
        drop(menu);
        assert!(!unsafe { IsMenu(raw) }.as_bool());
    }

    /// 假的资源管理器：记下叫了什么，照 `answer` 回。
    fn run(there: bool, mut answer: impl FnMut(NOTIFY_ICON_MESSAGE) -> bool) -> (bool, Vec<NOTIFY_ICON_MESSAGE>) {
        let mut asked = vec![];
        let there = put(there, |what| { asked.push(what); answer(what) });
        (there, asked)
    }

    #[test]
    fn puts_an_icon_up_and_keeps_it() {
        assert_eq!(run(false, |_| true), (true, vec![NIM_ADD, NIM_SETVERSION]));
        assert_eq!(run(true, |_| true), (true, vec![NIM_MODIFY]));
        // 忙了一下：改失败，加也失败，再改就成
        let mut busy = true;
        assert_eq!(run(true, |what| what == NIM_MODIFY && !std::mem::take(&mut busy)), (true, vec![NIM_MODIFY, NIM_ADD, NIM_MODIFY]));
        // 资源管理器没开
        assert_eq!(run(false, |_| false), (false, vec![NIM_ADD, NIM_MODIFY]));
    }
}
