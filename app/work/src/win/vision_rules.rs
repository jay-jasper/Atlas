//! 认字里只算的：先放大还是缩小、几种语言认出来的挑哪份、字怎么接成一行、框在哪。

/// 认出来的一个词，框是像素。
#[derive(Clone, Debug)]
pub struct Word {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// 送去认以前缩放几倍。太大系统不收；字太小认不准，小图先放大。
pub fn scale((width, height): (u32, u32), most: u32) -> f64 {
    let (long, short) = (f64::from(width.max(height)), f64::from(width.min(height)).max(1.0));
    let fits = f64::from(most) / long;
    // 系统不收不到 40 像素的
    let wanted = if long < 1500.0 { 2.0 } else { 1.0f64 }.max(40.0 / short);
    wanted.min(fits)
}
/// 不用空格隔开的字：汉字、假名和全角标点。韩文是用空格的。
fn tight(c: char) -> bool {
    matches!(c, '\u{2E80}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}' | '\u{FF00}'..='\u{FFEF}' | '\u{20000}'..='\u{3134F}')
}
/// 系统把每个汉字当一个词，不能都用空格接。汉字和字母挨着时，看图上空没空开。
pub fn joined(words: &[Word]) -> String {
    let mut line = String::new();
    let mut end = 0.0;
    for word in words {
        if let (Some(a), Some(b)) = (line.chars().last(), word.text.chars().next())
            && match (tight(a), tight(b)) { (true, true) => false, (false, false) => true, _ => word.x - end > word.height * 0.18 }
        {
            line.push(' ');
        }
        line.push_str(&word.text);
        end = word.x + word.width;
    }
    line
}
/// 一行的框，占图片的比例：左、上、宽、高。`angle` 是整张图歪了多少度，系统给的框是扶正以后的，要转回去。
pub fn boxed(words: &[Word], (width, height): (f64, f64), angle: f64) -> [f64; 4] {
    let (sin, cos) = angle.to_radians().sin_cos();
    let corners = words.iter().flat_map(|w| [(w.x, w.y), (w.x + w.width, w.y), (w.x, w.y + w.height), (w.x + w.width, w.y + w.height)]).map(|(x, y)| {
        let (dx, dy) = (x - width / 2.0, y - height / 2.0);
        (width / 2.0 + dx * cos - dy * sin, height / 2.0 + dx * sin + dy * cos)
    });
    let (mut left, mut top, mut right, mut bottom) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for (x, y) in corners {
        (left, top, right, bottom) = (left.min(x), top.min(y), right.max(x), bottom.max(y));
    }
    let (left, top, right, bottom) = (left.clamp(0.0, width), top.clamp(0.0, height), right.clamp(0.0, width), bottom.clamp(0.0, height));
    [left / width, top / height, (right - left) / width, (bottom - top) / height]
}
/// 认得像不像样：系统不说有多大把握，只能看认出了多少字。认错语言时多半是零碎的单个字母和符号。
pub fn score(lines: &[String]) -> f64 {
    lines.iter().flat_map(|line| line.split_whitespace()).map(|word| {
        let (mut eastern, mut western, mut odd) = (0.0, 0.0, 0.0);
        for c in word.chars() {
            if tight(c) && c.is_alphabetic() || matches!(c, '\u{AC00}'..='\u{D7AF}') { eastern += 1.0 } else if c.is_alphanumeric() { western += 1.0 } else if !",.:;!?'\"()-/，。！？、：；“”（）…%".contains(c) { odd += 1.0 }
        }
        // 一个汉字比一个字母难碰巧认对
        eastern * 2.5 + if western + eastern > 1.0 { western } else { western * 0.2 } - odd
    }).sum()
}
/// 试哪几种：用户自己的在前，再是 Mac 上也认的那五种，装了的才行。同一种只试一次，最多四种。
pub fn order(own: &[String], installed: &[String]) -> Vec<String> {
    let kind = |tag: &str| {
        let tag = tag.to_lowercase();
        if tag.starts_with("zh") { if ["hant", "tw", "hk", "mo"].iter().any(|part| tag.contains(part)) { "zh-hant".into() } else { "zh-hans".into() } } else { tag.split('-').next().unwrap_or_default().to_owned() }
    };
    let mut all: Vec<(String, String)> = vec![];
    for want in own.iter().map(String::as_str).chain(["zh-hans", "en", "ja", "ko", "zh-hant"]) {
        if let Some(tag) = installed.iter().find(|tag| kind(tag) == kind(want)).filter(|tag| !all.iter().any(|one| one.0 == kind(tag))) {
            all.push((kind(tag), tag.clone()));
        }
    }
    all.into_iter().map(|one| one.1).take(4).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(text: &str, x: f64, width: f64) -> Word {
        Word { text: text.into(), x, y: 10.0, width, height: 10.0 }
    }
    #[test]
    fn sizes_the_picture() {
        assert_eq!(scale((800, 600), 10_000), 2.0);
        assert_eq!(scale((3840, 2160), 10_000), 1.0);
        assert!((scale((3840, 2160), 2600) - 2600.0 / 3840.0).abs() < 1e-9);
        assert_eq!(scale((200, 10), 10_000), 4.0);
        assert_eq!(scale((9000, 10), 10_000), 10_000.0 / 9000.0);
    }
    #[test]
    fn joins_words_the_way_they_are_written() {
        let line = |all: &[&str]| joined(&all.iter().map(|one| word(one, 0.0, 1.0)).collect::<Vec<_>>());
        assert_eq!(line(&["你", "好", "，", "世", "界"]), "你好，世界");
        assert_eq!(line(&["Hello", "world"]), "Hello world");
        assert_eq!(line(&["用", "React", "写", "页", "面"]), "用React写页面");
        assert_eq!(line(&["안녕", "하세요"]), "안녕 하세요");
        assert_eq!(joined(&[word("用", 0.0, 10.0), word("React", 14.0, 40.0), word("写", 55.0, 10.0)]), "用 React写");
    }
    #[test]
    fn boxes_are_parts_of_the_picture() {
        let words = [word("a", 20.0, 10.0), word("b", 40.0, 20.0)];
        assert_eq!(boxed(&words, (100.0, 50.0), 0.0), [0.2, 0.2, 0.4, 0.2]);
        // 转了四分之一圈：横着的变成竖着的
        let turned = boxed(&[Word { text: "a".into(), x: 40.0, y: 45.0, width: 20.0, height: 10.0 }], (100.0, 100.0), 90.0);
        assert!(turned.iter().zip([0.45, 0.4, 0.1, 0.2]).all(|(a, b)| (a - b).abs() < 1e-9), "{turned:?}");
        assert_eq!(boxed(&[word("a", -10.0, 200.0)], (100.0, 50.0), 0.0)[2], 1.0);
    }
    #[test]
    fn the_right_language_wins() {
        let better = |good: &[&str], bad: &[&str]| {
            let score = |all: &[&str]| score(&all.iter().map(|one| one.to_string()).collect::<Vec<_>>());
            assert!(score(good) > score(bad), "{good:?} {bad:?}");
        };
        better(&["今天天气很好"], &["4 X ^ T {R tf"]);
        better(&["Open the settings page"], &["0pen 十 he"]);
        better(&["これはテストです"], &["二 札 1 于 又 卜"]);
        better(&["a"], &[]);
    }
    #[test]
    fn tries_what_is_installed() {
        let all = |tags: &[&str]| tags.iter().map(|one| one.to_string()).collect::<Vec<_>>();
        assert_eq!(order(&all(&["en-GB", "zh-Hans-CN"]), &all(&["ja", "zh-Hans-CN", "en-US", "fr-FR"])), ["en-US", "zh-Hans-CN", "ja"]);
        assert_eq!(order(&all(&["zh-TW"]), &all(&["zh-Hant-TW", "en-US"])), ["zh-Hant-TW", "en-US"]);
        assert!(order(&all(&["de"]), &all(&["fr-FR"])).is_empty());
    }
}
