import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

@MainActor
final class WorkspaceViewModel: ObservableObject {
    @Published var draft: WorkflowDraft?
    @Published var saving = false
    @Published var editingPrompt = false
    @Published var showingModelSettings = false
    @Published private(set) var catalog = ModelCatalog()
    @Published private(set) var checkingEngine = false
    @Published private(set) var catalogError: String?
    private(set) var settingsService: ModelSettingsService?
    var preview: WorkflowImportPreview? { draft?.preview }
    var busy: Bool { loading != nil || saving || editingPrompt || showingModelSettings }
    var canUndo: Bool { !busy && draft?.canUndo == true }
    var canRedo: Bool { !busy && draft?.canRedo == true }
    var canSave: Bool { !busy && draft != nil }

    func undo() { if canUndo { draft?.undo() } }
    func redo() { if canRedo { draft?.redo() } }
    func canEdit(_ id: String) -> Bool { !busy && draft?.canEdit(id) == true }
    func move(_ id: String, to position: WorkflowPosition) {
        if canEdit(id) { draft?.move(id, to: position) }
    }

    func reorderImages(_ id: String, from: Int, to: Int) {
        guard canEdit(id) else { return }
        do {
            try draft?.reorderImages(id, from: from, to: to)
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func renameSelected() {
        guard let node = selectedNode, canEdit(node.id) else { return }
        let panel = NSAlert()
        panel.messageText = "重命名节点"
        let input = NSTextField(string: node.label)
        input.frame = NSRect(x: 0, y: 0, width: 280, height: 24)
        panel.accessoryView = input
        panel.window.initialFirstResponder = input
        panel.addButton(withTitle: "确定")
        panel.addButton(withTitle: "取消")
        if panel.runModal() == .alertFirstButtonReturn {
            let name = input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty, !WorkflowInspector.isLocalAssetURL(name),
                  !WorkflowInspector.isLocalAssetURL(node.label) else {
                errorMessage = "名称不能为空，素材路径也不能用作节点名称。"
                return
            }
            errorMessage = nil
            draft?.rename(node.id, to: name)
        }
    }

    func confirmDiscard() -> Bool {
        if saving || editingPrompt || showingModelSettings {
            NSSound.beep()
            return false
        }
        guard draft?.isModified == true else { return true }
        let panel = NSAlert()
        panel.messageText = "放弃尚未保存的修改？"
        panel.informativeText = "选择“继续编辑”后，可按 ⇧⌘S 另存副本。"
        panel.addButton(withTitle: "继续编辑")
        panel.addButton(withTitle: "放弃修改").hasDestructiveAction = true
        return panel.runModal() == .alertSecondButtonReturn
    }

    func saveCopy() {
        guard let draft, canSave, let sourceFileName else { return }
        let panel = NSSavePanel()
        panel.title = "另存工作流副本"
        panel.message = "请选择新文件名，已有文件将受到保护。"
        panel.allowedContentTypes = draft.isArchive ? [.zip] : [.json]
        let stem = (sourceFileName as NSString).deletingPathExtension
        panel.nameFieldStringValue = stem + "-副本" + (draft.isArchive ? ".zip" : ".json")
        guard panel.runModal() == .OK, let url = panel.url else { return }
        saving = true
        errorMessage = nil
        Task {
            defer { saving = false }
            do {
                try await Task.detached(priority: .userInitiated) { try draft.writeCopy(to: url) }.value
                self.draft?.markSaved()
                self.sourceFileName = url.lastPathComponent
            } catch POSIXError.EEXIST {
                errorMessage = "文件已存在。请换一个名称另存副本。"
            } catch {
                errorMessage = "无法另存副本。" + error.localizedDescription
            }
        }
    }

    @Published var thumbnails: [String: NSImage] = [:]
    @Published var loading: String?
    @Published var engineStatus = "未连接"
    private var importTask: Task<Void, Never>?
    private var requestID = UUID()
    private let engine: EngineProcess
    private let providerKeys: any ProviderKeyStore

    func connectEngine() async {
        guard !checkingEngine else { return }
        checkingEngine = true
        catalogError = nil
        defer { checkingEngine = false }
        engineStatus = "连接中…"
        do {
            let connection: RunningEngineConnection
            if let current = engine.currentConnection, !current.isExternalDebugEngine {
                connection = current
            } else {
                connection = try await engine.startBundled(storageLayout: storageLayout)
            }
            let client = StudioAPIClient(baseURL: connection.baseURL, sessionToken: connection.sessionToken,
                                         session: URLSession(configuration: .ephemeral))
            let status = try await client.fetchStatus()
            guard status.processInstanceId == connection.processInstanceId, status.sessionAuthEnabled == true else {
                throw StudioAPIError.handshakeMismatch
            }
            let service = ModelSettingsService(client: client, keys: providerKeys)
            let loaded = try await service.load()
            settingsService = service
            catalog = loaded
            engineStatus = "已连接 · 端口 " + String(connection.port)
        } catch {
            settingsService = nil
            catalog = ModelCatalog()
            engineStatus = "未连接"
            catalogError = error.localizedDescription
            if (error as? URLError)?.code == .cannotConnectToHost { engine.stop() }
        }
    }

    func applyCatalog(_ value: ModelCatalog) {
        catalog = value
        catalogError = nil
    }

    func chooseModel(_ id: String, for node: String) {
        guard canEdit(node) else { return }
        do {
            try draft?.selectModel(id, for: node, catalog: catalog)
            errorMessage = nil
        } catch { errorMessage = error.localizedDescription }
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

    init(storageLayout: MacNativeStorageLayout = .defaultLayout(), engine: EngineProcess = EngineProcess(),
         providerKeys: any ProviderKeyStore = KeychainProviderKeys()) {
        self.engine = engine
        self.providerKeys = providerKeys
        self.storageLayout = storageLayout
        self.legacyLibrary = storageLayout.probeLegacyElectronLibrary()
    }

    func openImportPanel() {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.title = "打开工作流副本（JSON / ZIP）"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [.json, .zip]

        if panel.runModal() == .OK, let url = panel.url {
            openCopy(from: url)
        }
    }

    func cancelImport() {
        requestID = UUID()
        importTask?.cancel()
        importTask = nil
        loading = nil
    }

    func openCopy(from fileURL: URL) {
        guard confirmDiscard() else { return }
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
                self.draft = WorkflowDraft(result)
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
    weak var model: WorkspaceViewModel?
    var reopen: (() -> Void)?

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if model?.confirmDiscard() == false {
            reopen?()
            return .terminateCancel
        }
        model?.shutdown()
        return .terminateNow
    }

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
    @Environment(\.openWindow) private var openWindow
    @StateObject private var model = WorkspaceViewModel()

    var body: some Scene {
        Window("SueLr Studio for Mac", id: "workspace") {
            MainWorkspaceView(model: model)
                .onAppear {
                    appDelegate.model = model
                    appDelegate.reopen = { [openWindow] in openWindow(id: "workspace") }
                }
                .preferredColorScheme(model.isDarkAppearance ? .dark : .light)
                .frame(minWidth: 1024, minHeight: 680)
        }
        .commands {
            CommandGroup(replacing: .appSettings) {
                Button("模型设置…") { model.showingModelSettings = true }
                    .keyboardShortcut(",").disabled(model.busy)
            }
            CommandGroup(replacing: .newItem) {
                Button("打开工作流副本（JSON / ZIP）…") {
                    model.openImportPanel()
                }
                .keyboardShortcut("o", modifiers: [.command])
                .disabled(model.busy)
            }
            CommandGroup(replacing: .saveItem) {
                Button("另存副本…", action: model.saveCopy)
                    .keyboardShortcut("s", modifiers: [.shift, .command])
                    .disabled(!model.canSave)
            }
            CommandGroup(replacing: .undoRedo) {
                Button("撤销") {
                    if model.editingPrompt || model.showingModelSettings { NSApp.keyWindow?.undoManager?.undo() } else { model.undo() }
                }.keyboardShortcut("z").disabled(!model.editingPrompt && !model.showingModelSettings && !model.canUndo)
                Button("重做") {
                    if model.editingPrompt || model.showingModelSettings { NSApp.keyWindow?.undoManager?.redo() } else { model.redo() }
                }.keyboardShortcut("z", modifiers: [.shift, .command]).disabled(!model.editingPrompt && !model.showingModelSettings && !model.canRedo)
            }
            CommandMenu("工作流") {
                Button("分组所选节点（待开放）") {}
                    .keyboardShortcut("g", modifiers: [.option])
                    .disabled(true)
                Button("运行工作流（待开放）") {}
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
