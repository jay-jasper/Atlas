//! 认出来的字：排版、接成段落、找要遮的内容、找同样的字。认字本身在 `win/see.rs`。

use std::{ops::Range, sync::LazyLock};

use regex::Regex;

use crate::geo::{Point, Rect, rect};

/// 认出来的一行。`parts` 是每个词的字和它在图上的位置，像素。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Line {
    pub text: String,
    pub frame: Rect,
    /// 每个字在哪，和 `text` 的字一一对应。
    pub chars: Vec<Rect>,
}
fn wide(c: char) -> bool {
    c as u32 >= 0x2E80
}
impl Line {
    /// 系统把中文一个字算一个词，直接连起来会多出空格：两边都是英文才空一格。
    pub fn of(parts: &[(String, Rect)]) -> Line {
        let mut line = Line { frame: parts.first().map_or(Rect::default(), |p| p.1), ..Line::default() };
        for (word, place) in parts {
            let gap = place.x - line.frame.right();
            if let (Some(last), Some(first)) = (line.text.chars().last(), word.chars().next())
                && (!wide(last) && !wide(first) || gap > place.h * 0.6) {
                line.text.push(' ');
                line.chars.push(rect(line.frame.right(), place.y, gap.max(0.0), place.h));
            }
            // 一个词里没有每个字的位置，按宽窄分
            let all: f64 = word.chars().map(|c| if wide(c) { 2.0 } else { 1.0 }).sum();
            let mut x = place.x;
            for c in word.chars() {
                let w = place.w * if wide(c) { 2.0 } else { 1.0 } / all.max(1.0);
                line.text.push(c);
                line.chars.push(rect(x, place.y, w, place.h));
                x += w;
            }
            line.frame = line.frame.join(*place);
        }
        line
    }
    /// 第几个字到第几个字占的地方。
    pub fn place(&self, part: Range<usize>) -> Rect {
        self.chars.get(part).and_then(|all| all.iter().copied().reduce(Rect::join)).unwrap_or(self.frame)
    }
}

/// 认出来的行按版面排：先分段，段里按行。挨着的一行是换行，隔得远的空一行。
pub fn layout(lines: &[Line]) -> String {
    let mut out = String::new();
    let mut last: Option<Rect> = None;
    for line in lines {
        if let Some(last) = last {
            let (now, gap) = (line.frame, line.frame.y - last.bottom());
            out += if (now.mid().y - last.mid().y).abs() < now.h.min(last.h) * 0.5 { "  " } else if gap > now.h.max(last.h) * 1.1 { "\n\n" } else { "\n" };
        }
        out += &line.text;
        last = Some(line.frame);
    }
    out
}
/// 一段话断成几行时接回去：中文直接接，英文加空格。
pub fn joined(text: &str) -> String {
    let part = |part: &str| part.split('\n').fold(String::new(), |mut all, line| {
        if let (Some(last), Some(first)) = (all.chars().last(), line.chars().next()) {
            if last == '-' && first.is_lowercase() { all.pop(); } else if !wide(last) && !wide(first) { all.push(' ') }
        }
        all + line
    });
    text.split("\n\n").map(part).collect::<Vec<_>>().join("\n\n")
}
/// 图上全部的字，二维码里的跟在后面。
pub fn whole(lines: &[Line], codes: &[String]) -> String {
    let words = layout(lines);
    let more = codes.iter().filter(|c| !words.contains(c.as_str())).cloned();
    std::iter::once(words.clone()).chain(more).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n\n")
}

