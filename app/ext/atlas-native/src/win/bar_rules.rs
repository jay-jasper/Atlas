//! 托盘图标里不碰系统的部分。Mac 上也跑测试。

use std::f64::consts::TAU;

use super::{Color, Item, Key, TURNS, What};
use crate::windows::geometry::Rect;

/// 说明最长几个字（UTF-16），系统的格子连结尾的 0 是 128。
const TIP: usize = 127;
/// 菜单里一行最长几个字，再长菜单会横跨半个屏幕。
const ROW: usize = 80;
/// 滚轮滚一格系统给多少。
const NOTCH: i32 = 120;
/// 小方块里最多画几格曲线。
const BARS: usize = 8;

/// 图标在托盘里的编号。系统靠程序的位置和它记住用户有没有把图标拖出来，所以每次打开都要一样。
/// 点击的消息里只带得下 16 位。0 和 1 不用，NSH 自己的图标是 1。
pub fn number(key: &Key, taken: impl Fn(u32) -> bool) -> u32 {
    let hash = key.0.bytes().chain([b'#']).chain(key.1.bytes()).fold(0x811C_9DC5_u32, |hash, byte| (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193));
    let first = (hash ^ (hash >> 16)) & 0xFFFF;
    (0..0xFFFF).map(|n| (first + n) & 0xFFFF).find(|n| *n > 1 && !taken(*n)).unwrap_or(2)
}

/// 截到放得下，不把一个字切成两半。
pub fn tip(text: &str) -> Vec<u16> {
    let mut units = vec![];
    for one in text.chars() {
        if units.len() + one.len_utf16() > TIP {
            break;
        }
        units.extend_from_slice(one.encode_utf16(&mut [0; 2]));
    }
    units
}

/// 菜单里的一行：名字、小字、右边的快捷键。系统的菜单没有第二行，小字接在名字后面。
pub fn row(item: &Item) -> String {
    let note = item.note.as_deref().filter(|note| !note.is_empty()).map(|note| format!(" — {note}")).unwrap_or_default();
    // 制表符会被当成快捷键的分隔
    let all: Vec<char> = format!("{}{note}", item.title).chars().map(|one| if one.is_control() { ' ' } else { one }).collect();
    let text = if all.len() > ROW { all[..ROW - 1].iter().collect::<String>().trim_end().to_owned() + "…" } else { all.iter().collect() };
    let keys = item.keys.as_deref().and_then(keys).map(|keys| format!("\t{keys}")).unwrap_or_default();
    // 一个 & 会变成下划线
    text.replace('&', "&&") + &keys
}

/// `ctrl+alt+left` 换成 Windows 的写法。不认识的就不写。
fn keys(all: &str) -> Option<String> {
    const HELD: [&str; 4] = ["Win", "Ctrl", "Alt", "Shift"];
    let mut parts = all.split('+').rev();
    let key = parts.next()?;
    let mut held = [false; 4];
    for part in parts {
        held[match part {
            "cmd" => 0,
            "mod" | "ctrl" => 1,
            "alt" => 2,
            "shift" => 3,
            _ => return None,
        }] = true;
    }
    let name = match key {
        "up" => "Up",
        "down" => "Down",
        "left" => "Left",
        "right" => "Right",
        "home" => "Home",
        "end" => "End",
        "pageup" => "Page Up",
        "pagedown" => "Page Down",
        "enter" => "Enter",
        "tab" => "Tab",
        "space" => "Space",
        "escape" => "Esc",
        "backspace" => "Backspace",
        "delete" => "Delete",
        _ if key.chars().count() == 1 => &key.to_uppercase(),
        _ => {
            key.strip_prefix('f')?.parse::<u32>().ok().filter(|n| (1..=24).contains(n))?;
            &key.to_uppercase()
        }
    };
    Some(HELD.into_iter().zip(held).filter_map(|(one, on)| on.then_some(one)).chain([name]).collect::<Vec<_>>().join("+"))
}

