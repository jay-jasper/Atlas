//! 视频：看多长多大、压小成 MP4、只留声音、剪一段变成动图。用系统的 Media Foundation，算的在 `media_rules.rs`。
//! 能打开哪些看系统装了什么：HEVC、AV1 要装微软商店里的扩展。Mac 的在 `senses/Films.swift`。

use std::{fs, path::Path};

use serde_json::{Value, json};
use windows::{
    Win32::{Media::MediaFoundation::*, System::Com::StructuredStorage::PROPVARIANT},
    core::GUID,
};

use super::{Job, film::*, making::*, media_rules::{self as rules, Film, Gif, Shrink}, stays};
use crate::{Done, Trouble, Work};

/// 一次只压一个；`peeks` 是等着看的小活，不排在它后面。

const ALL: u32 = MF_SOURCE_READER_ALL_STREAMS.0 as u32;
const ANY: u32 = MF_SOURCE_READER_ANY_STREAM.0 as u32;
/// 系统的时间一格是千万分之一秒。
const TICKS: f64 = 1e7;

/// 打开了的一个文件。
struct Reel {
    reader: IMFSourceReader,
    film: Film,
    picture: Option<(u32, IMFMediaType)>,
    sound: Option<(u32, IMFMediaType)>,
}
/// 读不了多半是少解码的扩展，说出是哪种。
fn missing(kind: &IMFMediaType) -> Trouble {
    // SAFETY: 只读一个编号
    let sub = unsafe { kind.GetGUID(&MF_MT_SUBTYPE) }.unwrap_or_default();
    let four: String = sub.data1.to_le_bytes().iter().map(|b| *b as char).filter(char::is_ascii_alphanumeric).collect();
    failed(&format!("needsCodec {}", match four.to_uppercase().as_str() { "HEVC" | "HVC1" | "HEV1" => "HEVC", "AV01" => "AV1", "VP90" => "VP9", "" => "Media", other => other }))
}
impl Reel {
    fn open(path: &Path) -> Result<Self, Trouble> {
        let bad = |_| failed("unreadable");
        // 缩放、换颜色都让它做
        let options = attributes(&[(MF_SOURCE_READER_ENABLE_ADVANCED_VIDEO_PROCESSING, 1)]).map_err(why)?;
        // SAFETY: 都是刚拿到的零件；几个数写错了系统会说
        unsafe {
            let reader = read_file(&open_file(&plain(path)).map_err(why)?, &options).map_err(bad)?;
            let mut reel = Self { film: Film { fps: 30.0, ..Film::default() }, picture: None, sound: None, reader };
            reel.film.seconds = reel.reader.GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION).ok().and_then(|one| u64::try_from(&one).ok()).unwrap_or(0) as f64 / TICKS;
            for n in 0..64 {
                let one = match reel.reader.GetNativeMediaType(n, 0) {
                    Ok(one) => one,
                    Err(error) if error.code() == MF_E_INVALIDSTREAMNUMBER => break,
                    Err(_) => continue,
                };
                let major = one.GetMajorType().unwrap_or_default();
                if major == MFMediaType_Audio && reel.sound.is_none() {
                    (reel.film.sound, reel.sound) = (true, Some((n, one)));
                } else if major == MFMediaType_Video && reel.picture.is_none() {
                    (reel.film.width, reel.film.height) = apart(one.GetUINT64(&MF_MT_FRAME_SIZE).unwrap_or(0));
                    let (up, down) = apart(one.GetUINT64(&MF_MT_FRAME_RATE).unwrap_or(0));
                    if up > 0 && down > 0 {
                        reel.film.fps = f64::from(up) / f64::from(down);
                    }
                    reel.film.turn = one.GetUINT32(&MF_MT_VIDEO_ROTATION).unwrap_or(0) % 360;
                    reel.film.bits = one.GetUINT32(&MF_MT_AVG_BITRATE).unwrap_or(0).into();
                    if reel.film.width > 0 && reel.film.height > 0 {
                        reel.picture = Some((n, one));
                    }
                }
            }
            if reel.film.bits <= 0.0 && reel.film.seconds > 0.0 {
                reel.film.bits = path.metadata().map_or(0.0, |about| about.len() as f64) * 8.0 / reel.film.seconds;
            }
            Ok(reel)
        }
    }
    /// 有画面的才行。
    fn pictured(path: &Path) -> Result<(Self, u32, IMFMediaType), Trouble> {
        let reel = Self::open(path)?;
        let (n, native) = reel.picture.clone().filter(|_| reel.film.seconds > 0.0).ok_or_else(|| failed("noPicture"))?;
        Ok((reel, n, native))
    }
    /// 只读这几路。
    fn only(&self, all: &[u32]) -> Sys<()> {
        // SAFETY: 编号都是它自己报的
        unsafe {
            self.reader.SetStreamSelection(ALL, false)?;
            all.iter().try_for_each(|n| self.reader.SetStreamSelection(*n, true))
        }
    }
    /// 要什么样的画面。方向写成和原来一样，系统就不会自己转，由我们记着。
    fn ask(&self, n: u32, native: &IMFMediaType, sub: GUID, (width, height): (u32, u32)) -> Result<(), Trouble> {
        let done = || -> Sys<()> {
            let want = kind(MFMediaType_Video, sub, &[(MF_MT_VIDEO_ROTATION, self.film.turn), (MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)])?;
            alike(native, &want)?;
            // SAFETY: 刚建好的零件
            unsafe {
                want.SetUINT64(&MF_MT_FRAME_SIZE, pair(width, height))?;
                self.reader.SetCurrentMediaType(n, None, &want)
            }
        };
        done().map_err(|_| missing(native))
    }
}
/// 帧率、像素的形状、是哪种颜色，照原来的写。HDR 的靠这几项认得出来。
fn alike(from: &IMFMediaType, to: &IMFMediaType) -> Sys<()> {
    // SAFETY: 有才抄
    unsafe {
        for name in [MF_MT_FRAME_RATE, MF_MT_PIXEL_ASPECT_RATIO] {
            if let Ok(value) = from.GetUINT64(&name) {
                to.SetUINT64(&name, value)?;
            }
        }
        for name in [MF_MT_VIDEO_PRIMARIES, MF_MT_TRANSFER_FUNCTION, MF_MT_YUV_MATRIX] {
            if let Ok(value) = from.GetUINT32(&name) {
                to.SetUINT32(&name, value)?;
            }
        }
        Ok(())
    }
}

