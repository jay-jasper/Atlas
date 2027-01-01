//! 把文件读成一张表。原文整份留着，格子只记在原文的哪一段，所以数字、长编号一个字都不会变。

use std::{borrow::Cow, collections::HashMap, fmt};

use encoding_rs::{BIG5, Encoding, GB18030, SHIFT_JIS, UTF_8, UTF_16BE, UTF_16LE, WINDOWS_1252};
use serde::de::{Deserialize, Deserializer, MapAccess, Visitor};
use serde_json::value::RawValue;

use crate::Trouble;

#[derive(Clone, Copy)]
struct Cell {
    column: u32,
    start: u32,
    end: u32,
}
/// 一列是从哪来的，写 JSON 路径时要用。
#[derive(Debug, Clone, PartialEq)]
pub enum From {
    Key,
    /// 数组里的数组，第几个。
    Index(usize),
    /// 数组里直接就是值。
    Whole,
}
pub struct Table {
    text: String,
    pub json: bool,
    pub columns: Vec<String>,
    from: Vec<From>,
    cells: Vec<Cell>,
    /// 每行从第几格开始，最后多一个结尾。
    starts: Vec<u32>,
    /// JSON 里每一行的整段原文。
    whole: Vec<(u32, u32)>,
    /// 表格在 JSON 的哪个键里，最外面就是空的。
    pub base: String,
    pub encoding: &'static str,
    pub delimiter: char,
    /// 几行的格数和标题不一样。
    pub odd: usize,
    /// 引号没配上的那一行，从 1 数。
    pub open_quote: Option<usize>,
}
/// 用户自己定的读法，没定的自动认。
#[derive(Default, Clone)]
pub struct How {
    pub encoding: String,
    pub delimiter: String,
    /// 第一行不是标题。
    pub headless: bool,
    /// 没有名字的列用中文叫。
    pub chinese: bool,
}

const NAMED: [(&str, &Encoding); 7] = [("UTF-8", UTF_8), ("GBK", GB18030), ("Big5", BIG5), ("Shift JIS", SHIFT_JIS), ("Windows-1252", WINDOWS_1252), ("UTF-16 LE", UTF_16LE), ("UTF-16 BE", UTF_16BE)];
fn name_of(encoding: &'static Encoding) -> &'static str {
    NAMED.iter().find(|one| one.1 == encoding).map_or("UTF-8", |one| one.0)
}
/// 用户能挑的编码。空着是自动认。
pub fn knows(encoding: &str) -> bool {
    encoding.is_empty() || NAMED.iter().any(|one| one.0 == encoding)
}
/// 变成文字，和用的是哪种编码。
pub fn decode(bytes: Vec<u8>, wanted: &str) -> (String, &'static str) {
    let marked = Encoding::for_bom(&bytes);
    let encoding = NAMED.iter().find(|one| one.0 == wanted).map(|one| one.1).or(marked.map(|one| one.0)).unwrap_or_else(|| guess(&bytes));
    let skip = marked.filter(|one| one.0 == encoding).map_or(0, |one| one.1);
    if encoding == UTF_8 && skip == 0 {
        let text = String::from_utf8(bytes).unwrap_or_else(|bad| String::from_utf8_lossy(bad.as_bytes()).into_owned());
        return (text, "UTF-8");
    }
    (encoding.decode_without_bom_handling(&bytes[skip..]).0.into_owned(), name_of(encoding))
}
fn guess(bytes: &[u8]) -> &'static Encoding {
    if std::str::from_utf8(bytes).is_ok() {
        return UTF_8;
    }
    // 只坏了几个字节的 UTF-8 还是 UTF-8，不然整份都成了乱码
    let (mut good, mut bad) = (0, 0);
    for part in bytes.utf8_chunks() {
        good += part.valid().chars().filter(|c| !c.is_ascii()).count();
        bad += usize::from(!part.invalid().is_empty());
    }
    if good > bad * 20 { UTF_8 } else { GB18030 }
}

