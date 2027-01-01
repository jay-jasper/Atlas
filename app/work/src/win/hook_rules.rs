//! AI 会话的钩子收到一条以后记什么。和 `agents.rs` 里 Mac 的那段脚本一样，改一边要改另一边。
// `atlas-work` 只在测试里用
#![allow(dead_code)]

use std::{fs, io, path::Path};

use serde_json::Value;

const KINDS: [&str; 9] = [
    "permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "elicitation_complete", "elicitation_response",
    "agent_needs_input", "agent_completed", "quota_auto_resume_fired", "quota_auto_resume_stale",
];

/// 要记的编号和内容；不改变状态的答空的。`old` 是这个会话上次记的。说了什么一个字都不留。
pub fn heard(said: &Value, who: &str, pid: u32, old: impl Fn(&str) -> String) -> Option<(String, String)> {
    let word = |key: &str| said[key].as_str().unwrap_or_default().replace(['\r', '\n'], " ");
    let (id, event) = (word("session_id"), word("hook_event_name"));
    if id.is_empty() || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
        return None;
    }
    let mut kind = String::new();
    if event == "Notification" {
        kind = word("notification_type");
        if kind == "idle_prompt" {
            let old = old(&id);
            let (event, kind) = { let mut lines = old.lines().skip(1); (lines.next().unwrap_or_default(), lines.next().unwrap_or_default()) };
            if event.starts_with("Stop") || event.starts_with("Interrupt") || kind == "agent_completed" {
                return None;
            }
        } else if !KINDS.contains(&&*kind) {
            return None;
        }
    }
    // 后三行是 tmux、WezTerm、kitty 的联系地址，Windows 上用不着
    Some((id, format!("{who}\n{event}\n{kind}\n{pid}\n{}\n\n\n\n", word("cwd"))))
}
/// 先写到旁边再换上去，看的那边不会读到一半。
pub fn keep(events: &Path, id: &str, text: &str) -> io::Result<()> {
    let draft = events.join(format!(".{id}.{}", std::process::id()));
    fs::write(&draft, text)?;
    fs::rename(&draft, events.join(id)).inspect_err(|_| _ = fs::remove_file(&draft))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn keeps_the_state_and_nothing_else() {
        let hear = |event: &str, kind: &str, old: &str| heard(&json!({ "session_id": "s-1", "hook_event_name": event, "notification_type": kind, "cwd": r"C:\项目", "prompt": "不该留下的话" }), "claude", 7, |_| old.into()).map(|(_, text)| text);
        assert_eq!(hear("PermissionRequest", "", "").unwrap(), "claude\nPermissionRequest\n\n7\nC:\\项目\n\n\n\n");
        assert!(hear("Notification", "auth_success", "").is_none() && hear("Notification", "agent_needs_input", "").is_some());
        for (event, kept) in [("StopFailure", false), ("Interrupt", false), ("Stop", false), ("UserPromptSubmit", true)] {
            assert_eq!(hear("Notification", "idle_prompt", &format!("claude\n{event}\n\n7\n")).is_some(), kept, "{event}");
        }
        for id in ["", "../x", "a b"] {
            assert!(heard(&json!({ "session_id": id, "hook_event_name": "Stop" }), "claude", 7, |_| String::new()).is_none());
        }
    }
}
