//! 装着的应用有没有新版本：问系统自带的 `winget`。只问，不装，也不替用户同意它的协议。表怎么读见 `updates_rules.rs`。没在真机上跑过。

use std::{
    fs,
    io::{ErrorKind, Read},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::mpsc::channel,
    thread::{self, sleep},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

use super::{
    Job,
    installed::{self, App},
    once,
    programs::trouble,
    updates_rules::{self, Row},
};
use crate::{Done, Trouble, Work};

/// 全部问完最多等这么久。第一次要下载清单，慢的网要一两分钟。
const MOST: Duration = Duration::from_secs(180);
/// 只问微软的公开清单。商店那份要先同意协议，而且从来不写版本号，问了也没用。
const ONLY: [&str; 2] = ["--source", "winget"];
/// 要问用户时直接算没成，不停在那里等。1.4 以前的没有这一项。
const QUIET: &str = "--disable-interactivity";

/// 系统把它放在这里；这是个替身，`is_file` 会说不是文件。
fn winget() -> PathBuf {
    let place = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default()).join(r"Microsoft\WindowsApps\winget.exe");
    if place.symlink_metadata().is_ok() { place } else { "winget.exe".into() }
}
/// 走的时候还没做完就停掉它。
struct Asked(Child);
impl Drop for Asked {
    fn drop(&mut self) {
        _ = self.0.kill();
        _ = self.0.wait();
    }
}
/// 跑一次，返回它退出时的代号和写出来的字。
fn run(words: &[&str], until: Instant, work: &Work) -> Result<(u32, String), Trouble> {
    let started = Command::new(winget()).args(words).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).creation_flags(CREATE_NO_WINDOW.0).spawn();
    let mut child = Asked(started.map_err(|error| if error.kind() == ErrorKind::NotFound { trouble("unsupported:winget") } else { error.into() })?);
    let mut out = child.0.stdout.take().ok_or_else(|| trouble("failed:winget.read"))?;
    // 边跑边读，不然写满了它会停住
    let (give, take) = channel();
    thread::spawn(move || {
        let mut all = vec![];
        _ = out.read_to_end(&mut all);
        _ = give.send(all);
    });
    let status = loop {
        if let Some(status) = child.0.try_wait()? {
            break status;
        }
        if work.stopped() {
            return Err(trouble("failed:stopped"));
        }
        if Instant::now() > until {
            return Err(trouble("limit:time"));
        }
        sleep(Duration::from_millis(50));
    };
    // 它要是留了别的程序在后台占着输出，不跟着等
    let all = take.recv_timeout(Duration::from_secs(5)).map_err(|_| trouble("failed:winget.read"))?;
    Ok((status.code().unwrap_or(-1).cast_unsigned(), String::from_utf8_lossy(&all).into_owned()))
}
/// 问一次。老的不认得“别停下来问”，就不带它再问；那时没有键盘给它，它自己会停。
fn ask(words: &[&str], until: Instant, work: &Work) -> Result<String, Trouble> {
    let base = [words, &ONLY[..]].concat();
    let (mut code, mut out) = run(&[&base[..], &[QUIET]].concat(), until, work)?;
    if code == updates_rules::UNKNOWN_WORD {
        (code, out) = run(&base, until, work)?;
    }
    updates_rules::verdict(code).map_or(Ok(out), |why| Err(trouble(why)))
}
fn table(words: &[&str], until: Instant, work: &Work) -> Result<Vec<Row>, Trouble> {
    updates_rules::rows(&ask(words, until, work)?).ok_or_else(|| trouble("failed:winget.read"))
}
/// 老的 `winget` 会把编号截短，写不成命令；它导出的清单里是全的。
fn complete(rows: &mut [Row], until: Instant, work: &Work) {
    if !rows.iter().any(|row| updates_rules::is_cut(&row.id) && !row.found.is_empty()) {
        return;
    }
    let file = std::env::temp_dir().join(format!("atlas-winget-{}.json", super::shelf_carry::fresh()));
    // 没导出成也不要紧，只是少了那几条命令
    let all = ask(&["export", "--output", &file.to_string_lossy()], until, work).ok().and_then(|_| fs::read_to_string(&file).ok()).map(|text| updates_rules::exported(&text)).unwrap_or_default();
    _ = fs::remove_file(&file);
    for row in rows {
        if let Some(id) = updates_rules::whole(&row.id, &all).map(str::to_owned) {
            row.id = id;
        }
    }
}

