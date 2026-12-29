//! 计算和换算。输入不像算式或换算时返回 `None`，交给普通搜索。

use rust_decimal::{Decimal, MathematicalOps, prelude::ToPrimitive};

/// 一个数。`exact` 是十进制的准数，算不出准数（太大、三角函数）才用 `rough`。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Value {
    exact: Option<Decimal>,
    rough: f64,
}

impl From<Decimal> for Value {
    fn from(exact: Decimal) -> Self {
        Value { exact: Some(exact), rough: exact.to_f64().unwrap_or(f64::NAN) }
    }
}
impl From<i64> for Value {
    fn from(whole: i64) -> Self {
        Decimal::from(whole).into()
    }
}

impl Value {
    fn rough(rough: f64) -> Self {
        Value { exact: None, rough }
    }
    /// 太小而变成 0 的不算准数。
    fn both(self, other: Self, exact: fn(Decimal, Decimal) -> Option<Decimal>, rough: fn(f64, f64) -> f64, shrinks: bool) -> Self {
        let rough = rough(self.rough, other.rough);
        let exact = self.exact.zip(other.exact).and_then(|(a, b)| exact(a, b)).filter(|v| !(shrinks && v.is_zero() && rough != 0.0));
        Value { exact, rough }
    }
    pub fn plus(self, other: Self) -> Self {
        self.both(other, Decimal::checked_add, |a, b| a + b, false)
    }
    pub fn minus(self, other: Self) -> Self {
        self.both(other, Decimal::checked_sub, |a, b| a - b, false)
    }
    pub fn times(self, other: Self) -> Self {
        self.both(other, Decimal::checked_mul, |a, b| a * b, true)
    }
    pub fn over(self, other: Self) -> Self {
        self.both(other, Decimal::checked_div, |a, b| a / b, true)
    }
    fn power(self, other: Self) -> Self {
        self.both(other, |a, b| if b.is_integer() { a.checked_powi(b.to_i64()?) } else { None }, f64::powf, true)
    }
    pub fn is_finite(self) -> bool {
        self.rough.is_finite()
    }
    /// 钱只留两位，太小的多留几位。
    pub fn cents(self) -> Self {
        let places = if self.rough.abs() >= 1.0 || self.rough == 0.0 { 2 } else { 2 + (-self.rough.abs().log10()).ceil().clamp(0.0, 20.0) as u32 };
        self.exact.map_or(self, |v| v.round_dp(places).into())
    }
}

/// 算式的结果，例如 `1280*0.85` 得 1088。只有一个数字不算算式。
pub fn evaluate(input: &str) -> Option<Value> {
    let text: String = input.chars().filter(|c| !c.is_whitespace()).map(normalize).collect();
    let text = text.trim_end_matches('=');
    if !text.chars().any(|c| c.is_ascii_digit() || c == 'π') || number(text.trim_start_matches('-')).is_some() {
        return None;
    }
    run(text)
}

/// 算式或者单独一个数。
pub fn amount(text: &str) -> Option<Value> {
    let text: String = text.chars().filter(|c| !c.is_whitespace()).map(normalize).collect();
    run(&text)
}

fn run(text: &str) -> Option<Value> {
    let mut p = Parser { chars: text.chars().collect(), at: 0, depth: 0 };
    let value = p.sum()?;
    (p.at == p.chars.len() && value.is_finite()).then_some(value)
}

/// 用话说的百分数：`15% of 200`、`200 的 15%`、`200 打 8 折`、`30 是 80 的百分之几`。第二个值是单位。
pub fn percent(input: &str) -> Option<(Value, &'static str)> {
    let text = input.trim().to_lowercase();
    let text = text.trim_end_matches(['?', '？', '=']).trim();
    let hundred = Value::from(100);
    let between = |a: &str, b: &str| Some((amount(a.trim())?, amount(b.trim())?));
    for (end, middle) in [("的百分之几", "是"), ("的百分之几", "占"), ("的百分之多少", "是"), ("的百分之多少", "占")] {
        if let Some((a, b)) = text.strip_suffix(end).and_then(|t| t.split_once(middle)).and_then(|(a, b)| between(a, b)) {
            return finite(a.times(hundred).over(b), "%");
        }
    }
    if let Some((a, b)) = [" as % of ", " as a % of ", " is what % of "].iter().find_map(|w| text.split_once(w)).and_then(|(a, b)| between(a, b)) {
        return finite(a.times(hundred).over(b), "%");
    }
    if let Some((a, b)) = text.split_once("% of ").or_else(|| text.split_once("%of ")).and_then(|(a, b)| between(a, b)) {
        return finite(a.times(b).over(hundred), "");
    }
    if let Some((a, b)) = text.split_once("% off ").and_then(|(a, b)| between(a, b)) {
        return finite(b.minus(a.times(b).over(hundred)), "");
    }
    if let Some((a, b)) = text.strip_suffix('折').and_then(|t| t.split_once('打')).and_then(|(a, b)| between(a, b)) {
        // 八折、八五折
        return finite(a.times(b).over(if b.rough < 10.0 { 10.into() } else { hundred }), "");
    }
    let (whole, part) = text.split_once('的')?;
    let part = part.trim();
    let (a, b) = between(whole, part.strip_prefix("百分之").or_else(|| part.strip_suffix('%'))?)?;
    finite(a.times(b).over(hundred), "")
}
fn finite(value: Value, unit: &'static str) -> Option<(Value, &'static str)> {
    value.is_finite().then_some((value, unit))
}

