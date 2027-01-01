//! 一棵树：几条线一起扫，边扫边能问。工具一次只拿一层，几百万个文件也不进它的内存。
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use super::{Kept, READERS, disk, full, keep, stay, turn};
use crate::{Done, Trouble, Work, place};

/// 多大才一个个记。小的合成一项，几百万个文件也不占多少内存。
const BIG: u64 = 1_000_000;
/// 一层最多给几个。
const ROWS: usize = 400;

/// 一个文件夹里直接有的东西。
#[derive(Default)]
struct Inside {
    folders: Vec<(String, PathBuf)>,
    big: Vec<(String, u64)>,
    small: u64,
    count: u64,
    /// 有几个名字的文件：编号、大文件才有的名字、大小。
    shared: Vec<(u64, Option<String>, u64)>,
    blocked: bool,
}
fn read(path: &Path, around: &disk::Around) -> Inside {
    let mut inside = Inside::default();
    let _turn = turn();
    let done = disk::each(path, |one| {
        let name = || one.name.to_string_lossy().into_owned();
        if one.folder {
            if !one.cloud && !around.skips(path, &one) {
                inside.folders.push((name(), path.join(one.name)));
            }
            return;
        }
        inside.count += 1;
        let big = one.disk >= BIG;
        match one.twin {
            Some(id) => inside.shared.push((id, big.then(name), one.disk)),
            None if big => inside.big.push((name(), one.disk)),
            None => inside.small += one.disk,
        }
    });
    inside.blocked = done.is_err_and(|error| error.kind() == std::io::ErrorKind::PermissionDenied);
    inside
}

