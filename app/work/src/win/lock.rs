//! 清洁锁：每块屏幕盖一层黑，键盘和鼠标的输入全吃掉。对应 `app/senses/InputLock.swift`。
//! 按住鼠标键三秒、到点、工具停了、这个程序没了，都会解开。
//! Ctrl+Alt+Del 和 Win+L 系统不让拦，触控板的三指四指手势也拦不住，锁上时照实写在屏幕上。

use std::{
    cell::RefCell,
    collections::HashSet,
    rc::Rc,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;
use windows::{
    Win32::{
        Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Gdi::*,
        UI::WindowsAndMessaging::*,
    },
    core::w,
};

use super::{
    Job,
    front::{self, Screen},
    keys::chinese,
    keys_rules::Clock,
    line::{self, KeyEvent, Mouse, MouseEvent},
    once, panes,
};
use crate::{Done, Trouble, Work};

struct Lock {
    clock: Clock,
    from: Instant,
    chinese: bool,
}
impl Lock {
    fn now(&self) -> f64 {
        self.from.elapsed().as_secs_f64()
    }
    /// 左键按下、松开。钩子和黑屏自己的窗口都会来说，哪边先到都一样。
    fn pressed(&mut self, down: bool) {
        let now = self.now();
        self.clock.pressed = down.then(|| self.clock.pressed.unwrap_or(now));
    }
    fn words(&self) -> (String, String) {
        let (now, say) = (self.now(), |zh: &str, en: &str| if self.chinese { zh.to_owned() } else { en.to_owned() });
        let (left, held) = ((self.clock.end - now).ceil().max(0.0), self.clock.held(now));
        let more = (Clock::HOLD - held).ceil().max(0.0);
        let small = if held > 0.2 { say(&format!("请继续按住 {more} 秒"), &format!("Keep holding for {more} s")) } else {
            say("键盘和鼠标已锁定。按住鼠标左键 3 秒可解锁。\nCtrl+Alt+Del、Win+L 和电源键无法锁定，请避免按到", "Keyboard and mouse are locked. Hold the left mouse button for 3 seconds to unlock.\nCtrl+Alt+Del, Win+L and the power button can’t be locked, so avoid pressing them")
        };
        (left.to_string(), small)
    }
}
thread_local!(static LOCK: RefCell<Option<Lock>> = const { RefCell::new(None) });
fn with<R>(f: impl FnOnce(&mut Lock) -> R) -> Option<R> {
    LOCK.try_with(|lock| lock.try_borrow_mut().ok().and_then(|mut lock| lock.as_mut().map(f))).ok().flatten()
}

/// 盖住一块屏的黑窗口。
struct Cover(HWND);
impl Drop for Cover {
    fn drop(&mut self) {
        // SAFETY: 自己建的，只删一次
        _ = unsafe { DestroyWindow(self.0) };
    }
}
impl Cover {
    fn new(screen: &Screen) -> Option<Cover> {
        let class = WNDCLASSW { lpfnWndProc: Some(heard), hCursor: line::arrow(), lpszClassName: w!("AtlasLock"), ..Default::default() };
        let at = screen.whole;
        // SAFETY: 回调是静态的函数；登记第二遍只是答失败
        unsafe {
            RegisterClassW(&class);
            let window = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, class.lpszClassName, w!(""), WS_POPUP, at.x as i32, at.y as i32, at.w as i32, at.h as i32, None, None, None, None).ok()?;
            _ = SetWindowPos(window, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOACTIVATE);
            Some(Cover(window))
        }
    }
    fn draw(&self) {
        // SAFETY: 窗口还在；只是请它重画
        unsafe {
            _ = InvalidateRect(Some(self.0), None, false);
            _ = UpdateWindow(self.0);
        }
    }
}
unsafe extern "system" fn heard(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match message {
        WM_PAINT => {
            let words = with(|lock| lock.words()).unwrap_or_default();
            // SAFETY: 正在处理重画
            unsafe { paint(window, &words) };
        }
        // 钩子没了，或者是用手指按的，也解得开
        WM_LBUTTONDOWN | WM_LBUTTONUP => _ = with(|lock| lock.pressed(message == WM_LBUTTONDOWN)),
        // 键盘在这里就没了，Alt+F4 也关不掉
        WM_CLOSE | WM_KEYDOWN | WM_KEYUP | WM_SYSKEYDOWN | WM_SYSKEYUP | WM_CHAR | WM_SYSCOMMAND => {}
        WM_ERASEBKGND => return LRESULT(1),
        // SAFETY: 别的原样交给系统
        _ => return unsafe { DefWindowProcW(window, message, w, l) },
    }
    LRESULT(0)
}
/// 先画在旁边再一次贴上，不闪。
unsafe fn paint(window: HWND, (big, small): &(String, String)) {
    // SAFETY: 画布、位图、字体都在这里建、在这里删
    unsafe {
        let (mut about, mut all) = (PAINTSTRUCT::default(), RECT::default());
        let to = BeginPaint(window, &mut about);
        _ = GetClientRect(window, &mut all);
        let scale = front::screen_of(window).map_or(1.0, |screen| screen.scale);
        let draft = CreateCompatibleDC(Some(to));
        let bitmap = CreateCompatibleBitmap(to, all.right.max(1), all.bottom.max(1));
        let old = SelectObject(draft, bitmap.into());
        FillRect(draft, &all, HBRUSH(GetStockObject(BLACK_BRUSH).0));
        SetBkMode(draft, TRANSPARENT);
        let line = |text: &str, size: f32, grey: u32, top: f32| {
            let font = CreateFontW(-(size * scale) as i32, 0, 0, 0, 500, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, 0, w!("Segoe UI"));
            let before = SelectObject(draft, font.into());
            SetTextColor(draft, COLORREF(grey * 0x01_0101));
            let mut at = RECT { top: all.bottom / 2 + (top * scale) as i32, ..all };
            DrawTextW(draft, &mut text.encode_utf16().collect::<Vec<_>>(), &mut at, DT_CENTER | DT_TOP | DT_NOPREFIX | DT_WORDBREAK);
            SelectObject(draft, before);
            _ = DeleteObject(font.into());
        };
        line(big, 72.0, 255, -100.0);
        line(small, 17.0, 191, 20.0);
        _ = BitBlt(to, 0, 0, all.right, all.bottom, Some(draft), 0, 0, SRCCOPY);
        SelectObject(draft, old);
        _ = DeleteObject(bitmap.into());
        _ = DeleteDC(draft);
        _ = EndPaint(window, &about);
    }
}

