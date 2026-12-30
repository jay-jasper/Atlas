// 自检：agents check。喂编的钩子内容给真的脚本，看记下来的状态；别的判断也各查几条。只写临时文件夹。
import Foundation

func check() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ got: T, _ want: T, _ what: String) { if got != want { wrong.append("\(what): \(got), not \(want)") } }
    let place = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-agents-\(getpid())")
    defer { try? FileManager.default.removeItem(at: place) }
    try? FileManager.default.createDirectory(at: place.appendingPathComponent("events"), withIntermediateDirectories: true)
    let file = place.appendingPathComponent("hook.sh"), kept = place.appendingPathComponent("events/s-1")
    try? Data(body.utf8).write(to: file)
    /// 钩子收到一条，返回现在是什么状态。
    func hear(_ event: String, _ kind: String? = nil) -> String {
        var d = ["session_id": "s-1", "hook_event_name": event, "cwd": "/假的/项目", "prompt": "不该留下的话", "message": "不该留下的话"]
        d["notification_type"] = kind
        let text = String(decoding: try! JSONSerialization.data(withJSONObject: d), as: UTF8.self)
        let done = try? run("/usr/bin/env", ["TMUX=/tmp/a b,12,0", "/bin/sh", file.path, "claude"], input: text)
        same(done?.code, 0, "\(event) exit"); same((done?.out ?? "") + (done?.err ?? ""), "", "\(event) output")
        guard let text = try? String(contentsOf: kept, encoding: .utf8), let note = Note(text) else { return "none" }
        if text.contains("不该留下") { wrong.append("\(event) kept words") }
        same(note.folder, "/假的/项目", "folder"); same(note.tmux, "/tmp/a b", "tmux")
        return state(note.event, note.kind)
    }
    for (event, want) in [("SessionStart", "new"), ("UserPromptSubmit", "working"), ("PermissionRequest", "waiting"), ("PostToolUse", "working"), ("PostToolUseFailure", "working"), ("Elicitation", "waiting"), ("Stop", "done"), ("StopFailure", "failed"), ("Interrupt", "stopped"), ("SessionEnd", "gone")] { same(hear(event), want, event) }
    for (kind, want) in [("permission_prompt", "waiting"), ("elicitation_dialog", "waiting"), ("elicitation_url_dialog", "waiting"), ("elicitation_complete", "working"), ("elicitation_response", "working"), ("agent_needs_input", "waiting"), ("agent_completed", "done"), ("quota_auto_resume_fired", "working"), ("quota_auto_resume_stale", "waiting")] { same(hear("Notification", kind), want, kind) }
    // 不改状态的：原来是什么还是什么
    for kind in ["auth_success", "plugin_notification", "没见过的"] { _ = hear("PermissionRequest"); same(hear("Notification", kind), "waiting", kind) }
    // 做完一分钟后的“还闲着”不能把出错、停下盖成做完；老版本没有别的信号时才算
    for (event, want) in [("StopFailure", "failed"), ("Interrupt", "stopped"), ("Stop", "done"), ("UserPromptSubmit", "done")] { _ = hear(event); same(hear("Notification", "idle_prompt"), want, "idle after \(event)") }

    let t = Date(timeIntervalSince1970: 1000)
    func ran(_ name: String, _ start: Double, _ now: Double) -> Bool { running([(name, t + start)], since: t, now: t + now) }
    same(ran("zsh", 3, 20), true, "approved command"); same(ran("zsh", 3, 6), false, "short hook"); same(ran("zsh", -5, 60), false, "started before"); same(ran("caffeinate", 3, 60), false, "not a command")
    same(settle("waiting", quiet: 5, busy: true), "working", "running after approval"); same(settle("waiting", quiet: 9999, busy: false), "waiting", "still waiting")
    same(settle("working", quiet: 601, busy: false), "unsure", "quiet"); same(settle("working", quiet: 601, busy: true), "working", "long command")
    same(hold(true, ["done", "working"], battery: nil), true, "hold"); same(hold(true, ["working"], battery: 19), false, "low battery"); same(hold(true, ["working"], battery: 20), true, "enough battery")
    same(hold(true, ["waiting", "unsure", "done"], battery: nil), false, "not working"); same(hold(false, ["working"], battery: nil), false, "off")

    same(match("/a", [(1, "/a"), (2, "/b")]), .one(1), "codex"); same(match("/a", [(1, "/a"), (2, "/a")]), .many, "codex twice"); same(match("/c", [(1, "/a")]), .none, "codex elsewhere")
    let panes = "/dev/ttys001\t%1\twork\t1\t1\n/dev/ttys002\t%2\twork\t1\t0\n/dev/ttys003\t%3\tmy box\t1\t1\n"
    same(pane(panes, tty: "/dev/ttys002"), Pane(id: "%2", session: "work", shown: false), "pane"); same(pane(panes, tty: "/dev/ttys00"), nil, "no pane")
    let clients = "/dev/ttys010\t10\twork\t100\n/dev/ttys011\t11\twork\t200\n/dev/ttys012\t12\tother\t300\n"
    same(client(clients, session: "work")?.pid, 11, "latest client"); same(client(clients, session: "my box")?.pid, nil, "nobody attached")
    same(weztermPane([["pane_id": 4, "tty_name": "/dev/ttys001"], ["pane_id": 5, "tty_name": "/dev/ttys002"]], tty: "/dev/ttys002"), 5, "wezterm"); same(weztermPane([["pane_id": 4]], tty: ""), nil, "wezterm none")
    same(kittyWindow([["tabs": [["windows": [["id": 1, "pid": 50], ["id": 2, "pid": 60]]]]]], above: [99, 60, 1]), 2, "kitty")
    same(version(in: "/x/claude/versions/2.1.335"), "2.1.335", "version"); same(version(in: "/opt/homebrew/bin/claude"), nil, "no version"); same(older("2.1.99", "2.1.335"), true, "order"); same(older("2.1.335", "2.1.335"), false, "same")
    return wrong
}
