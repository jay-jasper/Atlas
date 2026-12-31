//! 按名字找文件，或者按里面写的字找，都用系统已经建好的索引，不自己扫硬盘。

use crate::Only;
use std::{
    collections::HashMap,
    hash::{DefaultHasher, Hash, Hasher},
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};

/// 不想看到的地方：系统和程序自己的文件、依赖和编译结果。
const SKIP: &[&str] = &["Library", "node_modules", "target", "build", "dist", "DerivedData", "Pods"];

/// 词会拼进给系统的问句里，有特别意思的符号都要转义。
fn escaped(word: &str) -> String {
    word.chars().flat_map(|c| matches!(c, '"' | '\\' | '*' | '\'').then_some('\\').into_iter().chain([c])).collect()
}

/// 每个词都要在文件名里，顺序不管；再加上别的条件。
fn expression(query: &str, only: &Only) -> String {
    with_conditions(query.split_whitespace().map(|word| format!("kMDItemFSName == \"*{}*\"cd", escaped(word))).collect(), only)
}

/// 每个词都要在文件里面。只从词头对：前面也放 `*` 的话，系统要把索引整个翻一遍，慢十几倍。
fn inner_expression(query: &str, only: &Only) -> String {
    with_conditions(query.split_whitespace().map(|word| format!("kMDItemTextContent == \"{}*\"cdw", escaped(word))).collect(), only)
}

fn with_conditions(mut all: Vec<String>, only: &Only) -> String {
    // 后缀只有字母和数字，别的在 `Only::clean` 里去掉了
    if !only.ends.is_empty() {
        all.push(format!("({})", only.ends.iter().map(|end| format!("kMDItemFSName == \"*.{end}\"c")).collect::<Vec<_>>().join(" || ")));
    }
    all.extend(only.over.map(|size| format!("kMDItemFSSize >= {size:.0}")));
    all.extend(only.under.map(|size| format!("kMDItemFSSize <= {size:.0}")));
    let ago = |at: f64| format!("$time.now({:.0})", at - crate::now() as f64);
    all.extend(only.since.map(|at| format!("kMDItemFSContentChangeDate >= {}", ago(at))));
    all.extend(only.until.map(|at| format!("kMDItemFSContentChangeDate < {}", ago(at))));
    if only.folders {
        all.push("kMDItemContentType == 'public.folder'".into());
    }
    all.join(" && ")
}

/// 云盘在 `Library` 里，但里面是用户自己的文件。
const CLOUD: &[&str] = &["Library/Mobile Documents", "Library/CloudStorage"];

/// `root` 是个人文件夹，或者用户另外加的文件夹。
fn wanted(path: &Path, root: &Path) -> bool {
    let cloud = CLOUD.iter().map(|c| root.join(c)).find(|c| path.starts_with(c));
    path.strip_prefix(cloud.as_deref().unwrap_or(root)).is_ok_and(|rest| {
        let inside = rest.parent().into_iter().flat_map(Path::components).map(|c| c.as_os_str().to_string_lossy());
        !rest.file_name().is_none_or(|n| n.to_string_lossy().starts_with('.'))
            && inside.into_iter().all(|p| !p.starts_with('.') && !SKIP.contains(&&*p) && !p.ends_with(".app"))
    })
}

/// 在不在缓存文件夹里。编译工具和浏览器会在自己的缓存里放一个 `CACHEDIR.TAG`。
fn in_cache(path: &Path, home: &Path, known: &mut HashMap<PathBuf, bool>) -> bool {
    let Some(parent) = path.parent().filter(|p| p.starts_with(home)) else { return false };
    if let Some(&hit) = known.get(parent) {
        return hit;
    }
    let hit = parent.join("CACHEDIR.TAG").exists() || in_cache(parent, home, known);
    known.insert(parent.to_owned(), hit);
    hit
}

