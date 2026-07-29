import Foundation

/// Where a tool keeps something that uninstalling should remove. Declarative
/// rather than closures so the sizes can be summed and every entry tested.
enum ToolDataLocation: Equatable {
    case defaults(keys: [String])
    case defaultsPrefix(String)
    case directory(relativePath: String)
    case file(relativePath: String)
    case keychain(service: String)
}

/// One built-in tool as the store presents it.
struct OfficialTool: Identifiable {
    let module: AtlasModule
    let summary: String
    let category: ShellToolGroup
    let icon: String
    var permissions: [ToolPermission] = []
    var settingsSection: ToolSection?
    /// Always cleared on uninstall.
    var settingsLocations: [ToolDataLocation] = []
    /// Cleared only when the user opts in.
    var dataLocations: [ToolDataLocation] = []

    var id: String { module.featureName }
    var title: String { module.localizedTitle }
}

/// The store's source of truth. Every registered feature appears exactly once;
/// `OfficialToolCatalogTests` fails the build if that stops being true, so a
/// feature can never be registered yet unreachable.
enum OfficialToolCatalog {
    static let all: [OfficialTool] = [
        OfficialTool(
            module: .aiLoadMonitor,
            summary: "本机 AI 进程的 CPU、内存与显存占用",
            category: .systemMonitor,
            icon: "brain",
            settingsSection: .aiLoad
        ),
        OfficialTool(
            module: .altTab,
            summary: "Windows 风格的窗口切换器",
            category: .windowing,
            icon: "rectangle.stack",
            permissions: [.accessibility],
            settingsSection: .altTab
        ),
        OfficialTool(
            module: .appAudio,
            summary: "按应用单独调节音量与输出设备",
            category: .audio,
            icon: "speaker.wave.2",
            settingsSection: .appAudio
        ),
        OfficialTool(
            module: .appCleaner,
            summary: "卸载应用时一并清除残留文件",
            category: .systemTools,
            icon: "trash",
            settingsSection: .appCleaner
        ),
        OfficialTool(
            module: .aspectGuide,
            summary: "屏幕上的宽高比参考线",
            category: .windowing,
            icon: "aspectratio",
            permissions: [.screenRecording],
            settingsSection: .aspectGuide
        ),
        OfficialTool(
            module: .audioHub,
            summary: "输入输出设备切换与音量总控",
            category: .audio,
            icon: "waveform",
            settingsSection: .audioHub
        ),
        OfficialTool(
            module: .audioMeter,
            summary: "实时输入输出电平表",
            category: .audio,
            icon: "waveform.path.ecg",
            permissions: [.microphone],
            settingsSection: .audioMeter
        ),
        OfficialTool(
            module: .audioRecording,
            summary: "录制系统或麦克风音频",
            category: .audio,
            icon: "mic.circle",
            permissions: [.microphone],
            settingsSection: .audioRecording,
            dataLocations: [.directory(relativePath: "Recordings")]
        ),
        OfficialTool(
            module: .automation,
            summary: "自定义脚本与动作编排",
            category: .systemTools,
            icon: "gearshape.2"
        ),
        OfficialTool(
            module: .batteryHealth,
            summary: "电池循环次数、健康度与充电记录",
            category: .hardware,
            icon: "battery.100",
            settingsSection: .batteryHealth
        ),
        OfficialTool(
            module: .bluetoothBattery,
            summary: "蓝牙设备电量列表",
            category: .hardware,
            icon: "antenna.radiowaves.left.and.right",
            settingsSection: .bluetoothBattery
        ),
        OfficialTool(
            module: .browserRouter,
            summary: "按规则把链接分流到不同浏览器",
            category: .network,
            icon: "safari",
            settingsSection: .browserRouter,
            settingsLocations: [.defaultsPrefix("Atlas.BrowserRouter")]
        ),
        OfficialTool(
            module: .calendar,
            summary: "月历与农历,显示当日事件",
            category: .productivity,
            icon: "calendar",
            permissions: [.calendar],
            settingsSection: .calendar
        ),
        OfficialTool(
            module: .chapterMarker,
            summary: "录制时打章节标记",
            category: .captureRecording,
            icon: "bookmark",
            settingsSection: .chapterMarker
        ),
        OfficialTool(
            module: .clipboard,
            summary: "剪贴板历史与再次粘贴",
            category: .productivity,
            icon: "doc.on.clipboard",
            settingsSection: .clipboard,
            settingsLocations: [.defaultsPrefix("Atlas.ClipboardHistory")],
            dataLocations: [.file(relativePath: "clipboard-history.json")]
        ),
        OfficialTool(
            module: .colorPicker,
            summary: "屏幕取色并复制为多种格式",
            category: .color,
            icon: "eyedropper",
            permissions: [.screenRecording],
            settingsSection: .colorPicker
        ),
        OfficialTool(
            module: .colorSampler,
            summary: "放大镜式像素取样",
            category: .color,
            icon: "eyedropper.halffull",
            permissions: [.screenRecording],
            settingsSection: .colorSampler
        ),
        OfficialTool(
            module: .ddcControl,
            summary: "通过 DDC 调节外接显示器亮度",
            category: .hardware,
            icon: "display",
            settingsSection: .ddcControl
        ),
        OfficialTool(
            module: .diskUsage,
            summary: "磁盘占用扫描与大文件定位",
            category: .hardware,
            icon: "internaldrive",
            settingsSection: .diskUsage
        ),
        OfficialTool(
            module: .dragShelf,
            summary: "临时暂存拖拽中的文件",
            category: .windowing,
            icon: "tray.and.arrow.down",
            permissions: [.accessibility],
            settingsSection: .dragShelf
        ),
        OfficialTool(
            module: .envManager,
            summary: "管理 shell 环境变量",
            category: .systemTools,
            icon: "terminal",
            settingsSection: .envManager,
            settingsLocations: [.defaultsPrefix("Atlas.EnvManager")]
        ),
        OfficialTool(
            module: .flowInbox,
            summary: "快速收集想法的流转收件箱",
            category: .productivity,
            icon: "tray.full",
            settingsSection: .flowInbox,
            settingsLocations: [.defaultsPrefix("Atlas.FlowInbox")]
        ),
        OfficialTool(
            module: .fnKey,
            summary: "控制 Fn 键的行为",
            category: .inputFeedback,
            icon: "function",
            permissions: [.accessibility],
            settingsSection: .fnKey
        ),
        OfficialTool(
            module: .gifProcessing,
            summary: "GIF 录制、压缩与裁剪",
            category: .captureRecording,
            icon: "square.stack.3d.down.forward",
            permissions: [.screenRecording],
            settingsSection: .gifProcessing,
            dataLocations: [.directory(relativePath: "GIFs")]
        ),
        OfficialTool(
            module: .hosts,
            summary: "编辑与切换 hosts 配置",
            category: .systemTools,
            icon: "list.bullet.rectangle",
            settingsSection: .hosts,
            settingsLocations: [.defaultsPrefix("Atlas.Hosts")]
        ),
        OfficialTool(
            module: .keyboardDisplay,
            summary: "屏幕上显示按键,录屏演示用",
            category: .inputFeedback,
            icon: "keyboard",
            permissions: [.accessibility],
            settingsSection: .keyboardDisplay
        ),
        OfficialTool(
            module: .keyboardSounds,
            summary: "为按键添加打字音效",
            category: .inputFeedback,
            icon: "speaker.wave.1",
            permissions: [.accessibility],
            settingsSection: .keyboardSounds
        ),
        OfficialTool(
            module: .lanTransfer,
            summary: "局域网内互传文件",
            category: .network,
            icon: "arrow.up.arrow.down.circle",
            settingsSection: .lanTransfer
        ),
        OfficialTool(
            module: .liveCaption,
            summary: "实时语音转字幕",
            category: .speech,
            icon: "captions.bubble",
            permissions: [.screenRecording, .microphone, .speechRecognition],
            settingsSection: .liveCaption
        ),
        OfficialTool(
            module: .monitoring,
            summary: "CPU、内存、网络速率总览",
            category: .systemMonitor,
            icon: "gauge",
            settingsSection: .monitoring,
            settingsLocations: [.defaultsPrefix("Atlas.Monitoring")]
        ),
        OfficialTool(
            module: .networkMonitor,
            summary: "上下行速率与连接状态",
            category: .network,
            icon: "network",
            settingsSection: .networkMonitor
        ),
        OfficialTool(
            module: .noiseGate,
            summary: "麦克风噪声门限",
            category: .audio,
            icon: "waveform.slash",
            permissions: [.microphone],
            settingsSection: .noiseGate
        ),
        OfficialTool(
            module: .notch,
            summary: "刘海区域的信息与交互",
            category: .windowing,
            icon: "rectangle.topthird.inset.filled",
            settingsSection: .notch
        ),
        OfficialTool(
            module: .nowPlaying,
            summary: "当前播放媒体的控制",
            category: .audio,
            icon: "play.circle",
            settingsSection: .nowPlaying
        ),
        OfficialTool(
            module: .obsControl,
            summary: "通过 WebSocket 控制 OBS",
            category: .captureRecording,
            icon: "dot.radiowaves.left.and.right",
            settingsSection: .obsControl,
            settingsLocations: [.defaultsPrefix("Atlas.OBS")]
        ),
        OfficialTool(
            module: .packetMonitor,
            summary: "抓取并查看网络数据包",
            category: .network,
            icon: "doc.text.magnifyingglass",
            settingsSection: .packetMonitor
        ),
        OfficialTool(
            module: .plugins,
            summary: "扩展与外部集成",
            category: .extensions,
            icon: "puzzlepiece.extension",
            settingsSection: .plugins
        ),
        OfficialTool(
            module: .pomodoro,
            summary: "番茄钟计时与休息提醒",
            category: .productivity,
            icon: "timer",
            settingsSection: .pomodoro,
            settingsLocations: [.defaultsPrefix("Atlas.Pomodoro")]
        ),
        OfficialTool(
            module: .privacy,
            summary: "摄像头、麦克风、定位访问审计",
            category: .systemMonitor,
            icon: "eye.trianglebadge.exclamationmark",
            settingsSection: .privacy,
            settingsLocations: [.defaultsPrefix("Atlas.PrivacyPulse")]
        ),
        OfficialTool(
            module: .proxy,
            summary: "系统代理开关与配置",
            category: .network,
            icon: "globe",
            settingsSection: .proxy,
            settingsLocations: [.defaultsPrefix("Atlas.Proxy")]
        ),
        OfficialTool(
            module: .quickSwitches,
            summary: "常用系统开关的快捷面板",
            category: .windowing,
            icon: "switch.2",
            permissions: [.accessibility],
            settingsSection: .quickSwitches
        ),
        OfficialTool(
            module: .recordingEditor,
            summary: "录屏后的裁剪与导出",
            category: .captureRecording,
            icon: "scissors",
            permissions: [.screenRecording],
            settingsSection: .recordingEditor,
            dataLocations: [.directory(relativePath: "Recordings")]
        ),
        OfficialTool(
            module: .recordingIndicator,
            summary: "录制状态指示器",
            category: .captureRecording,
            icon: "record.circle",
            permissions: [.screenRecording],
            settingsSection: .recordingIndicator
        ),
        OfficialTool(
            module: .rss,
            summary: "订阅与阅读 RSS 源",
            category: .productivity,
            icon: "dot.radiowaves.up.forward",
            settingsSection: .rss,
            settingsLocations: [.defaultsPrefix("Atlas.RSS")],
            dataLocations: [.file(relativePath: "rss-cache.json")]
        ),
        OfficialTool(
            module: .sceneSystem,
            summary: "按场景批量切换工具状态",
            category: .systemMonitor,
            icon: "square.grid.3x3",
            settingsSection: .sceneCenter,
            settingsLocations: [.defaultsPrefix("Atlas.Scene")]
        ),
        OfficialTool(
            module: .scratchpad,
            summary: "随手记的速记板",
            category: .productivity,
            icon: "note.text",
            settingsSection: .scratchpad,
            settingsLocations: [.defaultsPrefix("Atlas.Scratchpad")],
            dataLocations: [.directory(relativePath: "Scratchpad")]
        ),
        OfficialTool(
            module: .screenshot,
            summary: "区域、窗口、滚动截图与标注",
            category: .captureRecording,
            icon: "camera.viewfinder",
            permissions: [.screenRecording],
            settingsSection: .screenshot,
            settingsLocations: [.defaultsPrefix("Atlas.Screenshot")],
            dataLocations: [.directory(relativePath: "Screenshots")]
        ),
        OfficialTool(
            module: .scripting,
            summary: "运行自定义脚本",
            category: .extensions,
            icon: "chevron.left.forwardslash.chevron.right",
            settingsSection: .scripting
        ),
        OfficialTool(
            module: .scrollSmoothing,
            summary: "平滑鼠标滚轮滚动",
            category: .windowing,
            icon: "scroll",
            permissions: [.accessibility],
            settingsSection: .scrollSmoothing
        ),
        OfficialTool(
            module: .skills,
            summary: "可复用的任务技能库",
            category: .productivity,
            icon: "sparkles"
        ),
        OfficialTool(
            module: .soundFeedback,
            summary: "操作反馈音效",
            category: .inputFeedback,
            icon: "bell",
            settingsSection: .soundFeedback
        ),
        OfficialTool(
            module: .subtitles,
            summary: "字幕文件生成与编辑",
            category: .speech,
            icon: "captions.bubble",
            permissions: [.screenRecording],
            settingsSection: .subtitles,
            dataLocations: [.directory(relativePath: "Subtitles")]
        ),
        OfficialTool(
            module: .systemUtilities,
            summary: "端口查询、进程管理等系统工具",
            category: .systemMonitor,
            icon: "wrench.adjustable",
            settingsSection: .systemUtilities
        ),
        OfficialTool(
            module: .teleprompter,
            summary: "悬浮提词器",
            category: .captureRecording,
            icon: "text.viewfinder",
            settingsSection: .teleprompter
        ),
        OfficialTool(
            module: .textExpansion,
            summary: "输入缩写自动展开为片段",
            category: .productivity,
            icon: "text.append",
            permissions: [.accessibility],
            settingsSection: .textExpansion,
            settingsLocations: [.defaultsPrefix("Atlas.TextExpansion")]
        ),
        OfficialTool(
            module: .tokenbar,
            summary: "AI 用量与额度统计",
            category: .systemMonitor,
            icon: "chart.bar",
            settingsSection: .tokenBar,
            settingsLocations: [.defaultsPrefix("Atlas.TokenBar")],
            dataLocations: [.file(relativePath: "tokenbar-ledger.json")]
        ),
        OfficialTool(
            module: .totp,
            summary: "两步验证动态口令",
            category: .productivity,
            icon: "lock.shield",
            settingsSection: .totp,
            settingsLocations: [.defaultsPrefix("Atlas.TOTP")],
            dataLocations: [.keychain(service: "ai.atlas.totp")]
        ),
        OfficialTool(
            module: .transcription,
            summary: "音频转写为文字",
            category: .speech,
            icon: "waveform.and.mic",
            permissions: [.microphone, .speechRecognition],
            settingsSection: .transcription,
            dataLocations: [.directory(relativePath: "Transcripts")]
        ),
        OfficialTool(
            module: .translation,
            summary: "划词与截图翻译",
            category: .speech,
            icon: "character.bubble",
            settingsSection: .translation,
            settingsLocations: [.defaultsPrefix("Atlas.Translation")]
        ),
        OfficialTool(
            module: .watermark,
            summary: "给截图录屏加水印",
            category: .captureRecording,
            icon: "drop",
            permissions: [.screenRecording],
            settingsSection: .watermark
        ),
        OfficialTool(
            module: .webWallpaper,
            summary: "网页作为动态壁纸",
            category: .windowing,
            icon: "photo.on.rectangle",
            settingsSection: .webWallpaper,
            settingsLocations: [.defaultsPrefix("Atlas.WebWallpaper")]
        ),
        OfficialTool(
            module: .windowManager,
            summary: "窗口网格布局与快捷排列",
            category: .windowing,
            icon: "macwindow.on.rectangle",
            permissions: [.accessibility],
            settingsSection: .windowManager,
            settingsLocations: [.defaultsPrefix("Atlas.WindowManagement")]
        ),
    ]

    private static let index: [String: OfficialTool] = Dictionary(
        uniqueKeysWithValues: all.map { ($0.id, $0) }
    )

    static func tool(for featureName: String) -> OfficialTool? {
        index[featureName]
    }
}
