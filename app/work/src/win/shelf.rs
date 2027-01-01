//! 暂存架：拖着东西晃一晃就出来的小窗，收文件、文字、图片，再拖出去。每个工具各有一个，内容记在那个工具自己的文件夹里。
//! 和 `app/senses/Shelf.swift` 一样，规则和排版在 `shelf_rules.rs`，拖进拖出在 `shelf_carry.rs`。没在真机上跑过。
//!
//! 窗口在这件活自己的线程上，消息循环也在这里。拖动、右键菜单时系统会在里面另转一圈，窗口的函数会套着再进来，
//! 所以 `RefCell` 借了要马上还，不能借着去叫会转圈的函数。

use std::{
    cell::{Cell, RefCell},
    collections::{BTreeSet, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{Arc, LazyLock, Mutex, MutexGuard, atomic::{AtomicBool, Ordering}, mpsc},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::*,
        Graphics::{Dwm::*, Gdi::*},
        System::{LibraryLoader::GetModuleHandleW, Ole::{OleFlushClipboard, OleInitialize, OleSetClipboard, OleUninitialize, RegisterDragDrop, RevokeDragDrop}, Threading::GetCurrentThreadId},
        UI::{Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW}, Controls::*, HiDpi::*, Input::KeyboardAndMouse::*, Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_RESIZETOFIT, ShellExecuteW}, WindowsAndMessaging::*},
    },
    core::{BOOL, HSTRING, PCWSTR, PWSTR, w},
};

use super::{Job, once, shelf_carry as carry, shelf_rules::*, shelf_share, stays};
use crate::{Done, Trouble, Work};

/// 晃过了。
const SHAKEN: u32 = WM_APP + 1;
/// 探过了，真的拖着东西。
pub const DRAGGED: u32 = WM_APP + 2;
/// 一张小图好了，`LPARAM` 是 `Box<(编号, 图)>`。
const PICTURED: u32 = WM_APP + 3;
/// 工具在别的线程上说的，`LPARAM` 是那边等着的 `Value`。
const ASKED: u32 = WM_APP + 4;
/// 又开了一个，这个让开。
const REPLACED: u32 = WM_APP + 5;
/// 要分享的准备好了，`LPARAM` 是 `Box<shelf_share::Ready>`。
pub const SHARED: u32 = WM_APP + 6;
const TICK: usize = 1;
const PROBED: usize = 2;
const LINE: f64 = 6.0;

/// 开着的，按工具的数据文件夹找：每个工具都不一样，也是 Atlas 写的。
static ALL: LazyLock<Mutex<HashMap<String, isize>>> = LazyLock::new(Mutex::default);
fn all() -> MutexGuard<'static, HashMap<String, isize>> {
    ALL.lock().unwrap_or_else(|e| e.into_inner())
}
fn window_of(home: &str) -> Option<HWND> {
    all().get(home).map(|window| HWND(*window as _))
}
fn home(data: &Value) -> Result<String, Trouble> {
    data["home"].as_str().filter(|home| !home.is_empty()).map(str::to_owned).ok_or_else(|| Trouble("failed:home".into()))
}
fn wait_for(most: Duration, ready: impl Fn() -> bool) -> bool {
    let until = Instant::now() + most;
    while !ready() {
        if Instant::now() > until {
            return false;
        }
        thread::sleep(Duration::from_millis(20));
    }
    true
}

/// 工具说的话交给它自己的那一个。刚开的、程序刚重启的，窗口可能还没好，等它一下。
fn with(data: &Value, what: usize) -> Done {
    let home = home(data)?;
    wait_for(Duration::from_secs(2), || window_of(&home).is_some());
    let window = window_of(&home).ok_or_else(|| Trouble("failed:restarted".into()))?;
    // SAFETY: 等到那边处理完才返回，`data` 一直活着；窗口没了就马上返回
    unsafe { SendMessageW(window, ASKED, Some(WPARAM(what)), Some(LPARAM(data as *const Value as isize))) };
    Ok(json!(true))
}
fn add(data: &Value, _: &Work) -> Done {
    with(data, 0)
}
fn toggle(data: &Value, _: &Work) -> Done {
    with(data, 1)
}
fn clear(data: &Value, _: &Work) -> Done {
    with(data, 2)
}

fn open(data: &Value, work: &Work) -> Done {
    let home = home(data)?;
    if let Some(old) = window_of(&home) {
        // SAFETY: 只发一个消息，窗口已经没了也没关系
        _ = unsafe { PostMessageW(Some(old), REPLACED, WPARAM(0), LPARAM(0)) };
        wait_for(Duration::from_secs(2), || window_of(&home).is_none());
    }
    // SAFETY: 这条线程是这件活自己的；开了几次就关几次，窗口、钩子都在关掉 OLE 以前放掉
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        OleInitialize(None).map_err(carry::trouble)?;
        let done = Shelf::run(&home, data, work);
        OleUninitialize();
        done
    }
}

/// 颜色、字体，换了深浅、换了屏就重做。
struct Look {
    scale: f64,
    back: u32,
    text: u32,
    sub: u32,
    picked: u32,
    /// 件名、上面那行、空架子上的字、按钮的图、件的大图。
    fonts: [HFONT; 5],
}
impl Look {
    fn new(scale: f64, chinese: bool) -> Self {
        let light = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize").and_then(|key| key.get_value::<u32, _>("AppsUseLightTheme")).unwrap_or(1) != 0;
        let [back, text, sub, picked] = if light { [0xfff9f9f9, 0xff1b1b1b, 0xff5f5f5f, 0xffe2e2e2] } else { [0xff2b2b2b, 0xfff3f3f3, 0xffb4b4b4, 0xff474747] };
        let mut look = Self { scale, back, text, sub, picked, fonts: Default::default() };
        let mut contrast = HIGHCONTRASTW { cbSize: size_of::<HIGHCONTRASTW>() as u32, ..Default::default() };
        // SAFETY: 大小照实写了；颜色都是只读的
        unsafe {
            if SystemParametersInfoW(SPI_GETHIGHCONTRAST, contrast.cbSize, Some((&raw mut contrast).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)).is_ok() && contrast.dwFlags.contains(HCF_HIGHCONTRASTON) {
                let of = |which| { let c = GetSysColor(which); 0xff00_0000 | (c & 255) << 16 | c & 0xff00 | c >> 16 & 255 };
                (look.back, look.text, look.sub, look.picked) = (of(COLOR_WINDOW), of(COLOR_WINDOWTEXT), of(COLOR_WINDOWTEXT), of(COLOR_BTNFACE));
            }
        }
        let words = if chinese { w!("Microsoft YaHei UI") } else { w!("Segoe UI") };
        // 10 和 11 都有的系统图标字体
        let signs = w!("Segoe MDL2 Assets");
        look.fonts = [(words, 11.0, 400), (words, 12.0, 500), (words, 13.0, 400), (signs, 13.0, 400), (signs, 30.0, 400)].map(|(face, size, weight)| {
            // SAFETY: 名字都是写死的，以零结尾
            unsafe { CreateFontW(-(size * scale).round() as i32, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, 0, face) }
        });
        look
    }
}
impl Drop for Look {
    fn drop(&mut self) {
        for font in self.fonts {
            // SAFETY: 自己建的，画完都换下来了
            _ = unsafe { DeleteObject(font.into()) };
        }
    }
}

