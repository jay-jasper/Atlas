//! 计算和换算。输入不像算式或换算时返回 `None`，交给普通搜索。

/// 算式的结果，例如 `1280*0.85` 得 1088。只有一个数字不算算式。
pub fn evaluate(input: &str) -> Option<f64> {
    let text: String = input.chars().filter(|c| !c.is_whitespace()).map(normalize).collect();
    let text = text.trim_end_matches('=');
    if !text.chars().any(|c| c.is_ascii_digit() || c == 'π') || number(text.trim_start_matches('-')).is_some() {
        return None;
    }
    let mut p = Parser { chars: text.chars().collect(), at: 0, depth: 0 };
    let value = p.sum()?;
    (p.at == p.chars.len() && value.is_finite()).then_some(value)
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
    fn sum(&mut self) -> Option<f64> {
        let mut left = self.product()?.0;
        loop {
            let sign = if self.eat('+') { 1.0 } else if self.eat('-') { -1.0 } else { return Some(left) };
            let (right, percent) = self.product()?;
            left += sign * if percent { left * right } else { right };
        }
    }
    /// 乘除。第二个值表示整项只是一个百分数。
    fn product(&mut self) -> Option<(f64, bool)> {
        let (mut left, mut percent) = self.power()?;
        loop {
            if self.eat('*') {
                left *= self.power()?.0;
            } else if self.eat('/') {
                left /= self.power()?.0;
            } else {
                return Some((left, percent));
            }
            percent = false;
        }
    }
    fn power(&mut self) -> Option<(f64, bool)> {
        self.depth += 1;
        if self.depth > 100 {
            return None;
        }
        let out = if self.eat('-') {
            self.power().map(|(v, p)| (-v, p))
        } else {
            let base = self.atom()?;
            if self.eat('^') {
                Some((base.powf(self.power()?.0), false))
            } else if self.eat('%') {
                Some((base / 100.0, true))
            } else {
                Some((base, false))
            }
        };
        self.depth -= 1;
        out
    }
    fn atom(&mut self) -> Option<f64> {
        if self.eat('(') {
            let v = self.sum()?;
            return self.eat(')').then_some(v);
        }
        if self.eat('π') {
            return Some(std::f64::consts::PI);
        }
        let start = self.at;
        if self.peek()?.is_ascii_alphabetic() {
            while self.peek().is_some_and(|c| c.is_ascii_alphanumeric()) {
                self.at += 1;
            }
            let name: String = self.chars[start..self.at].iter().collect();
            if !self.eat('(') {
                return (name == "pi").then_some(std::f64::consts::PI);
            }
            let v = self.sum()?;
            if !self.eat(')') {
                return None;
            }
            return Some(match name.as_str() {
                "sqrt" => v.sqrt(),
                "abs" => v.abs(),
                "round" => v.round(),
                "ln" => v.ln(),
                "log" => v.log10(),
                "sin" => v.to_radians().sin(),
                "cos" => v.to_radians().cos(),
                "tan" => v.to_radians().tan(),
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
fn number(text: &str) -> Option<f64> {
    if let Some((first, rest)) = text.split_once(',') {
        let whole = rest.split('.').next()?;
        if first.is_empty() || first.len() > 3 || !whole.split(',').all(|g| g.len() == 3) {
            return None;
        }
    }
    text.replace(',', "").parse().ok()
}

/// 给人看的结果：最多 10 位有效数字，不留多余的 0，整数加千分位。
pub fn format(value: f64) -> String {
    if value != 0.0 && !(1e-6..1e15).contains(&value.abs()) {
        return format!("{value:.6e}");
    }
    let whole = (value.abs().log10().floor() + 1.0).max(0.0) as usize;
    let text = format!("{value:.*}", 10usize.saturating_sub(whole));
    let text = if text.contains('.') { text.trim_end_matches('0').trim_end_matches('.') } else { &text };
    let (sign, text) = text.strip_prefix('-').map_or(("", text), |t| ("-", t));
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
const UNITS: &[(&str, &[&str], f64)] = &[
    ("长度", &["mm", "毫米"], 0.001),
    ("长度", &["cm", "厘米"], 0.01),
    ("长度", &["m", "米"], 1.0),
    ("长度", &["km", "公里", "千米"], 1000.0),
    ("长度", &["in", "inch", "英寸"], 0.0254),
    ("长度", &["ft", "英尺"], 0.3048),
    ("长度", &["yd", "码"], 0.9144),
    ("长度", &["mi", "mile", "英里"], 1609.344),
    ("长度", &["nmi", "海里"], 1852.0),
    ("长度", &["里"], 500.0),
    ("长度", &["尺"], 1.0 / 3.0),
    ("长度", &["寸"], 1.0 / 30.0),
    ("重量", &["mg", "毫克"], 1e-6),
    ("重量", &["g", "克"], 0.001),
    ("重量", &["kg", "千克", "公斤"], 1.0),
    ("重量", &["t", "吨"], 1000.0),
    ("重量", &["lb", "lbs", "磅"], 0.45359237),
    ("重量", &["oz", "盎司"], 0.028349523125),
    ("重量", &["斤"], 0.5),
    ("重量", &["两"], 0.05),
    ("面积", &["m2", "㎡", "平方米", "平米"], 1.0),
    ("面积", &["km2", "平方公里"], 1e6),
    ("面积", &["ha", "公顷"], 1e4),
    ("面积", &["acre", "英亩"], 4046.8564224),
    ("面积", &["ft2", "平方英尺"], 0.09290304),
    ("面积", &["亩"], 10000.0 / 15.0),
    ("体积", &["ml", "毫升"], 0.001),
    ("体积", &["l", "升"], 1.0),
    ("体积", &["m3", "立方米"], 1000.0),
    ("体积", &["gal", "加仑"], 3.785411784),
    ("体积", &["cup", "杯"], 0.2365882365),
    ("时间", &["ms", "毫秒"], 0.001),
    ("时间", &["s", "sec", "秒"], 1.0),
    ("时间", &["min", "分钟"], 60.0),
    ("时间", &["h", "hr", "小时"], 3600.0),
    ("时间", &["d", "day", "days", "天"], 86400.0),
    ("时间", &["week", "weeks", "周"], 604800.0),
    ("速度", &["m/s", "米每秒"], 1.0),
    ("速度", &["km/h", "公里每小时"], 1.0 / 3.6),
    ("速度", &["mph", "英里每小时"], 0.44704),
    ("速度", &["kn", "节"], 1852.0 / 3600.0),
    ("数据", &["b", "byte", "bytes", "字节"], 1.0),
    ("数据", &["kb"], 1e3),
    ("数据", &["mb"], 1e6),
    ("数据", &["gb"], 1e9),
    ("数据", &["tb"], 1e12),
    ("数据", &["kib"], 1024.0),
    ("数据", &["mib"], 1048576.0),
    ("数据", &["gib"], 1073741824.0),
    ("数据", &["tib"], 1099511627776.0),
];
const TEMPERATURES: &[(&[&str], char)] =
    &[(&["c", "°c", "℃", "摄氏度"], 'c'), (&["f", "°f", "℉", "华氏度"], 'f'), (&["k", "开尔文"], 'k')];
const TO: &[&str] = &["换成", "转成", "等于", "是多少", "转", "换", "to", "in", "=", "到"];

/// `5 km to mi`、`100斤换成公斤`。返回结果和目标单位。
pub fn convert(input: &str) -> Option<(f64, String)> {
    let text = input.trim().to_lowercase();
    let split = text.find(|c: char| !(c.is_ascii_digit() || " .,-+*/()".contains(c)))?;
    let (head, tail) = text.split_at(split);
    let head = head.trim();
    let amount = number(head).or_else(|| head.strip_prefix('-').and_then(number).map(|v| -v)).or_else(|| evaluate(head))?;
    TO.iter().flat_map(|w| tail.match_indices(w).map(move |(i, _)| (i, w.len()))).find_map(|(i, len)| {
        let (from, to) = (tail[..i].trim(), tail[i + len..].trim());
        Some((convert_units(amount, from, to)?, to.to_owned()))
    })
}

fn convert_units(amount: f64, from: &str, to: &str) -> Option<f64> {
    let temperature = |name: &str| TEMPERATURES.iter().find(|(names, _)| names.contains(&name)).map(|t| t.1);
    if let (Some(a), Some(b)) = (temperature(from), temperature(to)) {
        let celsius = match a {
            'f' => (amount - 32.0) / 1.8,
            'k' => amount - 273.15,
            _ => amount,
        };
        return Some(match b {
            'f' => celsius * 1.8 + 32.0,
            'k' => celsius + 273.15,
            _ => celsius,
        });
    }
    let unit = |name: &str| UNITS.iter().find(|(_, names, _)| names.contains(&name));
    let (a, b) = (unit(from)?, unit(to)?);
    (a.0 == b.0).then(|| amount * a.2 / b.2)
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
    fn extremes() {
        assert_eq!(format(1e20), "1.000000e20");
        assert_eq!(format(-0.0), "0");
        assert_eq!(format(-1234.5), "-1,234.5");
    }
}
