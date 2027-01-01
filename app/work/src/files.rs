//! 列、写、搬、删。搬和删都记一笔，能撤销；什么都不会被盖掉。

use std::{
    collections::BTreeMap,
    fs,
    io::{Seek, SeekFrom, Write},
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

/// 记录里的一行。先写下要做什么再动手，所以只有最后一行说不准做没做，前面的都做完了。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Step {
    /// 从哪、到哪。
    Moved(PathBuf, PathBuf),
    /// 新做出来的，撤销时移到废纸篓。
    Made(PathBuf),
    /// 正要移到废纸篓，在里面叫什么系统做完才说。
    Trashing(PathBuf),
    /// 上一行没做成。
    Not,
    /// 这一批全做完了。
    End,
    /// 没做完的这一批已经告诉过工具。
    Told,
}
/// 锁着的记录，用完马上解开。只关文件不够：别处正在启动的程序会带走一份，它开起来以前锁一直在，紧接着撤销就会说“正在进行”。
struct Locked(fs::File);
impl Drop for Locked {
    fn drop(&mut self) {
        _ = self.0.unlock();
    }
}
/// 记在工具自己的数据文件夹里，Atlas 重开以后也能撤销，做到一半断电也行。
struct Book {
    file: Locked,
    id: String,
    count: usize,
}
fn shelf(data: &Value) -> PathBuf {
    PathBuf::from(data["home"].as_str().unwrap_or_default()).join("undo")
}
/// 保证这一行比后面动的文件先落盘。Mac 上不用等整块盘写完，快得多。
fn settle(file: &fs::File) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    // SAFETY: 文件开着
    if unsafe { libc::fcntl(std::os::fd::AsRawFd::as_raw_fd(file), libc::F_BARRIERFSYNC) } == 0 {
        return Ok(());
    }
    file.sync_data()
}
impl Book {
    fn open(data: &Value) -> Result<Self, Trouble> {
        let shelf = shelf(data);
        fs::create_dir_all(&shelf)?;
        // 只留最近 50 批
        let mut all: Vec<_> = fs::read_dir(&shelf)?.flatten().map(|one| one.path()).collect();
        all.sort();
        all.iter().rev().skip(49).for_each(|old| _ = fs::remove_file(old));
        let id = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_nanos()).to_string();
        let file = fs::OpenOptions::new().read(true).append(true).create_new(true).open(shelf.join(&id))?;
        // 正在做的锁着，程序没了锁自己就开：这样分得出正在做的和断掉的
        file.lock()?;
        Ok(Self { file: Locked(file), id, count: 0 })
    }
    fn note(&mut self, step: &Step) -> Result<(), Trouble> {
        let mut line = serde_json::to_vec(step)?;
        line.push(b'\n');
        self.file.0.write_all(&line)?;
        settle(&self.file.0)?;
        match step {
            Step::Not => self.count -= 1,
            Step::Moved(..) | Step::Made(_) | Step::Trashing(_) => self.count += 1,
            Step::End | Step::Told => {}
        }
        Ok(())
    }
    /// 记下，再做；没做成就划掉。
    fn doing<T>(&mut self, step: Step, run: impl FnOnce() -> Result<T, Trouble>) -> Result<T, Trouble> {
        self.note(&step)?;
        let done = run();
        if done.is_err() {
            self.note(&Step::Not)?;
        }
        done
    }
    fn moving(&mut self, from: &Path, to: &Path) -> Result<(), Trouble> {
        self.doing(Step::Moved(from.into(), to.into()), || shift(from, to))
    }
    fn trashing(&mut self, path: &Path) -> Result<(), Trouble> {
        match self.doing(Step::Trashing(path.into()), || Ok(trash(path)?))? {
            Some(place) => self.note(&Step::Moved(path.into(), place)),
            // Windows 不说放到了回收站的哪里，撤销不了
            None => self.note(&Step::Not),
        }
    }
    /// 返回撤销用的编号，什么都没动就没有。
    fn close(mut self, data: &Value, work: &Work) -> Result<Option<String>, Trouble> {
        if self.count == 0 {
            drop(self.file);
            _ = fs::remove_file(shelf(data).join(self.id));
            return Ok(None);
        }
        // 中途叫停的，工具收不到编号，当作没做完，之后还问得到
        if !work.stopped() {
            self.note(&Step::End)?;
        }
        Ok(Some(self.id))
    }
}
/// 改名。只差大小写的是它自己，系统的“移动”会说已经有了。
fn shift(from: &Path, to: &Path) -> Result<(), Trouble> {
    if same_file(from, to) { fs::rename(from, to)? } else { move_to(from, to)? }
    Ok(())
}
fn there(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}
fn same_file(from: &Path, to: &Path) -> bool {
    from != to && from.parent() == to.parent() && name_of(from).to_lowercase() == name_of(to).to_lowercase() && there(to) && to.canonicalize().ok() == from.canonicalize().ok()
}

