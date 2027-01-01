use std::{collections::HashSet, fs, path::{Path, PathBuf}, sync::atomic::{AtomicUsize, Ordering}, thread, time::{SystemTime, UNIX_EPOCH}};

use capture_win::{
    collage::{Collage, collage},
    film::{beside::partners, mp4},
    pixels,
    shots::{Shelf, extension, is_ours, sweep_layers},
    win::{self, board, see, show_files, thumb},
};
use serde_json::{Value, json};
use tool::{Problem, Result, fresh, given, name_of, open_file, say};

const PICTURES: [&str; 7] = ["png", "jpg", "jpeg", "heic", "tiff", "gif", "webp"];
const VIDEOS: [&str; 3] = ["mp4", "mov", "m4v"];

pub fn main() {
    win::start();
    tool::once(&[
        ("list", |_| Ok(json!(each(&all()?, |f| {
            let ((at, size), (w, h)) = (about(f), shape(f));
            json!({ "path": f, "at": at, "size": size, "video": is_video(f), "ours": is_ours(f), "width": w, "height": h })
        })))),
        ("small", |args| Ok(json!(each(&paths(args), |f| json!({ "path": f, "image": shown(f, 640) }))))),
        ("large", |args| Ok(json!(shown(first(args)?, 2400)))),
        // 图上的字。读不出来的当没有字，不耽误后面的
        ("read", |args| Ok(json!(each(&paths(args), |f| {
            let words = pixels::open(f).and_then(|(image, _)| see::lines(&image.within(3000))).map(|lines| lines.into_iter().map(|l| l.text).collect::<Vec<_>>().join("\n"));
            json!({ "path": f, "text": words.unwrap_or_default() })
        })))),
        // 一张图放图本身，几张或者录像放文件
        ("copy", |args| copy(args, false)),
        ("copy-plain", |args| copy(args, true)),
        // 文件在哪，一行一个
        ("copy-path", |args| { board::text(&args.join("\n"))?; Ok(json!(true)) }),
        // 存到别处：第一个是文件夹，重名的加编号
        ("export", |args| {
            for file in paths(args).iter().skip(1) { fs::copy(file, fresh(&first(args)?.join(name_of(file))))?; }
            Ok(json!(true))
        }),
        // 进回收站。系统不说放到了哪，所以留一份编号，撤销时照它找回来
        ("trash", |args| {
            let (mut moved, mut failed) = (vec![], None);
            for file in paths(args).into_iter().flat_map(|f| { let more = if is_video(&f) { partners(&f) } else { vec![] }; [f].into_iter().chain(more.into_iter().filter(|p| p.exists())) }) {
                match win::bin::trash(&file) { Ok(place) => moved.push(json!([file, place])), Err(problem) => failed = Some(problem) }
            }
            // 有的没成，成了的照样说，不然没法放回来
            match failed { Some(problem) if moved.is_empty() => Err(problem), _ => Ok(json!(moved)) }
        }),
        ("back", |args| {
            for two in args.chunks_exact(2) { win::bin::back(Path::new(&two[1]), Path::new(&two[0]))? }
            Ok(json!(true))
        }),
        // 只清我们自己存的，用户放进来的不动。图没了，标注的底图也跟着清
        ("old", |args| {
            let mut count = 0;
            if let Some(days) = args.first().filter(|d| *d != "never").map(|d| d.parse::<f64>().unwrap_or(30.0)) {
                let stars: HashSet<&String> = args.iter().skip(1).collect();
                let before = now() - (days * 86_400_000.0) as i64;
                for file in all()?.into_iter().filter(|f| is_ours(f) && !stars.contains(&f.to_string_lossy().into_owned()) && about(f).0 < before) {
                    for one in [file.clone()].into_iter().chain(if is_video(&file) { partners(&file) } else { vec![] }).filter(|p| p.exists()) { tool::files::trash(&one)?; }
                    count += 1;
                }
            }
            sweep_layers();
            Ok(json!(count))
        }),
        ("reveal", |args| {
            if args.is_empty() { open_file(&Shelf::default().ready()?)?; } else { show_files(&paths(args)) }
            Ok(json!(true))
        }),
        ("open", |args| Ok(json!(open_file(first(args)?)?))),
        ("collage", |_| { let made = collage(&wanted()?.0, 1600.0)?.0; Ok(json!(format!("data:image/png;base64,{}", tool::base64(&made.png(1.0)?)))) }),
        ("collage-copy", |_| {
            let (want, shelf) = wanted()?;
            let (made, scale) = collage(&want, 30000.0)?;
            let file = shelf.pass(&made, scale)?;
            board::image(&made, scale, (!shelf.plain).then_some(&file))?;
            Ok(json!(true))
        }),
        ("collage-save", |_| { let (want, shelf) = wanted()?; let (made, scale) = collage(&want, 30000.0)?; Ok(json!(shelf.keep(&made, scale, Some(&say("拼图", "Collage")))?)) }),
    ])
}
fn wanted() -> Result<(Collage, Shelf)> {
    let input: Value = serde_json::from_str(&given()?)?;
    let mut shelf = Shelf::default();
    shelf.plain = input["plain"] == true;
    Ok((Collage::of(&input), shelf))
}
fn paths(args: &[String]) -> Vec<PathBuf> {
    args.iter().map(PathBuf::from).collect()
}
fn first(args: &[String]) -> Result<&Path> {
    args.first().map(Path::new).ok_or_else(|| Problem("file".into()))
}
fn all() -> Result<Vec<PathBuf>> {
    Shelf::default().library(&[&PICTURES[..], &VIDEOS[..]].concat())
}
fn is_video(file: &Path) -> bool {
    VIDEOS.contains(&extension(file).as_str())
}
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_millis() as i64)
}
/// 什么时候的，毫秒；多大。
fn about(file: &Path) -> (i64, u64) {
    let Ok(about) = fs::metadata(file) else { return (0, 0) };
    (about.created().or(about.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |t| t.as_millis() as i64), about.len())
}
/// 只读文件头，不解开整张图。
fn shape(file: &Path) -> (u32, u32) {
    if is_video(file) { mp4::read(file).map_or((0, 0), |m| (m.width, m.height)) } else { pixels::shape(file).unwrap_or((0, 0)) }
}
/// 给界面显示的图。读不出来是空的。
fn shown(file: &Path, longest: usize) -> String {
    let image = if is_video(file) { thumb(file, longest as i32) } else { pixels::open(file).ok().map(|i| i.0.within(longest)) };
    image.and_then(|i| i.shown().ok()).unwrap_or_default()
}
fn copy(args: &[String], plain: bool) -> Result<Value> {
    let files = paths(args);
    match files.as_slice() {
        [one] if !is_video(one) => { let (image, scale) = pixels::open(one)?; board::image(&image, scale, (!plain).then_some(one))? }
        _ => board::files(&files)?,
    }
    Ok(json!(true))
}
/// 几张一起做，顺序不变。
fn each<T: Send>(all: &[PathBuf], job: impl Fn(&Path) -> T + Sync) -> Vec<T> {
    let next = AtomicUsize::new(0);
    let many = thread::available_parallelism().map_or(4, |n| n.get()).min(8).min(all.len().max(1));
    let mut out: Vec<(usize, T)> = thread::scope(|scope| {
        let hands: Vec<_> = (0..many).map(|_| scope.spawn(|| { let mut mine = vec![]; while let Some((n, file)) = { let n = next.fetch_add(1, Ordering::Relaxed); all.get(n).map(|f| (n, f)) } { mine.push((n, job(file))) } mine })).collect();
        hands.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect()
    });
    out.sort_by_key(|one| one.0);
    out.into_iter().map(|one| one.1).collect()
}
