//! 在一个文件夹里找重复的文件、很久没动的大文件。
//! 只用一个线程，让着用户正在做的事；移走以前再核对一遍，每组至少留一份。
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use super::{Kept, disk, full, keep, stay, turn};
use crate::{Done, Trouble, Work, place::{self, Roots}};

/// 再小的重复了也腾不出什么。
const LEAST: u64 = 1_000_000;
/// 多大才算大文件。
const LARGE: u64 = 100_000_000;
/// 先比开头这么多，多数不一样的到这里就分开了。
const HEAD: usize = 16 << 10;

/// 一个文件现在的样子，变了一点就不是当时看的那个了。
#[derive(Clone, PartialEq, Debug)]
pub struct About {
    pub size: u64,
    /// 真的占了多少。
    pub disk: u64,
    pub device: u64,
    pub id: u64,
    /// 有几个名字指着它。
    pub names: u64,
    /// 内容还在云上，一读就会下载。
    pub cloud: bool,
    /// 上次修改，系统自己的单位，只用来比。
    pub stamp: i128,
    /// 上次修改，1970 年起的毫秒。
    pub changed: i64,
}
#[derive(Clone, Debug)]
struct One {
    path: PathBuf,
    about: About,
}
impl One {
    /// 还是当时看的那个，内容也还在本机。
    fn same(&self) -> bool {
        disk::about(&self.path).is_some_and(|now| now == self.about && !now.cloud)
    }
    /// 移走能腾出多少。和别的文件共用的部分腾不出来；还有别的名字的，一点也腾不出来。
    fn frees(&self) -> u64 {
        if self.about.names > 1 { 0 } else { disk::own(&self.path).unwrap_or(self.about.disk).min(self.about.disk) }
    }
    fn show(&self) -> Value {
        let frees = self.frees();
        json!({
            "path": self.path.to_string_lossy(), "size": self.about.size, "changed": self.about.changed, "frees": frees,
            "tied": self.about.names > 1, "shared": self.about.names < 2 && frees < self.about.disk / 10 * 9,
        })
    }
}

#[derive(Default, Clone)]
struct Count {
    seen: u64,
    cloud: u64,
    packages: u64,
    blocked: u64,
    /// 比到第几个字节，一共要比多少。
    read: u64,
    all: u64,
}
impl Count {
    fn show(&self) -> Value {
        json!({ "seen": self.seen, "cloud": self.cloud, "packages": self.packages, "blocked": self.blocked, "read": self.read, "all": self.all })
    }
}
/// 找到的，移走以前照着它核对。
#[derive(Default)]
struct Found {
    groups: Vec<Vec<One>>,
    large: Vec<One>,
}
/// 留着给工具问的一次查找。
#[derive(Default)]
pub struct Finding {
    found: Mutex<Found>,
    /// 不找了，找到的留着。
    enough: AtomicBool,
    /// 不接着移了。
    halt: AtomicBool,
}
impl Finding {
    pub fn stop(&self) {
        self.enough.store(true, Ordering::Relaxed);
        self.halt.store(true, Ordering::Relaxed);
    }
    pub fn tidy(&self, wanted: &[PathBuf], work: &Work, bin: &dyn Fn(&Path) -> Result<(), Trouble>) -> Vec<Value> {
        disk::be_gentle();
        self.halt.store(false, Ordering::Relaxed);
        let mut job = Job::new(work, &self.halt);
        job.tidy(wanted, &self.found, bin)
    }
}

