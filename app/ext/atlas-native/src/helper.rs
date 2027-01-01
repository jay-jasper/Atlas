//! 能力程序：Atlas 自带的两个小程序，替所有工具干重活。有活才启动，闲了退出；崩了、卡住了只重启它，Atlas 和工具照常。
//!
//! 一行一个 JSON。Atlas 说 `{id, do, tool, language, data}`、`{cancel}`、`{ping}`；
//! 它答 `{id, done}`、`{id, failed}`，中途说 `{id, progress}`、`{id, say}`，问在不在时答 `{pong}`。
//! 对正在做的活再说一句是 `{tell, data}`：暂停、换设置。

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{ChildStdin, Command, Stdio},
    sync::{
        Mutex, MutexGuard,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use crate::{
    program::child::{self, Group},
    tools::calls::Reply,
};

/// 一直听的活，连着几次开着它时程序都崩了，就不再重来。
const TRIES: u8 = 2;
/// 好好跑过这么久，以前崩的不算。
const STEADY: Duration = Duration::from_secs(10 * 60);

/// 隔多久看一次、多久没活就退出、问了多久不答算卡住。测试里用短的。
#[derive(Clone, Copy)]
pub struct Pace {
    pub look: Duration,
    pub idle: Duration,
    pub answer: Duration,
}
const PACE: Pace = Pace { look: Duration::from_secs(5), idle: Duration::from_secs(5 * 60), answer: Duration::from_secs(10) };
/// 单独给一类重活开的：做完就退。电脑很忙时答得慢不算卡住，录到一半不能停掉它。
const BRIEF: Pace = Pace { look: Duration::from_secs(5), idle: Duration::ZERO, answer: Duration::from_secs(60) };

/// 中途说的话交给谁：工具、它给这件活起的编号、说了什么。
type Tell = fn(&str, &str, Value);

struct Job {
    tool: String,
    /// 工具起的编号，停下和进度用。
    own: String,
    line: Value,
    /// 做一次的有；一直听的开始以后就是空的。
    reply: Option<Reply>,
    /// 一直听的，程序重启以后要重新说一遍。
    stays: bool,
    tries: u8,
}
#[derive(Default)]
struct State {
    input: Option<ChildStdin>,
    group: Option<Group>,
    /// 第几次开的。旧的那个收尾时，不能动新的。
    round: u64,
    started: Option<Instant>,
    used: Option<Instant>,
    /// 问了还没答，从什么时候开始。
    asked: Option<Instant>,
    jobs: HashMap<u64, Job>,
}

pub struct Helper {
    command: fn() -> Result<Command, String>,
    tell: Tell,
    pace: Pace,
    state: Mutex<State>,
}

/// 工具要做的一件事。
pub struct Wanted<'a> {
    pub tool: &'a str,
    pub own: &'a str,
    pub call: &'a str,
    pub language: &'a str,
    pub data: Value,
    pub stays: bool,
}

/// 打包好的在 `Contents/Helpers`，开发时在它自己的 `target` 里。
pub fn place(name: &str, folder: &str) -> Option<PathBuf> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    let beside = if cfg!(windows) { exe.parent()?.join("nsh/assets/tools") } else { exe.parent()?.parent()?.join("Helpers") };
    let mut all = vec![beside.join(&file)];
    if cfg!(debug_assertions) {
        let here = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(folder);
        // 刚编译的那个，免得开发时一直用着旧的
        all.extend(["release", "debug"].map(|kind| here.join("target").join(kind).join(&file)).into_iter().max_by_key(|file| file.metadata().and_then(|about| about.modified()).ok()));
    }
    all.into_iter().find(|file| file.is_file())
}

impl Helper {
    pub fn new(command: fn() -> Result<Command, String>, tell: Tell) -> Self {
        Self::paced(command, tell, PACE)
    }
    pub fn brief(command: fn() -> Result<Command, String>, tell: Tell) -> Self {
        Self::paced(command, tell, BRIEF)
    }
    fn paced(command: fn() -> Result<Command, String>, tell: Tell, pace: Pace) -> Self {
        Self { command, tell, pace, state: Mutex::default() }
    }
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 交给它一件事。做一次的，`reply` 等做完才答；一直听的，马上答。
    pub fn give(&'static self, wanted: Wanted, reply: Reply) {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let line = json!({ "id": id, "do": wanted.call, "tool": wanted.tool, "language": wanted.language, "data": wanted.data });
        let mut now = self.state();
        now.used = Some(Instant::now());
        if let Err(error) = self.start(&mut now) {
            drop(now);
            return reply(Err(error));
        }
        // 先记下再说：它可能答得比这里快
        let (early, later) = if wanted.stays { (Some(reply), None) } else { (None, Some(reply)) };
        now.jobs.insert(id, Job { tool: wanted.tool.into(), own: wanted.own.into(), line: line.clone(), reply: later, stays: wanted.stays, tries: 0 });
        // 写不进去就是刚好崩了：读的那条线会收尾，一直听的会重来
        write(&mut now, &line);
        drop(now);
        if let Some(reply) = early {
            reply(Ok(Value::Null));
        }
    }