/// 按分隔符切开。返回格子、每行的开头、没配上引号的那一行。
fn split(text: &str, by: u8) -> (Vec<Cell>, Vec<u32>, Option<usize>) {
    let bytes = text.as_bytes();
    // 先数好要多少格，一次要够：边放边变长的话，Mac 会把换下来的几块一直留着，开关几次就攒到几百 MB
    let (stops, lines) = (memchr::memchr3_iter(by, b'\n', b'\r', bytes).count(), memchr::memchr2_iter(b'\n', b'\r', bytes).count());
    let (mut cells, mut starts, mut open) = (Vec::with_capacity(stops + 2), Vec::with_capacity(lines + 2), None);
    starts.push(0);
    let (mut at, mut column) = (0, 0);
    while at < bytes.len() {
        let start = at;
        if bytes[at] == b'"' {
            at += 1;
            loop {
                match bytes.get(at) {
                    None => {
                        open = open.or(Some(starts.len()));
                        break;
                    }
                    Some(b'"') if bytes.get(at + 1) == Some(&b'"') => at += 2,
                    Some(b'"') => {
                        at += 1;
                        break;
                    }
                    _ => at += 1,
                }
            }
        }
        while at < bytes.len() && bytes[at] != by && bytes[at] != b'\n' && bytes[at] != b'\r' {
            at += 1;
        }
        cells.push(Cell { column, start: start as u32, end: at as u32 });
        column += 1;
        let Some(&stop) = bytes.get(at) else { break };
        at += 1;
        if stop == by {
            // 最后一格是空的，后面就没有了
            if at == bytes.len() {
                cells.push(Cell { column, start: at as u32, end: at as u32 });
            }
            continue;
        }
        at += usize::from(stop == b'\r' && bytes.get(at) == Some(&b'\n'));
        starts.push(cells.len() as u32);
        column = 0;
    }
    if starts.last() != Some(&(cells.len() as u32)) {
        starts.push(cells.len() as u32);
    }
    (cells, starts, open)
}
const DELIMITERS: [u8; 4] = *b",\t;|";
/// 看开头一段：切出来每行格数最齐的那个就是。都切不开返回 `None`。
pub fn sniff(text: &str) -> Option<u8> {
    let mut end = text.len().min(64 << 10);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let score = |by: u8| {
        let (_, starts, _) = split(&text[..end], by);
        let mut counts: Vec<u32> = starts.windows(2).map(|two| two[1] - two[0]).collect();
        // 截断的最后一行不算
        if end < text.len() && counts.len() > 1 {
            counts.pop();
        }
        let mut seen: HashMap<u32, usize> = HashMap::new();
        for count in &counts {
            *seen.entry(*count).or_default() += 1;
        }
        let (&width, &times) = seen.iter().filter(|(width, _)| **width > 1).max_by_key(|(width, times)| (**times, **width))?;
        Some((times * 100 / counts.len(), width))
    };
    DELIMITERS.into_iter().filter_map(|by| Some((score(by)?, by))).rev().max_by_key(|one| one.0).map(|one| one.1)
}
/// 名字空着的写第几列，重名的加编号。
fn named(all: Vec<String>, chinese: bool) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    all.into_iter().enumerate().map(|(n, name)| {
        let base = if name.trim().is_empty() { if chinese { format!("第 {} 列", n + 1) } else { format!("Column {}", n + 1) } } else { name };
        let free = std::iter::once(base.clone()).chain((2..).map(|k| format!("{base}_{k}"))).find(|one| !seen.contains(one)).unwrap();
        seen.insert(free.clone());
        free
    }).collect()
}
/// 去掉外面的引号，两个引号还原成一个。
fn unquote(raw: &str) -> Cow<'_, str> {
    let Some(inner) = raw.strip_prefix('"') else { return Cow::Borrowed(raw) };
    if let Some(plain) = inner.strip_suffix('"').filter(|text| !text.contains('"')) {
        return Cow::Borrowed(plain);
    }
    let (mut out, mut rest) = (String::with_capacity(inner.len()), inner);
    while let Some(at) = rest.find('"') {
        out.push_str(&rest[..at]);
        rest = &rest[at + 1..];
        let Some(more) = rest.strip_prefix('"') else { break };
        out.push('"');
        rest = more;
    }
    out.push_str(rest);
    Cow::Owned(out)
}
pub fn csv(mut text: String, encoding: &'static str, how: &How, tabs: bool) -> Result<Table, Trouble> {
    let mut by = how.delimiter.bytes().next();
    // Excel 有时在第一行写明分隔符
    if let Some(rest) = text.strip_prefix("sep=")
        && let Some(&mark) = rest.as_bytes().first().filter(|mark| mark.is_ascii())
        && let Some(line) = rest[1..].strip_prefix("\r\n").or_else(|| rest[1..].strip_prefix('\n'))
    {
        by = by.or(Some(mark));
        text = line.to_owned();
    }
    let by = by.or_else(|| sniff(&text)).unwrap_or(if tabs { b'\t' } else { b',' });
    let (cells, mut starts, open_quote) = split(&text, by);
    let width = starts.windows(2).map(|two| two[1] - two[0]).max().unwrap_or(0) as usize;
    if width > 1 {
        // 整行空着的不算一行
        let blank = |n: usize| starts[n + 1] - starts[n] == 1 && cells[starts[n] as usize].start == cells[starts[n] as usize].end;
        if (0..starts.len() - 1).any(blank) {
            return csv_without_blanks(text, by, encoding, how);
        }
    }
    if cells.is_empty() {
        return Err(Trouble("failed:table.empty".into()));
    }
    let first: Vec<String> = if how.headless { vec![] } else { cells[..starts[1] as usize].iter().map(|cell| unquote(&text[cell.start as usize..cell.end as usize]).trim().to_owned()).collect() };
    let usual = if how.headless { starts[1] as usize } else { first.len() };
    if !how.headless {
        starts.remove(0);
    }
    let odd = starts.windows(2).filter(|two| (two[1] - two[0]) as usize != usual).count();
    let mut columns = first;
    columns.resize(width, String::new());
    Ok(Table { text, json: false, columns: named(columns, how.chinese), from: vec![From::Key; width], cells, starts, whole: vec![], base: String::new(), encoding, delimiter: by as char, odd, open_quote })
}
fn csv_without_blanks(text: String, by: u8, encoding: &'static str, how: &How) -> Result<Table, Trouble> {
    let (cells, starts, _) = split(&text, by);
    let mut kept = String::with_capacity(text.len());
    for two in starts.windows(2) {
        let row = &cells[two[0] as usize..two[1] as usize];
        let (start, end) = (row[0].start as usize, row[row.len() - 1].end as usize);
        if end > start {
            kept.push_str(&text[start..end]);
            kept.push('\n');
        }
    }
    csv(kept, encoding, &How { delimiter: (by as char).into(), ..how.clone() }, false)
}

