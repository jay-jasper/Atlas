// 美化：给截图垫背景。样子见 shared/capture/Dress.swift。
import AppKit

/// 标准输入：`{"file": …, 样式…}`。
func asked() throws -> (URL, Style) {
    guard let d = try JSONSerialization.jsonObject(with: given()) as? [String: Any], let file = d["file"] as? String else { throw Problem("没有选图片", "No image chosen") }
    return (URL(fileURLWithPath: file), Style(d))
}
let dressing: [String: ([String]) throws -> Any] = [
    // 预览用小图，拖选项时才跟得上
    "styled": { _ in
        let (url, style) = try asked()
        return "data:image/png;base64," + (png(try dress(Picture(url).image(longest: 900), style)) ?? Data()).base64EncodedString()
    },
    "styled-copy": { _ in let (url, style) = try asked(); try copyShot(dress(Picture(url).image(), style), scale: scaleOf(url)); return true },
    "styled-save": { _ in let (url, style) = try asked(); return try keepShot(dress(Picture(url).image(), style), scale: scaleOf(url), name: say("美化", "Styled")).path },
    // 剪贴板里的图先存成文件
    "clipboard": { _ in
        guard let data = NSPasteboard.general.data(forType: .png) ?? NSPasteboard.general.data(forType: .tiff) else { return NSNull() }
        return try passShot(bitmap(data), scale: NSScreen.main?.backingScaleFactor ?? 2).path
    },
]
