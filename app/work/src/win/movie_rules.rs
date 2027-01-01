//! 只换掉 MP4、MOV 里的声音，画面一个字节都不动：方向、HDR、章节、拍摄信息全留着。不碰系统，在 Mac 上也测。
//!
//! 做法：在抄好的那份后面接上新的声音和新的目录（`moov`），旧目录改成空位（`free`）。画面在文件里的位置没变，所以不用改。
//! 旧的声音还留在文件里，没人指着它，只是占一点地方。
//! 系统自带的写法（Sink Writer）会把方向、颜色、别的轨道丢掉，也写不了 MOV，所以不用。

use std::{fs::File, io::{self, Read, Seek, SeekFrom, Write}};

/// 目录再大也不会超过这么多；再大多半是坏的。
const MOST: u64 = 256 << 20;

#[derive(Debug, PartialEq)]
pub enum Bad {
    /// 不是这种文件，或者坏了。
    Shape,
    Disk(io::ErrorKind),
}
impl From<io::Error> for Bad {
    fn from(error: io::Error) -> Self {
        if error.kind() == io::ErrorKind::UnexpectedEof { Self::Shape } else { Self::Disk(error.kind()) }
    }
}
type Fine<T> = Result<T, Bad>;

/// 一格：是什么，从哪到哪，头有多长。
#[derive(Clone, Copy, Debug)]
struct Atom {
    kind: [u8; 4],
    at: u64,
    size: u64,
    head: u64,
    /// 大小写的是零：一直到文件最后。
    open: bool,
}
fn number(data: &[u8], at: usize) -> Fine<u32> {
    data.get(at..at + 4).map(|four| u32::from_be_bytes(four.try_into().unwrap())).ok_or(Bad::Shape)
}
fn long(data: &[u8], at: usize) -> Fine<u64> {
    Ok(u64::from(number(data, at)?) << 32 | u64::from(number(data, at + 4)?))
}
fn put(data: &mut [u8], at: usize, new: &[u8]) -> Fine<()> {
    data.get_mut(at..at + new.len()).ok_or(Bad::Shape)?.copy_from_slice(new);
    Ok(())
}

/// 最外面的几格。
fn outer(file: &mut File) -> Fine<Vec<Atom>> {
    let end = file.seek(SeekFrom::End(0))?;
    let (mut at, mut all) = (0, vec![]);
    while at + 8 <= end {
        file.seek(SeekFrom::Start(at))?;
        let mut head = [0; 16];
        file.read_exact(&mut head[..8])?;
        let kind = head[4..8].try_into().unwrap();
        let (size, long_head, open) = match number(&head, 0)? {
            0 => (end - at, 8, true),
            1 => {
                file.read_exact(&mut head[8..])?;
                (long(&head, 8)?, 16, false)
            }
            size => (size.into(), 8, false),
        };
        if size < long_head || size > end - at {
            return Err(Bad::Shape);
        }
        all.push(Atom { kind, at, size, head: long_head, open });
        at += size;
    }
    Ok(all)
}
fn read(file: &mut File, atom: Atom) -> Fine<Vec<u8>> {
    if atom.size > MOST {
        return Err(Bad::Shape);
    }
    let mut data = vec![0; (atom.size - atom.head) as usize];
    file.seek(SeekFrom::Start(atom.at + atom.head))?;
    file.read_exact(&mut data)?;
    Ok(data)
}
/// 目录里面的一层：每一格是什么、里面有什么。
fn inner(data: &[u8]) -> Fine<Vec<([u8; 4], &[u8])>> {
    let (mut at, mut all) = (0, vec![]);
    while at + 8 <= data.len() {
        let (size, head) = match number(data, at)? {
            // QuickTime 有的一层最后放四个零
            0 => break,
            1 => (usize::try_from(long(data, at + 8)?).map_err(|_| Bad::Shape)?, 16),
            size => (size as usize, 8),
        };
        if size < head || size > data.len() - at {
            return Err(Bad::Shape);
        }
        all.push((data[at + 4..at + 8].try_into().unwrap(), &data[at + head..at + size]));
        at += size;
    }
    Ok(all)
}
fn wrap(kind: &[u8; 4], data: &[u8]) -> Fine<Vec<u8>> {
    let size = u32::try_from(data.len() + 8).map_err(|_| Bad::Shape)?;
    Ok([&size.to_be_bytes()[..], kind, data].concat())
}
fn find<'a>(data: &'a [u8], path: &[&[u8; 4]]) -> Fine<&'a [u8]> {
    path.iter().try_fold(data, |data, kind| inner(data)?.into_iter().find(|(one, _)| one == *kind).map(|(_, data)| data).ok_or(Bad::Shape))
}
/// 这一条是声音还是画面：`soun`、`vide`……
fn kind(track: &[u8]) -> Fine<[u8; 4]> {
    find(track, &[b"mdia", b"hdlr"])?.get(8..12).map(|four| four.try_into().unwrap()).ok_or(Bad::Shape)
}
/// `mvhd`、`mdhd` 里的一秒分多少格、一共多长；第二个数是“多长”写在哪、是不是八个字节。
fn clock(data: &[u8]) -> Fine<(u32, u64, usize, bool)> {
    if data.first() == Some(&1) { Ok((number(data, 20)?, long(data, 24)?, 24, true)) } else { Ok((number(data, 12)?, number(data, 16)?.into(), 16, false)) }
}
/// 写一个长度，四个字节写不下就写最大的。
fn put_long(data: &mut [u8], at: usize, wide: bool, value: u64) -> Fine<()> {
    if wide { put(data, at, &value.to_be_bytes()) } else { put(data, at, &u32::try_from(value).unwrap_or(u32::MAX).to_be_bytes()) }
}
fn scaled(value: u64, from: u32, to: u32) -> u64 {
    (u128::from(value) * u128::from(to) / u128::from(from.max(1))) as u64
}

