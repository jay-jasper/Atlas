//! 读 `winget` 列出来的表，和这台装着的应用对上，只算不碰系统。
//!
//! 为什么读表格：给程序用的写法 `winget` 的正式版还没有；PowerShell 的那个模块要另外装，系统不自带；COM 接口不在 `windows` 里。
//! `winget export` 是 JSON，可是不说有没有新版本，只拿它补被截短的编号。
//! 表的每一列从哪开始，看表头和分隔线，再拿每一行核对；对不上就说读不了，不猜。

use serde_json::Value;
use unicode_segmentation::UnicodeSegmentation;

/// 表里的一行。太长的被它截短，末尾是 `…`。
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub name: String,
    pub id: String,
    pub version: String,
    /// 新的版本，没有新的是空的。
    pub found: String,
}
const CUT: char = '…';

/// 一个字占几格，和 `winget` 一样只看头一个字：中日韩的和表情占两格。
fn wide(piece: &str) -> usize {
    const WIDE: &[(u32, u32)] = &[
        (0x1100, 0x115f), (0x231a, 0x231b), (0x2329, 0x232a), (0x23e9, 0x23ec), (0x23f0, 0x23f0), (0x23f3, 0x23f3), (0x25fd, 0x25fe), (0x2614, 0x2615), (0x2648, 0x2653), (0x267f, 0x267f), (0x2693, 0x2693), (0x26a1, 0x26a1),
        (0x26aa, 0x26ab), (0x26bd, 0x26be), (0x26c4, 0x26c5), (0x26ce, 0x26ce), (0x26d4, 0x26d4), (0x26ea, 0x26ea), (0x26f2, 0x26f3), (0x26f5, 0x26f5), (0x26fa, 0x26fa), (0x26fd, 0x26fd), (0x2705, 0x2705), (0x270a, 0x270b),
        (0x2728, 0x2728), (0x274c, 0x274c), (0x274e, 0x274e), (0x2753, 0x2755), (0x2757, 0x2757), (0x2795, 0x2797), (0x27b0, 0x27b0), (0x27bf, 0x27bf), (0x2b1b, 0x2b1c), (0x2b50, 0x2b50), (0x2b55, 0x2b55),
        (0x2e80, 0x303e), (0x3041, 0x4dbf), (0x4e00, 0xa4cf), (0xa960, 0xa97f), (0xac00, 0xd7a3), (0xf900, 0xfaff), (0xfe10, 0xfe19), (0xfe30, 0xfe6f), (0xff01, 0xff60), (0xffe0, 0xffe6),
        (0x1f004, 0x1f004), (0x1f0cf, 0x1f0cf), (0x1f18e, 0x1f18e), (0x1f191, 0x1f19a), (0x1f200, 0x1f320), (0x1f32d, 0x1f335), (0x1f337, 0x1f37c), (0x1f37e, 0x1f393), (0x1f3a0, 0x1f3ca), (0x1f3cf, 0x1f3d3), (0x1f3e0, 0x1f3f0),
        (0x1f3f4, 0x1f3f4), (0x1f3f8, 0x1f43e), (0x1f440, 0x1f440), (0x1f442, 0x1f4fc), (0x1f4ff, 0x1f53d), (0x1f54b, 0x1f567), (0x1f57a, 0x1f57a), (0x1f595, 0x1f596), (0x1f5a4, 0x1f5a4), (0x1f5fb, 0x1f64f), (0x1f680, 0x1f6c5),
        (0x1f6cc, 0x1f6cc), (0x1f6d0, 0x1f6d2), (0x1f6d5, 0x1f6df), (0x1f6eb, 0x1f6ec), (0x1f6f4, 0x1f6fc), (0x1f7e0, 0x1f7f0), (0x1f90c, 0x1f93a), (0x1f93c, 0x1f945), (0x1f947, 0x1f9ff), (0x1fa70, 0x1faff), (0x20000, 0x3fffd),
    ];
    let code = piece.chars().next().map_or(0, u32::from);
    if WIDE.iter().any(|(from, to)| (*from..=*to).contains(&code)) { 2 } else { 1 }
}
/// 一行里的字和各自从第几格开始。
fn placed(line: &str) -> Vec<(usize, &str)> {
    let mut at = 0;
    line.graphemes(true).map(|piece| { let here = at; at += wide(piece); (here, piece) }).collect()
}
/// 转圈和进度条写在同一行，用回车盖掉；留最后写上去的。颜色的记号也去掉。
fn plain(line: &str) -> String {
    let (mut text, mut rest) = (String::new(), line.chars().peekable());
    while let Some(c) = rest.next() {
        match c {
            '\u{1b}' if rest.peek() == Some(&'[') => {
                rest.next();
                // 数字和分号后面的那个字母结束
                for c in rest.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            '\u{feff}' | '\u{8}' => {}
            _ => text.push(c),
        }
    }
    text.split('\r').rev().find(|part| !part.trim().is_empty()).unwrap_or_default().trim_end().to_owned()
}
/// 表头里中间带空格的，是一列不是两列。只有韩文有。
const TWO: &[&str] = &["장치 ID", "사용 가능"];
/// 每一列从第几格开始。
fn starts(header: &str) -> Vec<usize> {
    let header = TWO.iter().fold(header.to_owned(), |text, two| text.replace(two, &two.replace(' ', "_")));
    let all = placed(&header);
    all.iter().enumerate().filter(|(n, (_, piece))| *piece != " " && (*n == 0 || all[n - 1].1 == " ")).map(|(_, (at, _))| *at).collect()
}
/// 照列切开。列和列之间一定空着一格，不空就不是表里的一行。
fn cells(line: &str, starts: &[usize]) -> Option<Vec<String>> {
    let all = placed(line);
    let end = all.last().map_or(0, |(at, piece)| at + wide(piece));
    // 至少要写到版本那一列
    if end <= *starts.get(2)? || starts[1..].iter().any(|start| all.iter().any(|(at, piece)| *piece != " " && *at < *start && at + wide(piece) >= *start)) {
        return None;
    }
    Some(starts.iter().enumerate().map(|(n, from)| {
        let to = starts.get(n + 1).copied().unwrap_or(usize::MAX);
        all.iter().filter(|(at, _)| (*from..to).contains(at)).map(|(_, piece)| *piece).collect::<String>().trim().to_owned()
    }).collect())
}
/// 是不是清单里的编号，例如 `Mozilla.Firefox`。清单里没有的写成 `ARP\…`、`MSIX\…` 或者一串数字，不算。
fn is_id(text: &str) -> bool {
    let text = text.strip_suffix(CUT).unwrap_or(text);
    let parts: Vec<&str> = text.split('.').collect();
    !text.is_empty() && (2..=8).contains(&parts.len()) && parts.iter().enumerate().all(|(n, part)| (!part.is_empty() || n + 1 == parts.len()) && part.chars().count() <= 32 && !part.chars().any(|c| c.is_whitespace() || c.is_control() || r#"\/:*?"<>|{}"#.contains(c)))
}
/// 表里有清单编号的每一行。一张表都没有是空的；有表、认不出列的是 `None`。
/// 要带着 `--source winget` 问：这样不会有“源”那一列，第四列就一定是新版本。
pub fn rows(text: &str) -> Option<Vec<Row>> {
    let lines: Vec<String> = text.split('\n').map(plain).collect();
    let mut out = vec![];
    for (n, line) in lines.iter().enumerate() {
        // 分隔线：一整行都是短横，上面是表头
        if n == 0 || line.len() < 12 || !line.bytes().all(|c| c == b'-') || lines[n - 1].is_empty() {
            continue;
        }
        let starts = starts(&lines[n - 1]);
        if !(3..=4).contains(&starts.len()) {
            return None;
        }
        // 后面跟着的“几个可以更新”这种话，切不成列，也没有编号
        out.extend(lines[n + 1..].iter().take_while(|line| !line.is_empty()).filter_map(|line| cells(line, &starts)).filter(|cells| is_id(&cells[1])).map(|mut cells| {
            let found = if cells.len() > 3 { cells.remove(3) } else { String::new() };
            let [name, id, version] = [0, 1, 2].map(|n| std::mem::take(&mut cells[n]));
            Row { name, id, version, found }
        }));
    }
    Some(out)
}

/// `winget export` 写的清单里的编号。
pub fn exported(text: &str) -> Vec<String> {
    let all: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).unwrap_or_default();
    let sources = all["Sources"].as_array().into_iter().flatten();
    sources.flat_map(|source| source["Packages"].as_array().into_iter().flatten()).filter_map(|one| one["PackageIdentifier"].as_str().map(str::to_owned)).collect()
}
pub fn is_cut(text: &str) -> bool {
    text.ends_with(CUT)
}
/// 截短了的补全；有两个都对得上就不补。
pub fn whole<'a>(id: &str, all: &'a [String]) -> Option<&'a str> {
    let start = id.strip_suffix(CUT)?;
    let mut fits = all.iter().filter(|one| one.starts_with(start));
    fits.next().filter(|_| fits.next().is_none()).map(String::as_str)
}