/// 哪种内容，怎么认，前后不能紧挨着什么。这个正则库不能往前后看，所以另外查。
type Rule = (&'static str, Regex, fn(char) -> bool);
static RULES: LazyLock<Vec<Rule>> = LazyLock::new(|| {
    let digit: fn(char) -> bool = |c| c.is_ascii_digit();
    let dotted: fn(char) -> bool = |c| c.is_ascii_digit() || c == '.';
    let never: fn(char) -> bool = |_| false;
    [
        ("email", r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", never),
        ("phone", r"(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}|\+\d{1,3}[ -]?\(?\d{2,4}\)?(?:[ -]?\d{3,4}){2,3}", digit),
        ("phone", r"\(\d{3}\) ?\d{3}-\d{4}", never),
        ("id", r"[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]", digit),
        ("ip", r"(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)", dotted),
        ("key", r"(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abps]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----", never),
        ("secret", r"(?i)(?:password|passwd|secret|token|api[_ -]?key|密码|口令)\s*[:=：]\s*\S+", never),
        ("card", r"\d(?:[ -]?\d){12,18}", digit),
    ].map(|(kind, how, beside)| (kind, Regex::new(how).expect("写死的规则"), beside)).into()
});
/// 银行卡号最后一位是校验位，对得上才算。
pub fn is_card(text: &str) -> bool {
    let digits: Vec<u32> = text.chars().filter_map(|c| c.to_digit(10)).collect();
    if !(13..=19).contains(&digits.len()) || digits.iter().all(|d| *d == digits[0]) { return false }
    let sum: u32 = digits.iter().rev().enumerate().map(|(n, d)| if n % 2 == 1 { if d * 2 > 9 { d * 2 - 9 } else { d * 2 } } else { *d }).sum();
    sum % 10 == 0
}
/// 一行里要遮的：是什么，第几个字到第几个字。
pub fn kinds(text: &str) -> Vec<(&'static str, Range<usize>)> {
    let mut out = vec![];
    for (kind, how, beside) in RULES.iter() {
        let mut from = 0;
        while let Some(found) = how.find_at(text, from) {
            let clear = !text[..found.start()].chars().next_back().is_some_and(beside) && !text[found.end()..].chars().next().is_some_and(beside);
            if !clear || *kind == "card" && !is_card(found.as_str()) {
                // 从下一个字起再找，不漏掉后面的
                from = found.start() + text[found.start()..].chars().next().map_or(1, char::len_utf8);
                continue;
            }
            let count = |end: usize| text[..end].chars().count();
            out.push((*kind, count(found.start())..count(found.end())));
            from = found.end();
        }
    }
    out
}

/// 找到的一处：在哪，是什么，现在遮不遮。
#[derive(Clone, Debug, PartialEq)]
pub struct Found {
    pub frame: Rect,
    pub kind: &'static str,
    pub on: bool,
}
pub fn found(lines: &[Line], codes: &[Rect], faces: &[Rect]) -> Vec<Found> {
    let one = |frame, kind| Found { frame, kind, on: true };
    let words = lines.iter().flat_map(|line| kinds(&line.text).into_iter().map(|(kind, part)| one(line.place(part).inset(-4.0, -3.0), kind)));
    let all = words.chain(codes.iter().map(|r| one(r.inset(-4.0, -4.0), "code"))).chain(faces.iter().map(|r| one(r.inset(-6.0, -10.0), "face")));
    // 重叠的合成一块
    all.fold(vec![], |mut out: Vec<Found>, one| {
        match out.iter_mut().find(|o| o.frame.meets(one.frame)) { Some(old) => old.frame = old.frame.join(one.frame), None => out.push(one) }
        out
    })
}

/// 去掉空格和标点，长得像的算一个，留着原来是第几个字。
fn plainly(text: &str, part: Range<usize>) -> Vec<(char, usize)> {
    text.chars().enumerate().filter(|(n, _)| part.contains(n)).filter_map(|(n, c)| {
        let c = c.to_lowercase().next()?;
        (c.is_alphanumeric() || c == '|').then(|| (match c { 'i' | '1' | '|' => 'l', 'o' => '0', c => c }, n))
    }).collect()
}
/// `within` 里写的是什么，图里别处还有没有。英文不分大小写。认字可能漏，所以先给用户看，不直接遮。
pub fn twins(lines: &[Line], within: Rect) -> Vec<Rect> {
    // 中间落在框里的字才算框住了
    let mut wanted: Vec<Vec<char>> = vec![];
    for line in lines.iter().filter(|l| l.frame.meets(within)) {
        let inside: Vec<usize> = line.chars.iter().enumerate().filter(|(_, r)| r.w > 0.0 && within.has(r.mid())).map(|(n, _)| n).collect();
        let (Some(first), Some(last)) = (inside.first(), inside.last()) else { continue };
        let said: Vec<char> = plainly(&line.text, *first..last + 1).into_iter().map(|(c, _)| c).collect();
        if said.len() > 1 && !wanted.contains(&said) { wanted.push(said) }
    }
    let mut out = vec![];
    for line in lines {
        let all = plainly(&line.text, 0..usize::MAX);
        for said in &wanted {
            let mut n = 0;
            while n + said.len() <= all.len() {
                // 认字会看错个别字母，每五个让它错一个
                let off = said.iter().zip(&all[n..]).filter(|(a, b)| **a != b.0).count();
                if off > said.len() / 5 { n += 1; continue }
                let at = line.place(all[n].1..all[n + said.len() - 1].1 + 1);
                if !within.has(at.mid()) { out.push(at.inset(-4.0, -3.0)) }
                n += said.len();
            }
        }
    }
    out
}
/// 用鼠标从 `a` 拖到 `b`，选中了哪些字：第几行、第几个字。头尾之间的都算，和选网页上的字一样。
pub fn picked(lines: &[Line], a: Point, b: Point) -> Vec<(usize, Range<usize>)> {
    let spot = |p: Point| {
        let far = |r: Rect| (r.y - p.y).max(p.y - r.bottom()).max(0.0) * 1000.0 + (r.x - p.x).max(p.x - r.right()).max(0.0);
        let line = (0..lines.len()).min_by(|x, y| far(lines[*x].frame).total_cmp(&far(lines[*y].frame)))?;
        Some((line, lines[line].chars.iter().filter(|r| r.mid().x < p.x).count()))
    };
    let (Some(from), Some(to)) = (spot(a), spot(b)) else { return vec![] };
    let (from, to) = (from.min(to), from.max(to));
    (from.0..=to.0).map(|n| (n, if n == from.0 { from.1 } else { 0 }..if n == to.0 { to.1 } else { lines[n].chars.len() })).filter(|(_, r)| !r.is_empty()).collect()
}
pub fn said(lines: &[Line], picked: &[(usize, Range<usize>)]) -> String {
    let some: Vec<Line> = picked.iter().map(|(n, part)| Line { text: lines[*n].text.chars().skip(part.start).take(part.len()).collect(), frame: lines[*n].frame, chars: vec![] }).collect();
    layout(&some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::pt;
    /// 每个词按每字 10 像素排，词和词隔 `gap`。
    fn line(words: &[&str], y: f64, gap: f64) -> Line {
        let mut x = 0.0;
        Line::of(&words.iter().map(|w| { let long = w.chars().map(|c| if wide(c) { 20.0 } else { 10.0 }).sum::<f64>(); let r = rect(x, y, long, 20.0); x += long + gap; (w.to_string(), r) }).collect::<Vec<_>>())
    }

    #[test]
    fn chinese_has_no_stray_spaces() {
        assert_eq!(line(&["你", "好", "Atlas", "tool", "箱"], 0.0, 4.0).text, "你好Atlas tool箱");
        assert_eq!(line(&["左", "右"], 0.0, 30.0).text, "左 右");
        let one = line(&["ab", "cd"], 0.0, 10.0);
        assert_eq!((one.chars.len(), one.place(3..5)), (5, rect(30.0, 0.0, 20.0, 20.0)));
    }
    #[test]
    fn lays_out_and_joins_paragraphs() {
        let lines = [line(&["one"], 0.0, 0.0), line(&["two"], 24.0, 0.0), line(&["three"], 90.0, 0.0)];
        assert_eq!(layout(&lines), "one\ntwo\n\nthree");
        assert_eq!(joined("one\ntwo\n\n中文\n接着\nre-\nad"), "one two\n\n中文接着read");
        assert_eq!(whole(&lines[..1], &["one".into(), "http://a".into()]), "one\n\nhttp://a");
    }
    #[test]
    fn finds_what_to_cover() {
        let of = |text: &str| kinds(text).into_iter().map(|(kind, r)| (kind, text.chars().skip(r.start).take(r.len()).collect::<String>())).collect::<Vec<_>>();
        let one = |kind, text: &str| vec![(kind, text.to_string())];
        assert_eq!(of("写信到 a.b@example.com 谢谢"), one("email", "a.b@example.com"));
        assert_eq!(of("电话 138-0000-0000。"), one("phone", "138-0000-0000"));
        assert_eq!(of("(555) 010-0000"), one("phone", "(555) 010-0000"));
        assert_eq!(of("4111 1111 1111 1111"), one("card", "4111 1111 1111 1111"));
        assert_eq!(of("连 10.0.0.12 端口"), one("ip", "10.0.0.12"));
        assert_eq!(of("密码：abc123"), one("secret", "密码：abc123"));
        for none in ["4111 1111 1111 1112", "1.2.3.4.5", "订单 9138000000001", "0000000000000000"] { assert_eq!(of(none), [], "{none}") }
    }
    #[test]
    fn overlapping_finds_become_one() {
        let lines = [line(&["token:", "a@b.cc"], 0.0, 10.0)];
        let all = found(&lines, &[rect(500.0, 0.0, 50.0, 50.0)], &[]);
        assert_eq!(all.iter().map(|f| f.kind).collect::<Vec<_>>(), ["email", "code"]);
        assert_eq!(all[0].frame, rect(-4.0, -3.0, 138.0, 26.0));
    }
    #[test]
    fn finds_the_same_words_elsewhere() {
        let lines = [line(&["Alice", "Smith", "said"], 0.0, 10.0), line(&["to", "ALlCE", "SMITH"], 40.0, 10.0), line(&["Bob"], 80.0, 0.0)];
        let found = twins(&lines, rect(-2.0, -2.0, 112.0, 24.0));
        assert_eq!(found, [rect(30.0, 40.0, 110.0, 20.0).inset(-4.0, -3.0)]);
        assert_eq!(twins(&lines, rect(300.0, 300.0, 10.0, 10.0)), []);
    }
    #[test]
    fn selects_across_lines() {
        let lines = [line(&["hello", "world"], 0.0, 10.0), line(&["again"], 24.0, 0.0)];
        let some = picked(&lines, pt(62.0, 10.0), pt(29.0, 30.0));
        assert_eq!(said(&lines, &some), "world\naga");
        assert_eq!(said(&lines, &picked(&lines, pt(29.0, 30.0), pt(62.0, 10.0))), "world\naga");
    }
}