/// 记录读出来的样子。
#[derive(Default)]
struct Told {
    /// 做过的，和它那一行从哪开始。
    steps: Vec<(u64, Step)>,
    ended: bool,
    told: bool,
    /// 写完整的到哪为止。
    whole: u64,
}
fn read(file: &mut fs::File) -> Told {
    use std::io::Read;
    let (mut all, mut out, mut at) = (vec![], Told::default(), 0);
    _ = file.read_to_end(&mut all);
    for line in all.split_inclusive(|c| *c == b'\n') {
        // 断电时最后一行可能只写了一半，那一步还没动手
        let Ok(step) = serde_json::from_slice::<Step>(line) else { break };
        match step {
            Step::Not => _ = out.steps.pop(),
            Step::End => out.ended = true,
            Step::Told => out.told = true,
            Step::Moved(from, to) => {
                if matches!(out.steps.last(), Some((_, Step::Trashing(path))) if *path == from) {
                    out.steps.pop();
                }
                out.steps.push((at, Step::Moved(from, to)));
            }
            step => out.steps.push((at, step)),
        }
        at += line.len() as u64;
        out.whole = at;
    }
    out
}
/// 没在做、也没做完的那一批，最近的一个。说过一次就不再说，编号还能用。
fn unfinished(data: &Value) -> Done {
    let mut all: Vec<_> = fs::read_dir(shelf(data)).into_iter().flatten().flatten().map(|one| one.path()).collect();
    all.sort();
    for path in all.iter().rev() {
        // 不用 `append`：Windows 上那样打开的截不短
        let Ok(file) = fs::OpenOptions::new().read(true).write(true).open(path) else { continue };
        if file.try_lock().is_err() {
            continue;
        }
        let mut file = Locked(file);
        let book = read(&mut file.0);
        if !book.ended && !book.told && !book.steps.is_empty() {
            // 断电留下的半行先去掉，不然接在后面的也读不出来
            file.0.set_len(book.whole)?;
            file.0.seek(SeekFrom::Start(book.whole))?;
            Book { file, id: String::new(), count: 0 }.note(&Step::Told)?;
            return Ok(json!({ "undo": name_of(path), "count": book.steps.len() }));
        }
    }
    Ok(Value::Null)
}

