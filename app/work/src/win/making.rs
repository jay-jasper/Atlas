//! 做新文件的几样共用的：先写临时的、做完才换成正式的名字、说做到哪了、同时做几件。
//! 写法照 Mac 的 `senses/Apart.swift`。和那边一样另开一个程序做，见 `apart.rs`。

use std::{fs, path::{Path, PathBuf}, sync::{Condvar, Mutex}, thread::sleep, time::{Duration, Instant}};

use serde_json::{Value, json};
use windows::{
    Storage::Streams::{DataReader, IRandomAccessStream},
    Win32::{
        Foundation::{E_ACCESSDENIED, ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS},
        Storage::FileSystem::{FILE_ATTRIBUTE_HIDDEN, MOVE_FILE_FLAGS, MoveFileExW, SetFileAttributesW},
        System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize},
    },
    core::{Error, HRESULT, HSTRING},
};

use crate::{Trouble, Work, held, place::Roots};

/// 这条线程用系统的零件以前要开，用完关。写在最前面，别的都放掉了才轮到它。
pub struct Com(bool);
impl Com {
    pub fn open() -> Self {
        // SAFETY: 成功的一次对应一次关，在同一条线程上
        Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}
impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: 见上
            unsafe { CoUninitialize() };
        }
    }
}

/// 系统说的错换成代号。
pub fn why(error: Error) -> Trouble {
    const FULL: HRESULT = HRESULT(0x8007_0070_u32 as i32);
    Trouble(match error.code() {
        E_ACCESSDENIED => "denied:system".into(),
        FULL => "limit:disk".into(),
        code => format!("failed:said {}", Some(error.message().trim().to_owned()).filter(|text| !text.is_empty()).unwrap_or(format!("0x{:08X}", code.0))),
    })
}
pub fn failed(code: &str) -> Trouble {
    Trouble(format!("failed:{code}"))
}

/// 工具给的文件。Atlas 已经看过能不能动；从那时到现在可能有人换成了替身，所以再比一次。
pub fn given(data: &Value, name: &str) -> Result<PathBuf, Trouble> {
    inside(data, data[name].as_str().filter(|path| !path.is_empty()).ok_or_else(|| failed(name))?)
}
pub fn givens(data: &Value, name: &str) -> Result<Vec<PathBuf>, Trouble> {
    let all: Vec<PathBuf> = data[name].as_array().into_iter().flatten().filter_map(Value::as_str).map(|path| inside(data, path)).collect::<Result<_, _>>()?;
    if all.is_empty() { Err(failed(name)) } else { Ok(all) }
}
fn inside(data: &Value, path: &str) -> Result<PathBuf, Trouble> {
    let found = Roots::of(data).whole(path)?;
    if found.is_file() { Ok(found) } else { Err(Trouble(format!("gone:{path}"))) }
}
pub fn read(path: &Path) -> Result<Vec<u8>, Trouble> {
    fs::read(path).map_err(|error| if error.kind() == std::io::ErrorKind::NotFound { Trouble(format!("gone:{}", path.display())) } else { error.into() })
}
/// 有的系统零件不认 `\\?\` 开头的写法，移到回收站的也不认。
pub fn plain(path: &Path) -> HSTRING {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.starts_with(r"UNC\") => HSTRING::from(format!(r"\\{}", &rest[4..])),
        Some(rest) if rest.len() < 250 => HSTRING::from(rest),
        _ => HSTRING::from(path),
    }
}

