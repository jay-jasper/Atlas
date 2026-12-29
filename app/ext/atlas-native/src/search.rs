//! 名字匹配和排序。支持中文全拼、首字母、两样混打，不启动任何工具。
//!
//! 规矩：命中要从一个字或一个词的开头算起，拼音不能跨过字的边界；零散的字母只在好结果不够时才算；
//! 打过这几个字、选过哪一条，下次它靠前。做法参考了 Raycast、Alfred 和 Firefox 地址栏公开写出来的规则。

use std::{
    collections::HashMap,
    sync::atomic::{AtomicBool, AtomicU8, Ordering::Relaxed},
};

use nucleo_matcher::chars::normalize;
use pinyin::ToPinyin;

/// 软件名里常见的多音字，打哪个都行。生僻的读音不收：每个字的读音全算上，首字母就到处碰巧对上。
const TWO_WAYS: &str = "乐yue,le 行hang,xing 长chang,zhang 重chong,zhong 调tiao,diao 传chuan,zhuan 藏cang,zang 还hai,huan 会hui,kuai 系xi,ji 弹tan,dan \
    朝chao,zhao 曾ceng,zeng 参can,shen 率lv,shuai 降jiang,xiang 模mo,mu 觉jue,jiao 落luo,la 省sheng,xing 校xiao,jiao 着zhe,zhao 卡ka,qia 车che,ju \
    都dou,du 地di,de 得de,dei 薄bo,bao 血xue,xie 角jiao,jue 解jie,xie 种zhong,chong 盛sheng,cheng 厦sha,xia 蔚wei,yu 大da,dai 了le,liao \
    说shuo,shui 绿lv,lu 差cha,chai 数shu,shuo 背bei 便bian,pian 切qie 宿su,xiu 露lu,lou 扒ba,pa 贾jia,gu 单dan,shan 番fan,pan 柏bai,bo 泊bo,po";

/// 找得多宽。
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Care {
    /// 散着的字母和打错的总是一起列出来。
    Loose,
    Usual,
    /// 只要从词头对得上的。
    Strict,
}
static CARE: AtomicU8 = AtomicU8::new(1);
static PINYIN: AtomicBool = AtomicBool::new(true);
/// 换了 `pinyin` 以后，应用和命令要重新放进来才算数。
pub fn choose(care: Care, pinyin: bool) {
    CARE.store(care as u8, Relaxed);
    PINYIN.store(pinyin, Relaxed);
}

fn readings(c: char) -> Vec<String> {
    let known = TWO_WAYS.split_whitespace().find_map(|one| one.strip_prefix(c));
    known.map(|all| all.split(',').map(str::to_owned).collect()).or_else(|| Some(vec![c.to_pinyin()?.plain().replace('ü', "v")])).unwrap_or_default()
}

/// 名字里的一个字。汉字带读音。
struct Unit {
    c: char,
    readings: Vec<String>,
    /// 一个词从这里开始。每个汉字都算。
    start: bool,
    /// 前面是空格、符号或汉字，和 `YouTube` 中间的 T 不一样。
    apart: bool,
    /// 空格以外的符号，不打也行。
    soft: bool,
}

/// 能搜到它的一种写法。`weight` 是这种写法有多算数。
struct Name {
    text: String,
    units: Vec<Unit>,
    weight: f64,
}

/// 一条能搜到的东西。
pub struct Entry<T> {
    pub item: T,
    pub id: String,
    /// 用户自己起的别名，打全了就是要它。
    alias: String,
    names: Vec<Name>,
    /// 一样合适时先出应用。
    app: bool,
}

/// 显示的名字、应用自己的另一个名字。
pub const TITLE: f64 = 1.0;
pub const REAL: f64 = 0.97;
/// 命令在另一种语言里叫什么。
pub const OTHER: f64 = 0.85;
pub const KEYWORD: f64 = 0.75;
/// 所属工具的名字：搜得到，但排在后面。
pub const TOOL: f64 = 0.55;