fn normalize(c: char) -> char {
    match c {
        '×' | '✕' => '*',
        '÷' => '/',
        '（' => '(',
        '）' => ')',
        '，' => ',',
        '－' | '−' => '-',
        '＋' => '+',
        _ => c.to_ascii_lowercase(),
    }
}

struct Parser {
    chars: Vec<char>,
    at: usize,
    depth: usize,
}

impl Parser {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }
    fn eat(&mut self, c: char) -> bool {
        let hit = self.peek() == Some(c);
        self.at += usize::from(hit);
        hit
    }
    /// 加减。`200+10%` 按 200 的 10% 算，和计算器一样。
    fn sum(&mut self) -> Option<Value> {
        let mut left = self.product()?.0;
        loop {
            let plus = self.eat('+');
            if !plus && !self.eat('-') {
                return Some(left);
            }
            let (right, percent) = self.product()?;
            let right = if percent { left.times(right) } else { right };
            left = if plus { left.plus(right) } else { left.minus(right) };
        }
    }
    /// 乘除。第二个值表示整项只是一个百分数。
    fn product(&mut self) -> Option<(Value, bool)> {
        let (mut left, mut percent) = self.power()?;
        loop {
            if self.eat('*') {
                left = left.times(self.power()?.0);
            } else if self.eat('/') {
                left = left.over(self.power()?.0);
            } else {
                return Some((left, percent));
            }
            percent = false;
        }
    }
    fn power(&mut self) -> Option<(Value, bool)> {
        self.depth += 1;
        if self.depth > 100 {
            return None;
        }
        let out = if self.eat('-') {
            self.power().map(|(v, p)| (Value::from(0).minus(v), p))
        } else {
            let base = self.atom()?;
            if self.eat('^') {
                Some((base.power(self.power()?.0), false))
            } else if self.eat('%') {
                Some((base.over(100.into()), true))
            } else {
                Some((base, false))
            }
        };
        self.depth -= 1;
        out
    }
    fn atom(&mut self) -> Option<Value> {
        if self.eat('(') {
            let v = self.sum()?;
            return self.eat(')').then_some(v);
        }
        if self.eat('π') {
            return Some(Value::rough(std::f64::consts::PI));
        }
        let start = self.at;
        if self.peek()?.is_ascii_alphabetic() {
            while self.peek().is_some_and(|c| c.is_ascii_alphanumeric()) {
                self.at += 1;
            }
            let name: String = self.chars[start..self.at].iter().collect();
            if !self.eat('(') {
                return (name == "pi").then_some(Value::rough(std::f64::consts::PI));
            }
            let v = self.sum()?;
            if !self.eat(')') {
                return None;
            }
            let rough = v.rough;
            return Some(match name.as_str() {
                "sqrt" => Value { exact: v.exact.and_then(|v| v.sqrt()), rough: rough.sqrt() },
                "abs" => Value { exact: v.exact.map(|v| v.abs()), rough: rough.abs() },
                "round" => Value { exact: v.exact.map(|v| v.round_dp_with_strategy(0, rust_decimal::RoundingStrategy::MidpointAwayFromZero)), rough: rough.round() },
                "ln" => Value::rough(rough.ln()),
                "log" => Value::rough(rough.log10()),
                "sin" => Value::rough(rough.to_radians().sin()),
                "cos" => Value::rough(rough.to_radians().cos()),
                "tan" => Value::rough(rough.to_radians().tan()),
                _ => return None,
            });
        }
        while self.peek().is_some_and(|c| c.is_ascii_digit() || c == '.' || c == ',') {
            self.at += 1;
        }
        number(&self.chars[start..self.at].iter().collect::<String>())
    }
}

