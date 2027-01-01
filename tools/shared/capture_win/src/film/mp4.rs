//! 看一眼 mp4 里有什么，不解码：多大、多长、是不是分段写的。分段的录到一半被杀掉也读得出来。

use std::{fs::File, io::{Read, Seek, SeekFrom, Write}, path::Path};

use tool::Result;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Movie {
    pub width: u32,
    pub height: u32,
    pub seconds: f64,
    /// 一段段写的，没有总的目录。
    pub pieces: bool,
    pub audio: bool,
}
fn n32(data: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(data.get(at..at + 4)?.try_into().ok()?))
}
fn n64(data: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_be_bytes(data.get(at..at + 8)?.try_into().ok()?))
}
/// 里面的一格格：名字和内容。长度写坏了就到此为止。
fn boxes(data: &[u8]) -> Vec<(&[u8], &[u8])> {
    let (mut out, mut at) = (vec![], 0);
    while let Some(size) = n32(data, at) {
        let (head, size) = match size { 1 => (16, n64(data, at + 8).unwrap_or(0) as usize), 0 => (8, data.len() - at), n => (8, n as usize) };
        if size < head || at + size > data.len() { break }
        out.push((&data[at + 4..at + 8], &data[at + head..at + size]));
        at += size;
    }
    out
}
fn find<'a>(data: &'a [u8], path: &[&[u8]]) -> Option<&'a [u8]> {
    path.iter().try_fold(data, |now, name| boxes(now).into_iter().find(|b| b.0 == *name).map(|b| b.1))
}
#[derive(Default)]
struct Track {
    id: u32,
    scale: u32,
    /// 每段没写时长时用的。
    each: u32,
    end: u64,
}
/// 一格有多长：版本 1 的时间是 64 位。
fn span(data: &[u8]) -> Option<(u32, u64)> {
    if data.first()? == &1 { Some((n32(data, 20)?, n64(data, 24)?)) } else { Some((n32(data, 12)?, n32(data, 16)?.into())) }
}
pub fn read(path: &Path) -> Option<Movie> {
    let mut file = File::open(path).ok()?;
    let long = file.metadata().ok()?.len();
    let (mut at, mut movie, mut tracks) = (0u64, Movie::default(), Vec::<Track>::new());
    while at + 8 <= long {
        file.seek(SeekFrom::Start(at)).ok()?;
        let mut head = [0; 16];
        let got = file.read(&mut head).ok()?;
        let (size, skip) = match n32(&head, 0)? { 1 if got == 16 => (n64(&head, 8)?, 16), 0 => (long - at, 8), n => (n.into(), 8) };
        // 写到一半断了的最后一段，不算
        if size < skip || at + size > long { break }
        let name = &head[4..8];
        // 目录再大也就几十兆，坏文件不能把内存吃光
        if (name == b"moov" || name == b"moof") && size < 256 << 20 {
            let mut data = vec![0; (size - skip) as usize];
            file.seek(SeekFrom::Start(at + skip)).ok()?;
            file.read_exact(&mut data).ok()?;
            if name == b"moov" { directory(&data, &mut movie, &mut tracks) } else { movie.pieces = true; piece(&data, &mut tracks) }
        }
        at += size;
    }
    if movie.pieces || movie.seconds == 0.0 { movie.seconds = tracks.iter().map(|t| t.end as f64 / f64::from(t.scale.max(1))).fold(movie.seconds, f64::max) }
    (!tracks.is_empty()).then_some(movie)
}
fn directory(data: &[u8], movie: &mut Movie, tracks: &mut Vec<Track>) {
    if let Some((scale, long)) = find(data, &[b"mvhd"]).and_then(span) { movie.seconds = if long >= u64::from(u32::MAX) { 0.0 } else { long as f64 / f64::from(scale.max(1)) } }
    for (_, trak) in boxes(data).into_iter().filter(|b| b.0 == b"trak") {
        let (Some(about), Some((scale, _))) = (find(trak, &[b"tkhd"]), find(trak, &[b"mdia", b"mdhd"]).and_then(span)) else { continue };
        let old = about.first() != Some(&1);
        tracks.push(Track { id: n32(about, if old { 12 } else { 20 }).unwrap_or(0), scale, ..Track::default() });
        match find(trak, &[b"mdia", b"hdlr"]).and_then(|h| h.get(8..12)) {
            // 宽高记在最后，前十六位是整数
            Some(b"vide") if about.len() >= 8 => (movie.width, movie.height) = (n32(about, about.len() - 8).unwrap_or(0) >> 16, n32(about, about.len() - 4).unwrap_or(0) >> 16),
            Some(b"soun") => movie.audio = true,
            _ => {}
        }
    }
    for (_, one) in find(data, &[b"mvex"]).map(boxes).unwrap_or_default().into_iter().filter(|b| b.0 == b"trex") {
        if let Some(track) = tracks.iter_mut().find(|t| Some(t.id) == n32(one, 4)) { track.each = n32(one, 12).unwrap_or(0) }
    }
}
fn piece(data: &[u8], tracks: &mut [Track]) {
    for (_, traf) in boxes(data).into_iter().filter(|b| b.0 == b"traf") {
        let mut go = || -> Option<()> {
            let head = find(traf, &[b"tfhd"])?;
            let flags = n32(head, 0)? & 0xFF_FFFF;
            let track = tracks.iter_mut().find(|t| Some(t.id) == n32(head, 4))?;
            let mut at = 8 + if flags & 1 != 0 { 8 } else { 0 } + if flags & 2 != 0 { 4 } else { 0 };
            let each = if flags & 8 != 0 { let v = n32(head, at)?; at += 4; v } else { track.each };
            _ = at;
            if let Some(from) = find(traf, &[b"tfdt"]) { track.end = if from.first()? == &1 { n64(from, 4)? } else { n32(from, 4)?.into() } }
            for (_, run) in boxes(traf).into_iter().filter(|b| b.0 == b"trun") {
                let (flags, count) = (n32(run, 0)? & 0xFF_FFFF, n32(run, 4)? as usize);
                if flags & 0x100 == 0 { track.end += u64::from(each) * count as u64; continue }
                let first = 8 + if flags & 1 != 0 { 4 } else { 0 } + if flags & 4 != 0 { 4 } else { 0 };
                let step = 4 * [0x100, 0x200, 0x400, 0x800].iter().filter(|f| flags & **f != 0).count();
                for n in 0..count { track.end += u64::from(n32(run, first + n * step)?) }
            }
            Some(())
        };
        go();
    }
}
/// 分段写的录到一半断了：最后不完整的那一段去掉，前面的才读得顺。返回去掉了多少字节。
pub fn trim(path: &Path) -> Result<u64> {
    let mut file = File::options().read(true).write(true).open(path)?;
    let long = file.metadata()?.len();
    let (mut at, mut good) = (0u64, 0u64);
    while at + 8 <= long {
        let mut head = [0; 16];
        file.seek(SeekFrom::Start(at))?;
        let got = file.read(&mut head)?;
        let size = match n32(&head, 0).unwrap_or(0) { 1 if got == 16 => n64(&head, 8).unwrap_or(0), n => n.into() };
        if size < 8 || at + size > long { break }
        at += size;
        // 说明后面跟着的画面也要全，一对都在才算
        if &head[4..8] != b"moof" { good = at }
    }
    if good > 0 && good < long { file.set_len(good)?; return Ok(long - good) }
    Ok(0)
}
/// 章节。写在目录最后，只有目录在文件末尾时才写：多出来的不会挪动画面的位置。
pub fn add_chapters(path: &Path, chapters: &[(f64, String)]) -> Result<bool> {
    let mut file = File::options().read(true).write(true).open(path)?;
    let long = file.metadata()?.len();
    let mut at = 0u64;
    while at + 8 <= long {
        let mut head = [0; 8];
        file.seek(SeekFrom::Start(at))?;
        file.read_exact(&mut head)?;
        let mut size = u64::from(n32(&head, 0).unwrap_or(0));
        if size == 1 { let mut more = [0; 8]; file.read_exact(&mut more)?; size = u64::from_be_bytes(more) }
        if size < 8 { break }
        if &head[4..] == b"moov" && at + size == long && size < u32::MAX.into() {
            let mut body = vec![1, 0, 0, 0, 0, 0, 0, 0, chapters.len().min(255) as u8];
            for (at, title) in chapters.iter().take(255) {
                let mut title = title.as_str();
                while title.len() > 255 { title = &title[..title.char_indices().next_back().map_or(0, |(n, _)| n)] }
                body.extend(((at * 1e7) as u64).to_be_bytes());
                body.push(title.len() as u8);
                body.extend(title.as_bytes());
            }
            let wrap = |name: &[u8], body: &[u8]| [&(body.len() as u32 + 8).to_be_bytes()[..], name, body].concat();
            let more = wrap(b"udta", &wrap(b"chpl", &body));
            file.seek(SeekFrom::End(0))?;
            file.write_all(&more)?;
            file.seek(SeekFrom::Start(at))?;
            file.write_all(&(size as u32 + more.len() as u32).to_be_bytes())?;
            return Ok(true);
        }
        at += size;
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn wrap(name: &[u8], parts: &[Vec<u8>]) -> Vec<u8> {
        let body = parts.concat();
        [&(body.len() as u32 + 8).to_be_bytes()[..], name, &body].concat()
    }
    fn words(all: &[u32]) -> Vec<u8> {
        all.iter().flat_map(|n| n.to_be_bytes()).collect()
    }
    /// 一条画面、一条声音的目录。`long` 是总长，千分之一秒。
    fn moov(long: u32) -> Vec<u8> {
        let trak = |id: u32, kind: &[u8], w: u32, h: u32, scale: u32| wrap(b"trak", &[
            wrap(b"tkhd", &[words(&[0, 0, 0, id, 0, long, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, w << 16, h << 16])]),
            wrap(b"mdia", &[wrap(b"mdhd", &[words(&[0, 0, 0, scale, 0, 0])]), wrap(b"hdlr", &[words(&[0, 0]), kind.to_vec(), words(&[0, 0, 0])])]),
        ]);
        wrap(b"moov", &[wrap(b"mvhd", &[words(&[0, 0, 0, 1000, long, 0])]), trak(1, b"vide", 1920, 1080, 600), trak(2, b"soun", 0, 0, 48000), wrap(b"mvex", &[wrap(b"trex", &[words(&[0, 2, 1, 1024, 0, 0])])])])
    }
    fn moof(id: u32, from: u32, each: Option<&[u32]>, count: u32) -> Vec<u8> {
        let run = match each { Some(all) => words(&[&[0x301, all.len() as u32, 0][..], &all.iter().flat_map(|d| [*d, 99]).collect::<Vec<_>>()].concat()), None => words(&[1, count, 0]) };
        wrap(b"moof", &[wrap(b"mfhd", &[words(&[0, 1])]), wrap(b"traf", &[wrap(b"tfhd", &[words(&[0, id])]), wrap(b"tfdt", &[words(&[0, from])]), wrap(b"trun", &[run])])])
    }
    fn put(room: &tool::Scratch, name: &str, parts: &[Vec<u8>]) -> std::path::PathBuf {
        let file = room.0.join(name);
        std::fs::write(&file, parts.concat()).unwrap();
        file
    }

    #[test]
    fn reads_a_finished_movie() {
        let room = tool::Scratch::new("mp4");
        let file = put(&room, "a.mp4", &[wrap(b"ftyp", &[words(&[0])]), wrap(b"mdat", &[vec![0; 100]]), moov(12_500)]);
        assert_eq!(read(&file), Some(Movie { width: 1920, height: 1080, seconds: 12.5, pieces: false, audio: true }));
        assert_eq!(read(&put(&room, "b.mp4", &[vec![1, 2, 3]])), None);
        // 章节写进去以后照样读得出
        assert!(add_chapters(&file, &[(1.0, "第 1 段".into()), (2.0, "长".repeat(200))]).unwrap());
        assert_eq!(read(&file).unwrap().seconds, 12.5);
        let data = std::fs::read(&file).unwrap();
        assert_eq!(find(&data, &[b"moov", b"udta", b"chpl"]).unwrap()[8], 2);
        let front = put(&room, "c.mp4", &[moov(1000), wrap(b"mdat", &[vec![0; 9]])]);
        assert!(!add_chapters(&front, &[(0.0, "a".into())]).unwrap(), "目录在前面的不动");
    }
    #[test]
    fn reads_what_was_recorded_before_a_crash() {
        let room = tool::Scratch::new("pieces");
        let mut parts = vec![moov(0), moof(1, 0, Some(&[10, 10, 580]), 0), wrap(b"mdat", &[vec![0; 50]]), moof(2, 0, None, 94), wrap(b"mdat", &[vec![0; 50]]), moof(1, 600, Some(&[600, 600]), 0), wrap(b"mdat", &[vec![0; 50]])];
        // 最后一段只写了一半
        let mut half = moof(1, 1800, Some(&[600]), 0);
        half.truncate(30);
        parts.push(half);
        let movie = read(&put(&room, "a.mp4", &parts)).unwrap();
        assert_eq!((movie.pieces, movie.seconds), (true, 3.0));
        // 去掉半截的，再去一次没有可去的；说明写全了、画面没写全的，那一对都不要
        let file = room.0.join("a.mp4");
        assert_eq!((trim(&file).unwrap(), trim(&file).unwrap(), read(&file).unwrap().seconds), (30, 0, 3.0));
        let lone = put(&room, "b.mp4", &[moov(0), moof(1, 0, Some(&[600]), 0), wrap(b"mdat", &[vec![0; 9]]), moof(1, 600, Some(&[600]), 0), vec![0, 0, 9, 9, b'm', b'd', b'a', b't', 1]]);
        assert!(trim(&lone).unwrap() > 0 && read(&lone).unwrap().seconds == 1.0);
    }
}