impl<T> Entry<T> {
    /// 第一个是显示的名字。
    pub fn new<'a>(id: impl Into<String>, names: impl IntoIterator<Item = (&'a str, f64)>, item: T) -> Self {
        let names = names.into_iter().filter(|(n, _)| !n.trim().is_empty()).map(|(n, weight)| Name { text: n.to_owned(), units: units(n), weight }).collect();
        Entry { item, id: id.into(), alias: String::new(), names, app: false }
    }

    pub fn alias(mut self, alias: &str) -> Self {
        self.alias = fold(alias.trim());
        if !self.alias.is_empty() {
            self.names.push(Name { text: alias.trim().to_owned(), units: units(alias), weight: TITLE });
        }
        self
    }

    pub fn app(mut self) -> Self {
        self.app = true;
        self
    }
}

/// 小写，去掉重音符号。
fn fold(text: &str) -> String {
    text.chars().map(normalize).flat_map(char::to_lowercase).collect()
}

fn units(name: &str) -> Vec<Unit> {
    let chars: Vec<char> = name.chars().take(80).collect();
    let mut found = Vec::new();
    for (i, &c) in chars.iter().enumerate() {
        if c.is_whitespace() {
            continue;
        }
        let readings = readings(c);
        let before = i.checked_sub(1).map(|i| chars[i]);
        let apart = before.is_none_or(|b| !readings.is_empty() || !b.is_alphanumeric() || b.to_pinyin().is_some());
        let start = apart || before.is_some_and(|b| b.is_numeric() != c.is_numeric() || c.is_uppercase() && (!b.is_uppercase() || chars.get(i + 1).is_some_and(|n| n.is_lowercase())));
        // 不要拼音也得知道它是汉字：每个汉字都算一个词
        let readings = if PINYIN.load(Relaxed) { readings } else { vec![] };
        found.push(Unit { c: fold(&c.to_string()).chars().next().unwrap_or(c), readings, start, apart, soft: !c.is_alphanumeric() });
    }
    found
}

/// 从名字的第 `u` 个字起接着对，剩下的都对上要扣多少分。对不上是 `None`。
struct Walk<'a> {
    query: &'a [char],
    units: &'a [Unit],
    known: Vec<Option<Option<f64>>>,
}

impl Walk<'_> {
    /// 跳到紧挨着的下一个词，和跳过一整个词。
    const NEXT: f64 = 0.05;
    const SKIP: f64 = 0.25;
    /// 只打了声母。
    const SHORT: f64 = 0.01;

    fn rest(&mut self, q: usize, u: usize) -> Option<f64> {
        if q == self.query.len() {
            return Some(0.0);
        }
        if u >= self.units.len() {
            return None;
        }
        let at = q * self.units.len() + u;
        if let Some(known) = self.known[at] {
            return known;
        }
        let mut best = self.take(q, u);
        let mut try_at = |walk: &mut Self, u: usize, cost: f64| {
            if let Some(found) = walk.take(q, u).map(|c| c + cost) {
                best = Some(best.map_or(found, |b: f64| b.min(found)));
            }
        };
        let mut passed = 0;
        for next in u..self.units.len() {
            if next > u && self.units[u..next].iter().all(|x| x.soft) {
                try_at(self, next, 0.0);
            } else if self.units[next].start && !self.units[next].soft && next > u {
                // 汉字一个字就是一个词，隔过去就是跳了
                let skipped = passed > 0 || self.units[u].start;
                try_at(self, next, if skipped { Self::SKIP + 0.02 * f64::from(passed) } else { Self::NEXT });
                passed += 1;
            }
        }
        self.known[at] = Some(best);
        best
    }

    /// 就用第 `u` 个字。
    fn take(&mut self, q: usize, u: usize) -> Option<f64> {
        let left = &self.query[q..];
        let units = self.units;
        let unit = &units[u];
        let mut best = if left[0] == unit.c { self.rest(q + 1, u + 1) } else { None };
        for reading in &unit.readings {
            let same = reading.chars().zip(left).take_while(|(a, b)| a == *b).count();
            let whole = same == reading.len();
            let mut ends = vec![];
            if whole || same == left.len() {
                ends.push((same, if whole { 0.0 } else { Self::SHORT }));
            }
            if !whole && same > 0 {
                ends.push((1, Self::SHORT));
            }
            if !whole && same > 1 && reading.as_bytes()[1] == b'h' {
                ends.push((2, Self::SHORT));
            }
            for (used, cost) in ends.into_iter().filter(|e| e.0 > 0) {
                if let Some(found) = self.rest(q + used, u + 1).map(|c| c + cost) {
                    best = Some(best.map_or(found, |b| b.min(found)));
                }
            }
        }
        best
    }
}