/// 名字都接在 `Tree::names` 里，里面的几个挨着放：一个节点只有 40 字节，放掉时也一整块还给系统。
struct Node {
    name: u32,
    long: u16,
    folder: bool,
    /// 移走了。
    gone: bool,
    /// 上一层，最上面的指着自己。
    up: u32,
    kids: u32,
    count: u32,
    size: u64,
    small: u64,
}
#[derive(Default)]
struct Tree {
    nodes: Vec<Node>,
    names: String,
    line: Vec<(u32, PathBuf)>,
    busy: usize,
    /// 几条线闲着等活。
    idle: usize,
    blocked: usize,
    files: u64,
    done: bool,
    stopped: bool,
    /// 同一个文件有几个名字，只算一次。
    twins: HashSet<u64>,
}
impl Tree {
    fn add(&mut self, name: &str, up: u32, folder: bool, size: u64) -> u32 {
        let (at, long) = (self.names.len() as u32, name.len() as u16);
        self.names.push_str(name);
        self.nodes.push(Node { name: at, long, folder, gone: false, up, kids: 0, count: 0, size, small: 0 });
        self.nodes.len() as u32 - 1
    }
    fn node(&self, at: u32) -> &Node {
        &self.nodes[at as usize]
    }
    fn name(&self, node: &Node) -> &str {
        &self.names[node.name as usize..][..node.long as usize]
    }
    fn kids(&self, at: u32) -> impl Iterator<Item = (u32, &Node)> {
        let node = self.node(at);
        (node.kids..node.kids + node.count).map(|kid| (kid, self.node(kid))).filter(|(_, kid)| !kid.gone)
    }
    fn path(&self, at: u32) -> PathBuf {
        let node = self.node(at);
        if node.up == at { PathBuf::from(self.name(node)) } else { self.path(node.up).join(self.name(node)) }
    }
    /// 这个位置是哪一个；没扫到、移走了的没有。
    fn find(&self, path: &Path) -> Option<u32> {
        let rest = path.strip_prefix(self.name(self.node(0))).ok()?;
        rest.components().try_fold(0, |at, part| {
            let name = part.as_os_str().to_str()?;
            self.kids(at).find(|(_, kid)| self.name(kid) == name).map(|(kid, _)| kid)
        })
    }
    /// 从这里往上，每一层都改。移走了的里面还在扫，就只算到它为止。
    fn grow(&mut self, mut at: u32, change: impl Fn(&mut u64)) {
        loop {
            let node = &mut self.nodes[at as usize];
            change(&mut node.size);
            if node.gone || node.up == at {
                return;
            }
            at = node.up;
        }
    }
    fn fill(&mut self, at: u32, inside: Inside) {
        let first = self.nodes.len() as u32;
        let (mut size, mut small) = (inside.small, inside.small);
        for (name, path) in inside.folders {
            let kid = self.add(&name, at, true, 0);
            if !self.stopped {
                self.line.push((kid, path));
            }
        }
        for (id, name, bytes) in inside.shared {
            if self.twins.insert(id) {
                size += bytes;
                match name {
                    Some(name) => _ = self.add(&name, at, false, bytes),
                    None => small += bytes,
                }
            }
        }
        for (name, bytes) in inside.big {
            size += bytes;
            self.add(&name, at, false, bytes);
        }
        let count = self.nodes.len() as u32 - first;
        let node = &mut self.nodes[at as usize];
        (node.small, node.kids, node.count) = (small, first, count);
        self.files += inside.count;
        self.blocked += usize::from(inside.blocked);
        self.grow(at, |sum| *sum += size);
    }
    /// 拿掉一个，上面每一层都少这么多。
    fn cut(&mut self, at: u32) {
        let (size, up) = (self.node(at).size, self.node(at).up);
        self.nodes[at as usize].gone = true;
        self.grow(up, |sum| *sum -= size);
    }
    fn row(&self, node: &Node) -> Value {
        json!({ "name": self.name(node), "size": node.size, "folder": node.folder })
    }
    fn show(&self, at: u32) -> Value {
        let node = self.node(at);
        let mut kids: Vec<&Node> = self.kids(at).map(|(_, kid)| kid).collect();
        kids.sort_by_key(|kid| std::cmp::Reverse(kid.size));
        let rows: Vec<Value> = kids.iter().take(ROWS).map(|kid| self.row(kid)).collect();
        json!({ "path": self.path(at).to_string_lossy(), "size": node.size, "small": node.small, "rows": rows, "up": (at != 0).then(|| self.path(node.up).to_string_lossy().into_owned()) })
    }
    /// 这个文件夹里最大的几个文件，不管在第几层。
    fn largest(&self, inside: u32, most: usize) -> Vec<Value> {
        let within = |mut at: u32| loop {
            let node = self.node(at);
            if node.gone { return false }
            if at == inside { return true }
            if node.up == at { return false }
            at = node.up;
        };
        let mut all: Vec<u32> = (0..self.nodes.len() as u32).filter(|at| !self.node(*at).folder).collect();
        all.sort_unstable_by_key(|at| std::cmp::Reverse(self.node(*at).size));
        all.into_iter().filter(|at| within(*at)).take(most).map(|at| json!({ "path": self.path(at).to_string_lossy(), "size": self.node(at).size })).collect()
    }
    fn state(&self) -> Value {
        json!({ "files": self.files, "size": self.node(0).size, "blocked": self.blocked, "done": self.done, "stopped": self.stopped })
    }
}