/// 接受 `1,234.5`，不接受 `1,23`。
fn number(text: &str) -> Option<Value> {
    if let Some((first, rest)) = text.split_once(',') {
        let whole = rest.split('.').next()?;
        if first.is_empty() || first.len() > 3 || !whole.split(',').all(|g| g.len() == 3) {
            return None;
        }
    }
    let plain = text.replace(',', "");
    let rough: f64 = plain.parse().ok()?;
    Some(Value { exact: plain.parse().ok(), rough })
}

/// 给人看的结果：准数全写出来；除不尽的最多 10 位有效数字。整数加千分位。
pub fn format(value: Value) -> String {
    let text = match value.exact {
        Some(exact) => {
            let exact = exact.normalize();
            let whole = if exact.trunc().is_zero() { 0 } else { exact.trunc().abs().to_string().len() as u32 };
            // 28 位是能存的极限，写满了多半是除不尽
            let endless = exact.mantissa().unsigned_abs().to_string().len() > 20 && exact.scale() > 0;
            if endless { exact.round_dp(10u32.saturating_sub(whole).max(2)).normalize() } else { exact }.to_string()
        }
        None => {
            let value = value.rough;
            if value != 0.0 && !(1e-6..1e15).contains(&value.abs()) {
                return format!("{value:.6e}");
            }
            let whole = (value.abs().log10().floor() + 1.0).max(0.0) as usize;
            let text = format!("{value:.*}", 10usize.saturating_sub(whole));
            if text.contains('.') { text.trim_end_matches('0').trim_end_matches('.').to_owned() } else { text }
        }
    };
    let (sign, text) = text.strip_prefix('-').map_or(("", text.as_str()), |t| ("-", t));
    let (int, frac) = text.split_once('.').map_or((text, None), |(i, f)| (i, Some(f)));
    let mut out = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    let sign = if out == "0" && frac.is_none() { "" } else { sign };
    frac.map_or(format!("{sign}{out}"), |f| format!("{sign}{out}.{f}"))
}

/// 单位：种类、名字、换到基准单位的倍数。温度另算。
const UNITS: &[(&str, &[&str], &str)] = &[
    ("长度", &["mm", "毫米"], "0.001"),
    ("长度", &["cm", "厘米"], "0.01"),
    ("长度", &["m", "米"], "1"),
    ("长度", &["km", "公里", "千米"], "1000"),
    ("长度", &["in", "inch", "英寸"], "0.0254"),
    ("长度", &["ft", "英尺"], "0.3048"),
    ("长度", &["yd", "码"], "0.9144"),
    ("长度", &["mi", "mile", "英里"], "1609.344"),
    ("长度", &["nmi", "海里"], "1852"),
    ("长度", &["里"], "500"),
    ("长度", &["尺"], "1/3"),
    ("长度", &["寸"], "1/30"),
    ("重量", &["mg", "毫克"], "0.000001"),
    ("重量", &["g", "克"], "0.001"),
    ("重量", &["kg", "千克", "公斤"], "1"),
    ("重量", &["t", "吨"], "1000"),
    ("重量", &["lb", "lbs", "磅"], "0.45359237"),
    ("重量", &["oz", "盎司"], "0.028349523125"),
    ("重量", &["斤"], "0.5"),
    ("重量", &["两"], "0.05"),
    ("面积", &["m2", "㎡", "平方米", "平米"], "1"),
    ("面积", &["km2", "平方公里"], "1000000"),
    ("面积", &["ha", "公顷"], "10000"),
    ("面积", &["acre", "英亩"], "4046.8564224"),
    ("面积", &["ft2", "平方英尺"], "0.09290304"),
    ("面积", &["亩"], "10000/15"),
    ("体积", &["ml", "毫升"], "0.001"),
    ("体积", &["l", "升"], "1"),
    ("体积", &["m3", "立方米"], "1000"),
    ("体积", &["gal", "加仑"], "3.785411784"),
    ("体积", &["cup", "杯"], "0.2365882365"),
    ("时间", &["ms", "毫秒"], "0.001"),
    ("时间", &["s", "sec", "秒"], "1"),
    ("时间", &["min", "分钟"], "60"),
    ("时间", &["h", "hr", "小时"], "3600"),
    ("时间", &["d", "day", "days", "天"], "86400"),
    ("时间", &["week", "weeks", "周"], "604800"),
    ("速度", &["m/s", "米每秒"], "1"),
    ("速度", &["km/h", "公里每小时"], "1/3.6"),
    ("速度", &["mph", "英里每小时"], "0.44704"),
    ("速度", &["kn", "节"], "1852/3600"),
    ("数据", &["b", "byte", "bytes", "字节"], "1"),
    ("数据", &["kb"], "1000"),
    ("数据", &["mb"], "1000000"),
    ("数据", &["gb"], "1000000000"),
    ("数据", &["tb"], "1000000000000"),
    ("数据", &["kib"], "1024"),
    ("数据", &["mib"], "1048576"),
    ("数据", &["gib"], "1073741824"),
    ("数据", &["tib"], "1099511627776"),
];
const TEMPERATURES: &[(&[&str], char)] =
    &[(&["c", "°c", "℃", "摄氏度"], 'c'), (&["f", "°f", "℉", "华氏度"], 'f'), (&["k", "开尔文"], 'k')];
