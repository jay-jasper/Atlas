//! 录屏：一条线拿画面、对声音、写文件。画面在显卡上合成，编码用 Media Foundation，都在 `tools/shared/capture_win`；
//! 声音和录音用同一套（`sound_hear.rs`）。先写分段的 mp4，程序没了前面的也在；收好以后换成普通的。没在真机上跑过。

use std::{
    fs,
    io,
    path::{Path, PathBuf},
    sync::mpsc::{Receiver, RecvTimeoutError, channel},
    time::{Duration, Instant},
};

use capture_win::{
    film::{look::{bits, film_size}, mp4, sound::{Clock, Lane, RATE, WavOut, mix}},
    geo::{Rect, pt, rect, size},
    win::{film::{Stage, Texture, Want, Writer, mend}, frame_of, grab::{Card, Frame, Stream, What, can_record, hdr}, hide, mouse},
};
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS},
        Storage::FileSystem::{GetDiskFreeSpaceExW, MOVE_FILE_FLAGS, MoveFileExW},
        UI::{Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON}, WindowsAndMessaging::IsWindow},
    },
    core::HSTRING,
};

use super::{aim::{Aim, of}, desk::still, mark::{Mark, Now}};
use crate::{
    Done, Trouble, Work,
    win::{
        film::Mf,
        line,
        screen_rules::{film::{FILM, Note, draft, keep, left, quality}, ripple},
        sound::{clock, started, text},
        sound_hear::{Ear, From, Heard},
        sound_tape_rules::Busy,
    },
};

