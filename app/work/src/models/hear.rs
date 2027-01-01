//! 把声音变成字：X-ASR 中英双语，边听边出字，带标点。一次听 0.48 秒。
//! 怎么喂、怎么解照 sherpa-onnx 的 `online-zipformer2-transducer-model.cc` 和 `online-transducer-greedy-search-decoder.cc`（Apache-2.0）重写。

use std::{collections::HashMap, path::Path};

use ort::{session::{Session, SessionInputValue}, value::{DynValue, Tensor, ValueType}};

use super::{broken, fetch, open, packs, sound::{BINS, Fbank, RATE}};
use crate::Trouble;

/// 听出来的一句，或者还会变的半句。时间是听到的第几秒。
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub from: f64,
    pub to: f64,
    pub text: String,
}
/// 会听的语言。两种是同一个模型，混着说也行。
pub const LANGUAGES: [&str; 2] = ["en-US", "zh-CN"];
/// 换成我们有的那个：`zh-Hans`、`en-GB` 都算。听出来的是简体，写着要繁体的、粤语的不算会。
pub fn known(language: &str) -> Option<&'static str> {
    let low = language.to_lowercase().replace('_', "-");
    match low.split('-').next()? {
        "en" => Some(LANGUAGES[0]),
        "zh" | "cmn" if !["hant", "tw", "hk", "mo"].iter().any(|part| low.split('-').any(|one| one == *part)) => Some(LANGUAGES[1]),
        _ => None,
    }
}
/// 语言的名字，和 Mac 上系统写的一样。
pub fn name(id: &str, chinese: bool) -> String {
    match (known(id), chinese) {
        (Some("zh-CN"), true) => "中文（中国大陆）".into(),
        (Some("zh-CN"), false) => "Chinese (China mainland)".into(),
        (Some("en-US"), true) => "英语（美国）".into(),
        (Some("en-US"), false) => "English (United States)".into(),
        _ => id.into(),
    }
}

/// 一次喂多少截、往前走多少截，模型里写着的。
const TAKE: usize = 61;
const STEP: usize = 48;
/// 出来的一格是 0.04 秒。
const TICK: f64 = 0.04;
/// 安静这么多格，就当这句说完了。再短，想一想再接着说的会被拆成两句。
const PAUSE: usize = 30;
/// 安静这么久，后面的和前面的没关系，从头听。
const APART: usize = 50;
/// 一句最多这么多格，一直不停地说也要断开。
const LONGEST: usize = 500;
/// 名字、术语更容易被选中，多给这么多分。再多就会把别的也听成它。
const LIKELY: f32 = 1.5;
const GOING: f32 = 4.0;

#[derive(Clone, Copy)]
struct Token {
    id: usize,
    /// 第几格听到的。
    at: usize,
}

