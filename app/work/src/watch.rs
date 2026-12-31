//! 监视文件夹。系统说有变化就告诉工具，0.3 秒内的合成一次。

use std::{
    collections::BTreeSet,
    path::PathBuf,
    sync::mpsc::{RecvTimeoutError, channel},
    time::{Duration, Instant},
};

use notify::{EventKind, RecursiveMode, Watcher};
use serde_json::{Value, json};

use crate::{Done, Trouble, Work, place::Roots};

const TOGETHER: Duration = Duration::from_millis(300);
/// 一次最多说几个，再多就只说“变了很多”，工具自己重新列。
const MOST: usize = 500;

pub fn watch(data: Value, work: &Work) -> Done {
    let roots = Roots::of(&data);
    let all: Vec<PathBuf> = data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|path| roots.whole(path)).collect::<Result<_, _>>()?;
    let deep = if data["deep"] == false { RecursiveMode::NonRecursive } else { RecursiveMode::Recursive };
    let trouble = |error: notify::Error| Trouble(format!("failed:{error}"));
    let (to, from) = channel();
    let mut watcher = notify::recommended_watcher(move |event| _ = to.send(event)).map_err(trouble)?;
    for path in &all {
        watcher.watch(path, deep).map_err(trouble)?;
    }
    let mut changed: BTreeSet<PathBuf> = BTreeSet::new();
    let mut since: Option<Instant> = None;
    while !work.stopped() {
        match from.recv_timeout(since.map_or(TOGETHER, |at| TOGETHER.saturating_sub(at.elapsed()))) {
            Ok(Ok(event)) if !matches!(event.kind, EventKind::Access(_)) => {
                since.get_or_insert_with(Instant::now);
                changed.extend(event.paths);
            }
            Ok(_) => {}
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if since.is_some_and(|at| at.elapsed() >= TOGETHER) {
            since = None;
            let paths = std::mem::take(&mut changed);
            work.say(if paths.len() > MOST { json!({ "many": true, "paths": [] }) } else { json!({ "many": false, "paths": paths }) });
        }
    }
    Ok(Value::Null)
}
