//! 一直开着的预览。停着时画一张清楚的；放的时候声音归系统放，画面跟着它走，来不及就少几张，声音不停。
use std::{path::Path, process::exit, sync::mpsc::{Receiver, RecvTimeoutError, channel}, thread, time::{Duration, Instant}};

use capture_win::{film::{look::Loud, sound::Mixer}, win::{audio::Mouth, film}};
use serde_json::{Value, json};
use tool::{Problem, Result, say, tell};

use crate::edit::{Film, voices};

pub fn run() {
    let (send, words) = channel();
    thread::spawn(move || {
        film::ready();
        Preview::default().hear(&words);
    });
    tool::listen(|m| { let _ = send.send(m); });
    exit(0)
}
struct Play {
    mouth: Mouth,
    /// 从片子的第几秒放起。
    from: f64,
    /// 送出去几张、对方收到了几张。最多压着两张。
    sent: u64,
    seen: u64,
    next: Instant,
}
#[derive(Default)]
struct Preview {
    film: Option<Film>,
    play: Option<Play>,
    quiet: bool,
}
impl Preview {
    fn hear(&mut self, words: &Receiver<Value>) {
        loop {
            let first = match &self.play {
                Some(play) => match words.recv_timeout(play.next.saturating_duration_since(Instant::now())) { Ok(m) => Some(m), Err(RecvTimeoutError::Timeout) => None, Err(RecvTimeoutError::Disconnected) => return },
                None => match words.recv() { Ok(m) => Some(m), Err(_) => return },
            };
            let mut all: Vec<Value> = first.into_iter().collect();
            all.extend(words.try_iter());
            // 后面还有更新的，前面那张就不画了；但它带来的新改动不能丢
            let last = all.iter().rposition(|m| m["file"].is_string());
            let fresh = all.iter().any(|m| m["file"].is_string() && m["same"] != true);
            for (n, m) in all.into_iter().enumerate() {
                let done = if m["file"].is_string() { if Some(n) == last { self.show(&m, fresh) } else { Ok(()) } } else { self.told(&m) };
                if let Err(problem) = done { tell(&json!({ "problem": problem.0 })) }
            }
            if let Err(problem) = self.frame() { self.play = None; tell(&json!({ "problem": problem.0 })) }
        }
    }
    fn told(&mut self, m: &Value) -> Result<()> {
        if let (Some(n), Some(play)) = (m["seen"].as_u64(), &mut self.play) { play.seen = play.seen.max(n.min(play.sent)) }
        self.settings(m);
        if let (Some(film), Some(x), Some(y)) = (&self.film, m["spot"][0].as_f64(), m["spot"][1].as_f64()) { tell(&json!({ "spot": film.spot(x, y, m["at"].as_f64().unwrap_or(0.0)) })) }
        Ok(())
    }
    /// 放着的时候调音量、静音，不用从头来。
    fn settings(&mut self, m: &Value) {
        if let Some(quiet) = m["quiet"].as_bool() { self.quiet = quiet; if let Some(play) = &self.play { play.mouth.quiet(quiet) } }
        if let (Some(film), true) = (&self.film, m["sound"].is_object()) { *film.loud.lock().unwrap() = Loud::of(&m["sound"]) }
    }
    fn show(&mut self, m: &Value, fresh: bool) -> Result<()> {
        self.play = None;
        self.settings(m);
        if fresh || self.film.is_none() {
            self.film = None;
            self.film = Some(Film::open(Path::new(m["file"].as_str().unwrap_or("")), &m["edit"])?);
        }
        let at = m["at"].as_f64().unwrap_or(0.0);
        let film = self.film.as_mut().ok_or_else(|| Problem::new("无法播放", "Couldn’t play the video"))?;
        if m["play"] != true { tell(&json!({ "image": film.still(at, 1440.0, 85)?, "at": at, "layout": film.layout(at) })); return Ok(()) }
        let from = film.cuts.out(at).min((film.cuts.total - 0.05).max(0.0));
        let (file, loud, cuts) = (film.file.clone(), film.loud.clone(), film.cuts.clone());
        let mouth = Mouth::play(self.quiet, move || {
            film::ready();
            // 声音读不出来也照样放画面，时间照静音走
            let mut mixer = Mixer::new(voices(&file).unwrap_or_default(), loud, cuts, from);
            Box::new(move |count| mixer.next(count).ok().flatten())
        });
        self.play = Some(Play { mouth, from, sent: 0, seen: 0, next: Instant::now() });
        Ok(())
    }
    /// 放着的时候每三十分之一秒看一次。
    fn frame(&mut self) -> Result<()> {
        let (Some(play), Some(film)) = (&mut self.play, &mut self.film) else { return Ok(()) };
        if play.next > Instant::now() { return Ok(()) }
        play.next = Instant::now() + Duration::from_millis(33);
        let out = play.from + play.mouth.seconds();
        if play.mouth.over() || out >= film.cuts.total {
            let to = film.cuts.parts.last().map_or(0.0, |p| p.to);
            self.play = None;
            tell(&json!({ "over": true, "at": to }));
            return Ok(());
        }
        if play.sent - play.seen >= 2 { return Ok(()) }
        let t = film.cuts.source(out);
        let image = film.still(t, 1200.0, 72).map_err(|p| Problem(format!("{}{}", say("无法播放：", "Couldn’t play the video: "), p.0)))?;
        play.sent += 1;
        tell(&json!({ "image": image, "at": t, "n": play.sent }));
        Ok(())
    }
}