#[derive(Default)]
struct View {
    scroll: f64,
    picked: Picked,
    hot: Option<Spot>,
    /// 按在哪、按下时指针在哪。
    pressed: Option<(Spot, i32, i32)>,
}

pub struct Shelf {
    pub window: Cell<HWND>,
    probe: Cell<HWND>,
    tips: Cell<HWND>,
    /// 提示的字，系统要看的时候还得在。
    tip: RefCell<Vec<u16>>,
    work: Work,
    chinese: bool,
    list: PathBuf,
    pub own: PathBuf,
    /// 读坏了就不写，免得把原来的盖掉。
    readable: bool,
    store: RefCell<Kept>,
    /// 每一件现在在哪，找不到的是空的。重画时不再问硬盘。
    places: RefCell<HashMap<String, Option<PathBuf>>>,
    pictures: RefCell<HashMap<String, Picture>>,
    drawing: RefCell<HashSet<String>>,
    artist: mpsc::Sender<(String, PathBuf, i32)>,
    look: RefCell<Look>,
    view: RefCell<View>,
    keep_after: Cell<bool>,
    ear: RefCell<Option<Ear>>,
    shown: Arc<AtomicBool>,
    /// 正从这里拖出去：自己不收自己的。
    pub carrying: Cell<bool>,
    /// 自己在挪窗口，大小已经按那块屏算好了。
    placing: Cell<bool>,
    replaced: Cell<bool>,
}

