use std::{fs, path::{Path, PathBuf}, sync::{Arc, Mutex}, thread, time::Duration};

use capture_win::{
    dress::{Style, canvas, floor},
    film::{beside::{edit_file, read_json, trace_file, voice_file}, cuts::{BEAT, Camera, Cuts, Track, Zoom, auto_zooms, rows, still_parts, zooms}, look::{Loud, Mask, cover, film_bits}, mp4, sound::{self, Mixer, RATE, Voice as _, WavIn, mix, peaks, unbase64}},
    geo::{Rect, Size, pt, rect, size},
    marks::measure,
    pixels::Pixels,
    shots::mark_ours,
    win::{self, film::{Ears, Eyes, Stage, Texture, Want, Writer, mend}, grab::Card, hide, paint::{WHITE, gray, sheet, white}, wrong},
};
use serde_json::{Value, json};
use tool::{Made, Problem, Result, files_tool, fresh, given, keep, progress, say, temporary};

use crate::preview;

pub fn main() {
    win::start();
    if std::env::args().nth(1).as_deref() == Some("preview") { return preview::run() }
    files_tool(&[
        ("open", |args| {
            let file = first(args)?;
            // 录到一半断了的，先换成普通的 mp4；做不成也照样能剪
            if mp4::read(file).is_some_and(|m| m.pieces) { let _ = mend(file, &[]); }
            let trace = read_json(&trace_file(file))?;
            let eyes = Eyes::open(file)?;
            let clicks = rows(&trace["clicks"]);
            Ok(json!({
                "seconds": eyes.seconds, "size": [eyes.size.0, eyes.size.1], "clicks": clicks.len(), "keys": trace["keys"].as_array().map_or(0, Vec::len), "cursor": trace["drawn"] == false,
                "zooms": auto_zooms(&clicks, eyes.seconds).iter().map(Zoom::json).collect::<Vec<_>>(), "chapters": chapters(&trace).into_iter().map(|(at, title)| json!({ "at": at, "title": title })).collect::<Vec<_>>(),
                "edit": read_json(&edit_file(file))?, "face": false, "sounds": voices(file)?.into_iter().map(|v| v.0).collect::<Vec<_>>(),
            }))
        }),
        ("save", |args| {
            let place = edit_file(first(args)?);
            let part = place.with_extension("part");
            fs::write(&part, given()?)?;
            fs::rename(&part, &place)?;
            hide(&place);
            Ok(json!(true))
        }),
        ("strip", |args| strip(first(args)?, 2400)),
    ], |files, input| {
        let file = files.first().ok_or_else(|| Problem("file".into()))?;
        // 没有摄像头要合
        if input["join"] == true { return Ok(vec![(file.clone(), Ok(Made { out: Some(file.clone()), note: String::new() }))]) }
        let out = export(file, &input["edit"])?;
        Ok(vec![(file.clone(), Ok(Made { out: Some(out), note: String::new() }))])
    })
}
fn first(args: &[String]) -> Result<&Path> {
    args.first().map(Path::new).ok_or_else(|| Problem("file".into()))
}
fn chapters(trace: &Value) -> Vec<(f64, String)> {
    trace["chapters"].as_array().into_iter().flatten().filter_map(|c| Some((c[0].as_f64()?, c[1].as_str()?.to_owned()))).collect()
}

