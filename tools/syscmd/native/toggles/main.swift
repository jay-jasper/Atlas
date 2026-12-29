import AppKit

once([
    "list": { _ in switches.compactMap { s in s.read().map { ["id": s.id, "name": say(s.zh, s.en), "on": $0] as [String: Any] } } },
    "set": { args in
        let found = try one(args.first)
        guard let now = found.read() else { throw Problem("读不到“\(found.zh)”现在的状态", "Can’t read the current state of \(found.en)") }
        return ["name": say(found.zh, found.en), "on": try change(found, to: args.count > 1 ? args[1] == "on" : !now)]
    },
])
