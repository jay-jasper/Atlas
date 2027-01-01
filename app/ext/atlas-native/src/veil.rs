//! 发给 AI 以前，把密钥、密码、邮箱换成代号；答回来再换回去。只在内存里，不存、不记日志。

use std::{
    hash::{BuildHasher, RandomState},
    sync::LazyLock,
};

use regex::{Captures, Regex};

const HEAD: &str = "HIDDEN_";
/// 有东西被换掉时，跟 AI 说一声这是什么。
const TOLD: &str = "Words like HIDDEN_KEY_1A2B3C4D or HIDDEN_EMAIL_1A2B3C4D stand for private values that were removed. Do not comment on them. Where the answer needs one, copy it exactly.";

/// 哪一种、怎么认。写了 `v` 的只换那一段，别的原样。
static KINDS: LazyLock<Vec<(&str, Regex)>> = LazyLock::new(|| {
    [
        ("KEY", r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----"),
        (
            "KEY",
            r"\b(?:sk-[A-Za-z0-9_-]{16,}|sk_live_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abeprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})",
        ),
        ("PASSWORD", r"://[^\s/:@]+:(?P<v>[^\s/@]+)@"),
        ("KEY", r"(?i)\bBearer\s+(?P<v>[A-Za-z0-9._~+/-]{16,}=*)"),
        (
            "PASSWORD",
            r#"(?i)(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|密码|口令|密钥)["'`]?\s*(?::=|[:=：]|是|为)\s*["'`]?(?P<v>[^\s"'`,;，。；、<>]{6,})"#,
        ),
        ("EMAIL", r"[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}"),
    ]
    .map(|(kind, rule)| (kind, Regex::new(rule).expect("写死的规则")))
    .into()
});

/// 像不像真的。变量名、调用、`git@` 地址不换，换了反而看不懂。
fn real(kind: &str, value: &str) -> bool {
    match kind {
        _ if value.contains(HEAD) => false,
        "PASSWORD" => value.chars().any(|c| c.is_ascii_digit()) && !value.contains(['(', '$', '{']),
        "EMAIL" => !value.starts_with("git@"),
        _ => true,
    }
}

/// 一次提问里换掉了哪些。
#[derive(Default)]
pub struct Veil {
    /// 用户要遮，中途再发出去的也要遮。
    pub on: bool,
    pairs: Vec<(String, String)>,
    /// 答到一半，结尾像半个代号的先留着。
    kept: String,
}

impl Veil {
    pub fn hide(&mut self, text: &str) -> String {
        // 同一个东西每次都是同一个代号，接着聊时 AI 才认得；重开 Atlas 就变
        static SALT: LazyLock<RandomState> = LazyLock::new(RandomState::new);
        let mut out = text.to_owned();
        for (kind, rule) in KINDS.iter() {
            let next = rule.replace_all(&out, |found: &Captures| {
                let all = found.get(0).expect("整段总在");
                let part = found.name("v").unwrap_or(all);
                if !real(kind, part.as_str()) {
                    return all.as_str().to_owned();
                }
                let code = format!("{HEAD}{kind}_{:08X}", SALT.hash_one(part.as_str()) >> 32);
                if !self.pairs.iter().any(|(one, _)| *one == code) {
                    self.pairs.push((code.clone(), part.as_str().to_owned()));
                }
                let (from, to) = (part.start() - all.start(), part.end() - all.start());
                format!("{}{code}{}", &all.as_str()[..from], &all.as_str()[to..])
            });
            out = next.into_owned();
        }
        out
    }

    /// 换掉过东西，就在给 AI 的要求后面补一句。
    pub fn told(&self, system: String) -> String {
        match (self.pairs.is_empty(), system.is_empty()) {
            (true, _) => system,
            (_, true) => TOLD.into(),
            _ => format!("{system}\n\n{TOLD}"),
        }
    }

    pub fn show(&self, text: &str) -> String {
        self.pairs.iter().fold(text.to_owned(), |text, (code, value)| text.replace(code, value))
    }

    /// 答回来的一小截。返回能给用户看的，剩下的等下一截。
    pub fn more(&mut self, piece: &str) -> String {
        if self.pairs.is_empty() {
            return piece.to_owned();
        }
        self.kept.push_str(piece);
        let halfway = |tail: &str| self.pairs.iter().any(|(code, _)| code.len() > tail.len() && code.starts_with(tail));
        let ends = self.kept.char_indices().map(|(at, _)| at);
        let cut = ends.filter(|at| self.kept.len() - at < 64).find(|at| halfway(&self.kept[*at..])).unwrap_or(self.kept.len());
        let rest = self.kept.split_off(cut);
        let ready = std::mem::replace(&mut self.kept, rest);
        self.show(&ready)
    }

    /// 答完了，留着的也给。
    pub fn rest(&mut self) -> String {
        let kept = std::mem::take(&mut self.kept);
        self.show(&kept)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_what_is_private_and_leaves_the_rest() {
        // 拼出来的，不是真的密钥
        let key = format!("sk-{}", "a1B2".repeat(6));
        for (text, secret) in [
            (format!("用 {key} 试试"), key.as_str()),
            ("postgres://admin:hunter22@db.example.com/x".into(), "hunter22"),
            ("密码是 abc12345。帮我改短".into(), "abc12345"),
            ("PASSWORD=\"p4ssw0rd!\"".into(), "p4ssw0rd!"),
            ("写给 li.lei+work@mail.example.com，说谢谢".into(), "li.lei+work@mail.example.com"),
            ("-----BEGIN RSA PRIVATE KEY-----\nabc\ndef\n-----END RSA PRIVATE KEY-----".into(), "abc\ndef"),
        ] {
            let mut veil = Veil::default();
            let hidden = veil.hide(&text);
            assert!(!hidden.contains(secret) && hidden.contains(HEAD), "{hidden}");
            assert_eq!(veil.show(&hidden), text);
            // 接着聊时整段再来一遍，代号不变，也不会套两层
            assert_eq!(veil.hide(&hidden), hidden);
            assert_eq!(Veil::default().hide(&text), hidden);
        }
        for plain in ["git clone git@github.com:a/b.git", "token = tokenizer", "password = getenv(\"X1\")", "secret: ${SECRET_1}", "怎么设置密码：先打开设置", "3 @ 5 块"] {
            assert_eq!(Veil::default().hide(plain), plain);
        }
    }

    #[test]
    fn puts_it_back_however_the_answer_is_cut() {
        let mut veil = Veil::default();
        let code = veil.hide("a.b@example.org");
        let answer = format!("发给 {code}，抄送 {code}。HIDDEN 这个词照旧");
        for size in 1..answer.chars().count() {
            let all: Vec<_> = answer.chars().collect();
            let mut out: String = all.chunks(size).map(|piece| veil.more(&piece.iter().collect::<String>())).collect();
            out.push_str(&veil.rest());
            assert_eq!(out, "发给 a.b@example.org，抄送 a.b@example.org。HIDDEN 这个词照旧");
        }
        assert_eq!(veil.told(String::new()), TOLD);
        assert_eq!(Veil::default().told("短一点".into()), "短一点");
    }
}