/// 一路声音：录像里的，或者旁边分开存的。
pub enum Voice { Film(Ears), Apart(WavIn) }
impl sound::Voice for Voice {
    fn read(&mut self, at: usize, count: usize) -> Result<Vec<f32>> {
        match self { Voice::Film(ears) => ears.read(at, count), Voice::Apart(wav) => wav.read(at, count) }
    }
}
/// 有哪几路，各是什么：`system` 电脑的，`mic` 说话的，`both` 分不开的。
pub fn voices(file: &Path) -> Result<Vec<(String, Voice)>> {
    let apart: Vec<PathBuf> = ["system", "mic"].iter().map(|k| voice_file(file, k)).collect();
    if apart.iter().all(|p| p.exists()) { return ["system", "mic"].iter().zip(&apart).map(|(k, p)| Ok((k.to_string(), Voice::Apart(WavIn::open(p)?)))).collect() }
    let given = read_json(&trace_file(file))?["sounds"].as_array().cloned().unwrap_or_default();
    let kind = if let [one] = given.as_slice() { one.as_str().unwrap_or("both").to_owned() } else { "both".into() };
    Ok(Ears::open(file)?.into_iter().map(|ears| (kind.clone(), Voice::Film(ears))).collect())
}
/// 一段录像和要怎么改它。预览一帧和导出整段用同一份。
pub struct Film {
    pub file: PathBuf,
    pub eyes: Eyes,
    pub stage: Stage,
    pub cuts: Cuts,
    pub loud: Arc<Mutex<Loud>>,
    style: Style,
    camera: Camera,
    cursor: Track,
    clicks: Vec<Vec<f64>>,
    keys: Vec<(f64, String)>,
    shapes: Vec<Vec<f64>>,
    images: Vec<Pixels>,
    /// 录的那块有多宽，点。
    points: f64,
    /// 光标放大几倍。
    dot: f64,
    show_keys: bool,
    masks: Vec<Mask>,
    pub canvas: Size,
    /// 录像在画布上的位置。
    place: Rect,
    floor: Pixels,
}
impl Film {
    pub fn open(file: &Path, edit: &Value) -> Result<Film> {
        let mut eyes = Eyes::open(file)?;
        let trace = read_json(&trace_file(file))?;
        let (all, length) = (size(f64::from(eyes.size.0), f64::from(eyes.size.1)), eyes.seconds);
        let style = Style { balance: false, ..Style::of(&edit["style"]) };
        let cuts = Cuts::new(&edit["parts"], length);
        let moves = rows(&trace["moves"]);
        let drawn = trace["drawn"] != false;
        // 太大的缩回 4K 以内；挑了大小的，短边照挑的来
        let (whole, place) = canvas(all, &style);
        let short = edit["size"].as_f64().unwrap_or(0.0);
        let shrink = (3840.0 / whole.w.max(whole.h)).min(1.0).min(if short > 0.0 { short / whole.w.min(whole.h) } else { 1.0 });
        let even = |v: f64| (v * shrink / 2.0).floor() * 2.0;
        let (whole, place) = (size(even(whole.w), even(whole.h)), place.times(shrink));
        let sample = eyes.at(cuts.parts[0].from)?.within(400);
        let read = |one: &Value| one.as_str().and_then(unbase64).and_then(|d| Pixels::read(&d).ok());
        Ok(Film {
            file: file.into(), stage: Stage::new(Card::new().map_err(wrong)?)?, loud: Arc::new(Mutex::new(Loud::of(&edit["sound"]))),
            camera: Camera::new(&zooms(&edit["zooms"]), &Track::new(&moves, 0.15), length, true), cursor: Track::new(if drawn { &[] } else { &moves }, edit["smooth"].as_f64().unwrap_or(0.06)),
            clicks: if edit["ripple"] == false { vec![] } else { rows(&trace["clicks"]) }, keys: trace["keys"].as_array().into_iter().flatten().filter_map(|k| Some((k[0].as_f64()?, k[1].as_str()?.to_owned()))).collect(),
            shapes: rows(&trace["shapes"]), images: trace["images"].as_array().into_iter().flatten().map(|i| read(i).unwrap_or_else(|| Pixels::new(1, 1))).collect(),
            points: trace["size"][0].as_f64().filter(|p| *p > 0.0).unwrap_or(all.w / 2.0), dot: edit["cursor"].as_f64().unwrap_or(1.4), show_keys: edit["keys"] == true, masks: edit["masks"].as_array().into_iter().flatten().filter_map(Mask::of).collect(),
            floor: floor(whole, place, &style, &sample), canvas: whole, place, style, cuts, eyes,
        })
    }
    /// 录像里第 `t` 秒那一帧，变成成品的样子，画满 `to`。`k` 是缩小多少。
    pub fn draw(&mut self, t: f64, to: &Texture, k: f64) -> Result<()> {
        let mut covered = None;
        let long = self.eyes.seconds;
        let frame = self.eyes.at(t.min((long - 0.05).max(0.0)))?;
        // 最先遮：后面放大、画光标，用的都是遮过的
        for mask in self.masks.iter().filter(|m| m.covers(t)) { cover(covered.get_or_insert_with(|| frame.clone()), mask) }
        let frame = covered.as_ref().unwrap_or(frame);
        let (c, place, w, h) = (self.camera.at(t), self.place, frame.w as f64, frame.h as f64);
        let by = place.w / w * c.scale;
        let unit = w / self.points;
        let pointer = self.cursor.at(t).filter(|p| (0.0..=1.0).contains(&p.x) && (0.0..=1.0).contains(&p.y));
        let shape = pointer.and_then(|p| {
            let one = self.shapes.iter().rev().find(|s| s[0] <= t).or(self.shapes.first()).filter(|s| s.len() >= 6)?;
            // 按下时缩一点，看得出点了
            let press = if self.clicks.iter().any(|c| (c[0] - t).abs() < 0.09) { 0.86 } else { 1.0 };
            let big = unit * self.dot * press;
            Some((self.images.get(one[1] as usize)?, rect(p.x * w - one[2] * one[4] * big, p.y * h - one[3] * one[5] * big, one[4] * big, one[5] * big)))
        });
        let ripples: Vec<_> = self.clicks.iter().filter(|c| c.len() >= 3 && c[0] <= t && t < c[0] + 0.45).map(|c| { let age = (t - c[0]) / 0.45; (pt(c[1] * w, c[2] * h), unit * (8.0 + 22.0 * age), 0.55 * (1.0 - age)) }).collect();
        let badge = self.keys.iter().rev().find(|b| self.show_keys && b.0 <= t && t < b.0 + 1.4).map(|b| (b.1.clone(), ((b.0 + 1.4 - t) / 0.25).min(1.0)));
        let (floor, radius) = (&self.floor, self.style.round(place));
        self.stage.draw(to, |on| {
            on.clear([0.0, 0.0, 0.0, 1.0]);
            on.moved(pt(0.0, 0.0), k, |on| {
                on.image(floor, rect(0.0, 0.0, floor.w as f64, floor.h as f64), true);
                let picture = |on: &mut capture_win::win::paint::Canvas| on.moved(pt(place.mid().x - c.x * w * by, place.mid().y - c.y * h * by), by, |on| {
                    if let Ok(bitmap) = on.bitmap(frame, 0, frame.h) { on.put(&bitmap, rect(0.0, 0.0, w, h), 1.0, true) }
                    for (at, r, a) in &ripples { on.glow(*at, r * 0.75, *r, white(*a as f32)) }
                    if let Some((image, b)) = &shape { on.image(image, *b, true) }
                });
                on.masked_with(place, radius, picture);
                if let Some((text, seen)) = &badge {
                    let points = place.h * 0.045;
                    let one = measure(text, points, true);
                    let b = rect(place.mid().x - one.w / 2.0 - points * 0.6, place.bottom() - place.h * 0.05 - one.h - points * 0.6, one.w + points * 1.2, one.h + points * 0.6);
                    on.round(b, points * 0.4, gray(0.0, 0.72 * *seen as f32));
                    on.text(text, pt(b.x + points * 0.6, b.y + points * 0.3), points, true, white(*seen as f32));
                }
            });
        })
    }
    /// 预览一张，长边最多 `longest`。
    pub fn still(&mut self, t: f64, longest: f64, quality: u8) -> Result<String> {
        let k = (longest / self.canvas.w.max(self.canvas.h)).min(1.0);
        let to = self.stage.texture((self.canvas.w * k).round().max(1.0) as u32, (self.canvas.h * k).round().max(1.0) as u32)?;
        self.draw(t, &to, k)?;
        let made = self.stage.read(&to)?;
        Ok(format!("data:image/jpeg;base64,{}", tool::base64(&made.jpeg(1.0, quality)?)))
    }
    /// 工具要在画面上摆框，得知道录像现在在哪：都按占画布的比例，左上角起。
    pub fn layout(&self, t: f64) -> Value {
        let (c, p, all) = (self.camera.at(t), self.place, self.canvas);
        json!({ "size": [all.w, all.h], "place": [p.x / all.w, p.y / all.h, p.w / all.w, p.h / all.h], "lens": [c.x, c.y, c.scale], "face": null, "shape": "" })
    }
    /// 点了预览上的哪里，是录像里的哪里。都用占的比例。
    pub fn spot(&self, x: f64, y: f64, t: f64) -> [f64; 2] {
        let (c, p) = (self.camera.at(t), self.place);
        [(c.x + (x * self.canvas.w - p.mid().x) / p.w / c.scale).clamp(0.0, 1.0), (c.y + (y * self.canvas.h - p.mid().y) / p.h / c.scale).clamp(0.0, 1.0)]
    }
}
fn export(file: &Path, edit: &Value) -> Result<PathBuf> {
    let mut film = Film::open(file, edit)?;
    let (all, fps) = (film.canvas, film.eyes.fps.round());
    // 静音的不写进去
    let voices: Vec<_> = { let loud = film.loud.lock().unwrap(); voices(file)?.into_iter().filter(|v| loud.level(&v.0) > 0.0).collect() };
    let made = temporary(file);
    let want = Want { size: (all.w as u32, all.h as u32), fps: fps as u32, bits: film_bits(all.w * all.h, fps), audio: !voices.is_empty(), pieces: false };
    let writer = Writer::new(&made, &want, &film.stage.card)?;
    let mut heard = want.audio.then(|| Mixer::new(voices, film.loud.clone(), film.cuts.clone(), 0.0));
    let (count, mut sent) = ((film.cuts.total * fps).round().max(1.0) as usize, 0);
    let name = tool::name_of(file);
    for n in 0..count {
        let out = n as f64 / fps;
        // 声音走在画面前面一点，两路才不会互相等
        while let Some(mixer) = heard.as_mut().filter(|_| (sent as f64) < (out + 1.0) * RATE as f64) {
            let Some(some) = mixer.next(RATE / 10)? else { heard = None; break };
            writer.sound(sent, &some)?;
            sent += some.len() / 2;
        }
        let t = film.cuts.source(out);
        // 编码器还没腾出地方就等一等
        while !writer.frame(out, |to| film.draw(t, to, 1.0))? { thread::sleep(Duration::from_millis(3)) }
        progress(n as f64 / count as f64, &name);
    }
    writer.finish()?;
    let marks: Vec<(f64, String)> = chapters(&read_json(&trace_file(file))?).into_iter().filter(|c| film.cuts.has(c.0)).map(|(at, title)| (film.cuts.out(at), title)).collect();
    if !marks.is_empty() { mp4::add_chapters(&made, &marks)?; }
    let out = keep(&made, &fresh(&file.with_file_name(format!("{}{}.mp4", file.file_stem().unwrap_or_default().to_string_lossy(), say(" 成片", " edited")))))?;
    mark_ours(&out);
    Ok(out)
}