/// 攒着的加上新滚的，一共几格，和剩下不够一格的。触控板一次给不满一格。
pub fn notches(kept: i32, by: i32) -> (i32, i32) {
    // 换了方向，攒着的不算
    let all = if kept.signum() * by.signum() < 0 { by } else { kept + by };
    (all / NOTCH, all % NOTCH)
}

/// 每块屏的左上角在界面框架的坐标里是哪。框架按点算，一块屏挨着谁就贴着谁放，各用各的缩放。
/// `all` 是像素和每点几个像素，主屏是第一块。
// shortcut: 三块以上、缩放不同、又互相挤着的，框架还会再挪开一点，这里没跟
pub fn corners(all: &[(Rect, f64)]) -> Vec<(f64, f64)> {
    let Some((_, main)) = all.first() else { return vec![] };
    let mut placed: Vec<Option<(f64, f64)>> = all.iter().enumerate().map(|(i, _)| (i == 0).then_some((0.0, 0.0))).collect();
    for _ in all {
        for child in 0..all.len() {
            if placed[child].is_none() {
                placed[child] = (0..all.len()).find_map(|parent| beside(all[parent], placed[parent]?, all[child]));
            }
        }
    }
    placed.into_iter().zip(all).map(|(at, (r, _))| at.unwrap_or((r.x / main, r.y / main))).collect()
}
/// 贴着 `p` 的哪一边放。没挨着是 `None`。
fn beside((p, by): (Rect, f64), (x, y): (f64, f64), (c, own): (Rect, f64)) -> Option<(f64, f64)> {
    let along = (x + (c.x - p.x) / by, y + (c.y - p.y) / by);
    if p.y.max(c.y) <= p.bottom().min(c.bottom()) {
        if c.x == p.right() {
            return Some((x + p.w / by, along.1));
        }
        if c.right() == p.x {
            return Some((x - c.w / own, along.1));
        }
    }
    if p.x.max(c.x) <= p.right().min(c.right()) {
        if c.y == p.bottom() {
            return Some((along.0, y + p.h / by));
        }
        if c.bottom() == p.y {
            return Some((along.0, y - c.h / own));
        }
    }
    None
}

/// 近似 Windows 自己在深、浅两种底上用的颜色。没写颜色的跟任务栏的字一样，写死的照写。
pub fn shade(color: Option<Color>, dark: bool) -> [u8; 3] {
    let (on_light, on_dark) = match color {
        Some(Color::Exact(exact)) => return exact,
        None => (0x00_0000, 0xFF_FFFF),
        Some(Color::Red) => (0xC4_2B1C, 0xFF_6B63),
        Some(Color::Orange) => (0xBC_4B09, 0xFF_9A3C),
        Some(Color::Yellow) => (0x8A_6500, 0xFC_E100),
        Some(Color::Green) => (0x0F_7B0F, 0x6C_CB5F),
        Some(Color::Blue) => (0x00_5FB8, 0x60_CDFF),
        Some(Color::Purple) => (0x74_4DA9, 0xB4_A0FF),
        Some(Color::Gray) => (0x61_6161, 0xA0_A0A0),
    };
    let [_, r, g, b] = u32::to_be_bytes(if dark { on_dark } else { on_light });
    [r, g, b]
}

