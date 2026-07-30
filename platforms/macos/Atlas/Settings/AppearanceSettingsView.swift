import SwiftUI

struct AppearanceSettingsView: View {
    @Binding var shellThemeRaw: String
    @ObservedObject private var menuBarIcon = MenuBarIconStore.shared
    @ObservedObject private var dockIcon = DockIconStore.shared

    var body: some View {
        Form {
            Section(settingsText(.theme)) {
                ShellThemePickerPanel(
                    selectionRaw: $shellThemeRaw,
                    onSelect: {},
                    fixedWidth: false
                )
            }
            Section(settingsText(.menuBarIcon)) {
                Picker(
                    settingsText(.icon),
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
                    Text(settingsText(.defaultChoice)).tag(String?.none)
                    ForEach(MenuBarIconStore.presets, id: \.id) { preset in
                        Label(preset.id, systemImage: preset.symbol)
                            .tag(Optional(preset.id))
                    }
                }
            }
            Section(settingsText(.dockIcon)) {
                Picker(
                    settingsText(.icon),
                    selection: Binding(
                        get: { dockIcon.presetID },
                        set: { dockIcon.select($0) }
                    )
                ) {
                    Text(settingsText(.defaultChoice)).tag(String?.none)
                    ForEach(DockIconStore.presets, id: \.id) { preset in
                        Text(preset.id).tag(Optional(preset.id))
                    }
                }
            }
        }
        .formStyle(.grouped)
    }
}
