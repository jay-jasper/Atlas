//! 哪家读哪些文件夹，写成一张表。加一家、加一处只加一行。
//! 依据是各家 2026-12-30 的官方文档；`Maybe` 是文档没写、但别处说会读的。

use std::path::{Path, PathBuf};

#[derive(Clone, Copy, PartialEq)]
pub enum How {
    /// 它自己的文件夹。
    Own,
    /// 几家共用的，或者为了兼容去读别家的。
    Shared,
    Maybe,
}
impl How {
    pub fn word(self) -> &'static str {
        match self { Self::Own => "own", Self::Shared => "shared", Self::Maybe => "maybe" }
    }
}
use How::{Maybe, Own, Shared};

type Row = (&'static str, bool, &'static [(&'static str, How)]);
/// 位置、是不是旧的命令文件（一个 `.md` 一条）、谁会读。用户文件夹和项目里都是这几处。
const PLACES: &[Row] = &[
    (".claude/skills", false, &[("claude", Own), ("cursor", Shared)]),
    (".claude/commands", true, &[("claude", Own)]),
    (".agents/skills", false, &[("codex", Shared), ("cursor", Shared)]),
    // Codex 的文档没列这里；Grok Build 的文档把它叫作 Codex 的文件夹，并且会读
    (".codex/skills", false, &[("codex", Maybe), ("cursor", Shared)]),
    (".cursor/skills", false, &[("cursor", Own)]),
    // 只有终端里的 Grok Build 读
    (".grok/skills", false, &[("cursor", Own)]),
];
/// 有没有装：有它的文件夹或文件就算。
pub const AGENTS: &[(&str, &[&str])] = &[("claude", &[".claude", ".claude.json"]), ("codex", &[".codex"]), ("cursor", &[".cursor", ".grok"])];

pub struct Place {
    pub path: PathBuf,
    pub commands: bool,
    pub readers: Vec<(&'static str, How)>,
    /// `user`、`synced`、`admin`、`plugin`、`project`、`extra`。
    pub scope: &'static str,
    /// 哪个项目；`extra` 是哪个配置文件夹。
    pub root: Option<PathBuf>,
    pub plugin: Option<String>,
}

/// `a/b` 拆开接上去，Windows 上才是反斜杠。
pub fn at(root: &Path, inside: &str) -> PathBuf {
    inside.split('/').fold(root.into(), |path, part| path.join(part))
}
fn rows(root: &Path, scope: &'static str) -> impl Iterator<Item = Place> {
    PLACES.iter().map(move |(inside, commands, readers)| Place { path: at(root, inside), commands: *commands, readers: readers.to_vec(), scope, root: (scope == "project").then(|| root.into()), plugin: None })
}
/// 用户自己的，加上从 claude.ai 同步来的和管理员放的。
pub fn user(home: &Path, etc: &Path) -> Vec<Place> {
    let mut all: Vec<_> = rows(home, "user").collect();
    all.push(Place { path: at(home, ".claude/skills/synced"), commands: false, readers: vec![("claude", Own), ("cursor", Shared)], scope: "synced", root: None, plugin: None });
    if cfg!(unix) {
        all.push(Place { path: at(etc, "codex/skills"), commands: false, readers: vec![("codex", Own)], scope: "admin", root: None, plugin: None });
    }
    all
}
/// 项目里的。Codex 从这里往上找到仓库的根，每一层的 `.agents/skills` 都读。
pub fn project(folder: &Path, home: &Path) -> Vec<Place> {
    let mut all: Vec<_> = rows(folder, "project").collect();
    if let Some(top) = folder.ancestors().find(|one| one.join(".git").exists()).filter(|top| !home.starts_with(top)) {
        for one in folder.ancestors().skip(1).take_while(|one| one.starts_with(top)) {
            all.push(Place { path: at(one, ".agents/skills"), commands: false, readers: vec![("codex", Shared)], scope: "project", root: Some(folder.into()), plugin: None });
        }
    }
    all
}
/// 用户另外选的配置文件夹，里面和 `~/.claude`、`~/.codex` 一样。
pub fn extra(agent: &str, folder: &Path) -> Vec<Place> {
    let place = |inside: &str, commands, how| Place { path: at(folder, inside), commands, readers: vec![(if agent == "claude" { "claude" } else { "codex" }, how)], scope: "extra", root: Some(folder.into()), plugin: None };
    if agent == "claude" { vec![place("skills", false, Own), place("commands", true, Own), place("skills/synced", false, Own)] } else { vec![place("skills", false, Maybe)] }
}
