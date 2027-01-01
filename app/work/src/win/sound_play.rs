//! 出声：系统的提示音，和用系统自带的声音念文字。没在真机上跑过。

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use serde_json::{Value, json};
use windows::{
    Media::SpeechSynthesis::{SpeechSynthesizer, VoiceInformation},
    Storage::Streams::DataReader,
    UI::Notifications::{ToastNotificationManager, ToastNotificationMode},
    Win32::{
        Media::Audio::*,
        System::SystemInformation::GetSystemWindowsDirectoryW,
    },
    core::{HSTRING, PCWSTR, Result},
};
use windows_future::{AsyncStatus, IAsyncOperation};

use super::{
    Job, once,
    sound::{Com, Way, find, text, trouble, usual},
    sound_rules::{Wave, voice, wave},
    stays,
};
use crate::{Done, Trouble, Work};

// —— 提示音

fn folder() -> PathBuf {
    let mut place = [0; 260];
    // SAFETY: 大小照实给了
    let length = unsafe { GetSystemWindowsDirectoryW(Some(&mut place)) } as usize;
    PathBuf::from(String::from_utf16_lossy(place.get(..length).unwrap_or_default())).join("Media")
}
fn all_names() -> std::result::Result<Vec<String>, Trouble> {
    let mut all: Vec<String> = std::fs::read_dir(folder())?
        .flatten()
        .map(|item| item.path())
        .filter(|path| path.extension().is_some_and(|end| end.eq_ignore_ascii_case("wav")))
        .filter_map(|path| Some(path.file_stem()?.to_string_lossy().into_owned()))
        .collect();
    all.sort();
    Ok(all)
}
fn names(_: &Value, _: &Work) -> Done {
    Ok(json!(all_names()?))
}
/// 专注、勿扰开着没有。Windows 11 22H2 起才问得到，以前的不知道，当成没开。
fn focused() -> bool {
    let mode = || ToastNotificationManager::GetDefault()?.NotificationMode();
    mode().is_ok_and(|mode| mode != ToastNotificationMode::Unrestricted)
}
/// 用系统放提示音的办法：音量跟着音量合成器里的“系统声音”，从默认设备出来。
fn play(data: &Value, _: &Work) -> Done {
    let name = text(data, "name")?;
    let _com = Com::new();
    let (sound, how) = if name == "system" {
        (HSTRING::from("SystemDefault"), SND_ALIAS)
    } else {
        // 只认名单里的，名字里夹着路径的就找不到
        if !all_names()?.iter().any(|one| one == name) {
            return Err(Trouble(format!("gone:{name}")));
        }
        (HSTRING::from(folder().join(format!("{name}.wav")).as_path()), SND_FILENAME)
    };
    if data["quiet"] == true && focused() {
        return Ok(json!(false));
    }
    // SAFETY: 系统马上抄走名字，自己在后面放
    Ok(json!(unsafe { PlaySoundW(PCWSTR(sound.as_ptr()), None, how | SND_SYSTEM | SND_ASYNC | SND_NODEFAULT) }.as_bool()))
}

// —— 念文字

/// 从系统现在用的喇叭放完一段。叫停了返回 `false`。
fn put_out(sound: &Wave, stopped: &dyn Fn() -> bool) -> std::result::Result<bool, Trouble> {
    let speaker = usual(Way::Out).and_then(|id| find(&id, Way::Out)).ok_or_else(|| Trouble("gone:speaker".into()))?;
    let whole = sound.channels * (sound.bits / 8);
    let format = WAVEFORMATEX { wFormatTag: sound.tag, nChannels: sound.channels, nSamplesPerSec: sound.rate, nAvgBytesPerSec: sound.rate * u32::from(whole), nBlockAlign: whole, wBitsPerSample: sound.bits, cbSize: 0 };
    let pour = || -> Result<bool> {
        // SAFETY: 每次只写空着的那么多；格式活到用完
        unsafe {
            let client = speaker.client()?;
            client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 2_000_000, 0, &format, None)?;
            let (size, to) = (client.GetBufferSize()?, client.GetService::<IAudioRenderClient>()?);
            let (mut left, mut started) = (sound.data, false);
            loop {
                if stopped() {
                    _ = client.Stop();
                    return Ok(false);
                }
                let waiting = client.GetCurrentPadding()?;
                if left.is_empty() && waiting == 0 {
                    _ = client.Stop();
                    return Ok(true);
                }
                let count = (size - waiting).min((left.len() / usize::from(whole)) as u32);
                if count > 0 {
                    let (part, rest) = left.split_at(count as usize * usize::from(whole));
                    std::ptr::copy_nonoverlapping(part.as_ptr(), to.GetBuffer(count)?, part.len());
                    to.ReleaseBuffer(count, 0)?;
                    left = rest;
                }
                if !started {
                    client.Start()?;
                    started = true;
                }
                thread::sleep(Duration::from_millis(10));
            }
        }
    };
    pour().map_err(|error| trouble(&error))
}