/// 时间轴底下垫的那条：上面是每隔一段的画面，下面是声音的高低。顺便找出没动静的地方。
fn strip(file: &Path, wide: usize) -> Result<Value> {
    let mut eyes = Eyes::open(file)?;
    let (length, tall) = (eyes.seconds, 84.0);
    let step = (tall * f64::from(eyes.size.0) / f64::from(eyes.size.1.max(1))).clamp(40.0, 220.0);
    let count = (wide as f64 / step).ceil() as usize;
    let frames: Vec<Option<Pixels>> = (0..count).map(|n| eyes.at(length * ((n as f64 + 0.5) * step / wide as f64).min(0.999)).ok().map(|p| p.within(320))).collect();
    let mut loud = vec![0.0f32; ((length / BEAT).ceil() as usize).max(1)];
    let mut all = voices(file)?;
    let end = (length * RATE as f64) as usize;
    for at in (0..end).step_by(RATE) {
        let read: Vec<Vec<f32>> = all.iter_mut().map(|v| v.1.read(at, RATE.min(end - at))).collect::<Result<_>>()?;
        peaks(&mix(&read.iter().map(|s| (s.as_slice(), 1.0)).collect::<Vec<_>>()), at, &mut loud);
    }
    let image = sheet(wide, tall as usize, 1.0, None, |on| {
        on.clear(gray(0.1, 1.0));
        for (n, frame) in frames.iter().enumerate() {
            let (Some(frame), b) = (frame, rect(n as f64 * step, 0.0, step, tall)) else { continue };
            let k = (step / frame.w as f64).max(tall / frame.h as f64);
            let (w, h) = (frame.w as f64 * k, frame.h as f64 * k);
            on.within(b, |on| on.image(frame, rect(b.mid().x - w / 2.0, (tall - h) / 2.0, w, h), true));
        }
        if loud.iter().all(|l| *l == 0.0) { return }
        on.fill(rect(0.0, tall - 34.0, wide as f64, 34.0), gray(0.0, 0.42));
        for x in (0..wide).step_by(3) {
            let (a, b) = (x * loud.len() / wide, (x + 3) * loud.len() / wide);
            // 轻的声音也看得出来
            let peak = f64::from(loud[a..b.max(a + 1).min(loud.len())].iter().copied().fold(0.0, f32::max)).sqrt();
            on.fill(rect(x as f64, tall - 17.0 - peak * 14.0, 2.0, (peak * 28.0).max(1.0)), WHITE);
        }
    })?;
    Ok(json!({ "image": format!("data:image/jpeg;base64,{}", tool::base64(&image.jpeg(1.0, 80)?)), "still": still_parts(&read_json(&trace_file(file))?, &loud, length) }))
}