/// 有没有画面、几条声音。不是 MP4、MOV 的，或者一边录一边写的那种（分成一段段），是 `Shape`。
pub fn tracks(file: &mut File) -> Fine<(usize, usize)> {
    let all = outer(file)?;
    if all.iter().any(|one| &one.kind == b"moof") {
        return Err(Bad::Shape);
    }
    let moov = read(file, *all.iter().find(|one| &one.kind == b"moov").ok_or(Bad::Shape)?)?;
    let kinds: Vec<_> = inner(&moov)?.into_iter().filter(|(one, _)| one == b"trak").map(|(_, track)| kind(track)).collect::<Fine<_>>()?;
    let count = |which: &[u8; 4]| kinds.iter().filter(|one| *one == which).count();
    Ok((count(b"vide"), count(b"soun")))
}

/// 新的一条声音，放进 `movie` 以后该是什么样。
struct New<'a> {
    /// 顶替哪一条，编号、开没开、语言照它的。
    old: &'a [u8],
    /// 整部片子一秒分多少格，声音那个文件里一秒分多少格。
    clock: u32,
    from: u32,
    /// 那个文件里的哪一段，挪到了哪：`(原来从哪, 多长, 现在从哪)`。
    moved: &'a [(u64, u64, u64)],
    /// 放进 MOV：声音的说明要换成 QuickTime 的写法，不然苹果的播放器打不开。
    quick: bool,
}
impl New<'_> {
    fn place(&self, at: u64) -> Fine<u64> {
        self.moved.iter().find(|(from, size, _)| at >= *from && at < from + size).map(|(from, _, to)| at - from + to).ok_or(Bad::Shape)
    }
    /// 一层层重写：位置换成新的，编号和长度换成这部片子的。
    fn rewrite(&self, data: &[u8], length: u64) -> Fine<Vec<u8>> {
        let mut out = vec![];
        for (kind, data) in inner(data)? {
            match &kind {
                b"mdia" | b"minf" | b"stbl" | b"edts" => out.extend(wrap(&kind, &self.rewrite(data, length)?)?),
                b"stco" | b"co64" => {
                    let wide = &kind == b"co64";
                    let count = number(data, 4)? as usize;
                    let mut new = [&[0; 4][..], &(count as u32).to_be_bytes()].concat();
                    for n in 0..count {
                        let at = if wide { long(data, 8 + n * 8)? } else { number(data, 8 + n * 4)?.into() };
                        new.extend(self.place(at)?.to_be_bytes());
                    }
                    out.extend(wrap(b"co64", &new)?);
                }
                b"stsd" if self.quick => out.extend(wrap(&kind, &quick(data)?)?),
                b"tkhd" => {
                    let (mut new, old) = (data.to_vec(), find(self.old, &[b"tkhd"])?);
                    let (wide, old_wide) = (data.first() == Some(&1), old.first() == Some(&1));
                    // 版本后面三个字节是开没开；编号；一起只放一条的那一组
                    put(&mut new, 1, old.get(1..4).ok_or(Bad::Shape)?)?;
                    put(&mut new, if wide { 20 } else { 12 }, &number(old, if old_wide { 20 } else { 12 })?.to_be_bytes())?;
                    put_long(&mut new, if wide { 28 } else { 20 }, wide, length)?;
                    let group = if old_wide { 46 } else { 34 };
                    put(&mut new, if wide { 46 } else { 34 }, old.get(group..group + 2).ok_or(Bad::Shape)?)?;
                    out.extend(wrap(&kind, &new)?);
                }
                b"mdhd" => {
                    let (mut new, old) = (data.to_vec(), find(self.old, &[b"mdia", b"mdhd"])?);
                    let place = |data: &[u8]| if data.first() == Some(&1) { 32 } else { 20 };
                    put(&mut new, place(data), old.get(place(old)..place(old) + 2).ok_or(Bad::Shape)?)?;
                    out.extend(wrap(&kind, &new)?);
                }
                // 每一段在片子里多长，按片子的格数写
                b"elst" => {
                    let (mut new, wide) = (data.to_vec(), data.first() == Some(&1));
                    for n in 0..number(data, 4)? as usize {
                        let at = 8 + n * if wide { 20 } else { 12 };
                        let size = if wide { long(data, at)? } else { number(data, at)?.into() };
                        put_long(&mut new, at, wide, scaled(size, self.from, self.clock))?;
                    }
                    out.extend(wrap(&kind, &new)?);
                }
                _ => out.extend(wrap(&kind, data)?),
            }
        }
        Ok(out)
    }
}