pub struct Ears {
    encoder: Session,
    decoder: Session,
    joiner: Session,
    /// 给模型的名字：除了声音，别的是它自己记着的，一一对应地换。
    names: Vec<(String, String)>,
    states: Vec<DynValue>,
    tokens: Vec<String>,
    hints: Hints,
    hint: usize,
    bank: Fbank,
    frames: Vec<f32>,
    /// 前面说的两个字，和它们算出来的。
    before: [i64; 2],
    told: Vec<f32>,
    now: Vec<Token>,
    tick: usize,
    last: usize,
    shown: String,
}
impl Ears {
    /// `hints` 是会出现的人名、术语。
    pub fn open(home: &Path, hints: &[String]) -> Result<Self, Trouble> {
        let folder = fetch::place(home, &packs::SPEECH).ok_or_else(|| Trouble("gone:model".into()))?;
        // 大的那个分几个核，另外两个小得很
        let encoder = open(home, &folder.join("encoder.int8.onnx"), 4)?;
        let (decoder, joiner) = (open(home, &folder.join("decoder.onnx"), 1)?, open(home, &folder.join("joiner.int8.onnx"), 1)?);
        let tokens: Vec<String> = std::fs::read_to_string(folder.join("tokens.txt"))?.lines().filter_map(|line| Some(line.rsplit_once(' ')?.0.to_owned())).collect();
        let names = encoder.inputs().iter().skip(1).map(|one| (one.name().to_owned(), format!("new_{}", one.name()))).collect();
        let states = blank(&encoder)?;
        let hints = Hints::new(hints, &tokens);
        let mut ears = Self { encoder, decoder, joiner, names, states, tokens, hints, hint: 0, bank: Fbank::new(), frames: vec![], before: [-1, 0], told: vec![], now: vec![], tick: 0, last: 0, shown: String::new() };
        ears.told = ears.recall().map_err(broken)?;
        Ok(ears)
    }
    /// 又听到一块，每秒 16000 个。`say` 里 `true` 是定下来的一句，`false` 是还会变的半句。
    pub fn feed(&mut self, samples: &[f32], say: &mut dyn FnMut(Line, bool)) -> Result<(), Trouble> {
        self.bank.put(samples, &mut self.frames);
        while self.frames.len() >= TAKE * BINS {
            self.chunk().map_err(broken)?;
            self.frames.drain(..STEP * BINS);
            self.settle(false, say);
        }
        Ok(())
    }
    /// 说完了，把剩下的都定下来。
    pub fn finish(&mut self, say: &mut dyn FnMut(Line, bool)) -> Result<(), Trouble> {
        // 最后一个字要听到后面的安静才出得来
        self.feed(&vec![0.0; RATE as usize * 13 / 10], say)?;
        self.settle(true, say);
        Ok(())
    }
    /// 有没有还没定下来的。
    pub fn waiting(&self) -> bool {
        !self.now.is_empty()
    }

    fn chunk(&mut self) -> ort::Result<()> {
        let sound = Tensor::from_array(([1, TAKE, BINS], self.frames[..TAKE * BINS].to_vec()))?;
        let mut given: Vec<(&str, SessionInputValue)> = vec![("x", sound.into())];
        given.extend(self.names.iter().zip(&self.states).map(|((name, _), state)| (name.as_str(), state.into())));
        let mut made = self.encoder.run(given)?;
        let states = self.names.iter().filter_map(|(_, name)| made.remove(name)).collect::<Vec<_>>();
        let (shape, heard) = made["encoder_out"].try_extract_tensor::<f32>()?;
        let wide = shape[2] as usize;
        let heard: Vec<Vec<f32>> = heard.chunks_exact(wide).map(<[f32]>::to_vec).collect();
        drop(made);
        self.states = states;
        for one in heard {
            let given = ort::inputs!["encoder_out" => Tensor::from_array(([1, wide], one))?, "decoder_out" => Tensor::from_array(([1, self.told.len()], self.told.clone()))?];
            let liked = self.hints.next(self.hint);
            let best = {
                let scores = self.joiner.run(given)?;
                let (_, scores) = scores["logit"].try_extract_tensor::<f32>()?;
                let score = |id: usize| scores[id] + liked.iter().find(|one| one.0 == id).map_or(0.0, |one| one.1);
                let plain = (0..scores.len()).max_by(|a, b| scores[*a].total_cmp(&scores[*b])).unwrap_or(0);
                liked.iter().map(|one| one.0).fold(plain, |best, id| if score(id) > score(best) { id } else { best })
            };
            // 0 是“没有新的字”，1 是句子的头尾，2 起才是字
            if best > 1 {
                self.hint = self.hints.step(self.hint, best);
                self.now.push(Token { id: best, at: self.tick });
                self.last = self.tick;
                self.before = [self.before[1], best as i64];
                self.told = self.recall()?;
            } else if self.now.is_empty() && self.tick - self.last == APART && self.before != [-1, 0] {
                (self.before, self.hint) = ([-1, 0], 0);
                self.told = self.recall()?;
            }
            self.tick += 1;
        }
        Ok(())
    }
    /// 照前面两个字，接下来像是什么。
    fn recall(&mut self) -> ort::Result<Vec<f32>> {
        let made = self.decoder.run(ort::inputs!["y" => Tensor::from_array(([1, 2], self.before.to_vec()))?])?;
        Ok(made["decoder_out"].try_extract_tensor::<f32>()?.1.to_vec())
    }