/// 形状都写成 SVG，和包里的图标走同一条路画。只有浓淡有用，颜色后面再上。
fn svg(inside: &str) -> String {
    format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">{inside}</svg>"#)
}
/// 没有合适的符号时画的圆点。
pub fn dot() -> String {
    svg(r#"<circle cx="8" cy="8" r="2.5"/>"#)
}
/// 圆环、量条、曲线。别的不是形状。
pub fn shape(what: &What) -> Option<String> {
    let bar = |x: f64, wide: f64, v: f64, more: &str| {
        let tall = (v * 14.0).max(1.0);
        format!(r#"<rect x="{x:.2}" y="{:.2}" width="{wide:.2}" height="{tall:.2}" rx="{:.2}"{more}/>"#, 15.0 - tall, (wide.min(tall) / 2.0).min(1.5))
    };
    Some(svg(&match what {
        What::Ring(v) => ring(0.0, *v),
        What::Meter(v) => bar(4.5, 7.0, 1.0, r#" opacity=".3""#) + &bar(4.5, 7.0, *v, ""),
        What::Graph(all) => {
            let all = &all[all.len().saturating_sub(BARS)..];
            let step = 16.0 / all.len().max(4) as f64;
            all.iter().enumerate().map(|(i, v)| bar(i as f64 * step, step - 0.5, *v, "")).collect()
        }
        _ => return None,
    }))
}
/// 转到第几步的圆环。
pub fn busy(turn: u32) -> String {
    svg(&ring(f64::from(turn) / f64::from(TURNS), 0.28))
}
/// 淡的一整圈，上面从 `from` 顺时针走 `part` 圈，正上方是 0。
fn ring(from: f64, part: f64) -> String {
    const R: f64 = 6.25;
    let round = |more: &str| format!(r#"<circle cx="8" cy="8" r="{R}" fill="none" stroke="black" stroke-width="2.5"{more}/>"#);
    let turned = format!(r#" stroke-dasharray="{:.3} {:.3}" transform="rotate({:.1} 8 8)""#, part * R * TAU, R * TAU, from * 360.0 - 90.0);
    round(r#" opacity=".3""#) + &if part > 0.0 { round(&turned) } else { String::new() }
}

/// 在大纸上画好的字，按真正有墨的地方放到小方块正中。`ink` 是每格的浓淡，一行 `wide` 格。没有墨、放不下是 `None`。
pub fn centered(ink: &[u8], wide: usize, side: usize) -> Option<Vec<u8>> {
    let spots = || ink.iter().enumerate().filter(|(_, v)| **v > 0).map(|(i, _)| (i % wide, i / wide));
    let (left, right) = (spots().map(|at| at.0).min()?, spots().map(|at| at.0).max()?);
    let (top, bottom) = (spots().map(|at| at.1).min()?, spots().map(|at| at.1).max()?);
    let (w, h) = (right - left + 1, bottom - top + 1);
    if w > side || h > side {
        return None;
    }
    let mut out = vec![0; side * side * 4];
    for y in 0..h {
        for x in 0..w {
            out[(((side - h) / 2 + y) * side + (side - w) / 2 + x) * 4 + 3] = ink[(top + y) * wide + left + x];
        }
    }
    Some(out)
}

/// 系统符号在 Windows 上换成什么。
#[derive(Debug, PartialEq)]
pub enum Sign<'a> {
    /// 图标字体里的字。
    Glyph(char),
    /// 圈里、日历里的数字：方块太小，只画数字。
    Number(&'a str),
}

/// Mac 的符号对到 `Segoe Fluent Icons` 和 `Segoe MDL2 Assets` 都有的字，照微软文档里的两张表核对过。
/// 没有一样的就用意思最近的。
pub fn sign(name: &str) -> Option<Sign<'_>> {
    if let Some((number, "calendar" | "circle" | "circle.fill" | "square" | "square.fill")) = name.split_once('.')
        && number.parse::<u8>().is_ok()
    {
        return Some(Sign::Number(number));
    }
    Some(Sign::Glyph(match name {
        "app" | "app.dashed" => '\u{ECAA}',
        "arrow.clockwise" => '\u{E72C}',
        "arrow.counterclockwise" => '\u{EF3B}',
        "arrow.down" | "arrow.down.right" => '\u{E74B}',
        "arrow.down.circle" | "square.and.arrow.down" => '\u{E896}',
        "arrow.left" => '\u{E72B}',
        "arrow.right" => '\u{E72A}',
        "arrow.triangle.2.circlepath" => '\u{E895}',
        "arrow.up" | "arrow.up.right" => '\u{E74A}',
        "arrow.up.and.down.text.horizontal" => '\u{EC8F}',
        "arrow.up.circle" => '\u{E898}',
        "arrow.up.forward" | "arrow.up.forward.app" => '\u{E8A7}',
        "arrow.uturn.backward" => '\u{E7A7}',
        "arrow.uturn.forward" => '\u{E7A6}',
        "backward" => '\u{EB9E}',
        "battery.100" => '\u{E83F}',
        "bell" => '\u{EA8F}',
        "bell.slash" => '\u{E7ED}',
        "bolt" => '\u{E945}',
        "book" => '\u{E736}',
        "calendar" => '\u{E787}',
        "calendar.day.timeline.left" => '\u{E8BF}',
        "camera" => '\u{E722}',
        "chart.bar" => '\u{E9D2}',
        "character.book.closed" => '\u{E82D}',
        "character.bubble" => '\u{F2B7}',
        "checklist" => '\u{E9D5}',
        "checkmark" => '\u{E73E}',
        "checkmark.circle" => '\u{E930}',
        "checkmark.circle.fill" => '\u{EC61}',
        "circle" => '\u{EA3A}',
        "circle.fill" => '\u{EA3B}',
        "clock" => '\u{E823}',
        "clock.arrow.circlepath" => '\u{E81C}',
        "clock.badge.xmark" => '\u{EA99}',
        "cloud" | "icloud" => '\u{E753}',
        "cpu" => '\u{E950}',
        "crop" => '\u{E7A8}',
        "cup.and.saucer" => '\u{EC32}',
        "display" => '\u{E7F4}',
        "doc" => '\u{E8A5}',
        "doc.on.clipboard" => '\u{E77F}',
        "doc.on.doc" => '\u{E8C8}',
        "dollarsign.circle" => '\u{E8C7}',
        "ellipsis" | "ellipsis.circle" => '\u{E712}',
        "envelope" => '\u{E715}',
        "exclamationmark.triangle" => '\u{E7BA}',
        "eye" => '\u{E890}',
        "eye.slash" => '\u{ECE4}',
        "film.stack" => '\u{E8B2}',
        "bookmark" | "flag" => '\u{E7C1}',
        "flame" => '\u{ECAD}',
        "folder" => '\u{E8B7}',
        "forward" => '\u{EB9D}',
        "gearshape" => '\u{E713}',
        "globe" => '\u{E774}',
        "headphones" => '\u{E7F6}',
        "heart" => '\u{EB51}',
        "heart.fill" => '\u{EB52}',
        "house" => '\u{E80F}',
        "infinity" => '\u{E8EE}',
        "info.circle" => '\u{E946}',
        "internaldrive" => '\u{EDA2}',
        "keyboard" => '\u{E765}',
        "link" => '\u{E71B}',
        "list.bullet" => '\u{E8FD}',
        "list.number" => '\u{EA37}',
        "location" => '\u{E81D}',
        "lock" => '\u{E72E}',
        "lock.open" => '\u{E785}',
        "macwindow" => '\u{E737}',
        "magnifyingglass" => '\u{E721}',
        "menubar.rectangle" => '\u{E90E}',
        "mic" => '\u{E720}',
        "mic.slash" => '\u{EC54}',
        "minus" => '\u{E738}',
        "minus.circle" => '\u{ECC9}',
        "moon" => '\u{E708}',
        "music.note" => '\u{EC4F}',
        "network" => '\u{E968}',
        "pause" | "pause.circle" | "playpause" => '\u{E769}',
        "pencil" => '\u{E70F}',
        "percent" => '\u{E94C}',
        "person" | "person.crop.circle" => '\u{E77B}',
        "person.2" => '\u{E716}',
        "phone" => '\u{E717}',
        "photo" => '\u{E8B9}',
        "photo.on.rectangle.angled" => '\u{E7C5}',
        "pin" => '\u{E718}',
        "play" | "play.circle" => '\u{E768}',
        "play.fill" => '\u{F5B0}',
        "plus" => '\u{E710}',
        "plus.circle" => '\u{ECC8}',
        "plusminus" => '\u{E94D}',
        "power" => '\u{E7E8}',
        "powerplug" => '\u{E83E}',
        "printer" => '\u{E749}',
        "questionmark.circle" => '\u{E897}',
        "record.circle" => '\u{E7C8}',
        "rectangle.dashed" => '\u{EF20}',
        "slider.horizontal.3" | "slider.horizontal.below.rectangle" | "slider.vertical.3" => '\u{E9E9}',
        "speaker" => '\u{E992}',
        "speaker.slash" => '\u{E74F}',
        "speaker.wave.2" => '\u{E767}',
        "square.and.arrow.up" => '\u{E72D}',
        "square.grid.2x2" => '\u{F0E2}',
        "star" => '\u{E734}',
        "star.fill" => '\u{E735}',
        "stop" | "stop.circle" => '\u{E71A}',
        "hourglass" | "stopwatch" | "timer" => '\u{E916}',
        "sun.max" => '\u{E706}',
        "tag" => '\u{E8EC}',
        "terminal" => '\u{E756}',
        "text.insert" => '\u{E8AC}',
        "text.quote" => '\u{E8E4}',
        "text.viewfinder" => '\u{E8FE}',
        "textformat.123" => '\u{E8D2}',
        "trash" => '\u{E74D}',
        "tray" => '\u{E7B8}',
        "tray.and.arrow.down" => '\u{E8B5}',
        "video" => '\u{E714}',
        "video.fill" => '\u{EA0C}',
        "web.camera" => '\u{E8B8}',
        "wifi" => '\u{E701}',
        "xmark" | "xmark.circle" => '\u{E711}',
        // 实心的没有单独的字，就用空心的
        _ => return sign(name.strip_suffix(".fill")?),
    }))
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use serde_json::{Value, json};

    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    /// 清单里 `menuBar` 下面每一个 `symbol`，几层都算。
    fn symbols(from: &Value, into: &mut Vec<String>) {
        match from {
            Value::Array(all) => all.iter().for_each(|one| symbols(one, into)),
            Value::Object(all) => {
                into.extend(all.get("symbol").and_then(Value::as_str).filter(|one| !one.is_empty()).map(str::to_owned));
                all.values().for_each(|one| symbols(one, into));
            }
            _ => {}
        }
    }

    /// 官方工具的图标和菜单里用到的符号，在 Windows 上都画得出来。
    #[test]
    fn every_symbol_in_an_official_icon_has_a_sign() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
        let mut found: Vec<(PathBuf, String)> = vec![];
        // 写在代码里的：`symbol:` 后面的每一个，三元式里的两个都算；拿来比较的不算
        let bar = regex::Regex::new(r"\bBar(Item|Content|Part|Entry)\b|\bmenuBar\.(set|menu|icon)\(").unwrap();
        let given = regex::Regex::new(r"\bsymbol:([^,}\n]*)").unwrap();
        let compared = regex::Regex::new(r#"[=!]==?\s*"[^"]*""#).unwrap();
        let name = regex::Regex::new(r#""([a-z0-9.]+)""#).unwrap();
        let mut read = |file: PathBuf| {
            let text = std::fs::read_to_string(&file).unwrap();
            if bar.is_match(&text) {
                for one in given.captures_iter(&text) {
                    let value = compared.replace_all(&one[1], "");
                    found.extend(name.captures_iter(&value).map(|name| (file.clone(), name[1].to_owned())));
                }
            }
        };
        let list = |folder: &Path| std::fs::read_dir(folder).into_iter().flatten().flatten().map(|one| one.path()).collect::<Vec<_>>();
        read(root.join("app/src/bar.ts"));
        let folders = list(&root.join("tools"));
        for file in folders.iter().flat_map(|folder| list(folder)) {
            let called = file.file_name().unwrap().to_string_lossy().into_owned();
            if (called.ends_with(".ts") || called.ends_with(".tsx")) && !called.contains(".test.") && !called.contains(".stage.") {
                read(file);
            }
        }
        for folder in folders {
            let Ok(text) = std::fs::read_to_string(folder.join("atlas.json")) else { continue };
            let mut all = vec![];
            symbols(&serde_json::from_str::<Value>(&text).unwrap()["menuBar"], &mut all);
            found.extend(all.into_iter().map(|one| (folder.clone(), one)));
        }
        assert!(found.len() > 80, "没扫到：{}", found.len());
        // 先放进变量再用的，上面扫不到
        found.extend(["mic", "mic.slash", "web.camera", "person.crop.circle", "28.calendar", "app"].map(|one| (PathBuf::new(), one.to_owned())));
        let missing: Vec<_> = found.iter().filter(|(_, one)| sign(one).is_none()).collect();
        assert!(missing.is_empty(), "对照表里没有：{missing:?}");
    }

    #[test]
    fn finds_the_sign_of_a_symbol() {
        assert_eq!(sign("gearshape"), Some(Sign::Glyph('\u{E713}')));
        assert_eq!(sign("gearshape.fill"), sign("gearshape"));
        assert_ne!(sign("play.fill"), sign("play"));
        assert_eq!((sign("3.circle"), sign("28.calendar")), (Some(Sign::Number("3")), Some(Sign::Number("28"))));
        assert_eq!((sign("no.such.thing"), sign(""), sign("x.circle")), (None, None, None));
    }

    #[test]
    fn keeps_the_same_number_for_the_same_icon() {
        let key = |tool: &str, which: &str| (tool.to_owned(), which.to_owned());
        let free = |_| false;
        // 写死：变了的话，用户拖出来过的图标会全部缩回去
        assert_eq!((number(&key("atlas.sysmon", ""), free), number(&key("atlas.sysmon", "net"), free)), (11383, 47239));
        assert_ne!(number(&key("a", "b"), free), number(&key("ab", ""), free));
        let first = number(&key("a", ""), free);
        assert!((2..=0xFFFF).contains(&first));
        assert_ne!(number(&key("a", ""), |n| n == first), first);
    }

    #[test]
    fn cuts_the_tip_between_characters() {
        assert_eq!(tip("中文"), "中文".encode_utf16().collect::<Vec<_>>());
        assert_eq!(tip(&"a".repeat(300)).len(), TIP);
        let cut = tip(&format!("{}😀b", "a".repeat(TIP - 1)));
        assert_eq!((cut.len(), String::from_utf16(&cut).is_ok()), (TIP - 1, true));
    }

    #[test]
    fn writes_a_menu_row() {
        let of = |what: Value| row(&serde_json::from_value(what).unwrap());
        assert_eq!(of(json!({ "title": "复制 & 粘贴", "note": "3 条", "keys": "mod+shift+v" })), "复制 && 粘贴 — 3 条\tCtrl+Shift+V");
        assert_eq!(of(json!({ "title": "a\tb", "note": "", "keys": "hyper+x" })), "a b");
        let long = of(json!({ "title": "很".repeat(200), "keys": "f5" }));
        assert!(long.ends_with("很…\tF5") && long.chars().count() == ROW + 3, "{long}");
    }

    #[test]
    fn writes_keys_the_windows_way() {
        assert_eq!(keys("ctrl+alt+left").unwrap(), "Ctrl+Alt+Left");
        assert_eq!(keys("shift+cmd+mod+2").unwrap(), "Win+Ctrl+Shift+2");
        assert_eq!((keys("f12").unwrap(), keys("alt+pageup").unwrap(), keys("mod+,").unwrap()), ("F12".into(), "Alt+Page Up".into(), "Ctrl+,".into()));
        assert_eq!((keys("f99"), keys("nope"), keys("hyper+x")), (None, None, None));
    }

    #[test]
    fn counts_the_notches() {
        assert_eq!((notches(0, 120), notches(0, -240)), ((1, 0), (-2, 0)));
        assert_eq!((notches(0, 50), notches(50, 80), notches(50, -80)), ((0, 50), (1, 10), (0, -80)));
    }

    #[test]
    fn places_the_screens_like_the_windows() {
        let main = (r(0.0, 0.0, 2880.0, 1800.0), 1.5);
        let on_the_right = (r(2880.0, 300.0, 1920.0, 1080.0), 1.0);
        let on_the_left = (r(-3840.0, 0.0, 3840.0, 2160.0), 2.0);
        assert_eq!(corners(&[main, on_the_right, on_the_left]), [(0.0, 0.0), (1920.0, 200.0), (-1920.0, 0.0)]);
        let above = (r(0.0, -1080.0, 1920.0, 1080.0), 1.0);
        let far = (r(0.0, -2160.0, 1920.0, 1080.0), 1.0);
        assert_eq!(corners(&[main, far, above]), [(0.0, 0.0), (0.0, -2160.0), (0.0, -1080.0)]);
        // 谁都不挨着的，按主屏的缩放
        assert_eq!(corners(&[main, (r(3000.0, 0.0, 100.0, 100.0), 1.0)])[1], (2000.0, 0.0));
        assert!(corners(&[]).is_empty());
    }

    /// 两种任务栏上都看得清，对比度至少 3。
    #[test]
    fn colors_stand_out_on_both_taskbars() {
        fn light([r, g, b]: [u8; 3]) -> f64 {
            let one = |v: u8| { let v = f64::from(v) / 255.0; if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } };
            0.2126 * one(r) + 0.7152 * one(g) + 0.0722 * one(b)
        }
        use Color::*;
        for (dark, under) in [(false, [0xEE; 3]), (true, [0x20; 3])] {
            for color in [None, Some(Red), Some(Orange), Some(Yellow), Some(Green), Some(Blue), Some(Purple), Some(Gray)] {
                let (a, b) = (light(shade(color, dark)), light(under));
                let contrast = (a.max(b) + 0.05) / (a.min(b) + 0.05);
                assert!(contrast >= 3.0, "{color:?} 深色 {dark}：{contrast:.1}");
            }
        }
    }

    #[test]
    fn writes_the_shapes() {
        let of = |what: What| shape(&what).unwrap();
        assert_eq!(of(What::Ring(0.0)).matches("<circle").count(), 1);
        assert_eq!(of(What::Ring(0.5)).matches("<circle").count(), 2);
        assert_eq!(of(What::Meter(0.5)).matches("<rect").count(), 2);
        assert!(of(What::Meter(0.5)).contains(r#"y="8.00" width="7.00" height="7.00""#));
        // 只留新的几格
        let all: Vec<f64> = (0..20).map(|i| f64::from(i) / 20.0).collect();
        assert_eq!(of(What::Graph(all.clone())), of(What::Graph(all[20 - BARS..].to_vec())));
        assert_eq!(shape(&What::Text("3".into())), None);
        assert_ne!(busy(0), busy(1));
        assert!(busy(3).contains("rotate(0.0 8 8)"), "{}", busy(3));
        assert!(dot().contains("<circle"));
    }

    #[test]
    fn puts_the_ink_in_the_middle() {
        let mut ink = vec![0; 8 * 8];
        (ink[8 + 5], ink[8 + 6]) = (200, 100);
        let out = centered(&ink, 8, 4).unwrap();
        let drawn: Vec<_> = out.iter().enumerate().filter(|(_, v)| **v > 0).map(|(i, v)| (i, *v)).collect();
        assert_eq!(drawn, [((4 + 1) * 4 + 3, 200), ((4 + 2) * 4 + 3, 100)]);
        assert_eq!((centered(&[0; 64], 8, 4), centered(&[9; 64], 8, 4)), (None, None));
    }
}
