//! 几处地方各多大，最近什么时候动过，里面最大的是哪几个。只看大小和时间，不读内容。
use std::{
    collections::HashSet,
    io,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::Deserialize;
use serde_json::{Value, json};

use super::{batches, caches, disk, full, owners::Owners, turn};
use crate::{Done, Work, place};

/// 这台电脑上从哪量起。
pub struct Ground {
    pub home: PathBuf,
    /// 有“完全磁盘访问”。没有时去看别的应用的容器，系统会弹窗，就不去看。
    pub whole: bool,
}
impl Ground {
    pub fn here() -> Self {
        let home = place::home();
        // Windows 上 `canonicalize` 给的 `\\?\` 开头的位置，回收站不认，也不好给人看
        let home = if cfg!(windows) { home } else { home.canonicalize().unwrap_or(home) };
        // 只试着打开，不读内容
        let whole = !cfg!(target_os = "macos") || std::fs::File::open(home.join("Library/Application Support/com.apple.TCC/TCC.db")).is_ok();
        Self { home, whole }
    }
    /// 去看就会弹窗的地方。
    pub fn shut(&self, path: &Path) -> bool {
        const SHUT: [&str; 6] = ["Containers", "Group Containers", "Daemon Containers", "Calendars", "Reminders", "Application Support/AddressBook"];
        !self.whole && path.strip_prefix(&self.home).is_ok_and(|rest| rest.strip_prefix("Library").is_ok_and(|rest| SHUT.iter().any(|one| rest.starts_with(one))))
    }
}

#[derive(Default)]
pub struct Weight {
    pub size: u64,
    /// 不管别的项算没算过，它自己一共多大。几项共用的文件算给谁要看谁先量到，和以前比只能用这个。
    pub own: u64,
    /// 里面最近一次改动，1970 年起的秒。
    pub changed: i64,
    /// 有几处不让看，大小只会更大。
    pub shut: u32,
    pub parts: Vec<(PathBuf, u64)>,
}
/// 几个名字指着同一份的，只算一次。pnpm 装的包都是这样。
pub type Seen = HashSet<u64>;

/// `skip` 里的归别人算，走到就绕开。读不到是空的，不写 0；`mine` 只在这一项里认同一份，`once` 是所有项一起认。
pub fn measure(path: &Path, skip: &HashSet<PathBuf>, once: &Mutex<Seen>, mine: &mut Seen, ground: &Ground, work: &Work) -> Option<Weight> {
    let top = disk::itself(path).filter(|_| !ground.shut(path))?;
    let mut out = Weight { changed: top.changed, ..Default::default() };
    let mut count = |out: &mut Weight, one: &disk::Item| -> u64 {
        if one.twin.is_none_or(|id| mine.insert(id)) {
            out.own += one.disk;
        }
        if one.twin.is_some_and(|id| !once.lock().unwrap().insert(id)) {
            return 0;
        }
        out.size += one.disk;
        out.changed = out.changed.max(one.changed);
        one.disk
    };
    if !top.folder {
        count(&mut out, &top);
        return Some(out);
    }
    // 直接在里面的各是一份：先列出来，再一份份走到底
    let mut line: Vec<(PathBuf, Option<usize>)> = vec![(path.into(), None)];
    while let Some((folder, part)) = line.pop() {
        if work.stopped() {
            return None;
        }
        let _turn = turn();
        let done = disk::each(&folder, |one| {
            let inside = one.folder.then(|| folder.join(one.name));
            if let Some(inside) = &inside && (one.device != top.device || one.cloud || skip.contains(inside) || ground.shut(inside)) {
                return;
            }
            let size = count(&mut out, &one);
            let part = part.unwrap_or_else(|| {
                out.parts.push((folder.join(one.name), 0));
                out.parts.len() - 1
            });
            out.parts[part].1 += size;
            if let Some(inside) = inside {
                line.push((inside, Some(part)));
            }
        });
        match done {
            Err(_) if part.is_none() => return None,
            // 刚被删掉的不算没让看
            Err(error) if error.kind() != io::ErrorKind::NotFound => out.shut += 1,
            _ => {}
        }
    }
    Some(out)
}

#[derive(Deserialize)]
struct Place {
    id: String,
    /// `cache:编号` 是 Atlas 认得的一种缓存，见 `caches.rs`。
    paths: Vec<String>,
}
/// 里面每一样各算各的，编号是 `at.` 加位置。
#[derive(Deserialize)]
struct Sweep {
    inside: String,
    #[serde(default)]
    except: Vec<String>,
    /// 只看藏起来的。
    #[serde(default)]
    hidden: bool,
}
#[derive(Deserialize)]
struct Wanted {
    #[serde(default)]
    places: Vec<Place>,
    #[serde(default)]
    sweep: Vec<Sweep>,
}
struct Spot {
    id: String,
    paths: Vec<PathBuf>,
    swept: bool,
}

/// `{places, sweep}`。先说有几处、单子是哪一份，再量好几处说几处。
pub fn weigh(data: &Value, work: &Work) -> Done {
    weigh_on(&Ground::here(), data, work, &|what| work.say(what))
}
fn weigh_on(ground: &Ground, data: &Value, work: &Work, say: &dyn Fn(Value)) -> Done {
    let wanted: Wanted = serde_json::from_value(data.clone())?;
    let mut spots: Vec<Spot> = wanted.places.iter().map(|one| Spot {
        id: one.id.clone(), swept: false,
        paths: one.paths.iter().flat_map(|path| match path.strip_prefix("cache:") {
            Some(id) => caches::places(id, &ground.home),
            None => vec![full(path, &ground.home)],
        }).filter(|path| path.is_absolute()).collect(),
    }).collect();
    let claimed: HashSet<PathBuf> = spots.iter().flat_map(|one| one.paths.iter().cloned()).collect();
    // 单子改了，剩下的那几项就不是同一回事，和以前的不能比
    let edition = spots.iter().flat_map(|one| [one.id.clone().into_bytes(), one.paths.iter().flat_map(|path| path.as_os_str().as_encoded_bytes().to_vec()).collect()]).flatten()
        .fold(0xcbf2_9ce4_8422_2325u64, |all, byte| (all ^ u64::from(byte)).wrapping_mul(0x100_0000_01b3));
    for one in &wanted.sweep {
        let folder = full(&one.inside, &ground.home);
        if ground.shut(&folder) {
            continue;
        }
        // 列不出来的就当没有
        _ = disk::each(&folder, |item| {
            let (name, path) = (item.name.to_string_lossy(), folder.join(item.name));
            if !(one.hidden && !name.starts_with('.') || one.except.contains(&name.clone().into_owned()) || claimed.contains(&path)) {
                spots.push(Spot { id: format!("at.{}", path.display()), paths: vec![path], swept: true });
            }
        });
    }
    let about = json!({ "count": spots.len(), "edition": format!("{edition:x}"), "whole": ground.whole });
    say(about.clone());
    let (once, owners) = (Mutex::new(Seen::new()), if wanted.sweep.is_empty() { Owners::default() } else { Owners::here(&ground.home) });
    // 让着用户正在做的事
    let mut last = batches(&spots, 3, work, |spot| {
        disk::be_gentle();
        one(spot, &claimed, &once, &owners, ground, work)
    });
    last["about"] = about;
    Ok(last)
}
/// 一处的结果。没有就是空的；在但看不到，写 `lost`。
fn one(spot: &Spot, claimed: &HashSet<PathBuf>, once: &Mutex<Seen>, owners: &Owners, ground: &Ground, work: &Work) -> Option<Value> {
    let mut mine = Seen::new();
    let mut total = Weight::default();
    let (mut paths, mut lost, mut shut) = (vec![], 0, 0);
    for path in &spot.paths {
        if ground.shut(path) {
            (lost, shut) = (lost + 1, shut + 1);
            continue;
        }
        if path.symlink_metadata().is_err() {
            continue;
        }
        // 里面归别人的绕开；它自己是起点，不看单子
        match measure(path, claimed, once, &mut mine, ground, work) {
            Some(found) => {
                total.size += found.size;
                total.own += found.own;
                total.changed = total.changed.max(found.changed);
                total.shut += found.shut;
                total.parts.extend(found.parts);
                paths.push(path);
            }
            None => lost += 1,
        }
    }
    if work.stopped() || paths.is_empty() && lost == 0 {
        return None;
    }
    if paths.is_empty() {
        return Some(json!({ "id": spot.id, "lost": lost, "shut": shut, "home": spot.paths.iter().any(|path| path.starts_with(&ground.home)) }));
    }
    total.parts.retain(|(_, size)| *size > 1_000_000);
    total.parts.sort_by_key(|(_, size)| std::cmp::Reverse(*size));
    total.parts.truncate(5);
    let owner = spot.swept.then(|| owners.of(&tool::name_of(&spot.paths[0]))).flatten();
    Some(json!({
        "id": spot.id, "size": total.size, "own": total.own, "shut": total.shut + lost, "changed": total.changed * 1000, "paths": paths, "owner": owner,
        "parts": total.parts.iter().map(|(path, size)| json!({ "path": path.to_string_lossy(), "size": size })).collect::<Vec<_>>(),
    }))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::{cell::RefCell, collections::HashMap, fs, os::unix::fs::{PermissionsExt, symlink}};

    use super::*;
    use crate::tests::{idle, scratch};

    fn put(path: PathBuf, size: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![7; size * 1_000_000]).unwrap();
    }
    /// 假的个人文件夹，别的地方一眼都不看。
    #[test]
    fn every_byte_goes_to_one_place() {
        let (_keep, base) = scratch("weigh");
        let home = base.join("me");
        let at = |path: &str| home.join(path);
        for (path, size) in [
            ("Library/Caches/Homebrew/a.tar", 4), ("Library/Caches/com.sample.paint/a", 2), ("Library/Developer/Xcode/DerivedData/App/a", 5), ("Library/Developer/Xcode/UserData/a", 2),
            ("Library/Application Support/Mystery/a", 7), ("Library/Application Support/Tiny/a", 1), ("Library/Containers/chat/a", 8), (".ollama/models/a", 6), (".mystery/a", 4), ("Documents/mine", 9), ("Library/pnpm/store/a", 3),
        ] {
            put(at(path), size);
        }
        fs::create_dir(at(".twin")).unwrap();
        fs::hard_link(at(".ollama/models/a"), at(".twin/a")).unwrap();
        fs::hard_link(at("Library/pnpm/store/a"), at("Library/pnpm/store/b")).unwrap();
        symlink(&home, at(".mystery/loop")).unwrap();
        let wanted = json!({
            "places": [
                { "id": "brew", "paths": ["cache:brew"] }, { "id": "caches", "paths": ["~/Library/Caches"] }, { "id": "derived", "paths": ["cache:derived"] }, { "id": "xcode", "paths": ["~/Library/Developer"] },
                { "id": "ollama", "paths": ["~/.ollama"] }, { "id": "pnpm", "paths": ["~/Library/pnpm", "~/没有"] }, { "id": "chat", "paths": ["~/Library/Containers/chat"] }, { "id": "none", "paths": ["~/也没有"] },
            ],
            "sweep": [{ "inside": "~/Library/Application Support" }, { "inside": "~", "hidden": true, "except": [".Trash"] }],
        });
        // `batches` 的话直接说出去了，测试里一处处量
        let look = |whole: bool| {
            let ground = Ground { home: home.clone(), whole };
            let said = RefCell::new(vec![]);
            weigh_on(&ground, &wanted, &idle(), &|what| said.borrow_mut().push(what)).unwrap();
            let once = Mutex::new(Seen::new());
            let list = |one: &str| Spot { id: one.into(), swept: false, paths: match one { "brew" => vec![at("Library/Caches/Homebrew")], "derived" => vec![at("Library/Developer/Xcode/DerivedData")], "caches" => vec![at("Library/Caches")], "xcode" => vec![at("Library/Developer")], "ollama" => vec![at(".ollama")], "twin" => vec![at(".twin")], "pnpm" => vec![at("Library/pnpm"), at("没有")], "chat" => vec![at("Library/Containers/chat")], "mystery" => vec![at(".mystery")], _ => vec![at("也没有")] } };
            let all: Vec<Spot> = ["brew", "derived", "caches", "xcode", "ollama", "twin", "pnpm", "chat", "mystery", "none"].map(list).into();
            let claimed = all.iter().flat_map(|one| one.paths.clone()).collect();
            let found: HashMap<String, Value> = all.iter().filter_map(|spot| Some((spot.id.clone(), one(spot, &claimed, &once, &Owners::default(), &ground, &idle())?))).collect();
            (said.into_inner(), found)
        };
        let mb = |value: &Value| value.as_u64().map(|size| size / 1_000_000);
        let (said, found) = look(true);
        // 8 处，加上“应用支持”里 2 个、个人文件夹里藏着的 2 个（.ollama 归别的项算）
        assert_eq!((said[0]["count"].clone(), said[0]["whole"].clone()), (json!(12), json!(true)));
        for (id, size) in [("brew", 4), ("caches", 2), ("derived", 5), ("xcode", 2), ("ollama", 6), ("twin", 0), ("pnpm", 3), ("chat", 8), ("mystery", 4)] {
            assert_eq!(mb(&found[id]["size"]), Some(size), "{id}");
        }
        assert!(!found.contains_key("none"), "没有的不说");
        // 几项共用一份时，各自的 `own` 都算上它，不看谁先量到
        assert_eq!((mb(&found["ollama"]["own"]), mb(&found["twin"]["own"])), (Some(6), Some(6)));
        assert!(found["caches"]["parts"][0]["path"].as_str().unwrap().ends_with("com.sample.paint"));

        // 没有权限：容器不去看；锁着的里面那层写几处没让看，整个看不了的写 `lost`
        for folder in ["Library/Caches/com.sample.paint", ".mystery"] {
            fs::set_permissions(at(folder), fs::Permissions::from_mode(0)).unwrap();
        }
        let (said, found) = look(false);
        for folder in ["Library/Caches/com.sample.paint", ".mystery"] {
            fs::set_permissions(at(folder), fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(said[0]["whole"], false);
        assert_eq!((found["chat"]["lost"].clone(), found["chat"]["shut"].clone()), (json!(1), json!(1)));
        assert_eq!((found["caches"]["shut"].clone(), found["mystery"]["lost"].clone(), found["mystery"]["home"].clone()), (json!(1), json!(1), json!(true)));
    }
}
