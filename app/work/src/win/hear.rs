//! 把声音变成字：听麦克风、电脑里的声音、一个应用，或者听完一个文件。认字的在 `models/hear.rs`，全在这台电脑上。
//! Mac 的在 `senses/Listening.swift`，说的话、答的样子都一样。没在真机上跑过。

use std::{
    path::Path,
    sync::mpsc::{RecvTimeoutError, channel},
    time::{Duration, Instant, SystemTime},
};

use serde_json::{Value, json};
use windows::Win32::Media::MediaFoundation::*;

use super::{Job, film::*, language_rules, making::{Com, failed, given, plain}, sound::clock, sound_devices::mic_allowed, sound_hear::{Ear, From, Heard}, sound_tape_rules::RATE, stays};
use crate::{Done, Trouble, Work, models::{self, fetch, hear::{Ears, LANGUAGES, Line, known, name, pieces}, live::{Live, Said}, packs, sound::{Resampler, mono}}};

/// 听写要的两包。
pub const PACKS: [&packs::Pack; 2] = [&packs::RUNTIME, &packs::SPEECH];

/// 给用户看的字写中文还是英文。
fn chinese(data: &Value) -> bool {
    data["language"].as_str().is_some_and(|language| language.starts_with("zh"))
}
/// 要听哪种话。`language` 到这里已经是工具自己的语言了，工具写的那个由 `main.rs` 留在 `hears` 里。
fn wanted(data: &Value) -> Option<&str> {
    data["hears"].as_str().filter(|one| !one.is_empty())
}
fn languages(data: &Value, _: &Work) -> Done {
    Ok(LANGUAGES.iter().map(|id| json!({ "id": id, "name": name(id, chinese(data)) })).collect())
}
/// 只问，不下载、不弹窗。麦克风在 Windows 上没有“还没问过”。
fn ready(data: &Value, _: &Work) -> Done {
    let home = models::home(data)?;
    let id = wanted(data).map_or_else(|| spoken(data["text"].as_str().unwrap_or_default()), str::to_owned);
    let pack = if known(&id).is_none() { "none" } else if fetch::left(&home, &PACKS) == 0 { "ready" } else { "download" };
    Ok(json!({ "language": id, "name": name(&id, chinese(data)), "pack": pack, "mic": if mic_allowed() { "yes" } else { "no" } }))
}
/// 这段字念出来是哪种话。
fn spoken(text: &str) -> String {
    match language_rules::detect(text, |_| false) {
        Some("zh-Hans" | "zh-Hant") => "zh-CN".into(),
        Some("ja") => "ja-JP".into(),
        Some("ko") => "ko-KR".into(),
        Some("en") | None => "en-US".into(),
        Some(other) => other.into(),
    }
}
/// 没下载就先下载，和 Mac 上一样。
pub fn prepare(home: &Path, language: &str, chinese: bool, work: &Work, step: &mut dyn FnMut(f64)) -> Result<(), Trouble> {
    known(language).ok_or_else(|| Trouble("unsupported:speech.language".into()))?;
    fetch::fetch(home, &PACKS, work, step).map_err(|Trouble(code)| {
        let say = |zh: &str, en: &str| Trouble(format!("failed:speech.download {}", if chinese { zh } else { en }));
        match code.as_str() {
            "failed:stopped" => Trouble(code),
            "limit:disk" => Trouble(code),
            "failed:timeout" => say("等太久了", "it took too long"),
            "failed:sum" => say("收到的文件不对", "the file didn’t match"),
            code if code.starts_with("failed:status") => say("对方没给", "the server refused"),
            _ => say("连不上，看看网络", "couldn’t connect"),
        }
    })
}
fn fetch_language(data: &Value, work: &Work) -> Done {
    prepare(&models::home(data)?, wanted(data).unwrap_or_default(), chinese(data), work, &mut |at| work.progress(json!(at)))?;
    Ok(Value::Null)
}
pub fn hints(data: &Value) -> Vec<String> {
    data["words"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).take(100).collect()
}

