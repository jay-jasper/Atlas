//! 批量改名，能撤销。

use std::{
    fs,
    io::BufReader,
    path::{Path, PathBuf},
    process,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tool::{Made, Problem, Result, data_folder, files_tool, given, name_of, say};

/// 先都改成临时名字，再改成新的：互相换名字、只改大小写都不会撞上。
#[derive(Clone, Serialize, Deserialize)]
struct Step {
    from: PathBuf,
    middle: PathBuf,
    to: PathBuf,
}
/// 动手前就写下来，改到一半断电也能撤销。
#[derive(Serialize, Deserialize)]
struct Record {
    steps: Vec<Step>,
    /// 全改完了。
    done: bool,
}
fn record() -> PathBuf {
    data_folder().join("last.json")
}
/// 先写旁边再换过去，不会留下半个文件。
fn write(record: &Path, bytes: &[u8]) -> Result<()> {
    let beside = record.with_extension("new");
    fs::write(&beside, bytes)?;
    Ok(fs::rename(beside, record)?)
}
/// 断了的链接也算在。
fn exists(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}
/// 系统的改名会盖掉同名的，所以先看一眼。
fn go(from: &Path, to: &Path) -> Result<()> {
    if !exists(from) {
        return Err(Problem::new(format!("找不到 {}，可能已经移走了", name_of(from)), format!("{} is no longer there", name_of(from))));
    }
    if exists(to) {
        return Err(Problem::new(format!("已经有 {}，什么都没有改", name_of(to)), format!("{} already exists. Nothing was renamed", name_of(to))));
    }
    Ok(fs::rename(from, to)?)
}
/// 按顺序改；哪一个不成，就全部退回去。
fn all(moves: &[(&Path, &Path)]) -> Result<()> {
    for (n, (from, to)) in moves.iter().enumerate() {
        if let Err(problem) = go(from, to) {
            for (from, to) in moves[..n].iter().rev() {
                // 退不回去的留在原地，记录还在，能再撤销一次
                let _ = go(to, from);
            }
            return Err(problem);
        }
    }
    Ok(())
}
fn plan(pairs: impl Iterator<Item = (PathBuf, PathBuf)>) -> Vec<Step> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    pairs.enumerate().map(|(n, (from, to))| Step { middle: from.with_file_name(format!(".atlas-{now:x}-{}-{n}", process::id())), from, to }).collect()
}
fn forward(steps: &[Step]) -> Result<()> {
    let first = steps.iter().map(|s| (&*s.from, &*s.middle));
    all(&first.chain(steps.iter().map(|s| (&*s.middle, &*s.to))).collect::<Vec<_>>())
}
/// 现在在哪，就从哪退回去。中途断了的话，临时名字还在几个，看得出走到了哪一步。
fn back(record: &Record) -> Result<usize> {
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
fn rename(record: &Path, pairs: impl Iterator<Item = (PathBuf, PathBuf)>) -> Result<()> {
    let previous = fs::read(record).ok();
    let mut now = Record { steps: plan(pairs), done: false };
    write(record, &serde_json::to_vec(&now)?)?;
    if let Err(problem) = forward(&now.steps) {
        // 全退回去了，上一次的还能撤销；没退干净就留着这次的
        if !now.steps.iter().any(|s| exists(&s.middle)) {
            match previous {
                Some(old) => write(record, &old)?,
                None => fs::remove_file(record)?,
            }
        }
        return Err(problem);
    }
    now.done = true;
    write(record, &serde_json::to_vec(&now)?)
}

/// 照片拍的那天，`2026-12-25`。
fn taken(path: &Path) -> Option<String> {
    let mut file = BufReader::new(fs::File::open(path).ok()?);
    let about = exif::Reader::new().read_from_container(&mut file).ok()?;
    let exif::Value::Ascii(lines) = &about.get_field(exif::Tag::DateTimeOriginal, exif::In::PRIMARY)?.value else { return None };
    let day = std::str::from_utf8(lines.first()?.get(..10)?).ok()?.replace(':', "-");
    // 有的相机没设时间，写的是空格或 0000
    (day.starts_with(['1', '2']) && day.bytes().all(|b| b.is_ascii_digit() || b == b'-')).then_some(day)
}
/// 照片给拍摄的日期，别的给创建的时刻，毫秒；哪天由界面按当地时间算。
fn date(path: &Path) -> Value {
    if let Some(day) = taken(path) {
        return json!(day);
    }
    let made = path.metadata().and_then(|about| about.created().or_else(|_| about.modified())).unwrap_or_else(|_| SystemTime::now());
    json!(made.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64)
}

fn main() {
    let dates = |_: &[String]| {
        let paths: Vec<PathBuf> = serde_json::from_str(&given()?)?;
        Ok(paths.iter().map(|path| date(path)).collect())
    };
    let undo = |_: &[String]| {
        let last = fs::read(record()).ok().and_then(|bytes| serde_json::from_slice::<Record>(&bytes).ok());
        let count = back(&last.ok_or_else(|| Problem::new("没有能撤销的", "Nothing to undo"))?)?;
        fs::remove_file(record())?;
        Ok(json!(count))
    };
    files_tool(&[("dates", dates), ("undo", undo)], |files, input| {
        let named = |file: &Path| input["names"][&*file.to_string_lossy()].as_str();
        rename(&record(), files.iter().filter_map(|file| Some((file.clone(), file.with_file_name(named(file)?)))))?;
        let made = |file: &PathBuf| match named(file) {
            Some(name) => Made { out: Some(file.with_file_name(name)), note: name.to_owned() },
            None => Made { out: None, note: say("没有变", "Unchanged") },
        };
        Ok(files.iter().map(|file| (file.clone(), Ok(made(file)))).collect())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每个文件里写着它原来叫什么。
    fn place(name: &str, files: &[&str]) -> tool::Scratch {
        let place = tool::Scratch::new(name);
        for file in files {
            fs::write(place.0.join(file), file).unwrap();
        }
        place
    }
    /// 现在有哪些文件，各是原来的哪个。
    fn now(place: &Path) -> Vec<String> {
        let mut all: Vec<String> = fs::read_dir(place).unwrap().map(|f| f.unwrap().path()).filter(|p| p.extension().is_none_or(|e| e != "json")).map(|p| format!("{}={}", name_of(&p), fs::read_to_string(&p).unwrap())).collect();
        all.sort();
        all
    }
    fn pairs(place: &Path, names: &[(&str, &str)]) -> Vec<(PathBuf, PathBuf)> {
        names.iter().map(|(from, to)| (place.join(from), place.join(to))).collect()
    }

    #[test]
    fn swaps_changes_case_and_undoes() {
        let place = place("rename-swap", &["a", "b", "case"]);
        let record = place.0.join("last.json");
        rename(&record, pairs(&place.0, &[("a", "b"), ("b", "a"), ("case", "CASE")]).into_iter()).unwrap();
        assert_eq!(now(&place.0), ["CASE=case", "a=b", "b=a"]);
        let last: Record = serde_json::from_slice(&fs::read(&record).unwrap()).unwrap();
        assert_eq!(back(&last).unwrap(), 3);
        assert_eq!(now(&place.0), ["a=a", "b=b", "case=case"]);
    }
    #[test]
    fn never_overwrites_and_puts_everything_back() {
        let place = place("rename-taken", &["a", "b", "taken"]);
        let record = place.0.join("last.json");
        fs::write(&record, "old").unwrap();
        assert!(rename(&record, pairs(&place.0, &[("a", "x"), ("b", "taken")]).into_iter()).is_err());
        assert!(rename(&record, pairs(&place.0, &[("a", "x"), ("gone", "y")]).into_iter()).is_err());
        assert_eq!(now(&place.0), ["a=a", "b=b", "taken=taken"]);
        assert_eq!(fs::read(&record).unwrap(), b"old");
    }
    /// 不管断在哪一步，都退得回去。
    #[test]
    fn undoes_from_any_point() {
        for stop in 0..6 {
            let place = place(&format!("rename-stop{stop}"), &["a", "b", "c"]);
            let steps = plan(pairs(&place.0, &[("a", "b"), ("b", "a"), ("c", "d")]).into_iter());
            let moves = steps.iter().map(|s| (&s.from, &s.middle)).chain(steps.iter().map(|s| (&s.middle, &s.to)));
            for (from, to) in moves.take(stop) {
                go(from, to).unwrap();
            }
            back(&Record { steps: steps.clone(), done: false }).unwrap();
            assert_eq!(now(&place.0), ["a=a", "b=b", "c=c"], "断在第 {stop} 步");
        }
    }
    #[test]
    fn reads_the_day_a_photo_was_taken() {
        let place = place("rename-date", &["plain.txt"]);
        let photo = |name: &str, date: &str| {
            let field = exif::Field { tag: exif::Tag::DateTimeOriginal, ifd_num: exif::In::PRIMARY, value: exif::Value::Ascii(vec![date.into()]) };
            let (mut writer, mut out) = (exif::experimental::Writer::new(), std::io::Cursor::new(vec![]));
            writer.push_field(&field);
            writer.write(&mut out, false).unwrap();
            fs::write(place.0.join(name), out.into_inner()).unwrap();
            date_of(&place.0.join(name))
        };
        fn date_of(path: &Path) -> Value {
            date(path)
        }
        assert_eq!(photo("a.tif", "2019:03:04 05:06:07"), json!("2019-03-04"));
        assert!(photo("b.tif", "    :  :     :  :  ").is_u64());
        assert!(photo("c.tif", "0000:00:00 00:00:00").is_u64());
        assert!(date(&place.0.join("plain.txt")).as_u64().unwrap() > 1_600_000_000_000);
    }
}