/// AAC 的说明从 MP4 的写法换成 MOV 的：多四个数字，解码要的那份（`esds`）收进 `wave` 里。
fn quick(data: &[u8]) -> Fine<Vec<u8>> {
    let mut out = data.get(..8).ok_or(Bad::Shape)?.to_vec();
    for (kind, one) in inner(&data[8..])? {
        if &kind != b"mp4a" || one.get(8..10) != Some(&[0, 0]) {
            out.extend(wrap(&kind, one)?);
            continue;
        }
        let mut new = one.get(..28).ok_or(Bad::Shape)?.to_vec();
        // 第一版；压缩的声音这一栏写 -2
        put(&mut new, 8, &[0, 1])?;
        put(&mut new, 20, &(-2i16).to_be_bytes())?;
        // 一包 1024 个，大小不固定，解开是 16 位
        new.extend([1024u32, 0, 0, 2].iter().flat_map(|one| one.to_be_bytes()));
        let esds = inner(&one[28..])?.into_iter().find(|(kind, _)| kind == b"esds").ok_or(Bad::Shape)?.1;
        new.extend(wrap(b"wave", &[wrap(b"frma", b"mp4a")?, wrap(b"mp4a", &[0; 4])?, wrap(b"esds", esds)?, wrap(&[0; 4], &[])?].concat())?);
        out.extend(wrap(&kind, &new)?);
    }
    Ok(out)
}