/// 一个对象里的键和值，都是原文，顺序不变。
struct Members<'a>(Vec<(&'a RawValue, &'a RawValue)>);
impl<'de: 'a, 'a> Deserialize<'de> for Members<'a> {
    fn deserialize<D: Deserializer<'de>>(from: D) -> std::result::Result<Self, D::Error> {
        struct Reader;
        impl<'de> Visitor<'de> for Reader {
            type Value = Vec<(&'de RawValue, &'de RawValue)>;
            fn expecting(&self, to: &mut fmt::Formatter) -> fmt::Result {
                to.write_str("object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> std::result::Result<Self::Value, A::Error> {
                let mut all = vec![];
                while let Some(one) = map.next_entry()? {
                    all.push(one);
                }
                Ok(all)
            }
        }
        from.deserialize_map(Reader).map(Self)
    }
}
fn unescape(raw: &str) -> Cow<'_, str> {
    let inner = &raw[1..raw.len() - 1];
    if inner.contains('\\') { serde_json::from_str(raw).map_or(Cow::Borrowed(raw), Cow::Owned) } else { Cow::Borrowed(inner) }
}
/// 排不成表的：只有原文，一行一列都没有。
pub fn bare(text: String, encoding: &'static str) -> Table {
    Table { text, json: true, columns: vec![], from: vec![], cells: vec![], starts: vec![0], whole: vec![], base: String::new(), encoding, delimiter: ',', odd: 0, open_quote: None }
}
/// 能排成表的 JSON：最外面是数组，或者有个键里是一组对象。排不成的把原文还回来；写错了的还说在第几行附近。
pub fn json(text: String, encoding: &'static str, chinese: bool) -> Result<Table, (String, Option<usize>)> {
    match laid_out(&text, chinese) {
        Ok(Some(table)) => Ok(Table { text, encoding, ..table }),
        Ok(None) => Err((text, None)),
        Err(error) => Err((text, Some(error.line()))),
    }
}
/// 每一格在哪，原文和编码还空着。
fn laid_out(text: &str, chinese: bool) -> serde_json::Result<Option<Table>> {
    let (mut columns, mut from, mut cells, mut starts, mut whole) = (vec![], vec![], vec![], vec![0], vec![]);
    let mut base = String::new();
    {
        let root: &RawValue = serde_json::from_str(text)?;
        let mut list = root.get();
        if list.starts_with('{') {
            let Members(all) = serde_json::from_str(list)?;
            let tables = all.into_iter().filter(|(_, value)| value.get().strip_prefix('[').is_some_and(|rest| rest.trim_start().starts_with('{')));
            let Some((key, value)) = tables.max_by_key(|(_, value)| value.get().len()) else { return Ok(None) };
            base = unescape(key.get()).into_owned();
            list = value.get();
        }
        if !list.starts_with('[') {
            return Ok(None);
        }
        let rows: Vec<&RawValue> = serde_json::from_str(list)?;
        if rows.is_empty() {
            return Ok(None);
        }
        let place = |part: &str| {
            let start = part.as_ptr() as usize - text.as_ptr() as usize;
            (start as u32, (start + part.len()) as u32)
        };
        // 同一个键写法一样时不用再解一次
        let (mut known, mut names): (HashMap<&str, u32>, HashMap<String, u32>) = Default::default();
        // 这一行里这一列放在哪，同一个键写了两次时后面的算
        let mut last: Vec<(usize, usize)> = vec![];
        let grid = rows[0].get().starts_with('[');
        for (n, row) in rows.iter().enumerate() {
            let raw = row.get();
            whole.push(place(raw));
            let mut put = |column: u32, value: &str| {
                let (start, end) = place(value);
                if last.len() <= column as usize {
                    last.resize(column as usize + 1, (usize::MAX, 0));
                }
                let cell = Cell { column, start, end };
                if last[column as usize].0 == n {
                    cells[last[column as usize].1] = cell;
                } else {
                    last[column as usize] = (n, cells.len());
                    cells.push(cell);
                }
            };
            let mut column = |name: String, kind: From| {
                *names.entry(format!("{}{name}", if kind == From::Key { "k" } else { "i" })).or_insert_with(|| {
                    columns.push(name);
                    from.push(kind);
                    columns.len() as u32 - 1
                })
            };
            if raw.starts_with('{') {
                for (key, value) in serde_json::from_str::<Members>(raw)?.0 {
                    let at = *known.entry(key.get()).or_insert_with(|| column(unescape(key.get()).into_owned(), From::Key));
                    put(at, value.get());
                }
            } else if grid && raw.starts_with('[') {
                for (n, value) in serde_json::from_str::<Vec<&RawValue>>(raw)?.into_iter().enumerate() {
                    put(column((n + 1).to_string(), From::Index(n)), value.get());
                }
            } else {
                put(column(if chinese { "值" } else { "Value" }.into(), From::Whole), raw);
            }
            starts.push(cells.len() as u32);
        }
    }
    Ok(Some(Table { columns: named(columns, chinese), from, cells, starts, whole, base, ..bare(String::new(), "") }))
}