const TO: &[&str] = &["换成", "转成", "等于", "是多少", "转", "换", "to", "in", "=", "到"];

/// 数、单位、换成什么。没写换成什么时第三个是空的。
pub fn split(input: &str) -> Vec<(Value, String, String)> {
    let text = input.trim().to_lowercase();
    // `$100` 写成 `100 $`
    let text = match text.chars().next() {
        Some(c) if "$€£¥￥₩₹฿₽".contains(c) => {
            let rest = text[c.len_utf8()..].trim_start();
            let end = rest.find(|c: char| !(c.is_ascii_digit() || ".,".contains(c))).unwrap_or(rest.len());
            format!("{} {c}{}", &rest[..end], &rest[end..])
        }
        _ => text,
    };
    let Some(at) = text.find(|c: char| !(c.is_ascii_digit() || " .,-+*/()".contains(c))) else { return vec![] };
    let (head, tail) = text.split_at(at);
    let Some(value) = amount(head) else { return vec![] };
    let mut all: Vec<_> = TO
        .iter()
        .flat_map(|w| tail.match_indices(w).map(move |(i, _)| (value, tail[..i].trim().to_owned(), tail[i + w.len()..].trim().to_owned())))
        .collect();
    all.push((value, tail.trim().to_owned(), String::new()));
    all
}

/// `5 km to mi`、`100斤换成公斤`。返回结果和目标单位。
pub fn convert(input: &str) -> Option<(Value, String)> {
    split(input).into_iter().filter(|(_, _, to)| !to.is_empty()).find_map(|(value, from, to)| Some((convert_units(value, &from, &to)?, to)))
}

/// 只写了一个温度：换成用户看惯的那种；本来就是，就换成另一种。`5c`、`5 f` 太含糊，要带度数符号或者写全。
pub fn degrees(input: &str, celsius: bool) -> Option<(Value, String)> {
    let (value, from, to) = split(input).pop()?;
    let from_celsius = match from.as_str() {
        "°c" | "℃" | "摄氏度" => true,
        "°f" | "℉" | "华氏度" => false,
        _ => return None,
    };
    let to_celsius = if from_celsius == celsius { !celsius } else { celsius };
    if !to.is_empty() {
        return None;
    }
    Some((convert_units(value, &from, if to_celsius { "c" } else { "f" })?, if to_celsius { "°C" } else { "°F" }.to_owned()))
}

