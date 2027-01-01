//! 鼠标里只判断、不碰系统的那些，对应 `app/senses/MouseRules.swift`：侧键怎么发、连点算不算、滚多快、指针改成多少。

use std::collections::HashMap;

use serde_json::{Value, json};

use super::keys_rules::Combo;

/// 系统给侧键的编号：`3` 是后退，`4` 是前进，和 Mac 一样。
pub const BACK: u32 = 3;
pub const FORWARD: u32 = 4;

/// 一个键按下时就定好整次怎么办，松开以前换了应用也不变。
#[derive(Clone, Debug, PartialEq)]
pub enum Plan {
    Leave,
    Drag,
    Roam,
    Does(String),
    Send(Combo),
    Number(u32),
}
/// 网页里系统自带中键滚动，认链接也准，让给它。
pub fn browser(app: &str) -> bool {
    ["chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "vivaldi.exe", "opera.exe", "arc.exe", "chromium.exe"].contains(&app)
}
/// `under` 是指针下面的应用，`front` 是在最前面的。
pub fn plan(what: &Value, under: &str, front: &str, wants: &Value) -> Plan {
    if wants["skip"].as_array().is_some_and(|all| all.iter().any(|one| one == front)) {
        return Plan::Leave;
    }
    if let Some(combo) = Combo::of(&what["send"]) {
        return Plan::Send(combo);
    }
    match what.as_str().unwrap_or("none") {
        "none" => Plan::Leave,
        "drag" => Plan::Drag,
        "auto" if browser(under) => Plan::Leave,
        "auto" => Plan::Roam,
        // Windows 的应用都认侧键，没有“两指轻扫”，`swipe` 也当侧键。快捷键只到得了最前面的应用，指着后面的窗口时不能发
        way @ ("back" | "forward") if wants["backIn"][under] == "keys" && under == front => Plan::Does(way.into()),
        "back" => Plan::Number(BACK),
        "forward" => Plan::Number(FORWARD),
        other => Plan::Does(other.into()),
    }
}
/// 按住推开：推够远了做什么。像推桌面一样，往左推，右边的桌面过来。没推够是空的。
pub fn pushed(x: f64, y: f64) -> Option<&'static str> {
    const FAR: f64 = 70.0;
    (x.abs().max(y.abs()) > FAR).then_some(if x.abs() > y.abs() { if x < 0.0 { "right" } else { "left" } } else if y < 0.0 { "windows" } else { "app" })
}

/// 按键的弹片老了，按一下会松开又弹回来，只隔几毫秒。松开以后太快又按下的那次不算。
#[derive(Default)]
pub struct Bounce {
    /// 秒。0 是不滤。
    pub gap: f64,
    /// 每个键上次什么时候松开的，和吃掉的那次是什么时候按的。
    all: HashMap<u32, (f64, Option<f64>)>,
}
impl Bounce {
    pub fn new(gap: f64) -> Bounce {
        Bounce { gap, all: HashMap::new() }
    }
    /// 返回 `false` 是吃掉。
    pub fn down(&mut self, button: u32, at: f64) -> bool {
        let one = self.all.entry(button).or_insert((f64::NEG_INFINITY, None));
        one.1 = (at - one.0 < self.gap).then_some(at);
        one.1.is_none()
    }
    pub fn up(&mut self, button: u32, at: f64) -> bool {
        let one = self.all.entry(button).or_insert((f64::NEG_INFINITY, None));
        one.0 = at;
        one.1.take().is_none()
    }
    /// 吃掉以后一直没松开的，那就是真按着，要还给应用。返回要补按哪几个。
    pub fn real(&mut self, at: f64) -> Vec<u32> {
        let gap = self.gap;
        self.all.iter_mut().filter_map(|(button, one)| one.1.is_some_and(|since| at - since >= gap).then(|| { one.1 = None; *button })).collect()
    }
    pub fn waits(&self) -> bool {
        self.all.values().any(|one| one.1.is_some())
    }
}