    /// 能定下来的句子说出来，剩下的是半句。
    fn settle(&mut self, all: bool, say: &mut dyn FnMut(Line, bool)) {
        loop {
            // 句尾的标点要等下一句开口才出来，那时上一句已经给出去了
            let extra = self.now.iter().take_while(|one| !self.tokens[one.id].chars().any(char::is_alphanumeric)).count();
            self.now.drain(..extra);
            let Some(count) = cut(&self.now, &self.tokens, self.tick, all) else { break };
            let rest = self.now.split_off(count);
            let mut line = self.line(&self.now);
            self.now = rest;
            self.shown.clear();
            if self.now.is_empty() {
                line.text = ended(&line.text);
            }
            say(line, true);
        }
        let part = self.line(&self.now);
        if !part.text.is_empty() && part.text != self.shown {
            self.shown.clone_from(&part.text);
            say(part, false);
        }
    }
    fn line(&self, now: &[Token]) -> Line {
        // 字出来比说的时候晚 0.3 秒左右，往前让一让
        let from = now.first().map_or(0.0, |one| (one.at as f64 * TICK - 0.4).max(0.0));
        let to = now.last().map_or(0.0, |one| one.at as f64 * TICK - 0.2);
        Line { from, to: to.max(from), text: tidy(&now.iter().map(|one| self.tokens[one.id].as_str()).collect::<String>()) }
    }
}
/// 模型一开始记着的，都是 0。
fn blank(encoder: &Session) -> Result<Vec<DynValue>, Trouble> {
    let one = |kind: &ValueType| -> ort::Result<DynValue> {
        let shape: Vec<i64> = kind.tensor_shape().into_iter().flat_map(|shape| shape.iter().map(|n| (*n).max(1)).collect::<Vec<_>>()).collect();
        let count = shape.iter().product::<i64>() as usize;
        Ok(if kind.tensor_type() == Some(ort::value::TensorElementType::Int64) { Tensor::from_array((shape, vec![0i64; count]))?.into_dyn() } else { Tensor::from_array((shape, vec![0f32; count]))?.into_dyn() })
    };
    encoder.inputs().iter().skip(1).map(|input| one(input.dtype())).collect::<ort::Result<_>>().map_err(broken)
}

/// 前几个字能定下来。
fn cut(now: &[Token], tokens: &[String], tick: usize, all: bool) -> Option<usize> {
    let last = now.last()?;
    let word = |one: &Token| tokens[one.id].trim_start_matches('▁');
    for (n, one) in now.iter().enumerate() {
        let ends = match word(one) {
            "。" | "！" | "？" | "!" | "?" => true,
            // 句点也用在缩写和小数里，太短的不算
            "." => one.at - now[0].at > 15,
            _ => false,
        };
        // 后面是新的一个词，才是真的说完了
        let apart = now.get(n + 1).map_or(tick - one.at > 10, |next| tokens[next.id].starts_with('▁'));
        if ends && apart {
            return Some(n + 1);
        }
    }
    if all || tick - last.at > PAUSE {
        return Some(now.len());
    }
    if last.at - now[0].at > LONGEST {
        // 找个逗号断，没有就找停得最久的地方
        let comma = now.iter().rposition(|one| matches!(word(one), "，" | "," | "、" | "；" | ";")).filter(|n| *n > now.len() / 3).map(|n| n + 1);
        return comma.or_else(|| (now.len() / 3..now.len()).max_by_key(|n| now[*n].at - now[n - 1].at));
    }
    None
}
fn wide(c: char) -> bool {
    c > '\u{2E80}'
}
/// 拼成平常的样子：汉字中间不空格，英文的标点贴着前面的词。
fn tidy(text: &str) -> String {
    let all: Vec<char> = text.replace('▁', " ").trim().chars().collect();
    let mut out = String::with_capacity(text.len());
    for (n, c) in all.iter().enumerate() {
        if *c == ' ' {
            let (Some(before), Some(after)) = (out.chars().last(), all.get(n + 1)) else { continue };
            if before == ' ' || wide(before) && wide(*after) || ",.!?:;'%)".contains(*after) {
                continue;
            }
        }
        out.push(*c);
    }
    out
}