pub struct Scan {
    tree: Mutex<Tree>,
    more: Condvar,
    end: Condvar,
}
impl Scan {
    fn new(root: PathBuf) -> Arc<Self> {
        let mut tree = Tree::default();
        tree.add(&root.to_string_lossy(), 0, true, 0);
        let around = Arc::new(disk::Around::new(&root));
        tree.line.push((0, root));
        let scan = Arc::new(Self { tree: Mutex::new(tree), more: Condvar::new(), end: Condvar::new() });
        for _ in 0..READERS {
            let (scan, around) = (scan.clone(), around.clone());
            thread::spawn(move || scan.work(&around));
        }
        scan
    }
    fn tree(&self) -> MutexGuard<'_, Tree> {
        self.tree.lock().unwrap()
    }
    pub fn stop(&self) {
        let mut tree = self.tree();
        if !tree.done {
            tree.stopped = true;
            tree.line.clear();
            self.more.notify_all();
        }
    }
    fn work(&self, around: &disk::Around) {
        disk::leave_the_cloud_alone();
        let mut tree = self.tree();
        loop {
            while tree.line.is_empty() && tree.busy > 0 && !tree.stopped {
                tree.idle += 1;
                tree = self.more.wait(tree).unwrap();
                tree.idle -= 1;
            }
            let Some((at, path)) = tree.line.pop() else {
                tree.done = true;
                self.end.notify_all();
                return self.more.notify_all();
            };
            tree.busy += 1;
            drop(tree);
            let inside = read(&path, around);
            tree = self.tree();
            tree.fill(at, inside);
            tree.busy -= 1;
            // 自己接着做一件，剩下几件就叫醒几个，不一起抢
            for _ in 0..tree.line.len().saturating_sub(1).min(tree.idle) {
                self.more.notify_one();
            }
        }
    }
    /// 工具要看的那一层，或者 `largest` 个最大的文件。
    pub fn show(&self, data: &Value) -> Done {
        let tree = self.tree();
        let at = match data["path"].as_str() {
            Some(path) => tree.find(&disk::root(full(path, &place::home()))).filter(|at| tree.node(*at).folder).ok_or_else(|| Trouble(format!("gone:{path}")))?,
            None => 0,
        };
        Ok(match data["largest"].as_u64() {
            Some(most) => json!(tree.largest(at, most.min(1000) as usize)),
            None => tree.show(at),
        })
    }
    /// 移走几个扫到的，返回移走了哪个、哪个没动、为什么。移一个先说一个：中途断了，工具也知道是哪几个。
    pub fn tidy(&self, wanted: &[PathBuf], work: &Work, bin: &dyn Fn(&Path) -> Result<(), Trouble>) -> Vec<Value> {
        wanted.iter().map_while(|path| (!work.stopped()).then(|| {
            let one = match self.remove(path, bin) {
                Ok(frees) => json!({ "moved": { "path": path, "frees": frees } }),
                Err(why) => json!({ "kept": { "path": path, "why": why.0 } }),
            };
            work.say(one.clone());
            one
        })).collect()
    }
    fn remove(&self, path: &Path, bin: &dyn Fn(&Path) -> Result<(), Trouble>) -> Result<u64, Trouble> {
        let denied = || Trouble(format!("denied:files {}", path.display()));
        let folder = {
            let tree = self.tree();
            let at = tree.find(path).filter(|at| *at != 0).ok_or_else(denied)?;
            tree.node(at).folder
        };
        let now = path.symlink_metadata().map_err(|_| Trouble(format!("gone:{}", path.display())))?;
        if now.is_dir() != folder {
            return Err(Trouble("failed:touched".into()));
        }
        // 扫完以后，上面哪一层被换成了替身
        #[cfg(unix)]
        if path.parent().is_none_or(|up| up.canonicalize().ok().as_deref() != Some(up)) {
            return Err(denied());
        }
        bin(path)?;
        let mut tree = self.tree();
        let at = tree.find(path).ok_or_else(denied)?;
        let size = tree.node(at).size;
        tree.cut(at);
        Ok(size)
    }
}

