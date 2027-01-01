//! 认是哪种语言、切成一句一句。不碰系统，两边都能测。Mac 上用苹果的（`senses/Speaking.swift`），这里结果写成一样的样子。

use unicode_segmentation::UnicodeSegmentation;
use whatlang::{Detector, Lang};

fn kana(c: char) -> bool {
    matches!(c, '\u{3041}'..='\u{30FA}' | '\u{31F0}'..='\u{31FF}')
}
fn hangul(c: char) -> bool {
    matches!(c, '\u{AC00}'..='\u{D7AF}' | '\u{1100}'..='\u{11FF}')
}
fn han(c: char) -> bool {
    matches!(c, '\u{4E00}'..='\u{9FFF}' | '\u{3400}'..='\u{4DBF}' | '\u{F900}'..='\u{FAFF}' | '\u{20000}'..='\u{3134F}' | '々' | '〇')
}

/// 系统里通用的两个字母的写法。
fn code(lang: Lang) -> &'static str {
    use Lang::*;
    match lang {
        Epo => "eo", Eng => "en", Rus => "ru", Cmn => "zh-Hans", Spa => "es", Por => "pt", Ita => "it", Ben => "bn", Fra => "fr", Deu => "de", Ukr => "uk", Kat => "ka",
        Ara => "ar", Hin => "hi", Jpn => "ja", Heb => "he", Yid => "yi", Pol => "pl", Amh => "am", Jav => "jv", Kor => "ko", Nob => "nb", Dan => "da", Swe => "sv",
        Fin => "fi", Tur => "tr", Nld => "nl", Hun => "hu", Ces => "cs", Ell => "el", Bul => "bg", Bel => "be", Mar => "mr", Kan => "kn", Ron => "ro", Slv => "sl",
        Hrv => "hr", Srp => "sr", Mkd => "mk", Lit => "lt", Lav => "lv", Est => "et", Tam => "ta", Vie => "vi", Urd => "ur", Tha => "th", Guj => "gu", Uzb => "uz",
        Pan => "pa", Aze => "az", Ind => "id", Tel => "te", Pes => "fa", Mal => "ml", Ori => "or", Mya => "my", Nep => "ne", Sin => "si", Khm => "km", Tuk => "tk",
        Aka => "ak", Zul => "zu", Sna => "sn", Afr => "af", Lat => "la", Slk => "sk", Cat => "ca", Tgl => "tl", Hye => "hy",
        _ => lang.code(),
    }
}
/// 拉丁字母的先只在常见的里挑：短句放开了挑，英文会认成南非语、他加禄语。
const COMMON: &[Lang] = &[Lang::Eng, Lang::Spa, Lang::Por, Lang::Ita, Lang::Fra, Lang::Deu, Lang::Nld, Lang::Pol, Lang::Tur, Lang::Ind, Lang::Vie, Lang::Swe, Lang::Dan, Lang::Nob, Lang::Fin, Lang::Ces, Lang::Hun, Lang::Ron];
/// 最常见的小词。一两句话里字母太少，靠它们比靠字母的搭配准。
const SMALL: &[(&str, &[&str])] = &[
    ("en", &["the", "is", "are", "and", "you", "to", "of", "it", "this", "that", "what", "how", "hello", "for", "with", "not", "my", "we", "i", "please", "thank", "thanks", "your", "was", "be", "on", "do", "does", "where", "have", "will"]),
    ("fr", &["le", "la", "les", "est", "et", "je", "vous", "nous", "une", "un", "des", "du", "pas", "ce", "que", "qui", "bonjour", "merci", "pour", "dans", "avec", "sur", "tu", "il", "elle", "où", "au", "ça"]),
    ("de", &["der", "die", "das", "ist", "und", "ich", "sie", "nicht", "ein", "eine", "wir", "wie", "mit", "für", "auf", "guten", "danke", "zu", "den", "dem", "es", "wo", "bitte", "haben", "sind"]),
    ("es", &["el", "la", "los", "las", "es", "y", "que", "no", "una", "un", "por", "para", "con", "cómo", "está", "hola", "gracias", "dónde", "muy", "mi", "del", "se", "en", "qué", "usted"]),
    ("pt", &["o", "a", "os", "as", "é", "e", "que", "não", "uma", "um", "por", "para", "com", "como", "está", "olá", "obrigado", "obrigada", "onde", "muito", "do", "da", "em", "você", "são"]),
    ("it", &["il", "lo", "la", "gli", "è", "e", "che", "non", "una", "un", "per", "con", "come", "ciao", "grazie", "dove", "molto", "di", "sono", "questo", "della", "del", "mi", "buongiorno"]),
    ("nl", &["de", "het", "een", "is", "en", "ik", "je", "niet", "van", "dat", "wat", "hoe", "met", "voor", "op", "dank", "zijn", "wij", "waar", "goed", "u", "te"]),
    ("id", &["yang", "dan", "di", "ini", "itu", "saya", "anda", "tidak", "apa", "dengan", "untuk", "ke", "dari", "terima", "kasih", "selamat", "ada", "bisa", "akan", "kami"]),
    ("pl", &["i", "w", "nie", "to", "jest", "się", "na", "że", "jak", "czy", "z", "dzień", "dobry", "dziękuję", "co", "gdzie", "jestem", "bardzo", "do"]),
    ("tr", &["bir", "ve", "bu", "ne", "için", "ben", "sen", "çok", "nasıl", "merhaba", "teşekkürler", "teşekkür", "ederim", "nerede", "değil", "mi", "mı", "var", "ile", "günaydın"]),
];
fn latin(text: &str) -> &'static str {
    let words: Vec<String> = text.unicode_words().map(str::to_lowercase).collect();
    let guess = Detector::with_allowlist(COMMON.to_vec()).detect(text);
    let found = guess.map(|info| (code(info.lang()), info.is_reliable()));
    if let Some((lang, true)) = found {
        return lang;
    }
    if words.len() <= 40 {
        let hits = |small: &[&str]| words.iter().filter(|word| small.contains(&word.as_str())).count();
        let best = SMALL.iter().map(|(lang, small)| (hits(small), *lang)).fold((0, ""), |best, one| if one.0 > best.0 { one } else { best });
        if best.0 > 0 {
            return best.1;
        }
    }
    // 一两个词又没有带音标的字母，多半是英文
    if words.len() <= 3 && text.is_ascii() { "en" } else { found.map_or("en", |(lang, _)| lang) }
}

