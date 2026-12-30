//! 磁盘占用：八个线程一起扫，边扫边说，一层层点进去看。找重复和旧文件的在 `find.rs`。

#[cfg_attr(windows, path = "disk_win.rs")]
mod disk;
mod find;

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    process::exit,
    sync::{Arc, Condvar, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use tool::{Problem, Result, files::trash, listen, reveal, tell};

/// 一个文件夹里直接有的东西。
#[derive(Default)]
pub struct Inside {
    folders: Vec<String>,
    /// 一个个记的大文件。
    big: Vec<(String, u64)>,
    /// 小的合成一项，几百万个文件也不占多少内存。
    small: u64,
    count: u64,
    /// 有几个名字的文件：编号、大文件才有的名字、大小。
    shared: Vec<(u64, Option<String>, u64)>,
    /// 没有权限读。
    blocked: bool,
}
impl Inside {
    fn add(&mut self, name: String, size: u64, twin: Option<u64>) {
        self.count += 1;
        let big = size >= 1_000_000;
        match twin {
            Some(id) => self.shared.push((id, big.then_some(name), size)),
            None if big => self.big.push((name, size)),
            None => self.small += size,
        }
    }
}

struct Node {
    name: String,
    /// 上一层在 `nodes` 里的位置，最上面的指着自己。
    up: usize,
    folder: bool,
    size: u64,
    small: u64,
    kids: Vec<usize>,
}
#[derive(Default)]
struct Tree {
    nodes: Vec<Node>,
    line: Vec<(usize, PathBuf)>,
    busy: usize,
    blocked: usize,
    files: u64,
    done: bool,
    stopped: bool,
    /// 同一个文件有几个名字，只算一次。
    twins: HashSet<u64>,
}
impl Tree {
    fn add(&mut self, name: String, up: usize, folder: bool, size: u64) -> usize {
        self.nodes.push(Node { name, up, folder, size, small: 0, kids: vec![] });
        self.nodes.len() - 1
    }
    fn path(&self, at: usize) -> PathBuf {
        let node = &self.nodes[at];
        if node.up == at { PathBuf::from(&node.name) } else { self.path(node.up).join(&node.name) }
    }
    /// 从这里往上，每一层都改。
    fn grow(&mut self, mut at: usize, change: impl Fn(&mut u64)) {
        loop {
            let node = &mut self.nodes[at];
            change(&mut node.size);
            if node.up == at {
                return;
            }
            at = node.up;
        }
    }
    fn fill(&mut self, at: usize, path: &Path, inside: Inside) {
        let (mut size, mut small) = (inside.small, inside.small);
        let mut kids: Vec<usize> = inside.folders.into_iter().map(|name| {
            let to = path.join(&name);
            let kid = self.add(name, at, true, 0);
            if !self.stopped {
                self.line.push((kid, to));
            }
            kid
        }).collect();
        for (id, name, bytes) in inside.shared {
            if self.twins.insert(id) {
                size += bytes;
                match name {
                    Some(name) => kids.push(self.add(name, at, false, bytes)),
                    None => small += bytes,
                }
            }
        }
        for (name, bytes) in inside.big {
            size += bytes;
            kids.push(self.add(name, at, false, bytes));
        }
        (self.nodes[at].small, self.nodes[at].kids) = (small, kids);
        self.files += inside.count;
        self.blocked += usize::from(inside.blocked);
        self.grow(at, |sum| *sum += size);
    }
    /// 拿掉一个，上面每一层都少这么多。
    fn cut(&mut self, here: usize, name: &str) {
        let Some(at) = self.nodes[here].kids.iter().position(|kid| self.nodes[*kid].name == name) else { return };
        let gone = self.nodes[here].kids.remove(at);
        let size = self.nodes[gone].size;
        // 里面还在扫的不再往上加
        self.nodes[gone].up = gone;
        self.grow(here, |sum| *sum -= size);
    }
    fn show(&self, here: usize) -> Value {
        let node = &self.nodes[here];
        let mut kids: Vec<&Node> = node.kids.iter().map(|kid| &self.nodes[*kid]).collect();
        kids.sort_by_key(|kid| std::cmp::Reverse(kid.size));
        let rows: Vec<Value> = kids.iter().take(400).map(|one| json!({ "name": one.name, "size": one.size, "folder": one.folder })).collect();
        json!({ "path": self.path(here).to_string_lossy(), "size": node.size, "small": node.small, "rows": rows, "files": self.files, "done": self.done, "blocked": self.blocked, "top": here == 0 })
    }
}
struct Scan {
    tree: Mutex<Tree>,
    more: Condvar,
}
impl Scan {
    fn new(path: &str) -> Arc<Self> {
        let root = disk::root(path);
        let mut tree = Tree::default();
        tree.add(root.to_string_lossy().into_owned(), 0, true, 0);
        tree.line.push((0, root.clone()));
        let scan = Arc::new(Self { tree: Mutex::new(tree), more: Condvar::new() });
        let around = Arc::new(disk::Around::new(&root));
        for _ in 0..8 {
            let (scan, around) = (scan.clone(), around.clone());
            thread::spawn(move || scan.work(&around));
        }
        scan
    }
    fn tree(&self) -> MutexGuard<'_, Tree> {
        self.tree.lock().unwrap()
    }
    fn stop(&self) {
        let mut tree = self.tree();
        tree.stopped = true;
        tree.line.clear();
        self.more.notify_all();
    }
    fn work(&self, around: &disk::Around) {
        let mut tree = self.tree();
        loop {
            while tree.line.is_empty() && tree.busy > 0 && !tree.stopped {
                tree = self.more.wait(tree).unwrap();
            }
            let Some((at, path)) = tree.line.pop() else {
                tree.done = true;
                return self.more.notify_all();
            };
            tree.busy += 1;
            drop(tree);
            let inside = around.read(&path);
            tree = self.tree();
            tree.fill(at, &path, inside);
            tree.busy -= 1;
            self.more.notify_all();
        }
    }
}

