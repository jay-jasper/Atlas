//! 中英互译，用火狐自带翻译的模型（Mozilla，MPL-2.0）。一句一句翻，换行和空行照原样。
//! 怎么喂、怎么解照转换它的人写的 `conversion/export_bergamot.py`；切词是 SentencePiece 的 unigram，照论文自己写的。

use std::{cmp::Reverse, collections::HashMap, path::Path, rc::Rc, time::Duration};

use ort::{memory::Allocator, session::{Session, SessionInputValue}, value::{DynValue, Tensor}};
use unicode_normalization::UnicodeNormalization;
use unicode_segmentation::UnicodeSegmentation;

use super::{Shelf, broken, fetch, open, packs::{self, Pack}};
use crate::Trouble;

/// 一分钟没人翻就放掉。
static READY: Shelf<Words> = Shelf::new(Duration::from_secs(60));

/// 哪种语言。`zh` 后面没写的当简体。
fn code(language: &str) -> String {
    let low = language.to_lowercase().replace('_', "-");
    let mut parts = low.split('-');
    match parts.next().unwrap_or_default() {
        "zh" => if parts.any(|one| ["hant", "tw", "hk", "mo"].contains(&one)) { "zh-hant".into() } else { "zh-hans".into() },
        other => other.into(),
    }
}
/// 用哪一包。翻不了的代号和 Mac 一样，见 `senses/Translating.swift` 的 `blocked`。
pub fn plan(from: Option<&str>, to: &str) -> Result<&'static Pack, Trouble> {
    let from = from.filter(|from| !from.is_empty()).map(code).ok_or_else(|| Trouble("failed:translate.unknown".into()))?;
    match (from.as_str(), code(to).as_str()) {
        (a, b) if a == b => Err(Trouble("failed:translate.same".into())),
        ("zh-hans" | "zh-hant", "en") => Ok(&packs::ZH_EN),
        ("en", "zh-hans") => Ok(&packs::EN_ZH),
        // 出不来繁体：一个字一个字换的，很多词不对，不拿来充数
        _ => Err(Trouble("unsupported:translate.pair".into())),
    }
}
/// 下好了没有。
pub fn ready(home: &Path, pack: &Pack) -> bool {
    fetch::left(home, &[&packs::RUNTIME, pack]) == 0
}
/// 翻一段。`stop` 是不要了，一句翻完看一次。
pub fn translate(home: &Path, pack: &'static Pack, text: &str, stop: &dyn Fn() -> bool) -> Result<String, Trouble> {
    READY.with(pack.id, || Words::open(home, pack), |words| {
        let chinese = pack.id == packs::EN_ZH.id;
        let mut out = String::new();
        for line in text.split_inclusive('\n') {
            let inside = line.trim();
            if !inside.chars().any(char::is_alphabetic) {
                out.push_str(line);
                continue;
            }
            let start = line.len() - line.trim_start().len();
            out.push_str(&line[..start]);
            for (n, one) in sentences(inside).into_iter().enumerate() {
                if stop() {
                    return Err(Trouble("failed:stopped".into()));
                }
                let made = words.one(one)?;
                if n > 0 && !chinese {
                    out.push(' ');
                }
                out.push_str(&if chinese { wide_marks(&made) } else { made });
            }
            out.push_str(&line[start + inside.len()..]);
        }
        Ok(out)
    })
}

