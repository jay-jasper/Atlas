// 工具自带的本地程序都用得上的：读参数、说 JSON、报错、运行别的程序。
import AppKit

/// 做不成的原因，直接给用户看。
struct Problem: Error {
    let text: String
    /// 给 SDK 用的代号，`atlas-senses` 只说它，见 `sdk/src/host.ts` 的 `sentence`。
    var code: String?
    init(_ zh: String, _ en: String, code: String? = nil) { (text, self.code) = (say(zh, en), code) }
    init(_ text: String) { self.text = text }
}

let chinese = (ProcessInfo.processInfo.environment["ATLAS_LANGUAGE"] ?? "zh").hasPrefix("zh")
func say(_ zh: String, _ en: String) -> String { chinese ? zh : en }
/// 工具自己的数据文件夹。
let dataFolder = URL(fileURLWithPath: ProcessInfo.processInfo.environment["ATLAS_DATA"] ?? NSTemporaryDirectory())

private let speaking = NSLock()
/// 给工具一行 JSON。哪个线程都能用。
func tell(_ value: Any) {
    guard var line = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed, .withoutEscapingSlashes]) else { return }
    line.append(10)
    speaking.lock()
    defer { speaking.unlock() }
    FileHandle.standardOutput.write(line)
}
func give(up text: String) -> Never {
    FileHandle.standardError.write(Data(text.utf8))
    exit(1)
}
func explain(_ error: Error) -> String { (error as? Problem)?.text ?? error.localizedDescription }

/// 第一个参数是要做什么，后面是给它的。做完把结果写出去就退出。
func once(_ jobs: [String: ([String]) throws -> Any]) -> Never {
    let all = Array(CommandLine.arguments.dropFirst())
    guard let name = all.first, let job = jobs[name] else { give(up: "unknown: \(all.first ?? "")") }
    do {
        tell(try job(Array(all.dropFirst())))
        exit(0)
    } catch { give(up: explain(error)) }
}

/// 标准输入里的全部内容。
func given() -> Data { FileHandle.standardInput.readDataToEndOfFile() }

/// 一行一条 JSON，在主线程上处理。对方关了就退出，不留在后台。
func listen(_ handle: @escaping ([String: Any]) -> Void, end: @escaping () -> Void = {}) {
    Thread.detachNewThread {
        while let line = readLine() {
            // 这条线不会结束，不自己放掉，收过的每一条都会留在内存里
            autoreleasepool {
                guard let message = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { return }
                DispatchQueue.main.async { handle(message) }
            }
        }
        DispatchQueue.main.async {
            end()
            exit(0)
        }
    }
}

/// 一行行读别的程序写的，读到它关掉为止。空行不给。每读一次就放掉临时的东西，读多久都不会越占越多。
func eachLine(_ file: FileHandle, _ use: (Data) -> Void) {
    var rest = Data()
    while autoreleasepool(invoking: {
        let part = file.availableData
        guard !part.isEmpty else { return false }
        rest.append(part)
        guard let end = rest.lastIndex(of: 10) else { return true }
        for line in rest[..<end].split(separator: 10) { use(Data(line)) }
        rest = Data(rest[(end + 1)...])
        return true
    }) {}
}

/// 有窗口、要收系统通知的程序：不进程序坞，不抢焦点。
func stay() -> Never {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    app.run()
    exit(0)
}

struct Output {
    let code: Int32
    let out: String
    let err: String
}
/// 运行系统自带的程序，等它做完。
@discardableResult
func run(_ path: String, _ arguments: [String], input: String? = nil) throws -> Output {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: path)
    process.arguments = arguments
    let (out, err, into) = (Pipe(), Pipe(), Pipe())
    (process.standardOutput, process.standardError, process.standardInput) = (out, err, into)
    try process.run()
    if let input { into.fileHandleForWriting.write(Data(input.utf8)) }
    try? into.fileHandleForWriting.close()
    var errors = Data()
    let group = DispatchGroup()
    DispatchQueue.global().async(group: group) { errors = err.fileHandleForReading.readDataToEndOfFile() }
    let text = out.fileHandleForReading.readDataToEndOfFile()
    group.wait()
    process.waitUntilExit()
    return Output(code: process.terminationStatus, out: String(decoding: text, as: UTF8.self), err: String(decoding: errors, as: UTF8.self))
}
/// 运行，不成功就抛错。
@discardableResult
func must(_ path: String, _ arguments: [String], input: String? = nil) throws -> String {
    let done = try run(path, arguments, input: input)
    guard done.code == 0 else {
        let said = (done.err.isEmpty ? done.out : done.err).trimmingCharacters(in: .whitespacesAndNewlines)
        throw Problem(said.isEmpty ? "\(path): \(done.code)" : said)
    }
    return done.out
}

/// AppleScript。没获准控制那个应用时说清楚去哪开。
@discardableResult
func script(_ source: String) throws -> NSAppleEventDescriptor {
    var error: NSDictionary?
    guard let result = NSAppleScript(source: source)?.executeAndReturnError(&error) else {
        let number = error?[NSAppleScript.errorNumber] as? Int ?? 0
        if number == -1743 {
            throw Problem("系统没让 Atlas 控制这个应用。到“系统设置 › 隐私与安全性 › 自动化”里打开", "macOS isn’t letting Atlas control that app. Turn it on in System Settings › Privacy & Security › Automation")
        }
        if number == -128 { throw Problem("已取消", "Canceled") }
        throw Problem(error?[NSAppleScript.errorMessage] as? String ?? "AppleScript \(number)")
    }
    return result
}

/// 小图，直接给界面显示。
func picture(_ image: NSImage?, _ side: CGFloat) -> String? {
    guard let image, let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(side), pixelsHigh: Int(side), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let scale = min(side / max(image.size.width, 1), side / max(image.size.height, 1))
    let size = NSSize(width: image.size.width * scale, height: image.size.height * scale)
    image.draw(in: NSRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
    NSGraphicsContext.restoreGraphicsState()
    return bitmap.representation(using: .png, properties: [:]).map { "data:image/png;base64," + $0.base64EncodedString() }
}