/// 界面正在看的。
#[derive(Default)]
struct Look {
    scan: Option<Arc<Scan>>,
    here: usize,
    /// 扫完以后说过最后一遍了。
    last: bool,
}
impl Look {
    fn show(&self) {
        if let Some(scan) = &self.scan {
            let said = scan.tree().show(self.here);
            tell(&said);
        }
    }
    fn hear(&mut self, d: &Value) -> Result<()> {
        if let Some(path) = d["scan"].as_str() {
            if let Some(old) = &self.scan {
                old.stop();
            }
            *self = Self { scan: Some(Scan::new(path)), here: 0, last: false };
            tell(&json!({ "disk": disk::space(&disk::root(path)) }));
            self.show();
        }
        let Some(scan) = self.scan.clone() else { return Ok(()) };
        if let Some(name) = d["into"].as_str() {
            let tree = scan.tree();
            let to = tree.nodes[self.here].kids.iter().copied().find(|kid| tree.nodes[*kid].folder && tree.nodes[*kid].name == name);
            drop(tree);
            if let Some(to) = to {
                self.here = to;
                self.show();
            }
        }
        if !d["up"].is_null() && self.here != 0 {
            let up = scan.tree().nodes[self.here].up;
            self.here = up;
            self.show();
        }
        let place = |name: &str| scan.tree().path(self.here).join(name);
        if let Some(name) = d["reveal"].as_str() {
            reveal(&[place(name).to_string_lossy().into_owned()])?;
        }
        if let Some(name) = d["trash"].as_str() {
            let done = trash(&place(name));
            if done.is_ok() {
                scan.tree().cut(self.here, name);
                tell(&json!({ "trashed": name }));
            }
            self.show();
            done?;
        }
        Ok(())
    }
}
fn main() {
    disk::leave_the_cloud_alone();
    let args: Vec<String> = std::env::args().skip(1).collect();
    // 自检和比快慢用
    if let [word, path, ..] = &args[..] && word == "check" {
        let start = Instant::now();
        let scan = Scan::new(path);
        let tree = scan.more.wait_while(scan.tree(), |tree| !tree.done).unwrap();
        tell(&json!({ "size": tree.nodes[0].size, "files": tree.files, "blocked": tree.blocked, "seconds": start.elapsed().as_secs_f64() }));
        exit(0)
    }
    if args.first().is_some_and(|word| word == "find") {
        return find::stay();
    }
    let look = Arc::new(Mutex::new(Look::default()));
    let seen = look.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(400));
        let mut look = seen.lock().unwrap();
        let Some(done) = look.scan.as_ref().map(|scan| scan.tree().done) else { continue };
        if !look.last {
            look.last = done;
            look.show();
        }
    });
    listen(|d| {
        if !d["privacy"].is_null() {
            disk::allow();
        }
        if let Err(Problem(text)) = look.lock().unwrap().hear(&d) {
            tell(&json!({ "problem": text }));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tool::Scratch;

    fn finished(path: &Path) -> Arc<Scan> {
        let scan = Scan::new(path.to_str().unwrap());
        drop(scan.more.wait_while(scan.tree(), |tree| !tree.done).unwrap());
        scan
    }
    #[test]
    fn counts_each_file_once() {
        let place = Scratch::new("diskuse");
        let deep = place.0.join("外/里");
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("大"), vec![1; 3_000_000]).unwrap();
        fs::hard_link(deep.join("大"), place.0.join("也是大")).unwrap();
        fs::write(place.0.join("小"), vec![1; 5000]).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&deep, place.0.join("指过去的")).unwrap();
        let scan = finished(&place.0);
        let mut tree = scan.tree();
        let top = tree.show(0);
        let size = top["size"].as_u64().unwrap();
        assert!((3_005_000..3_100_000).contains(&size), "{size}");
        assert!(top["done"] == true && top["top"] == true && top["files"].as_u64().unwrap() >= 3);
        assert_eq!(top["path"].as_str().unwrap(), place.0.to_str().unwrap());
        let folder = tree.nodes[0].kids.iter().copied().find(|kid| tree.nodes[*kid].name == "外").unwrap();
        assert_eq!(tree.path(folder), place.0.join("外"));
        let gone = tree.nodes[folder].size;
        tree.cut(0, "外");
        assert_eq!(tree.nodes[0].size, size - gone);
        tree.grow(folder, |sum| *sum += 1);
        assert_eq!(tree.nodes[0].size, size - gone, "移走的不再往上加");
    }
    #[cfg(unix)]
    #[test]
    fn says_what_it_cannot_read() {
        use std::os::unix::fs::PermissionsExt;
        let place = Scratch::new("diskuse-blocked");
        let shut = place.0.join("不让看");
        fs::create_dir(&shut).unwrap();
        fs::set_permissions(&shut, fs::Permissions::from_mode(0)).unwrap();
        let blocked = finished(&place.0).tree().blocked;
        fs::set_permissions(&shut, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(blocked, 1);
    }
}