/// 能不带引号写在路径里的键。
fn is_plain(name: &str) -> bool {
    let mut all = name.chars();
    all.next().is_some_and(|c| c.is_alphabetic() || c == '_' || c == '$') && all.all(|c| c.is_alphanumeric() || c == '_' || c == '$')
}
impl Table {
    pub fn rows(&self) -> usize {
        self.starts.len() - 1
    }
    /// 原文里的那一段；没有这一格是 `None`。
    pub fn raw(&self, row: usize, column: usize) -> Option<&str> {
        let own = &self.cells[self.starts[row] as usize..self.starts[row + 1] as usize];
        // 多数时候每行都齐，第几列就在第几个
        let cell = own.get(column).filter(|cell| cell.column as usize == column).or_else(|| own.iter().find(|cell| cell.column as usize == column))?;
        Some(&self.text[cell.start as usize..cell.end as usize])
    }
    /// 给人看的：去掉引号和转义。
    pub fn shown(&self, row: usize, column: usize) -> Cow<'_, str> {
        match self.raw(row, column) {
            None => Cow::Borrowed(""),
            Some(raw) if !self.json => unquote(raw),
            Some(raw) if raw.starts_with('"') => unescape(raw),
            Some(raw) => Cow::Borrowed(raw),
        }
    }
    pub fn is_empty(&self, row: usize, column: usize) -> bool {
        self.raw(row, column).is_none_or(|raw| raw == "null" && self.json) || self.shown(row, column).trim().is_empty()
    }
    /// JSON 里整行的原文。
    pub fn line(&self, row: usize) -> &str {
        let (start, end) = self.whole[row];
        &self.text[start as usize..end as usize]
    }
    pub fn from(&self, column: usize) -> &From {
        &self.from[column]
    }
    pub fn text(&self) -> &str {
        &self.text
    }
    /// 像 `data[3].name`；表格文件没有路径。
    pub fn path(&self, row: usize, column: usize) -> String {
        if !self.json {
            return String::new();
        }
        let member = |name: &str, first: bool| if is_plain(name) { format!("{}{name}", if first { "" } else { "." }) } else { format!("[{}]", serde_json::Value::from(name)) };
        let base = if self.base.is_empty() { String::new() } else { member(&self.base, true) };
        let end = match &self.from[column] {
            From::Key => member(&self.columns[column], false),
            From::Index(n) => format!("[{n}]"),
            From::Whole => String::new(),
        };
        format!("{base}[{row}]{end}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn how() -> How {
        How { chinese: true, ..How::default() }
    }
    fn table(text: &str) -> Table {
        csv(text.into(), "UTF-8", &how(), false).unwrap()
    }
    fn grid(table: &Table) -> Vec<Vec<String>> {
        (0..table.rows()).map(|row| (0..table.columns.len()).map(|column| table.shown(row, column).into_owned()).collect()).collect()
    }

    #[test]
    fn quotes_and_line_breaks_stay_inside_cells() {
        let made = table("名字,说明,价\r\n\"张, 三\",\"第一行\n第二行\",1\r\n李四,\"他说\"\"好\"\"\",2\r\n");
        assert_eq!(made.columns, ["名字", "说明", "价"]);
        assert_eq!(grid(&made), [["张, 三", "第一行\n第二行", "1"], ["李四", "他说\"好\"", "2"]]);
        assert_eq!((made.odd, made.open_quote), (0, None));
        // 引号后面还有字、引号在中间、空的引号、最后一格空着、没有换行结尾
        assert_eq!(grid(&table("a,b,c\n\"x\"y,5\" 屏,\"\"\n1,2,")), [["xy", "5\" 屏", ""], ["1", "2", ""]]);
        assert_eq!(grid(&table("a,b\r1,2\r3,4")), [["1", "2"], ["3", "4"]]);
        assert_eq!(table("a,b\n1,2\n\"没关上,3\n4,5").open_quote, Some(3));
    }
    #[test]
    fn finds_the_delimiter() {
        for (text, by) in [("a\tb, c\n1\t2, 3\n4\t5", '\t'), ("a;b\n1,5;2,5\n3,1;4", ';'), ("a|b|c\n1|2|3", '|'), ("a,b\n\"x;y;z\",2", ','), ("只有一列\n一\n二", ','), ("sep=;\na;b\n1;2", ';')] {
            assert_eq!(table(text).delimiter, by, "{text}");
        }
        assert_eq!(table("sep=;\na;b\n1;2").columns, ["a", "b"]);
        assert_eq!(sniff("就是一句话，没有表格"), None);
    }
    #[test]
    fn untidy_rows() {
        let made = table("a,,a\n1,2,3,4\n\n5\n");
        assert_eq!(made.columns, ["a", "第 2 列", "a_2", "第 4 列"]);
        assert_eq!(grid(&made), [["1", "2", "3", "4"], ["5", "", "", ""]]);
        assert_eq!(made.odd, 2);
        // 只有一列时空行也是内容
        assert_eq!(table("a\n1\n\n2").rows(), 3);
        let bare = csv("1,2\n3,4".into(), "UTF-8", &How { headless: true, ..how() }, false).unwrap();
        assert_eq!((bare.columns, bare.starts.len()), (vec!["第 1 列".to_owned(), "第 2 列".to_owned()], 3));
        assert_eq!(csv("1,2".into(), "UTF-8", &How { headless: true, ..How::default() }, false).unwrap().columns, ["Column 1", "Column 2"]);
        assert_eq!(csv(String::new(), "UTF-8", &how(), false).err(), Some(Trouble("failed:table.empty".into())));
    }
    #[test]
    fn knows_the_encoding() {
        let gbk = GB18030.encode("名字,城市\n张三,北京").0.into_owned();
        assert_eq!(decode(gbk.clone(), ""), ("名字,城市\n张三,北京".into(), "GBK"));
        assert_eq!(decode("\u{feff}a,b".into(), ""), ("a,b".into(), "UTF-8"));
        let wide: Vec<u8> = [0xff, 0xfe].into_iter().chain("名,b".encode_utf16().flat_map(u16::to_le_bytes)).collect();
        assert_eq!(decode(wide, ""), ("名,b".into(), "UTF-16 LE"));
        // 坏了一个字节的 UTF-8 不当成 GBK
        let mut broken = "这是一份很长很长的中文表格，里面有很多很多字，最后坏了一个".as_bytes().to_vec();
        broken.push(0xe4);
        assert_eq!(decode(broken, "").1, "UTF-8");
        assert_ne!(decode(gbk, "Big5").0, "名字,城市\n张三,北京");
    }
    #[test]
    fn json_rows_keep_numbers_and_paths() {
        let made = json(r#"{"n":1,"data":[{"id":12345678901234567890,"价 格":1.10,"s":"\u4f60\n"},{"s":null,"id":1,"id":2,"o":{"a":[1]}}]}"#.into(), "UTF-8", true).ok().unwrap();
        assert_eq!(made.columns, ["id", "价 格", "s", "o"]);
        assert_eq!(grid(&made), [["12345678901234567890", "1.10", "你\n", ""], ["2", "", "null", "{\"a\":[1]}"]]);
        assert_eq!((made.path(0, 1), made.path(1, 0)), (r#"data[0]["价 格"]"#.into(), "data[1].id".into()));
        assert!(made.is_empty(1, 2) && made.is_empty(1, 1) && !made.is_empty(1, 3));
        let grid2 = json("[[1,\"a\"],[2]]".into(), "UTF-8", true).ok().unwrap();
        assert_eq!((grid2.columns.clone(), grid2.path(0, 1)), (vec!["1".to_owned(), "2".to_owned()], "[0][1]".into()));
        let plain = json("[3,\"b\"]".into(), "UTF-8", true).ok().unwrap();
        assert_eq!((grid(&plain), plain.path(1, 0)), (vec![vec!["3".to_owned()], vec!["b".to_owned()]], "[1]".into()));
        for not in ["{\"a\":1}", "[]", "5"] {
            assert_eq!(json(not.into(), "UTF-8", true).err(), Some((not.into(), None)));
        }
        assert_eq!(json("[{\"a\":1},\n]".into(), "UTF-8", true).err().unwrap().1, Some(2));
        assert_eq!(bare("5".into(), "UTF-8").rows(), 0);
    }
}
