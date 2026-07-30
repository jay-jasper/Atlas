import SwiftUI

struct DiagnosticsSettingsView: View {
    @ObservedObject var diagnostics: ToolDiagnosticsCenter

    var body: some View {
        List {
            if diagnostics.snapshots.isEmpty {
                ContentUnavailableView(
                    loc("暂无诊断", "No diagnostics"),
                    systemImage: "checkmark.circle"
                )
            }
            ForEach(diagnostics.snapshots.keys.sorted(), id: \.self) { toolID in
                if let snapshot = diagnostics.snapshots[toolID] {
                    Section(toolID) {
                        Text(snapshot.health.rawValue.capitalized)
                        ForEach(snapshot.issues, id: \.code) { issue in
                            VStack(alignment: .leading) {
                                Text(issue.code).font(.caption.monospaced())
                                Text(issue.message).font(.caption)
                            }
                        }
                    }
                }
            }
        }
    }
}