/// 等系统做完，叫停了就不等了。
fn wait<T: windows::core::RuntimeType + 'static>(doing: &IAsyncOperation<T>, stopped: &dyn Fn() -> bool) -> Result<Option<T>> {
    while doing.Status()? == AsyncStatus::Started {
        if stopped() {
            _ = doing.Cancel();
            return Ok(None);
        }
        thread::sleep(Duration::from_millis(5));
    }
    doing.GetResults().map(Some)
}
struct Voices {
    mouth: SpeechSynthesizer,
    all: Vec<VoiceInformation>,
    languages: Vec<String>,
    usual: Option<usize>,
}
impl Voices {
    fn new(speed: f64) -> Result<Self> {
        let mouth = SpeechSynthesizer::new()?;
        mouth.Options()?.SetSpeakingRate(speed)?;
        let all: Vec<_> = SpeechSynthesizer::AllVoices()?.into_iter().collect();
        let languages = all.iter().map(|one| one.Language().map(|tag| tag.to_string()).unwrap_or_default()).collect();
        let now = SpeechSynthesizer::DefaultVoice().and_then(|one| one.Id()).ok();
        let usual = all.iter().position(|one| one.Id().ok() == now);
        Ok(Self { mouth, all, languages, usual })
    }
    /// 念成一段声音。叫停了是空的。
    fn make(&self, text: &str, voice: Option<usize>, stopped: &dyn Fn() -> bool) -> Result<Option<Vec<u8>>> {
        if let Some(voice) = voice.or(self.usual).and_then(|n| self.all.get(n)) {
            self.mouth.SetVoice(voice)?;
        }
        let Some(stream) = wait(&self.mouth.SynthesizeTextToStreamAsync(&HSTRING::from(text))?, stopped)? else { return Ok(None) };
        let size = stream.Size()? as u32;
        let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
        reader.LoadAsync(size)?.join()?;
        let mut sound = vec![0; reader.UnconsumedBufferLength()? as usize];
        reader.ReadBytes(&mut sound)?;
        Ok(Some(sound))
    }
}
/// 一个工具一张嘴：又叫它念，前一段就停。放工具数据的文件夹一个工具一个，拿它认工具。
static MOUTHS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(Mutex::default);
/// `lines` 是切好的几句，从第 `from` 句念起；念到哪句说一声。
fn say(data: &Value, work: &Work) -> Done {
    let lines = data["lines"].as_array().filter(|lines| !lines.is_empty()).ok_or_else(|| Trouble("failed:lines".into()))?;
    let mine = Arc::new(AtomicBool::new(false));
    let tool = data["home"].as_str().unwrap_or_default().to_owned();
    if let Some(before) = MOUTHS.lock().unwrap_or_else(|e| e.into_inner()).insert(tool, mine.clone()) {
        before.store(true, Ordering::Relaxed);
    }
    let stopped = || work.stopped() || mine.load(Ordering::Relaxed);
    let _com = Com::new();
    // N 版 Windows 没有朗读
    let voices = Voices::new(data["speed"].as_f64().unwrap_or(1.0).clamp(0.5, 3.0)).map_err(|_| Trouble("unsupported:media.pack".into()))?;
    let chosen = data["voice"].as_str().and_then(|id| voices.all.iter().position(|one| one.Id().is_ok_and(|own| own == id)));
    let of = |line: &Value| chosen.or_else(|| voice(line["language"].as_str().unwrap_or("en"), &voices.languages, voices.usual));
    // 文章里夹一句没装的语言，用平时的声音凑合；整篇都没有，念出来也听不懂
    if lines.iter().all(|line| of(line).is_none()) {
        return Err(Trouble("unsupported:speech.voice".into()));
    }
    let from = data["from"].as_i64().unwrap_or(0).clamp(0, lines.len() as i64) as usize;
    for (n, line) in lines.iter().enumerate().skip(from) {
        if stopped() {
            break;
        }
        work.say(json!({ "at": n }));
        let Some(sound) = voices.make(line["text"].as_str().unwrap_or_default(), of(line), &stopped).map_err(|error| trouble(&error))? else { break };
        let sound = wave(&sound).ok_or_else(|| Trouble("unsupported:speech.voice".into()))?;
        if !put_out(&sound, &stopped)? {
            break;
        }
    }
    if stopped() { Err(Trouble("failed:stopped".into())) } else { Ok(json!(true)) }
}

pub const JOBS: &[Job] = &[once("sounds.names", names), once("sounds.play", play), stays("speech.say", say)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    /// 都不出声。
    #[test]
    fn knows_the_sounds() {
        assert!(folder().ends_with("Media"));
        assert!(names(&Value::Null, &idle()).is_ok_and(|all| all.is_array()) || !folder().exists());
        for bad in ["..\\notepad", "C:\\x", "nothing like this"] {
            assert!(play(&json!({ "name": bad }), &idle()).is_err());
        }
        assert_eq!(play(&json!({}), &idle()), Err(Trouble("failed:name".into())));
        let _com = Com::new();
        _ = focused();
    }

    #[test]
    fn makes_a_voice_without_playing_it() {
        let _com = Com::new();
        // 没装声音、N 版的机器上做不出来
        let Ok(voices) = Voices::new(1.5) else { return };
        if voices.all.is_empty() {
            return;
        }
        let made = voices.make("1 2 3", None, &|| false).unwrap().unwrap();
        assert!(wave(&made).is_some_and(|sound| !sound.data.is_empty()));
        assert!(voices.make("1 2 3", None, &|| true).unwrap().is_none_or(|made| !made.is_empty()));
    }

    #[test]
    fn says_what_is_wrong() {
        assert_eq!(say(&json!({ "lines": [] }), &idle()), Err(Trouble("failed:lines".into())));
        let work = idle();
        work.stop();
        assert!(say(&json!({ "lines": [{ "text": "x", "language": "en" }] }), &work).is_err(), "停了就不念");
    }
}
