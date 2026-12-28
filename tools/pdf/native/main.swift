import AppKit
import PDFKit

func open(_ url: URL, _ password: String) throws -> PDFDocument {
    guard let document = PDFDocument(url: url) else { throw Problem("不是能打开的 PDF", "Not a PDF that can be opened") }
    if document.isLocked, !document.unlock(withPassword: password) {
        throw Problem(password.isEmpty ? say("这个 PDF 有密码，填在下面的“密码”里", "This PDF has a password. Enter it below") : say("密码不对", "Wrong password"))
    }
    return document
}
/// `1-3, 5, 8-` 变成一页一页的，从 0 数。
func pages(_ text: String, _ count: Int) throws -> [Int] {
    let bad = Problem("页码写成 1-3, 5, 8- 这样，一共 \(count) 页", "Write pages like 1-3, 5, 8-. There are \(count)")
    let parts = text.split(whereSeparator: { ",，、 ".contains($0) })
    guard !parts.isEmpty else { throw bad }
    return try parts.flatMap { part -> [Int] in
        let ends = part.split(separator: "-", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
        guard ends.count <= 2, let from = ends[0].isEmpty ? 1 : Int(ends[0]), let to = ends.count == 1 ? from : ends[1].isEmpty ? count : Int(ends[1]), from >= 1, to <= count, from <= to else { throw bad }
        return Array(from - 1...to - 1)
    }
}
func save(_ document: PDFDocument, as url: URL, _ options: [PDFDocumentWriteOption: Any] = [:]) throws -> URL {
    let file = temporary(beside: url, "pdf")
    guard document.write(to: file, withOptions: options) else { throw Problem("PDF 没有写成", "Couldn’t write the PDF") }
    return try keep(file, as: url)
}
func beside(_ url: URL, _ zh: String, _ en: String) -> URL { url.deletingLastPathComponent().appendingPathComponent("\(url.deletingPathExtension().lastPathComponent) \(say(zh, en)).pdf") }

filesTool(["pages": { args in PDFDocument(url: URL(fileURLWithPath: args.first ?? ""))?.pageCount ?? 0 }]) { files, input in
    let (job, password, text) = (input["job"] as? String ?? "", input["password"] as? String ?? "", input["pages"] as? String ?? "")
    if job == "merge" {
        let whole = PDFDocument()
        var starts: [Int] = []
        for (n, url) in files.enumerated() {
            let document = try open(url, password)
            starts.append(whole.pageCount)
            for i in 0..<document.pageCount {
                guard let page = document.page(at: i)?.copy() as? PDFPage else { throw Problem("\(url.lastPathComponent) 第 \(i + 1) 页读不出来", "Couldn’t read page \(i + 1) of \(url.lastPathComponent)") }
                whole.insert(page, at: whole.pageCount)
            }
            progress(Double(n + 1) / Double(files.count + 1), url.lastPathComponent)
        }
        let place = try save(whole, as: beside(files[0], "合并", "merged"))
        return files.enumerated().map { n, url in (url, .success(Made(out: n == 0 ? place : nil, note: say("从第 \(starts[n] + 1) 页开始", "Starts at page \(starts[n] + 1)")))) }
    }
    return each(files, many: 2, { url, _, step in
        let document = try open(url, password)
        let count = document.pageCount
        switch job {
        case "split":
            let folder = fresh(url.deletingPathExtension())
            let making = temporary(beside: folder)
            try FileManager.default.createDirectory(at: making, withIntermediateDirectories: false)
            for i in 0..<count {
                let one = PDFDocument()
                if let page = document.page(at: i)?.copy() as? PDFPage { one.insert(page, at: 0) }
                guard one.pageCount == 1, one.write(to: making.appendingPathComponent(String(format: "%0\(String(count).count)d.pdf", i + 1))) else { throw Problem("第 \(i + 1) 页没有写成", "Couldn’t write page \(i + 1)") }
                step(Double(i + 1) / Double(count))
            }
            return Made(out: try keep(making, as: folder), note: say("\(count) 个文件", "\(count) files"))
        case "pick":
            let some = PDFDocument()
            for i in try pages(text, count) { if let page = document.page(at: i)?.copy() as? PDFPage { some.insert(page, at: some.pageCount) } }
            return Made(out: try save(some, as: beside(url, "选页", "pages")), note: say("\(some.pageCount) 页", "\(some.pageCount) pages"))
        case "rotate":
            let which = text.isEmpty ? Array(0..<count) : try pages(text, count)
            let turn = input["turn"] as? Int ?? 90
            for i in which { if let page = document.page(at: i) { page.rotation = (page.rotation + turn) % 360 } }
            return Made(out: try save(document, as: beside(url, "转向", "rotated")), note: say("转了 \(which.count) 页", "Rotated \(which.count) pages"))
        case "shrink":
            // 只重新压里面的图片，文字还是文字
            let file = temporary(beside: url, "pdf")
            guard document.write(to: file, withOptions: [.saveImagesAsJPEGOption: true, .optimizeImagesForScreenOption: true]) else { throw Problem("PDF 没有写成", "Couldn’t write the PDF") }
            let (old, new) = (size(url), size(file))
            guard Double(new) < Double(old) * 0.97 else { return Made(note: say("已经够小，没有动", "Already small, left as it was")) }
            return Made(out: try keep(file, as: beside(url, "小", "small")), note: saved(old, new))
        case "images":
            let folder = fresh(url.deletingPathExtension())
            let making = temporary(beside: folder)
            try FileManager.default.createDirectory(at: making, withIntermediateDirectories: false)
            for i in 0..<count {
                try autoreleasepool {
                    guard let page = document.page(at: i) else { return }
                    let box = page.bounds(for: .cropBox)
                    let side = page.rotation % 180 == 0 ? box.size : CGSize(width: box.height, height: box.width)
                    let scale = 200.0 / 72
                    guard let context = CGContext(data: nil, width: Int(side.width * scale), height: Int(side.height * scale), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw Problem("第 \(i + 1) 页太大", "Page \(i + 1) is too large") }
                    context.setFillColor(.white)
                    context.fill(CGRect(x: 0, y: 0, width: context.width, height: context.height))
                    context.scaleBy(x: scale, y: scale)
                    page.draw(with: .cropBox, to: context)
                    guard let image = context.makeImage() else { throw Problem("第 \(i + 1) 页画不出来", "Couldn’t draw page \(i + 1)") }
                    try png(image)?.write(to: making.appendingPathComponent(String(format: "%0\(String(count).count)d.png", i + 1)))
                }
                step(Double(i + 1) / Double(count))
            }
            return Made(out: try keep(making, as: folder), note: say("\(count) 张图", "\(count) images"))
        case "lock":
            let new = input["new"] as? String ?? ""
            guard !new.isEmpty else { throw Problem("先写新密码", "Enter a new password first") }
            return Made(out: try save(document, as: beside(url, "加密", "locked"), [.userPasswordOption: new, .ownerPasswordOption: new]), note: say("打开要密码", "Needs a password to open"))
        case "unlock":
            // 换一份新的，不然写出来还是加密的
            let open = PDFDocument()
            for i in 0..<count { if let page = document.page(at: i)?.copy() as? PDFPage { open.insert(page, at: open.pageCount) } }
            guard open.pageCount == count else { throw Problem("有几页读不出来", "Some pages couldn’t be read") }
            let place = try save(open, as: beside(url, "没有密码", "unlocked"))
            guard PDFDocument(url: place)?.isLocked == false else { throw Problem("密码没有去掉", "The password is still there") }
            return Made(out: place, note: say("打开不用密码了", "Opens without a password"))
        default: throw Problem("unknown job")
        }
    }, input)
}