/// 一次最多翻这么长，再长后面的会漏。
const LONGEST: usize = 220;
/// 切成一句一句。太长的再在逗号、分号那里断开。
fn sentences(text: &str) -> Vec<&str> {
    let mut all: Vec<(usize, usize)> = vec![];
    let mut open = false;
    for (at, piece) in text.split_sentence_bound_indices() {
        match all.last_mut() {
            Some(last) if open => last.1 = at + piece.len(),
            _ => all.push((at, at + piece.len())),
        }
        open = unfinished(piece);
    }
    let mut made = vec![];
    for (from, to) in all {
        let mut rest = &text[from..to];
        while rest.chars().count() > LONGEST {
            let most = rest.char_indices().nth(LONGEST).map_or(rest.len(), |(at, _)| at);
            let breaks = |marks: &[char]| rest[..most].char_indices().rfind(|(at, c)| marks.contains(c) && *at > most / 4).map(|(at, c)| at + c.len_utf8());
            let end = breaks(&['，', '；', ',', ';', '：', ':']).or_else(|| breaks(&[' ', '、'])).unwrap_or(most);
            made.push(&rest[..end]);
            rest = &rest[end..];
        }
        made.push(rest);
    }
    made.into_iter().map(str::trim).filter(|one| !one.is_empty()).collect()
}
/// 后面带点、但没说完的：`Dr. Smith`、`e.g. this`。
fn unfinished(piece: &str) -> bool {
    const SHORT: [&str; 14] = ["mr", "mrs", "ms", "dr", "prof", "st", "vs", "e.g", "i.e", "no", "fig", "vol", "inc", "approx"];
    piece.trim_end().strip_suffix('.').and_then(|piece| piece.split_whitespace().last()).is_some_and(|word| SHORT.contains(&word.to_lowercase().trim_start_matches('(')))
}
fn han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}' | '\u{20000}'..='\u{3134F}')
}
/// 模型只会写半角的逗号、问号，挨着汉字的换成全角。
fn wide_marks(text: &str) -> String {
    let all: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let near = |n: usize| n.checked_sub(1).and_then(|n| all.get(n)).is_some_and(|c| han(*c) || "”》）)".contains(*c)) || all.get(n + 1).is_some_and(|c| han(*c));
    let mut skip = false;
    for (n, c) in all.iter().enumerate() {
        if std::mem::take(&mut skip) && *c == ' ' {
            continue;
        }
        let wide = match c { ',' => '，', '?' => '？', '!' => '！', ':' => '：', ';' => '；', '(' => '（', ')' => '）', other => *other };
        if wide != *c && near(n) {
            out.push(wide);
            skip = true;
        } else {
            out.push(*c);
        }
    }
    out
}

