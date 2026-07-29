import CoreGraphics
import Foundation

/// How a censor covers what it hides. macshot offers pixelate, blur, solid fill
/// and "smart erase"; the first three are reproducible with the annotations
/// Atlas already renders.
enum ScreenshotRedactionStyle: String, CaseIterable, Identifiable {
    case pixelate
    case blur
    case solidFill

    var id: String { rawValue }

    var title: String {
        switch self {
        case .pixelate: return loc("像素化", "Pixelate")
        case .blur: return loc("高斯模糊", "Blur")
        case .solidFill: return loc("纯色填充", "Solid Fill")
        }
    }

    /// The annotation an auto-redaction hit becomes.
    func annotation(rect: CGRect) -> ScreenshotAnnotation {
        switch self {
        case .pixelate: return .pixelate(rect: rect)
        case .blur: return .blur(rect: rect)
        case .solidFill: return .solidFill(rect: rect)
        }
    }
}