/// `twins` 是找重复，不然找大文件。找完留着，直到工具不要。
pub fn find(data: &Value, work: &Work, twins: bool) -> Done {
    let path = data["path"].as_str().unwrap_or_default();
    // 比内容的，只能在给了权限的文件夹里
    let root = if twins { Roots::of(data).whole(path)? } else { full(path, &place::home()) };
    let root = allowed(&root)?;
    disk::be_gentle();
    let finding = Arc::new(Finding::default());
    let _kept = keep(data, Kept::Found(finding.clone()));
    work.say(json!({ "began": true }));
    let mut job = Job::new(work, &finding.enough);
    if twins { job.twins(&root, &finding.found) } else { job.large(&root, &finding.found) }
    work.say(json!({ "step": job.count.show(), "done": true, "stopped": job.stopped() }));
    stay(work)
}
/// 应用和系统放东西的地方不找，那里一样的文件各有各的用处。
fn allowed(path: &Path) -> Result<PathBuf, Trouble> {
    let path = disk::real(path).map_err(|_| Trouble(format!("gone:{}", path.display())))?;
    if !path.is_dir() {
        return Err(Trouble("failed:notFolder".into()));
    }
    if path.parent().is_none() || !disk::drive(&path) && path.ancestors().any(disk::private) || path.ancestors().any(disk::package) {
        return Err(Trouble("failed:appsPlace".into()));
    }
    Ok(path)
}