/// 停下来才断开的，句尾没有标点，补上。是不是问句只看很明显的，拿不准就当不是。
fn ended(text: &str) -> String {
    const ASK: [&str; 10] = ["what", "where", "when", "why", "how", "who", "which", "whose", "what's", "how's"];
    const HELP: [&str; 18] = ["is", "are", "was", "were", "do", "does", "did", "can", "could", "would", "should", "will", "have", "has", "may", "don't", "isn't", "aren't"];
    const WHO: [&str; 12] = ["you", "i", "we", "they", "he", "she", "it", "there", "this", "that", "the", "anyone"];
    let text = text.trim_end_matches(['，', ',', '、', '；', ';', '：', ':', ' ']);
    let Some(last) = text.chars().last().filter(|c| !"。！？.!?…".contains(*c)) else { return text.into() };
    if wide(last) {
        return format!("{text}{}", if "吗呢".contains(last) { '？' } else { '。' });
    }
    let low = text.to_lowercase();
    let mut words = low.split_whitespace();
    let (first, second) = (words.next().unwrap_or_default(), words.next().unwrap_or_default());
    let asks = HELP.contains(&first) && WHO.contains(&second) || first.contains("'s") && ASK.contains(&first) || ASK.contains(&first) && HELP.contains(&second);
    format!("{text}{}", if asks { '?' } else { '.' })
}

/// 太长的一句切开，字幕一条放得下。按字数分时间。空格留着，接起来还是原来那句。和 `senses/Listening.swift` 的 `pieces` 一样。
pub fn pieces(line: &Line) -> Vec<Line> {
    use unicode_segmentation::UnicodeSegmentation;
    // 一个汉字算两格
    let size = |text: &str| text.chars().map(|c| if wide(c) { 2 } else { 1 }).sum::<usize>();
    let text = line.text.trim();
    if size(text) <= 60 {
        return vec![Line { text: text.into(), ..line.clone() }];
    }
    let (mut parts, mut now): (Vec<String>, String) = (vec![], String::new());
    for piece in text.split_word_bounds() {
        let kept = now.trim_end();
        let ended = kept.ends_with(['，', '。', '！', '？', '；', '、']) || kept.len() < now.len() && kept.ends_with([',', '.', '!', '?', ';']);
        // 标点和空格跟着前面的走，不放在一条的开头
        let loose = piece.chars().all(|c| !c.is_alphanumeric());
        if !loose && (size(&now) + size(piece) > 60 || ended && size(&now) > 24) && !now.is_empty() {
            parts.push(std::mem::take(&mut now));
        }
        now.push_str(piece);
    }
    if !now.is_empty() {
        parts.push(now);
    }
    let all = parts.iter().map(|part| size(part)).sum::<usize>().max(1) as f64;
    let mut at = line.from;
    parts.into_iter().map(|text| {
        let from = at;
        at += (line.to - line.from) * size(&text) as f64 / all;
        Line { from, to: at, text }
    }).collect()
}

