//! 清掉应用留下的：文件进回收站，注册表项先导出一份再删，都记下来，能放回去。不提权，要管理员的照实说没动成。没在真机上跑过。

use std::{
    cell::RefCell,
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{Mutex, MutexGuard},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{E_ABORT, E_FAIL},
        System::Com::{CLSCTX_ALL, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance},
        UI::Shell::*,
    },
    core::{HRESULT, HSTRING, PCWSTR, Ref, implement},
};
use winreg::{RegKey, enums::*};

use super::{
    Job,
    leftovers_rules::{Key, Section, reg_text, utf16},
    once,
    programs::{self, trouble},
    shelf_carry,
    who::{Com, take},
};
use crate::{Done, Trouble, Work};

// ---- 注册表 ----

fn root(key: &Key) -> RegKey {
    RegKey::predef(if key.machine { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER })
}
/// 打不开的当作还在。
pub fn has(key: &Key) -> bool {
    let missing = |error: io::Error| error.kind() != io::ErrorKind::NotFound;
    match (root(key).open_subkey_with_flags(&key.path, KEY_READ), &key.value) {
        (Ok(one), Some(value)) => one.get_raw_value(value).map_or_else(missing, |_| true),
        (Ok(_), None) => true,
        (Err(error), _) => missing(error),
    }
}
/// 整个读出来。有一处读不了就算没成：导不全就不能删。
pub fn read(key: &Key) -> io::Result<Vec<Section>> {
    fn values(one: &RegKey) -> io::Result<Vec<(String, u32, Vec<u8>)>> {
        one.enum_values().map(|found| found.map(|(name, value)| (name, value.vtype as u32, value.bytes.into_owned()))).collect()
    }
    fn look(one: &RegKey, path: String, out: &mut Vec<Section>) -> io::Result<()> {
        // 正常的应用没有这么多；真有就不碰
        if out.len() > 50_000 || path.matches('\\').count() > 64 {
            return Err(io::Error::other("registry"));
        }
        out.push(Section { values: values(one)?, path: path.clone() });
        for name in one.enum_keys() {
            let name = name?;
            look(&one.open_subkey_with_flags(&name, KEY_READ)?, format!("{path}\\{name}"), out)?;
        }
        Ok(())
    }
    let one = root(key).open_subkey_with_flags(&key.path, KEY_READ)?;
    if let Some(value) = &key.value {
        let found = one.get_raw_value(value)?;
        return Ok(vec![Section { path: key.path.clone(), values: vec![(value.clone(), found.vtype as u32, found.bytes.into_owned())] }]);
    }
    let mut out = vec![];
    look(&one, key.path.clone(), &mut out)?;
    Ok(out)
}
/// 现在的样子，写成 `.reg`。
fn exported(key: &Key) -> Result<Vec<u8>, Trouble> {
    reg_text(key.machine, &read(key)?).map(|text| utf16(&text)).ok_or_else(|| trouble("failed:unreadable"))
}
fn bring_in(file: &Path) -> bool {
    tool::run(&format!("{}\\System32\\reg.exe", programs::windows_folder()), &["import", &file.to_string_lossy()]).is_ok_and(|done| done.ok)
}
/// 导出到 `file`，再删。删到一半不让动的，马上放回来。
fn erase(key: &Key, file: &Path) -> Result<(), Trouble> {
    let text = exported(key)?;
    fs::create_dir_all(file.parent().ok_or_else(|| trouble("failed:home"))?)?;
    fs::write(file, &text)?;
    if fs::read(file)? != text {
        return Err(trouble("failed:notWritten"));
    }
    let done = match &key.value {
        Some(value) => root(key).open_subkey_with_flags(&key.path, KEY_SET_VALUE).and_then(|one| one.delete_value(value)),
        None => root(key).delete_subkey_all(&key.path),
    };
    if let Err(error) = done {
        // 放不回来的话导出的那份留着，用户双击还能救
        if exported(key).is_ok_and(|now| now == text) || bring_in(file) {
            _ = fs::remove_file(file);
        }
        return Err(error.into());
    }
    Ok(())
}

// ---- 回收站 ----

