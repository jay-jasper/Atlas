//! 正在放什么，和替用户按播放、下一首。用系统的媒体控制（音量旁边那个小窗用的就是它），应用自己报的才有。

use std::{collections::HashMap, hash::{DefaultHasher, Hash, Hasher}, thread::sleep, time::{Duration, Instant}};

use image::{RgbaImage, imageops::{self, FilterType}};
use serde_json::{Value, json};
use windows::{
    Media::Control::{GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager, GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status},
    Storage::Streams::IRandomAccessStream,
    Win32::{
        Foundation::SIZE,
        Graphics::Gdi::DeleteObject,
        Storage::EnhancedStorage::PKEY_Link_TargetParsingPath,
        System::Com::CoTaskMemFree,
        UI::Shell::{IShellItem, IShellItem2, IShellItemImageFactory, SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY, SIIGBF_ICONONLY, SIIGBF_RESIZETOFIT},
    },
    core::{HSTRING, Interface, PWSTR},
};

use super::{Job, image::{Picture, data_url, from_bitmap}, making::*, once, stays};
use crate::{Done, Work};

type Sys<T> = windows::core::Result<T>;

fn manager() -> Sys<Manager> {
    Manager::RequestAsync()?.join()
}
/// 居中放进一个方的里面，直接给界面显示。
fn square(image: &RgbaImage, side: u32) -> Option<String> {
    let scale = f64::from(side) / f64::from(image.width().max(image.height()).max(1));
    let to = |n: u32| ((f64::from(n) * scale).round() as u32).clamp(1, side);
    let (w, h) = (to(image.width()), to(image.height()));
    let mut whole = RgbaImage::new(side, side);
    imageops::overlay(&mut whole, &imageops::resize(image, w, h, FilterType::CatmullRom), i64::from(side - w) / 2, i64::from(side - h) / 2);
    data_url(&whole, &Default::default())
}

fn take(text: Sys<PWSTR>) -> Option<String> {
    let text = text.ok()?;
    // SAFETY: 系统给的以零结尾的字，读完还给它
    unsafe {
        let found = text.to_string().ok();
        CoTaskMemFree(Some(text.0.cast()));
        found.filter(|text| !text.is_empty())
    }
}
/// 一个应用叫什么、图标、程序在哪。
fn shown(place: &str) -> Option<(String, Option<String>, Option<String>)> {
    // SAFETY: 都是刚拿到的零件；位图用完放掉
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(place), None).ok()?;
        let name = take(item.GetDisplayName(SIGDN_NORMALDISPLAY))?;
        let target = item.cast::<IShellItem2>().ok().and_then(|item| take(item.GetString(&PKEY_Link_TargetParsingPath)));
        let icon = item.cast::<IShellItemImageFactory>().ok().and_then(|item| item.GetImage(SIZE { cx: 48, cy: 48 }, SIIGBF_RESIZETOFIT | SIIGBF_ICONONLY).ok()).and_then(|bitmap| {
            let image = from_bitmap(bitmap).ok();
            _ = DeleteObject(bitmap.into());
            square(&image?, 48)
        });
        Some((name, icon, target))
    }
}
/// 是哪个应用在放。编号和 `atlas-native` 的 `win/apps.rs` 算的一样：开始菜单里指着哪个程序就用它的文件名，商店应用用系统给的编号。
/// 网页播放时报的是浏览器。
fn player(id: &str) -> Value {
    let file = |path: &str| path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase();
    if let Some((name, icon, target)) = shown(&format!("shell:AppsFolder\\{id}")) {
        return json!({ "id": target.map_or(id.to_owned(), |target| file(&target)), "name": name, "icon": icon.unwrap_or_default() });
    }
    // 没进开始菜单的，报的是程序文件的名字或位置：看正在开着的
    let own = file(id);
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, sysinfo::ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::Always));
    let path = system.processes().values().filter_map(|one| one.exe()).find(|path| file(&path.to_string_lossy()) == own);
    match path.and_then(|path| shown(&plain(path).to_string_lossy())) {
        Some((name, icon, _)) => json!({ "id": own, "name": name.strip_suffix(".exe").unwrap_or(&name), "icon": icon.unwrap_or_default() }),
        None => json!({ "id": if own.ends_with(".exe") { &own } else { id } }),
    }
}

