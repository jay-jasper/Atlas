//! 对话要的几件小事：截图、把图片抄进自己的数据文件夹、删掉、打开网址。问 AI 由 Atlas 做。

use std::{fs, path::{Component, Path, PathBuf}, process::exit, time::{SystemTime, UNIX_EPOCH}};

use serde_json::{Value, json};
use tool::{Problem, Result, data_folder, give_up, open_link, tell};

/// 图片都放这里：Atlas 只把工具自己数据文件夹里的图片交给 AI。
fn images() -> Result<PathBuf> {
    let folder = data_folder().join("images");
    fs::create_dir_all(&folder)?;
    Ok(folder)
}
fn fresh(folder: &Path, ending: &str) -> PathBuf {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_nanos());
    (0u32..).map(|n| folder.join(format!("{stamp}-{n}.{ending}"))).find(|file| !file.exists()).expect("总有没用过的名字")
}
/// 框选截一张图；按 Esc 就没有文件，回空的。
#[cfg(target_os = "macos")]
fn shot() -> Result<Value> {
    let file = fresh(&images()?, "png");
    tool::run("/usr/sbin/screencapture", &["-i", "-x", &file.to_string_lossy()])?;
    Ok(if file.exists() { json!(file) } else { json!("") })
}
#[cfg(not(target_os = "macos"))]
fn shot() -> Result<Value> {
    Err(Problem::new("Windows 上还不能从这里截图。先用 Win+Shift+S 截好存成文件，再把文件放进来", "Taking a screenshot from here isn’t available on Windows yet. Capture with Win+Shift+S, save it, then add the file"))
}
/// 抄一份进来，返回新的位置。本来就在里面的不再抄。
fn keep(folder: &Path, paths: &[String]) -> Result<Vec<PathBuf>> {
    paths.iter().map(|path| {
        let from = Path::new(path);
        if inside(folder, from) {
            return Ok(from.to_owned());
        }
        let to = fresh(folder, from.extension().and_then(|ending| ending.to_str()).unwrap_or("png"));
        fs::copy(from, &to)?;
        Ok(to)
    }).collect()
}
fn inside(folder: &Path, path: &Path) -> bool {
    path.starts_with(folder) && !path.components().any(|part| part == Component::ParentDir)
}
/// 删掉对话里带的图片。只删自己抄的，用户原来的不动。
fn forget(folder: &Path, paths: &[String]) {
    for path in paths.iter().map(Path::new).filter(|path| inside(folder, path)) {
        let _ = fs::remove_file(path);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or_default();
    let answer = match args.first().map(String::as_str) {
        Some("shot") => shot(),
        Some("keep") => images().and_then(|folder| keep(&folder, rest)).map(|all| json!(all)),
        Some("drop") => images().map(|folder| { forget(&folder, rest); json!(true) }),
        Some("open") => {
            let _ = open_link(rest.last().map_or("", String::as_str));
            exit(0)
        }
        _ => exit(2),
    };
    match answer {
        Ok(value) => tell(&value),
        Err(problem) => give_up(&problem),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_in_and_only_deletes_its_own() {
        let root = std::env::temp_dir().join(format!("atlas-chat-{}", std::process::id()));
        let folder = root.join("images");
        fs::create_dir_all(&folder).unwrap();
        let mine = root.join("用户的.PNG");
        fs::write(&mine, b"x").unwrap();
        let path = |file: &Path| file.to_str().unwrap().to_owned();
        let kept = keep(&folder, &[path(&mine), path(&mine)]).unwrap();
        assert!(kept.len() == 2 && kept[0] != kept[1] && kept.iter().all(|one| one.starts_with(&folder) && one.exists()));
        assert_eq!(keep(&folder, &[path(&kept[0])]).unwrap(), kept[..1]); // 已经在里面了
        forget(&folder, &[path(&kept[0]), path(&mine), format!("{}/../用户的.PNG", path(&folder))]);
        assert!(!kept[0].exists() && kept[1].exists() && mine.exists());
        fs::remove_dir_all(&root).unwrap();
    }
}