#[implement(IFileOperationProgressSink)]
struct Hear(Rc<RefCell<Option<PathBuf>>>);
type Did = windows::core::Result<()>;
impl IFileOperationProgressSink_Impl for Hear_Impl {
    /// 放不进回收站的（太大、回收站关了、在网络上）系统会直接删掉，这里拦住。
    fn PreDeleteItem(&self, flags: u32, _: Ref<IShellItem>) -> Did {
        if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0.cast_unsigned() == 0 { Err(E_ABORT.into()) } else { Ok(()) }
    }
    fn PostDeleteItem(&self, _: u32, _: Ref<IShellItem>, done: HRESULT, made: Ref<IShellItem>) -> Did {
        if done.is_ok() && let Some(item) = made.as_ref() {
            // SAFETY: 系统给的，叫的时候还在；字由 `take` 放
            *self.0.borrow_mut() = take(unsafe { item.GetDisplayName(SIGDN_FILESYSPATH) }).map(PathBuf::from);
        }
        Ok(())
    }
    fn StartOperations(&self) -> Did { Ok(()) }
    fn FinishOperations(&self, _: HRESULT) -> Did { Ok(()) }
    fn PreRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> Did { Ok(()) }
    fn PostRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn PreMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> Did { Ok(()) }
    fn PostMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn PreCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> Did { Ok(()) }
    fn PostCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn PreNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> Did { Ok(()) }
    fn PostNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR, _: &PCWSTR, _: u32, _: HRESULT, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn UpdateProgress(&self, _: u32, _: u32) -> Did { Ok(()) }
    fn ResetTimer(&self) -> Did { Ok(()) }
    fn PauseTimer(&self) -> Did { Ok(()) }
    fn ResumeTimer(&self) -> Did { Ok(()) }
}
/// 移到回收站，返回它在里面的位置，放回来时要用。
fn recycle(path: &Path) -> Result<PathBuf, Trouble> {
    // 系统文档要求在这样开的线上用
    let _com = Com::of(COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    let place = Rc::new(RefCell::new(None));
    // SAFETY: 都在这条线上做完才返回
    let done = unsafe {
        (|| {
            let job: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
            // 不写“显示提权窗口”，所以要管理员的会直接说不行
            job.SetOperationFlags(FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE)?;
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None)?;
            let hear: IFileOperationProgressSink = Hear(place.clone()).into();
            job.DeleteItem(&item, &hear)?;
            job.PerformOperations()?;
            if job.GetAnyOperationsAborted()?.as_bool() { Err(E_FAIL.into()) } else { Ok(()) }
        })()
    };
    if here(path) {
        return Err(done.err().filter(|error: &windows::core::Error| ![E_FAIL, E_ABORT].contains(&error.code())).map_or_else(|| trouble("failed:recycle"), shelf_carry::trouble));
    }
    Ok(place.take().unwrap_or_default())
}
/// 看不了的当作还在。
pub fn here(path: &Path) -> bool {
    path.symlink_metadata().map_or_else(|error| error.kind() != io::ErrorKind::NotFound, |_| true)
}
fn bring_back(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to.parent().ok_or(io::ErrorKind::NotFound)?)?;
    fs::rename(from, to)?;
    // 回收站给每样另记了一条：`$R…` 是它，`$I…` 是记录
    if let Some(rest) = from.file_name().and_then(|name| name.to_str()?.strip_prefix("$R")) {
        _ = fs::remove_file(from.with_file_name(format!("$I{rest}")));
    }
    Ok(())
}

