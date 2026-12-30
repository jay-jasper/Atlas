import AppKit

if CommandLine.arguments.dropFirst().first == "look" {
    // 边量边报，不等最慢的那个
    DispatchQueue.concurrentPerform(iterations: rules.count) { n in
        let rule = rules[n]
        let urls = rule.paths.flatMap(full)
        guard !urls.isEmpty else { return }
        let sizes = urls.map(weigh)
        var one: [String: Any] = ["id": rule.id, "name": say(rule.zh, rule.en), "what": say(rule.zhWhat, rule.enWhat), "look": rule.look, "ask": rule.ask, "paths": rule.paths, "missed": sizes.filter { $0 == nil }.count, "size": sizes.compactMap { $0 }.reduce(0, +)]
        if let busy = user(rule) { one["busy"] = busy }
        tell(["rule": one])
    }
    tell(["done": true])
    exit(0)
}
if CommandLine.arguments.dropFirst().first == "unpack" { unpack() }
once([
    // 自检：在给的空文件夹里搭一套假的，真的文件都不碰
    "check": { args in try check(args[0]) },
    "clean": { args in
        var (freed, done, skipped): (Int64, Int, [String]) = (0, 0, [])
        for rule in rules where args.contains(rule.id) && !rule.look {
            if let busy = user(rule) { skipped.append(say("\(rule.zh)：\(busy) 开着", "\(rule.en): \(busy) is open")); continue }
            var bad = 0
            for url in rule.paths.flatMap(full) {
                let bytes = weigh(url) ?? 0
                do { try FileManager.default.trashItem(at: url, resultingItemURL: nil); freed += bytes; done += 1 } catch { bad += 1 }
            }
            if bad > 0 { skipped.append(say("\(rule.zh)：\(bad) 项系统不让动", "\(rule.en): macOS protected \(bad) items")) }
        }
        return ["freed": freed, "done": done, "skipped": skipped]
    },
    "reveal": { args in
        guard let rule = rules.first(where: { $0.id == args.first }) else { return false }
        NSWorkspace.shared.activateFileViewerSelecting(Array(rule.paths.flatMap(full).prefix(1)))
        return true
    },
    "trash": { _ in NSWorkspace.shared.open(URL(fileURLWithPath: NSHomeDirectory() + "/.Trash")) },
])
