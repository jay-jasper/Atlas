//! 从一条短信里找出验证码。宁可漏，不要把金额、日期、卡号当成验证码。

use std::sync::LazyLock;

use regex::Regex;

macro_rules! pattern {
    ($name:ident, $text:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($text).unwrap());
    };
}
// 网站按规矩写的最后一行：@example.com #123456
pattern!(BOUND, r"(?m)^@[\w.-]+ #([A-Za-z0-9]{4,10})\b");
pattern!(WORDS, r"(?i)验证码|校验码|动态码|动态密码|随机码|确认码|激活码|登录码|短信码|验证代码|驗證碼|認証|確認コード|인증|verif|\bcode\b|passcode|\botp\b|\bpin\b|one-time|c[oó]digo|\bTAN\b");
pattern!(RUNS, r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*");
pattern!(SPLIT, r"\b\d{3} \d{3}\b");
pattern!(SALE, r"(?i)\d ?% ?off|\d ?折|优惠|discount|coupon|promo|voucher");
// 前面是这些的是卡号、金额、网址的一截
pattern!(BEFORE, r"(?i)(?:尾号为?|尾數|末四位|ending(?: in)?|订单号?|单号|[¥￥$€£/.@+*]|\d:|rmb|元)\s*$");
pattern!(AFTER, r"(?i)^(?:\s*(?:年|月|日|元|块|分|秒|小时|时|天|位|折|%|minutes?\b|mins?\b|hours?\b|seconds?\b|days?\b)|[/@]\w|[.:]\d)");

/// 去掉 `G-`、`123-456` 里的横线；不像验证码的是空的。
fn plain(run: &str) -> Option<String> {
    let run = match run.split_once('-') {
        Some((start, rest)) if start.len() == 1 && start.chars().all(|c| c.is_ascii_uppercase()) => rest,
        _ => run,
    };
    // 横线只认 123-456 这样分成两半的，不然日期也算
    let halves: Vec<_> = run.split('-').collect();
    if halves.len() > 2 || halves.len() == 2 && halves.iter().any(|half| half.len() < 3) {
        return None;
    }
    let text = halves.concat();
    let digits = text.chars().filter(char::is_ascii_digit).count();
    // 带字母的只认大写，不然 iPhone15 也算
    let letters = digits > 0 && text.chars().all(|c| c.is_ascii_digit() || c.is_ascii_uppercase()) && halves.len() == 1;
    ((4..=8).contains(&text.len()) && (digits == text.len() || letters)).then_some(text)
}
pub fn find(text: &str) -> Option<String> {
    if let Some(found) = BOUND.captures(text) {
        return Some(found[1].into());
    }
    let words: Vec<_> = WORDS.find_iter(text).map(|one| one.range()).collect();
    let sale = SALE.is_match(text);
    let split = SPLIT.find_iter(text).map(|one| (one.range(), Some(one.as_str().replace(' ', ""))));
    RUNS.find_iter(text)
        .map(|one| (one.range(), plain(one.as_str())))
        .chain(split)
        .filter_map(|(at, code)| Some((at, code?)))
        .filter(|(at, code)| !BEFORE.is_match(&text[..at.start]) && !AFTER.is_match(&text[at.end..]) && !(sale && code.contains(|c: char| c.is_ascii_uppercase())))
        .filter_map(|(at, code)| {
            // 离哪个词最近；一样近时要词后面的那个
            let far = words.iter().map(|word| if word.end <= at.start { text[word.end..at.start].chars().count() * 2 } else if at.end <= word.start { text[at.end..word.start].chars().count() * 2 + 1 } else { usize::MAX }).min()?;
            (far <= 120).then_some((far, code))
        })
        .min_by_key(|(far, _)| *far)
        .map(|(_, code)| code)
}

/// 新系统常把正文放在另一种格式里。只取里面的第一段文字。
pub fn body(data: &[u8]) -> Option<String> {
    let mark = b"NSString";
    let rest = &data[data.windows(mark.len()).position(|one| one == mark)? + mark.len()..];
    let rest = &rest[rest.iter().take(12).position(|byte| *byte == b'+')? + 1..];
    let (long, from): (usize, usize) = match *rest.first()? {
        0x81 => (u16::from_le_bytes(rest.get(1..3)?.try_into().ok()?) as usize, 3),
        0x82 => (u32::from_le_bytes(rest.get(1..5)?.try_into().ok()?) as usize, 5),
        byte => (byte as usize, 1),
    };
    Some(String::from_utf8_lossy(rest.get(from..from.checked_add(long)?)?).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_codes() {
        for (text, code) in [
            ("【银行】您尾号1234的卡正在付款2888.00元，验证码885566，10分钟内有效，请勿告诉他人。", "885566"),
            ("【某某】123456（登录验证码），5分钟内有效", "123456"),
            ("您的校验码是：8842。如非本人操作请致电 400-123-4567", "8842"),
            ("G-582913 is your Google verification code.", "582913"),
            ("Your login code: 123-456. Don't share it.", "123456"),
            ("123 456 is your Instagram code", "123456"),
            ("Use verification code A1B2C3 to sign in", "A1B2C3"),
            ("Your order from 2026 shipped.\n\n@example.com #7788AB", "7788AB"),
            ("2026年12月29日 您正在登录，动态密码 660123", "660123"),
            ("您的验证码:4821.请勿泄露", "4821"),
            ("認証コードは 445566 です", "445566"),
        ] {
            assert_eq!(find(text).as_deref(), Some(code), "{text}");
        }
    }
    #[test]
    fn leaves_the_rest_alone() {
        for text in [
            "您尾号1234的卡消费 2888 元，余额 10000.50 元",
            "我明天 1530 到，房间 8806",
            "Use code SAVE20 for 20% off today",
            "验证码请到网站查看，客服 4001234567",
            "见 https://a.test/code/123456",
            "请输入验证码，有效期至 2026-12-29",
            "您的取件码 8-2-3021 已到驿站",
        ] {
            assert_eq!(find(text), None, "{text}");
        }
    }
    #[test]
    fn reads_the_other_format() {
        let long = "验证码 123456".to_string() + &"。".repeat(100);
        let wrap = |size: &[u8], text: &str| [b"\x04\x0bstreamtyped\x81NSString\x01\x94\x84\x01+", size, text.as_bytes(), b"\x86\x84"].concat();
        assert_eq!(body(&wrap(&[5], "hello")).as_deref(), Some("hello"));
        assert_eq!(body(&wrap(&[&[0x81][..], &(long.len() as u16).to_le_bytes()].concat(), &long)).as_deref(), Some(&*long));
        assert_eq!(body(&wrap(&[0x82, 255, 255, 255, 255], "x")), None);
        assert_eq!(body(b"NSString"), None);
    }
}
