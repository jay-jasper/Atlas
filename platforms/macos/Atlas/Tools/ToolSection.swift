import Foundation
import SwiftUI

/// A built-in tool that owns a settings page in the main window shell. Tools
/// without a settings page have no case here; the store catalog still lists
/// them, leaving `settingsSection` nil.
enum ToolSection: Hashable, CaseIterable {
    case sceneCenter
    case audioHub
    case flowInbox
    case screenshot
    case monitoring
    case clipboard
    case privacy
    case aiLoad
    case scratchpad
    case systemUtilities
    case tokenBar
    case windowManager
    case colorPicker
    case ddcControl
    case calendar
    case networkMonitor
    case appAudio
    case fnKey
    case totp
    case pomodoro
    case subtitles
    case textExpansion
    case hosts
    case browserRouter
    case envManager
    case diskUsage
    case proxy
    case rss
    case quickSwitches
    case chapterMarker
    case appCleaner
    case aspectGuide
    case dragShelf
    case batteryHealth
    case watermark
    case obsControl
    case teleprompter
    case webWallpaper
    case keyboardDisplay
    case scrollSmoothing
    case gifProcessing
    case altTab
    case colorSampler
    case recordingIndicator
    case soundFeedback
    case keyboardSounds
    case audioMeter
    case audioRecording
    case lanTransfer
    case translation
    case bluetoothBattery
    case noiseGate
    case packetMonitor
    case nowPlaying
    case liveCaption
    case plugins
    case notch
    case transcription
    case recordingEditor
    case scripting
}

extension AtlasModule {
    /// Chinese display title for the main window shell (the module's `title`
    /// stays English for existing panels/tests).
    var localizedTitle: String {
        switch self {
        case .aiLoadMonitor: return "AI 负载"
        case .altTab: return "窗口切换器"
        case .appAudio: return "应用音频"
        case .appCleaner: return "应用清理"
        case .aspectGuide: return "宽高比参考线"
        case .audioHub: return "音频中心"
        case .audioMeter: return "音量电平表"
        case .audioRecording: return "录音"
        case .automation: return "自动化"
        case .batteryHealth: return "电池健康"
        case .bluetoothBattery: return "蓝牙电量"
        case .browserRouter: return "浏览器分流"
        case .calendar: return "日历"
        case .chapterMarker: return "章节标记"
        case .clipboard: return "剪贴板历史"
        case .colorPicker: return "取色器"
        case .colorSampler: return "颜色采样"
        case .ddcControl: return "DDC 显示器控制"
        case .diskUsage: return "磁盘用量"
        case .dragShelf: return "拖拽暂存架"
        case .envManager: return "环境变量"
        case .flowInbox: return "流转收件箱"
        case .fnKey: return "Fn 键切换"
        case .gifProcessing: return "GIF 后处理"
        case .hosts: return "Hosts 编辑器"
        case .keyboardDisplay: return "按键显示"
        case .keyboardSounds: return "键盘音效"
        case .lanTransfer: return "局域网传输"
        case .liveCaption: return "实时字幕"
        case .monitoring: return "系统监控"
        case .networkMonitor: return "网络监控"
        case .noiseGate: return "麦克风噪声门"
        case .notch: return "刘海岛"
        case .nowPlaying: return "正在播放"
        case .obsControl: return "OBS 控制"
        case .packetMonitor: return "抓包监控"
        case .plugins: return "插件"
        case .pomodoro: return "番茄钟"
        case .privacy: return "隐私监测"
        case .proxy: return "代理切换"
        case .quickSwitches: return "快捷开关"
        case .recordingEditor: return "录制剪辑"
        case .recordingIndicator: return "录制指示器"
        case .rss: return "RSS 阅读器"
        case .sceneSystem: return "场景系统"
        case .scratchpad: return "速记板"
        case .screenshot: return "截图"
        case .scripting: return "脚本"
        case .scrollSmoothing: return "平滑滚动"
        case .skills: return "AI 技能"
        case .soundFeedback: return "声音反馈"
        case .subtitles: return "字幕工具"
        case .systemUtilities: return "系统实用工具"
        case .teleprompter: return "提词器"
        case .textExpansion: return "文本扩展"
        case .tokenbar: return "TokenBar"
        case .totp: return "TOTP 两步验证"
        case .transcription: return "转写"
        case .translation: return "翻译"
        case .watermark: return "水印"
        case .webWallpaper: return "网页壁纸"
        case .windowManager: return "窗口管理"
        }
    }
}

extension ToolSection {
    static func section(forFeatureName name: String) -> ToolSection? {
        allCases.first { $0.module.featureName == name }
    }

    /// Top tabs available for this tool.
    var tabs: [ShellToolTab] {
        switch self {
        case .screenshot:
            return [.overview, .library, .settings, .translation]
        case .translation:
            return [.overview, .settings]
        default:
            return [.overview, .settings]
        }
    }

    /// 1:1 module behind each panel section (title, feature name, availability).
    var module: AtlasModule {
        switch self {
        case .sceneCenter: return .sceneSystem
        case .audioHub: return .audioHub
        case .flowInbox: return .flowInbox
        case .screenshot: return .screenshot
        case .monitoring: return .monitoring
        case .clipboard: return .clipboard
        case .privacy: return .privacy
        case .aiLoad: return .aiLoadMonitor
        case .scratchpad: return .scratchpad
        case .systemUtilities: return .systemUtilities
        case .tokenBar: return .tokenbar
        case .windowManager: return .windowManager
        case .colorPicker: return .colorPicker
        case .ddcControl: return .ddcControl
        case .calendar: return .calendar
        case .networkMonitor: return .networkMonitor
        case .appAudio: return .appAudio
        case .fnKey: return .fnKey
        case .totp: return .totp
        case .pomodoro: return .pomodoro
        case .subtitles: return .subtitles
        case .textExpansion: return .textExpansion
        case .hosts: return .hosts
        case .browserRouter: return .browserRouter
        case .envManager: return .envManager
        case .diskUsage: return .diskUsage
        case .proxy: return .proxy
        case .rss: return .rss
        case .quickSwitches: return .quickSwitches
        case .chapterMarker: return .chapterMarker
        case .appCleaner: return .appCleaner
        case .aspectGuide: return .aspectGuide
        case .dragShelf: return .dragShelf
        case .batteryHealth: return .batteryHealth
        case .watermark: return .watermark
        case .obsControl: return .obsControl
        case .teleprompter: return .teleprompter
        case .webWallpaper: return .webWallpaper
        case .keyboardDisplay: return .keyboardDisplay
        case .scrollSmoothing: return .scrollSmoothing
        case .gifProcessing: return .gifProcessing
        case .altTab: return .altTab
        case .colorSampler: return .colorSampler
        case .recordingIndicator: return .recordingIndicator
        case .soundFeedback: return .soundFeedback
        case .keyboardSounds: return .keyboardSounds
        case .audioMeter: return .audioMeter
        case .audioRecording: return .audioRecording
        case .lanTransfer: return .lanTransfer
        case .translation: return .translation
        case .bluetoothBattery: return .bluetoothBattery
        case .noiseGate: return .noiseGate
        case .packetMonitor: return .packetMonitor
        case .nowPlaying: return .nowPlaying
        case .liveCaption: return .liveCaption
        case .plugins: return .plugins
        case .notch: return .notch
        case .transcription: return .transcription
        case .recordingEditor: return .recordingEditor
        case .scripting: return .scripting
        }
    }
}
