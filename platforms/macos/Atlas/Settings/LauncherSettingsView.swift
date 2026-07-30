import SwiftUI

struct LauncherSettingsView: View {
    @ObservedObject var paletteState: CommandPaletteState

    var body: some View {
        ScrollView {
            LauncherSettingsPanel(
                styleStore: paletteState.launcherStyleStore,
                quicklinks: paletteState.launcherQuicklinks,
                fallbacks: paletteState.launcherFallbacks,
                aliases: paletteState.launcherAliases,
                hotkeys: paletteState.launcherCommandHotkeys,
                hotkeyConflicts: paletteState.commandHotkeyConflicts,
                rootItems: { [weak controller = paletteState.controller] in
                    controller?.allRootItems() ?? []
                }
            )
            .padding()
        }
    }
}
