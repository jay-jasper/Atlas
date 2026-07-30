import SwiftUI

struct StorageSettingsView: View {
    @ObservedObject var resourceManager: ResourcePackManager

    private var totalBytes: UInt64 {
        GeneratedResourceCatalog.all.reduce(0) { $0 + $1.sizeBytes }
    }

    var body: some View {
        Form {
            Section(loc("按需资源", "On-demand Resources")) {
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
                            ? loc("已安装", "Installed")
                            : loc("未安装", "Not installed"))
                            .foregroundStyle(.secondary)
                    }
                }
            }
            Section(loc("最大下载量", "Maximum Download Size")) {
                Text(ByteCountFormatter.string(
                    fromByteCount: Int64(totalBytes),
                    countStyle: .file
                ))
            }
        }
        .formStyle(.grouped)
    }
}