impl Shelf {
    /// 开好窗口，一直听到不要了。
    unsafe fn run(home: &str, data: &Value, work: &Work) -> Done {
        let folder = PathBuf::from(home);
        let list = folder.join("shelf.json");
        let kept = match fs::read(&list) {
            Ok(text) => serde_json::from_slice(&text).ok(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(Kept::default()),
            Err(_) => None,
        };
        let chinese = data["language"].as_str().is_some_and(|tag| tag.starts_with("zh"));
        let (artist, wanted) = mpsc::channel();
        let shelf = Rc::new(Shelf {
            window: Cell::default(), probe: Cell::default(), tips: Cell::default(), tip: RefCell::default(), work: work.clone(), chinese, list, own: folder.join("shelf"),
            readable: kept.is_some(), store: RefCell::new(kept.unwrap_or_default()), places: RefCell::default(), pictures: RefCell::default(), drawing: RefCell::default(), artist,
            look: RefCell::new(Look::new(1.0, chinese)), view: RefCell::default(), keep_after: Cell::new(false), ear: RefCell::default(), shown: Arc::default(), carrying: Cell::new(false), placing: Cell::new(false), replaced: Cell::new(false),
        });
        // SAFETY: 窗口在这条线程上建、在这条线程上关；`shelf` 比两个窗口都活得久，关窗口以前先把指针拿掉
        unsafe {
            let class = register();
            let name = HSTRING::from(shelf.words("暂存架", "Shelf"));
            let window = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, class, &name, WS_POPUP | WS_THICKFRAME, 0, 0, 300, 220, None, None, None, None).map_err(carry::trouble)?;
            shelf.window.set(window);
            SetWindowLongPtrW(window, GWLP_USERDATA, Rc::as_ptr(&shelf) as isize);
            dress(window);
            // 建窗口时还没有指针，边框是系统算的，再算一次
            _ = SetWindowPos(window, None, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            // 几乎看不见的一小块：晃的时候放到指针下面，系统来问它收不收，才是真的拖着东西，不是在选字或者挪窗口
            let probe = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED, class, w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None);
            if let Ok(probe) = probe {
                shelf.probe.set(probe);
                _ = SetLayeredWindowAttributes(probe, COLORREF(0), 1, LWA_ALPHA);
                _ = RegisterDragDrop(probe, &carry::probe(window));
            }
            let taken = RegisterDragDrop(window, &carry::door(&shelf));
            shelf.tips.set(tips(window));
            paint_pictures(window, wanted);
            SetTimer(Some(window), TICK, 100, None);
            shelf.set(&data["now"]);
            all().insert(home.to_owned(), window.0 as isize);
            shelf.count(&[]);
            if !shelf.readable {
                work.say(json!({ "problem": "failed:shelf" }));
            }
            let done = match taken {
                Ok(()) => {
                    let mut message = MSG::default();
                    while GetMessageW(&mut message, None, 0, 0).0 > 0 {
                        _ = TranslateMessage(&message);
                        DispatchMessageW(&message);
                    }
                    if shelf.replaced.get() { Err(Trouble("failed:replaced".into())) } else { Ok(Value::Null) }
                }
                Err(error) => Err(carry::trouble(error)),
            };
            shelf.ear.take();
            all().remove(home);
            _ = RevokeDragDrop(window);
            _ = RevokeDragDrop(shelf.probe.get());
            _ = DestroyWindow(shelf.probe.get());
            _ = DestroyWindow(shelf.tips.get());
            SetWindowLongPtrW(window, GWLP_USERDATA, 0);
            _ = DestroyWindow(window);
            done
        }
    }
    fn words(&self, zh: &'static str, en: &'static str) -> &'static str {
        if self.chinese { zh } else { en }
    }

    // 架子上有什么

    fn save(&self) {
        if !self.readable {
            return;
        }
        let write = || -> Result<(), Trouble> {
            fs::create_dir_all(self.list.parent().unwrap_or(Path::new("")))?;
            let draft = self.list.with_extension("json.new");
            fs::write(&draft, serde_json::to_vec(&*self.store.borrow())?)?;
            Ok(fs::rename(&draft, &self.list)?)
        };
        if let Err(trouble) = write() {
            self.problem(&trouble);
        }
    }
    pub fn problem(&self, trouble: &Trouble) {
        self.work.say(json!({ "problem": trouble.0 }));
    }
    /// `handed` 是用户亲手拖进来的，Atlas 看到就算他交给了这个工具；工具自己放上来的不算。
    fn count(&self, handed: &[&str]) {
        let count = self.store.borrow().items.len();
        self.work.say(if handed.is_empty() { json!({ "count": count }) } else { json!({ "count": count, "handed": handed }) });
    }
    pub fn add(&self, new: Vec<Item>, handed: bool) {
        let have: HashSet<String> = self.places.borrow().values().flatten().map(|path| path.to_string_lossy().to_lowercase()).collect();
        let paths: Vec<&str> = new.iter().filter_map(|one| one.path.as_deref()).collect();
        self.store.borrow_mut().items.extend(new.iter().filter(|one| one.path.as_ref().is_none_or(|path| !have.contains(&path.to_lowercase()))).cloned());
        self.save();
        self.count(if handed { &paths } else { &[] });
        self.refresh();
    }
    /// 拿掉。自己存的那份一起删，用户的文件不动。
    fn remove(&self, ids: &BTreeSet<String>) {
        for one in self.store.borrow().items.iter().filter(|one| ids.contains(&one.id)) {
            if let Some(path) = one.path.as_ref().map(Path::new).filter(|path| path.starts_with(&self.own)) {
                _ = fs::remove_file(path);
                _ = path.parent().map(fs::remove_dir);
            }
        }
        self.forget(ids);
    }
    fn forget(&self, ids: &BTreeSet<String>) {
        self.store.borrow_mut().items.retain(|one| !ids.contains(&one.id));
        self.view.borrow_mut().picked = Picked::default();
        self.save();
        self.count(&[]);
        self.refresh();
    }
    fn ids(&self, which: impl Fn(usize) -> bool) -> BTreeSet<String> {
        self.store.borrow().items.iter().enumerate().filter(|(n, _)| which(*n)).map(|(_, one)| one.id.clone()).collect()
    }
    fn picked(&self) -> BTreeSet<String> {
        let all = self.view.borrow().picked.all.clone();
        self.ids(|n| all.contains(&n))
    }
    /// 这几件，文件换成现在真正在的地方；找不到的不要。
    fn found(&self, ids: &BTreeSet<String>) -> Vec<Item> {
        let places = self.places.borrow();
        self.store.borrow().items.iter().filter(|one| ids.contains(&one.id)).filter_map(|one| {
            let path = match &one.path {
                Some(_) => Some(places.get(&one.id)?.as_ref()?.to_string_lossy().into_owned()),
                None => None,
            };
            Some(Item { path, ..one.clone() })
        }).collect()
    }
    /// 重新看一遍都在哪，再画。
    fn refresh(&self) {
        *self.places.borrow_mut() = self.store.borrow().items.iter().filter(|one| one.path.is_some()).map(|one| (one.id.clone(), carry::whereabouts(one))).collect();
        let scroll = { let board = self.board(); board.clamped(board.scroll) };
        self.view.borrow_mut().scroll = scroll;
        self.redraw();
    }
    fn redraw(&self) {
        // SAFETY: 只是说一声要重画
        _ = unsafe { InvalidateRect(Some(self.window.get()), None, false) };
    }

    // 工具说的

    fn set(&self, now: &Value) {
        self.keep_after.set(now["keep"] == true);
        let shake = now["shake"] == true;
        if shake != self.ear.borrow().is_some() {
            let ear = if shake { Ear::new(self.window.get(), self.shown.clone()) } else { None };
            // 旧的要等它那条线程收拾完，先还了再放
            drop(self.ear.replace(ear));
        }
    }
    fn put(&self, data: &Value) {
        let text = data["text"].as_str().unwrap_or_default();
        let mut new: Vec<Item> = data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|path| carry::item_of(Path::new(path))).collect();
        if !text.trim().is_empty() {
            let link = is_link(text.trim());
            new.push(Item { id: carry::fresh(), link: link.then(|| text.trim().to_owned()), text: (!link).then(|| text.to_owned()), ..Default::default() });
        }
        if !new.is_empty() {
            self.add(new, false);
            self.appear(false);
        }
    }
    fn hide(&self) {
        self.shown.store(false, Ordering::Relaxed);
        // SAFETY: 自己的窗口
        _ = unsafe { ShowWindow(self.window.get(), SW_HIDE) };
    }
    fn is_shown(&self) -> bool {
        self.shown.load(Ordering::Relaxed)
    }
    fn tick(&self) {
        for now in self.work.told() {
            self.set(&now);
        }
        if self.work.stopped() || self.replaced.get() {
            // SAFETY: 开着的菜单先关掉；正拖着的由 `carry::Source` 停下，停好了再走
            unsafe {
                _ = EndMenu();
                if !self.carrying.get() {
                    PostQuitMessage(0);
                }
            }
        }
    }

    // 窗口

    /// 出现在指针旁，或者上次放的地方。不抢焦点。
    fn appear(&self, near: bool) {
        let kept = self.store.borrow().frame;
        // SAFETY: 都是自己的变量；窗口是自己的
        unsafe {
            let mut mouse = POINT::default();
            _ = GetCursorPos(&mut mouse);
            let old = kept.filter(|_| !near).map(|kept| MonitorFromPoint(POINT { x: kept.x + 60, y: kept.y + 40 }, MONITOR_DEFAULTTONULL)).filter(|monitor| !monitor.is_invalid());
            let monitor = old.unwrap_or_else(|| MonitorFromPoint(mouse, MONITOR_DEFAULTTONEAREST));
            let mut about = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
            _ = GetMonitorInfoW(monitor, &mut about);
            let work = about.rcWork;
            let screen = Area { x: work.left, y: work.top, width: work.right - work.left, height: work.bottom - work.top };
            let scale = scale_of(monitor);
            let at = place(kept, near, (mouse.x, mouse.y), screen, scale);
            self.dress_for(scale);
            self.placing.set(true);
            self.refresh();
            _ = SetWindowPos(self.window.get(), Some(HWND_TOPMOST), at.x, at.y, at.width, at.height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            self.placing.set(false);
        }
        self.shown.store(true, Ordering::Relaxed);
        self.refresh();
    }
    fn dress_for(&self, scale: f64) {
        self.look.replace(Look::new(scale, self.chinese));
        self.pictures.borrow_mut().clear();
        self.drawing.borrow_mut().clear();
        dress(self.window.get());
    }
    /// 用户挪过、拉过。
    fn moved(&self) {
        let mut at = RECT::default();
        // SAFETY: 自己的窗口
        if unsafe { GetWindowRect(self.window.get(), &mut at) }.is_ok() && self.is_shown() {
            let scale = self.look.borrow().scale;
            self.store.borrow_mut().frame = Some(Frame { x: at.left, y: at.top, width: f64::from(at.right - at.left) / scale, height: f64::from(at.bottom - at.top) / scale });
            self.save();
        }
        self.refresh();
    }
    fn board(&self) -> Board {
        let mut area = RECT::default();
        // SAFETY: 自己的窗口
        _ = unsafe { GetClientRect(self.window.get(), &mut area) };
        let (scale, store) = (self.look.borrow().scale, self.store.borrow());
        Board { width: f64::from(area.right) / scale, height: f64::from(area.bottom) / scale, count: store.items.len(), foot: store.items.iter().any(|one| one.path.is_some()), scroll: self.view.borrow().scroll, scale }
    }
    fn scroll_to(&self, to: f64) {
        let to = self.board().clamped(to);
        self.view.borrow_mut().scroll = to;
        self.redraw();
    }

    // 画

    fn paint(&self) {
        let window = self.window.get();
        // SAFETY: 建的每一样都在返回前放掉；画布的大小和 `width * height` 一致，画字以前后都等系统画完
        unsafe {
            let mut about = PAINTSTRUCT::default();
            let screen = BeginPaint(window, &mut about);
            let mut area = RECT::default();
            _ = GetClientRect(window, &mut area);
            let (width, height) = (area.right.max(1), area.bottom.max(1));
            let memory = CreateCompatibleDC(Some(screen));
            let head = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
            let mut dots = std::ptr::null_mut();
            if let Ok(sheet) = CreateDIBSection(Some(screen), &head, DIB_RGB_COLORS, &mut dots, None, 0) {
                let old = SelectObject(memory, sheet.into());
                let dots = std::slice::from_raw_parts_mut(dots.cast::<u32>(), (width * height) as usize);
                self.draw(memory, dots, width, height);
                _ = GdiFlush();
                // 画字会把透明度写成零，窗口边上那一圈就会透过去
                dots.iter_mut().for_each(|dot| *dot |= 0xff00_0000);
                _ = BitBlt(screen, 0, 0, width, height, Some(memory), 0, 0, SRCCOPY);
                SelectObject(memory, old);
                _ = DeleteObject(sheet.into());
            }
            _ = DeleteDC(memory);
            _ = EndPaint(window, &about);
        }
    }
    unsafe fn draw(&self, to: HDC, dots: &mut [u32], width: i32, height: i32) {
        let (board, look, view, store, places) = (self.board(), self.look.borrow(), self.view.borrow(), self.store.borrow(), self.places.borrow());
        let (grid, whole) = (board.grid(), Area { x: 0, y: 0, width, height });
        dots.fill(look.back);
        let mut sheet = Sheet { dots, width, height };
        if let Some(Spot::Button(hot)) = view.hot {
            let n = BUTTONS.iter().position(|one| *one == hot).unwrap_or(0);
            sheet.round(board.button(n), 6.0 * look.scale, look.picked, whole);
        }
        let px = |points: f64| (points * look.scale).round() as i32;
        let mut words: Vec<(String, Area, usize, u32, DRAW_TEXT_FORMAT)> = vec![];
        for (n, one) in store.items.iter().enumerate() {
            let cell = board.cell(n);
            if cell.y + cell.height <= grid.y || cell.y >= grid.y + grid.height {
                continue;
            }
            if view.picked.all.contains(&n) {
                sheet.round(cell, 8.0 * look.scale, look.picked, grid);
            }
            let place = places.get(&one.id).and_then(Option::as_ref);
            let gone = one.path.is_some() && place.is_none();
            let side = px(PICTURE);
            let frame = Area { x: cell.x + (cell.width - side) / 2, y: cell.y + px(ABOVE), width: side, height: side };
            if let Some(picture) = self.pictures.borrow().get(&one.id).filter(|_| place.is_some()) {
                sheet.paste(picture, frame.x + (side - picture.width) / 2, frame.y + (side - picture.height) / 2, 255, grid);
            } else if let Some(place) = place {
                // 还没画好：空着，好了会再来
                if self.drawing.borrow_mut().insert(one.id.clone()) {
                    _ = self.artist.send((one.id.clone(), place.clone(), side));
                }
            } else {
                let sign = if one.link.is_some() { '\u{e71b}' } else if one.text.is_some() { '\u{e8e4}' } else { '\u{e9ce}' };
                words.push((sign.into(), frame, 4, look.sub, DT_CENTER | DT_VCENTER | DT_SINGLELINE));
            }
            let title = if gone { format!("{}{}", self.words("找不到了：", "Missing: "), one.title()) } else { one.title() };
            let top = frame.y + side + px(4.0);
            words.push((title, Area { x: cell.x + px(4.0), y: top, width: cell.width - px(8.0), height: cell.y + cell.height - top }, 0, if gone { look.sub } else { look.text }, DT_CENTER | DT_WORDBREAK | DT_EDITCONTROL));
        }
        if let Some(bar) = board.bar() {
            sheet.round(bar, 2.0 * look.scale, look.sub, whole);
        }
        let count = store.items.len();
        let title = if count == 0 { self.words("暂存架", "Shelf").to_owned() } else if self.chinese { format!("全部 {count} 件") } else { format!("All {count}") };
        let middle = DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS;
        let mut lines = vec![(title, board.all_line(), 1, look.sub, middle)];
        for (n, sign) in ["\u{e72d}", "\u{e74d}", "\u{e711}"].into_iter().enumerate() {
            lines.push((sign.into(), board.button(n), 3, look.sub, DT_CENTER | DT_VCENTER | DT_SINGLELINE));
        }
        if count == 0 {
            lines.push((self.words("把文件、图片、文字拖进来", "Drag files, images or text here").into(), Area { y: 0, height, ..whole }, 2, look.sub, DT_CENTER | middle));
        }
        if board.foot {
            lines.push((self.words("拖走是复制，按住 Shift 拖是移动", "Drag out to copy, Shift-drag to move").into(), board.foot_line(), 0, look.sub, middle));
        }
        // SAFETY: `to` 上的画布就是 `sheet`，字体都还在，画完换回原来的
        unsafe {
            _ = GdiFlush();
            SetBkMode(to, TRANSPARENT);
            let before = SelectObject(to, look.fonts[0].into());
            let write = |all: Vec<(String, Area, usize, u32, DRAW_TEXT_FORMAT)>| for (text, area, font, color, how) in all {
                SelectObject(to, look.fonts[font].into());
                SetTextColor(to, COLORREF((color & 255) << 16 | color & 0xff00 | color >> 16 & 255));
                let how = how | DT_NOPREFIX;
                let text = if how.contains(DT_WORDBREAK) { shortened(&text, &|text| measured(to, text, area.width, how) <= area.height) } else { text };
                let mut at = RECT { left: area.x, top: area.y, right: area.x + area.width, bottom: area.y + area.height };
                DrawTextW(to, &mut text.encode_utf16().collect::<Vec<_>>(), &mut at, how);
            };
            write(lines);
            // 滚到一半的格子不画到外面
            IntersectClipRect(to, grid.x, grid.y, grid.x + grid.width, grid.y + grid.height);
            write(words);
            SelectObject(to, before);
        }
    }

    // 鼠标和键盘

    fn at(&self, l: LPARAM) -> (Spot, i32, i32) {
        let (x, y) = (i32::from(l.0 as i16), i32::from((l.0 >> 16) as i16));
        (self.board().at(x, y), x, y)
    }
    fn hover(&self, hot: Option<Spot>) {
        if self.view.borrow().hot != hot {
            self.view.borrow_mut().hot = hot;
            // SAFETY: 提示换了东西，先收起来
            unsafe { SendMessageW(self.tips.get(), TTM_POP, None, None) };
            self.redraw();
        }
    }
    fn press(&self, l: LPARAM) {
        let (spot, x, y) = self.at(l);
        let mut view = self.view.borrow_mut();
        view.pressed = Some((spot, x, y));
        match spot {
            Spot::Item(n) if !view.picked.all.contains(&n) || down(VK_CONTROL) || down(VK_SHIFT) => view.picked.press(n, down(VK_CONTROL), down(VK_SHIFT)),
            Spot::Ground => view.picked = Picked::default(),
            _ => {}
        }
        drop(view);
        // SAFETY: 松手、拖起来、被别人拿走时放开
        unsafe { SetCapture(self.window.get()) };
        self.redraw();
    }
    fn drag(&self, l: LPARAM) {
        let (spot, x, y) = self.at(l);
        // SAFETY: 只读系统的设置
        let (far, tall) = unsafe { (GetSystemMetrics(SM_CXDRAG), GetSystemMetrics(SM_CYDRAG)) };
        let pressed = self.view.borrow().pressed;
        match pressed {
            Some((from, a, b)) if (x - a).abs() > far || (y - b).abs() > tall => {
                let ids = match from {
                    Spot::All => self.ids(|_| true),
                    Spot::Item(_) => self.picked(),
                    _ => return,
                };
                self.view.borrow_mut().pressed = None;
                // SAFETY: 按下时拿的
                _ = unsafe { ReleaseCapture() };
                self.carry(&ids);
            }
            Some(_) => {}
            None => {
                self.hover(Some(spot));
                let mut leave = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: self.window.get(), dwHoverTime: 0 };
                // SAFETY: 大小照实写了
                _ = unsafe { TrackMouseEvent(&mut leave) };
            }
        }
    }
    fn release(&self, l: LPARAM) {
        // 先拿走再放开：放开时系统马上套着叫一次 WM_CAPTURECHANGED，那里会清掉
        let pressed = self.view.borrow_mut().pressed.take();
        // SAFETY: 按下时拿的
        _ = unsafe { ReleaseCapture() };
        let (spot, ..) = self.at(l);
        match (pressed, spot) {
            (Some((from, ..)), Spot::Button(button)) if from == spot => match button {
                Button::Share => shelf_share::prepare(self.window.get(), self.found(&self.ids(|_| true))),
                Button::Clear => self.remove(&self.ids(|_| true)),
                Button::Hide => self.hide(),
            },
            // 选了好几件，点其中一件没有拖：只留它
            (Some((from, ..)), Spot::Item(n)) if from == spot && !down(VK_CONTROL) && !down(VK_SHIFT) => {
                self.view.borrow_mut().picked.only(n);
                self.redraw();
            }
            _ => {}
        }
    }
    /// 拖出去。没人接就不动。
    fn carry(&self, ids: &BTreeSet<String>) {
        let all = self.found(ids);
        if all.is_empty() || self.carrying.get() {
            return;
        }
        self.carrying.set(true);
        let taken = carry::out(self.window.get(), &all, down(VK_SHIFT), &self.work);
        self.carrying.set(false);
        match taken {
            Ok(true) if !self.keep_after.get() => {
                // 自己存的那份对方可能还在读，先不删文件
                self.forget(&all.into_iter().map(|one| one.id).collect());
                if self.store.borrow().items.is_empty() {
                    self.hide();
                }
            }
            Ok(_) => self.refresh(),
            Err(trouble) => self.problem(&trouble),
        }
    }
    fn open_picked(&self) {
        for one in self.found(&self.picked()) {
            if let Some(to) = one.path.or(one.link) {
                // SAFETY: 字以零结尾
                unsafe { ShellExecuteW(Some(self.window.get()), w!("open"), &HSTRING::from(to), None, None, SW_SHOWNORMAL) };
            }
        }
    }
    fn copy_picked(&self) {
        let all = self.found(&self.picked());
        // SAFETY: 这条线程开着 OLE；写完马上落到剪贴板里，架子关了也还在
        let done = carry::object(&all).and_then(|object| unsafe { OleSetClipboard(&object).and_then(|()| OleFlushClipboard()).map_err(carry::trouble) });
        if let Err(trouble) = done.or_else(|trouble| if all.is_empty() { Ok(()) } else { Err(trouble) }) {
            self.problem(&trouble);
        }
    }
    fn menu(&self, l: LPARAM) {
        let (spot, x, y) = self.at(l);
        let Spot::Item(n) = spot else { return };
        if !self.view.borrow().picked.all.contains(&n) {
            self.view.borrow_mut().picked.only(n);
            self.redraw();
        }
        let window = self.window.get();
        // SAFETY: 菜单用完就放掉；不先到前面，点别处时它收不起来（系统的老规矩）
        let picked = unsafe {
            let Ok(menu) = CreatePopupMenu() else { return };
            for (id, words) in [self.words("打开", "Open"), self.words("在文件资源管理器里显示", "Show in File Explorer"), self.words("复制", "Copy"), self.words("从架子上拿掉", "Remove from shelf")].into_iter().enumerate() {
                _ = AppendMenuW(menu, MF_STRING, id + 1, &HSTRING::from(words));
            }
            _ = SetForegroundWindow(window);
            let mut at = POINT { x, y };
            _ = ClientToScreen(window, &mut at);
            let picked = TrackPopupMenuEx(menu, (TPM_RETURNCMD | TPM_RIGHTBUTTON).0, at.x, at.y, window, None).0;
            _ = PostMessageW(Some(window), WM_NULL, WPARAM(0), LPARAM(0));
            _ = DestroyMenu(menu);
            picked
        };
        match picked {
            1 => self.open_picked(),
            2 => if let Some(path) = self.found(&self.picked()).into_iter().find_map(|one| one.path) {
                _ = tool::reveal(&[path]);
            },
            3 => self.copy_picked(),
            4 => self.remove(&self.picked()),
            _ => {}
        }
    }
    fn key(&self, key: VIRTUAL_KEY) {
        let count = self.store.borrow().items.len();
        let row = self.board().columns() as isize;
        let step = match key {
            VK_LEFT => -1,
            VK_RIGHT => 1,
            VK_UP => -row,
            VK_DOWN => row,
            VK_DELETE | VK_BACK => return self.remove(&self.picked()),
            VK_ESCAPE => return self.hide(),
            VK_RETURN => return self.open_picked(),
            VK_C if down(VK_CONTROL) => return self.copy_picked(),
            VK_A if down(VK_CONTROL) => {
                self.view.borrow_mut().picked.all = (0..count).collect();
                return self.redraw();
            }
            _ => return,
        };
        let to = self.view.borrow_mut().picked.step(step, count);
        if let Some(to) = to {
            self.scroll_to(self.board().showing(to));
        }
    }
    /// 指着的东西说明是什么。
    fn tip(&self) -> String {
        match self.view.borrow().hot {
            Some(Spot::Button(Button::Share)) => self.words("分享", "Share").into(),
            Some(Spot::Button(Button::Clear)) => self.words("清空架子，原来的文件不动", "Clear the shelf. Your files stay where they are").into(),
            Some(Spot::Button(Button::Hide)) => self.words("收起", "Hide").into(),
            Some(Spot::All) => self.words("按住这里，把全部一起拖走", "Drag from here to take everything").into(),
            Some(Spot::Item(n)) => self.store.borrow().items.get(n).map(|one| {
                let place = self.places.borrow().get(&one.id).cloned().flatten().map(|path| path.to_string_lossy().into_owned());
                one.text.clone().or(one.link.clone()).or(place).or(one.path.clone()).unwrap_or_default().chars().take(500).collect()
            }).unwrap_or_default(),
            _ => String::new(),
        }
    }

    fn heard(&self, window: HWND, message: u32, w: WPARAM, l: LPARAM) -> Option<LRESULT> {
        match message {
            // 边框不要系统画的那圈，整个窗口都自己画；影子和 11 上的圆角还是系统给
            WM_NCCALCSIZE if w.0 != 0 => {}
            // SAFETY: `-1` 是只记下不画边框，系统写明的用法
            WM_NCACTIVATE => return Some(unsafe { DefWindowProcW(window, message, w, LPARAM(-1)) }),
            WM_ERASEBKGND => return Some(LRESULT(1)),
            WM_PAINT => self.paint(),
            WM_TIMER if w.0 == TICK => self.tick(),
            WM_TIMER if w.0 == PROBED => self.probe_over(),
            SHAKEN => if !self.is_shown() { self.probe_here() },
            DRAGGED => {
                self.probe_over();
                if !self.is_shown() {
                    self.appear(true);
                }
            }
            PICTURED => {
                // SAFETY: `paint_pictures` 用 `Box::into_raw` 给的，只来一次
                let done = unsafe { Box::from_raw(l.0 as *mut (String, Picture)) };
                self.pictures.borrow_mut().insert(done.0, done.1);
                self.redraw();
            }
            // SAFETY: `shelf_share` 用 `Box::into_raw` 给的，只来一次
            SHARED => if let Err(error) = shelf_share::show(window, *unsafe { Box::from_raw(l.0 as *mut shelf_share::Ready) }) {
                self.problem(&carry::trouble(error));
            },
            ASKED => {
                // SAFETY: `with` 一直等着，指着的还在
                let data = unsafe { &*(l.0 as *const Value) };
                match w.0 {
                    0 => self.put(data),
                    1 => if self.is_shown() { self.hide() } else { self.appear(false) },
                    _ => self.remove(&self.ids(|_| true)),
                }
            }
            REPLACED => self.replaced.set(true),
            WM_CLOSE => self.hide(),
            WM_EXITSIZEMOVE => self.moved(),
            WM_SIZE => self.redraw(),
            WM_GETMINMAXINFO => {
                let scale = self.look.borrow().scale;
                // SAFETY: 系统给的，在这次调用里有效
                unsafe { (*(l.0 as *mut MINMAXINFO)).ptMinTrackSize = POINT { x: (LEAST.0 * scale) as i32, y: (LEAST.1 * scale) as i32 } };
            }
            WM_DPICHANGED => {
                self.dress_for(f64::from((w.0 & 0xffff) as u32) / 96.0);
                if !self.placing.get() {
                    // SAFETY: 系统给的建议位置，在这次调用里有效
                    unsafe {
                        let at = *(l.0 as *const RECT);
                        _ = SetWindowPos(window, None, at.left, at.top, at.right - at.left, at.bottom - at.top, SWP_NOACTIVATE | SWP_NOZORDER);
                    }
                }
                self.refresh();
            }
            WM_SETTINGCHANGE | WM_THEMECHANGED | WM_SYSCOLORCHANGE => {
                let scale = self.look.borrow().scale;
                self.dress_for(scale);
                self.redraw();
                return None;
            }
            WM_NCHITTEST => return Some(LRESULT(self.hit(l) as isize)),
            // 点架子上的东西才拿键盘（Delete、Esc 才有用）；按钮和挪窗口不拿
            WM_MOUSEACTIVATE => {
                let mut at = POINT::default();
                // SAFETY: 都是自己的变量
                unsafe {
                    _ = GetCursorPos(&mut at);
                    _ = ScreenToClient(window, &mut at);
                }
                let takes = matches!(self.board().at(at.x, at.y), Spot::Item(_) | Spot::Ground);
                return Some(LRESULT(if takes { MA_ACTIVATE } else { MA_NOACTIVATE } as isize));
            }
            WM_LBUTTONDOWN => self.press(l),
            WM_LBUTTONDBLCLK => if matches!(self.at(l).0, Spot::Item(_)) { self.open_picked() } else { self.press(l) },
            WM_MOUSEMOVE => self.drag(l),
            WM_LBUTTONUP => self.release(l),
            WM_RBUTTONUP => self.menu(l),
            WM_CAPTURECHANGED => _ = self.view.borrow_mut().pressed.take(),
            WM_MOUSELEAVE => self.hover(None),
            WM_MOUSEWHEEL => {
                let turned = f64::from((w.0 >> 16) as i16) / 120.0;
                let now = self.view.borrow().scroll;
                self.scroll_to(now - turned * 52.0);
            }
            WM_KEYDOWN => self.key(VIRTUAL_KEY(w.0 as u16)),
            WM_NOTIFY => {
                // SAFETY: 系统给的，在这次调用里有效；`tip` 留到下一次换
                unsafe {
                    if (*(l.0 as *const NMHDR)).code != TTN_GETDISPINFOW {
                        return None;
                    }
                    *self.tip.borrow_mut() = self.tip().encode_utf16().chain([0]).collect();
                    (*(l.0 as *mut NMTTDISPINFOW)).lpszText = PWSTR(self.tip.borrow_mut().as_mut_ptr());
                }
            }
            _ => return None,
        }
        Some(LRESULT(0))
    }
    /// 四边能拉大小，空的地方能挪窗口。
    fn hit(&self, l: LPARAM) -> u32 {
        let mut at = POINT { x: i32::from(l.0 as i16), y: i32::from((l.0 >> 16) as i16) };
        let mut area = RECT::default();
        // SAFETY: 都是自己的变量
        unsafe {
            _ = ScreenToClient(self.window.get(), &mut at);
            _ = GetClientRect(self.window.get(), &mut area);
        }
        let edge = (LINE * self.look.borrow().scale) as i32;
        let (left, right, top, bottom) = (at.x < edge, at.x >= area.right - edge, at.y < edge, at.y >= area.bottom - edge);
        match (left, right, top, bottom) {
            (true, _, true, _) => HTTOPLEFT,
            (true, _, _, true) => HTBOTTOMLEFT,
            (_, true, true, _) => HTTOPRIGHT,
            (_, true, _, true) => HTBOTTOMRIGHT,
            (true, ..) => HTLEFT,
            (_, true, ..) => HTRIGHT,
            (_, _, true, _) => HTTOP,
            (.., true) => HTBOTTOM,
            _ if self.board().at(at.x, at.y) == Spot::Bar => HTCAPTION,
            _ => HTCLIENT,
        }
    }

    // 探一下是不是真的拖着东西

    fn probe_here(&self) {
        // SAFETY: 自己的两个窗口
        unsafe {
            let mut mouse = POINT::default();
            _ = GetCursorPos(&mut mouse);
            let side = (160.0 * scale_of(MonitorFromPoint(mouse, MONITOR_DEFAULTTONEAREST))) as i32;
            _ = SetWindowPos(self.probe.get(), Some(HWND_TOPMOST), mouse.x - side / 2, mouse.y - side / 2, side, side, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            SetTimer(Some(self.window.get()), PROBED, 300, None);
        }
    }
    fn probe_over(&self) {
        // SAFETY: 自己的两个窗口
        unsafe {
            _ = KillTimer(Some(self.window.get()), PROBED);
            _ = ShowWindow(self.probe.get(), SW_HIDE);
        }
    }
}