fn listen(data: &Value, work: &Work) -> Done {
    if data["path"].is_string() { file(data, work) } else { live(data, work) }
}

/// 开着的时候叫它干什么。
pub enum Order {
    Hold(bool),
    /// 说完了，最后半句也定下来。
    Finish,
}
/// 听到叫停为止。`orders` 问有没有新的吩咐，`say` 说听到了什么。
pub fn follow(ears: Ears, from: From, work: &Work, orders: &mut dyn FnMut() -> Vec<Order>, began: &mut dyn FnMut(), say: &mut dyn FnMut(Said)) -> Result<(), Trouble> {
    const EVERY: Duration = Duration::from_millis(100);
    let (to, heard) = channel::<Heard>();
    // 电脑的声音按两个声道要，和录音一样，再合成一个
    let channels = if matches!(from, From::Mic(_)) { 1 } else { 2 };
    let ear = Ear::open(from, channels, move |part| _ = to.send(part))?;
    let put = |live: &mut Live<Ears>, part: Heard| live.put(part.source, &mono(&part.samples, usize::from(channels)), part.at);
    began();
    let mut live = Live::new(ears, RATE, clock());
    let wall = || SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs_f64();
    let mut next = Instant::now() + EVERY;
    loop {
        if work.stopped() {
            return Err(failed("stopped"));
        }
        for order in orders() {
            match order {
                Order::Hold(yes) => live.hold(yes, say),
                Order::Finish => {
                    drop(ear);
                    heard.try_iter().for_each(|part| put(&mut live, part));
                    return live.finish(clock(), wall(), say);
                }
            }
        }
        match heard.recv_timeout(next.saturating_duration_since(Instant::now())) {
            Ok(part) => put(&mut live, part),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err(failed("broken")),
        }
        if Instant::now() >= next {
            next = Instant::now() + EVERY;
            live.tick(clock(), wall(), say)?;
        }
    }
}
fn live(data: &Value, work: &Work) -> Done {
    // 听不了的先说，别等下载完了才说
    let from = From::read(data, "mic")?;
    let home = models::home(data)?;
    prepare(&home, wanted(data).unwrap_or("en-US"), chinese(data), work, &mut |at| work.progress(json!(at)))?;
    let ears = Ears::open(&home, &hints(data))?;
    let mut orders = || work.told().iter().filter_map(|said| match said["do"].as_str()? {
        "pause" => Some(Order::Hold(true)),
        "resume" => Some(Order::Hold(false)),
        "finish" => Some(Order::Finish),
        _ => None,
    }).collect();
    follow(ears, from, work, &mut orders, &mut || work.say(json!({ "began": true })), &mut |said| match said {
        Said::Part(text) => work.say(json!({ "part": text })),
        Said::Line(line) => work.say(json!({ "line": { "from": line.from * 1000.0, "to": line.to * 1000.0, "text": line.text } })),
        Said::Level(level) => work.say(json!({ "level": level })),
        Said::Paused(paused) => work.say(json!({ "paused": paused })),
        Said::Silent => {}
    })?;
    Ok(Value::Null)
}