struct Job<'a> {
    work: &'a Work,
    enough: &'a AtomicBool,
    count: Count,
    said: Instant,
}
impl<'a> Job<'a> {
    fn new(work: &'a Work, enough: &'a AtomicBool) -> Self {
        Self { work, enough, count: Count::default(), said: Instant::now() }
    }
    fn stopped(&self) -> bool {
        self.work.stopped() || self.enough.load(Ordering::Relaxed)
    }
    fn step(&mut self) {
        if self.said.elapsed() > Duration::from_millis(200) {
            self.said = Instant::now();
            self.work.say(json!({ "step": self.count.show() }));
        }
    }
    /// 一个个文件夹看过去，把不小于 `least` 的交给 `each`。
    fn walk(&mut self, root: &Path, least: u64, mut each: impl FnMut(One)) {
        let device = disk::device(root);
        let mut line = vec![root.to_path_buf()];
        while let Some(folder) = line.pop() {
            let _turn = turn();
            let Ok(all) = fs::read_dir(&folder) else {
                self.count.blocked += 1;
                continue;
            };
            for item in all.flatten() {
                if self.stopped() {
                    return;
                }
                let name = item.file_name();
                let Ok(about) = item.metadata() else { continue };
                // 藏起来的是程序自己用的；node_modules 里成千上万份一样的，删一份就坏一个项目
                if name.to_string_lossy().starts_with('.') || disk::hidden(&about) || name == "node_modules" {
                    continue;
                }
                let path = item.path();
                if about.is_dir() {
                    if disk::cloudy(&about) {
                        self.count.cloud += 1;
                    } else if disk::package(&path) {
                        self.count.packages += 1;
                    } else if !disk::private(&path) && disk::device(&path) == device {
                        line.push(path);
                    }
                } else if about.is_file() {
                    self.count.seen += 1;
                    if about.len() >= least && let Some(about) = disk::about(&path) {
                        if about.cloud { self.count.cloud += 1 } else { each(One { path, about }) }
                    }
                }
                self.step();
            }
        }
    }
    /// 大小一样的几个，从头一段一段地比，不一样就分开。读不了的、比到一半变了的不要。
    fn alike(&mut self, files: Vec<One>) -> Vec<Vec<One>> {
        let size = files[0].about.size;
        let (mut line, mut done) = (vec![(files, 0)], vec![]);
        while let Some((group, at)) = line.pop() {
            // 几百个一起比也不占多少内存
            let part = if at == 0 { HEAD } else { ((64 << 20) / group.len()).clamp(HEAD, 1 << 20) }.min((size - at) as usize);
            let to = at + part as u64;
            let mut kinds: HashMap<Vec<u8>, Vec<One>> = HashMap::new();
            for one in group {
                if self.stopped() {
                    return vec![];
                }
                self.count.read += part as u64;
                match read(&one.path, at, part) {
                    Ok(bytes) => kinds.entry(bytes).or_default().push(one),
                    Err(_) => self.count.read += size - to,
                }
                self.step();
            }
            for kind in kinds.into_values() {
                if kind.len() < 2 {
                    self.count.read += size - to;
                } else if to < size {
                    line.push((kind, to));
                } else {
                    let kind: Vec<One> = kind.into_iter().filter(One::same).collect();
                    if kind.len() > 1 {
                        done.push(kind);
                    }
                }
            }
        }
        done
    }
    fn twins(&mut self, root: &Path, found: &Mutex<Found>) {
        let mut sizes: HashMap<u64, Vec<One>> = HashMap::new();
        self.walk(root, LEAST, |one| sizes.entry(one.about.size).or_default().push(one));
        let mut line: Vec<Vec<One>> = sizes.into_values().filter_map(|mut group| {
            // 几个名字指着同一份的，只算一个
            group.sort_by(|a, b| a.path.cmp(&b.path));
            let mut seen = HashSet::new();
            group.retain(|one| seen.insert((one.about.device, one.about.id)));
            (group.len() > 1).then_some(group)
        }).collect();
        // 大的先比，早点看到值得动的
        line.sort_by_key(|group| std::cmp::Reverse(group[0].about.size));
        self.count.all = line.iter().flatten().map(|one| one.about.size).sum();
        for group in line {
            for group in self.alike(group) {
                let files: Vec<Value> = group.iter().map(One::show).collect();
                let mut found = found.lock().unwrap();
                self.work.say(json!({ "group": { "id": found.groups.len(), "size": group[0].about.size, "files": files } }));
                found.groups.push(group);
            }
            if self.stopped() {
                return;
            }
        }
    }
    fn large(&mut self, root: &Path, found: &Mutex<Found>) {
        let work = self.work;
        self.walk(root, LARGE, |one| {
            let mut row = one.show();
            let (opened, added) = disk::used(&one.path);
            (row["opened"], row["added"]) = (json!(opened), json!(added));
            work.say(json!({ "large": row }));
            found.lock().unwrap().large.push(one);
        });
    }
    /// 两个文件现在是不是一模一样。
    fn equal(&mut self, a: &One, b: &One) -> bool {
        let mut at = 0;
        while at < a.about.size {
            let part = (1 << 20).min((a.about.size - at) as usize);
            if self.stopped() || !matches!((read(&a.path, at, part), read(&b.path, at, part)), (Ok(a), Ok(b)) if a == b) {
                return false;
            }
            at += part as u64;
            self.count.read += part as u64;
            self.step();
        }
        a.about.size == b.about.size
    }
    /// 把 `wanted` 里的移走，只认刚才找到的。一组里没有别的一模一样的留着，就不动。返回的和 `tree.rs` 的一样。
    fn tidy(&mut self, wanted: &[PathBuf], found: &Mutex<Found>, bin: &dyn Fn(&Path) -> Result<(), Trouble>) -> Vec<Value> {
        let mut done = vec![];
        let mut found = found.lock().unwrap();
        let picked = |one: &One| wanted.contains(&one.path);
        let Found { groups, large } = &mut *found;
        self.count.all = groups.iter().flatten().filter(|one| picked(one)).map(|one| one.about.size).sum();
        let mut one_by_one = |job: &mut Self, one: &One, why: Option<&str>| -> bool {
            if job.stopped() {
                return false;
            }
            let frees = one.frees();
            let why = why.map(str::to_owned).or_else(|| if one.same() { bin(&one.path).err().map(|trouble| trouble.0) } else { Some("failed:touched".into()) });
            let gone = why.is_none();
            let said = if let Some(why) = why { json!({ "kept": { "path": one.path.to_string_lossy(), "why": why } }) } else { json!({ "moved": { "path": one.path.to_string_lossy(), "frees": frees } }) };
            job.work.say(said.clone());
            done.push(said);
            gone
        };
        for group in groups {
            let (going, mut staying): (Vec<One>, Vec<One>) = group.drain(..).partition(|one| picked(one));
            let spare = staying.clone();
            for one in going {
                let why = if one.about.names > 1 {
                    Some("failed:tied")
                } else if !one.same() {
                    Some("failed:touched")
                } else if spare.iter().any(|other| other.same() && self.equal(&one, other) && other.same()) {
                    None
                } else {
                    Some("failed:lastCopy")
                };
                if !one_by_one(self, &one, why) {
                    staying.push(one);
                }
            }
            *group = staying;
        }
        large.retain(|one| !picked(one) || !one_by_one(self, one, None));
        done
    }
}
fn read(path: &Path, at: u64, size: usize) -> io::Result<Vec<u8>> {
    let _turn = turn();
    // 每次重新打开：几百个一起比也不会把能开的文件数用完
    let mut file = disk::open(path)?;
    file.seek(SeekFrom::Start(at))?;
    let mut bytes = vec![0; size];
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use std::{cell::RefCell, fs::File};

    use super::*;
    use crate::tests::{idle, scratch};

    fn twins(root: &Path) -> (Finding, Count) {
        let (finding, work) = (Finding::default(), idle());
        let mut job = Job::new(&work, &finding.enough);
        job.twins(root, &finding.found);
        let count = job.count.clone();
        (finding, count)
    }
    fn put(place: &Path, name: &str, fill: u8, last: u8) -> PathBuf {
        let path = place.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut bytes = vec![fill; 2_000_000];
        *bytes.last_mut().unwrap() = last;
        fs::write(&path, bytes).unwrap();
        path
    }
    fn names(group: &[One]) -> Vec<String> {
        let mut all: Vec<String> = group.iter().map(|one| tool::name_of(&one.path)).collect();
        all.sort();
        all
    }
    /// 测试里的“废纸篓”是另一个假文件夹。返回移走了哪几个。
    fn tidy(finding: &Finding, wanted: &[&PathBuf], bin: &Path) -> Vec<String> {
        fs::create_dir_all(bin).unwrap();
        let moved = RefCell::new(vec![]);
        let wanted: Vec<PathBuf> = wanted.iter().map(|path| path.to_path_buf()).collect();
        finding.tidy(&wanted, &idle(), &|path| {
            fs::rename(path, bin.join(path.file_name().unwrap()))?;
            moved.borrow_mut().push(tool::name_of(path));
            Ok(())
        });
        moved.into_inner()
    }

    #[test]
    fn finds_only_real_copies() {
        let (_keep, root) = scratch("find-twins");
        put(&root, "甲", 1, 1);
        put(&root, "里/乙", 1, 1);
        put(&root, "只差最后一个字", 1, 2);
        put(&root, "开头就不同", 3, 1);
        put(&root, ".藏着的/丙", 1, 1);
        put(&root, "node_modules/丁", 1, 1);
        put(&root, "应用.app/戊", 1, 1);
        put(&root, "图库.photoslibrary/己", 1, 1);
        fs::hard_link(root.join("甲"), root.join("甲的另一个名字")).unwrap();
        fs::write(root.join("小一"), [0; 9]).unwrap();
        fs::write(root.join("小二"), [0; 9]).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("里"), root.join("指过去的")).unwrap();
        let (finding, count) = twins(&root);
        assert_eq!((count.packages, count.read), (2, count.all), "进度正好走完");
        let found = finding.found.lock().unwrap();
        assert_eq!(found.groups.iter().map(|group| names(group)).collect::<Vec<_>>(), [["乙", "甲"]]);
        let first = found.groups[0].iter().find(|one| one.path.ends_with("甲")).unwrap().show();
        assert!(first["tied"] == true && first["frees"] == 0, "有两个名字的，移走一个腾不出空间");
    }
    #[test]
    fn never_moves_the_last_copy_or_a_changed_one() {
        let (_keep, base) = scratch("find-tidy");
        let (root, bin) = (base.join("找"), base.join("假废纸篓"));
        let [a, b, c] = ["甲", "乙", "丙"].map(|name| put(&root, name, 1, 1));
        let (finding, _) = twins(&root);
        assert_eq!(tidy(&finding, &[&a, &b, &c], &bin), [""; 0], "全勾了，一份也不动");
        assert_eq!(tidy(&finding, &[&base.join("没找到过的")], &bin), [""; 0]);
        put(&root, "乙", 1, 9);
        assert_eq!(tidy(&finding, &[&b], &bin), [""; 0], "变过的不动");
        assert_eq!(tidy(&finding, &[&a], &bin), ["甲"]);
        assert_eq!(tidy(&finding, &[&c], &bin), [""; 0], "剩下的那份已经不一样了，它就是最后一份");
        assert!(b.exists() && c.exists() && bin.join("甲").exists());
    }
    #[test]
    fn stops_at_once_and_keeps_what_it_found() {
        let (_keep, base) = scratch("find-stop");
        put(&base, "甲", 1, 1);
        put(&base, "乙", 1, 1);
        let (finding, work) = (Finding::default(), idle());
        finding.stop();
        let mut job = Job::new(&work, &finding.enough);
        job.twins(&base, &finding.found);
        assert!(job.stopped() && finding.found.lock().unwrap().groups.is_empty());
        let (finding, _) = twins(&base);
        finding.stop();
        assert_eq!(tidy(&finding, &[&base.join("甲")], &base.join("假废纸篓")), ["甲"], "停了以后还能移");
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn says_when_a_copy_shares_its_space() {
        let (_keep, base) = scratch("find-clone");
        let first = put(&base, "甲", 1, 1);
        // Mac 上标准库抄文件用的就是 APFS 克隆
        fs::copy(&first, base.join("克隆")).unwrap();
        put(&base, "真的一份", 1, 1);
        let (finding, _) = twins(&base);
        let found = finding.found.lock().unwrap();
        let of = |name: &str| found.groups[0].iter().find(|one| one.path.ends_with(name)).unwrap().show();
        assert_eq!((of("克隆")["shared"].clone(), of("甲")["shared"].clone(), of("真的一份")["shared"].clone()), (json!(true), json!(true), json!(false)));
        assert!(of("真的一份")["frees"].as_u64().unwrap() >= 2_000_000);
    }
    #[test]
    fn large_files_say_when_they_were_used() {
        let (_keep, base) = scratch("find-large");
        // 只占个大小，不真的写满
        for name in ["打开过", "没打开过"] {
            File::create(base.join(name)).unwrap().set_len(LARGE).unwrap();
        }
        put(&base, "不够大", 1, 1);
        #[cfg(target_os = "macos")]
        disk::mark_opened(&base.join("打开过"), 1_600_000_000);
        let (finding, work) = (Finding::default(), idle());
        Job::new(&work, &finding.enough).large(&base, &finding.found);
        assert_eq!(finding.found.lock().unwrap().large.len(), 2);
        assert_eq!(disk::used(&base.join("没打开过")).0, None);
        #[cfg(target_os = "macos")]
        assert_eq!(disk::used(&base.join("打开过")).0, Some(1_600_000_000_000));
    }
    #[test]
    fn refuses_places_that_belong_to_apps() {
        let (_keep, base) = scratch("find-where");
        fs::create_dir_all(base.join("画图.app/里面")).unwrap();
        assert_eq!(allowed(&base.join("画图.app/里面")).unwrap_err().0, "failed:appsPlace");
        assert!(allowed(&base.join("没有")).unwrap_err().0.starts_with("gone:"));
        #[cfg(target_os = "macos")]
        {
            for path in ["/", "/System", "/Library/Fonts", "/Applications"] {
                assert!(allowed(Path::new(path)).is_err(), "{path}");
            }
            for (path, yes) in [("/Users/me/Library/Mobile Documents/com~apple~CloudDocs/照片", true), ("/Users/me/Library/CloudStorage/网盘", true), ("/Users/me/Library/Caches", false), ("/Users/me/Library", false)] {
                assert_eq!(disk::drive(Path::new(path)), yes, "{path}");
            }
            assert!(disk::private(&std::env::home_dir().unwrap().join("Library")) && !disk::private(&std::env::home_dir().unwrap()));
        }
    }
    #[test]
    fn contents_are_compared_only_where_allowed() {
        let (_keep, base) = scratch("find-roots");
        fs::create_dir_all(base.join("给了")).unwrap();
        let data = json!({ "roots": [base.join("给了")], "path": base });
        assert!(find(&data, &idle(), true).unwrap_err().0.starts_with("denied:"));
    }
}
