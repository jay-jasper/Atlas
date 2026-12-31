//! 列、写、搬、删。搬和删都记一笔，能撤销；什么都不会被盖掉。

use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tool::{
    files::{move_to, trash},
    fresh, name_of, pictures, temporary,
};

use crate::{Done, Trouble, Work, place::Roots, taken};

/// 一个文件夹最多列几个。
const MOST: usize = 20_000;

fn millis(at: std::io::Result<SystemTime>) -> i64 {
    at.ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map_or(0, |at| at.as_millis() as i64)
}

/// 什么时候放进这个文件夹的。解压出来的文件自己的日期可能是几年前，所以要另外问。
#[cfg(target_os = "macos")]
fn added(path: &Path) -> Option<i64> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    #[repr(C, packed(4))]
    #[derive(Default)]
    struct Wanted {
        count: u16,
        reserved: u16,
        common: u32,
        others: [u32; 4],
    }
    #[repr(C, packed(4))]
    #[derive(Default)]
    struct Found {
        size: u32,
        seconds: i64,
        nanos: i64,
    }
    unsafe extern "C" {
        fn getattrlist(path: *const std::ffi::c_char, wanted: *mut Wanted, out: *mut Found, size: usize, options: u32) -> i32;
    }
    /// 系统头文件里的 `ATTR_CMN_ADDEDTIME` 和 `FSOPT_NOFOLLOW`。
    const ADDED: u32 = 0x1000_0000;
    const NO_FOLLOW: u32 = 1;
    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    let (mut wanted, mut found) = (Wanted { count: 5, common: ADDED, ..Default::default() }, Found::default());
    // SAFETY: 两个结构体照系统头文件写，大小一起传过去
    let done = unsafe { getattrlist(path.as_ptr(), &mut wanted, &mut found, size_of::<Found>(), NO_FOLLOW) };
    let (size, seconds, nanos) = (found.size, found.seconds, found.nanos);
    (done == 0 && size as usize >= size_of::<Found>() && seconds > 0).then_some(seconds * 1000 + nanos / 1_000_000)
}
#[cfg(not(target_os = "macos"))]
fn added(_: &Path) -> Option<i64> {
    None
}

fn about(path: &Path) -> Value {
    let Ok(meta) = path.symlink_metadata() else { return json!({ "path": path, "gone": true }) };
    let made = millis(meta.created());
    json!({
        "path": path, "name": name_of(path), "folder": meta.is_dir(), "link": meta.is_symlink(), "size": if meta.is_dir() { 0 } else { meta.len() },
        "changed": millis(meta.modified()), "made": made, "added": added(path).unwrap_or(made),
    })
}
/// 里面每一层的文件：只要 `types` 这几种、`since` 以后变过的。替身不跟过去，免得绕圈。
fn deep(folder: &Path, data: &Value, work: &Work, rows: &mut Vec<Value>) -> Result<(), Trouble> {
    for one in fs::read_dir(folder)?.flatten() {
        let (path, Ok(meta)) = (one.path(), one.metadata()) else { continue };
        if work.stopped() || data["hidden"] != true && one.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        if meta.is_dir() {
            // 里面有一个不让看的，别的照样给
            _ = deep(&path, data, work, rows).or_else(|trouble| if trouble.0.starts_with("limit:") { Err(trouble) } else { Ok(()) })?;
        } else if meta.is_file() && millis(meta.modified()) >= data["since"].as_i64().unwrap_or_default()
            && data["types"].as_array().is_none_or(|all| all.iter().any(|end| path.extension().is_some_and(|mine| end.as_str().is_some_and(|end| mine.eq_ignore_ascii_case(end)))))
        {
            if rows.len() == MOST {
                return Err(Trouble(format!("limit:{MOST}")));
            }
            rows.push(about(&path));
        }
    }
    Ok(())
}
fn list(data: &Value, roots: &Roots, work: &Work) -> Done {
    let folder = roots.whole(data["path"].as_str().unwrap_or_default())?;
    if data["deep"] == true {
        let mut rows = vec![];
        deep(&folder, data, work, &mut rows)?;
        return Ok(json!(rows));
    }
    let hidden = data["hidden"] == true;
    let mut rows = vec![];
    for one in fs::read_dir(folder)?.flatten() {
        if !hidden && one.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        if rows.len() == MOST {
            return Err(Trouble(format!("limit:{MOST}")));
        }
        rows.push(about(&one.path()));
    }
    Ok(json!(rows))
}

