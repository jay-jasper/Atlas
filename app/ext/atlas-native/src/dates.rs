//! 日子怎么算：`明天 + 45 天`、`2027-01-01 - 今天`、`3 周后`。只管日期，不管几点。

/// 从 1970-01-01 起第几天。
type Day = i64;

#[derive(Debug, PartialEq)]
pub enum Answer {
    Date(Day),
    /// 两个日子差几天。
    Days(i64),
}

/// 公历和天数互换，见 Howard Hinnant 的 `days_from_civil`（公有领域）。
pub fn day_of(y: i64, m: i64, d: i64) -> Option<Day> {
    if !(1..=9999).contains(&y) || !(1..=12).contains(&m) || d < 1 || d > month_days(y, m) {
        return None;
    }
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    Some(era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468)
}
pub fn date_of(day: Day) -> (i64, i64, i64) {
    let z = day + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}
fn month_days(y: i64, m: i64) -> i64 {
    match m {
        2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

const NAMED: &[(&str, i64)] = &[
    ("大后天", 3), ("后天", 2), ("明天", 1), ("今天", 0), ("昨天", -1), ("前天", -2),
    ("tomorrow", 1), ("today", 0), ("yesterday", -1),
];
/// 名字和换算：几天，或者几个月。
const SPANS: &[(&str, i64, i64)] = &[
    ("个星期", 7, 0), ("星期", 7, 0), ("周", 7, 0), ("weeks", 7, 0), ("week", 7, 0),
    ("个月", 0, 1), ("月", 0, 1), ("months", 0, 1), ("month", 0, 1),
    ("年", 0, 12), ("years", 0, 12), ("year", 0, 12),
    ("天", 1, 0), ("日", 1, 0), ("days", 1, 0), ("day", 1, 0),
];

struct Reader<'a> {
    rest: &'a str,
    today: Day,
}
impl Reader<'_> {
    fn eat(&mut self, word: &str) -> bool {
        self.rest = self.rest.trim_start();
        let Some(rest) = self.rest.strip_prefix(word) else { return false };
        self.rest = rest;
        true
    }
    fn number(&mut self) -> Option<i64> {
        self.rest = self.rest.trim_start();
        let end = self.rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(self.rest.len());
        let (number, rest) = self.rest.split_at(end);
        self.rest = rest;
        number.parse().ok().filter(|n| *n < 1_000_000)
    }
    fn trying<T>(&mut self, f: impl FnOnce(&mut Self) -> Option<T>) -> Option<T> {
        let before = self.rest;
        let got = f(self);
        if got.is_none() {
            self.rest = before;
        }
        got
    }
    fn date(&mut self) -> Option<Day> {
        if let Some((_, away)) = NAMED.iter().find(|(name, _)| self.eat(name)) {
            return Some(self.today + away);
        }
        self.trying(|r| {
            let first = r.number()?;
            if r.eat("月") {
                let day = r.number()?;
                return (r.eat("日") || r.eat("号")).then(|| day_of(date_of(r.today).0, first, day)).flatten();
            }
            if first < 1000 {
                return None;
            }
            let mark = ["-", "/", "年"].into_iter().find(|m| r.rest.starts_with(m))?;
            r.eat(mark);
            let month = r.number()?;
            if !r.eat(if mark == "年" { "月" } else { mark }) {
                return None;
            }
            let day = r.number()?;
            if mark == "年" && !r.eat("日") {
                return None;
            }
            day_of(first, month, day)
        })
    }
    /// 几天、几个月。返回天数和月数。
    fn span(&mut self) -> Option<(i64, i64)> {
        self.trying(|r| {
            let count = r.number()?;
            let (_, days, months) = SPANS.iter().find(|(name, ..)| r.eat(name))?;
            Some((count * days, count * months))
        })
    }
    fn done(&self) -> bool {
        self.rest.trim().is_empty()
    }
}
/// 1 月 31 日加一个月是 2 月最后一天。
fn shift(day: Day, days: i64, months: i64) -> Option<Day> {
    let (y, m, d) = date_of(day);
    let all = y * 12 + m - 1 + months;
    let (y, m) = (all.div_euclid(12), all.rem_euclid(12) + 1);
    Some(day_of(y, m, if months == 0 { d } else { d.min(month_days(y, m)) })? + days)
}

