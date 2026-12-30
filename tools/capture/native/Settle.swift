// 截完的图放哪：留在库里，还是只用一下。
import AppKit

/// 返回要交出去的文件。认字、打码、滚动都接着在自己的程序里做，不用文件；认字的要留才写一份。
/// 去打码的，没打码的原图哪里都不写；改已有的图时原来那张还在，点了保存才多存一张。
func settle(_ to: String, _ image: CGImage, _ scale: CGFloat, mode: String, keeping: Bool, layers: Layers? = nil) throws -> (url: URL, kept: Bool)? {
    if to == "w" || to == "x" { return nil }
    let keep = to == "s" || to == "agent" || keeping && mode != "edit"
    if !keep, to == "t" { return nil }
    let url = try keep ? keepShot(image, scale: scale) : passShot(image, scale: scale)
    // 用户不让留的，能改的那份也不留；马上要在窗口里接着改的除外，图没了它也会清掉
    if keep || keeping || to == "b", let layers { do { try layers.keep(for: url) } catch { Layers.drop(for: url) } }
    return (url, keep)
}
