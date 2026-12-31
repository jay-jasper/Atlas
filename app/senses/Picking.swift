// 用户在屏幕上框一块、取一个颜色。
import AppKit

/// 框一块。用系统自己的框选，和按 ⌘⇧4 一样；按 Esc 是空的。
func pickArea(_ job: Job) throws -> Any? {
    guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else { throw Trouble("system:screen") }
    let file = try heldFile(job, "png")
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    process.arguments = ["-i", "-x", file.path]
    try process.run()
    DispatchQueue.main.async { job.onStop = { process.terminate() } }
    process.waitUntilExit()
    guard !job.stopped, let source = CGImageSourceCreateWithURL(file as CFURL, nil), let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else {
        try? FileManager.default.removeItem(at: file)
        return nil
    }
    return about(file, info[kCGImagePropertyPixelWidth] as? Int ?? 0, info[kCGImagePropertyPixelHeight] as? Int ?? 0)
}

/// 在主线程上开一个界面，等用户弄完。工具不要了就按取消算。
func onScreen<T>(_ job: Job, _ open: @escaping (@escaping (Result<T?, Error>) -> Void) -> () -> Void) throws -> T? {
    let wait = DispatchSemaphore(value: 0)
    var answer: Result<T?, Error>?
    DispatchQueue.main.async {
        var close: (() -> Void)?
        let done = { (result: Result<T?, Error>) in
            guard answer == nil else { return }
            answer = result
            // 正在处理它的点击，等这一下完了再收
            DispatchQueue.main.async { close?(); close = nil }
            wait.signal()
        }
        guard !job.stopped else { return done(.success(nil)) }
        job.onStop = { done(.success(nil)) }
        close = open(done)
    }
    wait.wait()
    return try answer?.get()
}

/// 用 Display P3 写，不丢掉更鲜艳的颜色。
private func written(_ color: NSColor) -> String? {
    color.usingColorSpace(.displayP3).map { "color(display-p3 \($0.redComponent) \($0.greenComponent) \($0.blueComponent))" }
}
private final class ColorPicker: Frozen {
    var done: ((NSColor?) -> Void)?
    override func mouseUp(with event: NSEvent) { choose(at(event)) }
    override func choose(_ point: CGPoint) { done?(shot.color(Int(point.x), Int(point.y))) }
    override func finish() { done?(nil) }
    override func draw(_ rect: NSRect) {
        super.draw(rect)
        guard let mouse else { return }
        let (x, y) = (Int(mouse.x), Int(mouse.y))
        let box = lens(shot, x, y, center: CGPoint(x: (mouse.x + 0.5) / shot.scale, y: (mouse.y + 0.5) / shot.scale))
        label(shot.hex(x, y), near: CGPoint(x: box.maxX - 12, y: box.maxY - 12), swatch: shot.color(x, y))
    }
}
func pickColor(_ job: Job) throws -> Any? {
    try onScreen(job) { (done: @escaping (Result<String?, Error>) -> Void) in
        // 没有录屏权限，用系统自己的取样器，不用授权
        guard CGPreflightScreenCaptureAccess() else {
            let sampler = NSColorSampler()
            sampler.show { done(.success($0.flatMap(written))) }
            return { _ = sampler }
        }
        var covers: [Cover] = []
        let task = Task { @MainActor in
            do {
                let all = try await shots()
                guard !Task.isCancelled else { return }
                covers = freeze(all) { shot, size in
                    let view = ColorPicker(shot, size)
                    view.done = { done(.success($0.flatMap(written))) }
                    return view
                }
            } catch { done(.failure(error)) }
        }
        return { task.cancel(); covers.forEach { $0.close() }; covers = [] }
    }
}