/// 会出现的人名、术语，照模型认的字拆开，排成一棵树：听到前一半，后一半就更容易选中。
struct Hints {
    /// 每个位置后面可以接什么、接了到哪。0 是开头。
    after: Vec<HashMap<usize, usize>>,
}
impl Hints {
    fn new(words: &[String], tokens: &[String]) -> Self {
        let ids: HashMap<&str, usize> = tokens.iter().enumerate().skip(2).map(|(id, token)| (token.as_str(), id)).collect();
        let longest = tokens.iter().map(|token| token.chars().count()).max().unwrap_or(1);
        let mut all = Self { after: vec![HashMap::new()] };
        for word in words.iter().take(100) {
            let Some(path) = split(word, &ids, longest).filter(|path| path.len() > 1) else { continue };
            let mut at = 0;
            for id in path {
                at = all.grow(at, id);
            }
        }
        all
    }
    fn next(&self, at: usize) -> Vec<(usize, f32)> {
        let going = self.after[at].keys().map(|id| (*id, GOING));
        if at == 0 { self.after[0].keys().map(|id| (*id, LIKELY)).collect() } else { going.chain(self.after[0].keys().map(|id| (*id, LIKELY))).collect() }
    }
    fn step(&self, at: usize, id: usize) -> usize {
        self.after[at].get(&id).or_else(|| self.after[0].get(&id)).copied().unwrap_or(0)
    }
    fn grow(&mut self, at: usize, id: usize) -> usize {
        let fresh = self.after.len();
        let next = *self.after[at].entry(id).or_insert(fresh);
        if next == fresh {
            self.after.push(HashMap::new());
        }
        next
    }
}
/// 每次取最长的。汉字一个一个，英文一段一段；有拆不开的就不要这个词。
fn split(word: &str, ids: &HashMap<&str, usize>, longest: usize) -> Option<Vec<usize>> {
    let mut spaced = String::new();
    for c in word.trim().chars() {
        if wide(c) { spaced.extend(['▁', c]) } else if c.is_whitespace() { spaced.push('▁') } else {
            if spaced.chars().last().is_none_or(wide) && !spaced.ends_with('▁') {
                spaced.push('▁');
            }
            spaced.push(c);
        }
    }
    let all: Vec<char> = spaced.chars().collect();
    let (mut at, mut path) = (0, vec![]);
    while at < all.len() {
        let (end, id) = (at + 1..=all.len().min(at + longest)).rev().find_map(|end| Some((end, *ids.get(all[at..end].iter().collect::<String>().as_str())?)))?;
        path.push(id);
        at = end;
    }
    Some(path)
}

#[cfg(test)]
pub mod tests {
    use std::time::Instant;

    use super::*;
    use crate::models::tests::{memory, real};

    fn words(all: &[&str]) -> (Vec<String>, impl Fn(&[(usize, usize)]) -> Vec<Token>) {
        (all.iter().map(|one| (*one).to_owned()).collect(), |all: &[(usize, usize)]| all.iter().map(|(id, at)| Token { id: *id, at: *at }).collect())
    }

    #[test]
    fn ends_a_sentence_where_it_ends() {
        let (tokens, now) = words(&["▁好", "▁。", "▁3", ".", "1", "▁that", "▁，"]);
        let long: Vec<_> = (0..30).map(|n| (0, n * 20)).collect();
        assert_eq!(cut(&now(&[(0, 0), (1, 5)]), &tokens, 8, false), None, "再等等");
        assert_eq!(cut(&now(&[(0, 0), (1, 5)]), &tokens, 16, false), Some(2));
        assert_eq!(cut(&now(&[(0, 0), (1, 5), (0, 9)]), &tokens, 10, false), Some(2));
        assert_eq!(cut(&now(&[(0, 0), (2, 20), (3, 22), (4, 24)]), &tokens, 25, false), None, "小数点不是句号");
        assert_eq!(cut(&now(&[(0, 0), (5, 20), (3, 22), (5, 24)]), &tokens, 25, false), Some(3));
        assert_eq!((cut(&now(&[(0, 0)]), &tokens, 31, false), cut(&now(&[(0, 0)]), &tokens, 1, true), cut(&[], &tokens, 99, true)), (Some(1), Some(1), None));
        assert!(cut(&now(&long), &tokens, 585, false).is_some_and(|n| n >= 10), "一直不停也断开");
        let mut long = long;
        long[20].0 = 6;
        assert_eq!(cut(&now(&long), &tokens, 585, false), Some(21), "有逗号就在逗号断");
    }

