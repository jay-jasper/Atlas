import AppKit

func target(_ one: String) -> URL? { one.hasPrefix("/") ? URL(fileURLWithPath: one) : URL(string: one).flatMap { ["http", "https"].contains($0.scheme) ? $0 : nil } }
once([
    "open": { args in
        guard let url = target(args[0]) else { throw Problem("这个打不开", "This can’t be opened") }
        guard !url.isFileURL || FileManager.default.fileExists(atPath: url.path) else { throw Problem("文件不在原来的地方了", "The file isn’t where it was") }
        return NSWorkspace.shared.open(url)
    },
    "reveal": { args in
        guard FileManager.default.fileExists(atPath: args[0]) else { throw Problem("文件不在原来的地方了", "The file isn’t where it was") }
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: args[0])])
        return true
    },
    // 哪些文件不在了
    "gone": { _ in ((try JSONSerialization.jsonObject(with: given()) as? [String]) ?? []).filter { !FileManager.default.fileExists(atPath: $0) } },
])
