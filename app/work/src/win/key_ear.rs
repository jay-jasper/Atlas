//! 共用的键盘钩子：同一个程序里几样活都要听键盘时（按键音、音量键调显示器），只装一个，挨个问。
//! 键盘规则（`keys.rs`）每个工具自己一个程序，到不了这里。按了什么不写日志、不留着。

use std::{
    rc::Rc,
    sync::{Arc, Mutex, Once, mpsc},
    thread,
    time::{Duration, Instant},
};

use super::{
    front::lock,
    line::{self, Bell, KeyEvent},
};

/// 回 `true` 就不交给别的应用。要马上回：回得慢，整台电脑打字都跟着卡。
type Hand = Arc<dyn Fn(&KeyEvent) -> bool + Send + Sync>;
struct State {
    next: u64,
    hands: Vec<(u64, Hand)>,
    /// 等着知道装没装上的。
    asks: Vec<mpsc::Sender<bool>>,
}
static STATE: Mutex<State> = Mutex::new(State { next: 0, hands: vec![], asks: vec![] });
static BELL: Bell = Bell::new();

/// 正在听。放掉就不听了，没有人听时钩子也摘掉。
pub struct Ear(u64);
impl Drop for Ear {
    fn drop(&mut self) {
        lock(&STATE).hands.retain(|one| one.0 != self.0);
        BELL.ring();
    }
}
/// 开始听。系统不让装就没有。
pub fn listen(hand: impl Fn(&KeyEvent) -> bool + Send + Sync + 'static) -> Option<Ear> {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let (ready, wait) = mpsc::channel();
        _ = thread::Builder::new().name("keys".into()).spawn(move || work(&ready));
        _ = wait.recv();
    });
    let (to, from) = mpsc::channel();
    let ear = {
        let mut now = lock(&STATE);
        now.next += 1;
        let id = now.next;
        now.hands.push((id, Arc::new(hand)));
        now.asks.push(to);
        Ear(id)
    };
    BELL.ring();
    // 没等到就当没装上，`ear` 放掉时收回去
    from.recv_timeout(Duration::from_secs(3)).unwrap_or(false).then_some(ear)
}
fn work(ready: &mpsc::Sender<()>) {
    BELL.here();
    _ = ready.send(());
    let (mut on, mut checked) = (false, Instant::now());
    line::pump(|| {
        let (wanted, asks) = {
            let mut now = lock(&STATE);
            (!now.hands.is_empty(), std::mem::take(&mut now.asks))
        };
        if wanted != on {
            on = line::keys(wanted.then(|| Rc::new(heard) as _));
        }
        asks.into_iter().for_each(|to| _ = to.send(on));
        if on && checked.elapsed() > Duration::from_secs(3) {
            checked = Instant::now();
            line::check();
        }
        Some(if on { 3000 } else { u32::MAX })
    });
}
fn heard(event: &KeyEvent) -> bool {
    // 先抄出来再问：问的时候别人可能正要走
    let hands: Vec<Hand> = lock(&STATE).hands.iter().map(|one| one.1.clone()).collect();
    // 有一个要拦就拦，别的照样听得到
    let mut eaten = false;
    hands.iter().for_each(|hand| eaten |= hand(event));
    eaten
}
