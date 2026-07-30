import SwiftUI

struct AppearanceSettingsView: View {
    @Binding var shellThemeRaw: String
    @ObservedObject private var menuBarIcon = MenuBarIconStore.shared
    @ObservedObject private var dockIcon = DockIconStore.shared

    var body: some View {
        Form {
            Section(loc("主题", "Theme")) {
                ShellThemePickerPanel(
                    selectionRaw: $shellThemeRaw,
                    onSelect: {},
                    fixedWidth: false
                )
            }
            Section(loc("菜单栏图标", "Menu Bar Icon")) {
                Picker(
                    loc("图标", "Icon"),
                    selection: Binding(
                        get: { menuBarIcon.presetID },
                        set: { selected in
                            if let selected {
                                menuBarIcon.selectPreset(selected)
                            } else {
                                menuBarIcon.restoreDefault()
                            }
                        }
                    )
                ) {
                    Text(loc("默认", "Default")).tag(String?.none)
                    ForEach(MenuBarIconStore.presets, id: \.id) { preset in
                        Label(preset.id, systemImage: preset.symbol)
                            .tag(Optional(preset.id))
                    }
                }
            }
            Section(loc("Dock 图标", "Dock Icon")) {
                Picker(
                    loc("图标", "Icon"),
                    selection: Binding(
                        get: { dockIcon.presetID },
                        set: { dockIcon.select($0) }
                    )
                ) {
                    Text(loc("默认", "Default")).tag(String?.none)
                    ForEach(DockIconStore.presets, id: \.id) { preset in
                        Text(preset.id).tag(Optional(preset.id))
                    }
                }
            }
        }
        .formStyle(.grouped)
    }
}
