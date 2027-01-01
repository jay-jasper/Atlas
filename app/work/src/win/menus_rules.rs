//! 用拼音和首字母找，和菜单里一条的写法拆开。对应 `tools/shared/native/Windows.swift` 的 `searchable`、`app/senses/Elements.swift` 的 `findable`。

use pinyin::ToPinyin;
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

/// 去掉声调和变音符号，`é` 是 `e`。
fn bare(text: &str) -> impl Iterator<Item = char> + '_ {
    text.nfd().filter(|c| !is_combining_mark(*c)).flat_map(char::to_lowercase)
}
/// 拆成一个个词，汉字一个字一个词。`sound` 给出这个字读什么，空的是照常。
fn words(text: &str, sound: impl Fn(Option<char>, char, Option<char>) -> Option<&'static str>) -> Vec<String> {
    let all: Vec<char> = text.chars().collect();
    let (mut out, mut now) = (vec![], String::new());
    for (n, c) in all.iter().enumerate() {
        let said = c.to_pinyin().map(|usual| sound(n.checked_sub(1).map(|n| all[n]), *c, all.get(n + 1).copied()).map_or_else(|| bare(usual.plain()).collect(), str::to_owned));
        if let Some(said) = said {
            out.extend([std::mem::take(&mut now), said]);
        } else if c.is_alphanumeric() {
            now.extend(bare(c.encode_utf8(&mut [0; 4])));
        } else {
            out.push(std::mem::take(&mut now));
        }
    }
    out.push(now);
    out.retain(|word| !word.is_empty());
    out
}
fn lines(text: &str, words: &[String]) -> String {
    format!("{}\n{}\n{}", text.to_lowercase(), words.concat(), words.iter().filter_map(|word| word.chars().next()).collect::<String>())
}
/// 用来找的字：原文、全拼、首字母，一行一样，都是小写。“备忘录”能用 `beiwang` 和 `bwl` 找到。
pub fn searchable(text: &str) -> String {
    lines(text, &words(text, |_, _, _| None))
}
/// 菜单里常见的多音字，照它在菜单里的读法，不然“重做”只能用 zhongzuo 找到。
fn in_menus(before: Option<char>, c: char, after: Option<char>) -> Option<&'static str> {
    let next = |all: &str| after.is_some_and(|c| all.contains(c));
    let past = |all: &str| before.is_some_and(|c| all.contains(c));
    match c {
        '重' if next("做新命复置启载排试设组绘") => Some("chong"),
        '长' if next("截度按宽边") || past("延加") => Some("chang"),
        '调' if next("整大小节高低暗亮") => Some("tiao"),
        '行' if next("距高号首尾数间") || past("换多单整空每银") => Some("hang"),
        '还' if next("原") => Some("huan"),
        _ => None,
    }
}
pub fn findable(text: &str) -> String {
    lines(text, &words(text, in_menus))
}

/// 菜单里的一条写成 `保存(&S)...\tCtrl+S`：拆成名字和快捷键，去掉标记字母的 `&`。
pub fn split(text: &str) -> (String, String) {
    let (name, keys) = text.split_once('\t').unwrap_or((text, ""));
    let mut out = String::new();
    let mut rest = name.chars().peekable();
    while let Some(c) = rest.next() {
        // 两个 `&` 才是真的一个
        if c != '&' {
            out.push(c);
        } else if rest.peek() == Some(&'&') {
            out.push('&');
            rest.next();
        }
    }
    // 中文菜单把字母单独放在括号里，去掉。只去原来带 `&` 的，名字里自己的括号留着
    if let Some(at) = name.find("(&").filter(|at| name[at + 2..].chars().nth(1) == Some(')')) {
        let mark: String = name[at + 2..].chars().take(1).collect();
        out = out.replacen(&format!("({mark})"), "", 1);
    }
    (out.trim().into(), keys.trim().into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn found_by_sound_and_initials() {
        assert_eq!(searchable("备忘录"), "备忘录\nbeiwanglu\nbwl");
        assert_eq!(searchable("Visual Studio Code - 主.rs"), "visual studio code - 主.rs\nvisualstudiocodezhurs\nvsczr");
        assert_eq!(searchable("Café 2"), "café 2\ncafe2\nc2");
        assert_eq!(searchable(""), "\n\n");
        assert_eq!(findable("重做"), "重做\nchongzuo\ncz");
        assert_eq!([findable("重量"), findable("延长"), findable("调整行距"), findable("还原")].map(|all| all.lines().nth(1).unwrap().to_owned()), ["zhongliang", "yanchang", "tiaozhenghangju", "huanyuan"]);
    }
    #[test]
    fn menu_text_is_taken_apart() {
        let both = |name: &str, keys: &str| (name.to_owned(), keys.to_owned());
        assert_eq!(split("&Save\tCtrl+S"), both("Save", "Ctrl+S"));
        assert_eq!(split("保存(&S)\tCtrl+S"), both("保存", "Ctrl+S"));
        assert_eq!(split("另存为(&A)..."), both("另存为...", ""));
        assert_eq!(split("Find && &Replace (all)"), both("Find & Replace (all)", ""));
        assert_eq!(split("  "), both("", ""));
        assert_eq!(split("名字(&"), both("名字(", ""));
    }
}
