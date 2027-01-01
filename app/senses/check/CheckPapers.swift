// 标签写进去读得回来；打印只搭好，不开窗口、不碰打印机。
import AppKit
import PDFKit

func checkPapers(_ base: String) throws {
    try FileManager.default.createDirectory(atPath: base, withIntermediateDirectories: true)
    let text = URL(fileURLWithPath: base + "/a.txt")
    try "一行字".write(to: text, atomically: true, encoding: .utf8)
    let made = try setTags(Job(1, ["data": ["path": text.path, "tags": [" 工作 ", "工作", "", "Red"]]])) as? [String]
    expect("标签：去掉空的和重复的", made == ["工作", "Red"])
    let read = tagsOf(Job(1, ["data": ["paths": [text.path, base + "/没有"]]])) as? [Any]
    expect("标签：读得回来，没有的是空", (read?.first as? [String]).map(Set.init) == ["工作", "Red"] && read?.last is NSNull)
    _ = try setTags(Job(1, ["data": ["path": text.path, "tags": [String]()]]))
    expect("标签：能全去掉", ((tagsOf(Job(1, ["data": ["paths": [text.path]]])) as? [Any])?.first as? [String]) == [])
    let info = NSPrintInfo()
    expect("打印：文字", try printing(text, info) != nil)
    let page = NSImage(size: CGSize(width: 40, height: 20), flipped: false) { NSColor.red.setFill(); $0.fill(); return true }
    let pdf = PDFDocument()
    pdf.insert(PDFPage(image: page)!, at: 0)
    pdf.write(to: URL(fileURLWithPath: base + "/a.pdf"))
    expect("打印：PDF", try printing(URL(fileURLWithPath: base + "/a.pdf"), info) != nil)
    try page.tiffRepresentation!.write(to: URL(fileURLWithPath: base + "/a.tiff"))
    expect("打印：图片横着放", try printing(URL(fileURLWithPath: base + "/a.tiff"), info) != nil && info.orientation == .landscape)
    try Data([0, 1, 2, 255]).write(to: URL(fileURLWithPath: base + "/坏的.pdf"))
    expect("打印：坏的 PDF 说清楚", { do { _ = try printing(URL(fileURLWithPath: base + "/坏的.pdf"), info); return false } catch { return codeOf(error) == "failed:notPdf" } }())
}