/// 中键：按住推开就滚，松手停；点一下也开始滚，再点一下停。点在链接上还是普通的中键。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Roam {
    #[default]
    Idle,
    Pressed(f64, f64),
    Asking(f64, f64),
    Rolling { x: f64, y: f64, held: bool },
}
pub const STILL: f64 = 10.0;
impl Roam {
    pub fn anchor(&self) -> Option<(f64, f64)> {
        if let Roam::Rolling { x, y, .. } = *self { Some((x, y)) } else { None }
    }
    /// 正在滚时再按，只是停下。
    pub fn down(&mut self, x: f64, y: f64) {
        *self = if self.anchor().is_some() { Roam::Idle } else { Roam::Pressed(x, y) };
    }
    /// 返回 `true` 是刚开始滚。
    pub fn moved(&mut self, to: (f64, f64)) -> bool {
        let Roam::Pressed(x, y) = *self else { return false };
        let far = (to.0 - x).abs().max((to.1 - y).abs()) > STILL;
        if far {
            *self = Roam::Rolling { x, y, held: true };
        }
        far
    }
    /// 返回一个点，是要去看看那里是不是链接。
    pub fn up(&mut self) -> Option<(f64, f64)> {
        match *self {
            Roam::Pressed(x, y) => {
                *self = Roam::Asking(x, y);
                return Some((x, y));
            }
            Roam::Rolling { held: true, .. } => *self = Roam::Idle,
            _ => {}
        }
        None
    }
    /// 看完了。返回 `true` 是把刚才那一下中键还给应用。
    pub fn answer(&mut self, link: bool) -> bool {
        let Roam::Asking(x, y) = *self else { return false };
        *self = if link { Roam::Idle } else { Roam::Rolling { x, y, held: false } };
        link
    }
}
/// 离起点多远，每秒滚多少像素。近的时候慢，能读字；远了越来越快。
pub fn pace(away: f64) -> f64 {
    let far = (away.abs() - STILL).max(0.0);
    (4.0 * far + 0.06 * far * far).min(8000.0) * away.signum()
}
/// 从点到的东西往外数，都是什么（UI Automation 的编号）。说不准就当成链接，宁可少滚一次，也不吃掉用户的中键。
pub fn pressable(kinds: &[i32]) -> bool {
    const PAGE: i32 = 50030;
    // 按钮、复选框、下拉框、链接、菜单项、单选、标签页、分开的按钮、标题栏
    const HOT: [i32; 9] = [50000, 50002, 50003, 50005, 50011, 50013, 50019, 50031, 50037];
    kinds.is_empty() || kinds.iter().take_while(|kind| **kind != PAGE).any(|kind| HOT.contains(kind))
}

/// 滚轮的一格，系统写成 120，常见的应用滚 100 像素。
const NOTCH: f64 = 120.0;
pub fn wheel_of(pixels: f64) -> f64 {
    pixels * NOTCH / 100.0
}
/// 滚轮一格一格的，触控板是连续的，不碰。
pub fn notched(delta: i32) -> bool {
    delta != 0 && delta % NOTCH as i32 == 0
}
/// 这一下该往哪边：用户给这只鼠标选了“自然”就反过来。Windows 自己不反。
pub fn sign(wheel: &Value, mouse: &str) -> f64 {
    if wheel["natural"][mouse] == true { -1.0 } else { 1.0 }
}
/// 滚一格走多远，单位是系统的滚轮单位。
pub fn step(wheel: &Value) -> f64 {
    wheel_of(wheel["step"].as_f64().filter(|n| *n > 0.0).unwrap_or(60.0).min(1000.0))
}
/// 还没滚完的距离，一点点补成连续的。
#[derive(Default)]
pub struct Glide {
    rest: [f64; 2],
    /// 不到一个单位的留到下一次。
    part: [f64; 2],
}
impl Glide {
    /// 换方向时马上停住，不用先把剩下的滚完。`axis` 是 0 横 1 竖。
    pub fn add(&mut self, axis: usize, by: f64) {
        if self.rest[axis] * by < 0.0 {
            self.rest[axis] = 0.0;
        }
        self.rest[axis] += by;
    }
    pub fn busy(&self) -> bool {
        self.rest != [0.0; 2]
    }
    /// 过了 `passed` 秒，这次滚多少。
    pub fn step(&mut self, passed: f64) -> [i32; 2] {
        let share = 1.0 - (-passed / 0.075).exp();
        let last = self.rest.iter().all(|n| n.abs() < 0.5);
        std::array::from_fn(|i| {
            let by = if last { self.rest[i] } else { self.rest[i] * share };
            self.rest[i] -= by;
            whole(&mut self.part[i], by)
        })
    }
}
/// 加上 `by`，拿走整数的部分。
pub fn whole(part: &mut f64, by: f64) -> i32 {
    *part += by;
    let whole = part.trunc();
    *part -= whole;
    whole as i32
}

