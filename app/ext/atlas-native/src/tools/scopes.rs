//! 按文件夹给的权限：清单写 `files.read:~/Downloads`，这里管它是哪儿、一个路径归不归它、哪些地方谁都不给。

use std::path::{Component, Path, PathBuf};

/// 能读能写的文件夹，和它在清单里的写法。
#[derive(Debug, Clone, PartialEq)]
pub struct Scope {
    pub permission: String,
    pub root: PathBuf,
    /// 它自己放在哪。写的正好是一个替身时，和 `root` 不一样。
    own: PathBuf,
}

/// 授权了上层也不给：登录文件、密钥、浏览器和密码管理器的数据、Atlas 自己的数据。从个人文件夹往下写。
const NEVER: &[&str] = &[
    ".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker/config.json", ".netrc", ".npmrc", ".pypirc", ".git-credentials", ".config/gh", ".config/gcloud", ".password-store",
    ".claude/.credentials.json", ".codex/auth.json", ".gemini/oauth_creds.json", ".local/share/keyrings",
    "Library/Keychains", "Library/Cookies", "Library/Mail", "Library/Messages", "Library/Safari", "Library/Application Support/com.apple.TCC", "Library/Containers/com.apple.Safari",
    "Library/Application Support/Google/Chrome", "Library/Application Support/Microsoft Edge", "Library/Application Support/BraveSoftware", "Library/Application Support/Firefox", "Library/Application Support/Arc",
    "Library/Application Support/1Password", "Library/Group Containers/2BUA8C4S2C.com.1password", "Library/Application Support/Bitwarden",
    "AppData/Local/Google/Chrome/User Data", "AppData/Local/Microsoft/Edge/User Data", "AppData/Roaming/Mozilla/Firefox", "AppData/Local/Microsoft/Credentials", "AppData/Roaming/Microsoft/Credentials", "AppData/Roaming/Microsoft/Protect",
];
/// 设置里夹着密钥，在哪个文件夹里都一样：只有 `files.read` 写了 `mask` 才读得到，`atlas-work` 先盖住密钥再给。原文和整个写回去都不行。
const MASKED: &[&str] = &[".claude.json", ".claude/settings.json", ".claude/settings.local.json", ".codex/config.toml", ".cursor/mcp.json", ".grok/config.toml", ".mcp.json"];
/// 哪个文件夹里都可能有的。
const NEVER_NAMED: &[&str] = &["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"];

fn home() -> PathBuf {
    let home = std::env::home_dir().unwrap_or_default();
    home.canonicalize().unwrap_or(home)
}
/// 清单里写的文件夹在哪。只收 `~`、`~/…` 和完整路径，不收 `..` 和通配符。
pub fn folder(written: &str) -> Option<PathBuf> {
    let path = match written.strip_prefix('~') {
        Some("") => home(),
        Some(rest) => home().join(rest.strip_prefix('/').filter(|rest| !rest.is_empty())?),
        None => PathBuf::from(written),
    };
    // `..` 看原来写的：Windows 上拼起来时 `..` 已经被算掉了，看不出来
    // Windows 上 `/etc` 这样的不算完整路径，但清单两边共用，写了不算错，只是那边没有
    let plain = (path.is_absolute() || written.starts_with('/')) && path != Path::new("/") && !written.contains(['*', '?']) && Path::new(written).components().all(|part| !matches!(part, Component::ParentDir | Component::CurDir));
    plain.then_some(path)
}
/// 真实的位置，跟着替身走到底；还没有的，看最近的那层文件夹。断了的替身和带 `..` 的不算。
pub fn real(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return None;
    }
    let (mut at, mut rest) = (path, vec![]);
    loop {
        if at.symlink_metadata().is_ok() {
            return Some(rest.iter().rev().fold(at.canonicalize().ok()?, |all, part| all.join(part)));
        }
        rest.push(at.file_name()?);
        at = at.parent()?;
    }
}
/// 工具写的 `~/…` 换成完整的。
pub fn full(path: &str) -> PathBuf {
    path.strip_prefix("~/").map_or_else(|| if path == "~" { home() } else { path.into() }, |rest| home().join(rest))
}