/// 一样，或者截短以前的部分一样。
fn same(shown: &str, real: &str) -> bool {
    let (shown, real) = (shown.to_lowercase(), real.trim().to_lowercase());
    shown.strip_suffix(CUT).map_or(shown == real, |start| start.chars().count() >= 4 && real.starts_with(start))
}
/// 每一行说的是哪个应用。`apps` 是名字和版本。名字一样的有几个，就要版本也对得上；还分不清的不对。
pub fn pair(rows: &[Row], apps: &[(String, String)]) -> Vec<Option<usize>> {
    rows.iter().map(|row| {
        let named: Vec<usize> = (0..apps.len()).filter(|n| same(&row.name, &apps[*n].0)).collect();
        let exact: Vec<usize> = named.iter().copied().filter(|n| same(&row.version, &apps[*n].1)).collect();
        match (&exact[..], &named[..]) {
            ([one], _) => Some(*one),
            // 名字截短了的，版本也要对上才算
            ([], [one]) if !is_cut(&row.name) => Some(*one),
            _ => None,
        }
    }).collect()
}
/// `newer`、`same`，装着的是哪版都不知道的是 `unlike`。
pub fn state(row: &Row) -> &'static str {
    if row.found.is_empty() { "same" } else if row.version.is_empty() || row.version.eq_ignore_ascii_case("unknown") { "unlike" } else { "newer" }
}
/// 给用户自己到终端里运行的。编号里有命令行认得的记号就不给。
pub fn command(row: &Row) -> Option<String> {
    let clean = is_id(&row.id) && !is_cut(&row.id) && row.id.chars().all(|c| c.is_alphanumeric() || "._-+".contains(c)) && !row.id.starts_with('-');
    let unknown = if state(row) == "unlike" { " --include-unknown" } else { "" };
    clean.then(|| format!("winget upgrade --id {} --exact --source winget{unknown}", row.id))
}