// ---- 记录 ----

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Moved {
    /// 文件的位置，或者 `HKCU\…`。
    from: String,
    /// 在回收站的哪里；注册表项是导出的那个文件。
    to: PathBuf,
    size: Option<u64>,
}
/// 一次卸载。
#[derive(Clone, Debug, Deserialize, Serialize)]
struct Past {
    id: String,
    name: String,
    icon: String,
    at: u64,
    items: Vec<Moved>,
}
/// 记录只有一份，一次只做一件，免得互相盖掉。
fn turn() -> MutexGuard<'static, ()> {
    static TURN: Mutex<()> = Mutex::new(());
    TURN.lock().unwrap_or_else(|e| e.into_inner())
}
pub fn home(data: &Value) -> Result<PathBuf, Trouble> {
    data["home"].as_str().filter(|home| !home.is_empty()).map(PathBuf::from).ok_or_else(|| trouble("failed:home"))
}
/// 读不出来和没有是两回事：读不出来就停下，不拿空的盖掉它。
fn history(home: &Path) -> Result<Vec<Past>, Trouble> {
    match fs::read(home.join("removed.json")) {
        Ok(text) => serde_json::from_slice(&text).map_err(|_| trouble("failed:history")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(vec![]),
        Err(_) => Err(trouble("failed:history")),
    }
}
pub fn write(file: &Path, what: &impl Serialize) -> Result<(), Trouble> {
    fs::create_dir_all(file.parent().ok_or_else(|| trouble("failed:home"))?)?;
    let draft = tool::temporary(file);
    fs::write(&draft, serde_json::to_vec(what)?)?;
    Ok(fs::rename(&draft, file)?)
}
fn keep(home: &Path, all: &[Past]) -> Result<(), Trouble> {
    write(&home.join("removed.json"), &all)
}

/// 要清掉的一样，和看的时候量的大小。
pub struct Wanted {
    pub path: String,
    pub size: Option<u64>,
}
/// 一样样清，清一样说一样、记一样：中途断了，清掉的照样能放回去。已经不在的（卸载程序自己清了）跳过。
/// `same` 在动手前再看一眼它还是不是看过的那个。
pub fn clear(name: &str, icon: String, wanted: &[Wanted], home: &Path, same: &dyn Fn(&str) -> bool, work: &Work) -> Result<(), Trouble> {
    let _turn = turn();
    let mut all = history(home)?;
    all.retain(|past| past.items.iter().any(|one| here(&one.to)));
    let id = shelf_carry::fresh();
    let at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    all.insert(0, Past { id: id.clone(), name: name.into(), icon, at, items: vec![] });
    // 写不进记录就不动手
    keep(home, &all)?;
    for (n, one) in wanted.iter().enumerate() {
        if work.stopped() {
            break;
        }
        let key = Key::of(&one.path);
        if !key.as_ref().map_or_else(|| here(Path::new(&one.path)), has) {
            continue;
        }
        let done = if !same(&one.path) { Err(trouble("failed:leftover.changed")) } else if let Some(key) = &key {
            let file = home.join("registry").join(format!("{id}-{n}.reg"));
            erase(key, &file).map(|()| file)
        } else {
            recycle(Path::new(&one.path))
        };
        match done {
            Ok(to) => {
                all[0].items.push(Moved { from: one.path.clone(), to, size: one.size });
                keep(home, &all)?;
                work.say(json!({ "moved": one.path }));
            }
            Err(why) => work.say(json!({ "failed": one.path, "why": why.0 })),
        }
    }
    if all[0].items.is_empty() {
        all.remove(0);
        keep(home, &all)?;
    }
    Ok(())
}
/// 回收站清空了的不再列出来。
fn removed(data: &Value, _: &Work) -> Done {
    Ok(history(&home(data)?)?.iter().filter_map(|past| {
        let left: Vec<&Moved> = past.items.iter().filter(|one| here(&one.to)).collect();
        (!left.is_empty()).then(|| json!({ "id": past.id, "name": past.name, "icon": past.icon, "at": past.at, "all": past.items.len(), "left": left.len(), "size": left.iter().filter_map(|one| one.size).sum::<u64>(), "unknown": left.iter().any(|one| one.size.is_none()) }))
    }).collect())
}
/// 放回原来的地方。原来的位置有了新东西就不盖，那一样留着。
fn put_back(data: &Value, _: &Work) -> Done {
    let (home, id) = (home(data)?, data["id"].as_str().unwrap_or_default());
    let _turn = turn();
    let mut all = history(&home)?;
    let at = all.iter().position(|past| past.id == id).ok_or_else(|| trouble("gone:undo"))?;
    let (mut back, mut lost, mut taken, mut stuck) = (0, 0, 0, 0);
    let mut done = HashSet::new();
    for (n, one) in all[at].items.iter().enumerate() {
        let (key, from) = (Key::of(&one.from), Path::new(&one.from));
        if !here(&one.to) {
            lost += 1;
        } else if key.as_ref().map_or_else(|| here(from), has) {
            taken += 1;
            continue;
        } else if let Some(key) = &key {
            // 导回去以后再读一遍，一样才算
            if !bring_in(&one.to) || fs::read(&one.to).ok() != exported(key).ok() {
                stuck += 1;
                continue;
            }
            _ = fs::remove_file(&one.to);
            back += 1;
        } else if bring_back(&one.to, from).is_ok() {
            back += 1;
        } else {
            stuck += 1;
            continue;
        }
        done.insert(n);
    }
    let mut n = 0;
    all[at].items.retain(|_| { n += 1; !done.contains(&(n - 1)) });
    if all[at].items.is_empty() {
        all.remove(at);
    }
    keep(&home, &all)?;
    Ok(json!({ "back": back, "lost": lost, "taken": taken, "stuck": stuck }))
}

pub const JOBS: &[Job] = &[once("apps.removed", removed), once("apps.putBack", put_back)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    /// 只在这一个键下面动，走的时候删掉。
    struct Mine(String);
    impl Mine {
        fn new(name: &str) -> Self {
            Self(format!(r"Software\AtlasTest-{name}-{}", std::process::id()))
        }
        fn key(&self) -> Key {
            Key { machine: false, path: self.0.clone(), value: None }
        }
    }
    impl Drop for Mine {
        fn drop(&mut self) {
            _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(&self.0);
        }
    }

    #[test]
    fn a_registry_key_goes_out_and_comes_back() {
        let (place, mine) = (tool::Scratch::new("win-reg"), Mine::new("back"));
        let (one, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(&mine.0).unwrap();
        one.set_value("", &"默认").unwrap();
        one.set_value(r#"a\"b"#, &7u32).unwrap();
        let (inner, _) = one.create_subkey("里 ] 面").unwrap();
        inner.set_value("长", &u64::MAX).unwrap();
        inner.set_raw_value("空", &winreg::RegValue { bytes: vec![].into(), vtype: REG_BINARY }).unwrap();
        let before = read(&mine.key()).unwrap();
        assert_eq!(before.len(), 2);

        let path = mine.key().text();
        let data = json!({ "home": place.0 });
        let wanted = [Wanted { path: path.clone(), size: Some(9) }];
        clear("画图", String::new(), &wanted, &place.0, &|_| false, &idle()).unwrap();
        assert!(has(&mine.key()) && removed(&data, &idle()).unwrap() == json!([]), "变了的不动");
        clear("画图", String::new(), &wanted, &place.0, &|_| true, &idle()).unwrap();
        assert!(!has(&mine.key()));
        let past = removed(&data, &idle()).unwrap();
        assert_eq!((&past[0]["name"], &past[0]["all"], &past[0]["left"], &past[0]["size"]), (&json!("画图"), &json!(1), &json!(1), &json!(9)));

        let again = json!({ "home": place.0, "id": past[0]["id"] });
        // 原处有了新的：不盖
        RegKey::predef(HKEY_CURRENT_USER).create_subkey(&mine.0).unwrap();
        assert_eq!(put_back(&again, &idle()).unwrap()["taken"], 1);
        RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(&mine.0).unwrap();
        assert_eq!(put_back(&again, &idle()).unwrap(), json!({ "back": 1, "lost": 0, "taken": 0, "stuck": 0 }));
        assert_eq!(read(&mine.key()).unwrap(), before);
        assert_eq!(put_back(&again, &idle()).unwrap_err().0, "gone:undo");
    }

    #[test]
    fn a_folder_goes_to_the_bin_and_comes_back() {
        let place = tool::Scratch::new("win-bin");
        let (folder, home) = (place.0.join("画图 留下的"), place.0.join("home"));
        fs::create_dir_all(folder.join("里")).unwrap();
        fs::write(folder.join("里/a.txt"), "内容").unwrap();
        let wanted = [Wanted { path: folder.to_string_lossy().into_owned(), size: None }, Wanted { path: place.0.join("没有").to_string_lossy().into_owned(), size: None }];
        clear("画图", String::new(), &wanted, &home, &|_| true, &idle()).unwrap();
        let data = json!({ "home": home });
        let past = removed(&data, &idle()).unwrap();
        // 回收站关着的机器上不删，原样留着
        if past == json!([]) {
            return assert!(folder.join("里/a.txt").exists());
        }
        assert!(!folder.exists() && past[0]["all"] == 1 && past[0]["unknown"] == true);
        assert_eq!(put_back(&json!({ "home": home, "id": past[0]["id"] }), &idle()).unwrap()["back"], 1);
        assert_eq!(fs::read_to_string(folder.join("里/a.txt")).unwrap(), "内容");
        assert_eq!(removed(&data, &idle()).unwrap(), json!([]));
    }

    #[test]
    fn a_broken_record_is_left_alone() {
        let place = tool::Scratch::new("win-record");
        fs::write(place.0.join("removed.json"), "坏的").unwrap();
        let data = json!({ "home": place.0, "id": "x" });
        assert_eq!((removed(&data, &idle()).unwrap_err().0, put_back(&data, &idle()).unwrap_err().0), ("failed:history".into(), "failed:history".into()));
        assert!(clear("x", String::new(), &[], &place.0, &|_| true, &idle()).is_err());
        assert_eq!(fs::read_to_string(place.0.join("removed.json")).unwrap(), "坏的");
        assert_eq!(removed(&json!({}), &idle()).unwrap_err().0, "failed:home");
    }
}
