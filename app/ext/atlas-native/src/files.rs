//! 按名字找文件，用系统已经建好的索引，不自己扫硬盘。

use std::{
    collections::HashMap,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

/// 不想看到的地方：系统和程序自己的文件、依赖和编译结果。
const SKIP: &[&str] = &["Library", "node_modules", "target", "build", "dist", "DerivedData", "Pods"];

fn expression(query: &str) -> String {
    let mut escaped = String::new();
    for c in query.chars() {
        if matches!(c, '"' | '\\' | '*' | '\'') {
            escaped.push('\\');
        }
        escaped.push(c);
    }
    format!("kMDItemFSName == \"*{escaped}*\"cd")
}

fn wanted(path: &Path, home: &Path) -> bool {
    path.strip_prefix(home).is_ok_and(|rest| {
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

/// 至少两个字符才找。最多看 400 条，够挑出最好的几条，又不会等很久。
pub fn find(query: &str, home: &Path) -> Vec<PathBuf> {
    let query = query.trim();
    if query.chars().count() < 2 {
        return vec![];
    }
    let child = Command::new("/usr/bin/mdfind")
        .arg("-onlyin")
        .arg(home)
        .arg(expression(query))
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else { return vec![] };
    let mut known = HashMap::new();
    let found = child.stdout.take().map(|out| {
        BufReader::new(out)
            .lines()
            .map_while(Result::ok)
            .map(PathBuf::from)
            .filter(|p| wanted(p, home) && p.extension().is_none_or(|e| e != "app") && !in_cache(p, home, &mut known))
            .take(400)
            .collect()
    });
    let _ = child.kill();
    let _ = child.wait();
    found.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_cannot_change_the_expression() {
        assert_eq!(expression("报告"), "kMDItemFSName == \"*报告*\"cd");
        assert_eq!(expression("a\" || *"), "kMDItemFSName == \"*a\\\" || \\**\"cd");
    }

    #[test]
    fn hides_program_files() {
        let home = Path::new("/Users/a");
        for (path, want) in [
            ("/Users/a/Documents/x.pdf", true),
            ("/Users/a/Library", true),
            ("/Users/a/Library/x.plist", false),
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
        assert!(find("a", Path::new("/")).is_empty());
        assert!(find("  ", Path::new("/")).is_empty());
    }
}
