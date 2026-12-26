import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

@MainActor
final class WorkspaceViewModel: ObservableObject {
    @Published var preview: WorkflowImportPreview?
    @Published var archiveAssets: [String: InspectedArchiveAsset] = [:]
    @Published var orderedAssets: [InspectedArchiveAsset] = []
    @Published var selectedNodeId: String?
    @Published var sourceFileName: String?
    @Published var errorMessage: String?
    @Published var isDarkAppearance: Bool = true
    @Published var legacyLibrary: LegacyElectronLibrarySummary

    let storageLayout: MacNativeStorageLayout

    init(storageLayout: MacNativeStorageLayout = .defaultLayout()) {
        self.storageLayout = storageLayout
        self.legacyLibrary = storageLayout.probeLegacyElectronLibrary()
    }

    func openImportPanel() {
        let panel = NSOpenPanel()
        panel.title = "只读导入工作流预览（JSON / ZIP）"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [.json, .zip]

        if panel.runModal() == .OK, let url = panel.url {
            loadReadOnlyPreview(from: url)
        }
    }

    /// Reads a `.json` or `.zip` workflow completely read-only in memory: zero network calls, zero writes.
    func loadReadOnlyPreview(from fileURL: URL) {
        errorMessage = nil
        do {
            let data = try Data(contentsOf: fileURL)
            if fileURL.pathExtension.lowercased() == "zip" {
                let archive = try WorkflowArchiveInspector.inspectArchiveData(data)
                self.preview = archive.workflowPreview
                self.orderedAssets = archive.assets
                self.archiveAssets = Dictionary(uniqueKeysWithValues: archive.assets.map { ($0.url, $0) })
            } else {
                let inspected = try WorkflowInspector.inspectJSONData(data)
                self.preview = inspected
                self.orderedAssets = []
                self.archiveAssets = [:]
            }
            self.sourceFileName = fileURL.lastPathComponent
            self.selectedNodeId = self.preview?.document.nodes.first?.id
        } catch {
            self.errorMessage = error.localizedDescription
        }
    }

    var selectedNode: WorkflowNode? {
        guard let selectedNodeId, let preview else { return nil }
        return preview.document.nodes.first(where: { $0.id == selectedNodeId })
    }
}

@main
struct SueLrStudioApp: App {
    @StateObject private var model = WorkspaceViewModel()

    var body: some Scene {
        WindowGroup("SueLr Studio for Mac（只读预览）") {
            MainWorkspaceView(model: model)
                .preferredColorScheme(model.isDarkAppearance ? .dark : .light)
                .frame(minWidth: 1024, minHeight: 680)
        }
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("只读导入工作流（JSON / ZIP）…") {
                    model.openImportPanel()
                }
                .keyboardShortcut("o", modifiers: [.command])
            }
            CommandMenu("工作流") {
                Button("分组所选节点（待 M1 开放编辑）") {}
                    .keyboardShortcut("g", modifiers: [.option])
                    .disabled(true)
                Button("运行工作流（待 M1 开放执行）") {}
                    .keyboardShortcut(.return, modifiers: [.control, .shift])
                    .disabled(true)
            }
            CommandMenu("外观") {
                Button(model.isDarkAppearance ? "切换为浅色主题" : "切换为深色主题") {
                    model.isDarkAppearance.toggle()
                }
                .keyboardShortcut("t", modifiers: [.command, .shift])
            }
        }
    }
}