/// 听完一个文件，一次给全部。没写语言就看听出来的是哪种字。
fn file(data: &Value, work: &Work) -> Done {
    let (path, home) = (given(data, "path")?, models::home(data)?);
    let fresh = fetch::left(&home, &PACKS) > 0;
    prepare(&home, wanted(data).unwrap_or("en-US"), chinese(data), work, &mut |at| work.progress(json!(at / 2.0)))?;
    let mut ears = Ears::open(&home, &hints(data))?;
    let mut lines: Vec<Line> = vec![];
    let mut told = Instant::now();
    decode(&path, &mut |samples, at| {
        if work.stopped() {
            return Err(failed("stopped"));
        }
        ears.feed(samples, &mut |line, sure| if sure { lines.push(line) })?;
        if told.elapsed() > Duration::from_millis(200) {
            told = Instant::now();
            work.progress(json!(if fresh { 0.5 + at / 2.0 } else { at }.min(0.99)));
        }
        Ok(())
    })?;
    ears.finish(&mut |line, sure| if sure { lines.push(line) })?;
    if lines.is_empty() {
        return Err(failed("sound.silent"));
    }
    let id = wanted(data).map_or_else(|| spoken(&lines.iter().map(|line| line.text.as_str()).collect::<Vec<_>>().join(" ")), str::to_owned);
    let round = |n: f64| (n * 1000.0).round() / 1000.0;
    let lines: Vec<Vec<Value>> = lines.iter().map(|line| pieces(line).iter().map(|one| json!([round(one.from), round(one.to), one.text])).collect()).collect();
    Ok(json!({ "language": id, "name": name(&id, chinese(data)), "lines": lines }))
}

/// 声音或视频文件里的第一路声音，换成一个声道、每秒 16000 个，一块一块给；后面那个数是读到几成了。
fn decode(path: &Path, each: &mut dyn FnMut(&[f32], f64) -> Result<(), Trouble>) -> Result<(), Trouble> {
    let _com = Com::open();
    let _mf = Mf::open()?;
    let bad = |_| failed("sound.open");
    let options = attributes(&[]).map_err(bad)?;
    let reader = read_file(&open_file(&plain(path)).map_err(bad)?, &options).map_err(bad)?;
    // SAFETY: 都是刚拿到的零件，编号是它自己报的；只读几个数
    let (n, rate, channels, whole) = unsafe {
        let found = (0..64).map_while(|n| match reader.GetNativeMediaType(n, 0) {
            Err(error) if error.code() == MF_E_INVALIDSTREAMNUMBER => None,
            other => Some((n, other.ok())),
        }).find_map(|(n, kind)| Some((n, kind.filter(|kind| kind.GetMajorType().is_ok_and(|major| major == MFMediaType_Audio))?)));
        let (n, native) = found.ok_or_else(|| failed("sound.none"))?;
        let number = |name| native.GetUINT32(name).unwrap_or(0);
        let (rate, channels) = (number(&MF_MT_AUDIO_SAMPLES_PER_SECOND).max(8000), number(&MF_MT_AUDIO_NUM_CHANNELS).clamp(1, 8));
        // 只让它解码，每秒多少个由我们换：系统的不一定肯换
        let want = kind(MFMediaType_Audio, MFAudioFormat_PCM, &[
            (MF_MT_AUDIO_BITS_PER_SAMPLE, 16), (MF_MT_AUDIO_SAMPLES_PER_SECOND, rate), (MF_MT_AUDIO_NUM_CHANNELS, channels),
            (MF_MT_AUDIO_BLOCK_ALIGNMENT, channels * 2), (MF_MT_AUDIO_AVG_BYTES_PER_SECOND, rate * channels * 2), (MF_MT_ALL_SAMPLES_INDEPENDENT, 1),
        ]).map_err(bad)?;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false).map_err(bad)?;
        reader.SetStreamSelection(n, true).map_err(bad)?;
        reader.SetCurrentMediaType(n, None, &want).map_err(bad)?;
        // 真的给的是什么，以它说的为准
        let now = reader.GetCurrentMediaType(n).map_err(bad)?;
        let whole = reader.GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION).ok().and_then(|one| u64::try_from(&one).ok()).unwrap_or(0) as f64 / 1e7;
        (n, now.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND).unwrap_or(rate), now.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS).unwrap_or(channels), whole)
    };
    let (mut way, mut frames) = (Resampler::new(rate), 0u64);
    loop {
        let got = next(&reader, n).map_err(bad)?;
        if got.is(MF_SOURCE_READERF_ERROR) {
            return Err(failed("sound.open"));
        }
        if let Some(sample) = &got.sample {
            let samples: Vec<f32> = with(sample, |bytes| bytes.chunks_exact(2).map(|two| f32::from(i16::from_le_bytes([two[0], two[1]])) / 32768.0).collect()).map_err(bad)?;
            let at = got.time.max(0) as f64 / 1e7;
            // 视频里的声音可能晚一点才开始，中间也可能缺一段，空着的补上，时间才对得齐
            let due = (at * f64::from(rate)) as u64;
            if due > frames + u64::from(rate) / 10 && due - frames < u64::from(rate) * 600 {
                each(&way.put(&vec![0.0; (due - frames) as usize]), at / whole.max(0.1))?;
                frames = due;
            }
            let one = mono(&samples, channels as usize);
            frames += one.len() as u64;
            each(&way.put(&one), (at / whole.max(0.1)).min(1.0))?;
        }
        if got.is(MF_SOURCE_READERF_ENDOFSTREAM) {
            return Ok(());
        }
    }
}

