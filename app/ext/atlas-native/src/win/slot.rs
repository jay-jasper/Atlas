//! 工具的界面怎么放进面板，和主线程，Windows 上的写法。

use std::{
    cell::RefCell,
    collections::{HashMap, VecDeque},
    rc::Rc,
    sync::{
        Mutex,
        atomic::{AtomicIsize, Ordering},
    },
    time::Duration,
};

use nsh_core::JsonValue as Value;
use nsh_platform_windows::{AppOptions, AppView, ComponentContext, Components, FocusDirection, NativeComponent};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::{Input::KeyboardAndMouse::SetFocus, WindowsAndMessaging::*},
    },
    core::{PCWSTR, w},
};

#[path = "drops.rs"]
mod drops;
#[path = "imports_rules.rs"]
mod imports_rules;

/// Mac 上要证明在主线程，这里靠消息窗口保证。
pub type Main = ();

type Job = Box<dyn FnOnce() + Send>;
static JOBS: Mutex<VecDeque<Job>> = Mutex::new(VecDeque::new());
/// 收消息的窗口；应用的窗口线程开始以前是 0。
static INBOX: AtomicIsize = AtomicIsize::new(0);
const WAKE: u32 = WM_APP + 1;
const CLASS: PCWSTR = w!("AtlasHost");

thread_local! {
    static TIMERS: RefCell<(usize, HashMap<usize, Job>)> = RefCell::default();
}

fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut _)
}

/// 主线程上的隐藏窗口。剪贴板要一个窗口做主人，也用它。
pub fn inbox() -> Option<HWND> {
    let raw = INBOX.load(Ordering::Acquire);
    (raw != 0).then(|| hwnd(raw))
}

/// 在主线程上做，不等它做完。
pub fn on_main(f: impl FnOnce(Main) + Send + 'static) {
    JOBS.lock().unwrap_or_else(|e| e.into_inner()).push_back(Box::new(move || f(())));
    // 窗口还没有也不要紧，建好时会把攒下的做掉
    _ = inbox().map(|inbox| unsafe { PostMessageW(Some(inbox), WAKE, WPARAM(0), LPARAM(0)) });
}

/// 过一会儿在主线程上做。
pub fn later(after: Duration, f: impl FnOnce(Main) + Send + 'static) {
    on_main(move |_| {
        let id = TIMERS.with_borrow_mut(|(last, timers)| {
            *last += 1;
            timers.insert(*last, Box::new(move || f(())));
            *last
        });
        unsafe { SetTimer(inbox(), id, after.as_millis() as u32, None) };
    });
}

/// 马上在别的线程上做，给跟手的事用。
pub fn aside(f: impl FnOnce() + Send + 'static) {
    _ = std::thread::Builder::new().name("aside".into()).spawn(f);
}

fn run_jobs() {
    loop {
        // 先放开锁再做，做的时候可能又排进来新的
        let job = JOBS.lock().unwrap_or_else(|e| e.into_inner()).pop_front();
        let Some(job) = job else { break };
        job();
    }
}

fn child(of: HWND) -> Option<HWND> {
    unsafe { GetWindow(of, GW_CHILD) }.ok()
}

unsafe extern "system" fn message(window: HWND, kind: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match kind {
        WAKE => run_jobs(),
        WM_TIMER => {
            _ = unsafe { KillTimer(Some(window), w.0) };
            let job = TIMERS.with_borrow_mut(|(_, timers)| timers.remove(&w.0));
            _ = job.map(|job| job());
        }
        // 装着工具界面的窗口：里面的跟着一样大
        WM_SIZE => _ = child(window).map(|inner| fill(window, inner)),
        _ => {
            // 托盘图标上的点击，和任务栏重开、换深浅、换缩放
            if inbox() == Some(window) {
                crate::bar::hear(kind, w, l);
            }
            return unsafe { DefWindowProcW(window, kind, w, l) };
        }
    }
    LRESULT(0)
}

fn fill(outer: HWND, inner: HWND) {
    let mut r = RECT::default();
    unsafe {
        _ = GetClientRect(outer, &mut r);
        _ = SetWindowPos(inner, None, 0, 0, r.right, r.bottom, SWP_NOZORDER | SWP_NOACTIVATE);
    }
}

/// 只有外壳的窗口，不显示。
fn empty(style: WINDOW_STYLE, parent: Option<HWND>) -> windows::core::Result<HWND> {
    unsafe {
        let module = GetModuleHandleW(None)?;
        // 登记过了再登记会失败，不要紧
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(message), hInstance: module.into(), lpszClassName: CLASS, ..Default::default() });
        CreateWindowExW(WS_EX_TOOLWINDOW, CLASS, w!(""), style, 0, 0, 1, 1, parent, None, Some(module.into()), None)
    }
}

/// 没在面板里显示的引擎放在这。不能用只收消息的窗口，里面的画不出来。
fn limbo() -> HWND {
    inbox().expect("应用的窗口线程")
}

pub fn make(_: Main, options: AppOptions) -> Result<Rc<AppView>, String> {
    drops::hear();
    let view = AppView::new(Some(limbo()), options).map_err(|e| e.message())?;
    // 工具引擎里没有这个组件，不然一个工具能把别的工具画出来
    view.register_component("atlas.tool", Rc::new(|_: ComponentContext| -> Box<dyn NativeComponent> { Box::new(Nothing) }));
    Ok(view)
}

pub fn detach(engine: &AppView) {
    _ = unsafe { DestroyWindow(engine.hwnd()) };
}

/// 面板里画工具界面的地方。换到别的工具、面板收起，引擎都不停。
struct Slot(HWND);

impl Slot {
    fn clear(&self) {
        if let Some(inner) = child(self.0) {
            unsafe {
                _ = ShowWindow(inner, SW_HIDE);
                _ = SetParent(inner, Some(limbo()));
            }
        }
    }
}

impl NativeComponent for Slot {
    fn window(&self) -> Option<HWND> {
        Some(self.0)
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        if name != "tool" {
            return;
        }
        self.clear();
        let Some(id) = value.and_then(Value::as_str).filter(|id| !id.is_empty()) else { return };
        let Some(engine) = super::engine((), id) else { return };
        let inner = engine.hwnd();
        _ = unsafe { SetParent(inner, Some(self.0)) };
        fill(self.0, inner);
        _ = unsafe { ShowWindow(inner, SW_SHOWNA) };
    }

    fn focus(&mut self, _: FocusDirection) -> bool {
        child(self.0).is_some_and(|inner| unsafe { SetFocus(Some(inner)) }.is_ok())
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        // 窗口已经跟着面板一起没了，就没有要做的
        self.clear();
        _ = unsafe { DestroyWindow(self.0) };
    }
}

struct Nothing;
impl NativeComponent for Nothing {
    fn set_prop(&mut self, _: &str, _: Option<&Value>) {}
}

/// 每开一个引擎都会叫到，窗口只建一次。
pub fn register(components: &Components) {
    if inbox().is_none() {
        match empty(WS_POPUP, None) {
            Ok(window) => {
                INBOX.store(window.0 as isize, Ordering::Release);
                on_main(|_| ());
            }
            Err(error) => eprintln!("建不了收消息的窗口：{error}"),
        }
    }
    components.register("atlas.tool", Rc::new(|_: ComponentContext| -> Box<dyn NativeComponent> {
        match empty(WS_CHILD | WS_CLIPCHILDREN, Some(limbo())) {
            Ok(window) => Box::new(Slot(window)),
            Err(_) => Box::new(Nothing),
        }
    }));
}