fn info(data: &Value, _: &Work) -> Done {
    let _com = Com::open();
    let _mf = Mf::open()?;
    let reel = Reel::open(&given(data, "path")?)?;
    let mut found = json!({ "seconds": reel.film.seconds, "sound": reel.film.sound });
    if reel.picture.is_some() {
        let (width, height) = reel.film.upright();
        (found["width"], found["height"]) = (width.into(), height.into());
    }
    Ok(found)
}
fn convert(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let _mf = Mf::open()?;
    let (path, place, mut step) = (given(data, "path")?, Place::of(data)?, Steps::new(work));
    match data["as"].as_str() {
        Some("mp4") => small(&path, &place, &Shrink::of(data), &mut step),
        Some("m4a") => sound(&path, &place, &mut step),
        Some("gif") => gif(&path, &place, data, &mut step),
        _ => Err(failed("as")),
    }
}

/// 声音：解成 PCM 再压成 AAC。
fn hear(reel: &Reel, n: u32, native: &IMFMediaType, rate: u32, channels: u32) -> Result<IMFMediaType, Trouble> {
    let done = || -> Sys<IMFMediaType> {
        let want = kind(MFMediaType_Audio, MFAudioFormat_PCM, &[
            (MF_MT_AUDIO_BITS_PER_SAMPLE, 16), (MF_MT_AUDIO_SAMPLES_PER_SECOND, rate), (MF_MT_AUDIO_NUM_CHANNELS, channels),
            (MF_MT_AUDIO_BLOCK_ALIGNMENT, channels * 2), (MF_MT_AUDIO_AVG_BYTES_PER_SECOND, rate * channels * 2), (MF_MT_ALL_SAMPLES_INDEPENDENT, 1),
        ])?;
        // SAFETY: 刚建好的零件
        unsafe {
            reel.reader.SetCurrentMediaType(n, None, &want)?;
            reel.reader.GetCurrentMediaType(n)
        }
    };
    done().map_err(|_| missing(native))
}
/// `bytes` 是每秒多少字节，系统只收 12000、16000、20000、24000。
fn aac(rate: u32, channels: u32, bytes: u32) -> Sys<IMFMediaType> {
    kind(MFMediaType_Audio, MFAudioFormat_AAC, &[(MF_MT_AUDIO_BITS_PER_SAMPLE, 16), (MF_MT_AUDIO_SAMPLES_PER_SECOND, rate), (MF_MT_AUDIO_NUM_CHANNELS, channels), (MF_MT_AUDIO_AVG_BYTES_PER_SECOND, bytes), (MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION, 0x29)])
}
/// 一路：读的编号、压成什么、送进去的是什么。
type Track = (u32, IMFMediaType, IMFMediaType);
/// 边读边写，说做到哪了。`tracks` 里第一路是看进度的那路。
fn pour(reel: &Reel, tracks: &[Track], file: &Path, hardware: bool, step: &mut Steps) -> Result<(), Trouble> {
    let options = attributes(&[(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, hardware.into()), (MF_MPEG4SINK_MOOV_BEFORE_MDAT, 1)]).map_err(why)?;
    let coded = |_| failed("needsCodec");
    // SAFETY: 都是刚拿到的零件，编号是它们自己给的
    unsafe {
        options.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4).map_err(why)?;
        let writer = write_file(&plain(file), &options).map_err(why)?;
        let mut into = vec![];
        for (n, out, given) in tracks {
            let to = writer.AddStream(out).map_err(coded)?;
            writer.SetInputMediaType(to, given, None).map_err(coded)?;
            into.push((*n, to));
        }
        writer.BeginWriting().map_err(coded)?;
        let mut left = into.len();
        while left > 0 {
            let got = next(&reel.reader, ANY).map_err(|_| failed("unreadable"))?;
            if got.is(MF_SOURCE_READERF_ERROR) {
                return Err(failed("unreadable"));
            }
            let Some((_, to)) = into.iter().find(|one| one.0 == got.stream) else { continue };
            if got.is(MF_SOURCE_READERF_STREAMTICK) {
                writer.SendStreamTick(*to, got.time).map_err(why)?;
            }
            if let Some(sample) = &got.sample {
                writer.WriteSample(*to, sample).map_err(why)?;
            }
            if got.is(MF_SOURCE_READERF_ENDOFSTREAM) {
                writer.NotifyEndOfSegment(*to).map_err(why)?;
                left -= 1;
            }
            // 每次都看是不是不要了，进度只看第一路
            step.at(if got.stream == tracks[0].0 { got.time as f64 / TICKS / reel.film.seconds.max(0.1) } else { step.last() })?;
        }
        writer.Finalize().map_err(|error| if why(error.clone()) == Trouble("limit:disk".into()) { why(error) } else { failed("notWritten") })
    }
}
fn sound(path: &Path, place: &Place, step: &mut Steps) -> Done {
    let reel = Reel::open(path)?;
    let (n, native) = reel.sound.clone().ok_or_else(|| failed("noSound"))?;
    reel.only(&[n]).map_err(why)?;
    // SAFETY: 只读两个数
    let (rate, channels) = unsafe { (native.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND).unwrap_or(48_000), native.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS).unwrap_or(2)) };
    let (rate, channels) = (if rate == 44_100 { rate } else { 48_000 }, channels.clamp(1, 2));
    let given = hear(&reel, n, &native, rate, channels)?;
    let out = aac(rate, channels, if channels == 1 { 16_000 } else { 24_000 }).map_err(why)?;
    let draft = place.draft("m4a")?;
    pour(&reel, &[(n, out, given)], &draft.file, false, step).map_err(|error| named(error, "AAC"))?;
    drop(reel);
    Ok(made(&place.keep(&draft, "m4a")?, Value::Null))
}
/// 压的时候少了哪种编码。
fn named(error: Trouble, codec: &str) -> Trouble {
    if error.0 == "failed:needsCodec" { failed(&format!("needsCodec {codec}")) } else { error }
}
fn small(path: &Path, place: &Place, plan: &Shrink, step: &mut Steps) -> Done {
    let old = path.metadata()?.len();
    let mut now = *plan;
    let mut draft = place.draft("mp4")?;
    squeezed(path, &now, &draft.file, step)?;
    // 编码器有时会超一点，按比例再来一次
    for _ in 0..2 {
        if plan.limit <= 0.0 || draft.size() as f64 <= plan.limit {
            break;
        }
        now.limit *= plan.limit / draft.size() as f64 * 0.95;
        draft = place.draft("mp4")?;
        squeezed(path, &now, &draft.file, step)?;
    }
    if plan.limit > 0.0 && draft.size() as f64 > plan.limit {
        return Err(failed("notSmallEnough"));
    }
    // 本来就是 MP4，又没变小，就不多放一份
    if draft.size() >= old && path.extension().is_some_and(|end| end.eq_ignore_ascii_case("mp4")) {
        return Ok(Value::Null);
    }
    Ok(made(&place.keep(&draft, "mp4")?, json!({ "old": old })))
}
fn squeezed(path: &Path, plan: &Shrink, file: &Path, step: &mut Steps) -> Result<(), Trouble> {
    // 显卡的编码器快，但有的收不下这个大小，有的写到一半才说；不行就换系统自己的
    let first = once_through(path, plan, file, true, step);
    let again = first.as_ref().is_err_and(|error| ["failed:needsCodec", "failed:notWritten"].contains(&error.0.as_str()) || error.0.starts_with("failed:said"));
    if !again {
        return first;
    }
    _ = fs::remove_file(file);
    once_through(path, plan, file, false, step).map_err(|error| named(error, if plan.hevc { "HEVC" } else { "H.264" }))
}
fn once_through(path: &Path, plan: &Shrink, file: &Path, hardware: bool, step: &mut Steps) -> Result<(), Trouble> {
    let (reel, n, native) = Reel::pictured(path)?;
    let (width, height, bits) = plan.plan(&reel.film).map_err(Trouble)?;
    // SAFETY: 只读一个数
    let light = unsafe { native.GetUINT32(&MF_MT_TRANSFER_FUNCTION) }.unwrap_or(0) as i32;
    // HDR 的留 10 位；H.264 只有 8 位，颜色的记号照样带着，放的时候才不会发灰
    let deep = plan.hevc && [MFVideoTransFunc_2084.0, MFVideoTransFunc_HLG.0].contains(&light);
    let heard = reel.sound.clone();
    reel.only(&[Some(n), heard.as_ref().map(|one| one.0)].into_iter().flatten().collect::<Vec<_>>()).map_err(why)?;
    reel.ask(n, &native, if deep { MFVideoFormat_P010 } else { MFVideoFormat_NV12 }, (width, height))?;
    let profile = if !plan.hevc { eAVEncH264VProfile_High.0 } else if deep { eAVEncH265VProfile_Main_420_10.0 } else { eAVEncH265VProfile_Main_420_8.0 };
    let film = || -> Sys<Track> {
        let out = kind(MFMediaType_Video, if plan.hevc { MFVideoFormat_HEVC } else { MFVideoFormat_H264 }, &[
            (MF_MT_AVG_BITRATE, bits), (MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32), (MF_MT_VIDEO_PROFILE, profile as u32),
            (MF_MT_VIDEO_ROTATION, reel.film.turn), (MF_MT_MAX_KEYFRAME_SPACING, (reel.film.fps * 4.0).round().max(1.0) as u32),
        ])?;
        alike(&native, &out)?;
        // SAFETY: 刚建好的零件
        unsafe {
            out.SetUINT64(&MF_MT_FRAME_SIZE, pair(width, height))?;
            if out.GetUINT64(&MF_MT_FRAME_RATE).is_err() {
                out.SetUINT64(&MF_MT_FRAME_RATE, pair(30, 1))?;
            }
            Ok((n, out, reel.reader.GetCurrentMediaType(n)?))
        }
    };
    let mut tracks = vec![film().map_err(why)?];
    if let Some((n, native)) = &heard {
        tracks.push((*n, aac(48_000, 2, 16_000).map_err(why)?, hear(&reel, *n, native, 48_000, 2)?));
    }
    pour(&reel, &tracks, file, hardware, step)
}

