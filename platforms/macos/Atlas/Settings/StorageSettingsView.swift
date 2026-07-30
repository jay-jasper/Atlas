import SwiftUI

struct StorageSettingsView: View {
    @ObservedObject var resourceManager: ResourcePackManager

    private var totalBytes: UInt64 {
        GeneratedResourceCatalog.all.reduce(0) { $0 + $1.sizeBytes }
    }

    var body: some View {
        Form {
            Section(settingsText(.onDemandResources)) {
                ForEach(GeneratedResourceCatalog.all) { descriptor in
                    HStack {
                        VStack(alignment: .leading) {
                            Text(descriptor.id)
                            Text(ByteCountFormatter.string(
                                fromByteCount: Int64(descriptor.sizeBytes),
                                countStyle: .file
                            ))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(resourceManager.isInstalled(descriptor.id)
                            ? settingsText(.installed)
                            : settingsText(.notInstalled))
                            .foregroundStyle(.secondary)
                    }
                }
            }
            Section(settingsText(.maximumDownloadSize)) {
                Text(ByteCountFormatter.string(
                    fromByteCount: Int64(totalBytes),
                    countStyle: .file
                ))
            }
        }
        .formStyle(.grouped)
    }
}
