// 会话在忙、在等、做完了还是出错了：都从钩子送来的事件看。这里只算，不碰界面和别的应用。
import Foundation

/// 只取编号、文件夹、发生了什么、是哪个进程，和终端自己的联系地址（用来跳回去）；说了什么一个字都不留。
/// 不改变状态的通知（登录好了、插件说句话）在这里就跳过：文件是整份换掉的，写进去就把原来的状态盖没了。
let body = #"""
#!/bin/sh
# Atlas：告诉 Atlas 这个 AI 会话在忙、在等你，还是做完了。不记内容，不影响它。
D=$(/bin/cat)
g() { printf %s "$D" | /usr/bin/plutil -extract "$1" raw -o - - 2>/dev/null; }
S=$(g session_id | /usr/bin/tr -cd 'A-Za-z0-9-')
[ -n "$S" ] || exit 0
F="$(/usr/bin/dirname "$0")/events"
[ -d "$F" ] || exit 0
E=$(g hook_event_name); W=$(g cwd); N=
if [ "$E" = Notification ]; then
  N=$(g notification_type)
  case "$N" in
    permission_prompt|elicitation_dialog|elicitation_url_dialog|elicitation_complete|elicitation_response|agent_needs_input|agent_completed|quota_auto_resume_fired|quota_auto_resume_stale) ;;
    idle_prompt) case "$(/usr/bin/sed -n '2,3p' "$F/$S" 2>/dev/null | /usr/bin/tr '\n' ' ')" in Stop*|Interrupt*|*agent_completed*) exit 0 ;; esac ;;
    *) exit 0 ;;
  esac
fi
printf '%s\n%s\n%s\n%s\n%s\n%s\n%s\n%s\n' "$1" "$E" "$N" "$PPID" "$W" "${TMUX%%,*}" "$WEZTERM_UNIX_SOCKET" "$KITTY_LISTEN_ON" > "$F/.$S.$$" && /bin/mv -f "$F/.$S.$$" "$F/$S"
exit 0
"""#

/// 钩子写下的一份。后三样是 tmux、WezTerm、kitty 的联系地址，没有就是空的。
struct Note: Equatable {
    var (who, event, kind, pid, folder) = ("", "", "", Int32(0), "")
    var (tmux, wezterm, kitty) = ("", "", "")
    init?(_ text: String) {
        let lines = text.components(separatedBy: "\n")
        guard lines.count >= 5 else { return nil }
        (who, event, kind, pid, folder) = (lines[0], lines[1], lines[2], Int32(lines[3]) ?? 0, lines[4])
        if lines.count >= 8 { (tmux, wezterm, kitty) = (lines[5], lines[6], lines[7]) }
    }
}

func state(_ event: String, _ kind: String) -> String {
    switch event {
    case "PermissionRequest", "Elicitation": return "waiting"
    case "Notification":
        switch kind {
        case "permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "agent_needs_input", "quota_auto_resume_stale": return "waiting"
        case "elicitation_complete", "elicitation_response", "quota_auto_resume_fired": return "working"
        default: return "done"
        }
    case "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure": return "working"
    case "Stop": return "done"
    case "StopFailure": return "failed"
    case "Interrupt": return "stopped"
    case "SessionEnd": return "gone"
    default: return "new"
    }
}

/// 批准以后跑很久的命令，官方没有“已批准”的钩子。看它有没有新开的 shell：钩子也是 shell，但几秒就完，所以要活过 8 秒才算。
func running(_ children: [(name: String, start: Date)], since: Date, now: Date) -> Bool {
    children.contains { ["sh", "bash", "zsh", "fish"].contains($0.name) && $0.start > since && now.timeIntervalSince($0.start) > 8 }
}
/// 在忙却十分钟没消息：命令还在跑就是在忙，不然不猜。
func settle(_ state: String, quiet: TimeInterval, busy: Bool) -> String {
    if state == "waiting", busy { return "working" }
    return state == "working" && quiet > 600 && !busy ? "unsure" : state
}
/// 电脑要不要先别睡。`battery` 是用电池时还剩百分之几，插着电是空的。
func hold(_ wanted: Bool, _ states: [String], battery: Int?) -> Bool { wanted && states.contains("working") && (battery ?? 100) >= 20 }

/// Codex 0.157 起，几个会话的钩子都在一个后台服务里跑，那个服务不是会话自己。按文件夹找终端里的那个 `codex`。
enum Match: Equatable { case one(Int32), many, none }
func match(_ folder: String, _ all: [(pid: Int32, folder: String)]) -> Match {
    let same = all.filter { $0.folder == folder }
    return same.count == 1 ? .one(same[0].pid) : same.isEmpty ? .none : .many
}

/// tmux 里的一格：哪一格、在哪个会话、现在露没露着。
struct Pane: Equatable { let id, session: String; let shown: Bool }
/// 都用制表符分开，见 `Terminal.swift` 里的两条命令。
func pane(_ list: String, tty: String) -> Pane? {
    list.split(separator: "\n").map { $0.split(separator: "\t", omittingEmptySubsequences: false).map(String.init) }
        .first { $0.count == 5 && $0[0] == tty }.map { Pane(id: $0[1], session: $0[2], shown: $0[3] == "1" && $0[4] == "1") }
}
/// 连着这个会话的窗口，最近用过的那个。
func client(_ list: String, session: String) -> (tty: String, pid: Int32)? {
    let all = list.split(separator: "\n").map { $0.split(separator: "\t", omittingEmptySubsequences: false).map(String.init) }.filter { $0.count == 4 && $0[2] == session }
    return all.max { (Int($0[3]) ?? 0) < (Int($1[3]) ?? 0) }.flatMap { one in Int32(one[1]).map { (one[0], $0) } }
}

/// `2.1.335` 这样的号，从安装的位置里找。
func version(in text: String) -> String? {
    text.range(of: #"(?<![\d.])\d+\.\d+\.\d+(?![\d.])"#, options: .regularExpression).map { String(text[$0]) }
}
func older(_ a: String, _ b: String) -> Bool { a.compare(b, options: .numeric) == .orderedAscending }