/// 一条线卡住时，黑屏自己收不起来：另一条线看着，几秒没动静就整个退出，钩子和黑屏跟着没。
struct Guardian {
    seen: Arc<AtomicU64>,
    over: Arc<AtomicBool>,
}
impl Guardian {
    fn new() -> Guardian {
        let one = Guardian { seen: Arc::default(), over: Arc::default() };
        let (seen, over) = (one.seen.clone(), one.over.clone());
        thread::spawn(move || {
            let (mut last, mut missed) = (0, 0);
            while !over.load(Ordering::Acquire) {
                thread::sleep(Duration::from_secs(1));
                let now = seen.load(Ordering::Acquire);
                missed = if now == last { missed + 1 } else { 0 };
                last = now;
                if missed >= 5 && !over.load(Ordering::Acquire) {
                    std::process::exit(1);
                }
            }
        });
        one
    }
}
impl Drop for Guardian {
    fn drop(&mut self) {
        self.over.store(true, Ordering::Release);
    }
}

/// 该不该吃：按下都吃，松开只吃按下时吃掉了的。
fn fresh(eaten: &RefCell<HashSet<u32>>, one: u32, down: bool) -> bool {
    eaten.try_borrow_mut().is_ok_and(|mut eaten| if down { eaten.insert(one); true } else { eaten.remove(&one) })
}
fn hold(data: &Value, work: &Work) -> Done {
    static BUSY: AtomicBool = AtomicBool::new(false);
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err(Trouble("failed:locked".into()));
    }
    let done = locked(data, work);
    line::keys(None);
    line::mouse(None);
    LOCK.set(None);
    BUSY.store(false, Ordering::Release);
    done
}
fn locked(data: &Value, work: &Work) -> Done {
    line::aware();
    let guardian = Guardian::new();
    LOCK.set(Some(Lock { clock: Clock { end: Clock::length(data["seconds"].as_f64()), pressed: None }, from: Instant::now(), chinese: chinese(data) }));
    // 只吃锁上以后按下的。锁上以前就按着的，松开要给系统，不然解开以后它以为一直按着
    let (keys, buttons) = (RefCell::new(HashSet::new()), RefCell::new(HashSet::new()));
    let hooked = line::keys(Some(Rc::new(move |event: &KeyEvent| fresh(&keys, event.key.vk.into(), event.down)))) && line::mouse(Some(Rc::new(move |event: &MouseEvent| {
        match event.what {
            Mouse::Down(button) | Mouse::Up(button) => {
                let down = matches!(event.what, Mouse::Down(_));
                if button == 0 {
                    with(|lock| lock.pressed(down));
                }
                fresh(&buttons, button, down)
            }
            _ => true,
        }
    })));
    if !hooked {
        return Err(Trouble("failed:hook".into()));
    }
    // SAFETY: 没有参数
    let before = unsafe { GetForegroundWindow() };
    let all = || front::screens().iter().filter_map(Cover::new).collect::<Vec<_>>();
    let places = || front::screens().iter().map(|screen| screen.whole).collect::<Vec<_>>();
    let (mut covers, mut known) = (all(), places());
    if covers.is_empty() {
        return Err(Trouble("failed:hook".into()));
    }
    // 管理员窗口在最前面时钩子收不到键，所以把键盘拿到黑屏上来
    panes::raise(covers[0].0);
    let (mut last, mut checked) = (None, Instant::now());
    line::pump(|| {
        guardian.seen.fetch_add(1, Ordering::AcqRel);
        if work.stopped() || with(|lock| lock.clock.over(lock.now())).unwrap_or(true) {
            return None;
        }
        if checked.elapsed() > Duration::from_secs(1) {
            checked = Instant::now();
            line::check();
            let now = places();
            // 插拔了屏幕
            if now != known {
                (covers, known, last) = (all(), now, None);
            }
        }
        let words = with(|lock| lock.words());
        if words != last {
            last = words;
            covers.iter().for_each(Cover::draw);
        }
        Some(100)
    });
    // 解开时鼠标键还按着，松开那下要接着吃掉，不然会点到下面的东西。最多等两秒，别的不再拦
    line::keys(None);
    let from = Instant::now();
    line::pump(|| (with(|lock| lock.clock.pressed.is_some()) == Some(true) && from.elapsed() < Duration::from_secs(2) && !work.stopped()).then_some(20));
    drop(covers);
    if !before.is_invalid() {
        panes::raise(before);
    }
    Ok(Value::Null)
}
pub const JOBS: &[Job] = &[once("input.lock", hold)];

