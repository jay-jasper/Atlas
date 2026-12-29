//! 应用市场的总表 `index.json`：有哪些工具，每个最近几个版本在哪下载，哪些被封禁。
//! 总表由 `atlas-plugins` 仓库的机器人生成，下载由界面那边做，这里只管判断。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::{
    manifest::{API, CATEGORIES, Look, MAX_PICTURES, Text, is_id},
    package::platform,
    permissions::level,
    store::{Installed, Source},
};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Index {
    /// 什么时候生成的，毫秒。
    #[serde(default)]
    pub time: i64,
    #[serde(default)]
    pub tools: Vec<Listed>,
    #[serde(default)]
    pub blocked: Vec<Block>,
    /// 官方挑的几组常用工具。空的用 Atlas 自己带的那几组。
    #[serde(default)]
    pub picks: Vec<Pick>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pick {
    pub title: Text,
    #[serde(default)]
    pub note: Text,
    #[serde(default)]
    pub symbol: String,
    pub tools: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    pub id: String,
    pub name: Text,
    #[serde(default)]
    pub summary: Text,
    #[serde(default)]
    pub about: Text,
    /// 第一条命令的图标，`data:image/svg+xml;base64,…`。
    #[serde(default)]
    pub icon: Option<String>,
    /// 工具自己的彩色图标，`data:image/…;base64,…`。
    #[serde(default)]
    pub logo: Option<String>,
    /// 截图，在作者仓库里的地址。
    #[serde(default)]
    pub pictures: Vec<String>,
    #[serde(default)]
    pub looks: Vec<Look>,
    /// 见 `Manifest::has`。
    #[serde(default)]
    pub has: Vec<String>,
    /// 有哪些命令，装之前先给人看。
    #[serde(default)]
    pub commands: Vec<Listing>,
    pub category: String,
    #[serde(default)]
    pub color: Option<String>,
    /// `主人/仓库`。
    pub repo: String,
    #[serde(default)]
    pub official: bool,
    /// 什么时候收录的，毫秒。旧版本会删，所以单独记。
    #[serde(default)]
    pub added: i64,
    /// 从新到旧。
    #[serde(default)]
    pub versions: Vec<Release>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Listing {
    pub title: Text,
    /// 建议的快捷键。
    #[serde(default)]
    pub hotkey: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub version: String,
    pub atlas_api: String,
    #[serde(default)]
    pub background: bool,
    #[serde(default)]
    pub permissions: BTreeMap<String, Text>,
    /// 有没有自带的本地程序。
    #[serde(default)]
    pub program: bool,
    /// 哪个系统下载哪个包：`any`、`macos`、`macos-aarch64`……
    pub files: BTreeMap<String, Asset>,
    #[serde(default)]
    pub published: i64,
    /// 作者写的这一版改了什么。
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Asset {
    pub url: String,
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
}

/// 封禁的工具：写了的都要对上。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Block {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    pub reason: Text,
}

/// 版本号从大到小比，读不懂的算最小。
pub fn order(version: &str) -> [u32; 3] {
    let mut parts = version.split('.').map(|part| part.parse().unwrap_or(0));
    std::array::from_fn(|_| parts.next().unwrap_or(0))
}

impl Release {
    /// 这台电脑该下载哪个包。
    pub fn asset(&self) -> Option<&Asset> {
        [platform().as_str(), std::env::consts::OS, "any"].iter().find_map(|name| self.files.get(*name))
    }

    /// 哪几个系统有包；`any` 是都行，不列。
    pub fn platforms(&self) -> Vec<&str> {
        let mut all: Vec<_> = self.files.keys().filter_map(|name| name.split('-').next()).filter(|name| *name != "any").collect();
        all.dedup();
        all
    }

    /// 这个 Atlas 能不能运行它。
    fn fits(&self) -> bool {
        let api = order(&self.atlas_api);
        api[0] == API.0 && api[1] <= API.1 && self.permissions.keys().all(|name| level(name).is_some())
    }
}

impl Index {
    pub fn read(text: &str) -> Result<Index, String> {
        let mut index: Index = serde_json::from_str(text).map_err(|e| e.to_string())?;
        // 一条写坏了，不影响别的
        index.tools.retain(|tool| is_id(&tool.id) && CATEGORIES.contains(&tool.category.as_str()));
        // `atlas.` 开头的只能是官方的
        index.tools.retain(|tool| tool.official == tool.id.starts_with("atlas."));
        for tool in &mut index.tools {
            tool.icon = tool.icon.take().filter(|icon| icon.starts_with("data:image/svg+xml;base64,") && icon.len() < 40_000);
            let drawn = |logo: &String| ["svg+xml", "png"].iter().any(|kind| logo.starts_with(&format!("data:image/{kind};base64,"))) && logo.len() < 90_000;
            tool.logo = tool.logo.take().filter(drawn);
            // 只从作者自己的仓库里拿图
            let own = format!("https://raw.githubusercontent.com/{}/", tool.repo);
            tool.pictures.retain(|url| url.starts_with(&own));
            tool.pictures.truncate(MAX_PICTURES);
        }
        Ok(index)
    }

    pub fn get(&self, id: &str) -> Option<&Listed> {
        self.tools.iter().find(|tool| tool.id == id)
    }

    /// 为什么封禁了；没封是 `None`。
    pub fn blocked(&self, id: &str, version: &str, repo: Option<&str>, sha256: Option<&str>) -> Option<&Text> {
        let same = |wanted: &Option<String>, have: Option<&str>| wanted.as_deref().is_none_or(|w| have.is_some_and(|h| h.eq_ignore_ascii_case(w)));
        let empty = |b: &Block| b.id.is_none() && b.repo.is_none() && b.sha256.is_none();
        let hit = |b: &&Block| !empty(b) && same(&b.id, Some(id)) && same(&b.version, Some(version)) && same(&b.repo, repo) && same(&b.sha256, sha256);
        self.blocked.iter().find(hit).map(|b| &b.reason)
    }

    /// 能装的最新一版，跳过封禁的。
    pub fn best(&self, id: &str) -> Option<&Release> {
        let tool = self.get(id)?;
        let open = |r: &&Release| {
            r.fits() && r.asset().is_some_and(|asset| self.blocked(id, &r.version, Some(&tool.repo), Some(&asset.sha256)).is_none())
        };
        tool.versions.iter().filter(open).max_by_key(|r| order(&r.version))
    }

    /// 装着的这个有没有新版。
    pub fn update(&self, id: &str, tool: &Installed) -> Option<&Release> {
        if !matches!(tool.source, Source::Official | Source::Listed) {
            return None;
        }
        let now = &tool.manifest.as_ref()?.version;
        self.best(id).filter(|r| order(&r.version) > order(now) && tool.skipped.as_ref() != Some(&r.version))
    }
}

/// 新版多要了什么：没同意过的权限，或者新增的本地程序。
pub fn extra(tool: &Installed, release: &Release) -> Vec<String> {
    let before = tool.manifest.as_ref();
    let known = |name: &str| before.is_some_and(|m| m.permissions.contains_key(name));
    let mut more: Vec<String> = release.permissions.keys().filter(|name| !known(name)).cloned().collect();
    if release.program && !known("program") && !more.iter().any(|m| m == "program") {
        more.push("program".into());
    }
    more
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn index() -> Index {
        let file = |hash: &str| json!({ "any": { "url": "https://example.com/a", "sha256": hash } });
        let text = json!({
            "time": 1, "tools": [
                { "id": "alice.window-tool", "name": "窗口", "category": "desktop", "repo": "alice/tool", "versions": [
                    { "version": "1.10.0", "atlasApi": "1.0", "files": file("a"), "permissions": { "windows.control": "移动", "clipboard.read": "读" } },
                    { "version": "1.9.0", "atlasApi": "1.0", "files": file("b") },
                    { "version": "3.0.0", "atlasApi": "99.0", "files": file("c") },
                    { "version": "2.0.0", "atlasApi": "1.0", "files": { "plan9": { "url": "https://example.com/p", "sha256": "d" } } }
                ] },
                { "id": "atlas.fake", "name": "冒充官方", "category": "desktop", "repo": "evil/tool" }
            ],
            "blocked": [{ "id": "alice.bad", "reason": "坏" }, { "sha256": "ff", "reason": "这一份坏" }, { "reason": "空的不算" }]
        });
        Index::read(&text.to_string()).unwrap()
    }

    #[test]
    fn picks_the_newest_that_runs_here() {
        assert_eq!(index().best("alice.window-tool").unwrap().version, "1.10.0");
    }

    #[test]
    fn a_blocked_version_is_passed_over() {
        let mut index = index();
        index.blocked.push(Block { id: Some("alice.window-tool".into()), version: Some("1.10.0".into()), ..Block::default() });
        assert_eq!(index.best("alice.window-tool").unwrap().version, "1.9.0");
    }

    #[test]
    fn pictures_come_from_its_own_repository() {
        let text = json!({ "time": 1, "tools": [{
            "id": "alice.a", "name": "a", "category": "desktop", "repo": "alice/a", "logo": "https://track.example/x.png",
            "pictures": ["https://raw.githubusercontent.com/alice/a/v1/1.png", "https://raw.githubusercontent.com/bob/a/v1/1.png", "https://track.example/2.png"],
        }] });
        let index = Index::read(&text.to_string()).unwrap();
        let tool = index.get("alice.a").unwrap();
        assert_eq!(tool.pictures, ["https://raw.githubusercontent.com/alice/a/v1/1.png"]);
        assert_eq!(tool.logo, None);
    }

    #[test]
    fn only_official_tools_may_be_called_atlas() {
        assert!(index().get("atlas.fake").is_none());
    }

    #[test]
    fn blocks_match_by_id_or_by_fingerprint() {
        let index = index();
        let reason = |id, hash| index.blocked(id, "1.0.0", None, hash).map(|t| t.pick(&["zh".into()]));
        assert_eq!(reason("alice.bad", None), Some("坏"));
        assert_eq!(reason("bob.copy", Some("FF")), Some("这一份坏"));
        assert_eq!(reason("bob.fine", None), None);
    }

    #[test]
    fn a_new_permission_needs_the_user() {
        let mut tool = Installed::unknown(std::path::Path::new("/nowhere"));
        tool.manifest = Some(super::super::manifest::parse(&super::super::manifest::tests::sample().to_string()).unwrap());
        tool.source = Source::Listed;
        let index = index();
        let next = index.update("alice.window-tool", &tool).unwrap();
        assert_eq!(extra(&tool, next), ["clipboard.read"]);
        tool.skipped = Some("1.10.0".into());
        assert!(index.update("alice.window-tool", &tool).is_none());
        tool.skipped = None;
        tool.source = Source::Folder;
        assert!(index.update("alice.window-tool", &tool).is_none()); // 本地的不自动更新
    }
}
