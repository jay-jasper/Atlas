//! 名字匹配和排序。支持中文全拼、首字母，不启动任何工具。

use std::collections::HashMap;

use nucleo_matcher::{
    Config, Matcher, Utf32Str,
    pattern::{CaseMatching, Normalization, Pattern},
};
use pinyin::ToPinyin;

/// 一条能搜到的东西。`words` 是所有能拿来匹配的写法，已经带上拼音。
pub struct Entry<T> {
    pub item: T,
    pub id: String,
    words: Vec<String>,
}

impl<T> Entry<T> {
    pub fn new(id: impl Into<String>, names: &[&str], item: T) -> Self {
        let mut words = Vec::new();
        for name in names.iter().filter(|n| !n.is_empty()) {
            words.push((*name).to_owned());
            words.extend(pinyin_forms(name));
        }
        words.dedup();
        Entry { item, id: id.into(), words }
    }
}

/// 全拼和首字母，例如 左半屏：`zuobanping`、`zbp`。没有中文时为空。
fn pinyin_forms(name: &str) -> Vec<String> {
    let (mut full, mut initials, mut chinese) = (String::new(), String::new(), false);
    for c in name.chars() {
        if let Some(p) = c.to_pinyin() {
            chinese = true;
            full.push_str(p.plain());
            initials.push_str(p.first_letter());
        } else if !c.is_whitespace() {
            full.push(c);
            initials.push(c);
        }
    }
    if chinese { vec![full, initials] } else { vec![] }
}

/// 输入法拼写时会在字母之间插空格或撇号，搜索前去掉。
pub fn clean_query(text: &str) -> String {
    let text = text.trim();
    let composing = text.contains(['\'', '’']) && text.chars().all(|c| c.is_ascii_alphabetic() || " '’".contains(c));
    if composing { text.chars().filter(char::is_ascii_alphabetic).collect() } else { text.to_owned() }
}

/// 用过几次、最后一次是什么时候（秒）。
pub type Usage = HashMap<String, (u32, u64)>;

/// 常用程度，0 到 1。两周减半，所以旧习惯会慢慢让位。
fn habit(usage: &Usage, id: &str, now: u64) -> f64 {
    usage.get(id).map_or(0.0, |&(count, last)| {
        let days = now.saturating_sub(last) as f64 / 86_400.0;
        let v = f64::from(count) * 0.5f64.powf(days / 14.0);
        v / (v + 3.0)
    })
}

/// 先按匹配程度分档，再看常用程度，最后看名字长短。都一样时保持原来的顺序。
pub fn rank<'a, T>(entries: impl IntoIterator<Item = &'a Entry<T>>, query: &str, usage: &Usage, now: u64, limit: usize) -> Vec<&'a Entry<T>> {
    let query = clean_query(query);
    if query.is_empty() {
        return vec![];
    }
    let lower = query.to_lowercase();
    let pattern = Pattern::parse(&query, CaseMatching::Ignore, Normalization::Smart);
    let mut matcher = Matcher::new(Config::DEFAULT);
    let mut buf = Vec::new();
    let mut hits: Vec<(i32, f64, usize, &Entry<T>)> = entries
        .into_iter()
        .filter_map(|e| {
            let tier = e
                .words
                .iter()
                .filter_map(|w| {
                    let score = pattern.score(Utf32Str::new(w, &mut buf), &mut matcher)?;
                    let w = w.to_lowercase();
                    Some(if w == lower {
                        4000
                    } else if w.starts_with(&lower) {
                        3000
                    } else if w.split(|c: char| !c.is_alphanumeric()).any(|p| p.starts_with(&lower)) {
                        2000
                    } else if w.contains(&lower) {
                        1000
                    } else {
                        // 零散匹配：字母离得太远的不要，免得满屏不相干的结果
                        let per_char = score as i32 / lower.chars().count().max(1) as i32;
                        if per_char < 18 { return None } else { per_char }
                    })
                })
                .max()?;
            Some((tier, habit(usage, &e.id, now), e.words[0].chars().count(), e))
        })
        .collect();
    hits.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.total_cmp(&a.1)).then(a.2.cmp(&b.2)));
    hits.truncate(limit);
    hits.into_iter().map(|h| h.3).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u64 = 86_400;

    fn entries() -> Vec<Entry<()>> {
        [
            ("left", vec!["左半屏", "Left Half"]),
            ("right", vec!["右半屏", "Right Half"]),
            ("notes", vec!["备忘录", "Notes"]),
            ("safari", vec!["Safari浏览器", "Safari"]),
            ("code", vec!["Visual Studio Code"]),
            ("chrome", vec!["Google Chrome"]),
            ("music", vec!["音乐", "Music"]),
        ]
        .into_iter()
        .map(|(id, names)| Entry::new(id, &names, ()))
        .collect()
    }

    fn ids(query: &str, usage: &Usage) -> Vec<String> {
        rank(&entries(), query, usage, 100 * DAY, 50).iter().map(|e| e.id.clone()).collect()
    }

    #[test]
    fn finds_by_chinese_pinyin_and_initials() {
        for (query, want) in [
            ("左半", "left"),
            ("zbp", "left"),
            ("zuoban", "left"),
            ("z'b'p", "left"),
            ("bei'wang'lu", "notes"),
            ("bwl", "notes"),
            ("notes", "notes"),
            ("NOTES", "notes"),
            ("chrome", "chrome"),
            ("vsc", "code"),
        ] {
            assert_eq!(ids(query, &Usage::new()).first().map(String::as_str), Some(want), "{query}");
        }
    }

    #[test]
    fn nothing_for_empty_or_unrelated() {
        assert!(ids("", &Usage::new()).is_empty());
        assert!(ids("  ", &Usage::new()).is_empty());
        assert!(ids("qqqq", &Usage::new()).is_empty());
    }

    #[test]
    fn habit_breaks_ties_but_never_beats_a_better_match() {
        let used = Usage::from([("right".into(), (20, 100 * DAY))]);
        assert_eq!(ids("half", &used)[0], "right");
        let used = Usage::from([("chrome".into(), (500, 100 * DAY))]);
        assert_eq!(ids("notes", &used)[0], "notes");
    }

    #[test]
    fn equal_matches_keep_their_order() {
        let list: Vec<_> = [("b", "测试 1"), ("c", "测试 2"), ("a", "测试 3")].iter().map(|(id, n)| Entry::new(*id, &[n], ())).collect();
        let order: Vec<_> = rank(&list, "测试", &Usage::new(), 0, 9).iter().map(|e| e.id.as_str()).collect();
        assert_eq!(order, ["b", "c", "a"]);
    }

    #[test]
    fn old_habits_fade() {
        let used = Usage::from([("left".into(), (10, 0)), ("right".into(), (2, 100 * DAY))]);
        assert_eq!(ids("half", &used)[0], "right");
    }

    #[test]
    fn keeps_apostrophes_in_ordinary_text() {
        assert_eq!(clean_query("  z'b'p "), "zbp");
        assert_eq!(clean_query("zuo ban"), "zuo ban");
        assert_eq!(clean_query("左'右"), "左'右");
    }
}