/// 它退出时的代号说明什么。空的是做完了。
pub fn verdict(code: u32) -> Option<String> {
    match code {
        // 一个都没找到、没有能更新的，也是答案
        0 | 0x8A15_0014 | 0x8A15_002B => None,
        // 要先同意协议：由用户自己看过再同意
        0x8A15_0046 => Some("failed:winget.agree".into()),
        0x8A15_0045 | 0x8A15_004B => Some("failed:connect".into()),
        _ => Some(format!("failed:winget 0x{code:08X}")),
    }
}
/// 老的 `winget` 不认得我们写的参数。
pub const UNKNOWN_WORD: u32 = 0x8A15_0002;

#[cfg(test)]
mod tests {
    use super::*;

    /// 照 `winget` 的写法排一张表：每列和最宽的一样宽，中间空一格；超过 `most` 的截短。
    fn table(rows: &[[&str; 4]], most: [usize; 4]) -> String {
        let long = |text: &str| text.graphemes(true).map(wide).sum::<usize>();
        let wides: Vec<usize> = (0..4).map(|n| rows.iter().map(|row| long(row[n])).max().unwrap().min(most[n])).collect();
        // 一整列都空着的，它连表头都不写
        let shown: Vec<usize> = (0..4).filter(|n| rows[1..].iter().any(|row| !row[*n].is_empty())).collect();
        let line = |row: &[&str; 4]| shown.iter().map(|n| {
            let mut text = row[*n].to_owned();
            if long(&text) > wides[*n] {
                while long(&text) > wides[*n] - 1 {
                    text.pop();
                }
                text.push(CUT);
            }
            let gap = wides[*n] - long(&text);
            if Some(n) == shown.last() { text } else { text + &" ".repeat(gap + 1) }
        }).collect::<String>();
        let bar = "-".repeat(shown.iter().map(|n| wides[*n] + 1).sum::<usize>() - 1);
        [line(&rows[0]), bar].into_iter().chain(rows[1..].iter().map(line)).map(|line| line + "\r\n").collect()
    }
    fn row(name: &str, id: &str, version: &str, found: &str) -> Row {
        Row { name: name.into(), id: id.into(), version: version.into(), found: found.into() }
    }
    const ALL: [usize; 4] = [200; 4];