    #[test]
    fn writes_it_the_usual_way() {
        assert_eq!(tidy("▁今天▁天▁气▁不▁错▁，▁我们▁用▁Py thon▁写▁."), "今天天气不错，我们用 Py thon 写.");
        assert_eq!(tidy("▁Hello▁,▁world▁!▁It▁'s▁fine"), "Hello, world! It's fine");
        assert_eq!(["今天去", "你去吗", "好，", "好。", "Fine", "Could you help", "What a day", "Where is it", "那是 API"].map(ended), ["今天去。", "你去吗？", "好。", "好。", "Fine.", "Could you help?", "What a day.", "Where is it?", "那是 API."]);
        assert_eq!(["zh-Hans", "zh-CN", "zh", "en-GB", "zh-TW", "zh-Hant-HK", "yue", "ja-JP", ""].map(known), [Some("zh-CN"), Some("zh-CN"), Some("zh-CN"), Some("en-US"), None, None, None, None, None]);
        assert_eq!((name("zh-CN", true), name("en-US", false), name("fr-FR", true)), ("中文（中国大陆）".into(), "English (United States)".into(), "fr-FR".into()));
    }

    #[test]
    fn cuts_long_ones_for_subtitles() {
        let long = Line { from: 0.0, to: 10.0, text: "今天我们来聊一聊怎么把一个很长的句子切成几条字幕，每一条都放得下，而且接起来还是原来那句话，一个字也不少。".into() };
        let all = pieces(&long);
        assert!(all.len() > 1 && all.iter().all(|one| one.text.chars().count() <= 31), "{all:?}");
        assert_eq!(all.iter().map(|one| one.text.as_str()).collect::<String>(), long.text);
        assert!(all[0].text.ends_with('，') && all[0].from == 0.0 && (all.last().unwrap().to - 10.0).abs() < 1e-9 && all.windows(2).all(|two| two[0].to == two[1].from));
        let english = Line { text: "This is a fairly long sentence, and it should be split into several pieces, each short enough to read.".into(), ..long };
        assert_eq!(pieces(&english).iter().map(|one| one.text.as_str()).collect::<String>(), english.text);
        assert_eq!(pieces(&Line { from: 1.0, to: 2.0, text: " 短的 ".into() }), [Line { from: 1.0, to: 2.0, text: "短的".into() }]);
    }

    #[test]
    fn prefers_the_words_it_was_told() {
        let (tokens, _) = words(&["<blk>", "<sos/eos>", "▁张", "▁三", "▁Ku", "ber", "n", "K", "▁K", "▁"]);
        let hints = Hints::new(&["张三".into(), "Kubern".into(), "没有的".into(), "张".into()], &tokens);
        let ids = |at: usize| { let mut all: Vec<_> = hints.after[at].keys().copied().collect(); all.sort_unstable(); all };
        assert_eq!(ids(0), [2, 4], "拆不开的、只有一个字的不要");
        let at = hints.step(0, 4);
        assert_eq!((ids(at), hints.step(hints.step(at, 5), 6) > 0, hints.step(at, 9)), (vec![5], true, 0));
        assert!(hints.next(at).contains(&(5, GOING)) && hints.next(at).contains(&(2, LIKELY)));
    }

