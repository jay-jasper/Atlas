//! 一批一起改名，都留在原来的文件夹里，绝不盖掉别的。有一个不成就全部退回；动手前先记下来，改到一半断电也退得回去。

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tool::{files::move_to, name_of};

use crate::{Done, Trouble, place::Roots};

/// 先都改成临时名字，再改成新的：互相换名字、只改大小写都不会撞上。
#[derive(Clone, Serialize, Deserialize)]
struct Step {
    from: PathBuf,
    middle: PathBuf,
    to: PathBuf,
}
/// 只记最近的一批，放在 Atlas 替工具管的数据文件夹里，工具自己写不进去。
#[derive(Serialize, Deserialize)]
struct Record {
    steps: Vec<Step>,
    /// 全改完了。
    done: bool,
}
/// 两批一起改，记录会互相盖掉。
static ONE: Mutex<()> = Mutex::new(());

fn record(data: &Value) -> Result<PathBuf, Trouble> {
    let home = PathBuf::from(data["home"].as_str().filter(|home| !home.is_empty()).ok_or_else(|| Trouble("failed:home".into()))?);
    fs::create_dir_all(&home)?;
    Ok(home.join("undo-rename.json"))
}
fn read(record: &Path) -> Option<Record> {
    serde_json::from_slice(&fs::read(record).ok()?).ok()
}
/// 先写旁边再换过去，不会留下半个文件。
fn write(record: &Path, bytes: &[u8]) -> Result<(), Trouble> {
    let beside = record.with_extension("new");
    let mut file = fs::File::create(&beside)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(fs::rename(beside, record)?)
}
/// 断了的链接也算在。
fn exists(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}
fn go(from: &Path, to: &Path) -> Result<(), Trouble> {
    if !exists(from) {
        return Err(Trouble(format!("gone:{}", from.display())));
    }
    if exists(to) {
        return Err(Trouble(format!("failed:taken {}", name_of(to))));
    }
    // 看完到动手之间冒出来一个同名的，它也不会盖
    Ok(move_to(from, to)?)
}
/// 按顺序改；哪一个不成，就全部退回去。
fn all(moves: &[(&Path, &Path)]) -> Result<(), Trouble> {
    for (n, (from, to)) in moves.iter().enumerate() {
        if let Err(trouble) = go(from, to) {
            for (from, to) in moves[..n].iter().rev() {
                // 退不回去的留在原地，记录还在，能再撤销一次
                _ = go(to, from);
            }
            return Err(trouble);
        }
    }
    Ok(())
}
fn plan(pairs: impl Iterator<Item = (PathBuf, PathBuf)>) -> Vec<Step> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    pairs.enumerate().map(|(n, (from, to))| Step { middle: from.with_file_name(format!(".atlas-{now:x}-{}-{n}", process::id())), from, to }).collect()
}
fn forward(steps: &[Step]) -> Result<(), Trouble> {
    let first = steps.iter().map(|s| (&*s.from, &*s.middle));
    all(&first.chain(steps.iter().map(|s| (&*s.middle, &*s.to))).collect::<Vec<_>>())
}
/// 现在在哪，就从哪退回去。中途断了的话，临时名字还在几个，看得出走到了哪一步。
fn back(record: &Record) -> Result<usize, Trouble> {
    let steps = &record.steps;
    if record.done {
        forward(&plan(steps.iter().map(|s| (s.to.clone(), s.from.clone()))))?;
        return Ok(steps.len());
    }
    // 最后一个已经是临时名字，说明第一遍走完了，不在临时名字上的就是改好了的
    let second = steps.last().is_some_and(|s| exists(&s.middle));
    let mut moves: Vec<(&Path, &Path)> = vec![];
    if second {
        moves.extend(steps.iter().filter(|s| !exists(&s.middle)).map(|s| (&*s.to, &*s.middle)));
    }
    let waiting = steps.iter().filter(|s| second || exists(&s.middle));
    moves.extend(waiting.map(|s| (&*s.middle, &*s.from)));
    all(&moves)?;
    Ok(steps.len())
}
fn change(record: &Path, pairs: impl Iterator<Item = (PathBuf, PathBuf)>) -> Result<(), Trouble> {
    // 上次改到一半断了、还没撤销的，先放回去；不然这次的记录一盖，就再也找不回原来的名字
    if let Some(half) = read(record).filter(|last| !last.done) {
        _ = back(&half);
    }
    let previous = fs::read(record).ok();
    let mut now = Record { steps: plan(pairs), done: false };
    write(record, &serde_json::to_vec(&now)?)?;
    if let Err(trouble) = forward(&now.steps) {
        // 全退回去了，上一次的还能撤销；没退干净就留着这次的
        if !now.steps.iter().any(|s| exists(&s.middle)) {
            match previous {
                Some(old) => write(record, &old)?,
                None => fs::remove_file(record)?,
            }
        }
        return Err(trouble);
    }
    now.done = true;
    write(record, &serde_json::to_vec(&now)?)
}