    #[test]
    fn reads_an_english_table() {
        // 照真的样子写死一份，不靠上面那个排
        let text = "\
Name                       Id                         Version     Available\r\n\
-----------------------------------------------------------------------\r\n\
7-Zip 24.08 (x64)          7zip.7zip                  24.08       25.01\r\n\
Microsoft Visual C++ 2015  Microsoft.VCRedist.2015+.x 14.40.338   14.44.352\r\n\
Zoom                       Zoom.Zoom                  Unknown     6.2.11\r\n\
3 upgrades available.\r\n\
1 package(s) have version numbers that cannot be determined. Use --include-unknown to see all results.\r\n";
        assert_eq!(rows(text).unwrap(), [row("7-Zip 24.08 (x64)", "7zip.7zip", "24.08", "25.01"), row("Microsoft Visual C++ 2015", "Microsoft.VCRedist.2015+.x", "14.40.338", "14.44.352"), row("Zoom", "Zoom.Zoom", "Unknown", "6.2.11")]);
    }

    #[test]
    fn counts_chinese_as_two() {
        let text = table(&[["名称", "ID", "版本", "可用"], ["微信", "Tencent.WeChat", "3.9.12", "4.0.1"], ["Git", "Git.Git", "2.47.0", "2.48.1"], ["腾讯会议（国内版）", "Tencent.TencentMeeting", "3.29", "3.30"]], ALL) + "3 升级可用。\r\n";
        assert_eq!(rows(&text).unwrap(), [row("微信", "Tencent.WeChat", "3.9.12", "4.0.1"), row("Git", "Git.Git", "2.47.0", "2.48.1"), row("腾讯会议（国内版）", "Tencent.TencentMeeting", "3.29", "3.30")]);
        // 表头比内容宽，列和列之间只剩一格
        let text = table(&[["Nom", "ID", "Version", "Disponible"], ["A", "A.A", "1", "2"]], ALL);
        assert!(text.starts_with("Nom ID  Version Disponible"));
        assert_eq!(rows(&text).unwrap(), [row("A", "A.A", "1", "2")]);
        // 韩文的表头中间有空格，还是四列
        let text = table(&[["이름", "장치 ID", "버전", "사용 가능"], ["곰플레이어", "GOM.Player", "2.3", "2.4"]], ALL);
        assert_eq!(rows(&text).unwrap(), [row("곰플레이어", "GOM.Player", "2.3", "2.4")]);
    }

    #[test]
    fn ignores_what_the_progress_bar_left() {
        let body = table(&[["Name", "Id", "Version", "Available"], ["Git", "Git.Git", "2.47.0", "2.48.1"]], ALL);
        for before in ["\r   - \r   \\ \r   | \r                    \r", "\u{feff}", "\r  ██████▒▒▒▒  1.00 MB / 5.00 MB\r  ██████████  5.00 MB / 5.00 MB\r\n\r   - \r", "\u{1b}[?25l\u{1b}[36m\u{1b}[0m\r", "尝试更新源失败： winget\r\n"] {
            assert_eq!(rows(&format!("{before}{body}")).unwrap(), [row("Git", "Git.Git", "2.47.0", "2.48.1")], "{before:?}");
        }
    }

    #[test]
    fn reads_both_tables_and_only_what_is_in_the_catalog() {
        let first = table(&[["Name", "Id", "Version", "Available"], ["Git", "Git.Git", "2.47.0", "2.48.1"]], ALL);
        let second = table(&[["Name", "Id", "Version", "Available"], ["Discord", "Discord.Discord", "1.0.9", "1.0.10"]], ALL);
        let text = format!("{first}1 upgrades available.\r\n\r\nThe following packages have an upgrade available, but require explicit targeting for upgrade:\r\n{second}");
        assert_eq!(rows(&text).unwrap().iter().map(|row| &*row.id).collect::<Vec<_>>(), ["Git.Git", "Discord.Discord"]);
        // 没有新版本的那张只有三列
        let list = table(&[["名称", "ID", "版本", "可用"], ["画图工具", r"ARP\Machine\X64\{1F2A}", "1.0", ""], ["计算器", r"MSIX\Microsoft.WindowsCalculator_11_x64__8wekyb3d8bbwe", "11", ""], ["Git", "Git.Git", "2.48.1", ""]], ALL);
        assert_eq!(rows(&list).unwrap(), [row("Git", "Git.Git", "2.48.1", "")]);
        assert_eq!((rows(""), rows("No installed package found matching input criteria.\r\n")), (Some(vec![]), Some(vec![])));
    }