/// 把 `movie` 里的声音换成 `sounds` 里的，一个文件一条，按先后顶替；多出来的旧声音去掉（系统读不了，去不了噪）。
/// `movie` 是已经抄好的那份，直接改；中途停了、出错了就不能用了。
pub fn swap(movie: &mut File, sounds: &mut [File], stopped: &dyn Fn() -> bool) -> Fine<()> {
    let all = outer(movie)?;
    let old = *all.iter().find(|one| &one.kind == b"moov").ok_or(Bad::Shape)?;
    let data = read(movie, old)?;
    // 最后一格写着“到文件最后”：后面还要接东西，先写上真的大小
    if let Some(last) = all.last().filter(|one| one.open) {
        movie.seek(SeekFrom::Start(last.at))?;
        movie.write_all(&u32::try_from(last.size).map_err(|_| Bad::Shape)?.to_be_bytes())?;
    }
    let mut end = movie.seek(SeekFrom::End(0))?;
    // 老的 MOV 没有开头那一格
    let quick = match all.iter().find(|one| &one.kind == b"ftyp") {
        Some(about) => read(movie, *about)?.starts_with(b"qt  "),
        None => true,
    };
    let (scale, whole, ..) = clock(find(&data, &[b"mvhd"])?)?;
    let tracks: Vec<&[u8]> = inner(&data)?.into_iter().filter(|(one, _)| one == b"trak").map(|(_, track)| track).collect();
    let mut old_sounds = vec![];
    for track in tracks {
        if &kind(track)? == b"soun" {
            old_sounds.push(track);
        }
    }
    if old_sounds.len() < sounds.len() {
        return Err(Bad::Shape);
    }
    let (mut new, mut longest) = (vec![], whole);
    for (sound, old) in sounds.iter_mut().zip(old_sounds) {
        let parts = outer(sound)?;
        let mut moved = vec![];
        for part in parts.iter().filter(|one| &one.kind == b"mdat") {
            let size = part.size - part.head;
            movie.seek(SeekFrom::Start(end))?;
            movie.write_all(&[&1u32.to_be_bytes()[..], b"mdat", &(size + 16).to_be_bytes()].concat())?;
            moved.push((part.at + part.head, size, end + 16));
            sound.seek(SeekFrom::Start(part.at + part.head))?;
            let mut left = size;
            while left > 0 {
                if stopped() {
                    return Err(Bad::Disk(io::ErrorKind::Interrupted));
                }
                let step = io::copy(&mut Read::by_ref(sound).take(left.min(8 << 20)), movie)?;
                if step == 0 {
                    return Err(Bad::Shape);
                }
                left -= step;
            }
            end += size + 16;
        }
        let moov = read(sound, *parts.iter().find(|one| &one.kind == b"moov").ok_or(Bad::Shape)?)?;
        let from = clock(find(&moov, &[b"mvhd"])?)?.0;
        let mut found = None;
        for (_, track) in inner(&moov)?.into_iter().filter(|(one, _)| one == b"trak") {
            if &kind(track)? == b"soun" {
                found = Some(track);
                break;
            }
        }
        let track = found.ok_or(Bad::Shape)?;
        let (parts, long, ..) = clock(find(track, &[b"mdia", b"mdhd"])?)?;
        let length = scaled(long, parts, scale);
        longest = longest.max(length);
        new.push(New { old, clock: scale, from, moved: &moved, quick }.rewrite(track, length)?);
    }
    let mut out = vec![];
    let mut new = new.into_iter();
    for (one, data) in inner(&data)? {
        if &one == b"trak" && &kind(data)? == b"soun" {
            if let Some(track) = new.next() {
                out.extend(wrap(b"trak", &track)?);
            }
        } else if &one == b"mvhd" {
            let mut head = data.to_vec();
            let (.., at, wide) = clock(data)?;
            put_long(&mut head, at, wide, longest)?;
            out.extend(wrap(&one, &head)?);
        } else {
            out.extend(wrap(&one, data)?);
        }
    }
    movie.seek(SeekFrom::Start(end))?;
    movie.write_all(&wrap(b"moov", &out)?)?;
    // 新目录写好了，才让旧的作废
    movie.seek(SeekFrom::Start(old.at + 4))?;
    movie.write_all(b"free")?;
    Ok(movie.flush()?)
}

#[cfg(test)]
mod tests {
    use std::{fs::OpenOptions, path::{Path, PathBuf}};

    use super::*;

    fn full(kind: &[u8; 4], numbers: &[u32]) -> Vec<u8> {
        wrap(kind, &[&[0; 4][..], &numbers.iter().flat_map(|one| one.to_be_bytes()).collect::<Vec<_>>()].concat()).unwrap()
    }
    fn track(what: &[u8; 4], id: u32, chunks: &[u32], length: u32) -> Vec<u8> {
        let handler = wrap(b"hdlr", &[&[0; 8][..], what, &[0; 13]].concat()).unwrap();
        let places = full(b"stco", &[&[chunks.len() as u32], chunks].concat());
        let table = wrap(b"stbl", &[full(b"stsd", &[0]), places].concat()).unwrap();
        let media = [full(b"mdhd", &[0, 0, 1000, length, 0x55c4_0000]), handler, wrap(b"minf", &table).unwrap()].concat();
        let mut head = vec![0, 0, id, 0, length];
        head.extend([0; 12]);
        wrap(b"trak", &[full(b"tkhd", &head), wrap(b"mdia", &media).unwrap()].concat()).unwrap()
    }
    fn file(place: &Path, name: &str, atoms: &[Vec<u8>]) -> PathBuf {
        let path = place.join(name);
        std::fs::write(&path, atoms.concat()).unwrap();
        path
    }
    fn open(path: &Path) -> File {
        OpenOptions::new().read(true).write(true).open(path).unwrap()
    }
    /// 第 `n` 条的第一块，在文件里从那个位置起的几个字节。
    fn first(path: &Path, n: usize) -> Vec<u8> {
        let mut file = open(path);
        let all = outer(&mut file).unwrap();
        let moov = read(&mut file, *all.iter().find(|one| &one.kind == b"moov").unwrap()).unwrap();
        let track = inner(&moov).unwrap().into_iter().filter(|(one, _)| one == b"trak").nth(n).unwrap().1;
        let table = find(track, &[b"mdia", b"minf", b"stbl"]).unwrap();
        let at = find(table, &[b"co64"]).map_or_else(|_| u64::from(number(find(table, &[b"stco"]).unwrap(), 8).unwrap()), |data| long(data, 8).unwrap()) as usize;
        std::fs::read(path).unwrap()[at..at + 5].to_vec()
    }