/// 只能是一个名字，不能绕到别的文件夹；也不能把看得见的藏起来，或者变成 `.zshrc` 这种会自己运行的。
fn fits(name: &str, old: &str) -> bool {
    let bad: &[char] = if cfg!(windows) { &['/', '\\', ':', '\0'] } else { &['/', ':', '\0'] };
    !name.is_empty() && name != "." && name != ".." && !name.contains(bad) && name.starts_with('.') == old.starts_with('.')
}

#[derive(Deserialize)]
struct Plan {
    from: String,
    name: String,
}
/// 返回改完以后各在哪，和给的一一对应。
pub fn rename(data: &Value) -> Done {
    let roots = Roots::of(data);
    let plan: Vec<Plan> = serde_json::from_value(data["plan"].clone())?;
    let mut pairs = vec![];
    for one in plan {
        let from = roots.itself(&one.from)?;
        if !fits(&one.name, &name_of(&from)) {
            return Err(Trouble(format!("failed:badName {}", one.name)));
        }
        let to = from.with_file_name(one.name);
        pairs.push((from, to));
    }
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let places = json!(pairs.iter().map(|(_, to)| to).collect::<Vec<_>>());
    if !pairs.is_empty() {
        change(&record(data)?, pairs.into_iter())?;
    }
    Ok(places)
}
/// 撤销最近一批，改到一半断了的也行。返回几个。
pub fn undo(data: &Value) -> Done {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let record = record(data)?;
    let count = back(&read(&record).ok_or_else(|| Trouble("failed:nothingToUndo".into()))?)?;
    fs::remove_file(record)?;
    Ok(json!(count))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::scratch;

    /// 每个文件里写着它原来叫什么。
    fn place(name: &str, files: &[&str]) -> (tool::Scratch, PathBuf) {
        let (keep, base) = scratch(name);
        for file in files {
            fs::write(base.join(file), file).unwrap();
        }
        (keep, base)
    }
    /// 现在有哪些文件，各是原来的哪个。
    fn now(place: &Path) -> Vec<String> {
        let files = fs::read_dir(place).unwrap().map(|f| f.unwrap().path()).filter(|p| p.is_file() && p.extension().is_none_or(|e| e != "json"));
        let mut all: Vec<String> = files.map(|p| format!("{}={}", name_of(&p), fs::read_to_string(&p).unwrap())).collect();
        all.sort();
        all
    }
    fn pairs(place: &Path, names: &[(&str, &str)]) -> Vec<(PathBuf, PathBuf)> {
        names.iter().map(|(from, to)| (place.join(from), place.join(to))).collect()
    }

    #[test]
    fn swaps_changes_case_and_undoes() {
        let (_keep, base) = place("rename-swap", &["a", "b", "case"]);
        let record = base.join("last.json");
        change(&record, pairs(&base, &[("a", "b"), ("b", "a"), ("case", "CASE")]).into_iter()).unwrap();
        assert_eq!(now(&base), ["CASE=case", "a=b", "b=a"]);
        assert_eq!(back(&read(&record).unwrap()).unwrap(), 3);
        assert_eq!(now(&base), ["a=a", "b=b", "case=case"]);
    }
    #[test]
    fn never_overwrites_and_puts_everything_back() {
        let (_keep, base) = place("rename-taken", &["a", "b", "taken"]);
        let record = base.join("last.json");
        fs::write(&record, "old").unwrap();
        assert_eq!(change(&record, pairs(&base, &[("a", "x"), ("b", "taken")]).into_iter()), Err(Trouble("failed:taken taken".into())));
        assert!(change(&record, pairs(&base, &[("a", "x"), ("gone", "y")]).into_iter()).unwrap_err().0.starts_with("gone:"));
        assert_eq!(now(&base), ["a=a", "b=b", "taken=taken"]);
        assert_eq!(fs::read(&record).unwrap(), b"old");
    }
    /// 不管断在哪一步，都退得回去；没撤销就接着改下一批，也先放回去。
    #[test]
    fn undoes_from_any_point() {
        for stop in 0..6 {
            for next in [false, true] {
                let (_keep, base) = place(&format!("rename-stop{stop}{next}"), &["a", "b", "c", "d"]);
                let steps = plan(pairs(&base, &[("a", "b"), ("b", "a"), ("c", "e")]).into_iter());
                let moves = steps.iter().map(|s| (&s.from, &s.middle)).chain(steps.iter().map(|s| (&s.middle, &s.to)));
                for (from, to) in moves.take(stop) {
                    go(from, to).unwrap();
                }
                let half = Record { steps: steps.clone(), done: false };
                if next {
                    let record = base.join("last.json");
                    write(&record, &serde_json::to_vec(&half).unwrap()).unwrap();
                    change(&record, pairs(&base, &[("d", "f")]).into_iter()).unwrap();
                    assert_eq!(now(&base), ["a=a", "b=b", "c=c", "f=d"], "断在第 {stop} 步，又改了一批");
                } else {
                    back(&half).unwrap();
                    assert_eq!(now(&base), ["a=a", "b=b", "c=c", "d=d"], "断在第 {stop} 步");
                }
            }
        }
    }
    #[test]
    fn only_what_was_handed_over_and_only_in_its_folder() {
        let (_keep, base) = place("rename-handed", &["mine", "other", ".hidden"]);
        // 只交来了 `mine` 这一个文件，不是整个文件夹
        let ask = |from: &str, name: &str| rename(&json!({ "plan": [{ "from": base.join(from), "name": name }], "roots": [base.join("mine"), base.join(".hidden")], "home": base.join("home") }));
        for name in ["", ".", "..", "../x", "a/b", "a:b", ".zshrc"] {
            assert_eq!(ask("mine", name), Err(Trouble(format!("failed:badName {name}"))));
        }
        assert_eq!(ask(".hidden", "seen"), Err(Trouble("failed:badName seen".into())));
        assert!(ask("other", "x").unwrap_err().0.starts_with("denied:"));
        assert!(ask("mine/../other", "x").unwrap_err().0.starts_with("denied:"));
        assert_eq!(ask("mine", "other"), Err(Trouble("failed:taken other".into())));
        assert_eq!(ask("mine", "new"), Ok(json!([base.join("new")])));
        assert_eq!(now(&base), [".hidden=.hidden", "new=mine", "other=other"]);
        let data = json!({ "home": base.join("home") });
        assert_eq!(undo(&data), Ok(json!(1)));
        assert_eq!(undo(&data), Err(Trouble("failed:nothingToUndo".into())));
        assert_eq!(now(&base), [".hidden=.hidden", "mine=mine", "other=other"]);
    }
}