/// 一个方向的模型。
struct Words {
    encoder: Session,
    decoder: Session,
    pieces: Pieces,
    target: Vec<String>,
    /// 解的时候第一个给它的，是多出来的那个空位。
    pad: i64,
    /// 每一层记着多宽的一串数。
    layers: Vec<usize>,
}
impl Words {
    fn open(home: &Path, pack: &Pack) -> Result<Self, Trouble> {
        let folder = fetch::place(home, pack).ok_or_else(|| Trouble("failed:translate.download".into()))?;
        let (encoder, decoder) = (open(home, &folder.join("encoder_model.int8.onnx"), 4)?, open(home, &folder.join("decoder_model_merged.int8.onnx"), 4)?);
        let ids: HashMap<String, usize> = serde_json::from_slice(&std::fs::read(folder.join("vocab.json"))?)?;
        let pieces = Pieces::new(&std::fs::read_to_string(folder.join("source.tsv"))?, &ids);
        let named: HashMap<String, usize> = serde_json::from_slice(&std::fs::read(folder.join("target_vocab.json"))?)?;
        let pad = *named.get("<pad>").ok_or_else(|| Trouble("failed:model".into()))? as i64;
        let mut target = vec![String::new(); named.len()];
        for (piece, id) in named {
            if let Some(place) = target.get_mut(id) {
                *place = piece;
            }
        }
        let layers = decoder.inputs().iter().filter(|one| one.name().starts_with("past_key_values")).filter_map(|one| Some(*one.dtype().tensor_shape()?.last()? as usize)).collect();
        Ok(Self { encoder, decoder, pieces, target, pad, layers })
    }
    fn one(&mut self, text: &str) -> Result<String, Trouble> {
        let mut ids = self.pieces.split(&text.nfkc().collect::<String>());
        ids.push(0);
        self.run(&ids).map(|made| joined(made.iter().map(|id| self.target[*id].as_str()))).map_err(broken)
    }
    /// 每一步留最像的几条一起往下走，最后挑平均最像的。火狐里只走一条，快，但会把意思说反；这里多花几十毫秒。
    fn run(&mut self, ids: &[i64]) -> ort::Result<Vec<usize>> {
        let shape = [1, ids.len()];
        let mask = || Tensor::from_array((shape, vec![1i64; ids.len()]));
        let mut read = self.encoder.run(ort::inputs!["input_ids" => Tensor::from_array((shape, ids.to_vec()))?, "attention_mask" => mask()?])?;
        let read = read.remove("last_hidden_state").ok_or_else(|| ort::Error::new("encoder"))?;
        let (mask, cached) = (mask()?, Tensor::from_array(([1], vec![true]))?);
        let names: Vec<(String, String)> = (0..self.layers.len()).map(|n| (format!("past_key_values.{n}.decoder.key"), format!("present.{n}.decoder.key"))).collect();
        // 第一步什么都没记着，长度是 0
        let blank = self.layers.iter().map(|wide| Ok(Tensor::<f32>::new(&Allocator::default(), [1, 1, 0, *wide])?.into_dyn())).collect::<ort::Result<Vec<DynValue>>>()?;
        let mut ways = vec![Way { past: Rc::new(blank), out: vec![], score: 0.0 }];
        let mut ended: Option<Way> = None;
        // 正常不会比原文长这么多，绕进去出不来时在这里停
        for _ in 0..ids.len() * 3 + 20 {
            let mut next: Vec<(f32, usize, usize)> = vec![];
            let mut pasts = vec![];
            for (n, way) in ways.iter().enumerate() {
                let token = Tensor::from_array(([1, 1], vec![way.out.last().map_or(self.pad, |id| *id as i64)]))?;
                let mut given: Vec<(&str, SessionInputValue)> = vec![("input_ids", token.into()), ("encoder_attention_mask", (&mask).into()), ("encoder_hidden_states", (&read).into()), ("use_cache_branch", (&cached).into())];
                given.extend(names.iter().zip(way.past.iter()).map(|((name, _), one)| (name.as_str(), one.into())));
                let mut made = self.decoder.run(given)?;
                let (_, scores) = made["logits"].try_extract_tensor::<f32>()?;
                next.extend(likely(&scores[..self.pad as usize]).into_iter().filter(|(id, _)| !stuck(&way.out, *id)).map(|(id, score)| (way.score + score, n, id)));
                pasts.push(Rc::new(names.iter().filter_map(|(_, name)| made.remove(name)).collect::<Vec<_>>()));
            }
            next.sort_by(|a, b| b.0.total_cmp(&a.0));
            let mut fresh = vec![];
            for (score, n, id) in next.into_iter().take(WAYS) {
                let mut way = Way { past: pasts[n].clone(), out: ways[n].out.clone(), score };
                if id > 0 {
                    way.out.push(id);
                    fresh.push(way);
                } else if ended.as_ref().is_none_or(|best| way.mean() > best.mean()) {
                    ended = Some(way);
                }
            }
            ways = fresh;
            // 剩下的都不如已经说完的，往下只会更差
            if ways.is_empty() || ended.as_ref().is_some_and(|best| ways.iter().all(|way| way.mean() < best.mean())) {
                break;
            }
        }
        Ok(ended.or_else(|| ways.into_iter().next()).map_or(vec![], |way| way.out))
    }
}
const WAYS: usize = 4;
struct Way {
    past: Rc<Vec<DynValue>>,
    out: Vec<usize>,
    score: f32,
}
impl Way {
    /// 长的不吃亏。
    fn mean(&self) -> f32 {
        self.score / (self.out.len() + 1) as f32
    }
}
/// 最像的几个，和各自有多像（对数）。1 是“不认识”，不要。
fn likely(scores: &[f32]) -> Vec<(usize, f32)> {
    let most = scores.iter().copied().fold(f32::MIN, f32::max);
    let whole = scores.iter().map(|x| (x - most).exp()).sum::<f32>().ln() + most;
    let mut best: Vec<(usize, f32)> = vec![];
    for (id, score) in scores.iter().enumerate().filter(|(id, _)| *id != 1) {
        if best.len() < WAYS || best.last().is_some_and(|last| *score > last.1) {
            let at = best.partition_point(|one| one.1 >= *score);
            best.insert(at, (id, *score));
            best.truncate(WAYS);
        }
    }
    best.into_iter().map(|(id, score)| (id, score - whole)).collect()
}
/// 一小段来回说个不停。
fn stuck(out: &[usize], next: usize) -> bool {
    (1..=4).any(|size| {
        let count = size * 6;
        out.len() >= count && out[out.len() - size] == next && out[out.len() - count..].chunks(size).all(|part| part == &out[out.len() - size..])
    })
}
fn joined<'a>(pieces: impl Iterator<Item = &'a str>) -> String {
    let mut bytes = vec![];
    for piece in pieces {
        match piece.strip_prefix("<0x").and_then(|rest| u8::from_str_radix(rest.strip_suffix('>')?, 16).ok()) {
            Some(byte) => bytes.push(byte),
            None => bytes.extend_from_slice(piece.as_bytes()),
        }
    }
    String::from_utf8_lossy(&bytes).replace('▁', " ").trim().to_owned()
}