fn down(key: VIRTUAL_KEY) -> bool {
    // SAFETY: 只问这条线程看到的键盘
    unsafe { GetKeyState(key.0.into()) < 0 }
}
fn scale_of(monitor: HMONITOR) -> f64 {
    let (mut x, mut y) = (96, 96);
    // SAFETY: 两个数字都是自己的；问不到就当没有缩放
    _ = unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y) };
    f64::from(x) / 96.0
}
/// 这些字在这么宽的地方要多高。
unsafe fn measured(to: HDC, text: &str, width: i32, how: DRAW_TEXT_FORMAT) -> i32 {
    let mut area = RECT { right: width, ..Default::default() };
    // SAFETY: 只量不画，字和 `area` 都是自己的
    unsafe { DrawTextW(to, &mut text.encode_utf16().collect::<Vec<_>>(), &mut area, how | DT_CALCRECT) }
}
fn register() -> PCWSTR {
    let name = w!("AtlasShelf");
    // SAFETY: 名字写死，以零结尾；登记过的再登记会失败，照用原来那个
    unsafe {
        let class = WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32, style: CS_DBLCLKS | CS_HREDRAW | CS_VREDRAW, lpfnWndProc: Some(told), hInstance: GetModuleHandleW(None).unwrap_or_default().into(),
            hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(), lpszClassName: name, ..Default::default()
        };
        RegisterClassExW(&class);
    }
    name
}
/// 影子、11 上的圆角、深色。只有这一圈是系统的，自己不再画边框。
fn dress(window: HWND) {
    let dark = BOOL::from(winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize").and_then(|key| key.get_value::<u32, _>("AppsUseLightTheme")).unwrap_or(1) == 0);
    let round = DWMWCP_ROUND;
    // SAFETY: 大小照实写了；10 上没有圆角这一项，返回错误不用管
    unsafe {
        _ = DwmExtendFrameIntoClientArea(window, &MARGINS { cxLeftWidth: 0, cxRightWidth: 0, cyTopHeight: 0, cyBottomHeight: 1 });
        _ = DwmSetWindowAttribute(window, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw const round).cast(), size_of_val(&round) as u32);
        _ = DwmSetWindowAttribute(window, DWMWA_USE_IMMERSIVE_DARK_MODE, (&raw const dark).cast(), size_of_val(&dark) as u32);
    }
}
/// 系统的提示小窗。整个窗口算一块，说什么看指着哪。
unsafe fn tips(window: HWND) -> HWND {
    // SAFETY: 大小照实写了；老版本的控件不认最后一栏，所以少报一个指针
    unsafe {
        _ = InitCommonControlsEx(&INITCOMMONCONTROLSEX { dwSize: size_of::<INITCOMMONCONTROLSEX>() as u32, dwICC: ICC_WIN95_CLASSES });
        let style = WS_POPUP | WINDOW_STYLE(TTS_ALWAYSTIP | TTS_NOPREFIX);
        let Ok(tips) = CreateWindowExW(WS_EX_TOPMOST, TOOLTIPS_CLASSW, None, style, 0, 0, 0, 0, Some(window), None, None, None) else { return HWND::default() };
        let about = TTTOOLINFOW {
            cbSize: std::mem::offset_of!(TTTOOLINFOW, lpReserved) as u32, uFlags: TTF_SUBCLASS | TTF_IDISHWND, hwnd: window, uId: window.0 as usize, lpszText: PWSTR(-1isize as *mut u16), ..Default::default()
        };
        SendMessageW(tips, TTM_ADDTOOLW, None, Some(LPARAM(&raw const about as isize)));
        SendMessageW(tips, TTM_SETMAXTIPWIDTH, None, Some(LPARAM(420)));
        tips
    }
}
unsafe extern "system" fn told(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: 指针是 `Shelf::run` 放的，关窗口以前拿掉；另一个小窗上没有，走系统的
    unsafe {
        let shelf = GetWindowLongPtrW(window, GWLP_USERDATA) as *const Shelf;
        shelf.as_ref().and_then(|shelf| shelf.heard(window, message, w, l)).unwrap_or_else(|| DefWindowProcW(window, message, w, l))
    }
}

