// 录像旁边藏着的几份，录和剪两个程序都要认得。
// 录了摄像头时，看得见的那个文件最后是合好的，直接拖走就有脸；没合过的屏幕和摄像头各藏一份，剪辑台用那两份。
import Foundation

private func beside(_ url: URL, _ end: String) -> URL { url.deletingLastPathComponent().appendingPathComponent(".\(url.deletingPathExtension().lastPathComponent).\(end)") }
/// 光标、点击、按键，和小窗在哪。
func traceFile(_ url: URL) -> URL { beside(url, "atlas.json") }
/// 剪辑台的改动，录像本身不动。
func editFile(_ url: URL) -> URL { beside(url, "edit.json") }
/// 摄像头那一轨，第 0 秒和录像对齐。
func faceFile(_ url: URL) -> URL { beside(url, "face.mp4") }
/// 没有摄像头的屏幕。
func screenFile(_ url: URL) -> URL { beside(url, "screen.mp4") }
/// 改名、删除都要带上，不然剪辑台认不出，按过的键和脸也会留在盘上。
func partners(_ url: URL) -> [URL] { [traceFile(url), editFile(url), faceFile(url), screenFile(url)] }
func there(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }

private let joined = "dev.atlas.record.face"
/// 看得见的那个文件里已经有摄像头了。
func hasFace(_ url: URL) -> Bool { getxattr(url.path, joined, nil, 0, 0, 0) >= 0 }
func markFace(_ url: URL) { _ = Data("1".utf8).withUnsafeBytes { setxattr(url.path, joined, $0.baseAddress, 1, 0, 0) } }
/// 录了摄像头，还没合进去：刚录完，或者上次没来得及。
func needsFace(_ url: URL) -> Bool { there(faceFile(url)) && !hasFace(url) }
/// 剪的时候用哪份画面。
func screenOnly(_ url: URL) -> URL { there(screenFile(url)) ? screenFile(url) : url }
/// 合之前把没有摄像头的屏幕留一份。系统盘上是瞬间的，也不多占地方。
func keepScreen(_ url: URL) throws {
    guard needsFace(url), !there(screenFile(url)) else { return }
    let half = beside(url, "\(UUID().uuidString).mp4")
    do {
        try FileManager.default.copyItem(at: url, to: half)
        try FileManager.default.moveItem(at: half, to: screenFile(url))
    } catch {
        try? FileManager.default.removeItem(at: half)
        if !there(screenFile(url)) { throw error } // 别处刚好先留了一份
    }
}
