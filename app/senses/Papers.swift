// 打印和访达标签。能不能动这个文件由 Atlas 判断。
import AppKit
import PDFKit

// ---- 打印 ----

/// 打开系统的打印窗口，由用户按打印。打印机在做、用户取消了都算做完：`true` 是交给打印机了。
/// 单独一个程序做：这个窗口开着时会占住主线程。
func printFile(_ job: Job) throws {
    let file = URL(fileURLWithPath: try job.text("path"))
    guard FileManager.default.fileExists(atPath: file.path) else { throw Trouble("gone:\(file.path)") }
    let info = NSPrintInfo.shared.copy() as! NSPrintInfo
    guard let work = try printing(file, info) else { throw Trouble("unsupported:print") }
    (work.showsPrintPanel, work.showsProgressPanel, work.jobTitle) = (true, true, file.deletingPathExtension().lastPathComponent)
    NSApp.setActivationPolicy(.accessory)
    NSApp.activate(ignoringOtherApps: true)
    // 先让这一行的登记做完，再占住
    DispatchQueue.main.async {
        guard !job.stopped else { return }
        job.finish(work.run())
    }
}
/// PDF、图片、文字（带格式的也行）。别的不认识。
func printing(_ file: URL, _ info: NSPrintInfo) throws -> NSPrintOperation? {
    if file.pathExtension.lowercased() == "pdf" {
        guard let pdf = PDFDocument(url: file) else { throw Trouble("failed:notPdf") }
        if pdf.isLocked || !pdf.allowsPrinting { throw Trouble("denied:print") }
        return pdf.printOperation(for: info, scalingMode: .pageScaleDownToFit, autoRotate: true)
    }
    if let image = NSImage(contentsOf: file), image.isValid {
        info.orientation = image.size.width > image.size.height ? .landscape : .portrait
        (info.horizontalPagination, info.verticalPagination) = (.fit, .fit)
        let view = NSImageView(frame: CGRect(origin: .zero, size: info.imageablePageBounds.size))
        (view.image, view.imageScaling) = (image, .scaleProportionallyDown)
        return NSPrintOperation(view: view, printInfo: info)
    }
    var about: NSDictionary?
    guard let text = try? NSAttributedString(url: file, options: [:], documentAttributes: &about) else { return nil }
    let kind = about?[NSAttributedString.DocumentAttributeKey.documentType] as? String
    let size = info.imageablePageBounds.size
    let view = NSTextView(frame: CGRect(x: 0, y: 0, width: size.width, height: size.height))
    view.textStorage?.setAttributedString(text)
    // 纯文字没有字体和颜色，照深色界面的白字打出来就是白纸
    if kind == NSAttributedString.DocumentType.plain.rawValue { view.font = .monospacedSystemFont(ofSize: 10, weight: .regular); view.textColor = .black }
    view.sizeToFit()
    (info.horizontalPagination, info.isVerticallyCentered) = (.fit, false)
    return NSPrintOperation(view: view, printInfo: info)
}

// ---- 访达标签 ----

/// 和 `paths` 一一对应；没有了的是 `null`。
func tagsOf(_ job: Job) -> Any {
    ((job.data["paths"] as? [String]) ?? []).map { path -> Any in
        guard FileManager.default.fileExists(atPath: path) else { return NSNull() }
        return (try? URL(fileURLWithPath: path).resourceValues(forKeys: [.tagNamesKey]))?.tagNames ?? []
    }
}
/// 整个换成 `tags`；空的是全去掉。颜色由访达按名字配。
func setTags(_ job: Job) throws -> Any {
    let path = try job.text("path")
    guard FileManager.default.fileExists(atPath: path) else { throw Trouble("gone:\(path)") }
    var seen = Set<String>()
    let tags = ((job.data["tags"] as? [String]) ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty && !$0.contains("\n") && seen.insert($0).inserted }
    try (URL(fileURLWithPath: path) as NSURL).setResourceValue(tags, forKey: .tagNamesKey)
    return tags
}
