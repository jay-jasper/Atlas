//! 让工具做一项能力，等它的结果。不管是外面的 AI、“连着做”还是“AI 对话”叫的，都走这里。
//! 做的时候不算用户在用这个工具：弹窗、问权限、问 AI 都不行，见 `calls.rs`。

use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Mutex, MutexGuard, atomic::{AtomicU64, Ordering}},
    time::Duration,
};

use serde_json::{Map, Value, json};

use super::{calls::Reply, emit, runner};

/// 一项最多做多久。
const LONGEST: Duration = Duration::from_secs(60);
/// 小窗弹出来以前，等工具说清楚“是哪一件”的时间。
const LABEL: Duration = Duration::from_secs(3);
/// 用户的“连着做”。不是工具，由界面一步一步做，可能中间要等。
pub const CHAINS: &str = "chains";
const CHAIN_LONGEST: Duration = Duration::from_secs(15 * 60);
/// 返回的最多多大。
pub const MOST_BYTES: usize = 256 * 1024;

struct Run {
    tool: String,
    /// 只在这一次里给它的文件。
    files: Vec<PathBuf>,
    /// 用户还没给、这次因此没做成的权限。
    missing: Option<String>,
    reply: Reply,
}
static RUNS: Mutex<BTreeMap<u64, Run>> = Mutex::new(BTreeMap::new());
fn runs() -> MutexGuard<'static, BTreeMap<u64, Run>> {
    RUNS.lock().unwrap_or_else(|e| e.into_inner())
}

/// 叫工具做。参数已经照清单查过。返回这一次的编号，取消用。
pub fn start(tool: &str, ability: &str, input: Map<String, Value>, files: Vec<PathBuf>, reply: Reply) -> u64 {
    begin(tool, ability, input, files, false, if tool == CHAINS { CHAIN_LONGEST } else { LONGEST }, reply)
}
/// 问工具：这几个参数说的是什么。答一句给用户看的，说不出就是空的。
pub fn label(tool: &str, ability: &str, input: Map<String, Value>, reply: Reply) -> u64 {
    begin(tool, ability, input, vec![], true, LABEL, reply)
}
fn begin(tool: &str, ability: &str, input: Map<String, Value>, files: Vec<PathBuf>, label: bool, longest: Duration, reply: Reply) -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    runs().insert(id, Run { tool: tool.to_owned(), files, missing: None, reply });
    let what = json!({ "id": id, "ability": ability, "input": input, "label": label });
    if tool == CHAINS {
        emit("", "chainRun", what);
    } else {
        emit(tool, "serving", Value::Null);
        runner::send(tool.to_owned(), "ability".into(), what);
    }
    runner::later(longest, move |_| finish(id, Err("The tool took too long and was given up on.".into())));
    id
}

fn finish(id: u64, done: Result<Value, String>) {
    // 先放开锁再答：答的那边可能马上又叫一项
    let run = runs().remove(&id);
    if let Some(run) = run {
        (run.reply)(done);
    }
}

/// 工具说做完了：`{id, value}` 或者 `{id, failed}`。别的工具的编号不认。
pub fn done(tool: &str, data: &Value) -> Result<Value, String> {
    let id = data["id"].as_u64().unwrap_or_default();
    let Some(missing) = runs().get(&id).filter(|run| run.tool == tool).map(|run| run.missing.clone()) else { return Ok(json!(false)) };
    let result = match (data["failed"].as_str(), missing) {
        (Some(_), Some(permission)) => Err(format!("The user hasn't allowed this tool to use \"{permission}\" yet. Ask them to open Atlas, go to Tools, pick this tool and allow it under Permissions.")),
        (Some(why), None) => Err(why.chars().take(2000).collect()),
        (None, _) if data["value"].to_string().len() > MOST_BYTES => Err("The result is too large. Ask for less at a time.".into()),
        (None, _) => Ok(data["value"].clone()),
    };
    finish(id, result);
    Ok(json!(true))
}

/// 不要了。工具可能已经做了一半，告诉它停下。
pub fn cancel(id: u64) {
    if let Some(run) = runs().remove(&id) {
        if run.tool == CHAINS {
            emit("", "chainStop", json!({ "id": id }));
        } else {
            runner::send(run.tool, "abilityStop".into(), json!({ "id": id }));
        }
    }
}

/// 正在替别人做事。
pub fn serving(tool: &str) -> bool {
    runs().values().any(|run| run.tool == tool)
}
/// 这会儿单独给它的文件。做完就没了。
pub fn files(tool: &str) -> Vec<PathBuf> {
    runs().values().filter(|run| run.tool == tool).flat_map(|run| run.files.clone()).collect()
}
/// 没给的权限，做能力时不弹窗问，记下来告诉叫它的那边。
pub fn lacks(tool: &str, permission: &str) {
    runs().values_mut().filter(|run| run.tool == tool).for_each(|run| run.missing = Some(permission.to_owned()));
}
/// 工具停了，或者没起来。
pub fn forget(tool: &str) {
    let gone: Vec<_> = runs().extract_if(.., |_, run| run.tool == tool).collect();
    gone.into_iter().for_each(|(_, run)| (run.reply)(Err("The tool stopped before it finished.".into())));
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::{Receiver, channel};

    use super::*;

    fn begin(tool: &str, files: Vec<PathBuf>) -> (u64, Receiver<Result<Value, String>>) {
        let (to, from) = channel();
        (start(tool, "x", Map::new(), files, Box::new(move |done| _ = to.send(done))), from)
    }

    #[test]
    fn files_are_given_for_one_run_only() {
        let (id, from) = begin("run.files", vec!["/a".into()]);
        assert_eq!((files("run.files"), files("run.other")), (vec![PathBuf::from("/a")], vec![]));
        assert_eq!(done("run.other", &json!({ "id": id, "value": 1 })), Ok(json!(false)), "别的工具不能替它答");
        assert!(serving("run.files"));
        done("run.files", &json!({ "id": id, "value": 1 })).unwrap();
        assert_eq!(from.try_recv().unwrap(), Ok(json!(1)));
        assert!(files("run.files").is_empty() && !serving("run.files"));
    }

    #[test]
    fn says_why_it_did_not_work() {
        let (id, from) = begin("run.lacks", vec![]);
        lacks("run.lacks", "calendar.read");
        done("run.lacks", &json!({ "id": id, "failed": "denied" })).unwrap();
        assert!(from.try_recv().unwrap().unwrap_err().contains("calendar.read"));
        let (id, from) = begin("run.big", vec![]);
        done("run.big", &json!({ "id": id, "value": "a".repeat(MOST_BYTES) })).unwrap();
        assert!(from.try_recv().unwrap().unwrap_err().contains("too large"));
        let (_, from) = begin("run.stop", vec![]);
        forget("run.stop");
        assert!(from.try_recv().unwrap().is_err());
    }
}
