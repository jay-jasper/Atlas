//! 官方状态页有没有说出故障。只读公开的那一页，不带任何用户信息；窗口开着时才查。
use std::time::Duration;

use serde_json::{Value, json};
use tool::{Result, net::{body, client}};

/// 哪家、状态页在哪、只看和编程助手有关的几样。
const SITES: [(&str, &str, &[&str]); 2] = [
    ("claude", "https://status.claude.com/api/v2/summary.json", &["Claude Code", "Claude API"]),
    ("codex", "https://status.openai.com/api/v2/summary.json", &["Codex", "CLI"]),
];
/// 最严重的那一级：1 是变慢，2 是部分用不了，3 是用不了。在维护的不算故障。
fn level(page: &Value, names: &[&str]) -> u8 {
    let mine = page["components"].as_array().into_iter().flatten().filter(|one| one["name"].as_str().is_some_and(|name| names.iter().any(|start| name.starts_with(start))));
    mine.map(|one| match one["status"].as_str() {
        Some("degraded_performance") => 1,
        Some("partial_outage") => 2,
        Some("major_outage") => 3,
        _ => 0,
    }).max().unwrap_or(0)
}
/// 参数是要看哪几家。连不上的不说，不能当成有故障。
pub fn trouble(who: &[String]) -> Result<Value> {
    let all = SITES.iter().filter(|(id, ..)| who.iter().any(|one| one == id)).filter_map(|(id, link, names)| {
        let answer = client().get(*link).timeout(Duration::from_secs(10)).send().ok().filter(|answer| answer.status() == 200)?;
        let level = level(&serde_json::from_slice(&body(answer).ok()?).ok()?, names);
        (level > 0).then(|| json!({ "who": id, "level": level }))
    });
    Ok(json!(all.collect::<Vec<_>>()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_matters() {
        let page = |status: &str, other: &str| json!({ "components": [{ "name": "Claude Code", "status": status }, { "name": "Claude for Government", "status": other }] });
        let names = SITES[0].2;
        assert_eq!(level(&page("operational", "major_outage"), names), 0);
        assert_eq!(level(&page("partial_outage", "operational"), names), 2);
        assert_eq!(level(&page("under_maintenance", "operational"), names), 0);
        assert_eq!(level(&json!({ "components": [{ "name": "Codex Web", "status": "degraded_performance" }, { "name": "CLI", "status": "major_outage" }] }), SITES[1].2), 3);
        assert_eq!(level(&json!("坏的"), names), 0);
    }
}