/// SentencePiece 的 unigram：在所有切法里挑分最高的。
struct Pieces {
    scores: HashMap<String, (i64, f32)>,
    bytes: Vec<i64>,
    longest: usize,
    least: f32,
}
impl Pieces {
    fn new(table: &str, ids: &HashMap<String, usize>) -> Self {
        let id = |piece: &str| ids.get(piece).map(|id| *id as i64);
        let scores: HashMap<String, (i64, f32)> = table.lines().filter_map(|line| line.rsplit_once('\t')).filter(|(piece, _)| !piece.starts_with("<0x") && !(piece.starts_with("__") && piece.ends_with("__")))
            .filter_map(|(piece, score)| Some((piece.to_owned(), (id(piece)?, score.parse().ok()?)))).collect();
        let bytes = (0..=255).map(|byte| id(&format!("<0x{byte:02X}>")).unwrap_or(1)).collect();
        Self { bytes, longest: scores.keys().map(|piece| piece.chars().count()).max().unwrap_or(1), least: scores.values().map(|one| one.1).fold(0.0, f32::min), scores }
    }
    fn split(&self, text: &str) -> Vec<i64> {
        let text = format!("▁{}", text.split_whitespace().collect::<Vec<_>>().join("▁"));
        let ends: Vec<usize> = text.char_indices().map(|(at, _)| at).chain([text.len()]).collect();
        // 到每个字为止最好的分，和最后一块从哪开始、是什么；没有编号的是表里没有的字
        let mut best: Vec<(f32, usize, Option<i64>)> = vec![(f32::MIN, 0, None); ends.len()];
        best[0].0 = 0.0;
        for from in 0..ends.len() - 1 {
            for to in from + 1..ends.len().min(from + self.longest + 1) {
                let known = self.scores.get(&text[ends[from]..ends[to]]);
                let (id, score) = match known {
                    Some((id, score)) => (Some(*id), *score),
                    None if to == from + 1 => (None, self.least - 10.0),
                    None => continue,
                };
                let score = best[from].0 + score;
                if score > best[to].0 {
                    best[to] = (score, from, id);
                }
            }
        }
        let (mut at, mut path) = (ends.len() - 1, vec![]);
        while at > 0 {
            let (_, from, id) = best[at];
            path.push((from, at, id));
            at = from;
        }
        path.sort_by_key(|one| Reverse(one.0));
        path.iter().rev().flat_map(|(from, to, id)| match id {
            Some(id) => vec![*id],
            // 表里没有的字按字节写，翻的时候能照抄过去
            None => text[ends[*from]..ends[*to]].bytes().map(|byte| self.bytes[usize::from(byte)]).collect(),
        }).collect()
    }
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use super::*;
    use crate::models::tests::{memory, real};

    #[test]
    fn picks_a_direction_or_says_why_not() {
        let ask = |from: Option<&str>, to: &str| plan(from, to).map(|pack| pack.id).map_err(|error| error.0);
        assert_eq!((ask(Some("zh-Hans"), "en"), ask(Some("zh-TW"), "en-US"), ask(Some("en-GB"), "zh-CN")), (Ok("firefox-zh-en"), Ok("firefox-zh-en"), Ok("firefox-en-zh")));
        assert_eq!(ask(None, "en"), Err("failed:translate.unknown".into()));
        assert_eq!((ask(Some("en-US"), "en"), ask(Some("zh"), "zh-Hans")), (Err("failed:translate.same".into()), Err("failed:translate.same".into())));
        assert_eq!((ask(Some("fr"), "en"), ask(Some("en"), "zh-Hant"), ask(Some("zh-Hans"), "zh-Hant")), (Err("unsupported:translate.pair".into()), Err("unsupported:translate.pair".into()), Err("unsupported:translate.pair".into())));
    }

