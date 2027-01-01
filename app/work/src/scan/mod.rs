//! 量磁盘：一棵树、几处各多大、重复的和很久没动的、能清的缓存。只看名字和大小，比内容时才读。
//! 树和找到的留在这里，工具只问要看的那一层；它不要了就放掉。

mod caches;
#[cfg_attr(windows, path = "disk_win.rs")]
mod disk;
mod find;
#[cfg_attr(windows, path = "owners_win.rs")]
mod owners;
mod space;
mod tree;
mod weigh;

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Condvar, LazyLock, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::Duration,
};

use serde_json::{Value, json};

use crate::{Done, Trouble, Work};

/// 所有工具的扫描加起来，同时最多几条线在读盘。
const READERS: usize = 8;
static GATE: (Mutex<usize>, Condvar) = (Mutex::new(READERS), Condvar::new());
/// 轮到自己读盘了，读完放手。
struct Turn;
fn turn() -> Turn {
    *GATE.1.wait_while(GATE.0.lock().unwrap(), |room| *room == 0).unwrap() -= 1;
    Turn
}
impl Drop for Turn {
    fn drop(&mut self) {
        *GATE.0.lock().unwrap() += 1;
        GATE.1.notify_one();
    }
}

/// 替工具留着的。
#[derive(Clone)]
enum Kept {
    Tree(Arc<tree::Scan>),
    Found(Arc<find::Finding>),
}
/// 工具的数据文件夹（Atlas 写的，工具改不了）和它给这次扫描起的编号。别的工具问不到。
type Key = (String, String);
static KEPT: LazyLock<(Mutex<HashMap<Key, Kept>>, Condvar)> = LazyLock::new(Default::default);
fn key(data: &Value) -> Key {
    let text = |name: &str| data[name].as_str().unwrap_or_default().to_owned();
    (text("home"), text("scan"))
}
struct Holding(Key);
fn keep(data: &Value, what: Kept) -> Holding {
    KEPT.0.lock().unwrap().insert(key(data), what);
    KEPT.1.notify_all();
    Holding(key(data))
}
impl Drop for Holding {
    fn drop(&mut self) {
        KEPT.0.lock().unwrap().remove(&self.0);
    }
}
/// 程序刚重启时，问的可能比重新登记的先到，等它一下。
fn kept(data: &Value) -> Result<Kept, Trouble> {
    let key = key(data);
    let (all, _) = KEPT.1.wait_timeout_while(KEPT.0.lock().unwrap(), Duration::from_secs(1), |all| !all.contains_key(&key)).unwrap();
    all.get(&key).cloned().ok_or_else(|| Trouble("failed:restarted".into()))
}
/// 留到工具不要为止。
fn stay(work: &Work) -> Done {
    while !work.stopped() {
        thread::sleep(Duration::from_millis(250));
    }
    Ok(Value::Null)
}

/// 工具写的位置换成完整的。
fn full(path: &str, home: &Path) -> PathBuf {
    // 一段段接，Windows 上才是一样的斜杠；那边 `/` 开头的是系统盘
    let join = |base: PathBuf, rest: &str| rest.split('/').fold(base, |all, part| all.join(part));
    match path.strip_prefix("~/") {
        Some(rest) => join(home.into(), rest),
        None if path == "~" => home.into(),
        None if cfg!(windows) && path.starts_with('/') => join(disk::root("/".into()), path.trim_start_matches('/')),
        None => path.into(),
    }
}
fn paths(data: &Value) -> Vec<PathBuf> {
    data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).map(PathBuf::from).collect()
}

/// 几条线一起做，做好的攒一小会儿再一起说，免得一下来几百条：`{some, steps}`。最后一批不说，返回，跟着回答一起给。
fn batches<T: Sync>(all: &[T], lines: usize, work: &Work, one: impl Fn(&T) -> Option<Value> + Sync) -> Value {
    let (next, going, ready) = (AtomicUsize::new(0), AtomicUsize::new(lines), Mutex::new((vec![], 0)));
    let main = thread::current();
    let take = || {
        let (some, steps): (Vec<Value>, u32) = std::mem::take(&mut *ready.lock().unwrap());
        (steps > 0).then(|| json!({ "some": some, "steps": steps }))
    };
    /// 出错了也要说一声做完了，不然外面一直等。
    struct Leaving<'a>(&'a AtomicUsize, &'a thread::Thread);
    impl Drop for Leaving<'_> {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::Release);
            self.1.unpark();
        }
    }
    thread::scope(|scope| {
        for _ in 0..lines {
            scope.spawn(|| {
                let _leaving = Leaving(&going, &main);
                disk::leave_the_cloud_alone();
                while !work.stopped() && let Some(this) = all.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let done = one(this);
                    let mut ready = ready.lock().unwrap();
                    ready.0.extend(done);
                    ready.1 += 1;
                }
            });
        }
        while going.load(Ordering::Acquire) > 0 {
            thread::park_timeout(Duration::from_millis(150));
            if going.load(Ordering::Acquire) > 0 && let Some(some) = take() {
                work.say(some);
            }
        }
    });
    take().unwrap_or_else(|| json!({ "some": [], "steps": 0 }))
}