/// 写到一半的，放在要去的地方旁边一个藏起来的文件夹里，做完改个名就行。没做成就连文件夹一起删。
pub struct Draft {
    room: PathBuf,
    pub file: PathBuf,
}
impl Draft {
    fn new(folder: &Path, end: &str) -> Result<Self, Trouble> {
        loop {
            // 程序被停下时，`tool::clean` 会收走
            let room = tool::temporary(&folder.join("x"));
            match fs::create_dir(&room) {
                Ok(()) => {
                    crate::apart::drafting(&room);
                    // SAFETY: 只传一个活着的路径
                    _ = unsafe { SetFileAttributesW(&HSTRING::from(room.as_path()), FILE_ATTRIBUTE_HIDDEN) };
                    let file = room.join(if end.is_empty() { "x".into() } else { format!("x.{end}") });
                    return Ok(Self { room, file });
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error.into()),
            }
        }
    }
    pub fn size(&self) -> u64 {
        self.file.metadata().map_or(0, |about| about.len())
    }
}
impl Drop for Draft {
    fn drop(&mut self) {
        // 视频的零件放手慢一点，等它一下
        for _ in 0..20 {
            if fs::remove_dir_all(&self.room).is_ok() || !self.room.exists() {
                return;
            }
            sleep(Duration::from_millis(50));
        }
    }
}

/// 结果放哪：用户交来的文件旁边（名字后面加 `add`）、换掉原来的（旧的进回收站），或者 Atlas 替工具拿着。
pub struct Place {
    folder: PathBuf,
    name: String,
    old: Option<PathBuf>,
}
impl Place {
    pub fn of(data: &Value) -> Result<Self, Trouble> {
        let split = |file: &Path| (file.parent().unwrap_or(file).to_owned(), file.file_stem().unwrap_or_default().to_string_lossy().into_owned());
        if data["replace"].is_string() {
            let file = given(data, "replace")?;
            let (folder, name) = split(&file);
            return Ok(Self { folder, name, old: Some(file) });
        }
        if data["beside"].is_string() {
            let (folder, name) = split(&given(data, "beside")?);
            // 只能是名字的一部分，不能绕到别的文件夹；后面几个是 Windows 的名字里不能有的
            let add: String = data["add"].as_str().unwrap_or_default().chars().filter(|c| !r#"/\:*?"<>|"#.contains(*c) && !c.is_control()).take(60).collect();
            return Ok(Self { folder, name: name + &add, old: None });
        }
        let (folder, name) = split(&held::fresh(data, "x")?);
        Ok(Self { folder, name, old: None })
    }
    pub fn draft(&self, end: &str) -> Result<Draft, Trouble> {
        Draft::new(&self.folder, end)
    }
    /// 换成正式的名字。有同名的加编号，绝不盖掉。
    pub fn keep(&self, draft: &Draft, end: &str) -> Result<PathBuf, Trouble> {
        if let Some(old) = &self.old {
            tool::files::trash(Path::new(&plain(old).to_os_string())).map_err(|_| Trouble("denied:system".into()))?;
        }
        let end = if end.is_empty() { String::new() } else { format!(".{end}") };
        for n in 1.. {
            let to = self.folder.join(if n > 1 { format!("{} {n}{end}", self.name) } else { format!("{}{end}", self.name) });
            // SAFETY: 两个路径都活着。不写“可以盖掉”，那里已经有了就失败
            match unsafe { MoveFileExW(&HSTRING::from(draft.file.as_path()), &HSTRING::from(to.as_path()), MOVE_FILE_FLAGS(0)) } {
                Ok(()) => return Ok(to),
                Err(error) if [ERROR_ALREADY_EXISTS.to_hresult(), ERROR_FILE_EXISTS.to_hresult()].contains(&error.code()) => {}
                // 同名的是文件夹时，系统说的是没权限
                Err(_) if to.symlink_metadata().is_ok() => {}
                Err(_) => break,
            }
        }
        Err(failed("notWritten"))
    }
}
/// 做好的一个文件。
pub fn made(path: &Path, more: Value) -> Value {
    let mut all = json!({ "path": path, "size": path.metadata().map_or(0, |about| about.len()) });
    for (key, value) in more.as_object().into_iter().flatten() {
        all[key] = value.clone();
    }
    all
}

/// 说做到哪了，说得太勤就跳过；不要了就停在这里。
pub struct Steps<'a> {
    work: &'a Work,
    last: f64,
    when: Option<Instant>,
}
impl<'a> Steps<'a> {
    pub fn new(work: &'a Work) -> Self {
        Self { work, last: -1.0, when: None }
    }
    /// 上次说到哪了。
    pub fn last(&self) -> f64 {
        self.last.max(0.0)
    }
    pub fn at(&mut self, at: f64) -> Result<(), Trouble> {
        if self.work.stopped() {
            return Err(failed("stopped"));
        }
        if (at - self.last).abs() > 0.005 && self.when.is_none_or(|when| when.elapsed() > Duration::from_millis(100)) {
            (self.last, self.when) = (at, Some(Instant::now()));
            self.work.progress(json!(at.clamp(0.0, 1.0)));
        }
        Ok(())
    }
}