fn convert_units(value: Value, from: &str, to: &str) -> Option<Value> {
    let temperature = |name: &str| TEMPERATURES.iter().find(|(names, _)| names.contains(&name)).map(|t| t.1);
    if let (Some(a), Some(b)) = (temperature(from), temperature(to)) {
        let (zero, ratio, freezing) = (amount("273.15")?, amount("1.8")?, Value::from(32));
        let celsius = match a {
            'f' => value.minus(freezing).over(ratio),
            'k' => value.minus(zero),
            _ => value,
        };
        return Some(match b {
            'f' => celsius.times(ratio).plus(freezing),
            'k' => celsius.plus(zero),
            _ => celsius,
        });
    }
    let unit = |name: &str| UNITS.iter().find(|(_, names, _)| names.contains(&name));
    let (a, b) = (unit(from)?, unit(to)?);
    if a.0 != b.0 {
        return None;
    }
    Some(value.times(amount(a.2)?).over(amount(b.2)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shown(input: &str) -> Option<String> {
        evaluate(input).map(format)
    }

    #[test]
    fn arithmetic() {
        for (input, want) in [
            ("1280*0.85", "1,088"),
            ("10/4", "2.5"),
            ("1/3", "0.3333333333"),
            ("0.1+0.2", "0.3"),
            ("2^3^2", "512"),
            ("-2^2", "-4"),
            ("(1+2)×3", "9"),
            ("（8－2）÷3", "2"),
            ("200+10%", "220"),
            ("200*10%", "20"),
            ("1,234.5+1", "1,235.5"),
            ("sqrt(144)", "12"),
            ("2*pi", "6.283185307"),
            ("12+3=", "15"),
            ("1-1", "0"),
            ("1234567.89*1", "1,234,567.89"),
            ("0.1+0.2-0.3", "0"),
            ("12345678901234567890+1", "12,345,678,901,234,567,891"),
            ("99999999.99*99.99", "9,998,999,999.0001"),
            ("1/3*3", "1"),
            ("2^0.5", "1.414213562"),
            ("round(2.5)", "3"),
        ] {
            assert_eq!(shown(input).as_deref(), Some(want), "{input}");
        }
    }

    #[test]
    fn not_an_expression() {
        for input in ["", "42", "-42", "1,234", "hello", "1/0", "12*", "1,23+1", "2026-", "foo(1)", "7zip", "3d", "(((", "."] {
            assert_eq!(evaluate(input), None, "{input}");
        }
        assert_eq!(evaluate(&"(".repeat(100_000)), None, "嵌套太深不能崩");
        assert_eq!(evaluate(&format!("{}1", "-".repeat(100_000))), None);
    }

    #[test]
    fn conversions() {
        for (input, want, unit) in [
            ("5 km to mi", "3.106855961", "mi"),
            ("5km in m", "5,000", "m"),
            ("100斤换成公斤", "50", "公斤"),
            ("100华氏度等于摄氏度", "37.77777778", "摄氏度"),
            ("-40 c to f", "-40", "f"),
            ("1 gib to mb", "1,073.741824", "mb"),
            ("12 in to cm", "30.48", "cm"),
            ("2*3 m to cm", "600", "cm"),
        ] {
            let (value, to) = convert(input).unwrap_or_else(|| panic!("{input}"));
            assert_eq!((format(value).as_str(), to.as_str()), (want, unit), "{input}");
        }
        for input in ["5 km to kg", "km to mi", "5 apples to m", "转换", "in"] {
            assert_eq!(convert(input), None, "{input}");
        }
    }

    #[test]
    fn a_lone_temperature() {
        let shown = |input, celsius| degrees(input, celsius).map(|(v, unit)| format!("{} {unit}", format(v)));
        assert_eq!(shown("77°F", true).as_deref(), Some("25 °C"));
        assert_eq!(shown("25℃", true).as_deref(), Some("77 °F"));
        assert_eq!(shown("25 摄氏度", false).as_deref(), Some("77 °F"));
        assert!(shown("5c", true).is_none() && shown("25℃ to k", true).is_none() && shown("25", true).is_none());
    }

    #[test]
    fn percentages_in_words() {
        for (input, want, unit) in [
            ("15% of 200", "30", ""), ("200 的 15%", "30", ""), ("200的百分之15", "30", ""), ("20% off 59.9", "47.92", ""), ("200打8折", "160", ""), ("199 打 85 折", "169.15", ""),
            ("30 是 80 的百分之几", "37.5", "%"), ("30 as % of 80", "37.5", "%"),
        ] {
            let (value, got) = percent(input).unwrap_or_else(|| panic!("{input}"));
            assert_eq!((format(value).as_str(), got), (want, unit), "{input}");
        }
        for input in ["我的文件", "打折", "1 是 0 的百分之几", "的", ""] {
            assert_eq!(percent(input), None, "{input}");
        }
    }

    #[test]
    fn extremes() {
        assert_eq!(format(Value::rough(1e20)), "1.000000e20");
        assert_eq!(format(Value::rough(-0.0)), "0");
        assert_eq!(format(Value::rough(-1234.5)), "-1,234.5");
        assert_eq!(shown("9^99").as_deref(), Some("2.951267e94"));
        assert_eq!(shown("0.5^200").as_deref(), Some("6.223015e-61"));
    }
}