    /// 对正在做的活说一句。`keep` 是设置：记在它的 `now` 里，程序崩了重开，照最后的来。返回还在不在做。
    /// 只能动 `now`，听哪里、写到哪这些要权限的，开始以后改不了。
    pub fn say(&self, tool: &str, own: &str, data: &Value, keep: bool) -> bool {
        let mut now = self.state();
        let Some((id, job)) = now.jobs.iter_mut().find(|(_, job)| job.tool == tool && job.own == own) else { return false };
        if keep && let (Some(new), Some(all)) = (data.as_object(), job.line["data"].as_object_mut()) {
            let kept = all.entry("now").or_insert_with(|| json!({}));
            new.iter().for_each(|(name, value)| kept[name] = value.clone());
        }
        let line = json!({ "tell": id, "data": data });
        write(&mut now, &line)
    }
    /// 工具不要这件了。
    pub fn cancel(&self, tool: &str, own: &str) {
        self.drop_jobs(|job| job.tool == tool && job.own == own);
    }
    /// 工具停了，它的活都不要了。
    pub fn forget(&self, tool: &str) {
        self.drop_jobs(|job| job.tool == tool);
    }
    /// 有活在做，工具就不算空闲。
    pub fn busy(&self, tool: &str) -> bool {
        self.state().jobs.values().any(|job| job.tool == tool)
    }
    fn drop_jobs(&self, which: impl Fn(&Job) -> bool) {
        let mut now = self.state();
        let gone: Vec<_> = now.jobs.extract_if(|_, job| which(job)).collect();
        for (id, _) in &gone {
            write(&mut now, &json!({ "cancel": id }));
        }
        drop(now);
        gone.into_iter().filter_map(|(_, job)| job.reply).for_each(|reply| reply(Err("failed:stopped".into())));
    }

    fn start(&'static self, now: &mut State) -> Result<(), String> {
        if now.input.is_some() {
            return Ok(());
        }
        let mut command = (self.command)()?;
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).env_clear();
        for name in child::KEEP {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        child::prepare(&mut command, true)?;
        let mut child = command.spawn().map_err(|e| format!("failed:{e}"))?;
        let out = child.stdout.take().ok_or("failed:stdout")?;
        now.input = child.stdin.take();
        now.group = Some(Group::alone(&child));
        now.round += 1;
        (now.started, now.asked) = (Some(Instant::now()), None);
        let round = now.round;
        thread::spawn(move || {
            for line in BufReader::new(out).split(b'\n').map_while(Result::ok) {
                if let Ok(said) = serde_json::from_slice(&line) {
                    crate::guard::guard("能力程序说的一行", || self.heard(round, said));
                }
            }
            _ = child.wait();
            self.ended(round);
        });
        thread::spawn(move || {
            loop {
                thread::sleep(self.pace.look);
                if !self.look(round) {
                    return;
                }
            }
        });
        Ok(())
    }

    /// 隔一会儿看一次：闲了就关，卡住了就停掉。返回还要不要接着看。
    fn look(&self, round: u64) -> bool {
        let mut now = self.state();
        if now.round != round || now.input.is_none() {
            return false;
        }
        if now.jobs.is_empty() && now.used.is_none_or(|at| at.elapsed() > self.pace.idle) {
            // 关掉输入，它自己收尾退出；没活，不用重来
            now.input = None;
            now.group = None;
            return false;
        }
        match now.asked {
            Some(at) if at.elapsed() > self.pace.answer => {
                // 停掉以后，读的那条线会走 `ended`，和崩了一样处理
                now.group.take().iter().for_each(child::end);
                false
            }
            Some(_) => true,
            None => {
                now.asked = Some(Instant::now());
                write(&mut now, &json!({ "ping": true }));
                true
            }
        }
    }

