//! 货币换算。汇率由界面下载好放进来，这里不联网。

use std::{collections::HashMap, sync::Mutex};

use crate::calc::{Value, amount, split};

/// 欧洲央行公布的那些。第一个名字给人看。
const NAMES: &[(&str, &[&str])] = &[
    ("CNY", &["人民币", "元", "块", "块钱", "rmb", "￥"]), ("USD", &["美元", "美金", "$", "dollar", "dollars"]), ("EUR", &["欧元", "€", "euro", "euros"]),
    ("JPY", &["日元", "日圆", "円", "yen"]), ("GBP", &["英镑", "£", "pound", "pounds"]), ("HKD", &["港币", "港元", "港幣", "hk$"]), ("KRW", &["韩元", "韩币", "₩", "won"]),
    ("SGD", &["新加坡元", "新币", "坡币"]), ("AUD", &["澳元", "澳币"]), ("CAD", &["加元", "加币"]), ("CHF", &["瑞士法郎", "瑞郎"]), ("THB", &["泰铢", "฿", "baht"]),
    ("MYR", &["马来西亚林吉特", "林吉特", "马币"]), ("INR", &["印度卢比", "卢比", "₹", "rupee", "rupees"]), ("IDR", &["印尼盾"]), ("PHP", &["菲律宾比索"]), ("NZD", &["新西兰元", "纽币"]),
    ("SEK", &["瑞典克朗"]), ("NOK", &["挪威克朗"]), ("DKK", &["丹麦克朗"]), ("ISK", &["冰岛克朗"]), ("PLN", &["波兰兹罗提"]), ("CZK", &["捷克克朗"]), ("HUF", &["匈牙利福林"]), ("RON", &["罗马尼亚列伊"]),
    ("TRY", &["土耳其里拉", "里拉"]), ("BRL", &["巴西雷亚尔"]), ("MXN", &["墨西哥比索"]), ("ILS", &["以色列新谢克尔"]), ("ZAR", &["南非兰特"]),
];

pub struct Rates {
    pub date: String,
    /// 1 欧元等于多少。
    pub of: HashMap<String, String>,
}
static RATES: Mutex<Option<Rates>> = Mutex::new(None);
pub fn set(rates: Rates) {
    *RATES.lock().unwrap_or_else(|e| e.into_inner()) = Some(rates);
}

fn code(name: &str, chinese: bool) -> Option<&'static str> {
    if name == "¥" {
        return Some(if chinese { "CNY" } else { "JPY" });
    }
    NAMES.iter().find(|(code, names)| code.eq_ignore_ascii_case(name) || names.contains(&name)).map(|n| n.0)
}

#[derive(Debug, PartialEq)]
pub struct Found {
    /// 还没有汇率就是空的。
    pub value: Option<Value>,
    pub unit: String,
    pub date: String,
}

/// `100 美元换成人民币`、`$20 to eur`、`100 美元`（换成常用的那种）。`usual` 是用户常用的货币，空的按语言猜。
pub fn convert(input: &str, chinese: bool, usual: &str) -> Option<Found> {
    split(input).into_iter().find_map(|(value, from, to)| {
        let from = code(&from, chinese)?;
        let guess = if chinese { ["CNY", "USD"] } else { ["USD", "EUR"] };
        let home = match NAMES.iter().find(|n| n.0 == usual) {
            Some((mine, _)) => [*mine, if *mine == guess[0] { guess[1] } else { guess[0] }],
            None => guess,
        };
        let target = if to.is_empty() { home[usize::from(from == home[0])] } else { code(&to, chinese)? };
        let unit = if chinese { NAMES.iter().find(|n| n.0 == target)?.1[0] } else { target }.to_owned();
        let rates = RATES.lock().unwrap_or_else(|e| e.into_inner());
        let Some(rates) = rates.as_ref() else { return Some(Found { value: None, unit, date: String::new() }) };
        let rate = |code: &str| if code == "EUR" { Some(1.into()) } else { amount(rates.of.get(code)?) };
        Some(Found { value: Some(value.over(rate(from)?).times(rate(target)?).cents()), unit, date: rates.date.clone() })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::calc::format;

    #[test]
    fn money() {
        assert_eq!(convert("100 美元", true, "").unwrap().value, None, "没有汇率也认得出是货币");
        set(Rates { date: "2026-12-24".into(), of: [("USD", "1.1"), ("CNY", "7.7"), ("KRW", "1650")].map(|(a, b)| (a.into(), b.into())).into() });
        for (input, chinese, want, unit) in [
            ("100 美元", true, "700", "人民币"), ("$100 to cny", false, "700", "CNY"), ("70元", true, "10", "美元"), ("100美元换成人民币", true, "700", "人民币"), ("1 eur in usd", false, "1.1", "USD"),
            ("¥1,234.5", true, "176.36", "美元"), ("3*100 usd to eur", false, "272.73", "EUR"), ("1 韩元", true, "0.00467", "人民币"),
        ] {
            let found = convert(input, chinese, "").unwrap_or_else(|| panic!("{input}"));
            assert_eq!((format(found.value.unwrap()).as_str(), found.unit.as_str()), (want, unit), "{input}");
        }
        for input in ["美元", "100", "100 公斤", "$", "100 美元换成公斤", "¥abc"] {
            assert!(convert(input, true, "").is_none(), "{input}");
        }
        for (input, want, unit) in [("77 元", "10", "欧元"), ("1 欧元", "7.7", "人民币"), ("11 usd", "10", "欧元")] {
            let found = convert(input, true, "EUR").unwrap();
            assert_eq!((format(found.value.unwrap()).as_str(), found.unit.as_str()), (want, unit), "{input}");
        }
    }
}