/// 照先后取几格，已经转正、裁好。从头顺着读，比一格格跳过去快。
fn frames(path: &Path, plan: &Gif, which: &[usize], mut each: impl FnMut(image::RgbaImage) -> Result<(), Trouble>) -> Result<(), Trouble> {
    let (reel, n, native) = Reel::pictured(path)?;
    reel.only(&[n]).map_err(why)?;
    let (w, h) = plan.frame();
    reel.ask(n, &native, MFVideoFormat_RGB32, if reel.film.turn % 180 == 90 { (h, w) } else { (w, h) })?;
    let shape = shape(&reel.reader, n).map_err(why)?;
    // 最后一格可能正好在结尾外面一点
    let mut times = which.iter().map(|n| plan.time(*n).min(reel.film.seconds - 0.05).max(0.0)).peekable();
    if let Some(first) = times.peek().filter(|first| **first > 0.0) {
        // SAFETY: 位置写成千万分之一秒；有的文件跳不了，就从头读
        _ = unsafe { reel.reader.SetCurrentPosition(&GUID::zeroed(), &PROPVARIANT::from((first * TICKS) as i64)) };
    }
    let mut last: Option<IMFSample> = None;
    while times.peek().is_some() {
        let got = next(&reel.reader, n).map_err(|_| failed("unreadable"))?;
        if got.is(MF_SOURCE_READERF_ERROR) {
            return Err(failed("unreadable"));
        }
        let ended = got.is(MF_SOURCE_READERF_ENDOFSTREAM);
        // 这一帧在那一刻以后，那一刻显示的就是上一帧
        while times.peek().is_some_and(|time| ended || got.sample.is_some() && got.time as f64 / TICKS > time + 0.001) {
            let Some(shown) = last.as_ref().or(got.sample.as_ref()) else { return Err(failed("unreadable")) };
            each(plan.cut(&picture(shown, shape, reel.film.turn)?))?;
            times.next();
        }
        last = got.sample.or(last);
    }
    Ok(())
}
fn planned(path: &Path, data: &Value) -> Result<Gif, Trouble> {
    Gif::of(data, &Reel::pictured(path)?.0.film).map_err(Trouble)
}
/// 做几格，返回写好的。
fn drawn(path: &Path, plan: &Gif, which: &[usize], step: &mut dyn FnMut(f64) -> Result<(), Trouble>) -> Result<Vec<u8>, Trouble> {
    let bad = |_| failed("notWritten");
    let (mut out, mut n) = (vec![], 0);
    let mut making = rules::gif(&mut out).map_err(bad)?;
    frames(path, plan, which, |image| {
        n += 1;
        step(n as f64 / which.len() as f64)?;
        making.encode_frame(rules::page(image, plan.delay())).map_err(bad)
    })?;
    drop(making);
    Ok(out)
}
/// 先做几小段连着的，按每格多大估整张。
fn weighed(path: &Path, plan: &Gif, step: &mut dyn FnMut(f64) -> Result<(), Trouble>) -> Result<usize, Trouble> {
    let (mut all, mut n) = (0, 0);
    for run in plan.samples() {
        (all, n) = (all + drawn(path, plan, &run, step)?.len(), n + run.len());
    }
    Ok(all / n.max(1) * plan.count())
}
fn guess(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let _mf = Mf::open()?;
    let path = given(data, "path")?;
    let plan = planned(&path, data)?;
    // 界面上只画 320 点宽，两倍就够清楚
    let mut first = plan;
    first.width = plan.width.min(640);
    let mut shown = String::new();
    frames(&path, &first, &[0], |image| {
        let mut out = vec![];
        image::DynamicImage::from(image).to_rgb8().write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90)).map_err(|_| failed("notWritten"))?;
        shown = format!("data:image/jpeg;base64,{}", tool::base64(&out));
        Ok(())
    })?;
    let bytes = weighed(&path, &plan, &mut |_| if work.stopped() { Err(failed("stopped")) } else { Ok(()) })?;
    Ok(json!({ "bytes": bytes, "count": plan.count(), "width": plan.width, "image": shown }))
}
fn gif(path: &Path, place: &Place, data: &Value, step: &mut Steps) -> Done {
    let (mut plan, most) = (planned(path, data)?, data["under"].as_f64().unwrap_or(0.0));
    // 限了大小：先按估的缩一次，做出来还大就再缩，最多四次
    if most > 0.0 {
        let about = weighed(path, &plan, &mut |_| step.at(0.0))?;
        if about as f64 > most {
            plan.narrower(about, most, 0.97);
        }
    }
    for turn in 0..5 {
        let file = drawn(path, &plan, &(0..plan.count()).collect::<Vec<_>>(), &mut |at| step.at(at))?;
        if most <= 0.0 || file.len() as f64 <= most {
            let draft = place.draft("gif")?;
            fs::write(&draft.file, file)?;
            return Ok(made(&place.keep(&draft, "gif")?, json!({ "width": plan.width })));
        }
        if turn == 4 || plan.width <= 80 {
            break;
        }
        plan.narrower(file.len(), most, 0.95);
    }
    Err(failed("gifTooBig"))
}

