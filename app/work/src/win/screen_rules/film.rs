//! 截图、录屏里只算数和管文件的部分：拍哪里、标记放在哪个角、藏着的那份怎么换成正式的、断了怎么找回。对应 `app/senses` 的 ScreenAim、ScreenMark、ScreenTape。

use std::{fs, io, path::{Path, PathBuf}};

use serde::{Deserialize, Serialize};
use serde_json::Value;

// Mac 上跑测试时它们放在最外面，所以照相对的位置找
use super::{super::sound_tape_rules::{Busy, plain_name}, Area, At, area};
use crate::Trouble;

/// 工具要拍的。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum What {
    Screen,
    /// 最前面的普通窗口，不算 Atlas 自己的。
    Front,
    Window(isize),
    Area(Area),
}
pub fn what(said: &Value) -> Result<What, Trouble> {
    let wrong = || Trouble("failed:what".into());
    match said.as_str() {
        Some("screen") => return Ok(What::Screen),
        Some("front") => return Ok(What::Front),
        _ => {}
    }
    if let Some(id) = said["window"].as_u64() {
        return isize::try_from(id).map(What::Window).map_err(|_| wrong());
    }
    let side = |name: &str| said["area"][name].as_f64().filter(|n| n.is_finite()).ok_or_else(wrong);
    let r = area(side("x")?, side("y")?, side("width")?, side("height")?);
    if r.w > 0.0 && r.h > 0.0 { Ok(What::Area(r)) } else { Err(wrong()) }
}
/// 两块重叠的地方，没有就是空的。
pub fn shared(a: Area, b: Area) -> Option<Area> {
    let (x, y) = (a.x.max(b.x), a.y.max(b.y));
    let (w, h) = (a.right().min(b.right()) - x, a.bottom().min(b.bottom()) - y);
    (w > 0.0 && h > 0.0).then(|| area(x, y, w, h))
}
/// 占得最多的是第几块屏。
pub fn most(screens: &[Area], r: Area) -> Option<usize> {
    let size = |n: &usize| shared(screens[*n], r).map_or(0.0, |both| both.w * both.h);
    (0..screens.len()).filter(|n| size(n) > 0.0).max_by(|a, b| size(a).total_cmp(&size(b)))
}

// —— 标记

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Corner {
    pub right: bool,
    pub top: bool,
}
impl Corner {
    pub const FIRST: Corner = Corner { right: true, top: true };
    /// 离这一点最近的角。
    pub fn near(p: At, room: Area) -> Corner {
        Corner { right: p.x > room.middle().x, top: p.y < room.middle().y }
    }
    /// 放在角上，`gap` 是离边多远。别的工具也在录，那里已经有一个，就排在它旁边，不互相盖住。
    pub fn place(self, w: f64, h: f64, room: Area, gap: f64, taken: &[Area]) -> Area {
        let x = if self.right { room.right() - w - gap } else { room.x + gap };
        let mut spot = area(x, if self.top { room.y + gap } else { room.bottom() - h - gap }, w, h);
        for _ in taken {
            if let Some(one) = taken.iter().find(|one| one.touches(spot)) {
                spot.y = if self.top { one.bottom() + gap } else { one.y - gap - h };
            }
        }
        spot
    }
}
/// 录了多久。
pub fn clock(seconds: f64) -> String {
    let s = seconds.max(0.0) as u64;
    if s < 3600 { format!("{}:{:02}", s / 60, s % 60) } else { format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60) }
}

// —— 文件

