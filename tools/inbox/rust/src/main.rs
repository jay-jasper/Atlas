//! 收集箱里的文件和网址：打开、在访达里显示、看还在不在。
use std::path::Path;

use serde_json::{Value, json};
use tool::{Problem, Result, given, once, open_file, open_link, reveal};

fn there(path: &str) -> Result<()> {
    if Path::new(path).exists() { Ok(()) } else { Err(Problem::new("文件不在原来的地方了", "The file isn’t where it was")) }
}
fn main() {
    once(&[
        ("open", |args| match args.first().map_or("", String::as_str) {
            path if Path::new(path).is_absolute() => {
                there(path)?;
                Ok(json!(open_file(Path::new(path))?))
            }
            link if link.starts_with("https://") || link.starts_with("http://") => open_link(link),
            _ => Err(Problem::new("这个打不开", "This can’t be opened")),
        }),
        ("reveal", |args| {
            there(args.first().map_or("", String::as_str))?;
            reveal(&args[..1])
        }),
        // 哪些文件不在了
        ("gone", |_| {
            let all: Value = serde_json::from_str(&given()?)?;
            Ok(json!(all.as_array().into_iter().flatten().filter_map(Value::as_str).filter(|path| !Path::new(path).exists()).collect::<Vec<_>>()))
        }),
    ])
}