/// 这个文件夹所在的盘还剩多少。
fn room(folder: &Path) -> Option<u64> {
    let mut free = 0;
    // SAFETY: 名字活到调用结束，写进自己的变量
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(folder), Some(&mut free), None, None) }.ok()?;
    Some(free)
}
/// 系统的说法不一定是工具的语言，所以只说是哪一步；盘满了另外说。
fn wrong(folder: &Path) -> Trouble {
    Trouble(if room(folder).is_some_and(|free| free < 50_000_000) { "limit:disk" } else { "failed:film.write" }.into())
}
/// 换名字，已经有同名的不盖。杀毒软件常常刚好在看新文件，等它一下。
fn moved(from: &Path, to: &Path) -> io::Result<bool> {
    for n in 0.. {
        // SAFETY: 两个名字都活到调用结束。没写“可以盖掉”，已经有了就会失败
        let Err(error) = (unsafe { MoveFileExW(&HSTRING::from(from), &HSTRING::from(to), MOVE_FILE_FLAGS(0)) }) else { return Ok(true) };
        if [ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS].iter().any(|one| error.code() == one.to_hresult()) {
            return Ok(false);
        }
        let error = io::Error::from_raw_os_error(error.code().0 & 0xFFFF);
        if error.kind() != io::ErrorKind::PermissionDenied || n == 10 {
            return Err(error);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    unreachable!()
}
/// 放得出来就修成普通的 mp4；修不成的，分段的也能放，照样留着。
fn good(film: &Path) -> bool {
    _ = mend(film, &[]);
    mp4::read(film).is_some_and(|about| about.seconds > 0.0)
}
fn kept(draft: &Path, place: &Path) -> Result<Option<Value>, Trouble> {
    let Some((home, sounds)) = keep(draft, place, &good, &moved)? else { return Ok(None) };
    let about = mp4::read(&home).unwrap_or_default();
    Ok(Some(json!({ "path": home, "size": fs::metadata(&home)?.len(), "seconds": about.seconds, "width": about.width, "height": about.height, "sounds": sounds })))
}
/// 上次没录完的存好，返回存在哪。
pub fn recover(data: &Value, _: &Work) -> Done {
    let (place, tool) = (Path::new(text(data, "folder")?), text(data, "home")?);
    line::com();
    let _media = Mf::open()?;
    let (mut made, mut problem) = (vec![], None);
    for (draft, _busy) in left(place, tool, &|pid, run| started(pid) == run) {
        match kept(&draft, place) {
            Ok(one) => made.extend(one),
            Err(trouble) => problem = Some(trouble),
        }
    }
    // 有一份收不成，别的照样给；一份都没有才说
    match problem {
        Some(trouble) if made.is_empty() => Err(trouble),
        _ => Ok(json!(made)),
    }
}

enum Word {
    Frame,
    /// 屏幕拔了、窗口关了。
    Gone,
    Sound(usize, Heard),
}
/// 怎么停的。
struct End {
    by: &'static str,
    because: &'static str,
    host: f64,
}
struct Film {
    aim: Aim,
    fps: u32,
    /// 停着时屏幕变成了什么样。继续时先放上它：画面不动，系统不会再给一次。停着时的画面不进录像。
    late: Option<Frame>,
    /// 放掉的先后要紧：抓屏的先停，写文件的收尾，显卡最后。
    stream: Stream,
    writer: Option<Writer>,
    /// 最近那张，和有没有过。
    held: Texture,
    seen: bool,
    stage: Stage,
    size: (u32, u32),
    white: Option<f64>,
    clock: Clock,
    lanes: Vec<Lane>,
    /// 要分开的，各存一份。
    wavs: Vec<WavOut>,
    /// 声音写到第几个样本，画面写到第几秒。
    sent: usize,
    last: f64,
    /// 抓来的那张里，录的是哪块、画到了哪里。
    from: Rect,
    into: Rect,
    /// 显示点击：点在画面的哪里、什么时候。
    clicks: Option<Vec<(f64, f64, f64)>>,
    still: bool,
    /// 麦克风是第几路，最近多响。
    mic: Option<usize>,
    level: f32,
}
impl Film {
    fn frame(&mut self) -> Result<(), ()> {
        // 积了几张只要最新的
        let Some(frame) = std::iter::from_fn(|| self.stream.next()).last() else { return Ok(()) };
        if self.clock.paused() {
            self.late = Some(frame);
            return Ok(());
        }
        self.take(&frame, frame.at as f64 / 1e7)
    }
    /// `host` 是系统的钟第几秒。
    fn take(&mut self, frame: &Frame, host: f64) -> Result<(), ()> {
        let all = rect(0.0, 0.0, f64::from(self.size.0), f64::from(self.size.1));
        (self.from, self.into) = if self.aim.window.is_none() { (self.aim.inside(), all) } else {
            // 窗口变了形状就留黑边，画面不变形
            let (w, h) = (f64::from(frame.size.0).max(1.0), f64::from(frame.size.1).max(1.0));
            let k = (all.w / w).min(all.h / h);
            (rect(0.0, 0.0, w, h), rect((all.w - w * k) / 2.0, (all.h - h * k) / 2.0, w * k, h * k))
        };
        self.stage.screen(frame, self.from, &self.held, self.into, self.white).map_err(|_| ())?;
        self.seen = true;
        self.clock.begin(host);
        // 两帧挨得太近就只留着，等下一次
        match self.clock.at(host) {
            Some(t) if t >= self.last + 0.8 / f64::from(self.fps) => self.put(t),
            _ => Ok(()),
        }
    }
    /// 把留着的那张写在第 `t` 秒。
    fn put(&mut self, t: f64) -> Result<(), ()> {
        let Some(writer) = self.writer.as_ref().filter(|_| self.seen) else { return Ok(()) };
        let (stage, held, still, k) = (&self.stage, &self.held, self.still, self.into.w / self.from.w.max(1.0) * self.aim.screen.dpi);
        let rings: Vec<_> = self.clicks.iter().flatten().filter_map(|(x, y, from)| ripple(t - from, still).map(|(big, alpha)| (*x, *y, big * 22.0 * k, alpha as f32))).collect();
        let done = writer.frame(t, |to| {
            stage.copy(held, to);
            if rings.is_empty() {
                return Ok(());
            }
            stage.draw(to, |canvas| rings.iter().for_each(|(x, y, r, alpha)| canvas.circle(rect(x - r, y - r, r * 2.0, r * 2.0), 3.0 * k, [1.0, 0.8, 0.0, *alpha])))
        });
        if done.map_err(|_| ())? {
            self.last = t;
        }
        self.flush(t - 0.35)
    }
    /// 到第 `until` 秒的声音写出去，没来的补静音。
    fn flush(&mut self, until: f64) -> Result<(), ()> {
        let to = (until.max(0.0) * RATE as f64) as usize;
        self.lanes.iter_mut().for_each(|lane| lane.fill(to));
        let count = to.saturating_sub(self.sent).min(self.lanes.iter().map(Lane::ready).min().unwrap_or(0));
        if count == 0 {
            return Ok(());
        }
        let some: Vec<Vec<f32>> = self.lanes.iter_mut().map(|lane| lane.take(count)).collect();
        for (wav, one) in self.wavs.iter_mut().zip(&some) {
            wav.put(one).map_err(|_| ())?;
        }
        if let Some(writer) = &self.writer {
            writer.sound(self.sent, &mix(&some.iter().map(|one| (one.as_slice(), 1.0)).collect::<Vec<_>>())).map_err(|_| ())?;
        }
        self.sent += count;
        Ok(())
    }
    fn hear(&mut self, n: usize, part: &Heard) {
        if self.mic == Some(n) {
            self.level = part.samples.iter().fold(self.level, |top, x| top.max(x.abs()));
        }
        if let (Some(t), Some(lane)) = (self.clock.at(part.at), self.lanes.get_mut(n)) {
            lane.put(t, &part.samples);
        }
    }
    /// 看有没有新点的。按下去又松开的也算得到。
    fn click(&mut self) {
        let Some(t) = self.clock.at(clock()) else { return };
        let Some(all) = &mut self.clicks else { return };
        all.retain(|one| t - one.2 < 0.5);
        // SAFETY: 只问键按过没有；最低位是上次问过以后按过
        let pressed = [VK_LBUTTON, VK_RBUTTON].iter().filter(|key| unsafe { GetAsyncKeyState(key.0.into()) } & 1 != 0).count() > 0;
        let (p, start) = (mouse(), self.aim.window.map_or(pt(self.aim.screen.all.x, self.aim.screen.all.y), |window| frame_of(window).at()));
        let p = pt(p.x - start.x, p.y - start.y);
        if pressed && self.from.has(p) {
            let k = self.into.w / self.from.w.max(1.0);
            all.push((self.into.x + (p.x - self.from.x) * k, self.into.y + (p.y - self.from.y) * k, t));
        }
    }
    /// 画面没动静时系统不给新的，隔半秒把上一张再写一次，文件才一直往前走，程序没了也少丢一点。
    fn tick(&mut self) -> Result<(), ()> {
        self.click();
        let t = self.clock.now(clock());
        let moving = self.clicks.as_ref().is_some_and(|all| !all.is_empty());
        if !self.clock.paused() && self.seen && t > self.last + if moving { 1.0 / f64::from(self.fps) } else { 0.5 } { self.put(t) } else { Ok(()) }
    }
    /// 一直录到停；不要了是 `None`，工具停了是 `Some(None)`。
    fn run(&mut self, words: &Receiver<Word>, mark: &Mark, work: &Work, place: &Path) -> Option<Option<End>> {
        let end = |by, because| Some(Some(End { by, because, host: clock() }));
        let gone = if self.aim.window.is_some() { "gone:window" } else { "gone:display" };
        let wait = Duration::from_millis(if self.clicks.is_some() { 16 } else { 50 });
        let (mut next, mut ticks) = (Instant::now(), 0u32);
        loop {
            if work.stopped() {
                return Some(None);
            }
            if mark.stopped() {
                return end("user", "");
            }
            for said in work.told() {
                match said["do"].as_str() {
                    Some(word @ ("pause" | "resume")) => {
                        self.clock.rest(word == "pause", clock());
                        // 画坏了的，下一帧会说
                        if let Some(frame) = self.late.take_if(|_| word == "resume") {
                            _ = self.take(&frame, clock());
                        }
                        next = Instant::now();
                    }
                    Some("finish") => return end("tool", ""),
                    Some("cancel") => return None,
                    _ => {}
                }
            }
            let done = match words.recv_timeout(wait) {
                Ok(Word::Frame) => self.frame().and_then(|()| self.tick()),
                Ok(Word::Sound(n, part)) => { self.hear(n, &part); Ok(()) }
                Ok(Word::Gone) | Err(RecvTimeoutError::Disconnected) => return end("trouble", gone),
                Err(RecvTimeoutError::Timeout) => self.tick(),
            };
            if done.is_err() {
                return end("trouble", if wrong(place).0 == "limit:disk" { "limit:disk" } else { "failed:film.write" });
            }
            if Instant::now() < next {
                continue;
            }
            next = Instant::now() + Duration::from_millis(500);
            let (at, paused) = (self.clock.now(clock()), self.clock.paused());
            mark.show(Now { at, paused, saving: false });
            self.say(work, if paused { "paused" } else { "recording" }, at, None);
            ticks += 1;
            // 硬盘快满就先停下存好
            if ticks % 20 == 0 && room(place).is_some_and(|free| free < 500_000_000) {
                return end("trouble", "limit:disk");
            }
            // SAFETY: 只问窗口还在不在
            if self.aim.window.is_some_and(|window| !unsafe { IsWindow(Some(window)) }.as_bool()) {
                return end("trouble", gone);
            }
        }
    }
    fn say(&mut self, work: &Work, state: &str, at: f64, by: Option<&str>) {
        let mut said = json!({ "state": state, "at": at });
        if self.mic.is_some() {
            said["level"] = json!((20.0 * f64::from(std::mem::take(&mut self.level).max(1e-3)).log10()).max(-60.0));
        }
        if let Some(by) = by {
            said["by"] = json!(by);
        }
        work.say(said);
    }
    /// 画面后来没变化时，最后一帧一直留到结束。写坏了也不要紧：分段写的，前面的都在。
    fn close(&mut self, host: f64) {
        let end = self.clock.now(host);
        if self.seen && end - 1.0 / 60.0 > self.last {
            _ = self.put(end - 1.0 / 60.0);
        }
        _ = self.flush(end);
        _ = self.writer.take().map(Writer::finish);
        self.wavs.drain(..).for_each(|wav| _ = wav.finish());
    }
}

pub fn record(data: &Value, work: &Work) -> Done {
    let (place, tool) = (PathBuf::from(text(data, "folder")?), text(data, "home")?);
    let aim = Aim::find(data)?;
    line::com();
    let _media = Mf::open()?;
    can_record().map_err(|_| Trouble("unsupported:windows 10 1903".into()))?;
    if aim.area.w < 64.0 || aim.area.h < 64.0 {
        return Err(Trouble("failed:area".into()));
    }
    let hevc = data["codec"] == "hevc";
    let fps = data["fps"].as_u64().unwrap_or(30).clamp(1, 120) as u32;
    // 麦克风没让用、系统太旧，在这里就说
    let tracks: Vec<&Value> = data["tracks"].as_array().into_iter().flatten().collect();
    let sources = tracks.iter().map(|one| From::read(one, "id")).collect::<Result<Vec<_>, _>>()?;
    let mic = sources.iter().position(|one| matches!(one, From::Mic(_)));
    fs::create_dir_all(&place)?;
    if room(&place).is_some_and(|free| free < 500_000_000) {
        return Err(Trouble("limit:disk".into()));
    }

    let mut id = [0; 16];
    getrandom::fill(&mut id).map_err(|error| Trouble(format!("failed:{error}")))?;
    let draft = draft(&place, &format!("{:032x}", u128::from_le_bytes(id)));
    let _busy = Busy::take(&draft);
    fs::create_dir(&draft)?;
    hide(&draft);
    let (to, words) = channel();
    let start = || -> Result<(Film, Mark, Vec<Ear>), Trouble> {
        let split = data["split"] == true && sources.len() > 1;
        let names = tracks.iter().enumerate().map(|(n, one)| one["name"].as_str().map_or_else(|| (n + 1).to_string(), Into::into));
        let pid = std::process::id();
        Note { tool: tool.into(), title: data["title"].as_str().unwrap_or_default().into(), sounds: if split { names.collect() } else { vec![] }, pid, run: started(pid) }.save(&draft)?;
        // 标记露出来了才开始拍
        let mark = Mark::open(data, of(aim.screen.all))?;
        let bad = |_| wrong(&place);
        let made = film_size(size(aim.area.w, aim.area.h));
        let stage = Stage::new(Card::new().map_err(|_| Trouble("failed:capture".into()))?).map_err(|_| Trouble("failed:capture".into()))?;
        let want = Want { size: made, fps, bits: (f64::from(bits(f64::from(made.0) * f64::from(made.1), fps)) * quality(&data["quality"], hevc)) as u32, audio: !sources.is_empty(), pieces: true };
        let writer = Writer::coded(&draft.join(FILM), &want, &stage.card, hevc).map_err(|_| if hevc { Trouble("unsupported:hevc".into()) } else { wrong(&place) })?;
        let wavs = (0..if split { sources.len() } else { 0 }).map(|n| WavOut::new(&draft.join(format!("{n}.wav")))).collect::<Result<Vec<_>, _>>().map_err(bad)?;
        let white = hdr(&aim.screen);
        let target = aim.window.map_or(What::Screen(aim.screen.handle), What::Window);
        let capture = |_| Trouble(if aim.window.is_some() { "gone:window" } else { "failed:capture" }.into());
        let stream = Stream::open(&stage.card, target, white.is_some(), data["cursor"] != false, 3).map_err(capture)?;
        let (one, two) = (to.clone(), to.clone());
        stream.on_frame(move || _ = one.send(Word::Frame)).map_err(capture)?;
        stream.on_closed(move || _ = two.send(Word::Gone)).map_err(capture)?;
        let ears = sources.iter().enumerate().map(|(n, from)| { let to = to.clone(); Ear::open(from.clone(), 2, move |part| _ = to.send(Word::Sound(n, part))) }).collect::<Result<Vec<_>, _>>()?;
        let held = stage.texture(made.0, made.1).map_err(bad)?;
        stream.start().map_err(capture)?;
        let (from, into) = (aim.inside(), rect(0.0, 0.0, f64::from(made.0), f64::from(made.1)));
        let clicks = (data["clicks"] == true).then(Vec::new);
        // 开始以前点过的不算
        // SAFETY: 只问键按过没有
        [VK_LBUTTON, VK_RBUTTON].iter().for_each(|key| _ = unsafe { GetAsyncKeyState(key.0.into()) });
        Ok((Film { aim, fps, late: None, stream, writer: Some(writer), held, seen: false, stage, size: made, white, clock: Clock::default(), lanes: sources.iter().map(|_| Lane::default()).collect(), wavs, sent: 0, last: -1.0, from, into, clicks, still: still(), mic, level: 0.0 }, mark, ears))
    };
    let (mut film, mark, ears) = start().inspect_err(|_| _ = fs::remove_dir_all(&draft))?;
    let ended = film.run(&words, &mark, work, &place);
    drop(ears);
    let Some(end) = ended else {
        // 不要了
        film.close(clock());
        drop(film);
        _ = fs::remove_dir_all(&draft);
        return Ok(json!(null));
    };
    let Some(End { by, because, host }) = end else {
        // 工具停了、Atlas 要退出：文件写完整，留给下次找回
        film.close(clock());
        return Err(Trouble("failed:stopped".into()));
    };
    // 停的那一下已经到了的声音也算
    words.try_iter().for_each(|word| if let Word::Sound(n, part) = word && part.at < host { film.hear(n, &part) });
    let at = film.clock.now(host);
    mark.show(Now { at, paused: false, saving: true });
    film.say(work, "saving", at, Some(by));
    film.close(host);
    drop(film);
    let mut made = kept(&draft, &place)?.ok_or_else(|| Trouble(if because.is_empty() { "failed:film.empty" } else { because }.into()))?;
    (made["by"], made["because"]) = (json!(by), json!(because));
    Ok(made)
}
