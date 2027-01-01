//! 排序、筛选、找。只算出看哪些行、什么顺序，表本身不动。

use std::{borrow::Cow, cmp::Ordering};

use serde::Deserialize;

use super::read::Table;

/// 找到这么多就够了，再多也不会一个个看。
pub const MOST: usize = 10_000;

#[derive(Deserialize)]
pub struct Sort {
    column: usize,
    #[serde(default)]
    down: bool,
}
#[derive(Deserialize)]
pub struct Filter {
    column: usize,
    how: String,
    #[serde(default)]
    text: String,
}

/// 能按大小比的数。认千分位、开头的货币符号和结尾的百分号，不认的是 `None`。
pub fn number(text: &str) -> Option<f64> {
    let text = text.trim().trim_start_matches(['¥', '￥', '$', '€', '£']).trim_end_matches('%');
    let ok = |c: char| c.is_ascii_digit() || ".eE+-,".contains(c);
    if !text.starts_with(|c: char| c.is_ascii_digit() || "+-.".contains(c)) || !text.chars().all(ok) {
        return None;
    }
    if !text.contains(',') {
        return text.parse().ok();
    }
    let (whole, _) = text.split_once('.').unwrap_or((text, ""));
    let mut parts = whole.trim_start_matches(['+', '-']).split(',');
    let first = parts.next()?.len();
    ((1..=3).contains(&first) && parts.all(|part| part.len() == 3)).then(|| text.replace(',', "").parse().ok())?
}
/// 文字按人的习惯比：不分大小写，里面的数字按大小，`2026/1/5` 在 `2026/1/12` 前面。
fn natural(a: &str, b: &str) -> Ordering {
    let (mut a, mut b) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (a.peek().copied(), b.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let digits = |all: &mut std::iter::Peekable<std::str::Chars>| {
                    let mut run = String::new();
                    while let Some(c) = all.next_if(char::is_ascii_digit) {
                        run.push(c);
                    }
                    let kept = run.trim_start_matches('0');
                    (kept.len(), kept.to_owned())
                };
                match digits(&mut a).cmp(&digits(&mut b)) {
                    Ordering::Equal => {}
                    other => return other,
                }
            }
            (Some(x), Some(y)) => match x.to_lowercase().cmp(y.to_lowercase()) {
                Ordering::Equal => {
                    a.next();
                    b.next();
                }
                other => return other,
            },
        }
    }
}
enum Key<'a> {
    Number(f64, Cow<'a, str>),
    Text(Cow<'a, str>),
    Empty,
}
fn compare(a: &Key, b: &Key) -> Ordering {
    match (a, b) {
        (Key::Number(x, one), Key::Number(y, two)) => x.total_cmp(y).then_with(|| {
            // 十几位以上的编号，小数存不准，再按写法比一次
            let digits = |text: &str| { let kept = text.trim().trim_start_matches(['+', '-', '0']); (kept.len(), kept.to_owned()) };
            let order = digits(one).cmp(&digits(two));
            if *x < 0.0 { order.reverse() } else { order }
        }),
        (Key::Number(..), Key::Text(_)) => Ordering::Less,
        (Key::Text(_), Key::Number(..)) => Ordering::Greater,
        (Key::Text(x), Key::Text(y)) => natural(x, y),
        _ => Ordering::Equal,
    }
}

/// 不分大小写地找。
struct Needle {
    text: String,
    ascii: bool,
}
impl Needle {
    fn new(text: &str) -> Self {
        Self { text: text.to_lowercase(), ascii: text.is_ascii() }
    }
    fn is_in(&self, text: &str) -> bool {
        if !self.ascii {
            return text.contains(&self.text) || text.to_lowercase().contains(&self.text);
        }
        let wanted = self.text.as_bytes();
        wanted.is_empty() || text.as_bytes().windows(wanted.len()).any(|part| part.eq_ignore_ascii_case(wanted))
    }
}
/// 看哪些行，什么顺序。空着的总在最后。
pub fn order(table: &Table, filters: &[Filter], sort: Option<&Sort>) -> Vec<u32> {
    let needles: Vec<(&Filter, Needle, Option<f64>)> = filters.iter().filter(|one| one.column < table.columns.len()).map(|one| (one, Needle::new(&one.text), number(&one.text))).collect();
    let fits = |row: usize| needles.iter().all(|(one, needle, limit)| {
        let text = || table.shown(row, one.column);
        let beside = |wanted: Ordering| limit.is_none_or(|limit| number(&text()).is_some_and(|value| value.partial_cmp(&limit) == Some(wanted)));
        match one.how.as_str() {
            "has" => needle.is_in(&text()),
            "hasnt" => one.text.is_empty() || !needle.is_in(&text()),
            "is" => text() == one.text.as_str(),
            "isnt" => text() != one.text.as_str(),
            "over" => beside(Ordering::Greater),
            "under" => beside(Ordering::Less),
            "empty" => table.is_empty(row, one.column),
            "filled" => !table.is_empty(row, one.column),
            _ => true,
        }
    });
    let mut rows: Vec<u32> = (0..table.rows()).filter(|row| fits(*row)).map(|row| row as u32).collect();
    let Some(Sort { column, down }) = sort.filter(|sort| sort.column < table.columns.len()) else { return rows };
    let mut keyed: Vec<(Key, u32)> = rows.iter().map(|&row| {
        let at = row as usize;
        let key = if table.is_empty(at, *column) { Key::Empty } else {
            let text = table.shown(at, *column);
            // JSON 里带引号的数字也按大小排，和看到的一样
            match number(&text) { Some(value) => Key::Number(value, text), None => Key::Text(text) }
        };
        (key, row)
    }).collect();
    keyed.sort_by(|(a, _), (b, _)| match (a, b) {
        (Key::Empty, Key::Empty) => Ordering::Equal,
        (Key::Empty, _) => Ordering::Greater,
        (_, Key::Empty) => Ordering::Less,
        _ if *down => compare(b, a),
        _ => compare(a, b),
    });
    rows = keyed.into_iter().map(|one| one.1).collect();
    rows
}
/// 在看着的行里找，回答是第几行第几列，从上到下。没写找什么就是没有。
pub fn find(table: &Table, order: &[u32], text: &str) -> Vec<(usize, usize)> {
    if text.is_empty() {
        return vec![];
    }
    let needle = Needle::new(text);
    order.iter().enumerate().flat_map(|(at, &row)| (0..table.columns.len()).map(move |column| (at, row as usize, column)))
        .filter(|(_, row, column)| needle.is_in(&table.shown(*row, *column))).map(|(at, _, column)| (at, column)).take(MOST).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::table::read::{How, csv};

    fn sorted(values: &[&str], down: bool) -> Vec<String> {
        let table = csv(format!("x,y\n{}", values.iter().map(|one| format!("\"{one}\",1\n")).collect::<String>()), "UTF-8", &How::default(), false).unwrap();
        order(&table, &[], Some(&Sort { column: 0, down })).into_iter().map(|row| table.shown(row as usize, 0).into_owned()).collect()
    }
    fn kept(how: &str, text: &str) -> Vec<u32> {
        let table = csv("名,价\nApple,\"1,200\"\n苹果,9\nPEAR,\n梨,9.0".into(), "UTF-8", &How::default(), false).unwrap();
        let column = usize::from(["over", "under", "empty", "filled"].contains(&how));
        order(&table, &[Filter { column, how: how.into(), text: text.into() }], None)
    }

    #[test]
    fn sorts_as_people_expect() {
        assert_eq!(sorted(&["10", "9", "", "-3", "1,200", "x"], false), ["-3", "9", "10", "1,200", "x", ""]);
        assert_eq!(sorted(&["10", "9", "", "x"], true), ["x", "10", "9", ""]);
        // 比小数存得下的还长的编号
        assert_eq!(sorted(&["12345678901234567892", "12345678901234567891", "12345678901234567890"], false), ["12345678901234567890", "12345678901234567891", "12345678901234567892"]);
        assert_eq!(sorted(&["2026/1/12", "2026/1/5", "b2", "B10", "b1"], false), ["2026/1/5", "2026/1/12", "b1", "b2", "B10"]);
        assert_eq!(["12%", "¥3.5", "1,2", "1e3", "nan", "-", "1.2.3"].map(number), [Some(12.0), Some(3.5), None, Some(1000.0), None, None, None]);
    }
    #[test]
    fn filters_and_finds() {
        assert_eq!([kept("has", "app"), kept("hasnt", "app"), kept("is", "Apple"), kept("isnt", "Apple")], [vec![0], vec![1, 2, 3], vec![0], vec![1, 2, 3]]);
        assert_eq!([kept("over", "9"), kept("under", "10"), kept("empty", ""), kept("filled", ""), kept("over", "")], [vec![0], vec![1, 3], vec![2], vec![0, 1, 3], vec![0, 1, 2, 3]]);
        let table = csv("a,b\nx,Yes\nyes,2".into(), "UTF-8", &How::default(), false).unwrap();
        assert_eq!(find(&table, &[1, 0], "YES"), [(0, 0), (1, 1)]);
        assert!(find(&table, &[1, 0], "").is_empty());
    }
}