/// 一步步倒着放回去，放回一步就把记录截短一行：撤销到一半断了，剩下的还能接着撤。
fn undo(data: &Value) -> Done {
    let gone = || Trouble("gone:undo".into());
    let id = data["id"].as_str().filter(|id| !id.is_empty() && id.bytes().all(|c| c.is_ascii_digit())).ok_or_else(gone)?;
    let path = shelf(data).join(id);
    let file = fs::OpenOptions::new().read(true).write(true).open(&path).map_err(|_| gone())?;
    file.try_lock().map_err(|_| Trouble("failed:busy".into()))?;
    let mut file = Locked(file);
    let Told { steps, ended, .. } = read(&mut file.0);
    if steps.is_empty() {
        return Err(gone());
    }
    let (last, mut missed) = (steps.len() - 1, vec![]);
    for (n, (at, step)) in steps.into_iter().enumerate().rev() {
        let unsure = n == last && !ended;
        match step {
            // 还没动手，或者上次撤销时已经放回去了
            Step::Moved(from, to) if unsure && !there(&to) && there(&from) => {}
            // 跨磁盘搬到一半，两边都有：哪边是全的说不准，都留着
            Step::Moved(from, to) if unsure && there(&to) && there(&from) && !same_file(&from, &to) => missed.push(to),
            // 原处又有了同名的，就不盖掉它
            Step::Moved(from, to) => if shift(&to, &if same_file(&to, &from) { from } else { fresh(&from) }).is_err() { missed.push(to) },
            Step::Made(path) => if !(unsure && !there(&path)) && trash(&path).is_err() { missed.push(path) },
            // 刚进废纸篓就断了，不知道在里面叫什么
            Step::Trashing(path) => if !there(&path) { missed.push(path) },
            Step::Not | Step::End | Step::Told => {}
        }
        file.0.set_len(at)?;
        settle(&file.0)?;
    }
    drop(file);
    fs::remove_file(path)?;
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
    let (mut book, mut done, mut failed) = (Book::open(data)?, vec![], vec![]);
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
            let same_file = same_file(&from, &to);
            if !copy && !same_file && taken.contains(&to) {
                let between = fresh(&to.with_file_name(format!(".atlas-{n}-{}", name_of(&to))));
                book.moving(&from, &between)?;
                waiting.push((from.clone(), between, to.clone()));
                return Ok((from, to));
            }
            if replace && there(&to) && !same_file && to != from {
                book.trashing(&to)?;
            }
            let to = if same_file && !copy { to } else { fresh(&to) };
            if copy {
                // 抄到一半没抄成，抄出来的那半份不留
                book.doing(Step::Made(to.clone()), || copy_all(&from, &to, work).inspect_err(|_| _ = if to.is_dir() && !to.is_symlink() { fs::remove_dir_all(&to) } else { fs::remove_file(&to) }))?;
            } else {
                book.moving(&from, &to)?;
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
        if let Err(trouble) = book.moving(&between, &place) {
            // 挪不过去就放回原处，别留在临时名字上
            _ = book.moving(&between, &fresh(&from));
            done.retain(|one| one["from"] != json!(from));
            failed.push(json!({ "path": from, "why": trouble.0 }));
        }
    }
    let id = book.close(data, work)?;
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
            let (mut book, mut failed) = (Book::open(&data)?, vec![]);
            for path in paths(&data) {
                if work.stopped() {
                    break;
                }
                if let Err(trouble) = roots.itself(path).and_then(|own| book.trashing(&own)) {
                    failed.push(json!({ "path": path, "why": trouble.0 }));
                }
            }
            let id = book.close(&data, work)?;
            Ok(json!({ "undo": id, "failed": failed }))
        }
        "files.undo" => undo(&data),
        "files.unfinished" => unfinished(&data),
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
        fs::OpenOptions::new().write(true).open(base.join("a/one.jsonl")).unwrap().set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000)).unwrap();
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

    /// 停在记录的每一行：那一行写下了但还没动手，和动了手但没写下一行，都放得回去。
    #[test]
    fn undoes_from_any_point() {
        let whole = |base: &Path| {
            let at = |rest: &str| base.join(rest);
            fs::create_dir_all(at("to")).unwrap();
            for name in ["a", "b", "c", "case"] {
                fs::write(at(name), name).unwrap();
            }
            // 互相换名字，搬进文件夹，只改大小写
            json!({ "plan": [{ "from": at("a"), "to": at("b") }, { "from": at("b"), "to": at("a") }, { "from": at("c"), "into": at("to") }, { "from": at("case"), "to": at("CASE") }] })
        };
        let now = |base: &Path| {
            let mut all: Vec<String> = fs::read_dir(base).unwrap().flatten().filter(|one| one.path().is_file()).map(|one| format!("{}={}", one.file_name().to_string_lossy(), fs::read_to_string(one.path()).unwrap())).collect();
            all.sort();
            all
        };
        for stop in 1..=6 {
            for acted in [false, true] {
                let (_keep, base) = scratch(&format!("work-half{stop}{acted}"));
                let plan = whole(&base);
                // 先整个做一遍，看记录里有哪几行，再从头照着做到第 `stop` 行
                let done = ask(&base, "files.move", plan).unwrap();
                assert_eq!(done["failed"], json!([]));
                let book = shelf(&json!({ "home": base.join("home") })).join(done["undo"].as_str().unwrap());
                let lines: Vec<String> = fs::read_to_string(&book).unwrap().lines().map(str::to_owned).collect();
                assert_eq!(lines.len(), 7, "{lines:?}");
                ask(&base, "files.undo", json!({ "id": done["undo"] })).unwrap();
                assert_eq!(now(&base), ["a=a", "b=b", "c=c", "case=case"]);
                fs::write(&book, lines[..stop].join("\n") + "\n{\"mov").unwrap();
                for line in &lines[..stop - usize::from(!acted)] {
                    let Step::Moved(from, to) = serde_json::from_str(line).unwrap() else { panic!("{line}") };
                    shift(&from, &to).unwrap();
                }
                let half = ask(&base, "files.unfinished", json!({})).unwrap();
                assert_eq!(half, json!({ "undo": done["undo"], "count": stop }));
                assert_eq!(ask(&base, "files.unfinished", json!({})).unwrap(), Value::Null, "只说一次");
                assert_eq!(ask(&base, "files.undo", json!({ "id": half["undo"] })).unwrap()["missed"], json!([]));
                assert_eq!(now(&base), ["a=a", "b=b", "c=c", "case=case"], "停在第 {stop} 行，动手了：{acted}");
            }
        }
    }

    #[test]
    fn undoing_can_stop_halfway_too() {
        let (_keep, base) = scratch("work-half-undo");
        let at = |rest: &str| base.join(rest);
        fs::create_dir_all(at("to")).unwrap();
        for name in ["a", "b"] {
            fs::write(at(name), name).unwrap();
        }
        let done = ask(&base, "files.move", json!({ "plan": [{ "from": at("a"), "into": at("to") }, { "from": at("b"), "into": at("to") }] })).unwrap();
        // 第二个已经放回去了，记录还没来得及截短
        fs::rename(at("to/b"), at("b")).unwrap();
        let book = at("home/undo").join(done["undo"].as_str().unwrap());
        let text = fs::read_to_string(&book).unwrap();
        fs::write(&book, text.lines().take(2).collect::<Vec<_>>().join("\n") + "\n").unwrap();
        assert_eq!(ask(&base, "files.undo", json!({ "id": done["undo"] })).unwrap()["missed"], json!([]));
        assert_eq!((fs::read_to_string(at("a")).unwrap(), fs::read_to_string(at("b")).unwrap()), ("a".into(), "b".into()));
    }

    #[test]
    fn a_half_copied_one_is_not_put_over_the_whole_one() {
        let (_keep, base) = scratch("work-half-copy");
        let at = |rest: &str| base.join(rest);
        fs::create_dir_all(at("home/undo")).unwrap();
        fs::write(at("whole"), "whole").unwrap();
        fs::write(at("part"), "wh").unwrap();
        fs::write(at("home/undo/1"), serde_json::to_string(&Step::Moved(at("whole"), at("part"))).unwrap() + "\n").unwrap();
        assert_eq!(ask(&base, "files.undo", json!({ "id": "1" })).unwrap()["missed"], json!([at("part")]));
        assert_eq!(fs::read_to_string(at("whole")).unwrap(), "whole");
    }

    #[test]
    fn the_one_being_done_is_not_unfinished() {
        let (_keep, base) = scratch("work-running");
        let data = json!({ "home": base.join("home") });
        let mut book = Book::open(&data).unwrap();
        book.note(&Step::Made(base.join("x"))).unwrap();
        assert_eq!(unfinished(&data).unwrap(), Value::Null);
        let id = book.id.clone();
        assert_eq!(undo(&json!({ "home": base.join("home"), "id": id })), Err(Trouble("failed:busy".into())));
        drop(book);
        assert_eq!(unfinished(&data).unwrap()["undo"], json!(id));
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
