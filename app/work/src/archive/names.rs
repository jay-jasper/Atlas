//! 压缩包里的名字：什么编码、能不能放、分卷有哪些。

use std::path::{Path, PathBuf};

use encoding_rs::{BIG5, EUC_KR, Encoding, GB18030, SHIFT_JIS, UTF_8};
use tool::name_of;

fn decode(bytes: &[u8], kind: &'static Encoding) -> Option<String> {
    kind.decode_without_bom_handling_and_without_replacement(bytes).map(Into::into)
}
/// 文件名是什么编码。包里没写时按内容猜，不看系统语言。
pub fn encoding(names: &[&[u8]]) -> &'static Encoding {
    let all = names.join(&b'\n');
    if decode(&all, UTF_8).is_some() {
        return UTF_8;
    }
    // 每种编码里，常用字都集中在一段。按哪种读，落在常用字里的最多，就是哪种
    let common = |kind: &Encoding, a: u8, b: u8| {
        if kind == GB18030 {
            (0xB0..=0xD7).contains(&a) && b >= 0xA1
        } else if kind == BIG5 {
            (0xA4..=0xC6).contains(&a)
        } else {
            a == 0x82 && b >= 0x9F || a == 0x83 && b <= 0x96 || (0x88..=0x97).contains(&a) || a == 0x81
        }
    };
    let mut best = (GB18030, 0.0);
    for kind in [GB18030, BIG5, SHIFT_JIS] {
        if decode(&all, kind).is_none() {
            continue;
        }
        let (mut at, mut good, mut count) = (0, 0, 0);
        while at < all.len() {
            if all[at] < 0x80 || at + 1 >= all.len() {
                at += 1;
                continue;
            }
            count += 1;
            good += usize::from(common(kind, all[at], all[at + 1]));
            at += 2;
        }
        let part = good as f64 / count.max(1) as f64;
        if part > best.1 {
            best = (kind, part);
        }
        // 韩文和简体中文用同一段，但韩文只到 C8；中文有三成多在后面
        if kind == GB18030 && count >= 10 && part > 0.95 && decode(&all, EUC_KR).is_some_and(|text| text.chars().all(|c| c.is_ascii() || ('가'..='힣').contains(&c))) {
            return EUC_KR;
        }
    }
    best.0
}
pub fn read(raw: &[u8], unicode: Option<String>, kind: &'static Encoding) -> String {
    let own = if kind == UTF_8 { None } else { decode(raw, UTF_8).or_else(|| decode(raw, kind)) };
    own.or(unicode).or_else(|| decode(raw, kind)).unwrap_or_else(|| String::from_utf8_lossy(raw).into_owned())
}
/// Mac 压缩时塞进去的没用的东西。
pub fn junk(name: &str) -> bool {
    name.starts_with("__MACOSX/") || name.ends_with(".DS_Store")
}
/// 只留在目标文件夹里的路径。带 `..` 的直接不要，开头的 `/` 和盘符去掉；Windows 不让用的字换成下划线。
pub fn inside(name: &str, windows: bool) -> Option<PathBuf> {
    let name = name.replace('\\', "/");
    let parts: Vec<&str> = name.split('/').filter(|part| !part.is_empty() && *part != ".").collect();
    if parts.is_empty() || parts.contains(&"..") {
        return None;
    }
    Some(parts.iter().map(|part| {
        let part: String = part.chars().map(|c| if matches!(c, ':' | '\0') || windows && (c < ' ' || "<>\"|?*".contains(c)) { '_' } else { c }).collect();
        let base = part.split('.').next().unwrap_or("").trim_end().to_lowercase();
        let device = matches!(base.as_str(), "con" | "prn" | "aux" | "nul") || base.len() == 4 && (base.starts_with("com") || base.starts_with("lpt")) && base.ends_with(|c: char| c.is_ascii_digit());
        // 末尾的点和空格会被 Windows 悄悄去掉，`.. ` 就又成了往上走
        if windows && (device || part.ends_with(['.', ' '])) { format!("{}_", part.trim_end_matches(['.', ' '])) } else { part }
    }).collect())
}
fn digits(text: &str) -> Option<u32> {
    (!text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())).then(|| text.parse().ok())?
}
/// 是第几卷：`x.part2.rar`、`x.7z.002`、`x.r01`。返回去掉卷号的名字、哪一种、第几卷。
fn volume(name: &str) -> Option<(String, char, u32)> {
    let name = name.to_lowercase();
    let (base, end) = name.rsplit_once('.')?;
    if end == "rar" {
        if let Some((base, part)) = base.rsplit_once('.') && let Some(n) = part.strip_prefix("part").and_then(digits) {
            return Some((base.into(), 'p', n));
        }
        return Some((base.into(), 'r', 0));
    }
    if end.len() == 3 && let Some(n) = digits(end) {
        return Some((base.into(), 'n', n));
    }
    let n = end.strip_prefix('r').filter(|n| n.len() == 2).and_then(digits)?;
    Some((base.into(), 'r', n + 1))
}
/// 分卷的全部文件。`.part1.rar`、`.r00`、`.7z.001` 都从第一卷开始读。
pub fn volumes(path: &Path) -> Vec<PathBuf> {
    let Some((base, kind, _)) = volume(&name_of(path)) else { return vec![path.into()] };
    let mut all: Vec<(u32, PathBuf)> = path.parent().and_then(|folder| folder.read_dir().ok()).into_iter().flatten().flatten()
        .filter(|one| one.file_type().is_ok_and(|kind| kind.is_file())) // 替身不算，免得读到别处
        .filter_map(|one| volume(&name_of(&one.path())).filter(|(b, k, _)| *b == base && *k == kind).map(|(.., n)| (n, one.path()))).collect();
    all.sort();
    if all.is_empty() { vec![path.into()] } else { all.into_iter().map(|one| one.1).collect() }
}
/// 名字看着像单独压过的一个文件，返回压以前叫什么。`a.tar.gz` 是包，不算。
pub fn alone(name: &str) -> Option<&str> {
    let (rest, end) = name.rsplit_once('.')?;
    let bag = rest.rsplit_once('.').is_some_and(|(_, inner)| inner.eq_ignore_ascii_case("tar"));
    (!bag && !rest.is_empty() && ["gz", "bz2", "xz", "zst", "lzma", "lz4"].contains(&end.to_lowercase().as_str())).then_some(rest)
}
/// 解出来的文件夹叫什么：去掉压缩包的扩展名，`a.tar.gz` 就是 `a`。
pub fn base(name: &str) -> &str {
    const ENDS: [&str; 20] = ["zip", "zipx", "rar", "7z", "tar", "gz", "tgz", "bz2", "tbz", "xz", "txz", "zst", "cbz", "cbr", "jar", "iso", "cpio", "xar", "lzma", "lz4"];
    match name.rsplit_once('.') {
        Some((rest, end)) if ENDS.contains(&end.to_lowercase().as_str()) || volume(name).is_some() || end.to_lowercase().strip_prefix("part").and_then(digits).is_some() => base(rest),
        _ => name,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guesses_the_encoding() {
        for (text, kind) in [("新建文件夹/工作报告.docx", GB18030), ("新增資料夾/會議紀錄.docx", BIG5), ("新しいフォルダー/ひらがな.txt", SHIFT_JIS), ("새 폴더/회의록 보고서 정리.txt", EUC_KR), ("报告.txt", UTF_8)] {
            let raw = kind.encode(text).0;
            assert_eq!(encoding(&[&raw]).name(), kind.name(), "{text}");
            assert_eq!(read(&raw, None, kind), text);
        }
    }
    #[test]
    fn knows_a_file_squeezed_alone() {
        assert_eq!((alone("报告.csv.GZ"), alone("a.xz"), alone("a.tar.gz"), alone("a.tgz"), alone(".gz"), alone("a.zip")), (Some("报告.csv"), Some("a"), None, None, None, None));
    }
    #[test]
    fn stays_inside() {
        assert_eq!(inside("/a/./b:c", false), Some("a/b_c".into()));
        assert_eq!((inside("a/../../b", false), inside("..\\b", false), inside("/", false)), (None, None, None));
        assert_eq!(inside("a/.. /con.txt/b?", true), Some(["a", "_", "con.txt_", "b_"].iter().collect()));
    }
    #[test]
    fn finds_volumes() {
        let place = tool::Scratch::new("volumes");
        for name in ["a.part1.rar", "a.part10.rar", "a.part2.rar", "b.part1.rar", "c.7z.001", "c.7z.002", "d.rar", "d.r00", "d.r01", "e.zip", "f.rar"] {
            std::fs::write(place.0.join(name), "").unwrap();
        }
        let all = |name: &str| volumes(&place.0.join(name)).iter().map(|one| name_of(one)).collect::<Vec<_>>().join(" ");
        assert_eq!(all("a.part2.rar"), "a.part1.rar a.part2.rar a.part10.rar");
        assert_eq!(all("c.7z.001"), "c.7z.001 c.7z.002");
        assert_eq!(all("d.rar"), "d.rar d.r00 d.r01");
        assert_eq!((all("e.zip"), all("f.rar")), ("e.zip".into(), "f.rar".into()));
        assert_eq!((base("a.tar.gz"), base("a.part1.rar"), base("c.7z.001"), base("v1.2")), ("a", "a", "c", "v1.2"));
    }
}
