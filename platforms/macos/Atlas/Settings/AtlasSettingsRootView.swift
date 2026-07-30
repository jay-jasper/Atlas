import SwiftUI

@MainActor
struct AtlasSettingsRootView: View {
    @ObservedObject var paletteState: CommandPaletteState
    @ObservedObject var permissionCenter: ToolPermissionCenter
    @ObservedObject var resourceManager: ResourcePackManager
    @ObservedObject var diagnostics: ToolDiagnosticsCenter

    let settingsRegistry: ToolSettingsRegistry
    private let searchIndex: SettingsSearchIndex

    @StateObject private var navigation = SettingsNavigation()
    @State private var query = ""
    @AppStorage("atlas.shell.theme") private var shellThemeRaw = ShellThemeKind.plain.rawValue

    init(
        settingsRegistry: ToolSettingsRegistry,
        permissionCenter: ToolPermissionCenter,
        resourceManager: ResourcePackManager,
        diagnostics: ToolDiagnosticsCenter,
        paletteState: CommandPaletteState
    ) {
        self.settingsRegistry = settingsRegistry
        self.permissionCenter = permissionCenter
        self.resourceManager = resourceManager
        self.diagnostics = diagnostics
        self.paletteState = paletteState
        searchIndex = SettingsSearchIndex.make(settingsRegistry: settingsRegistry)
    }

    init(platform: ToolPlatform, paletteState: CommandPaletteState) {
        self.init(
            settingsRegistry: platform.settingsRegistry,
            permissionCenter: platform.permissionCenter,
            resourceManager: platform.resourceManager,
            diagnostics: platform.diagnostics,
            paletteState: paletteState
        )
    }

    private var searchResults: [SettingsSearchResult] {
        searchIndex.search(query)
    }

    var body: some View {
        NavigationSplitView {
            List(selection: $navigation.selection) {
                if !query.isEmpty {
                    Section(settingsText(.searchResults)) {
                        ForEach(searchResults) { result in
                            Label(result.title, systemImage: result.destination.systemImage)
                                .tag(result.destination)
                        }
                    }
                }

                Section(settingsText(.settingsSection)) {
                    ForEach(SettingsDestination.global) { destination in
                        Label(destination.title, systemImage: destination.systemImage)
                            .tag(destination)
                    }
                }

                Section(settingsText(.toolsSection)) {
                    ForEach(settingsRegistry.registeredToolIDs, id: \.self) { toolID in
                        let destination = SettingsDestination.tool(toolID)
                        Label(destination.title, systemImage: destination.systemImage)
                            .tag(destination)
                    }
                }
            }
            .navigationSplitViewColumnWidth(min: 220, ideal: 250)
            .searchable(
                text: $query,
                placement: .sidebar,
                prompt: settingsText(.searchPrompt)
            )
            .accessibilityLabel(settingsText(.navigationAccessibility))
        } detail: {
            detail(for: navigation.selection)
                .navigationTitle(navigation.selection.title)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder
    private func detail(for destination: SettingsDestination) -> some View {
        switch destination {
        case .general:
            GeneralSettingsView()
        case .appearance:
            AppearanceSettingsView(shellThemeRaw: $shellThemeRaw)
        case .launcher:
            LauncherSettingsView(paletteState: paletteState)
        case .permissions:
            PermissionsSettingsView(permissionCenter: permissionCenter)
        case .storage:
            StorageSettingsView(resourceManager: resourceManager)
        case .diagnostics:
            DiagnosticsSettingsView(diagnostics: diagnostics)
        case .about:
            AboutSettingsView()
        case let .tool(toolID):
            if let descriptor = settingsRegistry.descriptor(for: toolID) {
                ScrollView {
                    descriptor.makeView()
                        .padding()
                        .frame(maxWidth: 720, alignment: .leading)
                }
            } else {
                ContentUnavailableView(
                    settingsText(.unavailable),
                    systemImage: "gearshape"
                )
            }
        }
    }
}