/// 在另一条线上画文件的样子：网盘上的可能很慢。架子没了，`wanted` 断开，自己退出。
fn paint_pictures(window: HWND, wanted: mpsc::Receiver<(String, PathBuf, i32)>) {
    let window = window.0 as isize;
    thread::spawn(move || {
        // SAFETY: 这条线程自己的
        let started = unsafe { OleInitialize(None) }.is_ok();
        for (id, path, side) in wanted {
            let Some(picture) = picture_of(&path, side) else { continue };
            let done = Box::into_raw(Box::new((id, picture)));
            // SAFETY: 送到了由窗口那边收，没送到就自己收
            unsafe {
                if PostMessageW(Some(HWND(window as _)), PICTURED, WPARAM(0), LPARAM(done as isize)).is_err() {
                    drop(Box::from_raw(done));
                }
            }
        }
        if started {
            // SAFETY: 上面开的
            unsafe { OleUninitialize() };
        }
    });
}
/// 缩略图，没有就是图标。
fn picture_of(path: &Path, side: i32) -> Option<Picture> {
    // SAFETY: 位图用完就放掉；缓冲区的大小和写的宽高一致
    unsafe {
        let item: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(path), None).ok()?;
        let bitmap = item.GetImage(SIZE { cx: side, cy: side }, SIIGBF_RESIZETOFIT).ok()?;
        let mut about = BITMAP::default();
        let known = GetObjectW(bitmap.into(), size_of::<BITMAP>() as i32, Some((&raw mut about).cast())) != 0;
        let (width, height) = (about.bmWidth, about.bmHeight.abs());
        let mut dots = vec![0u32; (width * height).max(0) as usize];
        let mut head = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
        let screen = GetDC(None);
        let read = known && GetDIBits(screen, bitmap, 0, height as u32, Some(dots.as_mut_ptr().cast()), &mut head, DIB_RGB_COLORS) != 0;
        ReleaseDC(None, screen);
        _ = DeleteObject(bitmap.into());
        // 有的图没有透明度，全写成零
        if dots.iter().all(|dot| dot >> 24 == 0) {
            dots.iter_mut().for_each(|dot| *dot |= 0xff00_0000);
        }
        read.then_some(Picture { dots, width, height })
    }
}