/// 同时最多做几件，多的排队。排着的时候也停得下来。
/// 谁排哪一队见 `mod.rs` 的 `lane`。排队的在 `JOBS` 里写成 `stays`：排队时不占 `main.rs` 那八个名额，不然几个视频就把读文件也堵住了。
pub struct Lane(Mutex<usize>, Condvar);
pub struct Turn(&'static Lane);
impl Lane {
    pub const fn new(many: usize) -> Self {
        Self(Mutex::new(many), Condvar::new())
    }
    pub fn enter(&'static self, work: &Work) -> Result<Turn, Trouble> {
        let mut free = self.0.lock().unwrap_or_else(|e| e.into_inner());
        while *free == 0 {
            if work.stopped() {
                return Err(failed("stopped"));
            }
            free = self.1.wait_timeout(free, Duration::from_millis(100)).unwrap_or_else(|e| e.into_inner()).0;
        }
        *free -= 1;
        Ok(Turn(self))
    }
}
impl Drop for Turn {
    fn drop(&mut self) {
        *self.0.0.lock().unwrap_or_else(|e| e.into_inner()) += 1;
        self.0.1.notify_one();
    }
}

/// 把系统给的一段内容全读出来。
pub fn all_of(stream: &IRandomAccessStream) -> windows::core::Result<Vec<u8>> {
    let size = stream.Size()?;
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let got = reader.LoadAsync(size as u32)?.join()?;
    let mut bytes = vec![0; got as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn new_files_never_cover_old_ones() {
        let (_kept, base) = scratch("win-making");
        let photo = base.join("照片.jpg");
        fs::write(&photo, "old").unwrap();
        let place = Place::of(&json!({ "beside": photo, "add": " 小/..", "roots": [photo] })).unwrap();
        for want in ["照片 小...png", "照片 小.. 2.png"] {
            let draft = place.draft("png").unwrap();
            fs::write(&draft.file, "new").unwrap();
            assert_eq!(place.keep(&draft, "png").unwrap(), base.join(want));
        }
        // 没做成的什么都不留
        drop(place.draft("png").unwrap());
        assert_eq!(fs::read_dir(&base).unwrap().count(), 3);
        assert_eq!(fs::read_to_string(&photo).unwrap(), "old");
        assert!(given(&json!({ "path": photo, "roots": [base.join("别处")] }), "path").is_err());
        assert!(given(&json!({ "path": base.join("没有"), "roots": [base] }), "path").unwrap_err().0.starts_with("gone:"));
        assert!(Place::of(&json!({ "held": base.join("held") })).unwrap().folder.is_dir());
    }
    #[test]
    fn waits_its_turn_and_stops() {
        static ONE: Lane = Lane::new(1);
        let first = ONE.enter(&idle()).unwrap();
        let stopped = idle();
        stopped.stop();
        assert!(ONE.enter(&stopped).is_err() && Steps::new(&stopped).at(0.5).is_err());
        drop(first);
        assert!(ONE.enter(&idle()).is_ok());
    }
}