    /// 错了几个字：把一段改成另一段要动几下。
    fn off(a: &[String], b: &[String]) -> usize {
        let mut row: Vec<usize> = (0..=b.len()).collect();
        for (n, x) in a.iter().enumerate() {
            let mut corner = row[0];
            row[0] = n + 1;
            for (m, y) in b.iter().enumerate() {
                let next = (corner + usize::from(x != y)).min(row[m] + 1).min(row[m + 1] + 1);
                corner = std::mem::replace(&mut row[m + 1], next);
            }
        }
        row[b.len()]
    }
    /// 比的时候不算标点和大小写：汉字一个算一个，英文一个词算一个。
    fn units(text: &str) -> Vec<String> {
        let mut spaced = String::new();
        for c in text.to_lowercase().chars() {
            if wide(c) && c.is_alphanumeric() { spaced.extend([' ', c, ' ']) } else if c.is_alphanumeric() { spaced.push(c) } else if c != '\'' && c != '’' { spaced.push(' ') }
        }
        spaced.split_whitespace().map(str::to_owned).collect()
    }
    /// 用系统的声音念成文件，不出声。
    fn said(voice: &str, text: &str) -> Vec<f32> {
        said_at(voice, text, RATE)
    }
    pub fn said_at(voice: &str, text: &str, rate: u32) -> Vec<f32> {
        let file = std::env::temp_dir().join(format!("atlas-hear-{}-{rate}-{:x}.wav", std::process::id(), text.len() * 31 + voice.len()));
        let done = std::process::Command::new("/usr/bin/say").args(["-v", voice, "-o", &file.to_string_lossy(), &format!("--data-format=LEI16@{rate}"), text]).status().unwrap();
        assert!(done.success());
        let bytes = std::fs::read(&file).unwrap();
        _ = std::fs::remove_file(&file);
        let start = bytes.windows(4).position(|four| four == b"data").unwrap() + 8;
        bytes[start..].chunks_exact(2).map(|two| f32::from(i16::from_le_bytes([two[0], two[1]])) / 32768.0).collect()
    }
    fn hear(ears: &mut Ears, sound: &[f32]) -> (Vec<Line>, usize) {
        let (mut lines, mut parts) = (vec![], 0);
        let mut say = |line: Line, sure: bool| if sure { lines.push(line) } else { parts += 1 };
        // 和真的一样，一次来 0.1 秒
        sound.chunks(1600).for_each(|part| ears.feed(part, &mut say).unwrap());
        ears.finish(&mut say).unwrap();
        (lines, parts)
    }

    /// 在 Mac 上用真模型听 `say` 念的，不出声。报告在 `--nocapture` 里。
    #[test]
    #[ignore = "要先下载模型"]
    fn hears_what_was_said() {
        const CHINESE: &[&str] = &[
            "今天下午三点我们在会议室讨论下个季度的产品计划。", "请把这份文件发给财务部门，然后告诉我结果。", "昨天晚上下了一场大雨，路上的积水到现在还没有退。",
            "这个功能还在测试，可能会有一些小问题。", "你能不能帮我订一张明天去上海的火车票？", "我觉得这家餐厅的味道不错，就是价格有点贵。",
            "数据库的连接超时了，先检查一下网络再重试。", "孩子们在公园里放风筝，笑声传得很远。", "如果电池低于百分之二十，系统会自动进入省电模式。", "他从小就喜欢画画，后来成了一名建筑师。",
        ];
        const ENGLISH: &[&str] = &[
            "The meeting has been moved to three o'clock on Thursday afternoon.", "Please send me the report before the end of the day.", "We need to restart the server after installing the update.",
            "She walked along the river and watched the boats go by.", "Could you turn down the music a little bit?", "The new version fixes a memory leak in the image decoder.",
            "I have never been to Japan, but I would love to go someday.", "Make sure to save your work before closing the window.", "Our flight was delayed because of the heavy snow.", "He opened the window to let in some fresh air.",
        ];
        const MIXED: &[&str] = &["我们用 Python 写了一个小工具，可以自动整理 email。", "这个 bug 在最新的 release 里已经修好了。", "把 API 的文档发到群里，大家 review 一下。"];
        let home = real();
        let began = Instant::now();
        let mut ears = Ears::open(&home, &[]).unwrap();
        println!("打开用了 {:.2?}，内存 {:?} MB", began.elapsed(), memory());
        for (title, voices, all) in [("中文", &["Tingting", "Eddy (中文（中国大陆）)"][..], CHINESE), ("英文", &["Samantha", "Eddy (英语（美国）)"][..], ENGLISH), ("中英混着", &["Tingting"][..], MIXED)] {
            for voice in voices {
                let (mut wrong, mut count, mut seconds, mut spent) = (0, 0, 0.0, 0.0);
                for text in all {
                    let sound = said(voice, text);
                    let began = Instant::now();
                    let (lines, parts) = hear(&mut ears, &sound);
                    spent += began.elapsed().as_secs_f64();
                    seconds += sound.len() as f64 / f64::from(RATE);
                    let heard = lines.iter().map(|line| line.text.as_str()).collect::<Vec<_>>().join(" ");
                    let (a, b) = (units(text), units(&heard));
                    let bad = off(&a, &b);
                    (wrong, count) = (wrong + bad, count + a.len());
                    assert!(parts > 0, "边听边要有字：{lines:?}");
                    println!("{} {heard}", if bad == 0 { "  ".into() } else { format!("错 {bad}：{text}\n     →") });
                }
                let rate = wrong as f64 / count as f64;
                println!("== {title} {voice}：错字率 {:.1}%（{wrong}/{count}），{seconds:.0} 秒的声音用了 {spent:.1} 秒，{:.3} 倍，内存 {:?} MB", rate * 100.0, spent / seconds, memory());
                assert!(rate < if title == "中英混着" { 0.35 } else { 0.1 });
            }
        }
    }