/// 系统的指针设置：速度 1 到 20，和加速的三个数。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pointer {
    pub speed: i32,
    pub curve: [i32; 3],
}
/// 系统的 20 档各是几倍，微软写在说明里的。
const TIMES: [f64; 20] = [0.03125, 0.0625, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0, 3.25, 3.5];
/// 比原来快几倍是哪一档，挑最近的。
pub fn faster(was: i32, times: f64) -> i32 {
    let wanted = TIMES[was.clamp(1, 20) as usize - 1] * times.clamp(0.1, 10.0);
    let near = |n: &usize| (TIMES[*n].ln() - wanted.ln()).abs();
    (0..20).min_by(|a, b| near(a).total_cmp(&near(b))).unwrap_or(9) as i32 + 1
}
/// 现在该是什么样：正在动的是 `mouse` 这只。
pub fn wanted(was: Pointer, straight: bool, speeds: &Value, mouse: Option<&str>) -> Pointer {
    let times = mouse.and_then(|key| speeds[key].as_f64());
    Pointer { speed: times.map_or(was.speed, |times| faster(was.speed, times)), curve: if straight { [0; 3] } else { was.curve } }
}
/// 改过什么，记在硬盘上：原来的、改成的，和改它的程序。
pub fn note(was: Pointer, set: Pointer, pid: u32) -> Value {
    let one = |p: Pointer| json!({ "speed": p.speed, "curve": p.curve });
    json!({ "pid": pid, "was": one(was), "set": one(set) })
}
fn pointer(given: &Value) -> Option<Pointer> {
    let curve: Vec<i32> = given["curve"].as_array()?.iter().filter_map(|n| n.as_i64().map(|n| n as i32)).collect();
    Some(Pointer { speed: given["speed"].as_i64()? as i32, curve: curve.try_into().ok()? })
}
pub fn noted(note: &Value) -> Option<(Pointer, Pointer)> {
    pointer(&note["was"]).zip(pointer(&note["set"]))
}
/// 还原成什么。只还原我们改过、现在还是那样的：用户后来自己改了、重启过，就不动。
pub fn back(was: Pointer, set: Pointer, now: Pointer) -> Pointer {
    Pointer { speed: if now.speed == set.speed { was.speed } else { now.speed }, curve: if now.curve == set.curve { was.curve } else { now.curve } }
}