    #[test]
    fn does_not_guess_a_table_it_cannot_read() {
        // 多一列、少一列都不认
        assert_eq!(rows("Name Id Version Available Source\r\n--------------------------------\r\nGit  Git.Git 1 2 winget\r\n"), None);
        assert_eq!(rows("Name            Id\r\n-----------------\r\nGit             Git.Git\r\n"), None);
        // 有一行和列对不齐，只丢那一行
        let text = "Name   Id         Version Available\r\n-----------------------------------\r\nGit    Git.Git    2.47.0  2.48.1\r\nA longer name B.B 1.0     2.0\r\nVim    vim.vim    9.0     9.1\r\n";
        assert_eq!(rows(text).unwrap().iter().map(|row| &*row.name).collect::<Vec<_>>(), ["Git", "Vim"]);
    }

    #[test]
    fn completes_what_was_cut_short() {
        let text = table(&[["名称", "ID", "版本", "可用"], ["一个名字特别长的画图工具", "Someone.VeryLongPackageName", "1.0", "2.0"], ["Git", "Git.Git", "2.47.0", "2.48.1"]], [12, 14, 20, 20]);
        let all = rows(&text).unwrap();
        assert_eq!((&*all[0].name, &*all[0].id, &*all[0].found), ("一个名字特…", "Someone.VeryL…", "2.0"));
        let json = r#"{"Sources":[{"Packages":[{"PackageIdentifier":"Someone.VeryLongPackageName"},{"PackageIdentifier":"Git.Git"}],"SourceDetails":{"Name":"winget"}}]}"#;
        let ids = exported(json);
        assert_eq!(whole(&all[0].id, &ids), Some("Someone.VeryLongPackageName"));
        assert!(is_cut(&all[0].id) && command(&all[0]).is_none(), "截短了的编号不能写进命令");
        let two = ["Someone.VeryLong".to_owned(), "Someone.VeryLate".into()];
        assert_eq!((whole("Someone.Very…", &two), whole("Git.Git", &ids), exported("不是")), (None, None, vec![]));
    }

    #[test]
    fn pairs_rows_with_apps() {
        let apps = [("Git", "2.47.0"), ("Python 3.12 (64-bit)", "3.12.1"), ("Notes", "1.0"), ("Notes", "2.0"), ("一个名字特别长的画图工具", "1.0"), ("Twins", "1"), ("Twins", "1")].map(|(a, b)| (a.to_owned(), b.to_owned()));
        let ask = |name: &str, version: &str| pair(&[row(name, "A.B", version, "9")], &apps)[0];
        assert_eq!((ask("git", "2.47.0"), ask("Git", "Unknown"), ask("Notes", "2.0")), (Some(0), Some(0), Some(3)));
        assert_eq!((ask("Notes", "3.0"), ask("Twins", "1"), ask("Git Extensions", "1")), (None, None, None), "分不清的不对");
        assert_eq!((ask("一个名字特…", "1.0"), ask("一个名字特…", "1.1"), ask("G…", "2.47.0")), (Some(4), None, None));
    }

    #[test]
    fn says_what_to_do_about_it() {
        let ask = |version: &str, found: &str| { let one = row("x", "7zip.7zip", version, found); (state(&one), command(&one).unwrap()) };
        assert_eq!(ask("24.08", "25.01"), ("newer", "winget upgrade --id 7zip.7zip --exact --source winget".into()));
        assert_eq!(ask("Unknown", "25.01"), ("unlike", "winget upgrade --id 7zip.7zip --exact --source winget --include-unknown".into()));
        assert_eq!((ask("25.01", "").0, ask("< 25.01", "25.01").0), ("same", "newer"));
        for bad in ["a.b&calc", "a.b;c", "a.$(x)", "-a.b", "没有点", "a b.c", "a.b…", "a..b", ""] {
            assert_eq!(command(&row("x", bad, "1", "2")), None, "{bad}");
        }
    }

    #[test]
    fn explains_how_it_ended() {
        assert!([0, 0x8A15_0014, 0x8A15_002B].into_iter().all(|code| verdict(code).is_none()));
        assert_eq!((verdict(0x8A15_0046).unwrap(), verdict(0x8A15_004B).unwrap(), verdict(UNKNOWN_WORD).unwrap()), ("failed:winget.agree".into(), "failed:connect".into(), "failed:winget 0x8A150002".into()));
    }
}