/// `today` 是 `2026-12-25` 这样的。
pub fn answer(input: &str, today: &str) -> Option<Answer> {
    let today = Reader { rest: today, today: 0 }.date()?;
    let text = input.trim().to_lowercase().replace('－', "-").replace('＋', "+");
    let mut r = Reader { rest: &text, today };
    // 离某天还有多久
    for start in ["距离", "离", "days until", "days till", "until"] {
        if r.eat(start) {
            let to = r.date()?;
            let _ = r.eat("还有") && (r.eat("多少天") || r.eat("几天"));
            return r.done().then_some(Answer::Days(to - today));
        }
    }
    // 三周后
    let away = r.trying(|r| {
        let (days, months) = r.span()?;
        let later = ["以后", "之后", "后", "from now", "from today", "later"].iter().any(|w| r.eat(w));
        let sign = if later { 1 } else if ["以前", "之前", "前", "ago"].iter().any(|w| r.eat(w)) { -1 } else { return None };
        r.done().then(|| shift(today, sign * days, sign * months)).flatten()
    });
    if let Some(day) = away {
        return Some(Answer::Date(day));
    }
    let mut day = r.date()?;
    loop {
        if r.done() {
            return Some(Answer::Date(day));
        }
        if r.eat("到") || r.eat("to ") {
            let to = r.date()?;
            let _ = r.eat("有") && (r.eat("多少天") || r.eat("几天"));
            return r.done().then_some(Answer::Days(to - day));
        }
        let sign = if r.eat("+") || r.eat("加") { 1 } else if r.eat("-") || r.eat("减") { -1 } else { return None };
        if sign < 0
            && let Some(other) = r.date()
        {
            return r.done().then_some(Answer::Days(day - other));
        }
        let (days, months) = r.span()?;
        day = shift(day, sign * days, sign * months)?;
    }
}

/// 给人看的和复制的。
pub fn shown(answer: &Answer, chinese: bool) -> (String, String) {
    match *answer {
        Answer::Days(days) if chinese => (format!("{days} 天"), days.to_string()),
        Answer::Days(days) => (format!("{days} {}", if days.abs() == 1 { "day" } else { "days" }), days.to_string()),
        Answer::Date(day) => {
            let (y, m, d) = date_of(day);
            let week = (day + 4).rem_euclid(7) as usize;
            let text = if chinese {
                format!("{y}年{m}月{d}日 星期{}", ["日", "一", "二", "三", "四", "五", "六"][week])
            } else {
                let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
                format!("{}, {} {d}, {y}", ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][week], months[m as usize - 1])
            };
            (text, format!("{y:04}-{m:02}-{d:02}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        for (input, want) in [
            ("明天 + 45 天", "2027-02-09"), ("今天+3周", "2027-01-15"), ("2026-01-31 + 1 个月", "2026-02-28"), ("2024-02-29 + 1年", "2025-02-28"), ("today - 2 months", "2026-10-25"),
            ("3 周后", "2027-01-15"), ("10 days ago", "2026-12-15"), ("今天 + 1个月 - 1天", "2027-01-24"), ("3月5日", "2026-03-05"), ("2026年3月5日加10天", "2026-03-15"),
            ("距离 2027-01-01 还有几天", "7"), ("2027-01-01 - today", "7"), ("今天到2027年1月1日", "7"), ("days until 2027-12-25", "365"), ("2026-12-25", "2026-12-25"),
        ] {
            let got = answer(input, "2026-12-25").unwrap_or_else(|| panic!("{input}"));
            assert_eq!(shown(&got, true).1, want, "{input}");
        }
        for input in ["", "今天吃什么", "2026-13-01", "2026-02-30", "天", "3 周", "5-3", "2026-2025", "明天 +", "9999-12-31 + 1 天天"] {
            assert_eq!(answer(input, "2026-12-25"), None, "{input}");
        }
    }

    #[test]
    fn both_ways_and_week_days() {
        for day in (-800_000..800_000).step_by(997) {
            let (y, m, d) = date_of(day);
            if (1..=9999).contains(&y) {
                assert_eq!(day_of(y, m, d), Some(day));
            }
        }
        assert_eq!(shown(&Answer::Date(0), false).0, "Thursday, Jan 1, 1970");
        assert_eq!(shown(&answer("今天", "2026-12-25").unwrap(), true).0, "2026年12月25日 星期五");
    }
}
