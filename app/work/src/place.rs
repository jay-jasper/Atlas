//! 路径有没有绕出 Atlas 说的几个文件夹。Atlas 那边已经比过一次；从那时到打开，中间可能有人换成了替身，所以再比一次。

use std::{collections::HashSet, path::{Component, Path, PathBuf}};

use serde_json::Value;

use crate::Trouble;

/// 真实的位置。还没有的文件，看它最近的那层文件夹在哪。
pub fn real(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return None;
    }
    let mut rest = vec![];
    let mut at = path;
    loop {
        // 替身断了的，`canonicalize` 失败，但它自己在：不能当成“还没有的文件”
        if at.symlink_metadata().is_ok() {
            let base = at.canonicalize().ok()?;
            return Some(rest.iter().rev().fold(base, |all, part| all.join(part)));
        }
        rest.push(at.file_name()?);
        at = at.parent()?;
    }
}

pub fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_default()
}

/// 允许的几个文件夹，已经是真实的位置。
pub struct Roots(HashSet<PathBuf>);
impl Roots {
    pub fn of(data: &Value) -> Self {
        Self(data["roots"].as_array().into_iter().flatten().filter_map(Value::as_str).map(PathBuf::from).collect())
    }
    /// 用户一次能交来几千个文件，所以往上找，不一个个比。
    fn hold(&self, path: &Path) -> bool {
        path.ancestors().any(|one| self.0.contains(one))
    }
    /// 跟着替身走到底，用来读和写里面的内容。
    pub fn whole(&self, path: &str) -> Result<PathBuf, Trouble> {
        let found = real(Path::new(path)).filter(|path| self.hold(path));
        found.ok_or_else(|| Trouble(format!("denied:{path}")))
    }
    /// 只看它放在哪，不跟最后那个替身：移走、删掉一个替身，动的是替身自己。
    pub fn own(&self, path: &str) -> Result<PathBuf, Trouble> {
        let path = Path::new(path);
        let (Some(folder), Some(name)) = (path.parent(), path.file_name()) else { return Err(Trouble(format!("denied:{}", path.display()))) };
        Ok(self.whole(&folder.to_string_lossy())?.join(name))
    }
    /// 同上，正好就是允许的那一个也行：用户只交来这个文件，没交来它在的文件夹。
    pub fn itself(&self, path: &str) -> Result<PathBuf, Trouble> {
        let path = Path::new(path);
        let place = path.parent().zip(path.file_name()).and_then(|(folder, name)| Some(real(folder)?.join(name)));
        place.filter(|place| self.hold(place)).ok_or_else(|| Trouble(format!("denied:{}", path.display())))
    }
}

#[cfg(all(test, unix))]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn nothing_climbs_out() {
        let place = tool::Scratch::new("work-place");
        let base = place.0.canonicalize().unwrap();
        let mine = base.join("mine");
        std::fs::create_dir_all(mine.join("deep")).unwrap();
        std::fs::write(base.join("secret"), "x").unwrap();
        for (link, to) in [("out", base.join("secret")), ("up", base.clone()), ("broken", base.join("nope"))] {
            std::os::unix::fs::symlink(to, mine.join(link)).unwrap();
        }
        let roots = Roots::of(&json!({ "roots": [mine] }));
        let at = |rest: &str| format!("{}/{rest}", mine.display());
        assert!(roots.whole(&at("deep/new.txt")).is_ok() && roots.whole(&at("a/b/c")).is_ok());
        for bad in [at("../secret"), at("out"), at("up/secret"), at("up/new"), at("broken"), "secret".into(), format!("{}-other/x", mine.display())] {
            assert!(roots.whole(&bad).is_err(), "{bad}");
        }
        // 替身自己能移能删，它指着的动不了
        assert_eq!(roots.own(&at("out")).unwrap(), mine.join("out"));
        assert!(roots.own(&at("up/secret")).is_err());
        // 只交来一个：它自己行，旁边的不行
        let one = Roots::of(&json!({ "roots": [mine.join("deep")] }));
        assert_eq!(one.itself(&at("deep")).unwrap(), mine.join("deep"));
        assert!(one.own(&at("deep")).is_err() && one.itself(&at("out")).is_err() && one.itself(&at("up/mine/deeper")).is_err() && one.itself(&at("deep/../out")).is_err());
    }
}
