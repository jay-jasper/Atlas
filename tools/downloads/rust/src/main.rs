//! “下载”文件夹里最近的文件：列出来、复制、粘贴、移走、删掉。

#[cfg_attr(windows, path = "system_win.rs")]
mod system;

use std::{collections::BTreeMap, path::{Path, PathBuf}, thread, time::Duration};

use serde_json::{Value, json};
use tool::{Problem, Result, files::{downloads, move_to, trash}, fresh, name_of, once, open_file, pictures, reveal};

/// 还没下完的。
const PARTIAL: [&str; 7] = ["crdownload", "download", "part", "partial", "tmp", "opdownload", "aria2"];

fn end_of(path: &Path) -> String {
    path.extension().unwrap_or_default().to_string_lossy().to_lowercase()
}
/// 按放进来的时间，新的在前。解压出来的文件自己的日期可能是几年前，所以不看它。时间是 1970 年以来的秒数。
fn recent(folder: &Path) -> Result<Vec<(PathBuf, f64)>> {
    let mut all = system::inside(folder)?;
    all.retain(|(path, _)| !PARTIAL.contains(&end_of(path).as_str()));
    all.sort_by(|a, b| b.1.total_cmp(&a.1));
    Ok(all)
}
fn list(folder: &Path) -> Result<Value> {
    let mut all = recent(folder)?;
    all.truncate(300);
    // 同一种文件图标一样，只取一次
    let mut kinds: BTreeMap<String, &Path> = BTreeMap::new();
    let rows: Vec<Value> = all.iter().map(|(path, at)| {
        let about = path.symlink_metadata().ok();
        let folder = about.as_ref().is_some_and(|about| about.is_dir());
        let kind = Some(end_of(path)).filter(|end| !end.is_empty()).unwrap_or_else(|| if folder { "/".into() } else { String::new() });
        kinds.entry(kind.clone()).or_insert(path);
        json!({ "path": path, "at": (at * 1000.0) as i64, "size": about.filter(|_| !folder).map_or(0, |about| about.len()), "kind": kind })
    }).collect();
    let icons = pictures::icons(&kinds.values().copied().collect::<Vec<_>>(), 48);
    Ok(json!({ "rows": rows, "icons": kinds.into_keys().zip(icons.into_iter().map(Option::unwrap_or_default)).collect::<BTreeMap<_, _>>() }))
}
fn there(paths: &[String]) -> Result<Vec<&Path>> {
    paths.iter().map(Path::new).map(|path| if path.exists() { Ok(path) } else {
        Err(Problem::new(format!("“{}”已经不在了", name_of(path)), format!("“{}” is no longer there", name_of(path))))
    }).collect()
}
/// 移过去。`how`：`keep` 是同名的两个都留，`replace` 是旧的进废纸篓。返回原来在哪、现在在哪。
fn put(from: &Path, folder: &Path, how: &str) -> Result<[PathBuf; 2]> {
    let mut to = folder.join(name_of(from));
    let (real, inside) = (from.parent().unwrap_or(from).canonicalize()?.join(name_of(from)), folder.canonicalize()?);
    if real == inside.join(name_of(from)) {
        return Ok([from.into(), from.into()]);
    }
    if inside.starts_with(&real) {
        return Err(Problem::new("不能把文件夹移进它自己里面", "A folder can’t be moved into itself"));
    }
    if to.exists() && how == "replace" {
        trash(&to)?;
    }
    to = fresh(&to);
    move_to(from, &to)?;
    Ok([from.into(), to])
}
/// 名字里有这些字的文件夹：开头就对上的在前，路径短的在前。
fn folders(text: &str) -> Result<Value> {
    let safe: String = text.chars().filter(|c| !"\"\\*'".contains(*c)).collect::<String>().to_lowercase();
    if safe.is_empty() {
        return Ok(json!([]));
    }
    let home = std::env::home_dir().unwrap_or_default();
    let mut found = system::folders(&home, &safe)?;
    found.retain(|path| wanted(path.strip_prefix(&home).unwrap_or(path)));
    found.sort_by_key(|path| (!name_of(path).to_lowercase().starts_with(&safe), path.to_string_lossy().chars().count()));
    found.truncate(60);
    Ok(json!(found))
}
/// 用户自己的文件夹，不是程序放东西的。`path` 从个人文件夹往下写。
fn wanted(path: &Path) -> bool {
    !path.starts_with("Library") && !path.starts_with("AppData") && !path.iter().any(|part| {
        let part = part.to_string_lossy();
        part.starts_with('.') || part == "node_modules" || part.contains(".app")
    })
}
fn main() {
    once(&[
        ("list", |_| list(&downloads())),
        ("copy", |args| system::copy(&there(args)?)),
        ("paste", |args| {
            system::need_access()?;
            system::copy(&there(args)?)?;
            system::press_paste();
            // 等按键送到再退出
            thread::sleep(Duration::from_millis(100));
            Ok(json!(true))
        }),
        ("open", |args| {
            for path in there(args)? {
                if !open_file(path)? {
                    return Ok(json!(false));
                }
            }
            Ok(json!(true))
        }),
        ("reveal", |args| there(args).and_then(|_| reveal(args))),
        ("trash", |args| there(args)?.into_iter().map(|path| Ok(json!([path, trash(path)?.unwrap_or_default()]))).collect()),
        // 放回原处；原处又有了同名的，就不盖掉它
        ("back", |args| {
            for pair in args.chunks_exact(2) {
                if pair[1].is_empty() {
                    return Err(Problem::new("这台电脑上要到回收站里去还原", "On this computer, restore it from the Recycle Bin"));
                }
                move_to(Path::new(&pair[1]), &fresh(Path::new(&pair[0])))?;
            }
            Ok(json!(true))
        }),
        ("folders", |args| folders(args.first().map_or("", String::as_str))),
        // 那个文件夹里已经有哪些同名的
        ("same", |args| {
            let (folder, files) = args.split_first().ok_or_else(|| Problem::new("没有要移的文件", "Nothing to move"))?;
            Ok(files.iter().map(|file| name_of(Path::new(file))).filter(|name| Path::new(folder).join(name).exists()).collect())
        }),
        ("move", |args| {
            let [how, folder, files @ ..] = args else { return Err(Problem::new("没有要移的文件", "Nothing to move")) };
            if files.is_empty() {
                return Err(Problem::new("没有要移的文件", "Nothing to move"));
            }
            there(files)?.into_iter().map(|file| put(file, Path::new(folder), how).map(|pair| json!(pair))).collect()
        }),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tool::Scratch;

    #[test]
    fn newest_arrival_comes_first() {
        let place = Scratch::new("downloads-order");
        let add = |name: &str, age: u64| {
            let file = fs::File::create(place.0.join(name)).unwrap();
            file.set_modified(std::time::SystemTime::now() - Duration::from_secs(age)).unwrap();
            thread::sleep(Duration::from_millis(1100));
        };
        // 后放进来的旧文件也算新的
        add("a.txt", 0);
        add("b.txt", 900_000);
        add("c.pdf.crdownload", 0);
        add(".藏", 0);
        let names: Vec<String> = recent(&place.0).unwrap().iter().map(|one| name_of(&one.0)).collect();
        #[cfg(target_os = "macos")]
        assert_eq!(names, ["b.txt", "a.txt"]);
        #[cfg(windows)]
        assert!(names.contains(&"a.txt".into()) && !names.contains(&"c.pdf.crdownload".into()));
    }
    #[test]
    fn moving_never_covers_a_file() {
        let place = Scratch::new("downloads-move");
        let (from, to) = (place.0.join("from"), place.0.join("to"));
        fs::create_dir_all(from.join("deep")).unwrap();
        fs::create_dir(&to).unwrap();
        fs::write(from.join("a.txt"), "new").unwrap();
        fs::write(to.join("a.txt"), "old").unwrap();
        assert!(put(&from, &from.join("deep"), "keep").is_err());
        assert_eq!(put(&from.join("a.txt"), &from.join("deep/.."), "keep").unwrap()[1], from.join("a.txt"), "本来就在那里");
        assert_eq!(put(&from.join("a.txt"), &to, "keep").unwrap()[1], to.join("a 2.txt"));
        assert_eq!(fs::read_to_string(to.join("a.txt")).unwrap(), "old");
        assert_eq!(fs::read_to_string(to.join("a 2.txt")).unwrap(), "new");
    }
    #[test]
    fn leaves_out_what_programs_keep() {
        assert!(wanted(Path::new("Work/照片")));
        assert!(["Library/x", ".git/x", "a/node_modules/x", "a/B.app/x"].iter().all(|path| !wanted(Path::new(path))));
    }
}