    fn heard(&self, round: u64, mut said: Value) {
        let mut now = self.state();
        if now.round != round {
            return;
        }
        now.asked = None; // 还在说话，就没卡住
        let Some(id) = said["id"].as_u64() else { return };
        for name in ["progress", "say"] {
            if let Some(what) = said.get_mut(name).map(Value::take) {
                let Some(job) = now.jobs.get(&id) else { return };
                let (tool, own) = (job.tool.clone(), job.own.clone());
                drop(now);
                return (self.tell)(&tool, &own, json!({ name: what }));
            }
        }
        let Some(job) = now.jobs.remove(&id) else { return };
        now.used = Some(Instant::now());
        drop(now);
        let done = match said["failed"].as_str() {
            Some(why) => Err(why.to_owned()),
            None => Ok(said["done"].take()),
        };
        match job.reply {
            Some(reply) => reply(done),
            // 一直听的自己停了，例如监视的文件夹删了
            None => (self.tell)(&job.tool, &job.own, json!({ "ended": done.err() })),
        }
    }

    /// 它退了。做一次的答没成，一直听的重新登记。
    fn ended(&'static self, round: u64) {
        let mut now = self.state();
        if now.round != round {
            return;
        }
        let steady = now.started.is_some_and(|at| at.elapsed() > STEADY);
        (now.input, now.group, now.asked) = (None, None, None);
        let mut lost = vec![];
        let mut again = vec![];
        for (id, mut job) in std::mem::take(&mut now.jobs) {
            job.tries = if steady { 1 } else { job.tries + 1 };
            if job.stays && job.tries <= TRIES {
                again.push(job.line.clone());
                now.jobs.insert(id, job);
            } else {
                lost.push(job);
            }
        }
        if !again.is_empty() {
            if self.start(&mut now).is_ok() {
                again.iter().for_each(|line| _ = write(&mut now, line));
            } else {
                lost.extend(now.jobs.drain().map(|(_, job)| job));
            }
        }
        drop(now);
        for job in lost {
            match job.reply {
                Some(reply) => reply(Err("failed:restarted".into())),
                None => (self.tell)(&job.tool, &job.own, json!({ "ended": "failed:restarted" })),
            }
        }
    }
}

fn write(now: &mut State, line: &Value) -> bool {
    now.input.as_mut().is_some_and(|to| writeln!(to, "{line}").and_then(|()| to.flush()).is_ok())
}

#[cfg(all(test, unix))]
mod tests {
    use std::sync::mpsc::{Receiver, channel};

    use super::*;