    #[test]
    fn cuts_at_the_end_of_sentences() {
        assert_eq!(sentences("你好。今天去哪？ 走吧！"), ["你好。", "今天去哪？", "走吧！"]);
        assert_eq!(sentences("Dr. Smith is here. He waits, e.g. outside."), ["Dr. Smith is here.", "He waits, e.g. outside."]);
        let long = "这是很长的一句话，".repeat(60);
        let parts = sentences(&long);
        assert!(parts.len() > 2 && parts.iter().all(|one| one.chars().count() <= LONGEST && one.ends_with('，')));
        assert_eq!(parts.concat(), long);
    }

    #[test]
    fn splits_into_the_best_pieces() {
        let table = "▁he\t-3\n▁hello\t-5\nllo\t-4\n▁\t-2\n好\t-3\n你好\t-4\n你\t-3\n<0xE5>\t0\n__source__\t0";
        let ids = ["▁he", "▁hello", "llo", "▁", "好", "你好", "你", "<0xE5>", "<0x98>", "<0xBF>"].iter().enumerate().map(|(id, piece)| ((*piece).to_owned(), id + 10)).collect();
        let all = Pieces::new(table, &ids);
        assert_eq!(all.split("hello  你好"), [11, 13, 15]);
        assert_eq!(all.split("嘿"), [13, 17, 18, 19], "没见过的字按字节写");
        assert_eq!(joined(["▁he", "llo", "▁", "<0xE5>", "<0x98>", "<0xBF>"].into_iter()), "hello 嘿");
    }

    #[test]
    fn tidies_what_came_out() {
        assert_eq!(wide_marks("你好, 世界!真的吗?Hello, world! (见下文)"), "你好，世界！真的吗？Hello, world! （见下文）");
        assert_eq!(wide_marks("在 10:30 开始"), "在 10:30 开始");
        assert!(stuck(&[1, 2].repeat(6), 1) && !stuck(&[1, 2].repeat(5), 1) && !stuck(&(0..30).collect::<Vec<_>>(), 30));
    }

    /// 在 Mac 上用真模型翻二十句，译文打印出来给人看。
    #[test]
    #[ignore = "要先下载模型"]
    fn translates_for_real() {
        const ALL: [(&str, &str, &[&str]); 2] = [
            ("zh-Hans", "en", &["明天早上九点在公司门口集合，别迟到。", "这家店的牛肉面很好吃，就是要排队。", "麻烦你帮我看一下这份合同有没有问题。", "他一边听音乐一边做饭，心情很好。", "因为下雨，周末的爬山活动取消了。",
                "这个接口返回的数据格式不对，缺少 id 字段。", "内存占用一直在涨，怀疑有地方没有释放。", "先把主分支合并进来，再解决冲突。", "打开“设置 › 隐私”，允许应用使用麦克风。", "下载到一半断了，下次会从断的地方接着下。"]),
            ("en", "zh-Hans", &["Could you pick up some milk on your way home?", "The train was so crowded that I had to stand the whole way.", "I'm sorry for the late reply; I was on vacation last week.", "It looks like it's going to rain, so take an umbrella.", "She has been learning to play the piano since she was five.",
                "The function returns null if the file does not exist.", "Restart the service after you change the configuration.", "This commit fixes a race condition in the download queue.", "Click the icon in the menu bar to open the settings window.", "The model runs locally, so your data never leaves this computer."]),
        ];
        let home = real();
        for (from, to, texts) in ALL {
            let pack = plan(Some(from), to).unwrap();
            let began = Instant::now();
            translate(&home, pack, texts[0], &|| false).unwrap();
            println!("== {from} → {to}：打开并翻第一句 {:.2?}，{} MB", began.elapsed(), pack.size() / 1_000_000);
            let began = Instant::now();
            for text in texts {
                println!("  {text}\n    {}", translate(&home, pack, text, &|| false).unwrap());
            }
            println!("  平均一句 {:.0?}，内存 {:?} MB", began.elapsed() / texts.len() as u32, memory());
        }
        let text = "  第一段。\n\n- 123\n第二段，有两句。这是第二句。\n";
        let made = translate(&home, plan(Some("zh"), "en").unwrap(), text, &|| false).unwrap();
        println!("{made:?}");
        assert!(made.starts_with("  ") && made.contains("\n\n- 123\n") && made.ends_with('\n') && made.lines().count() == 4);
        assert!(translate(&home, plan(Some("zh"), "en").unwrap(), text, &|| true).is_err());
    }
}
