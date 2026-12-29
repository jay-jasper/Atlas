//! 环境变量和 PATH。Mac 上写进终端的启动文件，Windows 上写进当前用户的注册表。

#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(not(windows), path = "unix.rs")]
mod place;

use serde_json::{Value, json};
use tool::{Problem, Result, given, once};

/// 一次改一件。
enum Change {
    Set(String, String),
    Unset(String),
    Revert(String),
    Front(String),
    Back(String),
    Drop(String),
    Keep(String),
}
fn change(input: &Value) -> Result<Change> {
    let text = |key: &str| input[key].as_str().map(str::to_owned);
    if let (Some(name), Some(value)) = (input["set"]["name"].as_str(), input["set"]["value"].as_str()) {
        let good = name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        if !good {
            return Err(Problem::new("名字只能用字母、数字和下划线，不能用数字开头", "Names use letters, digits and underscores, and can’t start with a digit"));
        }
        if name == "PATH" || cfg!(windows) && name.eq_ignore_ascii_case("PATH") {
            return Err(Problem::new("PATH 要一条一条改", "Edit PATH one folder at a time"));
        }
        if value.contains('\0') {
            return Err(Problem::new("值里有不能用的字符", "The value contains a character that can’t be used"));
        }
        return Ok(Change::Set(name.into(), value.into()));
    }
    let one = [("unset", Change::Unset as fn(String) -> Change), ("revert", Change::Revert), ("front", Change::Front), ("back", Change::Back), ("drop", Change::Drop), ("keep", Change::Keep)];
    let Some(change) = one.iter().find_map(|(key, make)| Some(make(text(key)?))) else { return Err(Problem::new("没有给内容", "Nothing to change")) };
    Ok(match change {
        Change::Front(dir) => Change::Front(place::folder(&dir)?),
        Change::Back(dir) => Change::Back(place::folder(&dir)?),
        other => other,
    })
}
fn main() {
    once(&[
        ("read", |_| place::read()),
        ("edit", |_| {
            place::edit(change(&serde_json::from_str(&given()?)?)?)?;
            Ok(json!(true))
        }),
    ])
}