    /// 假的能力程序：`echo` 原样答，`die` 当场崩，`hang` 不再出声，`watch` 每次登记说一句，`doom` 一登记就崩。
    const FAKE: &str = r#"while read -r line; do
      id=$(printf %s "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
      case "$line" in
        *'"ping"'*) echo '{"pong":true}' ;;
        *'"do":"echo"'*) echo "{\"id\":$id,\"progress\":0.5}"; echo "{\"id\":$id,\"done\":$$}" ;;
        *'"do":"die"'*|*'"do":"doom"'*) exit 1 ;;
        *'"do":"hang"'*) sleep 30 ;;
        *'"tell"'*) echo "{\"id\":$(printf %s "$line" | sed -n 's/.*"tell":\([0-9]*\).*/\1/p'),\"say\":\"told\"}" ;;
        *'"now"'*'"do":"watch"'*|*'"do":"watch"'*'"now"'*) echo "{\"id\":$id,\"say\":\"kept\"}" ;;
        *'"do":"watch"'*) echo "{\"id\":$id,\"say\":$$}" ;;
      esac
    done"#;
    fn fake() -> Result<Command, String> {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", FAKE]);
        Ok(command)
    }
    const QUICK: Pace = Pace { look: Duration::from_millis(50), idle: Duration::from_millis(300), answer: Duration::from_millis(400) };
    const SOON: Duration = Duration::from_secs(8);

    static TOLD: Mutex<Vec<(String, String, Value)>> = Mutex::new(Vec::new());
    fn tell(tool: &str, own: &str, what: Value) {
        TOLD.lock().unwrap().push((tool.into(), own.into(), what));
    }
    fn told(own: &str) -> Vec<Value> {
        TOLD.lock().unwrap().iter().filter(|(_, o, _)| o == own).map(|(.., what)| what.clone()).collect()
    }
    fn until(mut yes: impl FnMut() -> bool) -> bool {
        let start = Instant::now();
        while start.elapsed() < SOON {
            if yes() {
                return true;
            }
            thread::sleep(Duration::from_millis(20));
        }
        false
    }
    fn fresh() -> &'static Helper {
        Box::leak(Box::new(Helper::paced(fake, tell, QUICK)))
    }
    fn ask(helper: &'static Helper, tool: &str, own: &str, call: &str, stays: bool) -> Receiver<Result<Value, String>> {
        let (to, from) = channel();
        helper.give(Wanted { tool, own, call, language: "zh", data: Value::Null, stays }, Box::new(move |done| _ = to.send(done)));
        from
    }

    #[test]
    fn starts_when_needed_and_leaves_when_idle() {
        let helper = fresh();
        assert!(helper.state().input.is_none());
        let first = ask(helper, "a.b", "echo1", "echo", false).recv_timeout(SOON).unwrap().unwrap();
        assert_eq!(told("echo1"), [json!({ "progress": 0.5 })]);
        // 接着用的是同一个
        assert_eq!(ask(helper, "a.b", "echo2", "echo", false).recv_timeout(SOON).unwrap().unwrap(), first);
        assert!(until(|| helper.state().input.is_none()));
        assert_ne!(ask(helper, "a.b", "echo3", "echo", false).recv_timeout(SOON).unwrap().unwrap(), first);
    }

    #[test]
    fn a_crash_fails_the_job_and_brings_watchers_back() {
        let helper = fresh();
        assert_eq!(ask(helper, "a.b", "watch1", "watch", true).recv_timeout(SOON).unwrap(), Ok(Value::Null));
        assert!(until(|| told("watch1").len() == 1));
        assert_eq!(ask(helper, "c.d", "die1", "die", false).recv_timeout(SOON).unwrap(), Err("failed:restarted".into()));
        // 工具什么都没做，听的接着听，换了一个程序
        assert!(until(|| told("watch1").len() == 2));
        assert_ne!(told("watch1")[0], told("watch1")[1]);
        helper.forget("a.b");
        assert!(!helper.busy("a.b"));
    }

    #[test]
    fn what_was_said_to_a_job_outlives_a_crash() {
        let helper = fresh();
        let (to, from) = channel();
        helper.give(Wanted { tool: "a.b", own: "watch2", call: "watch", language: "zh", data: json!({ "from": "mic" }), stays: true }, Box::new(move |done| _ = to.send(done)));
        from.recv_timeout(SOON).unwrap().unwrap();
        assert!(!helper.say("c.d", "watch2", &json!({ "loud": 1 }), true), "别的工具说不上话");
        assert!(helper.say("a.b", "watch2", &json!({ "loud": 1, "from": "system" }), true));
        assert!(until(|| told("watch2").last() == Some(&json!({ "say": "told" }))));
        let data = helper.state().jobs.values().next().unwrap().line["data"].clone();
        assert_eq!(data, json!({ "from": "mic", "now": { "loud": 1, "from": "system" } }), "要权限的那几样不变");
        assert!(ask(helper, "c.d", "die2", "die", false).recv_timeout(SOON).unwrap().is_err());
        assert!(until(|| told("watch2").last() == Some(&json!({ "say": "kept" }))));
    }

    #[test]
    fn a_job_that_keeps_crashing_it_is_dropped() {
        let helper = fresh();
        ask(helper, "a.b", "doom1", "doom", true);
        assert!(until(|| told("doom1") == [json!({ "ended": "failed:restarted" })]));
        assert!(!helper.busy("a.b"));
        assert_eq!(helper.state().round, u64::from(TRIES) + 1);
    }

    #[test]
    fn a_silent_one_is_stopped() {
        let helper = fresh();
        assert_eq!(ask(helper, "a.b", "hang1", "hang", false).recv_timeout(SOON).unwrap(), Err("failed:restarted".into()));
        assert!(ask(helper, "a.b", "echo4", "echo", false).recv_timeout(SOON).unwrap().is_ok());
    }

    #[test]
    fn a_stopped_tool_takes_its_jobs_with_it() {
        let helper = fresh();
        let waiting = ask(helper, "a.b", "hang2", "hang", false);
        helper.cancel("c.d", "hang2"); // 别的工具停不了它的
        assert!(helper.busy("a.b"));
        helper.forget("a.b");
        assert_eq!(waiting.recv_timeout(SOON).unwrap(), Err("failed:stopped".into()));
    }
}