const MINE: &[&str] = &["files.scan", "files.inside", "files.enough", "files.same", "files.large", "files.tidy", "files.weigh", "files.space", "caches.look", "caches.clear"];
pub fn mine(name: &str) -> bool {
    MINE.contains(&name)
}
/// 一直留着的，和马上能答的：不占“同时最多几件”的名额。读盘另有 `turn` 管着。
pub fn waits(name: &str) -> bool {
    ["files.scan", "files.same", "files.large", "files.inside", "files.enough"].contains(&name)
}

pub fn run(name: &str, data: &Value, work: &Work) -> Done {
    // 只管这条线：别的工具读文件时，该下载的还是要下载
    disk::leave_the_cloud_alone();
    match name {
        "files.scan" => tree::scan(data, work),
        "files.inside" => match kept(data)? {
            Kept::Tree(scan) => scan.show(data),
            Kept::Found(_) => Err(Trouble("failed:scan".into())),
        },
        // 不找了，找到的留着
        "files.enough" => {
            match kept(data)? {
                Kept::Tree(scan) => scan.stop(),
                Kept::Found(finding) => finding.stop(),
            }
            Ok(Value::Null)
        }
        "files.same" => find::find(data, work, true),
        "files.large" => find::find(data, work, false),
        // 只移扫描里看到的。哪些地方谁都不给，Atlas 已经看过一遍
        "files.tidy" => {
            let bin = |path: &Path| tool::files::trash(path).map(|_| ()).map_err(Trouble::from);
            Ok(match kept(data)? {
                Kept::Tree(scan) => scan.tidy(&paths(data), work, &bin),
                Kept::Found(finding) => finding.tidy(&paths(data), work, &bin),
            }.into())
        }
        "files.weigh" => weigh::weigh(data, work),
        "files.space" => space::space(data),
        "caches.look" => caches::look(work),
        "caches.clear" => caches::clear(data, work),
        _ => Err(Trouble(format!("unknown:{name}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn a_tree_is_kept_until_it_is_not_wanted_and_only_for_its_tool() {
        let (_keep, base) = scratch("scan-kept");
        std::fs::create_dir(base.join("里")).unwrap();
        std::fs::write(base.join("里/大"), vec![1; 2_000_000]).unwrap();
        let work = idle();
        let data = json!({ "home": "/甲", "scan": "1", "path": base });
        let (going, mine) = (work.clone(), data.clone());
        let line = thread::spawn(move || run("files.scan", &mine, &going));
        // 问得比登记早也行
        let mut ask = data.clone();
        ask["path"] = json!(base.join("里"));
        let mut seen = run("files.inside", &ask, &idle()).ok();
        for _ in 0..100 {
            if seen.as_ref().is_some_and(|seen| !seen["rows"].as_array().unwrap().is_empty()) {
                break;
            }
            thread::sleep(Duration::from_millis(10));
            seen = run("files.inside", &ask, &idle()).ok();
        }
        assert_eq!(seen.unwrap()["rows"][0]["name"], "大");
        ask["home"] = json!("/乙");
        assert_eq!(run("files.inside", &ask, &idle()).unwrap_err().0, "failed:restarted");
        work.stop();
        line.join().unwrap().unwrap();
        assert!(!KEPT.0.lock().unwrap().contains_key(&key(&data)));
    }
    #[test]
    fn no_more_than_a_few_read_at_once() {
        let (now, most) = (AtomicUsize::new(0), AtomicUsize::new(0));
        thread::scope(|scope| for _ in 0..40 {
            scope.spawn(|| {
                let _turn = turn();
                most.fetch_max(now.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                thread::sleep(Duration::from_millis(3));
                now.fetch_sub(1, Ordering::SeqCst);
            });
        });
        assert!(most.load(Ordering::SeqCst) <= READERS);
    }
}