    /// 几句连着，中间停一下：句子的时间要对得上。
    #[test]
    #[ignore = "要先下载模型"]
    fn knows_when_it_was_said() {
        let mut ears = Ears::open(&real(), &[]).unwrap();
        let (one, two) = (said("Tingting", "第一句话说完了。"), said("Samantha", "And this is the second one."));
        let quiet = vec![0.0; RATE as usize * 2];
        let sound = [&quiet[..], &one, &quiet, &two].concat();
        let (lines, _) = hear(&mut ears, &sound);
        println!("{lines:?}，第一句 2.0 到 {:.2}，第二句从 {:.2}", 2.0 + one.len() as f64 / 16e3, 4.0 + one.len() as f64 / 16e3);
        assert_eq!(lines.len(), 2);
        let second = 4.0 + one.len() as f64 / 16e3;
        assert!((lines[0].from - 2.0).abs() < 0.5 && (lines[0].to - second + 2.0).abs() < 0.6 && (lines[1].from - second).abs() < 0.5);
    }

    /// 说过会出现的名字，是不是真的更准。
    #[test]
    #[ignore = "要先下载模型"]
    fn hints_help() {
        let home = real();
        let all = [("Tingting", "明天让佟湘玉和吕秀才一起来开会。", &["佟湘玉", "吕秀才"][..]), ("Samantha", "We deployed it on Kubernetes with Grafana and Terraform.", &["Kubernetes", "Grafana", "Terraform"][..]), ("Tingting", "这个项目用的是鸿蒙系统。", &["鸿蒙"][..]), ("Tingting", "请把窗户关上，外面风很大。", &["佟湘玉", "鸿蒙", "Kubernetes"][..])];
        for (voice, text, hints) in all {
            let sound = said(voice, text);
            let join = |lines: Vec<Line>| lines.into_iter().map(|line| line.text).collect::<Vec<_>>().join(" ");
            let plain = join(hear(&mut Ears::open(&home, &[]).unwrap(), &sound).0);
            let told = join(hear(&mut Ears::open(&home, &hints.iter().map(|one| (*one).to_owned()).collect::<Vec<_>>()).unwrap(), &sound).0);
            let wrong = |heard: &str| off(&units(text), &units(heard));
            println!("{text}\n  没提示 错 {}：{plain}\n  有提示 错 {}：{told}", wrong(&plain), wrong(&told));
            assert!(wrong(&told) <= wrong(&plain));
        }
    }
}
