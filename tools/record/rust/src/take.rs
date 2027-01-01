//! 正在录的一段：一条线拿画面、对声音、写文件。写坏了就换下一个文件接着录，前面的留着。
//! 画面没动静时系统不给新的，隔半秒把上一张再写一次，文件才一直往前走，程序没了也少丢一点。

use std::{fs, path::{Path, PathBuf}, sync::{Arc, Mutex, mpsc::{Receiver, RecvTimeoutError, Sender, channel}}, thread, time::Duration};

use capture_win::{
    film::{beside::{partners, trace_file, voice_file}, look::{bits, film_size, minutes_left}, sound::{Clock, Lane, RATE, WavOut, mix}},
    geo::{Rect, rect, size},
    shots::{Shelf, mark_ours, stamp},
    win::{Monitor, audio::{Ear, Source, now}, film::{Stage, Want, Writer, mend}, grab::{Card, Stream, What, hdr}, hide, wrong},
};
use serde_json::{Value, json};
use tool::{Problem, Result, fresh, say};
use windows::Win32::{Foundation::HWND, Graphics::Gdi::HMONITOR};

/// 光标、点击、按键：和画面分开记，剪辑台里才能改。位置按占画面的比例写。
#[derive(Clone, Default)]
pub struct Trace {
    pub moves: Vec<[f64; 3]>,
    pub clicks: Vec<[f64; 4]>,
    pub keys: Vec<(f64, String)>,
    /// 第几秒、第几张图、热点在图的哪里、多宽多高（点）。
    pub shapes: Vec<[f64; 6]>,
    pub images: Vec<String>,
}
/// 界面那条线和写文件那条线都要看的。
pub struct State {
    pub clock: Clock,
    pub trace: Trace,
    pub chapters: Vec<(f64, String)>,
    /// 录的东西现在在屏幕哪里，和它占画面的哪一块。
    pub area: Rect,
    pub inside: Rect,
}
pub struct Plan {
    pub what: Kind,
    pub area: Rect,
    pub screen: Monitor,
    pub fps: u32,
    /// 光标直接画进去。要剪的不画，到剪辑台再画。
    pub drawn: bool,
    pub sound: bool,
    pub mic: String,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind { Screen, Window(isize) }
/// 说给界面那条线的。
pub enum Said {
    Began(PathBuf),
    /// 写文件出了错，已经换了一个文件接着录。
    Part(PathBuf, PathBuf),
    /// 停了：文件，和自己停下的原因。
    Done(std::result::Result<PathBuf, Problem>, String),
    Note(String),
}
enum Word { Frame, Gone, Sound(usize, f64, Vec<f32>), Rest, Stop(f64, bool) }
pub struct Take {
    ask: Sender<Word>,
    pub state: Arc<Mutex<State>>,
    pub mic: Option<Arc<Ear>>,
}
impl Take {
    pub fn start(plan: Plan, tell: impl Fn(Said) + Send + 'static) -> Take {
        let (ask, words) = channel();
        let state = Arc::new(Mutex::new(State { clock: Clock::default(), trace: Trace::default(), chapters: vec![], area: plan.area, inside: rect(0.0, 0.0, 1.0, 1.0) }));
        // 麦克风先开好，打不开就只录画面，说一声
        let heard = |n: usize| { let ask = ask.clone(); move |at: f64, samples: Vec<f32>| { let _ = ask.send(Word::Sound(n, at, samples)); } };
        let mic = (!plan.mic.is_empty()).then(|| Ear::open(Source::Microphone(plan.mic.clone()), heard(usize::from(plan.sound))));
        let mic = match mic { Some(Ok(ear)) => Some(Arc::new(ear)), Some(Err(problem)) => { tell(Said::Note(format!("{}{}", say("未能录制麦克风：", "Couldn’t record the microphone: "), problem.0))); None } None => None };
        let computer = plan.sound.then(|| Ear::open(Source::Computer, heard(0)));
        let (theirs, mine, has_mic) = (state.clone(), ask.clone(), mic.is_some());
        // 显卡和窗口的句柄换一条线照样能用
        let handle = plan.screen.handle.0 as isize;
        let plain = (plan.what, plan.area, plan.screen.all, plan.screen.work, plan.screen.dpi, plan.screen.name, plan.fps, plan.drawn);
        thread::spawn(move || {
            let (what, area, all, work, dpi, name, fps, drawn) = plain;
            let screen = Monitor { handle: HMONITOR(handle as *mut _), all, work, dpi, name };
            let computer = match computer { Some(Err(problem)) => { tell(Said::Note(format!("{}{}", say("未能录制电脑的声音：", "Couldn’t record computer audio: "), problem.0))); None } Some(Ok(ear)) => Some(ear), None => None };
            let mut kinds = vec![];
            if plan.sound { kinds.push("system") }
            if has_mic { kinds.push("mic") }
            let done = Film::open(what, area, screen, fps, drawn, kinds, theirs, &mine).and_then(|mut film| { tell(Said::Began(film.file.clone())); film.run(&words, &tell) });
            drop(computer);
            match done { Ok((file, why)) => tell(Said::Done(Ok(file), why)), Err(problem) => tell(Said::Done(Err(problem), String::new())) }
        });
        Take { ask, state, mic }
    }
    pub fn pause(&self, on: bool) {
        let host = now();
        self.state.lock().unwrap().clock.rest(on, host);
        let _ = self.ask.send(Word::Rest);
    }
    pub fn paused(&self) -> bool {
        self.state.lock().unwrap().clock.paused()
    }
    pub fn now(&self) -> f64 {
        self.state.lock().unwrap().clock.now(now())
    }
    /// `quick` 是 Atlas 要退了，只有三秒：先收好，换成普通 mp4 的事下次打开再做。
    pub fn stop(&self, quick: bool) {
        let _ = self.ask.send(Word::Stop(now(), quick));
    }
}

struct Film {
    file: PathBuf,
    size: (u32, u32),
    fps: u32,
    kinds: Vec<&'static str>,
    drawn: bool,
    what: Kind,
    area: Rect,
    screen: Monitor,
    white: Option<f64>,
    stage: Stage,
    stream: Stream,
    writer: Option<Writer>,
    lanes: Vec<Lane>,
    /// 两路都录时，分开的两份。
    wavs: Vec<WavOut>,
    /// 声音写到第几个样本，画面写到第几秒。
    sent: usize,
    last: f64,
    /// 最近那张，和有没有过。
    held: capture_win::win::film::Texture,
    seen: bool,
    state: Arc<Mutex<State>>,
    /// 换过几次文件。
    swaps: usize,
    saved: f64,
}
/// 录像旁边那份藏着的东西。
fn note(file: &Path, state: &State, kinds: &[&str], area: Rect, dpi: f64, drawn: bool, fps: u32) -> Result<()> {
    let t = &state.trace;
    let all: Value = json!({ "fps": fps, "faces": [], "sounds": kinds, "size": [area.w / dpi, area.h / dpi], "scale": dpi, "drawn": drawn, "moves": t.moves, "clicks": t.clicks, "keys": t.keys, "shapes": t.shapes, "images": t.images, "chapters": state.chapters });
    let place = trace_file(file);
    // 藏着的文件不能直接盖，先写到旁边再换
    let part = place.with_extension("part");
    fs::write(&part, all.to_string())?;
    fs::rename(&part, &place)?;
    hide(&place);
    Ok(())
}
impl Film {
    #[allow(clippy::too_many_arguments)]
    fn open(what: Kind, area: Rect, screen: Monitor, fps: u32, drawn: bool, kinds: Vec<&'static str>, state: Arc<Mutex<State>>, ask: &Sender<Word>) -> Result<Film> {
        let shelf = Shelf::default();
        let folder = shelf.ready()?;
        let made = film_size(size(area.w, area.h));
        if let Some(left) = free(&folder) {
            // 分开的声音也占地方，往少里估
            let minutes = minutes_left(left, f64::from(made.0) * f64::from(made.1), fps);
            if minutes < 1 { return Err(Problem::new("磁盘空间不足，无法录制", "Not enough disk space to record")) }
        }
        let file = fresh(&folder.join(format!("{} {}.mp4", say("录屏", "Recording"), stamp())));
        let stage = Stage::new(Card::new().map_err(wrong)?)?;
        let white = hdr(&screen);
        let target = match what { Kind::Screen => What::Screen(screen.handle), Kind::Window(id) => What::Window(HWND(id as *mut _)) };
        let stream = Stream::open(&stage.card, target, white.is_some(), drawn, 3).map_err(|e| if matches!(what, Kind::Window(_)) { Problem::new("无法录制所选窗口，可能已经关闭", "The selected window can’t be recorded. It may be closed.") } else { wrong(e) })?;
        let (one, two) = (ask.clone(), ask.clone());
        stream.on_frame(move || { let _ = one.send(Word::Frame); }).map_err(wrong)?;
        stream.on_closed(move || { let _ = two.send(Word::Gone); }).map_err(wrong)?;
        let held = stage.texture(made.0, made.1)?;
        let mut film = Film { file, size: made, fps, kinds, drawn, what, area, screen, white, stage, stream, writer: None, lanes: vec![], wavs: vec![], sent: 0, last: -1.0, held, seen: false, state, swaps: 0, saved: 0.0 };
        film.begin()?;
        film.stream.start().map_err(wrong)?;
        Ok(film)
    }
    /// 新开一个文件。
    fn begin(&mut self) -> Result<()> {
        let want = Want { size: self.size, fps: self.fps, bits: bits(f64::from(self.size.0) * f64::from(self.size.1), self.fps), audio: !self.kinds.is_empty(), pieces: true };
        self.writer = Some(Writer::new(&self.file, &want, &self.stage.card)?);
        self.lanes = self.kinds.iter().map(|_| Lane::default()).collect();
        self.wavs = if self.kinds.len() > 1 { self.kinds.iter().map(|kind| { let place = voice_file(&self.file, kind); let made = WavOut::new(&place)?; hide(&place); Ok(made) }).collect::<Result<_>>()? } else { vec![] };
        (self.sent, self.last, self.saved) = (0, -1.0, 0.0);
        self.save()
    }
    fn save(&self) -> Result<()> {
        note(&self.file, &self.state.lock().unwrap(), &self.kinds, self.area, self.screen.dpi, self.drawn, self.fps)
    }
    fn run(&mut self, words: &Receiver<Word>, tell: &dyn Fn(Said)) -> Result<(PathBuf, String)> {
        loop {
            let done = match words.recv_timeout(Duration::from_millis(100)) {
                Ok(Word::Frame) => self.frame(),
                Ok(Word::Sound(n, at, samples)) => { self.sound(n, at, &samples); Ok(()) }
                Ok(Word::Rest) | Err(RecvTimeoutError::Timeout) => self.tick(),
                Ok(Word::Stop(host, quick)) => return self.finish(host, quick).map(|()| (self.file.clone(), String::new())),
                // 屏幕拔掉、窗口关了：已经录的照样收好
                Ok(Word::Gone) => { let why = if matches!(self.what, Kind::Window(_)) { say("窗口已关闭", "The window was closed") } else { say("屏幕已断开连接", "The display was disconnected") }; return self.finish(now(), false).map(|()| (self.file.clone(), why)) }
                Err(RecvTimeoutError::Disconnected) => return self.finish(now(), false).map(|()| (self.file.clone(), String::new())),
            };
            let Err(problem) = done else { continue };
            // 刚换的又坏了，多半是磁盘，再换也没用
            let long = self.state.lock().unwrap().clock.now(now());
            if self.swaps > 0 && long < 10.0 { let _ = self.finish(now(), false); return Ok((self.file.clone(), problem.0)) }
            let (old, host) = (self.file.clone(), now());
            let _ = self.close(host);
            mark_ours(&old);
            let _ = mend(&old, &self.state.lock().unwrap().chapters);
            self.swaps += 1;
            self.file = fresh(&old);
            {
                let mut state = self.state.lock().unwrap();
                let paused = state.clock.paused();
                (state.clock, state.trace, state.chapters) = (Clock::default(), Trace::default(), vec![]);
                state.clock.begin(now());
                if paused { state.clock.rest(true, now()) }
            }
            if let Err(again) = self.begin() { return Ok((old, again.0)) }
            // 屏幕不动时不会来新的一帧，先放上最后那帧
            let _ = self.put(0.0);
            tell(Said::Part(old, self.file.clone()));
        }
    }
    fn frame(&mut self) -> Result<()> {
        // 积了几张只要最新的
        let Some(frame) = std::iter::from_fn(|| self.stream.next()).last() else { return Ok(()) };
        let host = frame.at as f64 / 1e7;
        let film = rect(0.0, 0.0, f64::from(self.size.0), f64::from(self.size.1));
        let (from, into) = match self.what {
            Kind::Screen => (self.area.shift(-self.screen.all.x, -self.screen.all.y), film),
            Kind::Window(_) => {
                // 窗口变了形状就留黑边，画面不变形
                let (w, h) = (f64::from(frame.size.0), f64::from(frame.size.1));
                let k = (film.w / w).min(film.h / h);
                (rect(0.0, 0.0, w, h), rect((film.w - w * k) / 2.0, (film.h - h * k) / 2.0, w * k, h * k))
            }
        };
        self.stage.screen(&frame, from, &self.held, into, self.white)?;
        self.seen = true;
        let t = {
            let mut state = self.state.lock().unwrap();
            state.inside = rect(into.x / film.w, into.y / film.h, into.w / film.w, into.h / film.h);
            state.clock.begin(host);
            state.clock.at(host)
        };
        // 两帧挨得太近就只留着，等下一次
        match t { Some(t) if t >= self.last + 0.8 / f64::from(self.fps) => self.put(t), _ => Ok(()) }
    }
    /// 把留着的那张写在第 `t` 秒。
    fn put(&mut self, t: f64) -> Result<()> {
        let Some(writer) = self.writer.as_ref().filter(|_| self.seen) else { return Ok(()) };
        if writer.frame(t, |to| { self.stage.copy(&self.held, to); Ok(()) })? { self.last = t }
        self.flush(t - 0.35)
    }
    fn sound(&mut self, n: usize, at: f64, samples: &[f32]) {
        let t = self.state.lock().unwrap().clock.at(at);
        if let (Some(t), Some(lane)) = (t, self.lanes.get_mut(n)) { lane.put(t, samples) }
    }
    /// 到第 `until` 秒的声音写出去，没来的补静音。
    fn flush(&mut self, until: f64) -> Result<()> {
        let to = (until.max(0.0) * RATE as f64) as usize;
        for lane in &mut self.lanes { lane.fill(to) }
        let count = to.saturating_sub(self.sent).min(self.lanes.iter().map(Lane::ready).min().unwrap_or(0));
        if count == 0 { return Ok(()) }
        let some: Vec<Vec<f32>> = self.lanes.iter_mut().map(|l| l.take(count)).collect();
        for (wav, one) in self.wavs.iter_mut().zip(&some) { wav.put(one)? }
        if let Some(writer) = &self.writer { writer.sound(self.sent, &mix(&some.iter().map(|s| (s.as_slice(), 1.0)).collect::<Vec<_>>()))? }
        self.sent += count;
        Ok(())
    }
    fn tick(&mut self) -> Result<()> {
        let (t, paused) = { let state = self.state.lock().unwrap(); (state.clock.now(now()), state.clock.paused()) };
        if paused { return Ok(()) }
        if self.seen && t > self.last + 0.5 { self.put(t)? }
        // 隔一会儿记一次，程序没了也知道点过哪
        if t > self.saved + 10.0 { self.saved = t; self.save()? }
        Ok(())
    }
    /// 画面后来没变化时，最后一帧一直留到结束。
    fn close(&mut self, host: f64) -> Result<()> {
        let end = self.state.lock().unwrap().clock.now(host);
        let last = if self.seen && end - 1.0 / 60.0 > self.last { self.put(end - 1.0 / 60.0) } else { Ok(()) };
        let sound = self.flush(end);
        let done = self.writer.take().map_or(Ok(()), Writer::finish);
        for wav in self.wavs.drain(..) { let _ = wav.finish(); }
        self.save()?;
        last.and(sound).and(done)
    }
    fn finish(&mut self, host: f64, quick: bool) -> Result<()> {
        if !self.seen {
            self.writer = None;
            self.wavs.clear();
            for one in partners(&self.file).into_iter().chain([self.file.clone()]) { let _ = fs::remove_file(one); }
            return Err(Problem::new("没有录到任何画面", "Nothing was recorded"));
        }
        let done = self.close(host);
        mark_ours(&self.file);
        if quick { return Ok(()) }
        // 收得不好也能救：分段写的，前面的都在
        let chapters = self.state.lock().unwrap().chapters.clone();
        let mended = mend(&self.file, &chapters);
        if capture_win::film::mp4::read(&self.file).is_some_and(|m| m.seconds > 0.0) { return Ok(()) }
        done.and(mended)
    }
}
/// 这个文件夹所在的盘还剩多少。
pub fn free(folder: &Path) -> Option<u64> {
    let mut left = 0;
    // SAFETY: 只写进 `left`
    unsafe { windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(&windows::core::HSTRING::from(folder), Some(&mut left), None, None) }.ok()?;
    Some(left)
}