/// 听鼠标的。单独一条线：系统等它答了才让指针动，不能被画图、读文件拖住。
struct Ear {
    line: Option<JoinHandle<()>>,
    id: u32,
}
struct Heard {
    window: isize,
    shown: Arc<AtomicBool>,
    shake: Shake,
    /// 左键按着，和那块屏的缩放。
    down: Option<f64>,
}
thread_local! {
    static HEARD: RefCell<Option<Heard>> = const { RefCell::new(None) };
}
impl Ear {
    fn new(window: HWND, shown: Arc<AtomicBool>) -> Option<Self> {
        let window = window.0 as isize;
        let (ready, id) = mpsc::channel();
        let line = thread::spawn(move || {
            HEARD.set(Some(Heard { window, shown, shake: Shake::default(), down: None }));
            let mut message = MSG::default();
            // SAFETY: 钩子装在这条线程上，也在这条线程上拆；先有消息队列，别的线程才能叫它停
            unsafe {
                SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
                _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
                let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(on_mouse), None, 0);
                _ = ready.send(hook.is_ok().then(|| GetCurrentThreadId()));
                if let Ok(hook) = hook {
                    while GetMessageW(&mut message, None, 0, 0).0 > 0 {}
                    _ = UnhookWindowsHookEx(hook);
                }
            }
        });
        Some(Self { id: id.recv().ok()??, line: Some(line) })
    }
}
impl Drop for Ear {
    fn drop(&mut self) {
        // SAFETY: 那条线程有消息队列，收到就退出
        _ = unsafe { PostThreadMessageW(self.id, WM_QUIT, WPARAM(0), LPARAM(0)) };
        _ = self.line.take().map(JoinHandle::join);
    }
}
/// 只看，从不拦。左键没按着时什么都不算。
unsafe extern "system" fn on_mouse(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY: 系统给的，在这次调用里有效
        let mouse = unsafe { &*(l.0 as *const MSLLHOOKSTRUCT) };
        HEARD.with_borrow_mut(|heard| if let Some(heard) = heard { heard.hear(w.0 as u32, mouse) });
    }
    // SAFETY: 原样交给下一个
    unsafe { CallNextHookEx(None, code, w, l) }
}
impl Heard {
    fn hear(&mut self, what: u32, mouse: &MSLLHOOKSTRUCT) {
        match (what, self.down) {
            (WM_LBUTTONDOWN, _) => {
                // SAFETY: 只问指针在哪块屏
                let scale = scale_of(unsafe { MonitorFromPoint(mouse.pt, MONITOR_DEFAULTTONEAREST) });
                self.down = Some(scale);
                self.shake.start(f64::from(mouse.pt.x) / scale);
            }
            (WM_LBUTTONUP, _) => self.down = None,
            (WM_MOUSEMOVE, Some(scale)) if !self.shown.load(Ordering::Relaxed) => {
                let x = f64::from(mouse.pt.x) / scale;
                if self.shake.go(x, f64::from(mouse.time) / 1000.0) {
                    // 没探着就从头算，不然每动一下都探一次
                    self.shake.start(x);
                    // SAFETY: 只发一个消息，窗口没了也没关系
                    _ = unsafe { PostMessageW(Some(HWND(self.window as _)), SHAKEN, WPARAM(0), LPARAM(0)) };
                }
            }
            _ => {}
        }
    }
}