pub const JOBS: &[Job] = &[stays("media.info", info), stays("media.guess", guess), stays("media.convert", convert)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    /// 一秒的小视频：上半蓝下半红，没有声音。编码器都没有的机器（N 版、有的服务器版）返回空的。
    fn film(file: &Path) -> Option<()> {
        let write = || -> Sys<()> {
            let options = attributes(&[])?;
            let out = kind(MFMediaType_Video, MFVideoFormat_H264, &[(MF_MT_AVG_BITRATE, 2_000_000), (MF_MT_INTERLACE_MODE, 2)])?;
            let into = kind(MFMediaType_Video, MFVideoFormat_RGB32, &[(MF_MT_INTERLACE_MODE, 2), (MF_MT_DEFAULT_STRIDE, 320 * 4)])?;
            // SAFETY: 都是刚建好的零件
            unsafe {
                for one in [&out, &into] {
                    one.SetUINT64(&MF_MT_FRAME_SIZE, pair(320, 240))?;
                    one.SetUINT64(&MF_MT_FRAME_RATE, pair(20, 1))?;
                    one.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pair(1, 1))?;
                }
                let writer = write_file(&plain(file), &options)?;
                let n = writer.AddStream(&out)?;
                writer.SetInputMediaType(n, &into, None)?;
                writer.BeginWriting()?;
                for at in 0..20 {
                    let sample = sample(&(0..320 * 240).flat_map(|n| if n < 320 * 120 { [255, 0, 0, 255] } else { [0, 0, 255, 255] }).collect::<Vec<u8>>())?;
                    sample.SetSampleTime(at * 500_000)?;
                    sample.SetSampleDuration(500_000)?;
                    writer.WriteSample(n, &sample)?;
                }
                writer.Finalize()
            }
        };
        write().ok()
    }
    #[test]
    fn reads_shrinks_and_animates() {
        let _com = Com::open();
        let Ok(_mf) = Mf::open() else { return };
        let (_kept, base) = scratch("win-media");
        let path = base.join("片.mp4");
        if film(&path).is_none() {
            return;
        }
        let ask = |job: fn(&Value, &Work) -> Done, more: Value| {
            let mut data = json!({ "path": path, "beside": path, "roots": [base] });
            more.as_object().unwrap().iter().for_each(|(key, value)| data[key] = value.clone());
            job(&data, &idle())
        };
        let about = ask(info, json!({})).unwrap();
        assert_eq!((about["width"].as_u64(), about["height"].as_u64(), about["sound"].as_bool()), (Some(320), Some(240), Some(false)));
        assert!((about["seconds"].as_f64().unwrap() - 1.0).abs() < 0.2);
        let gif = ask(convert, json!({ "as": "gif", "fps": 10, "width": 160 })).unwrap();
        let first = image::open(gif["path"].as_str().unwrap()).unwrap().to_rgba8();
        assert_eq!((first.dimensions(), gif["width"].as_u64()), ((160, 120), Some(160)));
        // 上面是蓝的，没有上下颠倒，红蓝也没有对调
        let (top, bottom) = (first.get_pixel(80, 20).0, first.get_pixel(80, 100).0);
        assert!(top[2] > 150 && top[0] < 100 && bottom[0] > 150 && bottom[2] < 100, "{top:?} {bottom:?}");
        let guessed = ask(guess, json!({ "fps": 10, "width": 160 })).unwrap();
        assert!(guessed["bytes"].as_u64().unwrap() > 0 && guessed["image"].as_str().unwrap().starts_with("data:image/jpeg"));
        let small = ask(convert, json!({ "as": "mp4", "height": 120, "level": 0.03, "add": " 小" })).unwrap();
        if !small.is_null() {
            assert_eq!(ask(info, json!({ "path": small["path"] })).unwrap()["height"], 120);
        }
        assert_eq!(ask(convert, json!({ "as": "m4a" })), Err(failed("noSound")));
        let stopped = idle();
        stopped.stop();
        assert_eq!(convert(&json!({ "path": path, "beside": path, "roots": [base], "as": "mp4" }), &stopped), Err(failed("stopped")));
        assert!(fs::read_dir(&base).unwrap().flatten().all(|one| !one.file_name().to_string_lossy().starts_with(".atlas")));
    }
}