/// 扫一遍，扫完留着，直到工具不要。能力程序重启以后会从头再来一次，`began` 就是说这个。
pub fn scan(data: &Value, work: &Work) -> Done {
    let path = data["path"].as_str().unwrap_or("/");
    let root = disk::real(&disk::root(full(path, &place::home()))).map_err(|_| Trouble(format!("gone:{path}")))?;
    if !root.is_dir() {
        return Err(Trouble("failed:notFolder".into()));
    }
    let scan = Scan::new(root);
    /// 出了错也要让几条线停下。
    struct Going(Arc<Scan>);
    impl Drop for Going {
        fn drop(&mut self) {
            self.0.stop();
        }
    }
    let going = Going(scan.clone());
    let _kept = keep(data, Kept::Tree(scan.clone()));
    let mut said = Instant::now();
    work.say(json!({ "began": true }));
    // 第一次说得早一点，小文件夹这时已经扫完了
    let mut wait = Duration::from_millis(60);
    let mut tree = scan.tree();
    while !tree.done {
        tree = scan.end.wait_timeout(tree, Duration::from_millis(60)).unwrap().0;
        if work.stopped() {
            return Ok(Value::Null);
        }
        if !tree.done && said.elapsed() >= wait {
            work.say(tree.state());
            (said, wait) = (Instant::now(), Duration::from_millis(400));
        }
    }
    work.say(tree.state());
    drop(tree);
    drop(scan);
    let done = stay(work);
    drop(going);
    done
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    #[cfg(unix)]
    use crate::tests::idle;
    use crate::tests::scratch;

    fn finished(path: &Path) -> Arc<Scan> {
        let scan = Scan::new(path.into());
        drop(scan.end.wait_while(scan.tree(), |tree| !tree.done).unwrap());
        scan
    }
    #[test]
    fn counts_each_file_once() {
        let (_keep, base) = scratch("scan-tree");
        let deep = base.join("外/里");
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("大"), vec![1; 3_000_000]).unwrap();
        fs::hard_link(deep.join("大"), base.join("也是大")).unwrap();
        fs::write(base.join("小"), vec![1; 5000]).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&deep, base.join("指过去的")).unwrap();
        let scan = finished(&base);
        let mut tree = scan.tree();
        let (top, state) = (tree.show(0), tree.state());
        let size = top["size"].as_u64().unwrap();
        assert!((3_005_000..3_100_000).contains(&size), "{size}");
        assert!(state["done"] == true && top["up"].is_null() && state["files"].as_u64().unwrap() >= 3);
        assert_eq!(top["path"].as_str().unwrap(), base.to_str().unwrap());
        assert_eq!(tree.largest(0, 9).len(), 1);
        let folder = tree.find(&base.join("外")).unwrap();
        assert_eq!(tree.path(folder), base.join("外"));
        assert_eq!(tree.show(folder)["up"].as_str(), base.to_str());
        assert!(tree.find(&base.join("外/没有")).is_none() && tree.find(Path::new("/别处")).is_none());
        let gone = tree.node(folder).size;
        tree.cut(folder);
        assert_eq!(tree.node(0).size, size - gone);
        tree.grow(folder, |sum| *sum += 1);
        assert_eq!(tree.node(0).size, size - gone, "移走的不再往上加");
        assert!(tree.find(&base.join("外/里")).is_none());
    }
    #[cfg(unix)]
    #[test]
    fn says_what_it_cannot_read() {
        use std::os::unix::fs::PermissionsExt;
        let (_keep, base) = scratch("scan-blocked");
        let shut = base.join("不让看");
        fs::create_dir(&shut).unwrap();
        fs::set_permissions(&shut, fs::Permissions::from_mode(0)).unwrap();
        let blocked = finished(&base).tree().blocked;
        fs::set_permissions(&shut, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(blocked, 1);
    }
    #[cfg(unix)]
    #[test]
    fn moves_only_what_it_saw() {
        let (_keep, base) = scratch("scan-tidy");
        let (root, bin, other) = (base.join("找"), base.join("假废纸篓"), base.join("别处"));
        for folder in [&root.join("里"), &bin, &other] {
            fs::create_dir_all(folder).unwrap();
        }
        for file in [root.join("大"), root.join("里/大"), other.join("大")] {
            fs::write(file, vec![1; 2_000_000]).unwrap();
        }
        let scan = finished(&root);
        let to = |path: &Path| fs::rename(path, bin.join(path.file_name().unwrap())).map_err(Trouble::from);
        for bad in [root.clone(), other.join("大"), root.join("../别处/大"), root.join("没有"), "大".into()] {
            assert!(scan.remove(&bad, &to).unwrap_err().0.starts_with("denied:files"), "{}", bad.display());
        }
        assert!(scan.remove(&root.join("大"), &to).unwrap() >= 2_000_000);
        // 扫完以后换成了替身：里面的动不了，它自己也不是当时那个了
        fs::rename(root.join("里"), base.join("里")).unwrap();
        std::os::unix::fs::symlink(&other, root.join("里")).unwrap();
        assert!(scan.remove(&root.join("里/大"), &to).is_err() && scan.remove(&root.join("里"), &to).is_err());
        assert!(other.join("大").exists());
        assert!(scan.tidy(&[root.join("大")], &idle(), &to)[0]["kept"]["why"].as_str().unwrap().starts_with("denied:"), "移走过的不再认");
    }
    #[test]
    fn stops_when_told() {
        let (_keep, base) = scratch("scan-stop");
        for n in 0..200 {
            fs::create_dir_all(base.join(format!("{n}/里"))).unwrap();
        }
        let scan = Scan::new(base.clone());
        scan.stop();
        assert!(scan.end.wait_timeout_while(scan.tree(), Duration::from_secs(5), |tree| !tree.done).unwrap().0.done);
    }
}
