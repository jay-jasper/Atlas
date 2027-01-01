//! 工具能运行的命令，一条一条写死在清单的 `runs` 里，工具只能填空。不经过 shell，填什么都夹带不了别的命令。

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::manifest::Manifest;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Run {
    /// 命令的名字，或者完整的位置。
    pub program: String,
    #[serde(default)]
    pub args: Vec<Arg>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Arg {
    Fixed(String),
    Blank(Blank),
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Blank {
    /// 工具填的那一项叫什么。
    pub name: String,
    /// 填的要整个对得上这个正则。
    pub like: String,
    /// 能填好几个，各算一个参数。
    #[serde(default)]
    pub many: bool,
}

/// 什么都能干的：放行它们，等于没有限制。要用就申请 `shell.script`。
const ANYTHING: &[&str] = &[
    "sh", "bash", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "env", "sudo", "su", "doas", "xargs", "find", "eval", "nohup", "time", "osascript", "python", "perl", "ruby", "node", "deno", "bun", "php", "lua", "swift", "awk", "expect",
    "cmd", "powershell", "pwsh", "wscript", "cscript", "mshta", "rundll32", "ssh", "open", "launchctl", "at", "crontab",
];
/// `shell:` 后面能写哪些。只写名字，不写位置。清单里的程序可以是 `~/` 开头的。
pub fn may_run(name: &str) -> bool {
    let plain = !name.is_empty() && name.len() <= 60 && !name.starts_with(['-', '.']) && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.+".contains(c));
    // `python3.12` 也是 `python`
    let stem = name.trim_end_matches(".exe").trim_end_matches(|c: char| c.is_ascii_digit() || c == '.').to_ascii_lowercase();
    plain && !ANYTHING.contains(&stem.as_str())
}

impl Run {
    pub fn name(&self) -> &str {
        self.program.rsplit(['/', '\\']).next().unwrap_or_default()
    }
    pub fn is_fine(&self) -> bool {
        // `/opt/…` 在 Windows 上不算完整路径，但清单两边共用，写了不算错
        let place = self.program == self.name() || self.program.starts_with('/') || self.program.starts_with("~/") || std::path::Path::new(&self.program).is_absolute() || self.program.contains(":\\");
        place && may_run(self.name()) && self.args.iter().all(|arg| match arg {
            Arg::Fixed(_) => true,
            Arg::Blank(blank) => !blank.name.is_empty() && Regex::new(&blank.like).is_ok(),
        })
    }
}

/// 照清单填好，写进 `data` 的 `program` 和 `args`，返回要哪项权限。工具自己写的这两样不算数。
/// `only_ask` 是只问装没装，空着也行。
pub fn fill(manifest: &Manifest, data: &mut Value, only_ask: bool) -> Result<String, String> {
    let name = data["run"].as_str().unwrap_or_default().to_owned();
    let run = manifest.runs.get(&name).ok_or_else(|| format!("denied:runs {name}"))?;
    let mut args: Vec<&str> = vec![];
    for arg in &run.args {
        match arg {
            Arg::Fixed(text) => args.push(text),
            Arg::Blank(blank) => {
                let given = &data["values"][&blank.name];
                let all: Vec<&str> = if blank.many { given.as_array().into_iter().flatten().filter_map(Value::as_str).collect() } else { given.as_str().into_iter().collect() };
                let like = Regex::new(&format!("^(?:{})$", blank.like)).map_err(|error| error.to_string())?;
                // 开头是 `-` 的会被当成选项
                if !only_ask && (all.is_empty() || all.iter().any(|one| one.starts_with('-') || one.contains('\0') || !like.is_match(one))) {
                    return Err(format!("denied:runs {name} {}", blank.name));
                }
                args.extend(all);
            }
        }
    }
    (data["program"], data["args"]) = (json!(super::scopes::full(&run.program)), json!(args));
    Ok(format!("shell:{}", run.name()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::manifest::{parse, tests::sample};

    #[test]
    fn shells_and_languages_are_not_commands() {
        for name in ["brew", "git", "nvidia-smi", "g++", "mas"] {
            assert!(may_run(name), "{name}");
        }
        for name in ["", "sh", "ZSH", "python3", "python3.12", "node", "osascript", "/bin/ls", "-x", "a b", "cmd.exe"] {
            assert!(!may_run(name), "{name}");
        }
    }

    #[test]
    fn a_tool_can_only_fill_the_blanks() {
        let mut all = sample();
        all["runs"] = json!({
            "up": { "program": "brew", "args": ["upgrade", { "name": "app", "like": "[a-z0-9@.+-]{1,60}" }] },
            "rm": { "program": "/opt/homebrew/bin/brew", "args": [{ "name": "apps", "like": "[a-z]+", "many": true }] },
        });
        assert!(parse(&all.to_string()).is_err(), "没写权限");
        all["permissions"]["shell:brew"] = json!("更新应用");
        let manifest = parse(&all.to_string()).unwrap();
        let ask = |mut data: Value| fill(&manifest, &mut data, false).map(|permission| (permission, data["program"].take(), data["args"].take()));
        assert_eq!(ask(json!({ "run": "up", "values": { "app": "firefox" }, "program": "rm", "args": ["-rf"] })).unwrap(), ("shell:brew".into(), json!("brew"), json!(["upgrade", "firefox"])));
        assert_eq!(ask(json!({ "run": "rm", "values": { "apps": ["a", "b"] } })).unwrap().2, json!(["a", "b"]));
        for app in ["--force", "a b", "a;b", "a\nb", ""] {
            assert!(ask(json!({ "run": "up", "values": { "app": app } })).is_err(), "{app}");
        }
        assert!(ask(json!({ "run": "up" })).is_err(), "空着会变成更新全部");
        assert!(fill(&manifest, &mut json!({ "run": "up" }), true).is_ok());
        assert!(ask(json!({ "run": "no", "values": {} })).is_err());
        all["runs"]["up"]["program"] = json!("sh");
        all["permissions"]["shell:sh"] = json!("x");
        assert!(parse(&all.to_string()).is_err());
    }
}