/// 这段话是什么语言，例如 `zh-Hans`、`en`；没有字就是空的。`traditional` 判断汉字是不是繁体，由系统的对照表来。
pub fn detect(text: &str, traditional: impl Fn(&str) -> bool) -> Option<&'static str> {
    let text: String = text.chars().take(2000).collect();
    let count = |is: fn(char) -> bool| text.chars().filter(|c| is(*c)).count();
    let (kanas, hanguls, hans, letters) = (count(kana), count(hangul), count(han), count(char::is_alphabetic));
    if letters == 0 {
        return None;
    }
    let eastern = kanas + hanguls + hans;
    // 一个汉字差不多顶一个词，夹着几个英文名字还是中文
    if eastern * 3 >= letters - eastern.min(letters) {
        return Some(if hanguls > kanas + hans { "ko" } else if kanas * 12 > hans { "ja" } else if traditional(&text) { "zh-Hant" } else { "zh-Hans" });
    }
    let western: String = text.chars().map(|c| if han(c) || kana(c) || hangul(c) { ' ' } else { c }).collect();
    match whatlang::detect_script(&western) {
        Some(whatlang::Script::Latin) => Some(latin(&western)),
        _ => whatlang::detect_lang(&western).map(code),
    }
}

/// 网址念成“链接”；从 PDF 里复制的，一行没说完就换行，先接起来。
fn joined(text: &str, link: &str) -> String {
    let text = text.replace("\r\n", "\n");
    let mut whole = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(at) = rest.find("http") {
        let (before, from) = rest.split_at(at);
        whole.push_str(before);
        let head = ["https://", "http://"].into_iter().find(|head| from.starts_with(head));
        let end = head.map_or(4, |head| head.len() + from[head.len()..].find(|c: char| c.is_whitespace() || "，。、）)".contains(c)).unwrap_or(from.len() - head.len()));
        whole.push_str(if head.is_some_and(|head| end > head.len()) { link } else { &from[..end] });
        rest = &from[end..];
    }
    whole.push_str(rest);
    let all: Vec<char> = whole.chars().collect();
    let mut out = String::with_capacity(whole.len());
    for (n, c) in all.iter().enumerate() {
        match (n.checked_sub(1).map(|n| all[n]), c, all.get(n + 1)) {
            (Some(a), '\n', Some(b)) if (han(a) || a == '，' || a == '、') && han(*b) => {}
            (Some(a), '\n', Some(b)) if (a.is_ascii_lowercase() || a == ',') && b.is_ascii_lowercase() => out.push(' '),
            _ => out.push(*c),
        }
    }
    out
}
/// 后面带点、但没说完的：`Dr. Smith`、`J. Smith`、`e.g. This`。
fn unfinished(piece: &str) -> bool {
    const SHORT: [&str; 22] = ["mr", "mrs", "ms", "dr", "prof", "st", "jr", "sr", "vs", "etc", "e.g", "i.e", "no", "fig", "vol", "inc", "ltd", "co", "dept", "approx", "gen", "rev"];
    let Some(word) = piece.trim_end().strip_suffix('.').and_then(|piece| piece.split_whitespace().last()) else { return false };
    let word = word.trim_start_matches(['(', '"', '“', '[']);
    (word.chars().count() == 1 && word.chars().all(|c| c.is_uppercase() && c != 'I')) || (SHORT.contains(&word.to_lowercase().as_str()) && !piece.ends_with('\n'))
}
pub fn sentences(text: &str, link: &str) -> Vec<String> {
    let whole = joined(text, link);
    let mut all: Vec<String> = vec![];
    let mut open = false;
    for piece in whole.split_sentence_bounds() {
        match all.last_mut() {
            Some(last) if open => last.push_str(piece),
            _ => all.push(piece.into()),
        }
        open = unfinished(piece);
    }
    all.iter().map(|one| one.trim().to_owned()).filter(|one| one.chars().any(char::is_alphanumeric)).collect()
}
/// 这一句用什么语言念：中文文章里夹着的整句英文，换英文的声音；英文文章里夹着的中文也换。
pub fn tongue<'a>(sentence: &str, main: &'a str) -> &'a str {
    let has = |is: fn(char) -> bool| sentence.chars().any(is);
    let (kanas, hanguls) = (has(kana), has(hangul));
    let eastern = kanas || hanguls || has(han);
    if !(main.starts_with("zh") || main == "ja" || main == "ko") {
        return if kanas { "ja" } else if hanguls { "ko" } else if eastern { "zh-Hans" } else { main };
    }
    if !eastern && sentence.split(' ').filter(|word| !word.is_empty()).count() > 2 { "en" } else { main }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_language() {
        let old = |text: &str| text.contains(['這', '麼', '們', '國', '學']);
        for (text, want) in [
            ("今天天气很好，我们去公园吧。", "zh-Hans"), ("這是什麼？我們去學校。", "zh-Hant"), ("用 React 和 TypeScript 写一个组件", "zh-Hans"),
            ("今日はとても良い天気ですね。", "ja"), ("東京都知事選挙の結果", "ja"), ("안녕하세요, 만나서 반갑습니다.", "ko"),
            ("Hello", "en"), ("Hello world", "en"), ("The quick brown fox jumps over the lazy dog.", "en"), ("Where is the train station?", "en"), ("Settings", "en"),
            ("Bonjour, comment allez-vous aujourd’hui ?", "fr"), ("Je ne sais pas où est la gare.", "fr"), ("Guten Morgen, wie geht es Ihnen?", "de"), ("Ich habe das nicht verstanden.", "de"),
            ("¿Dónde está la biblioteca?", "es"), ("Muchas gracias por su ayuda.", "es"), ("Você pode me ajudar, por favor?", "pt"), ("Dove si trova la stazione?", "it"),
            ("Привет, как дела?", "ru"), ("Де знаходиться вокзал? Дякую, що ви є.", "uk"), ("Waar is het station?", "nl"), ("Gdzie jest dworzec kolejowy?", "pl"), ("Tren istasyonu nerede? Teşekkür ederim.", "tr"),
            ("مرحبا، كيف حالك اليوم؟", "ar"), ("สวัสดีครับ คุณสบายดีไหม", "th"), ("Xin chào, bạn có khỏe không?", "vi"), ("नमस्ते, आप कैसे हैं?", "hi"), ("Terima kasih, saya tidak bisa datang.", "id"),
        ] {
            assert_eq!(detect(text, old), Some(want), "{text}");
        }
        assert_eq!(detect("123 …！", old), None);
        assert_eq!(detect("", old), None);
    }
    #[test]
    fn cuts_into_sentences() {
        let cut = |text: &str| sentences(text, "链接");
        assert_eq!(cut("第一句。第二句！第三句？"), ["第一句。", "第二句！", "第三句？"]);
        assert_eq!(cut("从文件里复制的一行没有说\n完就换行了，\n接着说。"), ["从文件里复制的一行没有说完就换行了，接着说。"]);
        assert_eq!(cut("看 https://example.com/a?b=1，很有用。"), ["看 链接，很有用。"]);
        assert_eq!(cut("http 是一种协议。"), ["http 是一种协议。"]);
        assert_eq!(cut("This line is not\nfinished yet. Next one."), ["This line is not finished yet.", "Next one."]);
        assert_eq!(cut("Dr. Smith met J. Doe. They talked."), ["Dr. Smith met J. Doe.", "They talked."]);
        assert_eq!(cut("标题\n\n正文在这里。\n\n……\n"), ["标题", "正文在这里。"]);
        assert_eq!(cut("It costs 3.14 dollars. OK?"), ["It costs 3.14 dollars.", "OK?"]);
        assert!(cut("。。。").is_empty());
    }
    #[test]
    fn picks_a_voice() {
        assert_eq!(tongue("This is an English sentence.", "zh-Hans"), "en");
        assert_eq!(tongue("GitHub", "zh-Hans"), "zh-Hans");
        assert_eq!(tongue("他说你好。", "en"), "zh-Hans");
        assert_eq!(tongue("こんにちは", "en"), "ja");
        assert_eq!(tongue("Bonjour à tous", "fr"), "fr");
    }
}