pub const JOBS: &[Job] = &[stays("shelf.open", open), once("shelf.add", add), once("shelf.toggle", toggle), once("shelf.clear", clear)];

#[cfg(test)]
mod tests {
    use super::*;

    /// 不出现在屏幕上：只开、放、清、关。没有桌面的机器上开不了窗口，就不往下试。
    #[test]
    fn keeps_what_was_put_on_it() {
        let place = tool::Scratch::new("shelf");
        let file = place.0.join("甲.txt");
        fs::write(&file, "x").unwrap();
        let data = json!({ "home": place.0, "language": "zh-Hans", "now": { "shake": false, "keep": false } });
        let work = crate::tests::idle();
        let (mine, going) = (data.clone(), work.clone());
        let line = thread::spawn(move || open(&mine, &going));
        if !wait_for(Duration::from_secs(5), || window_of(data["home"].as_str().unwrap()).is_some()) {
            assert!(line.join().unwrap().is_err());
            return;
        }
        let shelf = place.0.join("shelf.json");
        assert_eq!(clear(&data, &work), Ok(json!(true)));
        let kept: Kept = serde_json::from_slice(&fs::read(&shelf).unwrap()).unwrap();
        assert!(kept.items.is_empty() && file.exists());
        let started = Instant::now();
        work.stop();
        assert_eq!(line.join().unwrap(), Ok(Value::Null));
        assert!(started.elapsed() < Duration::from_secs(1));
        assert_eq!(all().get(data["home"].as_str().unwrap()), None);
    }
    #[test]
    fn finds_a_file_after_it_was_renamed() {
        let place = tool::Scratch::new("shelf-mark");
        let (old, new) = (place.0.join("甲.txt"), place.0.join("乙.txt"));
        fs::write(&old, "x").unwrap();
        let one = carry::item_of(&old);
        assert_eq!(carry::whereabouts(&one).as_deref(), Some(old.as_path()));
        fs::rename(&old, &new).unwrap();
        assert_eq!(carry::whereabouts(&one).and_then(|path| path.file_name().map(|name| name.to_owned())), Some("乙.txt".into()));
        fs::remove_file(&new).unwrap();
        assert_eq!(carry::whereabouts(&one), None);
    }
}