    #[test]
    fn swaps_the_sound_and_leaves_the_picture() {
        let place = tool::Scratch::new("movie");
        // 目录在前面，最后一格写着“到文件最后”
        let head = wrap(b"ftyp", b"isom\0\0\0\0").unwrap();
        let clock = full(b"mvhd", &[0, 0, 600, 1200]);
        let build = |a: u32, b: u32| wrap(b"moov", &[clock.clone(), track(b"vide", 1, &[a], 2000), track(b"soun", 7, &[b], 2000), wrap(b"udta", b"kept").unwrap()].concat()).unwrap();
        let start = (head.len() + build(0, 0).len() + 8) as u32;
        let movie = file(&place.0, "a.mp4", &[head.clone(), build(start, start + 5), b"\0\0\0\0mdat".to_vec(), b"PICTUOLDSO".to_vec()]);
        let sound = file(&place.0, "a.m4a", &[head.clone(), wrap(b"mdat", b"NEWSO").unwrap(), wrap(b"moov", &[full(b"mvhd", &[0, 0, 1000, 3000]), track(b"soun", 1, &[head.len() as u32 + 8], 3000)].concat()).unwrap()]);
        assert_eq!(tracks(&mut open(&movie)), Ok((1, 1)));
        let before = std::fs::read(&movie).unwrap();
        swap(&mut open(&movie), &mut [open(&sound)], &|| false).unwrap();
        assert_eq!((first(&movie, 0), first(&movie, 1)), (b"PICTU".to_vec(), b"NEWSO".to_vec()));
        let mut now = open(&movie);
        let all = outer(&mut now).unwrap();
        assert_eq!(all.iter().map(|one| &one.kind).collect::<Vec<_>>(), [b"ftyp", b"free", b"mdat", b"mdat", b"moov"]);
        let moov = read(&mut now, all[4]).unwrap();
        assert_eq!(find(&moov, &[b"udta"]).unwrap(), b"kept");
        assert_eq!(super::clock(find(&moov, &[b"mvhd"]).unwrap()).unwrap().1, 1800, "声音更长，跟着变长");
        let track = inner(&moov).unwrap()[2].1;
        assert_eq!((number(find(track, &[b"tkhd"]).unwrap(), 12), number(find(track, &[b"tkhd"]).unwrap(), 20)), (Ok(7), Ok(1800)));
        // 画面那一段一个字节都没动
        let after = std::fs::read(&movie).unwrap();
        assert_eq!(after[start as usize..before.len()], before[start as usize..]);
    }

    #[test]
    fn refuses_what_it_cannot_do_right() {
        let place = tool::Scratch::new("movie-bad");
        let head = wrap(b"ftyp", b"isom").unwrap();
        for (name, atoms) in [("空", vec![]), ("字", vec![b"hello there, not a movie".to_vec()]), ("没有目录", vec![head.clone()]), ("分段", vec![head.clone(), wrap(b"moov", b"").unwrap(), wrap(b"moof", b"").unwrap()]), ("太短", vec![b"\0\0\x10\0moov".to_vec()])] {
            assert_eq!(tracks(&mut open(&file(&place.0, name, &atoms))), Err(Bad::Shape), "{name}");
        }
        let silent = file(&place.0, "无声", &[head.clone(), wrap(b"moov", &[full(b"mvhd", &[0, 0, 600, 1]), track(b"vide", 1, &[0], 1)].concat()).unwrap()]);
        assert_eq!(tracks(&mut open(&silent)), Ok((1, 0)));
        assert_eq!(swap(&mut open(&silent), &mut [open(&silent)], &|| false), Err(Bad::Shape));
    }

    #[test]
    fn a_mov_gets_its_own_way_of_describing_sound() {
        let esds = wrap(b"esds", b"codes").unwrap();
        let old = [&[0, 0, 0, 0, 0, 0, 0, 1][..], &wrap(b"mp4a", &[&[0; 28][..], &esds].concat()).unwrap()].concat();
        let new = quick(&old).unwrap();
        let entry = inner(&new[8..]).unwrap()[0].1;
        assert_eq!((entry[9], number(entry, 28)), (1, Ok(1024)));
        assert_eq!(find(&entry[44..], &[b"wave", b"esds"]).unwrap(), b"codes");
        assert_eq!(quick(&new).unwrap(), new, "已经是的不动");
        assert!(quick(&[0; 3]).is_err());
    }
}