/// 这个名字和打的字有多合适，1 是一模一样。
fn fits(query: &[char], units: &[Unit]) -> Option<f64> {
    let mut walk = Walk { query, units, known: vec![None; query.len() * units.len()] };
    let mut best: Option<f64> = None;
    let mut words = 0;
    for (u, unit) in units.iter().enumerate() {
        let cost = if u == 0 {
            walk.take(0, u)
        } else if unit.start && !unit.soft {
            words += 1;
            walk.take(0, u).map(|c| c + 0.10 + 0.01 * f64::from(words.min(4)))
        } else {
            // 从词的中间开始：字少时全是碰巧，也不能连到下一个词里去
            let run = units[u..].iter().zip(query).take_while(|(x, c)| x.c == **c && !x.apart).count();
            (query.len() >= 3 && run == query.len()).then_some(0.35)
        };
        if let Some(cost) = cost {
            best = Some(best.map_or(cost, |b| b.min(cost)));
        }
    }
    // 跳过两个词以上才对得上的，和没对上一样
    let cost = best.filter(|c| *c < 0.4)?;
    // 打的占了名字的多少：打全的在前，短的在前
    let letters: usize = units.iter().filter(|u| !u.soft).count().max(1);
    let typed = if units.iter().any(|u| !u.readings.is_empty()) { covered(query, units) } else { query.len() };
    let part = (typed as f64 / letters as f64).min(1.0);
    Some(if part >= 1.0 { 1.0 - cost } else { 0.90 + 0.04 * part - cost }.max(0.05))
}

/// 从头连着对，盖住了几个字。
fn covered(query: &[char], units: &[Unit]) -> usize {
    fn go(query: &[char], units: &[Unit]) -> usize {
        let (Some(unit), Some(&first)) = (units.first(), query.first()) else { return 0 };
        let mut used = vec![];
        if unit.c == first {
            used.push(1);
        }
        for r in &unit.readings {
            let same = r.chars().zip(query).take_while(|(a, b)| a == *b).count();
            used.extend([same, same.min(1)].into_iter().filter(|n| *n > 0));
        }
        used.sort_unstable();
        used.dedup();
        used.into_iter().map(|n| 1 + go(&query[n..], &units[1..])).max().unwrap_or(0)
    }
    go(query, units)
}

/// 字母散着也按顺序都有，例如 `msg` 和 Messages。第一个字母要在词头，不能散得太开，也不能跨到下一个词。
fn loose(query: &[char], units: &[Unit]) -> Option<f64> {
    if query.len() < 3 {
        return None;
    }
    let spans = units.iter().enumerate().filter(|(_, u)| u.start && u.c == query[0]).filter_map(|(from, _)| {
        let mut at = from;
        for c in &query[1..] {
            at += 1 + units[at + 1..].iter().take_while(|u| !u.apart).position(|u| u.c == *c)?;
        }
        Some(at + 1 - from)
    });
    let span = spans.min().filter(|span| *span <= query.len() * 2)?;
    Some(0.2 + 0.2 * query.len() as f64 / span as f64)
}

/// 打错、漏打、多打一个字母，或者两个打反了；8 个字母以上容两处。别的都没找到才用。
fn typo(query: &[char], units: &[Unit]) -> Option<f64> {
    if query.len() < 4 || !query.iter().all(char::is_ascii_alphanumeric) {
        return None;
    }
    let most = if query.len() < 8 { 1 } else { 2 };
    let hit = units.iter().enumerate().filter(|(_, u)| u.start).position(|(from, _)| {
        let letters = units[from..].iter().filter(|u| !u.soft).flat_map(|u| match u.readings.first() {
            Some(r) => r.chars().collect::<Vec<_>>(),
            None => vec![u.c],
        });
        let word: Vec<char> = letters.take(query.len() + most).collect();
        word.first() == query.first() && mistakes(query, &word) <= most
    });
    // 从头就像的在前，名字短的在前
    hit.map(|word| if word == 0 { 0.3 } else { 0.2 } - 0.001 * units.len() as f64)
}

