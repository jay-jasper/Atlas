//! 会被坏文件弄崩的活，另开一个自己去做：崩了只丢那一件，别的工具的活不受影响；要停就直接结束它。
//! 一件一个。中途说 `{progress}`，写到一半的临时文件说 `{draft}`：它没了，由这边收走。写法和 `app/senses/Apart.swift` 一样。

use std::{
    io::{self, BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, mpsc::{RecvTimeoutError, channel}},
    thread,
    time::Duration,
};

use serde_json::{Value, json};

use crate::{Done, Trouble, Work, tell};

/// 哪几样这样做。
pub fn mine(name: &str) -> bool {
    name.starts_with("archive.")
}

pub fn run(name: &str, data: &Value, work: &Work) -> Done {
    let mut command = Command::new(std::env::current_exe()?);
    command.arg("apart").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let mut child = command.spawn()?;
    // 留着不关：这边没了，它那头就断了
    let mut input = child.stdin.take();
    if let Some(input) = &mut input {
        _ = writeln!(input, "{}", json!({ "do": name, "data": data }));
    }
    let (say, heard) = channel::<Value>();
    let out = child.stdout.take();
    let reading = thread::spawn(move || {
        for line in out.into_iter().flat_map(|out| BufReader::new(out).lines()).map_while(Result::ok) {
            if let Ok(line) = serde_json::from_str(&line) {
                _ = say.send(line);
            }
        }
    });
    let (mut drafts, mut done): (Vec<PathBuf>, _) = (vec![], None);
    loop {
        match heard.recv_timeout(Duration::from_millis(30)) {
            Ok(said) if said["progress"].is_number() => work.progress(said["progress"].clone()),
            Ok(said) => match said["draft"].as_str() {
                Some(draft) => drafts.push(draft.into()),
                None => done = Some(said),
            },
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
        if work.stopped() {
            _ = child.kill();
            break;
        }
    }
    _ = child.wait();
    _ = reading.join();
    // 停在半路时，它最后说的可能还没看
    drafts.extend(heard.try_iter().filter_map(|said| said["draft"].as_str().map(PathBuf::from)));
    drafts.iter().for_each(|draft| remove(draft));
    drop(input);
    if work.stopped() {
        return Err(Trouble("failed:stopped".into()));
    }
    let mut done = done.ok_or_else(|| Trouble("failed:broken".into()))?;
    match done["failed"].as_str() {
        Some(why) => Err(Trouble(why.into())),
        None => Ok(done["done"].take()),
    }
}
/// 做成的已经改了名字，这里找不到。
fn remove(draft: &Path) {
    _ = if draft.symlink_metadata().is_ok_and(|about| about.is_dir()) { std::fs::remove_dir_all(draft) } else { std::fs::remove_file(draft) };
}

/// 放在 `beside` 旁边的临时文件，做完改个名就行。
pub fn draft(beside: &Path) -> PathBuf {
    let draft = tool::temporary(beside);
    tell(&json!({ "draft": draft }));
    draft
}

/// 另开的那一个：做一件就退出。
pub fn child() -> ! {
    // 不设这个，libarchive 读不出中文名
    #[cfg(unix)]
    // SAFETY: 还没有别的线程
    unsafe { libc::setlocale(libc::LC_CTYPE, c"en_US.UTF-8".as_ptr()) };
    let mut line = String::new();
    _ = io::stdin().lock().read_line(&mut line);
    let mut asked: Value = serde_json::from_str(&line).unwrap_or_default();
    // 开它的那个没了，就收拾干净退出
    thread::spawn(|| {
        _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
        tool::clean();
        std::process::exit(1)
    });
    let data = asked["data"].take();
    let done = crate::archive::run(asked["do"].as_str().unwrap_or_default(), &data, &Work { id: 0, stopped: Arc::default() });
    tool::clean();
    tell(&match done {
        Ok(value) => json!({ "done": value }),
        Err(trouble) => json!({ "failed": trouble.0 }),
    });
    std::process::exit(0)
}