/// 藏在要去的文件夹里的那份，收好了才换成正式的名字。
const PREFIX: &str = ".atlas-film-";
pub const FILM: &str = "film.mp4";
/// 找回时要知道的。`run` 是那个程序什么时候启动的：编号会给别的程序重用。`tool` 是它放数据的文件夹，每个工具不一样。
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Note {
    pub tool: String,
    pub title: String,
    /// 分开存的几路声音叫什么，文件是 `0.wav`、`1.wav`；合成一条的是空的。
    pub sounds: Vec<String>,
    pub pid: u32,
    pub run: String,
}
impl Note {
    pub fn save(&self, draft: &Path) -> io::Result<()> {
        fs::write(draft.join("info.json"), serde_json::to_vec(self)?)
    }
    fn load(draft: &Path) -> Option<Note> {
        serde_json::from_slice(&fs::read(draft.join("info.json")).ok()?).ok()
    }
}
pub fn draft(place: &Path, id: &str) -> PathBuf {
    place.join(format!("{PREFIX}{id}"))
}
/// 换名字，那里已经有了就是 `false`，不能盖掉。
pub type Move<'a> = &'a dyn Fn(&Path, &Path) -> io::Result<bool>;
/// 放到 `place` 里，有同名的加 2、3。
fn settle(file: &Path, place: &Path, name: &str, end: &str, moved: Move) -> io::Result<PathBuf> {
    for n in 1.. {
        let to = place.join(if n > 1 { format!("{name} {n}.{end}") } else { format!("{name}.{end}") });
        if moved(file, &to)? {
            return Ok(to);
        }
    }
    unreachable!()
}
/// 藏着的那份变成正式的文件：录像，和分开存的几路声音。没有画面就清掉，返回空的。`good` 是看它放不放得出来，顺便修好。
pub fn keep(draft: &Path, place: &Path, good: &dyn Fn(&Path) -> bool, moved: Move) -> Result<Option<(PathBuf, Vec<PathBuf>)>, Trouble> {
    let note = Note::load(draft).ok_or_else(|| Trouble("failed:film.empty".into()))?;
    let film = draft.join(FILM);
    // 这个文件夹工具也能写：换成替身的不跟过去
    let real = |file: &Path| fs::symlink_metadata(file).is_ok_and(|about| about.is_file());
    if !real(&film) || !good(&film) {
        fs::remove_dir_all(draft)?;
        return Ok(None);
    }
    let title = if note.title.trim_matches(['.', ' ']).is_empty() { "Recording".into() } else { plain_name(&note.title) };
    let home = settle(&film, place, &title, "mp4", moved)?;
    let name = home.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let sounds = note.sounds.iter().enumerate().map(|(n, kind)| (draft.join(format!("{n}.wav")), kind)).filter(|(file, _)| real(file));
    let sounds = sounds.map(|(file, kind)| settle(&file, place, &plain_name(&format!("{name} {kind}")), "wav", moved)).collect::<io::Result<Vec<_>>>()?;
    _ = fs::remove_dir_all(draft);
    Ok(Some((home, sounds)))
}
/// 上次没录完的。正在录的、别的工具的不动；`alive` 是那个程序还在不在。
pub fn left(place: &Path, tool: &str, alive: &dyn Fn(u32, &str) -> bool) -> Vec<(PathBuf, Busy)> {
    let all = fs::read_dir(place).into_iter().flatten().flatten().map(|one| one.path());
    all.filter(|path| path.file_name().is_some_and(|name| name.to_string_lossy().starts_with(PREFIX)))
        .filter(|path| Note::load(path).is_some_and(|note| note.tool == tool && (note.pid == std::process::id() || !alive(note.pid, &note.run))))
        .filter_map(|path| Busy::take(&path).map(|busy| (path, busy)))
        .collect()
}
/// 平常的几倍清楚。
pub fn quality(said: &Value, hevc: bool) -> f64 {
    let level = match said.as_str() {
        Some("small") => 0.5,
        Some("best") => 2.0,
        _ => 1.0,
    };
    if hevc { level * 0.6 } else { level }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{super::at, *};

    fn moved(from: &Path, to: &Path) -> io::Result<bool> {
        if to.exists() { Ok(false) } else { fs::rename(from, to).map(|()| true) }
    }

    #[test]
    fn reads_what_to_take() {
        assert_eq!(what(&json!("screen")), Ok(What::Screen));
        assert_eq!(what(&json!("front")), Ok(What::Front));
        assert_eq!(what(&json!({ "window": 66_052 })), Ok(What::Window(66_052)));
        assert_eq!(what(&json!({ "area": { "x": -10, "y": 0, "width": 5.5, "height": 6 } })), Ok(What::Area(area(-10.0, 0.0, 5.5, 6.0))));
        for bad in [json!(null), json!("window"), json!({ "window": -1 }), json!({ "area": { "x": 0, "y": 0, "width": 0, "height": 6 } }), json!({ "area": { "x": 0 } })] {
            assert_eq!(what(&bad), Err(Trouble("failed:what".into())));
        }
    }
    #[test]
    fn finds_the_screen_that_holds_most_of_it() {
        let screens = [area(0.0, 0.0, 1920.0, 1080.0), area(1920.0, -200.0, 2560.0, 1440.0)];
        assert_eq!(most(&screens, area(1800.0, 0.0, 400.0, 300.0)), Some(1));
        assert_eq!(most(&screens, area(9000.0, 0.0, 4.0, 3.0)), None);
        assert_eq!(shared(screens[1], area(1800.0, 0.0, 400.0, 300.0)), Some(area(1920.0, 0.0, 280.0, 300.0)));
        assert_eq!(shared(screens[0], screens[1]), None, "只挨着边的不算");
    }
    #[test]
    fn marks_sit_in_corners_and_never_cover_each_other() {
        let room = area(0.0, 0.0, 1000.0, 800.0);
        let first = Corner::FIRST.place(200.0, 34.0, room, 12.0, &[]);
        assert_eq!(first, area(788.0, 12.0, 200.0, 34.0));
        let second = Corner::FIRST.place(200.0, 34.0, room, 12.0, &[first]);
        let third = Corner::FIRST.place(200.0, 34.0, room, 12.0, &[second, first]);
        assert!(!first.touches(second) && !third.touches(first) && !third.touches(second));
        assert_eq!(Corner::near(at(10.0, 700.0), room), Corner { right: false, top: false });
        assert_eq!(Corner::near(at(900.0, 10.0), room), Corner::FIRST);
        assert_eq!(Corner { right: false, top: false }.place(200.0, 34.0, room, 12.0, &[]), area(12.0, 754.0, 200.0, 34.0));
        assert_eq!([0.0, 83.9, 3725.0].map(clock), ["0:00", "1:23", "1:02:05"]);
    }
    #[test]
    fn a_film_takes_its_name_without_covering_anything() {
        let (_kept, base) = crate::tests::scratch("film-keep");
        let make = |id: &str, title: &str, sounds: &[&str], bytes: &[u8]| {
            let folder = draft(&base, id);
            fs::create_dir(&folder).unwrap();
            fs::write(folder.join(FILM), bytes).unwrap();
            (0..sounds.len()).for_each(|n| fs::write(folder.join(format!("{n}.wav")), "s").unwrap());
            Note { tool: "t".into(), title: title.into(), sounds: sounds.iter().map(|s| (*s).into()).collect(), pid: 1, run: "x".into() }.save(&folder).unwrap();
            folder
        };
        let good = |file: &Path| fs::metadata(file).unwrap().len() > 0;
        fs::write(base.join("会议 1-2.mp4"), "old").unwrap();
        let (home, sounds) = keep(&make("a", "会议 1:2", &["电脑", "麦克风"], b"new"), &base, &good, &moved).unwrap().unwrap();
        assert_eq!(home, base.join("会议 1-2 2.mp4"));
        assert_eq!(sounds, ["会议 1-2 2 电脑.wav", "会议 1-2 2 麦克风.wav"].map(|name| base.join(name)));
        assert_eq!(fs::read_to_string(base.join("会议 1-2.mp4")).unwrap(), "old");
        assert_eq!(keep(&make("b", " . ", &[], b"x"), &base, &good, &moved).unwrap().unwrap().0, base.join("Recording.mp4"));
        let empty = make("c", "x", &[], b"");
        assert_eq!(keep(&empty, &base, &good, &moved), Ok(None));
        assert!(!empty.exists() && !draft(&base, "a").exists());
    }
    #[test]
    fn only_its_own_broken_films_come_back() {
        let (_kept, base) = crate::tests::scratch("film-left");
        let make = |id: &str, tool: &str, pid: u32| {
            let folder = draft(&base, id);
            fs::create_dir(&folder).unwrap();
            Note { tool: tool.into(), title: "x".into(), sounds: vec![], pid, run: "x".into() }.save(&folder).unwrap();
            folder
        };
        let (dead, _live, _other, mine) = (make("a", "t", 1), make("b", "t", 2), make("c", "u", 1), make("d", "t", std::process::id()));
        fs::create_dir(draft(&base, "e")).unwrap();
        let recording = Busy::take(&mine).unwrap();
        let alive = |pid: u32, run: &str| pid != 1 && run == "x";
        let found = |all: Vec<(PathBuf, Busy)>| all.into_iter().map(|(path, _)| path).collect::<Vec<_>>();
        assert_eq!(found(left(&base, "t", &alive)), [dead.clone()]);
        drop(recording);
        let mut all = found(left(&base, "t", &alive));
        all.sort();
        assert_eq!(all, [dead, mine]);
    }
    #[test]
    fn hevc_needs_fewer_bits() {
        assert_eq!(quality(&json!(null), false), 1.0);
        assert!(quality(&json!("best"), true) > quality(&json!("small"), false));
    }
}