fn about(app: &App, row: Option<&Row>, asked: bool) -> Value {
    let mut one = json!({ "path": app.path, "id": app.id, "name": app.name, "version": app.version });
    match row {
        Some(row) => {
            one["state"] = json!(updates_rules::state(row));
            one["from"] = json!("winget");
            if !row.found.is_empty() {
                one["found"] = json!(row.found);
                if let Some(line) = updates_rules::command(row) {
                    one["go"] = json!({ "copy": line });
                }
            }
        }
        // 清单里没有它：商店装的由商店更新，带用户去它那一页；别的没有地方可查
        None => {
            one["state"] = json!(if asked { "none" } else { "failed" });
            if let Some(family) = app.by_store.then(|| app.id.split('!').next()).flatten() {
                one["from"] = json!("store");
                one["go"] = json!({ "open": format!("ms-windows-store://pdp/?PFN={family}") });
            }
        }
    }
    if let Some(team) = installed::team(app) {
        one["team"] = json!(team);
    }
    one
}
/// 先说 `{count, brew}`，再一批批说查到的。`winget` 一次全说完，所以前面会安静一阵。
fn updates(_: &Value, work: &Work) -> Done {
    let apps = installed::catalog();
    work.say(json!({ "count": apps.len(), "brew": false }));
    let until = Instant::now() + MOST;
    let mut rows = table(&["upgrade", "--include-unknown"], until, work)?;
    complete(&mut rows, until, work);
    // 这张里没有的，是已经最新还是清单里根本没有，要看全部的那张。老的 `winget` 在这张里会漏写新版本，所以上面那张在前
    let all = table(&["list"], until, work);
    if work.stopped() {
        return Err(trouble("failed:stopped"));
    }
    let asked = all.is_ok();
    rows.extend(all.unwrap_or_default());
    let names: Vec<(String, String)> = apps.iter().map(|app| (app.name.clone(), app.version.clone())).collect();
    let pairs = updates_rules::pair(&rows, &names);
    let mut ready = vec![];
    for (n, app) in apps.iter().enumerate() {
        if work.stopped() {
            return Err(trouble("failed:stopped"));
        }
        let mine = || rows.iter().zip(&pairs).filter(|(_, pair)| **pair == Some(n)).map(|(row, _)| row);
        ready.push(about(app, mine().find(|row| !row.found.is_empty()).or_else(|| mine().next()), asked));
        if ready.len() >= 20 {
            work.say(json!(std::mem::take(&mut ready)));
        }
    }
    // 对不上哪个应用的：运行库、命令行程序这些，没有位置，只说能更新的
    let mut told = vec![];
    for (row, _) in rows.iter().zip(&pairs).filter(|(row, pair)| pair.is_none() && !row.found.is_empty() && !updates_rules::is_cut(&row.id)) {
        if !told.contains(&&row.id) {
            told.push(&row.id);
            let mut one = json!({ "path": format!("winget:{}", row.id), "id": row.id, "name": row.name, "version": row.version, "state": updates_rules::state(row), "found": row.found, "from": "winget" });
            if let Some(line) = updates_rules::command(row) {
                one["go"] = json!({ "copy": line });
            }
            ready.push(one);
        }
    }
    if !ready.is_empty() {
        work.say(json!(ready));
    }
    Ok(Value::Null)
}

pub const JOBS: &[Job] = &[once("apps.updates", updates)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    /// 不联网：只问它的版本。没装的机器上说没装就行。
    #[test]
    fn asks_winget_or_says_it_is_missing() {
        match run(&["--version"], Instant::now() + Duration::from_secs(60), &idle()) {
            Ok((code, out)) => assert!(code != 0 || out.trim().starts_with('v'), "{out}"),
            Err(why) => assert_eq!(why.0, "unsupported:winget"),
        }
    }

    #[test]
    fn does_not_wait_forever() {
        let work = idle();
        work.stop();
        for (until, work) in [(Instant::now(), idle()), (Instant::now() + Duration::from_secs(60), work)] {
            // 它可能一下就做完了
            if let Err(why) = run(&["--help"], until, &work) {
                assert!(["limit:time", "failed:stopped", "unsupported:winget"].contains(&why.0.as_str()), "{}", why.0);
            }
        }
    }
}