/// `query` 要改几处，才是 `word` 开头的一段。
fn mistakes(query: &[char], word: &[char]) -> usize {
    let mut rows: Vec<Vec<usize>> = vec![(0..=word.len()).collect()];
    for (i, a) in query.iter().enumerate() {
        let mut row = vec![i + 1];
        for (j, b) in word.iter().enumerate() {
            let mut cost = (rows[i][j] + usize::from(a != b)).min(rows[i][j + 1] + 1).min(row[j] + 1);
            if i > 0 && j > 0 && *a == word[j - 1] && query[i - 1] == *b {
                cost = cost.min(rows[i - 1][j - 1] + 1);
            }
            row.push(cost);
        }
        rows.push(row);
    }
    rows[query.len()].iter().copied().min().unwrap_or(usize::MAX)
}

/// 输入法拼写时会在字母之间插空格或撇号，搜索前去掉。
pub fn clean_query(text: &str) -> String {
    let text = text.trim();
    let composing = text.contains(['\'', '’']) && text.chars().all(|c| c.is_ascii_alphabetic() || " '’".contains(c));
    if composing { text.chars().filter(char::is_ascii_alphabetic).collect() } else { text.to_owned() }
}

/// 记"打了什么"用的写法，大小写和多余的空格不算。
pub fn typed(text: &str) -> String {
    fold(&clean_query(text)).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 用过几次、最后一次是什么时候（秒）。
pub type Usage = HashMap<String, (u32, u64)>;
/// 打了什么字以后选了哪一条。
pub type Learned = HashMap<String, Usage>;

/// 过了 `half` 天减半，所以旧习惯会慢慢让位。
fn faded(&(count, last): &(u32, u64), now: u64, half: f64) -> f64 {
    f64::from(count) * 0.5f64.powf(now.saturating_sub(last) as f64 / 86_400.0 / half)
}

/// 常用程度，0 到 1。
fn habit(usage: &Usage, id: &str, now: u64) -> f64 {
    usage.get(id).map_or(0.0, |one| {
        let v = faded(one, now, 14.0);
        v / (v + 3.0)
    })
}

/// 打这几个字时选过它没有。选一次就靠前，选两三次就稳在最上面。以前打得更长时选的也算一点；
/// 以前打得更短时选的不算，多打一个字说明要的是别的。
fn learned_for(learned: &Learned, typed: &str, now: u64) -> HashMap<String, f64> {
    let mut bonus: HashMap<String, f64> = HashMap::new();
    for (text, picks) in learned.iter().filter(|(text, _)| text.starts_with(typed)) {
        let most = if text == typed { 0.5 } else { 0.2 };
        for (id, one) in picks {
            let v = faded(one, now, 28.0);
            let b = bonus.entry(id.clone()).or_default();
            *b = b.max(most * v / (v + 1.0));
        }
    }
    bonus
}

/// 找到的一条。`via` 是靠哪个写法找到的，显示的名字自己对得上就为空。
pub struct Found<'a, T> {
    pub entry: &'a Entry<T>,
    pub via: Option<&'a str>,
}

/// 合适程度为主，加上打过这几个字时选过什么，再加一点常用程度。都一样时保持原来的顺序。
pub fn rank<'a, T>(entries: impl IntoIterator<Item = &'a Entry<T>>, query: &str, usage: &Usage, learned: &Learned, now: u64, limit: usize) -> Vec<Found<'a, T>> {
    let care = [Care::Loose, Care::Usual, Care::Strict][usize::from(CARE.load(Relaxed)).min(2)];
    rank_as(care, entries, query, usage, learned, now, limit)
}