/// 下载、听都要等很久，不占“同时最多做几件”的名额。
pub const JOBS: &[Job] = &[stays("speech.languages", languages), stays("speech.ready", ready), stays("speech.fetch", fetch_language), stays("speech.listen", listen)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn says_what_it_can_hear() {
        let (_kept, base) = scratch("win-hear");
        let ask = |more: Value| {
            let mut data = json!({ "models": base, "language": "zh-Hans" });
            more.as_object().unwrap().iter().for_each(|(key, value)| data[key] = value.clone());
            ready(&data, &idle()).unwrap()
        };
        assert_eq!(languages(&json!({ "language": "en" }), &idle()).unwrap(), json!([{ "id": "en-US", "name": "English (United States)" }, { "id": "zh-CN", "name": "Chinese (China mainland)" }]));
        assert_eq!((&ask(json!({ "hears": "zh-CN" }))["pack"], &ask(json!({ "hears": "fr-FR" }))["pack"]), (&json!("download"), &json!("none")));
        assert_eq!((&ask(json!({ "text": "今天开会" }))["language"], &ask(json!({ "text": "Hello there" }))["language"]), (&json!("zh-CN"), &json!("en-US")));
        assert_eq!(fetch_language(&json!({ "models": base, "hears": "fr-FR" }), &idle()), Err(Trouble("unsupported:speech.language".into())));
    }

    /// 自己写一个 WAV，看解出来的长短和响度对不对。没有媒体功能包的系统上只看有没有照实说。
    #[test]
    fn reads_a_sound_file() {
        let (_kept, base) = scratch("win-hear-file");
        let path = base.join("音.wav");
        let sound: Vec<u8> = (0..44_100).flat_map(|n| { let x = ((n as f32 * 0.05).sin() * 16_000.0) as i16; [x, x] }).flat_map(i16::to_le_bytes).collect();
        let mut file = b"RIFF".to_vec();
        file.extend((36 + sound.len() as u32).to_le_bytes());
        file.extend(b"WAVEfmt ");
        file.extend([16u32.to_le_bytes(), 0x0002_0001u32.to_le_bytes(), 44_100u32.to_le_bytes(), 176_400u32.to_le_bytes(), 0x0010_0004u32.to_le_bytes()].concat());
        file.extend(b"data");
        file.extend((sound.len() as u32).to_le_bytes());
        file.extend(sound);
        std::fs::write(&path, file).unwrap();
        let mut all = vec![];
        match decode(&path, &mut |part, _| { all.extend_from_slice(part); Ok(()) }) {
            Ok(()) => {
                assert!((all.len() as i32 - 16_000).abs() < 400, "{}", all.len());
                assert!((all.iter().fold(0.0f32, |top, x| top.max(x.abs())) - 0.49).abs() < 0.03);
            }
            Err(error) => assert_eq!(error, failed("needsCodec Media")),
        }
        std::fs::write(&path, "不是声音").unwrap();
        assert!(decode(&path, &mut |_, _| Ok(())).is_err());
    }
}