/// 先写到旁边的临时文件，写好了再换上去，写一半断电也不会坏。
fn write(data: &Value, roots: &Roots) -> Done {
    let mut path = roots.whole(data["path"].as_str().unwrap_or_default())?;
    if data["fresh"] == true {
        path = fresh(&path);
    }
    let text = data["text"].as_str().unwrap_or_default();
    if data["append"] == true {
        fs::OpenOptions::new().create(true).append(true).open(&path)?.write_all(text.as_bytes())?;
        return Ok(json!(path));
    }
    let draft = temporary(&path);
    let done = (|| {
        let mut file = fs::File::create(&draft)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        // 权限照旧，例如脚本还是能运行
        if let Ok(old) = path.metadata() {
            fs::set_permissions(&draft, old.permissions())?;
        }
        fs::rename(&draft, &path)
    })();
    if done.is_err() {
        _ = fs::remove_file(&draft);
    }
    done?;
    Ok(json!(path))
}

/// 做过的一步，撤销时倒着来。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Step {
    /// 从哪、到哪。
    Moved(PathBuf, PathBuf),
    /// 新做出来的，撤销时移到废纸篓。
    Made(PathBuf),
}
/// 记在工具自己的数据文件夹里，Atlas 重开以后也能撤销。
struct Book(PathBuf);
impl Book {
    fn of(data: &Value) -> Self {
        Self(PathBuf::from(data["home"].as_str().unwrap_or_default()).join("undo"))
    }
    fn note(&self, steps: &[Step]) -> Result<String, Trouble> {
        fs::create_dir_all(&self.0)?;
        let id = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_nanos()).to_string();
        fs::write(self.0.join(&id), serde_json::to_vec(steps)?)?;
        // 只留最近 50 批
        let mut all: Vec<_> = fs::read_dir(&self.0)?.flatten().map(|one| one.path()).collect();
        all.sort();
        all.iter().rev().skip(50).for_each(|old| _ = fs::remove_file(old));
        Ok(id)
    }
    fn take(&self, id: &str) -> Result<Vec<Step>, Trouble> {
        if id.is_empty() || !id.bytes().all(|c| c.is_ascii_digit()) {
            return Err(Trouble("gone:undo".into()));
        }
        let file = self.0.join(id);
        let steps = serde_json::from_slice(&fs::read(&file).map_err(|_| Trouble("gone:undo".into()))?)?;
        fs::remove_file(file)?;
        Ok(steps)
    }
}

fn undo(steps: Vec<Step>) -> Done {
    let mut missed = vec![];
    // 互相换过名字的，原处还被另一个占着：先都挪开，再放回去
    let taken: Vec<PathBuf> = steps.iter().filter_map(|step| if let Step::Moved(_, to) = step { Some(to.clone()) } else { None }).collect();
    let mut waiting = vec![];
    for (n, step) in steps.into_iter().enumerate().rev() {
        match step {
            Step::Moved(from, to) if from != to && taken.contains(&from) => {
                let between = fresh(&to.with_file_name(format!(".atlas-{n}-{}", name_of(&from))));
                if move_to(&to, &between).is_ok() { waiting.push((from, between)) } else { missed.push(to) }
            }
            // 原处又有了同名的，就不盖掉它
            Step::Moved(from, to) => if move_to(&to, &fresh(&from)).is_err() { missed.push(to) },
            Step::Made(path) => if trash(&path).is_err() { missed.push(path) },
        }
    }
    for (from, between) in waiting {
        if move_to(&between, &fresh(&from)).is_err() {
            missed.push(between);
        }
    }
    Ok(json!({ "missed": missed }))
}