/// 名字比的时候不分大小写：Mac 和 Windows 的文件名都不分。
fn within(path: &Path, root: &Path) -> bool {
    lower(path).starts_with(lower(root))
}
fn lower(path: &Path) -> PathBuf {
    path.to_string_lossy().to_lowercase().into()
}
/// 夹着密钥的设置文件。放在别处、用替身连过来的也算。
pub fn masked(path: &Path) -> bool {
    let (path, home) = (lower(path), home());
    MASKED.iter().any(|one| path.ends_with(one) || real(&home.join(one)).is_some_and(|real| lower(&real) == path))
}
/// 里面放着不给的东西，例如 `~/.claude` 整个：抄走、搬走、整个翻一遍，就等于读到了。
pub fn holds(path: &Path, own: &Path) -> bool {
    let home = home();
    within(own, path) || NEVER.iter().chain(MASKED).map(|one| home.join(one)).any(|one| within(&one, path) && one.symlink_metadata().is_ok())
}
/// 不管在哪都不翻的文件名。
pub fn never_named() -> Vec<&'static str> {
    let last = |one: &&'static str| one.rsplit('/').next().unwrap_or(one);
    NEVER_NAMED.iter().copied().chain(NEVER.iter().chain(MASKED).filter(|one| one.ends_with(".json") || one.ends_with(".toml")).map(last)).collect()
}
/// 谁都不给的地方。`path` 是真实的位置。
pub fn never(path: &Path, own: &Path) -> bool {
    let home = home();
    let named = path.file_name().is_some_and(|name| NEVER_NAMED.iter().any(|one| name.eq_ignore_ascii_case(one)));
    named || within(path, own) || NEVER.iter().any(|one| within(path, &home.join(one)))
}

/// 清单里写了的、管读或者管写的文件夹。能写的也能读。
pub fn declared<'a>(permissions: impl Iterator<Item = &'a String>, write: bool) -> Vec<Scope> {
    let starts: &[&str] = if write { &["files.write:"] } else { &["files.read:", "files.write:"] };
    let one = |permission: &String| {
        let root = folder(starts.iter().find_map(|start| permission.strip_prefix(start))?)?;
        let own = root.parent().zip(root.file_name()).and_then(|(folder, name)| Some(real(folder)?.join(name))).unwrap_or_else(|| root.clone());
        Some(Scope { permission: permission.clone(), root: real(&root).unwrap_or(root), own })
    };
    permissions.filter_map(one).collect()
}
/// 这个路径归哪几项权限，管得越窄的越在前。
pub fn covering<'a>(all: &'a [Scope], path: &Path) -> Vec<&'a Scope> {
    let mut found: Vec<_> = all.iter().filter(|scope| within(path, &scope.root) || path == scope.own).collect();
    found.sort_by_key(|scope| std::cmp::Reverse(scope.root.components().count()));
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_folders_can_be_declared() {
        assert_eq!(folder("~"), Some(home()));
        assert_eq!(folder("~/Downloads"), Some(home().join("Downloads")));
        assert!(folder(if cfg!(windows) { "C:/Tools" } else { "/Applications" }).is_some());
        for bad in ["", "/", "Downloads", "~x", "~/", "~/../x", "~/*", "/a/../b"] {
            assert_eq!(folder(bad), None, "{bad}");
        }
    }

    #[test]
    fn some_places_are_never_given() {
        let own = home().join("Library/Application Support/dev.atlas");
        for bad in [".ssh/config", ".SSH/config", "Library/Keychains/x", "Documents/keys/id_rsa", ".codex/auth.json", "Library/Application Support/dev.atlas/tools/a"] {
            assert!(never(&home().join(bad), &own), "{bad}");
        }
        for good in ["Downloads/a.txt", ".codex/skills/a/SKILL.md", ".claude/skills/a", "Documents/id_rsa.txt"] {
            assert!(!never(&home().join(good), &own), "{good}");
        }
    }

    #[test]
    fn settings_with_keys_are_known_anywhere() {
        for yes in [".claude.json", ".CLAUDE/settings.json", "work/.mcp.json", "work/.claude/settings.local.json", ".codex/config.toml"] {
            assert!(masked(&home().join(yes)), "{yes}");
        }
        for no in [".claude/skills/a/SKILL.md", "work/settings.json", ".claude/settings.json.md", "a.claude.json"] {
            assert!(!masked(&home().join(no)), "{no}");
        }
        let own = home().join("Library/Application Support/dev.atlas");
        assert!(holds(&home().join("Library"), &own) && holds(&home(), &own) && !holds(&home().join("Library/Fonts"), &own));
        assert!(never_named().contains(&"auth.json") && never_named().contains(&".mcp.json"));
    }

    #[test]
    fn the_narrowest_scope_answers_first() {
        let all: Vec<String> = ["files.read:~", "files.write:~/Downloads", "files.read:/tmp/x", "network:a.com"].map(Into::into).into();
        let (read, write) = (declared(all.iter(), false), declared(all.iter(), true));
        let names = |all: &[Scope], path: &str| covering(all, &home().join(path)).iter().map(|one| one.permission.clone()).collect::<Vec<_>>();
        assert_eq!(names(&read, "Downloads/a"), ["files.write:~/Downloads", "files.read:~"]);
        assert_eq!(names(&read, "Downloads2/a"), ["files.read:~"]);
        assert_eq!(names(&write, "Downloads/a"), ["files.write:~/Downloads"]);
        assert!(names(&write, "Documents/a").is_empty());
    }
}
