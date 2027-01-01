//! 截图存在哪、叫什么、能不能再改。所有截图和录屏都存进同一个文件夹，带上记号，截图墙只管带记号的。
//! Mac 上记号是扩展属性，这里是 NTFS 的附加流；U 盘这类 FAT 盘存不了记号，图还在，只是墙上认不出是我们存的。

use std::{
    env, fs, io,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tool::{Problem, Result, data_folder, fresh, say};

use crate::{geo::{Point, pt}, marks::{Layers, Mark}, pixels::Pixels};

/// 照用户的设置存：放哪、什么格式、名字开头、截的是哪个应用。
#[derive(Clone, Debug)]
pub struct Shelf {
    /// 平常的地方：图片/Atlas。
    pub usual: PathBuf,
    pub folder: PathBuf,
    pub kind: String,
    pub name: String,
    pub app: String,
    /// 复制时只给图片，不带文件。
    pub plain: bool,
    /// 临时图放哪。
    passing: PathBuf,
}
/// 用户在截图工具里换的文件夹。工具之间看不到彼此的设置，所以记在这里，录屏跟着用。
fn shared() -> Option<PathBuf> {
    Some(PathBuf::from(env::var_os("APPDATA")?).join("dev.atlas.shots").join("folder.txt"))
}
fn pictures() -> PathBuf {
    #[cfg(windows)]
    let found = crate::win::known_folder(&windows::Win32::UI::Shell::FOLDERID_Pictures);
    #[cfg(not(windows))]
    let found = None;
    found.unwrap_or_else(|| env::home_dir().unwrap_or_default().join("Pictures"))
}
impl Default for Shelf {
    fn default() -> Shelf {
        let usual = pictures().join("Atlas");
        let folder = shared().and_then(|f| fs::read_to_string(f).ok()).filter(|t| !t.trim().is_empty()).map_or_else(|| usual.clone(), |t| t.trim().into());
        Shelf { usual, folder, kind: "png".into(), name: String::new(), app: String::new(), plain: false, passing: env::temp_dir().join("atlas-shots") }
    }
}
/// 名字里不能有的字：Windows 不让用这些，点和空格不能放两头。
fn tidy(name: &str) -> String {
    let name: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '-' } else { c }).collect();
    name.trim_matches(['.', ' ']).into()
}
pub fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d %H.%M.%S").to_string()
}
const MARK: &str = "dev.atlas.shot";
fn stream(file: &Path, name: &str) -> PathBuf {
    let mut all = file.as_os_str().to_owned();
    all.push(":");
    all.push(name);
    all.into()
}
/// 给文件贴个记号，内容不动。别的系统上没有附加流，测试里不贴。
pub fn tag(file: &Path, name: &str) {
    if cfg!(windows) {
        // 贴记号会改掉修改时间，贴完还回去：标注那份要靠它认
        let when = fs::metadata(file).and_then(|m| m.modified());
        let _ = fs::write(stream(file, name), "1");
        if let (Ok(when), Ok(one)) = (when, fs::File::options().write(true).open(file)) { let _ = one.set_modified(when); }
    }
}
pub fn tagged(file: &Path, name: &str) -> bool {
    cfg!(windows) && fs::metadata(stream(file, name)).is_ok()
}
pub fn is_ours(file: &Path) -> bool {
    tagged(file, MARK)
}
pub fn mark_ours(file: &Path) {
    tag(file, MARK)
}
pub fn extension(file: &Path) -> String {
    file.extension().unwrap_or_default().to_string_lossy().to_lowercase()
}