#[derive(Deserialize)]
struct Plan {
    from: String,
    /// 完整的新位置；`into` 是放进哪个文件夹，名字不变。
    to: Option<String>,
    into: Option<String>,
}
/// 搬或者抄一批。有一个不成，前面做好的留着，说清是哪个没成。
fn carry(data: &Value, roots: &Roots, copy: bool, work: &Work) -> Done {
    let plan: Vec<Plan> = serde_json::from_value(data["plan"].clone())?;
    let replace = data["same"] == "replace";
    let (mut steps, mut done, mut failed) = (vec![], vec![], vec![]);
    let count = plan.len();
    // 同一批里互相换名字（甲改成乙、乙改成甲）：先都挪到临时名字，再改成新的
    let mut waiting: Vec<(PathBuf, PathBuf, PathBuf)> = vec![];
    let taken: Vec<PathBuf> = if copy { vec![] } else { plan.iter().filter_map(|one| roots.itself(&one.from).ok()).collect() };
    for (n, one) in plan.iter().enumerate() {
        if work.stopped() {
            break;
        }
        let result = (|| {
            let from = roots.itself(&one.from)?;
            from.symlink_metadata().map_err(|_| Trouble(format!("gone:{}", one.from)))?;
            let to = match (&one.to, &one.into) {
                (Some(to), _) => roots.own(to)?,
                (None, Some(folder)) => roots.whole(folder)?.join(name_of(&from)),
                _ => return Err(Trouble("failed:to".into())),
            };
            if to == from && !copy {
                return Ok((from.clone(), from));
            }
            if to.starts_with(&from) && to != from {
                return Err(Trouble("failed:intoItself".into()));
            }
            fs::create_dir_all(to.parent().ok_or_else(|| Trouble("failed:to".into()))?)?;
            // 只差大小写的是它自己
            let same_file = to.symlink_metadata().is_ok() && to.canonicalize().ok() == from.canonicalize().ok();
            if !copy && !same_file && taken.contains(&to) {
                let between = fresh(&to.with_file_name(format!(".atlas-{n}-{}", name_of(&to))));
                move_to(&from, &between)?;
                waiting.push((from.clone(), between, to.clone()));
                return Ok((from, to));
            }
            if replace && to.symlink_metadata().is_ok() && !same_file {
                if let Some(place) = trash(&to)? {
                    steps.push(Step::Moved(to.clone(), place));
                }
            }
            let to = if same_file && !copy { to } else { fresh(&to) };
            if copy {
                copy_all(&from, &to, work)?;
                steps.push(Step::Made(to.clone()));
            } else if same_file {
                fs::rename(&from, &to)?;
                steps.push(Step::Moved(from.clone(), to.clone()));
            } else {
                move_to(&from, &to)?;
                steps.push(Step::Moved(from.clone(), to.clone()));
            }
            Ok((from, to))
        })();
        match result {
            Ok((from, to)) => done.push(json!({ "from": from, "to": to })),
            Err(trouble) => failed.push(json!({ "path": one.from, "why": trouble.0 })),
        }
        if count > 20 && n % 20 == 0 {
            work.progress(json!(n as f64 / count as f64));
        }
    }
    for (from, between, to) in waiting {
        let place = fresh(&to);
        match move_to(&between, &place) {
            Ok(()) => steps.push(Step::Moved(from, place)),
            Err(_) => steps.push(Step::Moved(from, between)),
        }
    }
    let id = if steps.is_empty() { None } else { Some(Book::of(data).note(&steps)?) };
    Ok(json!({ "undo": id, "done": done, "failed": failed }))
}
fn copy_all(from: &Path, to: &Path, work: &Work) -> Result<(), Trouble> {
    if work.stopped() {
        return Err(Trouble("failed:stopped".into()));
    }
    let meta = from.symlink_metadata()?;
    if meta.is_symlink() {
        #[cfg(unix)]
        std::os::unix::fs::symlink(fs::read_link(from)?, to)?;
        return Ok(());
    }
    if meta.is_dir() {
        fs::create_dir(to)?;
        for one in fs::read_dir(from)? {
            let one = one?;
            copy_all(&one.path(), &to.join(one.file_name()), work)?;
        }
        return Ok(());
    }
    fs::copy(from, to)?; // Mac 上同一块盘是克隆，不占地方
    Ok(())
}