#[cfg(test)]
mod tests {
    use super::*;

    /// 只试时间和字，绝不真的锁。
    #[test]
    fn keys_held_before_it_locked_are_let_go() {
        let eaten = RefCell::default();
        assert!(!fresh(&eaten, 0x11, false), "用快捷键锁的，Ctrl 松开要给系统");
        assert!(fresh(&eaten, 0x41, true) && fresh(&eaten, 0x41, true) && fresh(&eaten, 0x41, false) && !fresh(&eaten, 0x41, false));
    }
    #[test]
    fn says_how_to_get_out() {
        let mut lock = Lock { clock: Clock { end: 60.0, pressed: None }, from: Instant::now(), chinese: true };
        let (big, small) = lock.words();
        assert!(big == "60" && small.contains("3 秒解开") && small.contains("Ctrl+Alt+Del"));
        lock.from -= Duration::from_secs(10);
        lock.pressed(true);
        lock.from -= Duration::from_secs(1);
        lock.pressed(true);
        assert!(lock.words().1.contains("再按住 2 秒"), "一直按着，不重新算");
        lock.from -= Duration::from_secs(2);
        assert!(lock.clock.over(lock.now()));
        lock.pressed(false);
        assert!(!lock.clock.over(lock.now()));
        lock.chinese = false;
        assert!(lock.words().1.contains("Hold the left mouse button"));
    }
}
