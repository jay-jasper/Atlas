import AppKit

once([
    "show": { _ in "data:image/png;base64," + (png(try qr(String(decoding: given(), as: UTF8.self), side: 480)) ?? Data()).base64EncodedString() },
    "copy": { _ in try copy(try qr(String(decoding: given(), as: UTF8.self), side: 1024)); return true },
    "save": { all in
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        var file = folder.appendingPathComponent(say("二维码", "QR code") + ".png")
        var n = 2
        while FileManager.default.fileExists(atPath: file.path) {
            file = folder.appendingPathComponent(say("二维码", "QR code") + " \(n).png")
            n += 1
        }
        try png(try qr(String(decoding: given(), as: UTF8.self), side: 1024))?.write(to: file, options: .withoutOverwriting)
        NSWorkspace.shared.activateFileViewerSelecting([file])
        return file.path
    },
    "scan": { _ in
        guard let data = try capture() else { return NSNull() }
        return try see(try bitmap(data), text: false).codes
    },
])