fn paths(data: &Value) -> impl Iterator<Item = &str> {
    data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str)
}

pub fn run(name: &str, data: Value, work: &Work) -> Done {
    let roots = Roots::of(&data);
    match name {
        "files.list" => list(&data, &roots, work),
        "files.info" => paths(&data).map(|path| {
            let mut row = about(&roots.itself(path)?);
            // 停了就不再一张张打开看
            if data["taken"] == true && !work.stopped() && row["folder"] == false && let Some(day) = roots.whole(path).ok().and_then(|path| taken::day(&path)) {
                row["taken"] = json!(day);
            }
            Ok(row)
        }).collect(),
        "files.write" => write(&data, &roots),
        "files.makeDir" => {
            let path = roots.whole(data["path"].as_str().unwrap_or_default())?;
            fs::create_dir_all(&path)?;
            Ok(json!(path))
        }
        "files.copy" => carry(&data, &roots, true, work),
        "files.move" => carry(&data, &roots, false, work),
        "files.trash" => {
            let (mut steps, mut failed) = (vec![], vec![]);
            for path in paths(&data) {
                match roots.itself(path).and_then(|own| Ok((trash(&own)?, own))) {
                    Ok((place, own)) => steps.extend(place.map(|place| Step::Moved(own, place))),
                    Err(trouble) => failed.push(json!({ "path": path, "why": trouble.0 })),
                }
            }
            let id = if steps.is_empty() { None } else { Some(Book::of(&data).note(&steps)?) };
            Ok(json!({ "undo": id, "failed": failed }))
        }
        "files.undo" => undo(Book::of(&data).take(data["id"].as_str().unwrap_or_default())?),
        // 同一种文件图标一样，工具自己按扩展名合并好了再问
        "files.icons" => {
            let all: Vec<PathBuf> = paths(&data).map(|path| roots.itself(path)).collect::<Result<_, _>>()?;
            let side = data["side"].as_u64().unwrap_or(48).clamp(16, 256) as u32;
            let icons = pictures::icons(&all.iter().map(PathBuf::as_path).collect::<Vec<_>>(), side as _);
            Ok(json!(paths(&data).zip(icons).map(|(path, icon)| (path.to_owned(), icon)).collect::<BTreeMap<_, _>>()))
        }
        _ => Err(Trouble(format!("unknown:{name}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    fn ask(base: &Path, name: &str, mut data: Value) -> Done {
        data["roots"] = json!([base]);
        data["home"] = json!(base.join("home"));
        run(name, data, &idle())
    }

    #[test]
    fn writes_whole_or_not_at_all() {
        let (_keep, base) = scratch("work-write");
        let path = base.join("a.txt");
        ask(&base, "files.write", json!({ "path": path, "text": "一" })).unwrap();
        ask(&base, "files.write", json!({ "path": path, "text": "二", "append": true })).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "一二");
        assert!(ask(&base, "files.write", json!({ "path": base.join("no/a"), "text": "x" })).is_err());
        assert_eq!(fs::read_dir(&base).unwrap().count(), 1, "没留下临时文件");
    }

    #[test]
    fn moving_never_covers_and_can_be_undone() {
        let (_keep, base) = scratch("work-move");
        let at = |rest: &str| base.join(rest);
        fs::create_dir_all(at("to")).unwrap();
        fs::write(at("a.txt"), "new").unwrap();
        fs::write(at("to/a.txt"), "old").unwrap();
        let done = ask(&base, "files.move", json!({ "plan": [{ "from": at("a.txt"), "into": at("to") }, { "from": at("nope"), "into": at("to") }] })).unwrap();
        assert_eq!(done["done"][0]["to"], json!(at("to/a 2.txt")));
        assert!(done["failed"][0]["why"].as_str().unwrap().starts_with("gone:"));
        assert_eq!(fs::read_to_string(at("to/a.txt")).unwrap(), "old");
        assert_eq!(ask(&base, "files.undo", json!({ "id": done["undo"] })).unwrap()["missed"], json!([]));
        assert_eq!(fs::read_to_string(at("a.txt")).unwrap(), "new");
        assert!(ask(&base, "files.undo", json!({ "id": done["undo"] })).is_err(), "撤销过的不能再撤");
        assert!(ask(&base, "files.undo", json!({ "id": "../../a" })).is_err());
    }

    #[test]
    fn lists_what_changed_in_every_layer() {
        let (_keep, base) = scratch("work-deep");
        fs::create_dir_all(base.join("a/b")).unwrap();
        for name in ["a/one.jsonl", "a/b/two.JSONL", "a/b/three.txt"] {
            fs::write(base.join(name), "x").unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&base, base.join("a/loop")).unwrap();
        fs::File::open(base.join("a/one.jsonl")).unwrap().set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000)).unwrap();
        let names = |since: i64| {
            let rows = ask(&base, "files.list", json!({ "path": base, "deep": true, "types": ["jsonl"], "since": since })).unwrap();
            let mut names: Vec<String> = rows.as_array().unwrap().iter().map(|row| row["name"].as_str().unwrap().to_owned()).collect();
            names.sort();
            names
        };
        assert_eq!(names(0), ["one.jsonl", "two.JSONL"]);
        assert_eq!(names(1_000_000_000_001), ["two.JSONL"]);
    }

    #[test]
    fn swapping_names_keeps_both() {
        let (_keep, base) = scratch("work-swap");
        let at = |rest: &str| base.join(rest);
        fs::write(at("a"), "A").unwrap();
        fs::write(at("b"), "B").unwrap();
        let done = ask(&base, "files.move", json!({ "plan": [{ "from": at("a"), "to": at("b") }, { "from": at("b"), "to": at("a") }] })).unwrap();
        assert_eq!((fs::read_to_string(at("a")).unwrap(), fs::read_to_string(at("b")).unwrap()), ("B".into(), "A".into()));
        ask(&base, "files.undo", json!({ "id": done["undo"] })).unwrap();
        assert_eq!((fs::read_to_string(at("a")).unwrap(), fs::read_to_string(at("b")).unwrap()), ("A".into(), "B".into()));
    }

    #[test]
    fn one_file_handed_over_is_enough_to_move_it() {
        let (_keep, base) = scratch("work-one");
        fs::create_dir_all(base.join("to")).unwrap();
        for name in ["a", "b"] {
            fs::write(base.join(name), name).unwrap();
        }
        let ask = |from: &str| run("files.move", json!({ "roots": [base.join("a"), base.join("to")], "home": base.join("home"), "plan": [{ "from": base.join(from), "into": base.join("to") }] }), &idle()).unwrap();
        assert_eq!(ask("a")["failed"], json!([]));
        assert!(ask("b")["failed"][0]["why"].as_str().unwrap().starts_with("denied:"), "旁边的没交来");
        assert!(base.join("to/a").exists() && base.join("b").exists());
    }

    #[test]
    fn a_folder_does_not_go_into_itself() {
        let (_keep, base) = scratch("work-self");
        fs::create_dir_all(base.join("a/b")).unwrap();
        let done = ask(&base, "files.move", json!({ "plan": [{ "from": base.join("a"), "into": base.join("a/b") }] })).unwrap();
        assert_eq!(done["failed"][0]["why"], "failed:intoItself");
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn the_newest_arrival_is_known_even_when_the_file_is_old() {
        let (_keep, base) = scratch("work-added");
        let file = fs::File::create(base.join("old")).unwrap();
        file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000)).unwrap();
        let row = &ask(&base, "files.list", json!({ "path": base })).unwrap()[0];
        assert_eq!(row["changed"], 1_000_000_000_000i64);
        assert!(row["added"].as_i64().unwrap() > 1_700_000_000_000);
    }
}