/// 问系统索引。`roots` 第一个是个人文件夹，后面是用户另外加的。
fn ask(expression: &str, roots: &[PathBuf], more: &[&str], limit: usize) -> Vec<(PathBuf, String)> {
    let mut command = Command::new("/usr/bin/mdfind");
    for root in roots {
        command.arg("-onlyin").arg(root);
    }
    let Ok(mut child) = command.args(more).arg(expression).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() else { return vec![] };
    let mut known = HashMap::new();
    let found = child.stdout.take().map(|out| {
        BufReader::new(out)
            .lines()
            .map_while(Result::ok)
            .map(|line| line.split_once("   kMDItem").map_or_else(|| (PathBuf::from(&line), String::new()), |(path, rest)| (PathBuf::from(path), rest.to_owned())))
            .filter(|(p, _)| p.extension().is_none_or(|e| e != "app"))
            // 自己加的文件夹在个人文件夹里也行，哪怕在平时跳过的地方
            .filter(|(p, _)| roots.iter().rev().any(|root| wanted(p, root) && !in_cache(p, root, &mut known)))
            .take(limit)
            .collect()
    });
    let _ = child.kill();
    let _ = child.wait();
    found.unwrap_or_default()
}

/// 至少两个字符才找，除非写了别的条件。最多看 400 条，够挑出最好的几条，又不会等很久；有条件的多看些，才能排出最新最大的。
pub fn find(query: &str, only: &Only, roots: &[PathBuf]) -> Vec<PathBuf> {
    let query = query.trim();
    if query.chars().count() < 2 && only.is_empty() || query.is_empty() && only.folders {
        return vec![];
    }
    ask(&expression(query, only), roots, &[], if only.is_empty() { 400 } else { 3000 }).into_iter().map(|f| f.0).collect()
}

/// 里面写着这些字的文件。至少两个字符才找：一个字几乎每个文件里都有。
pub fn within(query: &str, only: &Only, roots: &[PathBuf]) -> Vec<PathBuf> {
    let query = query.trim();
    if query.chars().count() < 2 {
        return vec![];
    }
    ask(&inner_expression(query, only), roots, &[], 3000).into_iter().map(|f| f.0).collect()
}

/// 两个月里打开过的文件，刚打开的在前。
pub fn recent(roots: &[PathBuf], limit: usize) -> Vec<PathBuf> {
    let mut found = ask("kMDItemLastUsedDate >= $time.now(-5184000) && kMDItemContentTypeTree != 'public.folder'", roots, &["-attr", "kMDItemLastUsedDate"], 2000);
    // 日期是 `LastUsedDate = 2026-12-25 03:04:05 +0000`，都是同一个时区，按字排就对
    found.sort_by(|a, b| b.1.cmp(&a.1));
    found.into_iter().map(|f| f.0).filter(|p| p.exists()).take(limit).collect()
}

