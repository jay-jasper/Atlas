// PDF：合并、拆开、挑页、转方向、压小、变成图片、加密码、去密码，和把图片合成一个。都另开一个自己做，见 `Apart.swift`。
// 密码只从标准输入来，不进报错。
import AppKit
import PDFKit

enum Sheets {
    private static func open(_ url: URL, _ job: Job) throws -> PDFDocument {
        guard let document = PDFDocument(url: url) else { throw Trouble("failed:notPDF") }
        let password = job.data["password"] as? String ?? ""
        if document.isLocked, !document.unlock(withPassword: password) { throw Trouble(password.isEmpty ? "failed:locked" : "failed:password") }
        return document
    }
    /// `1-3, 5, 8-` 变成一页一页的，从 0 数。
    static func pages(_ text: String, _ count: Int) throws -> [Int] {
        let bad = Trouble("failed:pageNumbers \(count)")
        let parts = text.split(whereSeparator: { ",，、 ".contains($0) })
        guard !parts.isEmpty else { throw bad }
        return try parts.flatMap { part -> [Int] in
            let ends = part.split(separator: "-", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
            guard ends.count <= 2, let from = ends[0].isEmpty ? 1 : Int(ends[0]), let to = ends.count == 1 ? from : ends[1].isEmpty ? count : Int(ends[1]), from >= 1, to <= count, from <= to else { throw bad }
            return Array(from - 1...to - 1)
        }
    }
    private static func save(_ document: PDFDocument, _ place: Place) throws -> URL {
        let file = try place.draft("pdf")
        guard document.write(to: file) else { throw Trouble("failed:notWritten") }
        return try place.keep(file, "pdf")
    }
    /// 抄几页到新的一份里。
    private static func copy(_ which: [Int], of document: PDFDocument, to other: PDFDocument) throws {
        for n in which {
            guard let page = document.page(at: n)?.copy() as? PDFPage else { throw Trouble("failed:page \(n + 1)") }
            other.insert(page, at: other.pageCount)
        }
    }
    /// 一页一个文件，放进一个新文件夹。
    private static func each(_ document: PDFDocument, _ job: Job, _ ext: String, _ one: (Int, URL) throws -> Void) throws -> [String: Any] {
        let (place, count, step) = (try Place(job), document.pageCount, job.steps())
        let making = try place.draft()
        try FileManager.default.createDirectory(at: making, withIntermediateDirectories: false)
        for n in 0..<count {
            try autoreleasepool { try one(n, making.appendingPathComponent(String(format: "%0\(String(count).count)d.\(ext)", n + 1))) }
            step(Double(n + 1) / Double(count))
        }
        return ["path": try place.keep(making).path, "pages": count]
    }

    static func info(_ job: Job) throws -> Any? {
        guard let document = PDFDocument(url: try job.given("path")) else { throw Trouble("failed:notPDF") }
        let locked = document.isLocked
        if locked { document.unlock(withPassword: job.data["password"] as? String ?? "") }
        return ["pages": document.isLocked ? NSNull() : document.pageCount as Any, "locked": locked]
    }
    static func merge(_ job: Job) throws -> Any? {
        let (files, place, step, whole) = (try job.givens("paths"), try Place(job), job.steps(), PDFDocument())
        var starts: [Int] = []
        for (n, url) in files.enumerated() {
            let document = try open(url, job)
            starts.append(whole.pageCount + 1)
            try copy(Array(0..<document.pageCount), of: document, to: whole)
            step(Double(n + 1) / Double(files.count + 1))
        }
        return made(try save(whole, place), ["pages": whole.pageCount, "starts": starts])
    }
    static func split(_ job: Job) throws -> Any? {
        let document = try open(try job.given("path"), job)
        return try each(document, job, "pdf") { n, file in
            let one = PDFDocument()
            try copy([n], of: document, to: one)
            guard one.write(to: file) else { throw Trouble("failed:notWritten") }
        }
    }
    static func pick(_ job: Job) throws -> Any? {
        let (document, some) = (try open(try job.given("path"), job), PDFDocument())
        try copy(try pages(job.data["pages"] as? String ?? "", document.pageCount), of: document, to: some)
        return made(try save(some, try Place(job)), ["pages": some.pageCount])
    }
    static func rotate(_ job: Job) throws -> Any? {
        let (document, text) = (try open(try job.given("path"), job), job.data["pages"] as? String ?? "")
        let which = text.isEmpty ? Array(0..<document.pageCount) : try pages(text, document.pageCount)
        for n in which { if let page = document.page(at: n) { page.rotation = (page.rotation + (job.data["turn"] as? Int ?? 90)) % 360 } }
        return made(try save(document, try Place(job)), ["pages": which.count])
    }
    /// 只重新压里面的图片，文字还是文字。小不了多少就不写。打开的那份系统会原样写回去，不理要压的选项，所以换一份新的。
    static func shrink(_ job: Job) throws -> Any? {
        let (url, place) = (try job.given("path"), try Place(job))
        let (document, fresh, file) = (try open(url, job), PDFDocument(), try place.draft("pdf"))
        try copy(Array(0..<document.pageCount), of: document, to: fresh)
        fresh.documentAttributes = document.documentAttributes
        var options: [PDFDocumentWriteOption: Any] = [.saveImagesAsJPEGOption: true, .optimizeImagesForScreenOption: true]
        // 原来有密码的，新的也要有
        let locked = PDFDocument(url: url)?.isLocked == true
        if locked { for option in [PDFDocumentWriteOption.userPasswordOption, .ownerPasswordOption] { options[option] = job.data["password"] } }
        guard fresh.write(to: file, withOptions: options) else { throw Trouble("failed:notWritten") }
        guard !locked || PDFDocument(url: file)?.isLocked == true else { throw Trouble("failed:notLocked") }
        let old = bytes(url)
        guard Double(bytes(file)) < Double(old) * 0.97 else { return nil }
        return made(try place.keep(file, "pdf"), ["pages": document.pageCount, "old": old])
    }
    static func toImages(_ job: Job) throws -> Any? {
        let document = try open(try job.given("path"), job)
        return try each(document, job, "png") { n, file in
            guard let page = document.page(at: n) else { throw Trouble("failed:page \(n + 1)") }
            let box = page.bounds(for: .cropBox)
            let side = page.rotation % 180 == 0 ? box.size : CGSize(width: box.height, height: box.width)
            let scale = 200.0 / 72
            guard let context = CGContext(data: nil, width: Int(side.width * scale), height: Int(side.height * scale), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw Trouble("limit:page") }
            context.setFillColor(.white)
            context.fill(CGRect(x: 0, y: 0, width: context.width, height: context.height))
            context.scaleBy(x: scale, y: scale)
            page.draw(with: .cropBox, to: context)
            guard let image = context.makeImage(), let data = png(image) else { throw Trouble("failed:page \(n + 1)") }
            do { try data.write(to: file) } catch { throw Trouble("failed:notWritten") }
        }
    }
    static func lock(_ job: Job) throws -> Any? {
        guard let new = job.data["new"] as? String, !new.isEmpty else { throw Trouble("failed:newPassword") }
        // 有别的字时系统不加密，也不说
        guard new.utf8.allSatisfy({ 32...126 ~= $0 }) else { throw Trouble("failed:plainPassword") }
        let (document, place) = (try open(try job.given("path"), job), try Place(job))
        let file = try place.draft("pdf")
        guard document.write(to: file, withOptions: [.userPasswordOption: new, .ownerPasswordOption: new]) else { throw Trouble("failed:notWritten") }
        guard PDFDocument(url: file)?.isLocked == true else { throw Trouble("failed:notLocked") }
        return made(try place.keep(file, "pdf"), ["pages": document.pageCount])
    }
    /// 换一份新的，不然写出来还是加密的。
    static func unlock(_ job: Job) throws -> Any? {
        let (document, plain, place) = (try open(try job.given("path"), job), PDFDocument(), try Place(job))
        try copy(Array(0..<document.pageCount), of: document, to: plain)
        let file = try place.draft("pdf")
        guard plain.write(to: file) else { throw Trouble("failed:notWritten") }
        guard PDFDocument(url: file)?.isLocked == false else { throw Trouble("failed:stillLocked") }
        return made(try place.keep(file, "pdf"), ["pages": plain.pageCount])
    }
    /// 一张图占多大一页。扫描的照原来的尺寸，别的一个像素一点；都不超过一张 A4，照片不会变成几米宽。
    static func paper(width: Int, height: Int, dpi: Double?) -> CGSize {
        let real = dpi.map { $0 >= 150 ? 72 / $0 : 1 } ?? 1
        let (w, h) = (Double(width) * real, Double(height) * real)
        let (short, long) = (595.0, 842.0)
        let fit = min(1, long / max(w, h), short / min(w, h))
        return CGSize(width: (w * fit).rounded(), height: (h * fit).rounded())
    }
    /// 几张图合成一个，一张一页。
    static func fromImages(_ job: Job) throws -> Any? {
        let (files, place, step) = (try job.givens("paths"), try Place(job), job.steps())
        let (quality, steps, document) = (job.data["quality"] as? Double ?? 0.85, job.data["steps"] as? [[String: Any]] ?? [], PDFDocument())
        for (n, url) in files.enumerated() {
            try autoreleasepool {
                let picture = try Making.open(url)
                let file = try place.draft("jpg")
                defer { try? FileManager.default.removeItem(at: file) }
                guard let image = try? picture.image(longest: Making.longest(picture, steps)) else { throw Trouble("failed:notImage") }
                try Making.save(image, to: file, as: .jpeg, quality: quality)
                // 直接画进 PDF：存好的 JPEG 原样放进去，一个像素都不少；页面多大另算
                var box = CGRect(origin: .zero, size: Sheets.paper(width: image.width, height: image.height, dpi: picture.info[kCGImagePropertyDPIWidth] as? Double))
                let sheet = NSMutableData()
                guard let from = CGDataProvider(url: file as CFURL), let small = CGImage(jpegDataProviderSource: from, decode: nil, shouldInterpolate: true, intent: .defaultIntent),
                      let to = CGDataConsumer(data: sheet), let pen = CGContext(consumer: to, mediaBox: &box, nil) else { throw Trouble("failed:page \(n + 1)") }
                pen.beginPDFPage(nil)
                pen.draw(small, in: box)
                pen.endPDFPage()
                pen.closePDF()
                guard let page = PDFDocument(data: sheet as Data)?.page(at: 0) else { throw Trouble("failed:page \(n + 1)") }
                document.insert(page, at: document.pageCount)
            }
            step(Double(n + 1) / Double(files.count))
        }
        return made(try save(document, place), ["pages": document.pageCount])
    }
}
