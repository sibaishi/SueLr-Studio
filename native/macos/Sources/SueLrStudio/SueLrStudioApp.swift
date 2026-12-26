import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

@MainActor
final class WorkspaceViewModel: ObservableObject {
    @Published var preview: WorkflowImportPreview?
    @Published var thumbnails: [String: NSImage] = [:]
    @Published var loading: String?
    @Published var engineStatus = "未连接"
    private var importTask: Task<Void, Never>?
    private var requestID = UUID()
    private let engine = EngineProcess()
    private var checkingEngine = false

    func connectEngine() async {
        guard !checkingEngine else { return }
        checkingEngine = true
        defer { checkingEngine = false }
        engineStatus = "连接中…"
        do {
            let connection = try await engine.startBundled(storageLayout: storageLayout)
            engineStatus = "已连接 · 端口 " + String(connection.port)
        } catch {
            engineStatus = error.localizedDescription
        }
    }

    func shutdown() {
        cancelImport()
        engine.stop()
    }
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

    func cancelImport() {
        requestID = UUID()
        importTask?.cancel()
        importTask = nil
        loading = nil
    }

    func loadReadOnlyPreview(from fileURL: URL) {
        cancelImport()
        let id = requestID
        errorMessage = nil
        loading = "正在读取工作流…"
        importTask = Task { [weak self] in
            let worker = Task.detached(priority: .userInitiated) { [weak self] in
                try WorkflowImport.read(fileURL) { [weak self] stage in
                    Task { @MainActor in
                        guard let self, self.requestID == id, self.loading != nil else { return }
                        self.loading = stage
                    }
                }
            }
            do {
                let result = try await withTaskCancellationHandler {
                    try await worker.value
                } onCancel: { worker.cancel() }
                guard let self, self.requestID == id else { return }
                self.preview = result.preview
                self.orderedAssets = result.assets
                self.thumbnails = result.thumbnails.mapValues { NSImage(cgImage: $0, size: .zero) }
                self.sourceFileName = fileURL.lastPathComponent
                self.selectedNodeId = result.preview.document.nodes.first?.id
            } catch {
                guard let self, self.requestID == id else { return }
                self.errorMessage = error.localizedDescription
            }
            self?.cancelImport()
        }
    }

    var selectedNode: WorkflowNode? {
        guard let selectedNodeId, let preview else { return nil }
        return preview.document.nodes.first(where: { $0.id == selectedNodeId })
    }
}

final class NativeAppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}

@main
struct SueLrStudioApp: App {
    @NSApplicationDelegateAdaptor(NativeAppDelegate.self) private var appDelegate
    @StateObject private var model = WorkspaceViewModel()

    var body: some Scene {
        WindowGroup("SueLr Studio for Mac（只读预览）") {
            MainWorkspaceView(model: model)
                .onDisappear { model.shutdown() }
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