fn rank_as<'a, T>(care: Care, entries: impl IntoIterator<Item = &'a Entry<T>>, query: &str, usage: &Usage, learned: &Learned, now: u64, limit: usize) -> Vec<Found<'a, T>> {
    let typed = typed(query);
    let words: Vec<Vec<char>> = typed.split(' ').map(|w| w.chars().take(40).collect()).collect();
    let whole: Vec<char> = typed.chars().filter(|c| *c != ' ').take(60).collect();
    if whole.is_empty() {
        return vec![];
    }
    let entries: Vec<&Entry<T>> = entries.into_iter().collect();
    let picked = learned_for(learned, &typed, now);
    let score = |e: &'a Entry<T>, how: fn(&[char], &[Unit]) -> Option<f64>| {
        let best = |text: &[char]| {
            e.names.iter().enumerate().filter_map(|(i, n)| Some((how(text, &n.units)? * n.weight, i))).max_by(|a, b| a.0.total_cmp(&b.0).then(b.1.cmp(&a.1)))
        };
        let mut found = best(&whole);
        // 几个词分开找，顺序不管，可以一个在名字里、一个在关键词里
        if words.len() > 1 {
            let apart = words.iter().map(|w| best(w).map(|b| b.0)).collect::<Option<Vec<f64>>>();
            let all = apart.map(|all| all.iter().sum::<f64>() / all.len() as f64 - 0.04);
            if all.is_some_and(|all| found.is_none_or(|(one, _)| all > one)) {
                found = all.map(|all| (all, 0));
            }
        }
        let (fit, by) = found.filter(|f| care != Care::Strict || f.0 >= 0.6)?;
        let fit = if e.alias == typed { 2.0 } else { fit };
        let total = fit + picked.get(&e.id).copied().unwrap_or(0.0) + 0.10 * habit(usage, &e.id, now) + if e.app { 0.01 } else { 0.0 };
        let via = (by > 0 && e.names[by].weight > TOOL && how(&whole, &e.names[0].units).is_none()).then(|| e.names[by].text.as_str());
        Some((total, Found { entry: e, via }))
    };
    let sorted = |how| {
        let mut hits: Vec<_> = entries.iter().filter_map(|e| score(e, how)).collect();
        hits.sort_by(|a, b| b.0.total_cmp(&a.0));
        hits.into_iter().map(|h| h.1).collect::<Vec<_>>()
    };
    let mut hits = sorted(fits);
    // 好的够多，就不拿碰巧的来凑
    if care == Care::Loose || care == Care::Usual && hits.len() < 5 {
        for one in sorted(loose) {
            if !hits.iter().any(|h| std::ptr::eq(h.entry, one.entry)) {
                hits.push(one);
            }
        }
    }
    if care != Care::Strict && (hits.is_empty() || care == Care::Loose) {
        for one in sorted(typo) {
            if !hits.iter().any(|h| std::ptr::eq(h.entry, one.entry)) {
                hits.push(one);
            }
        }
    }
    hits.truncate(limit);
    hits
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
        .map(|(id, names)| Entry::new(id, names.into_iter().map(|n| (n, TITLE)), ()))
        .collect()
    }

    fn ids(query: &str, usage: &Usage) -> Vec<String> {
        rank(&entries(), query, usage, &Learned::new(), 100 * DAY, 50).iter().map(|f| f.entry.id.clone()).collect()
    }

    #[test]
    fn looks_as_widely_as_asked() {
        let all = [("messages", "Messages"), ("sage", "Mind Sage"), ("calendar", "Calendar")].map(|(id, name)| Entry::new(id, [(name, TITLE)], ()));
        let ids = |care, query| rank_as(care, &all, query, &Usage::new(), &Learned::new(), 0, 9).iter().map(|f| f.entry.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(Care::Usual, "calander"), ["calendar"]);
        assert!(ids(Care::Strict, "calander").is_empty() && ids(Care::Strict, "msg").is_empty());
        assert_eq!(ids(Care::Strict, "mes"), ["messages"]);
        assert_eq!(ids(Care::Loose, "msg")[0], "messages");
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
            ("viscode", "code"),
            ("zuobp", "left"),
            ("yinyue", "music"),
            ("chorme", "chrome"),
            ("yinyie", "music"),
            ("code visual", "code"),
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
        let list: Vec<_> = [("b", "测试 1"), ("c", "测试 2"), ("a", "测试 3")].iter().map(|(id, n)| Entry::new(*id, [(*n, TITLE)], ())).collect();
        let order: Vec<_> = rank(&list, "测试", &Usage::new(), &Learned::new(), 0, 9).iter().map(|f| f.entry.id.as_str()).collect();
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

    /// 用户截图里的那一次：打 `pu`，不相干的也出来了，应用还排在后面。
    #[test]
    fn pinyin_stays_inside_the_syllables_and_apps_come_first() {
        let list = [
            Entry::new("full", [("铺满", TITLE), ("Fill screen", OTHER)], ()),
            Entry::new("tile", [("整理本屏", TITLE), ("Arrange windows", OTHER), ("平铺", KEYWORD)], ()),
            Entry::new("side", [("并排本屏的窗口", TITLE), ("Put windows side by side", OTHER)], ()),
            Entry::new("pause", [("暂停或继续记录剪贴板", TITLE), ("Pause or resume clipboard recording", OTHER)], ()),
            Entry::new("puar", [("Puar", TITLE)], ()).app(),
            Entry::new("puremac", [("PureMac", TITLE)], ()).app(),
        ];
        let find = |query: &str, learned: &Learned| {
            let found = rank(&list, query, &Usage::new(), learned, 0, 9);
            found.iter().map(|f| (f.entry.id.clone(), f.via.map(str::to_owned))).collect::<Vec<_>>()
        };
        let ids = |found: Vec<(String, Option<String>)>| found.into_iter().map(|f| f.0).collect::<Vec<_>>();
        let found = find("pu", &Learned::new());
        assert_eq!(ids(found.clone()), ["puar", "puremac", "full", "side", "tile"]);
        assert_eq!(found[4].1.as_deref(), Some("平铺"));
        assert_eq!(found[2].1, None);
        // `ngp` 跨过了字，不算
        assert!(find("ngpu", &Learned::new()).is_empty());

        // 选过一次就靠前；多打一个字就不再算它
        let learned = Learned::from([("pu".into(), Usage::from([("full".into(), (1, 0))]))]);
        assert_eq!(ids(find("pu", &learned))[0], "full");
        assert_eq!(ids(find("pur", &learned))[0], "puremac");
        let longer = Learned::from([("pure".into(), Usage::from([("puremac".into(), (3, 0))]))]);
        assert_eq!(ids(find("pu", &longer))[0], "puremac");
    }

    #[test]
    fn an_alias_wins_and_scattered_letters_need_room() {
        let list = [
            Entry::new("shot", [("截图", TITLE), ("Screenshot", OTHER)], ()).alias("msg"),
            Entry::new("messages", [("Messages", TITLE)], ()).app(),
            Entry::new("bank", [("银行", TITLE)], ()),
            Entry::new("youtube", [("Search YouTube Videos", TITLE)], ()),
        ];
        let find = |query: &str| rank(&list, query, &Usage::new(), &Learned::new(), 0, 9).iter().map(|f| f.entry.id.clone()).collect::<Vec<_>>();
        assert_eq!(mistakes(&['a', 'c', 'b'], &['a', 'b', 'c', 'd']), 1);
        assert_eq!(find("msg"), ["shot", "messages"]);
        assert_eq!((find("yinxing"), find("yinhang")), (vec!["bank".to_owned()], vec!["bank".to_owned()])); // 多音字
        assert_eq!(find("yh"), ["bank"]);
        assert_eq!(find("utub vid"), ["youtube"]);
        assert!(find("ge").is_empty());
        // 从词中间开始的，不能连到下一个词里去
        assert!(find("chyo").is_empty());
    }

    #[test]
    fn a_long_list_is_quick() {
        let list: Vec<_> = (0..1500).map(|i| Entry::new(i.to_string(), [("暂停或继续记录剪贴板", TITLE), ("Pause or resume clipboard recording", OTHER), ("粘贴板历史", KEYWORD)], ())).collect();
        let from = std::time::Instant::now();
        for query in ["p", "pa", "zantinghuojixu", "pause resume rec", "zzzzzzzz"] {
            rank(&list, query, &Usage::new(), &Learned::new(), 0, 50);
        }
        let each = from.elapsed() / 5;
        println!("{each:?}");
        assert!(each.as_millis() < 400, "{each:?}"); // 没优化的编译；正式版快得多
    }
}