/// 上次看到的封面。
#[derive(Default)]
struct Art {
    song: String,
    hash: Option<u64>,
    /// 换歌以后封面常常晚一点才到，头几秒多看几次。
    since: Option<Instant>,
    looked: Option<Instant>,
}
fn cover(session: &Session) -> Sys<Vec<u8>> {
    let stream = session.TryGetMediaPropertiesAsync()?.join()?.Thumbnail()?.OpenReadAsync()?.join()?;
    all_of(&stream.cast::<IRandomAccessStream>()?)
}
impl Art {
    /// 换了就给新的两张：大的，和给小地方用的。没有封面是空的字。
    fn look(&mut self, session: &Session, song: &str) -> Option<(String, String)> {
        let fresh = song != self.song;
        if fresh {
            (self.song, self.since) = (song.to_owned(), Some(Instant::now()));
        }
        let wait = if self.since.is_some_and(|at| at.elapsed() < Duration::from_secs(6)) { 1 } else { 15 };
        if !fresh && self.looked.is_some_and(|at| at.elapsed() < Duration::from_secs(wait)) {
            return None;
        }
        self.looked = Some(Instant::now());
        let bytes = cover(session).unwrap_or_default();
        let mut hash = DefaultHasher::new();
        bytes.hash(&mut hash);
        let hash = hash.finish();
        if !fresh && self.hash == Some(hash) {
            return None;
        }
        self.hash = Some(hash);
        let image = Picture::of(bytes, "").and_then(|picture| picture.image(Some(640))).ok();
        let draw = |side: u32| image.as_ref().and_then(|image| square(image, side)).unwrap_or_default();
        Some((draw(320), draw(96)))
    }
}
/// 现在的样子，封面另外给。没有在放就没有。
fn now(session: &Session) -> Sys<Option<(Value, String)>> {
    let about = session.TryGetMediaPropertiesAsync()?.join()?;
    let text = |text: Sys<HSTRING>| text.ok().map(|text| text.to_string()).filter(|text| !text.is_empty());
    let (title, artist, album) = (text(about.Title()), text(about.Artist()), text(about.AlbumTitle()));
    if title.is_none() && artist.is_none() {
        return Ok(None);
    }
    let app = session.SourceAppUserModelId()?.to_string();
    let song = json!([title, artist, album, app]).to_string();
    let mut one = json!({ "title": title, "artist": artist, "album": album, "length": null, "at": null, "when": null, "rate": 0, "app": app });
    if let Ok(line) = session.GetTimelineProperties() {
        let (start, end, at, when) = (line.StartTime()?.Duration, line.EndTime()?.Duration, line.Position()?.Duration, line.LastUpdatedTime()?.UniversalTime);
        if end > start {
            one["length"] = json!((end - start) as f64 / 1e7);
        }
        // 从 1601 年数起的；不报进度的应用这里是零
        let when = (when - 116_444_736_000_000_000) as f64 / 1e7;
        if when > 0.0 {
            (one["at"], one["when"]) = (json!((at - start) as f64 / 1e7), json!(when));
        }
    }
    let playing = session.GetPlaybackInfo()?;
    if playing.PlaybackStatus()? == Status::Playing {
        one["rate"] = json!(playing.PlaybackRate().and_then(|rate| rate.Value()).ok().filter(|rate| *rate > 0.0).unwrap_or(1.0));
    }
    Ok(Some((one, song)))
}
/// 没变就不说；封面只在换了的时候带着。
fn listen(_: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let manager = manager().map_err(why)?;
    let (mut last, mut art, mut known) = (Value::Null, Art::default(), HashMap::<String, Value>::new());
    while !work.stopped() {
        // 应用正好退出时会问不到，当作没有在放
        let found = manager.GetCurrentSession().ok().and_then(|session| Some((now(&session).ok()??, session)));
        let (one, fresh) = match found {
            None => {
                art = Art::default();
                (json!({ "none": true }), None)
            }
            Some(((mut one, song), session)) => {
                let app = one["app"].as_str().unwrap_or_default().to_owned();
                let from = known.entry(app).or_insert_with_key(|app| player(app));
                (one["app"], one["from"]) = (from["id"].clone(), from.clone());
                (one, art.look(&session, &song))
            }
        };
        if one != last || fresh.is_some() {
            last = one.clone();
            let mut said = one;
            if let Some((cover, thumb)) = fresh {
                (said["cover"], said["thumb"]) = (cover.into(), thumb.into());
            }
            work.say(said);
        }
        for _ in 0..7 {
            if !work.stopped() {
                sleep(Duration::from_millis(100));
            }
        }
    }
    Ok(Value::Null)
}
/// `what` 是 `toggle`、`next`、`previous`；或者 `seek` 到第几秒。
fn press(data: &Value, _: &Work) -> Done {
    let _com = Com::open();
    let (seek, what) = (data["seek"].as_f64(), data["what"].as_str().unwrap_or_default());
    if seek.is_none() && !["toggle", "next", "previous"].contains(&what) {
        return Err(failed("what"));
    }
    let session = manager().map_err(why)?.GetCurrentSession().map_err(|_| failed("notPlaying"))?;
    let done = || -> Sys<bool> {
        match (seek, what) {
            (Some(at), _) => {
                let start = session.GetTimelineProperties().and_then(|line| line.StartTime()).map_or(0, |start| start.Duration);
                session.TryChangePlaybackPositionAsync(start + (at.max(0.0) * 1e7) as i64)?.join()
            }
            (_, "toggle") => session.TryTogglePlayPauseAsync()?.join(),
            (_, "next") => session.TrySkipNextAsync()?.join(),
            _ => session.TrySkipPreviousAsync()?.join(),
        }
    };
    if done().map_err(why)? { Ok(Value::Null) } else { Err(failed("playerRefused")) }
}

pub const JOBS: &[Job] = &[stays("media.onNow", listen), once("media.press", press)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn covers_are_square() {
        let made = square(&RgbaImage::from_pixel(40, 20, image::Rgba([9, 9, 9, 255])), 96).unwrap();
        assert!(made.starts_with("data:image/png;base64,"));
        assert!(square(&RgbaImage::from_pixel(1, 900, image::Rgba([9, 9, 9, 255])), 96).is_some());
    }
    #[test]
    fn stops_and_refuses_politely() {
        assert_eq!(press(&json!({ "what": "stop" }), &idle()), Err(failed("what")));
        let stopped = idle();
        stopped.stop();
        // 服务器版可能没有这一套，那就说出来
        assert!(listen(&json!({}), &stopped).is_ok_and(|done| done.is_null()) || listen(&json!({}), &stopped).unwrap_err().0.starts_with("failed:"));
    }
    #[test]
    fn knows_an_app_by_its_file() {
        let _com = Com::open();
        assert_eq!(player("Nothing-Here.exe")["id"], "nothing-here.exe");
        assert_eq!(player("Some.Store_app!App")["id"], "Some.Store_app!App");
    }
}
