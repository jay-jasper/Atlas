import AppKit

once([
    // 从屏幕上框一块，认出里面的二维码
    "scan": { _ in
        guard let data = try capture() else { return NSNull() }
        return try see(try bitmap(data), text: false).codes
    },
    "file": { args in try args.flatMap { try see(try bitmap(try Data(contentsOf: URL(fileURLWithPath: $0))), text: false).codes } },
    // 内容从标准输入来，不会出现在进程列表里
    "show": { _ in "data:image/png;base64," + (png(try qr(String(decoding: given(), as: UTF8.self), side: 480)) ?? Data()).base64EncodedString() },
])