impl Shelf {
    pub fn follow(&mut self, options: &Value) {
        if let Some(folder) = options["folder"].as_str() {
            if let Some(note) = shared() {
                let _ = if folder.is_empty() { fs::remove_file(&note) } else { note.parent().map_or(Ok(()), fs::create_dir_all).and_then(|()| fs::write(&note, folder)) };
            }
            self.folder = if folder.is_empty() { self.usual.clone() } else { folder.into() };
        }
        // HEIC 要另装编码器，多半没有，就存成 PNG
        if let Some(kind) = options["type"].as_str() { self.kind = if kind == "jpg" { "jpg" } else { "png" }.into() }
        if let Some(name) = options["name"].as_str() { self.name = name.into() }
        if let Some(plain) = options["plain"].as_bool() { self.plain = plain }
    }
    fn title(&self, name: Option<&str>) -> String {
        let own = tidy(&self.name);
        let first = name.map(str::to_owned).unwrap_or_else(|| if own.is_empty() { say("截图", "Screenshot") } else { own.chars().take(60).collect() });
        let app: String = tidy(&self.app).chars().take(40).collect();
        format!("{first} {}{}", stamp(), if app.is_empty() { app } else { format!(" {}", app.trim_end_matches(['.', ' '])) })
    }
    /// 另存为时先填好的名字。
    pub fn suggested(&self) -> String {
        format!("{}.{}", self.title(None), self.kind)
    }
    /// 没存进用户选的文件夹。
    pub fn astray(&self, file: &Path) -> bool {
        file.parent() != Some(&self.folder)
    }
    /// 现在能写的那个。选的文件夹写不进去（例如移动硬盘拔了），就用平常的。
    pub fn ready(&self) -> Result<PathBuf> {
        let probe = self.folder.join(format!(".atlas-{}", std::process::id()));
        if fs::create_dir_all(&self.folder).and_then(|()| fs::write(&probe, "")).is_ok() {
            let _ = fs::remove_file(probe);
            return Ok(self.folder.clone());
        }
        fs::create_dir_all(&self.usual)?;
        Ok(self.usual.clone())
    }
    /// 用户自己挑的地方，格式看他写的后缀。
    pub fn save(&self, image: &Pixels, scale: f64, to: &Path) -> Result<()> {
        let data = if matches!(extension(to).as_str(), "jpg" | "jpeg") { image.jpeg(scale, 92)? } else { image.png(scale)? };
        Ok(fs::write(to, data)?)
    }
    /// 存进库，名字按时间，重名自动加编号。选的文件夹写不进去，就存到平常的地方，图不能丢。
    pub fn keep(&self, image: &Pixels, scale: f64, name: Option<&str>) -> Result<PathBuf> {
        let put = |folder: &Path| -> Result<PathBuf> {
            fs::create_dir_all(folder)?;
            let file = fresh(&folder.join(format!("{}.{}", self.title(name), self.kind)));
            self.save(image, scale, &file)?;
            mark_ours(&file);
            Ok(file)
        };
        put(&self.folder).or_else(|problem| if self.folder == self.usual { Err(problem) } else { put(&self.usual) })
    }
    /// 不进库的，只为了交给别的工具。各放一个文件夹，拖出去、粘贴出去时名字才像样。
    pub fn pass(&self, image: &Pixels, scale: f64) -> Result<PathBuf> {
        // 昨天以前的没人要了
        for old in fs::read_dir(&self.passing).into_iter().flatten().flatten() {
            let past = old.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|e| e > Duration::from_secs(86_400)));
            if past { let _ = fs::remove_dir_all(old.path()); }
        }
        let folder = self.passing.join(unique());
        fs::create_dir_all(&folder)?;
        let file = folder.join(format!("{}.png", self.title(None)));
        fs::write(&file, image.png(scale)?)?;
        Ok(file)
    }
    /// 临时图用完了。不在临时文件夹里的不动。
    pub fn drop_pass(&self, file: &Path) {
        if let Some(folder) = file.parent().filter(|f| f.parent() == Some(&self.passing)) { let _ = fs::remove_dir_all(folder); }
    }
    /// 库里的文件。用户另选的文件夹里可能有很多别的图，只算我们存的；平常那个里他自己放进去的也算。
    pub fn library(&self, kinds: &[&str]) -> Result<Vec<PathBuf>> {
        let mut found = vec![];
        for folder in if self.folder == self.usual { vec![&self.usual] } else { vec![&self.folder, &self.usual] } {
            let entries = match fs::read_dir(folder) { Ok(e) => e, Err(e) if e.kind() == io::ErrorKind::NotFound => continue, Err(e) => return Err(e.into()) };
            found.extend(entries.flatten().map(|e| e.path()).filter(|p| {
                let hidden = p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'));
                !hidden && kinds.contains(&extension(p).as_str()) && (folder == &self.usual || is_ours(p))
            }));
        }
        Ok(found)
    }
    /// 截完的图放哪：留在库里，还是只用一下。返回要交出去的文件，和它留下没有。
    /// 认字、打码、滚动都接着在自己的程序里做，不用文件；去打码的，没打码的原图哪里都不写；改已有的图时原来那张还在，点了保存才多存一张。
    pub fn settle(&self, to: char, image: &Pixels, scale: f64, mode: &str, keeping: bool, layers: Option<&Layers>) -> Result<Option<(PathBuf, bool)>> {
        if matches!(to, 'w' | 'x') { return Ok(None) }
        let keep = matches!(to, 's' | '@') || keeping && mode != "edit";
        if !keep && to == 't' { return Ok(None) }
        let file = if keep { self.keep(image, scale, None)? } else { self.pass(image, scale)? };
        // 用户不让留的，能改的那份也不留；马上要在窗口里接着改的除外，图没了它也会清掉
        if let Some(layers) = layers.filter(|_| keep || keeping || to == 'b') { if keep_layers(layers, &file).is_err() { drop_layers(&file) } }
        Ok(Some((file, keep)))
    }
}
/// 不会重的名字。
pub fn unique() -> String {
    static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_nanos());
    format!("{now:x}-{:x}-{}", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

// 标过的图能再改：底图和标注另存一份在工具的数据文件夹里，`layers/<路径的指纹>.png` 和 `.json`。

#[derive(Serialize, Deserialize)]
struct Saved {
    file: PathBuf,
    size: u64,
    changed: u128,
    scale: f64,
    /// 坐标是底图的像素，`zoom` 是一个单位画成几个像素。
    marks: Vec<Mark>,
    dress: Option<String>,
}
fn place(file: &Path) -> PathBuf {
    // 只用来取名，撞上了也有 `file` 对着
    let hash = |seed: u64| file.to_string_lossy().to_lowercase().bytes().fold(seed, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3));
    data_folder().join("layers").join(format!("{:016x}{:016x}", hash(0xcbf2_9ce4_8422_2325), hash(0x9e37_79b9_7f4a_7c15)))
}
fn look(file: &Path) -> Option<(u64, u128)> {
    let about = fs::metadata(file).ok()?;
    Some((about.len(), about.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_micros()))
}
/// 图还是我们存下时那样。别的应用改过的，再用旧底图会把那次修改丢掉，也可能把它盖住的露出来。
fn same(saved: &Saved) -> bool {
    look(&saved.file).is_some_and(|(size, changed)| size == saved.size && changed.abs_diff(saved.changed) < 1000)
}
pub fn keep_layers(layers: &Layers, file: &Path) -> Result<()> {
    let Some((size, changed)) = look(file) else { return Ok(()) };
    let place = place(file);
    fs::create_dir_all(place.parent().unwrap_or(Path::new(".")))?;
    let k = layers.scale;
    let marks = layers.marks.iter().map(|m| Mark { points: m.points.iter().map(|p| pt((p.x - layers.corner.x) * k, (p.y - layers.corner.y) * k)).collect(), zoom: m.zoom * k, ..m.clone() }).collect();
    fs::write(place.with_extension("png"), layers.base.png(k)?)?;
    let saved = Saved { file: file.into(), size, changed, scale: k, marks, dress: layers.dress.clone() };
    Ok(fs::write(place.with_extension("json"), serde_json::to_vec(&saved)?)?)
}
pub fn drop_layers(file: &Path) {
    for end in ["png", "json"] { let _ = fs::remove_file(place(file).with_extension(end)); }
}
/// 再打开时用：底图，和按 `scale`（一点几个像素）摆好的标注。没有、对不上都是空的。
pub fn open_layers(file: &Path, scale: f64) -> Option<Layers> {
    let place = place(file);
    let saved: Saved = serde_json::from_slice(&fs::read(place.with_extension("json")).ok()?).ok()?;
    let base = (saved.file == file && same(&saved)).then(|| fs::read(place.with_extension("png")).ok()).flatten().and_then(|d| Pixels::read(&d).ok());
    let Some(base) = base else { drop_layers(file); return None };
    let marks = saved.marks.into_iter().filter(|m| m.points.len() > 1).map(|m| Mark { points: m.points.iter().map(|p| pt(p.x / scale, p.y / scale)).collect(), zoom: m.zoom / scale, ..m }).collect();
    Some(Layers { base, marks, scale, corner: Point::default(), dress: saved.dress })
}
/// 图删了、换了，这份也不留。
pub fn sweep_layers() {
    let all: Vec<PathBuf> = fs::read_dir(data_folder().join("layers")).into_iter().flatten().flatten().map(|e| e.path()).collect();
    for note in &all {
        let good = match extension(note).as_str() {
            "json" => fs::read(note).ok().and_then(|d| serde_json::from_slice::<Saved>(&d).ok()).is_some_and(|s| same(&s)),
            // 只写成了一半的
            _ => note.with_extension("json").exists(),
        };
        if !good { for end in ["png", "json"] { let _ = fs::remove_file(note.with_extension(end)); } }
    }
}
/// 图片文件不见了就说清楚，不往下做。
pub fn there(file: &Path) -> Result<()> {
    if file.exists() { Ok(()) } else { Err(Problem::from(io::Error::from(io::ErrorKind::NotFound))) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{geo::rect, marks::{INKS, Kind}};

    fn shelf(room: &Path) -> Shelf {
        Shelf { usual: room.join("平常"), folder: room.join("库"), passing: room.join("临时"), ..Shelf::default() }
    }
    #[test]
    fn keeps_only_what_should_be_kept() {
        let room = tool::Scratch::new("shelf");
        let (shelf, image) = (shelf(&room.0), Pixels::filled(20, 10, [255, 0, 0]));
        for (to, mode, keeping, want) in [('x', "area", true, 0), ('x', "edit", true, 0), ('t', "area", true, 1), ('t', "area", false, 0), ('l', "area", false, 0), ('b', "area", false, 0), ('w', "area", true, 0), ('c', "edit", true, 0), ('s', "edit", true, 1), ('@', "edit", true, 1), ('c', "area", true, 1), ('p', "area", true, 1), ('c', "area", false, 0), ('s', "area", false, 1)] {
            let _ = fs::remove_dir_all(&shelf.folder);
            let made = shelf.settle(to, &image, 2.0, mode, keeping, None).unwrap();
            assert_eq!(fs::read_dir(&shelf.folder).map_or(0, Iterator::count), want, "{mode} 按 {to}，留一份={keeping}");
            let none = matches!(to, 'w' | 'x') || to == 't' && !keeping;
            assert_eq!(made.is_none(), none);
            if let Some((file, kept)) = made { assert!(file.exists() && !(kept && shelf.astray(&file))) }
        }
    }
    #[test]
    fn names_are_safe_and_a_missing_folder_falls_back() {
        let room = tool::Scratch::new("names");
        let mut shelf = Shelf { name: "a/b:c?".into(), app: "Mail.".into(), ..shelf(&room.0) };
        for kind in ["png", "jpg"] {
            shelf.kind = kind.into();
            let file = shelf.keep(&Pixels::filled(20, 10, [0; 3]), 1.5, None).unwrap();
            let name = tool::name_of(&file);
            assert!(name.starts_with("a-b-c- ") && name.ends_with(&format!(" Mail.{kind}")), "{name}");
            assert_eq!(crate::pixels::open(&file).unwrap().1, 1.5);
        }
        fs::write(room.0.join("不是文件夹"), "").unwrap();
        shelf.folder = room.0.join("不是文件夹").join("里面");
        let file = shelf.keep(&Pixels::filled(20, 10, [0; 3]), 1.0, None).unwrap();
        assert!(shelf.astray(&file) && file.starts_with(&shelf.usual));
        assert_eq!(shelf.ready().unwrap(), shelf.usual);
        assert_eq!(tidy(" ..x.. "), "x");
    }
    #[test]
    fn a_passed_picture_can_be_dropped_but_nothing_else() {
        let room = tool::Scratch::new("pass");
        let shelf = shelf(&room.0);
        let image = Pixels::filled(4, 4, [0; 3]);
        let (pass, kept) = (shelf.pass(&image, 1.0).unwrap(), shelf.keep(&image, 1.0, None).unwrap());
        shelf.drop_pass(&pass);
        shelf.drop_pass(&kept);
        assert!(!pass.exists() && kept.exists());
        // 记号只有 Windows 上贴得了，那时自己存的那张算
        fs::write(shelf.folder.join("别人的.png"), "x").unwrap();
        assert_eq!(shelf.library(&["png"]).unwrap(), if cfg!(windows) { vec![kept] } else { vec![] }, "没有记号的不算");
        assert_eq!(Shelf { folder: shelf.usual.clone(), usual: shelf.folder.clone(), ..shelf.clone() }.library(&["png"]).unwrap().len(), 2);
    }
    #[test]
    fn marks_can_be_changed_until_the_file_changes() {
        let room = tool::Scratch::new("layers");
        let file = room.0.join("图.png");
        fs::write(&file, "一张图").unwrap();
        let mut mark = Mark::new(Kind::Arrow, pt(15.0, 25.0), INKS[4], 3.0);
        mark.points[1] = pt(35.0, 45.0);
        let layers = Layers { base: Pixels::filled(8, 8, [1, 2, 3]), marks: vec![mark], scale: 2.0, corner: rect(5.0, 5.0, 0.0, 0.0).at(), dress: Some("{}".into()) };
        keep_layers(&layers, &file).unwrap();
        // 换个倍率打开，标注占的像素不变
        let back = open_layers(&file, 1.0).unwrap();
        assert_eq!((back.marks[0].points.clone(), back.marks[0].zoom, back.dress.as_deref()), (vec![pt(20.0, 40.0), pt(60.0, 80.0)], 2.0, Some("{}")));
        fs::write(&file, "别人改过的").unwrap();
        assert!(open_layers(&file, 1.0).is_none() && !place(&file).with_extension("png").exists());
    }
}