/// 系统的快速查看画出来的第一页，存成 PNG，返回位置。没法预览的为空。
pub fn thumbnail(path: &Path, cache: &Path) -> Option<PathBuf> {
    let modified = path.metadata().ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
    let mut hash = DefaultHasher::new();
    (path, modified).hash(&mut hash);
    let folder = cache.join(format!("{:016x}", hash.finish()));
    let picture = || std::fs::read_dir(&folder).ok()?.flatten().map(|e| e.path()).find(|p| p.extension().is_some_and(|e| e == "png"));
    if !folder.is_dir() {
        std::fs::create_dir_all(&folder).ok()?;
        let mut child = Command::new("/usr/bin/qlmanage").args(["-t", "-s", "520", "-o"]).arg(&folder).arg(path).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
        // 个别文件会一直画不完
        for _ in 0..80 {
            if child.try_wait().ok()?.is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
    picture()
}

/// 用系统的快速查看打开，和访达里按空格一样。再开一个之前先关掉上一个。
pub fn look(path: &Path) -> bool {
    static SHOWN: Mutex<Option<Child>> = Mutex::new(None);
    let mut shown = SHOWN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut last) = shown.take() {
        let _ = last.kill();
        let _ = last.wait();
    }
    *shown = path.exists().then(|| Command::new("/usr/bin/qlmanage").arg("-p").arg(path).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()).flatten();
    shown.is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_cannot_change_the_expression() {
        let expression = |query| expression(query, &Only::default());
        assert_eq!(expression("报告"), "kMDItemFSName == \"*报告*\"cd");
        assert_eq!(expression("a\"||*"), "kMDItemFSName == \"*a\\\"||\\**\"cd");
        assert_eq!(expression("报告 2026"), "kMDItemFSName == \"*报告*\"cd && kMDItemFSName == \"*2026*\"cd");
    }

    #[test]
    fn asks_about_what_is_written_inside() {
        let ask = |query| inner_expression(query, &Only::default());
        assert_eq!(ask("违约金 2026"), "kMDItemTextContent == \"违约金*\"cdw && kMDItemTextContent == \"2026*\"cdw");
        assert_eq!(ask("a\"||*"), "kMDItemTextContent == \"a\\\"||\\**\"cdw");
        let only = Only { ends: vec!["pdf".into()], ..Only::default() };
        assert_eq!(inner_expression("违约金", &only), "kMDItemTextContent == \"违约金*\"cdw && (kMDItemFSName == \"*.pdf\"c)");
    }

    #[test]
    fn conditions_go_into_the_question() {
        let only = Only { ends: vec!["pdf".into(), "p\" || x".into()], over: Some(10_000_000.0), since: Some(crate::now() as f64 - 60.0), ..Only::default() }.clean();
        let asked = expression("报告", &only);
        assert!(asked.starts_with("kMDItemFSName == \"*报告*\"cd && (kMDItemFSName == \"*.pdf\"c) && kMDItemFSSize >= 10000000 && kMDItemFSContentChangeDate >= $time.now(-6"), "{asked}");
    }

    #[test]
    fn hides_program_files() {
        let home = Path::new("/Users/a");
        for (path, want) in [
            ("/Users/a/Documents/x.pdf", true),
            ("/Users/a/Library", true),
            ("/Users/a/Library/x.plist", false),
            ("/Users/a/Library/Mobile Documents/com~apple~CloudDocs/报告.pdf", true),
            ("/Users/a/Library/CloudStorage/Dropbox/a/b.key", true),
            ("/Users/a/Library/CloudStorage/Dropbox/node_modules/b.js", false),
            ("/Users/a/.config/x", false),
            ("/Users/a/.zshrc", false),
            ("/Users/a/p/node_modules/x/index.js", false),
            ("/Users/a/Applications/X.app/Contents/x", false),
            ("/Users/b/x.pdf", false),
            ("/Users/a", false),
        ] {
            assert_eq!(wanted(Path::new(path), home), want, "{path}");
        }
    }

    #[test]
    fn skips_marked_caches() {
        let home = std::env::temp_dir().join(format!("atlas-cache-{}", std::process::id()));
        std::fs::create_dir_all(home.join("p/out/deep")).unwrap();
        std::fs::write(home.join("p/out/CACHEDIR.TAG"), "").unwrap();
        let mut known = HashMap::new();
        assert!(in_cache(&home.join("p/out/deep/x"), &home, &mut known));
        assert!(in_cache(&home.join("p/out/y"), &home, &mut known));
        assert!(!in_cache(&home.join("p/out"), &home, &mut known));
        assert!(!in_cache(&home.join("p/z"), &home, &mut known));
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn short_queries_find_nothing() {
        assert!(find("a", &Only::default(), &["/".into()]).is_empty());
        assert!(find("  ", &Only::default(), &["/".into()]).is_empty());
        assert!(within("a", &Only { ends: vec!["pdf".into()], ..Only::default() }, &["/".into()]).is_empty());
    }
}