/// 从系统给设备的名字里认出厂商和型号，写成 `厂商:型号`，拔了再插也不变。
/// 有线的写 `VID_046D&PID_C52B`，蓝牙的写 `VID&02046d_PID&b023`。
pub fn key_of(path: &str) -> Option<String> {
    let upper = path.to_ascii_uppercase();
    let number = |name: &str| {
        let rest = &upper[upper.find(name)? + name.len()..];
        let digits: String = rest.strip_prefix(['_', '&'])?.chars().take_while(char::is_ascii_hexdigit).collect();
        // 蓝牙的前面多两位，说号码是哪家发的
        u16::from_str_radix(digits.get(digits.len().checked_sub(4)?..)?, 16).ok()
    };
    Some(format!("{}:{}", number("VID")?, number("PID")?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn side_buttons_go_where_they_should() {
        let wants = json!({ "skip": ["game.exe"], "backIn": { "code.exe": "keys", "safari.exe": "swipe" } });
        let to = |what: &str, under: &str, front: &str| plan(&json!(what), under, front, &wants);
        assert_eq!(to("back", "chrome.exe", "chrome.exe"), Plan::Number(BACK));
        assert_eq!(to("forward", "safari.exe", "x"), Plan::Number(FORWARD), "没有轻扫，当侧键");
        assert_eq!(to("back", "code.exe", "code.exe"), Plan::Does("back".into()));
        assert_eq!(to("back", "code.exe", "x"), Plan::Number(BACK), "指着后面的窗口时不发快捷键");
        assert_eq!([to("back", "x", "game.exe"), to("none", "x", "x"), to("auto", "chrome.exe", "x")], [Plan::Leave, Plan::Leave, Plan::Leave]);
        assert_eq!([to("auto", "winword.exe", "x"), to("drag", "x", "x"), to("mute", "x", "x")], [Plan::Roam, Plan::Drag, Plan::Does("mute".into())]);
        assert_eq!(plan(&Value::Null, "x", "x", &wants), Plan::Leave);
        assert!(matches!(plan(&json!({ "send": { "key": 8, "flags": 1 << 20, "letter": "c" } }), "x", "x", &wants), Plan::Send(_)));
        assert_eq!([pushed(-80.0, 5.0), pushed(80.0, 5.0), pushed(3.0, -90.0), pushed(3.0, 90.0), pushed(60.0, 60.0)], [Some("right"), Some("left"), Some("windows"), Some("app"), None]);
    }
    #[test]
    fn worn_switches_do_not_double_click() {
        let mut b = Bounce::new(0.05);
        assert!(b.down(0, 1.0) && b.up(0, 1.1));
        assert!(!b.down(0, 1.12) && !b.up(0, 1.13), "弹回来的一下");
        assert!(b.down(1, 1.14), "别的键不受影响");
        assert!(b.down(0, 1.3) && b.up(0, 1.4), "真的双击没这么快");
        // 吃掉以后一直按着：在拖东西，还给应用
        assert!(!b.down(0, 1.42) && b.waits());
        assert!(b.real(1.44).is_empty());
        assert_eq!(b.real(1.48), [0]);
        assert!(!b.waits() && b.up(0, 2.0), "还过的，松开也要给");
        let mut off = Bounce::default();
        off.up(0, 1.0);
        assert!(off.down(0, 1.0));
    }
    #[test]
    fn middle_button_rolls() {
        let mut r = Roam::default();
        r.down(0.0, 0.0);
        assert!(!r.moved((5.0, 5.0)) && r.moved((0.0, 30.0)));
        assert_eq!((r.up(), r), (None, Roam::Idle), "松手就停");
        r.down(1.0, 2.0);
        assert_eq!(r.up(), Some((1.0, 2.0)));
        assert!(r.answer(true) && r == Roam::Idle, "链接还给应用");
        r.down(0.0, 0.0);
        r.up();
        assert!(!r.answer(false) && r.anchor() == Some((0.0, 0.0)));
        r.down(0.0, 90.0);
        assert_eq!((r.anchor(), r.up()), (None, None), "再点停下");
        assert!(!r.answer(false), "晚到的回答不算");
        assert_eq!([pace(5.0).abs(), pace(-10.0).abs()], [0.0, 0.0]);
        assert!(pace(-60.0) == -pace(60.0) && pace(200.0) > 3.0 * pace(60.0) && pace(9999.0) == 8000.0);
        assert!(pressable(&[]) && pressable(&[50020, 50005, 50030]) && pressable(&[50000]));
        assert!(!pressable(&[50020, 50026, 50030, 50019]) && !pressable(&[50004, 50033, 50032]));
    }
    #[test]
    fn the_wheel_glides_the_whole_way() {
        assert_eq!([notched(120), notched(-240), notched(30), notched(0)], [true, true, false, false]);
        let wheel = json!({ "step": 100, "natural": { "1:2": true, "1:3": false } });
        assert_eq!((step(&wheel), step(&json!({}))), (120.0, 72.0));
        assert_eq!([sign(&wheel, "1:2"), sign(&wheel, "1:3"), sign(&wheel, ""), sign(&json!({}), "1:2")], [-1.0, 1.0, 1.0, 1.0]);
        let mut g = Glide::default();
        g.add(1, 72.0);
        g.add(1, 72.0);
        let mut all = 0;
        for _ in 0..200 {
            let [x, y] = g.step(0.008);
            assert!(x == 0 && y >= 0);
            all += y;
        }
        assert!((143..=144).contains(&all) && !g.busy(), "一共滚了 {all}");
        g.add(1, 500.0);
        g.add(1, -10.0);
        assert!(g.step(0.05)[1] <= 0, "换方向马上停");
    }
    #[test]
    fn pointer_speed_comes_back() {
        assert_eq!([faster(10, 1.0), faster(10, 2.0), faster(10, 0.5), faster(10, 9.0), faster(6, 2.0), faster(1, 0.1)], [10, 14, 6, 20, 10, 1]);
        let was = Pointer { speed: 10, curve: [6, 10, 1] };
        let speeds = json!({ "1:2": 2.0 });
        assert_eq!(wanted(was, false, &speeds, Some("1:2")), Pointer { speed: 14, ..was });
        assert_eq!(wanted(was, false, &speeds, Some("9:9")), was, "别的鼠标照原来的");
        let set = wanted(was, true, &speeds, Some("1:2"));
        assert_eq!(set, Pointer { speed: 14, curve: [0; 3] });
        assert_eq!(noted(&note(was, set, 7)), Some((was, set)));
        assert_eq!([noted(&json!({})), noted(&json!({ "was": { "speed": 1, "curve": [1] }, "set": {} }))], [None, None]);
        assert_eq!(back(was, set, set), was);
        assert_eq!(back(was, set, Pointer { speed: 5, curve: [0; 3] }), Pointer { speed: 5, curve: was.curve }, "用户自己改过的留着");
        assert_eq!(back(was, set, was), was, "重启过，本来就是原来的");
    }
    #[test]
    fn mice_are_told_apart() {
        assert_eq!(key_of(r"\\?\HID#VID_046D&PID_C52B&MI_01&Col01#8&1b1f0c5&0&0000#{378de44c-56ef-11d1-bc8c-00a0c91405dd}").as_deref(), Some("1133:50475"));
        assert_eq!(key_of(r"\\?\HID#{00001812-0000-1000-8000-00805f9b34fb}_Dev_VID&02046d_PID&b023_REV&0011_e4d2#9&2&0000#{378de44c}").as_deref(), Some("1133:45091"));
        assert_eq!([key_of(r"\\?\ACPI#PNP0F13#4&1&0#{378de44c}"), key_of(r"\\?\ROOT#RDP_MOU#0000#{378de44c}"), key_of("")], [None, None, None]);
    }
}
