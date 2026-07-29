import SwiftUI

/// 截图与录屏的具体设置(能力开关之外的部分):录屏参数、自动打码类别、捕获行为。
///
/// The recorder used to build `ScreenRecordingOptions` fresh on every launch, so
/// frame rate, audio and click highlights were unreachable; auto-redaction had
/// per-category options in the classifier with no way to set them.
struct ScreenshotCaptureSettingsView: View {
    @ObservedObject private var settings = ScreenshotSettings.shared

    private var displayTitles: [String] { ScreenRecordingDisplays.displayTitles() }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            captureSection
            recordingSection
            redactionSection
        }
    }

    // MARK: 捕获

    private var captureSection: some View {
        SettingsSection(title: loc("捕获", "Capture")) {
            SettingsRow(
                icon: "timer",
                tint: .orange,
                title: loc("延时", "Capture Delay"),
                description: loc("按下快捷键后等待的秒数。", "Seconds to wait after the shortcut fires.")
            ) {
                Picker("", selection: $settings.captureDelay) {
                    Text(loc("无", "None")).tag(0.0)
                    Text("3s").tag(3.0)
                    Text("5s").tag(5.0)
                    Text("10s").tag(10.0)
                    Text("30s").tag(30.0)
                }
                .labelsHidden()
                .frame(width: 120)
                .focusable(false)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "doc.on.clipboard",
                tint: .blue,
                title: loc("完成后复制", "Copy When Finished"),
                description: loc("标注完成后自动把结果放进剪贴板。", "Put the result on the clipboard when the editor closes.")
            ) {
                Toggle("", isOn: $settings.autoCopyOnFinish)
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.small)
                    .focusable(false)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "arrow.down.right.and.arrow.up.left",
                tint: .indigo,
                title: loc("按点尺寸导出", "Export at Point Size"),
                description: loc("Retina 截图导出为 1x,文件更小。", "Export Retina captures at 1x for smaller files.")
            ) {
                Toggle("", isOn: $settings.exportAtPointSize)
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.small)
                    .focusable(false)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "macwindow",
                tint: .teal,
                title: loc("窗口识别", "Detect Windows"),
                description: loc("拖拽选区时高亮鼠标下的窗口。", "Highlight the window under the pointer while selecting.")
            ) {
                Toggle("", isOn: $settings.detectWindows)
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.small)
                    .focusable(false)
            }
        }
    }

    // MARK: 录屏

    private var recordingSection: some View {
        SettingsSection(title: loc("录屏", "Screen Recording")) {
            SettingsRow(
                icon: "rectangle.dashed.badge.record",
                tint: .red,
                title: loc("录制范围", "Recording Scope"),
                description: loc("整屏录制,或每次先框选区域。", "Record a whole display, or pick a region each time.")
            ) {
                Picker("", selection: Binding(
                    get: { settings.recordingScope },
                    set: { settings.recordingScope = $0 }
                )) {
                    ForEach(ScreenRecordingScope.allCases) { scope in
                        Text(scope.title).tag(scope)
                    }
                }
                .labelsHidden()
                .frame(width: 140)
                .focusable(false)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "display",
                tint: .blue,
                title: loc("显示器", "Display"),
                description: loc("多屏时录哪一块。", "Which display to record when there is more than one.")
            ) {
                Picker("", selection: $settings.recordingDisplayIndex) {
                    Text(loc("跟随鼠标", "Follow mouse")).tag(-1)
                    ForEach(Array(displayTitles.enumerated()), id: \.offset) { index, title in
                        Text(title).tag(index)
                    }
                }
                .labelsHidden()
                .frame(width: 140)
                .focusable(false)
            }

            SettingsRowDivider()

            SettingsRow(
                icon: "speedometer",
                tint: .purple,
                title: loc("帧率", "Frame Rate"),
                description: loc("更高帧率更流畅,文件也更大。", "Higher is smoother and larger.")
            ) {
                Picker("", selection: $settings.recordingFrameRate) {
                    Text("30 fps").tag(30)
                    Text("60 fps").tag(60)
                }
                .labelsHidden()
                .frame(width: 140)
                .focusable(false)
            }

            SettingsRowDivider()

            recordingToggle(
                icon: "speaker.wave.2",
                tint: .green,
                title: loc("系统声音", "System Audio"),
                description: loc("录制扬声器输出。", "Record what the speakers play."),
                isOn: $settings.recordingSystemAudio
            )

            SettingsRowDivider()

            recordingToggle(
                icon: "mic",
                tint: .pink,
                title: loc("麦克风", "Microphone"),
                description: loc("加一条旁白音轨。", "Add a narration track."),
                isOn: $settings.recordingMicrophone
            )

            SettingsRowDivider()

            recordingToggle(
                icon: "cursorarrow.click",
                tint: .orange,
                title: loc("点击高亮", "Click Highlights"),
                description: loc("录制时给鼠标点击加涟漪(需辅助功能授权)。",
                                 "Ripple on click while recording (needs Accessibility)."),
                isOn: $settings.recordingClickHighlights
            )

            SettingsRowDivider()

            recordingToggle(
                icon: "keyboard",
                tint: .indigo,
                title: loc("按键叠加", "Keystroke Overlay"),
                description: loc("在画面底部显示按下的快捷键(需辅助功能授权)。",
                                 "Show pressed shortcuts at the bottom (needs Accessibility)."),
                isOn: $settings.recordingKeystrokes
            )

            SettingsRowDivider()

            SettingsRow(
                icon: "arrow.right.circle",
                tint: .teal,
                title: loc("录制完成后", "When Recording Ends"),
                description: loc("录屏写盘后自动做什么。", "What happens once the file is written.")
            ) {
                Picker("", selection: Binding(
                    get: { settings.recordingPostAction },
                    set: { settings.recordingPostAction = $0 }
                )) {
                    ForEach(ScreenRecordingPostAction.allCases) { action in
                        Text(action.title).tag(action)
                    }
                }
                .labelsHidden()
                .frame(width: 170)
                .focusable(false)
            }
        }
    }

    private func recordingToggle(
        icon: String,
        tint: Color,
        title: String,
        description: String,
        isOn: Binding<Bool>
    ) -> some View {
        SettingsRow(icon: icon, tint: tint, title: title, description: description) {
            Toggle("", isOn: isOn)
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.small)
                .focusable(false)
        }
    }

    // MARK: 自动打码

    private var redactionSection: some View {
        SettingsSection(title: loc("自动打码", "Auto Redaction")) {
            SettingsRow(
                icon: "eye.slash",
                tint: .red,
                title: loc("遮盖方式", "Censor Style"),
                description: loc("自动打码用哪种方式盖住命中区域。", "How auto-redaction covers a hit.")
            ) {
                Picker("", selection: Binding(
                    get: { settings.redactionStyle },
                    set: { settings.redactionStyle = $0 }
                )) {
                    ForEach(ScreenshotRedactionStyle.allCases) { style in
                        Text(style.title).tag(style)
                    }
                }
                .labelsHidden()
                .frame(width: 140)
                .focusable(false)
            }

            SettingsRowDivider()

            redactionToggle(
                title: loc("邮箱地址", "Email Addresses"),
                icon: "envelope",
                isOn: $settings.redactEmail
            )
            SettingsRowDivider()
            redactionToggle(
                title: loc("电话号码", "Phone Numbers"),
                icon: "phone",
                isOn: $settings.redactPhone
            )
            SettingsRowDivider()
            redactionToggle(
                title: loc("银行卡号", "Card Numbers"),
                icon: "creditcard",
                isOn: $settings.redactCardNumber
            )
            SettingsRowDivider()
            redactionToggle(
                title: loc("API 密钥", "API Keys"),
                icon: "key",
                isOn: $settings.redactAPIKey
            )
            SettingsRowDivider()
            redactionToggle(
                title: loc("IP 地址", "IP Addresses"),
                icon: "network",
                isOn: $settings.redactIPAddress
            )
            SettingsRowDivider()
            redactionToggle(
                title: loc("人脸", "Faces"),
                icon: "face.smiling",
                isOn: $settings.redactFaces
            )
        }
    }

    private func redactionToggle(
        title: String,
        icon: String,
        isOn: Binding<Bool>
    ) -> some View {
        SettingsRow(
            icon: icon,
            tint: .gray,
            title: title,
            description: loc("编辑器里「自动打码」会盖住这一类。",
                             "Auto Redact in the editor covers this category.")
        ) {
            Toggle("", isOn: isOn)
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.small)
                .focusable(false)
        }
    }
}
