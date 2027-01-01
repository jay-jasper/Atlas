//! 录像旁边藏着的几份，录和剪两个程序都要认得。名字和 Mac 上一样，点开头；Windows 上另外设成隐藏。

use std::{fs, path::{Path, PathBuf}};

use serde_json::{Value, json};
use tool::{Problem, Result, name_of};

fn beside(file: &Path, end: &str) -> PathBuf {
    file.with_file_name(format!(".{}.{end}", file.file_stem().unwrap_or_default().to_string_lossy()))
}
/// 光标、点击、按键。
pub fn trace_file(file: &Path) -> PathBuf {
    beside(file, "atlas.json")
}
/// 剪辑台的改动，录像本身不动。
pub fn edit_file(file: &Path) -> PathBuf {
    beside(file, "edit.json")
}
/// 两路声音都录时，录像里是合好的，分开的两份另外存，剪辑台才能各调各的。`kind` 是 `system` 或 `mic`。
pub fn voice_file(file: &Path, kind: &str) -> PathBuf {
    beside(file, &format!("{kind}.wav"))
}
/// 改名、删除都要带上，不然剪辑台认不出，按过的键也会留在盘上。
pub fn partners(file: &Path) -> Vec<PathBuf> {
    vec![trace_file(file), edit_file(file), voice_file(file, "system"), voice_file(file, "mic")]
}
/// 没有这个文件是空的；坏了就说坏了，不当成没有。
pub fn read_json(file: &Path) -> Result<Value> {
    if !file.exists() { return Ok(json!({})) }
    serde_json::from_slice(&fs::read(file)?).ok().filter(Value::is_object).ok_or_else(|| Problem::new(format!("数据已损坏：{}", name_of(file)), format!("Damaged data: {}", name_of(file))))
}
/// 改名，扩展名不变，旁边的几份一起。返回新的位置。
pub fn rename(file: &Path, name: &str) -> Result<PathBuf> {
    let name = name.trim();
    if name.is_empty() || name.starts_with('.') || name.ends_with('.') || name.chars().any(|c| "\\/:*?\"<>|".contains(c) || c.is_control()) {
        return Err(Problem::new("名称不能为空，不能以点开头或结尾，也不能包含 \\ / : * ? \" < > |", "The name can’t be empty, start or end with a period, or contain \\ / : * ? \" < > |"));
    }
    let next = file.with_file_name(format!("{name}.{}", file.extension().unwrap_or_default().to_string_lossy()));
    if next == file { return Ok(next) }
    // 只改大小写时，系统会说“已经有了”，其实就是它自己
    let same = next.to_string_lossy().to_lowercase() == file.to_string_lossy().to_lowercase();
    if !same && next.exists() { return Err(Problem::new(format!("已有名为“{name}”的录像"), format!("There’s already a recording named “{name}”"))) }
    fs::rename(file, &next)?;
    for (old, new) in partners(file).into_iter().zip(partners(&next)) {
        // 这个名字没有录像，还剩下的就是没主的，不能配给这一段
        if !same && new.exists() { tool::files::trash(&new)?; }
        if old.exists() { fs::rename(old, new)? }
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partners_follow_a_rename() {
        let room = tool::Scratch::new("rename");
        let file = room.0.join("一.mp4");
        for one in [&file, &trace_file(&file)] { fs::write(one, "{}").unwrap() }
        fs::write(room.0.join("占着.mp4"), "").unwrap();
        for bad in ["", ".x", "a/b", "a?", "占着"] { assert!(rename(&file, bad).is_err(), "{bad}") }
        let next = rename(&file, " 二 ").unwrap();
        assert!(next.ends_with("二.mp4") && next.exists() && trace_file(&next).exists() && !trace_file(&file).exists());
        fs::write(trace_file(&next), "坏").unwrap();
        assert!(read_json(&trace_file(&next)).is_err() && read_json(&edit_file(&next)).unwrap() == json!({}));
    }
}
