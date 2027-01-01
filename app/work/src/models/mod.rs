//! 本地模型：听写、抠图、翻译。Mac 用苹果自带的，Windows 没有，用这里的。
//! 这一层不分系统，Mac 上也能拿真模型测；和 Windows 打交道的在 `win/hear.rs`、`win/screen/captions.rs`、`win/cutout.rs`、`win/translate.rs`。
//! 运行库和模型用户点了才下载，见 `packs.rs`、`fetch.rs`；没下载的人不多占地方。
#![cfg_attr(not(windows), allow(dead_code))]

pub mod cutout;
pub mod fetch;
pub mod hear;
pub mod live;
pub mod packs;
pub mod sound;
pub mod translate;

use std::{
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

use ort::{
    environment::Environment,
    ep::CPU,
    logging::LogLevel,
    session::{Session, builder::AutoDevicePolicy},
};
use serde_json::Value;

use crate::Trouble;

/// 模型放在哪：Atlas 的共用文件夹，由 Atlas 说，工具写的不算。
pub fn home(data: &Value) -> Result<PathBuf, Trouble> {
    data["models"].as_str().filter(|path| !path.is_empty()).map(PathBuf::from).ok_or_else(|| Trouble("failed:models".into()))
}

/// 运行库只能载一次，载了就一直在。用到才载：没下载过的人，程序照样打得开。
static ENGINE: Mutex<Option<Environment>> = Mutex::new(None);
fn engine(home: &Path) -> Result<Environment, Trouble> {
    let mut engine = ENGINE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(ready) = &*engine {
        return Ok(ready.clone());
    }
    let file = &packs::RUNTIME.files[0];
    let path = fetch::place(home, &packs::RUNTIME).ok_or_else(|| Trouble("gone:model".into()))?.join(file.name());
    // 它是要运行的，每次载以前都再核对一遍
    if fetch::sum(&path)? != file.sha {
        _ = std::fs::remove_file(&path);
        return Err(Trouble("gone:model".into()));
    }
    // 微软自己发的 1.32 在 Mac 上默认把用了什么报回去，测试时关掉。Windows 的这一份里没有联网的那段，下面再把系统的记录也关掉
    #[cfg(not(windows))]
    // SAFETY: 只有测试走到这里，没有别的线在改环境变量
    unsafe { std::env::set_var("ORT_DISABLE_TELEMETRY", "1") };
    // 少了微软的 VC++ 运行库就载不进来
    let made = ort::init_from(&path).map_err(|_| Trouble("unsupported:vcruntime".into()))?.with_name("atlas").with_telemetry(false).build().map_err(broken)?;
    made.set_log_level(LogLevel::Fatal);
    Ok(engine.insert(made).clone())
}
/// 模型跑不起来。原话是英文的一长串，用户看不懂，也可能带着路径。
fn broken<T>(_: ort::Error<T>) -> Trouble {
    Trouble("failed:model".into())
}

/// 最多用一半的核，再多也不超过 `most`：小模型分给太多核反而慢。
fn threads(most: usize) -> usize {
    (thread::available_parallelism().map_or(2, usize::from) / 2).clamp(1, most)
}
/// 打开一个模型。等活的时候不空转，用过的内存不攒着。
fn open(home: &Path, file: &Path, most: usize) -> Result<Session, Trouble> {
    let engine = engine(home)?;
    let make = || -> ort::Result<Session> {
        Session::builder(&engine)?
            // 不写的话它会自己挑显卡、CoreML，开得很慢，结果也不一定一样
            .with_auto_device(AutoDevicePolicy::PreferCPU)?
            .with_execution_providers([CPU::default().with_arena_allocator(false).build()])?
            .with_intra_threads(threads(most))?
            .with_inter_threads(1)?
            .with_intra_op_spinning(false)?
            .with_log_level(LogLevel::Fatal)?
            .commit_from_file(file)
    };
    make().map_err(broken)
}

/// 用完先留一会儿，接着用就不用重开；过了 `keep` 没人用就放掉，不让几百 MB 一直占着。一次只给一个用。
pub struct Shelf<T: 'static> {
    keep: Duration,
    inside: Mutex<Inside<T>>,
}
struct Inside<T> {
    /// 叫什么、上次什么时候用的。
    one: Option<(String, T, Instant)>,
    /// 已经有一条线在等着放它了。
    watched: bool,
}
impl<T: Send + 'static> Shelf<T> {
    pub const fn new(keep: Duration) -> Self {
        Self { keep, inside: Mutex::new(Inside { one: None, watched: false }) }
    }
    fn inside(&self) -> MutexGuard<'_, Inside<T>> {
        self.inside.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// `name` 和上次不一样就换一个。
    pub fn with<R>(&'static self, name: &str, open: impl FnOnce() -> Result<T, Trouble>, using: impl FnOnce(&mut T) -> Result<R, Trouble>) -> Result<R, Trouble> {
        let mut inside = self.inside();
        // 拿出来用：中间崩了就丢掉，不会留下一个坏的
        let mut one = match inside.one.take() {
            Some((old, one, _)) if old == name => one,
            old => {
                drop(old); // 先放掉旧的再开新的，不同时占两份
                open()?
            }
        };
        let done = using(&mut one);
        inside.one = Some((name.into(), one, Instant::now()));
        if !std::mem::replace(&mut inside.watched, true) {
            thread::spawn(|| self.watch());
        }
        done
    }
    fn watch(&self) {
        let mut wait = self.keep;
        loop {
            thread::sleep(wait);
            let mut inside = self.inside();
            // 中间又用过，就从那时起再等
            match inside.one.as_ref().map(|(.., at)| self.keep.saturating_sub(at.elapsed())) {
                Some(left) if !left.is_zero() => wait = left,
                _ => {
                    (inside.one, inside.watched) = (None, false);
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// 真模型放在 `ATLAS_MODELS`。没写就说清楚，不悄悄算通过。
    pub fn real() -> PathBuf {
        PathBuf::from(std::env::var("ATLAS_MODELS").expect("先设 ATLAS_MODELS，再跑 `downloads_the_real_ones`"))
    }
    /// 这个程序现在占多少内存，和最多占过多少，MB。
    #[cfg(not(windows))]
    pub fn memory() -> (u64, u64) {
        let out = std::process::Command::new("/bin/ps").args(["-o", "rss=", "-p", &std::process::id().to_string()]).output().unwrap();
        // SAFETY: 往自己的变量里写
        let most = unsafe {
            let mut about: libc::rusage = std::mem::zeroed();
            libc::getrusage(libc::RUSAGE_SELF, &mut about);
            about.ru_maxrss as u64 >> 20
        };
        (String::from_utf8_lossy(&out.stdout).trim().parse::<u64>().unwrap_or(0) >> 10, most)
    }

    #[cfg(windows)]
    pub fn memory() -> (u64, u64) {
        (0, 0)
    }

    /// 从写着的地址真的下一遍，约 400 MB。
    #[test]
    #[ignore = "要联网"]
    fn downloads_the_real_ones() {
        let home = real();
        let began = Instant::now();
        println!("要下 {} MB", fetch::left(&home, packs::ALL) / 1_000_000);
        fetch::fetch(&home, packs::ALL, &crate::tests::idle(), &mut |_| ()).unwrap();
        println!("用了 {:.0?}", began.elapsed());
        assert_eq!(fetch::left(&home, packs::ALL), 0);
        engine(&home).unwrap();
    }

    #[test]
    fn lets_go_when_nobody_uses_it() {
        static ONE: Shelf<u32> = Shelf::new(Duration::from_millis(100));
        let count = |name: &str, fresh: u32| ONE.with(name, || Ok(fresh), |n| { *n += 1; Ok(*n) });
        assert_eq!((count("a", 0), count("a", 50)), (Ok(1), Ok(2)), "接着用同一个");
        assert_eq!(count("b", 10), Ok(11));
        thread::sleep(Duration::from_millis(400));
        assert!(ONE.inside().one.is_none());
        assert!(ONE.with("c", || Err(Trouble("x".into())), |_| Ok(())).is_err());
    }

    #[test]
    fn says_so_when_nothing_is_there() {
        let (_keep, home) = crate::tests::scratch("models-none");
        assert!(super::home(&serde_json::json!({ "models": "" })).is_err());
        assert!(threads(4) <= 4 && threads(1) == 1);
        // 别的测试可能已经载过了
        if ENGINE.lock().unwrap().is_none() {
            assert_eq!(engine(&home).err(), Some(Trouble("gone:model".into())));
        }
    }
}
