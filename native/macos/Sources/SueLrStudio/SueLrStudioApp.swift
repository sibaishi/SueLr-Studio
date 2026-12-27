import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

enum InspectorTab: String, CaseIterable {
    case properties = "属性与参数"
    case results = "执行与结果"
}

enum CanvasViewportAction: Equatable {
    case zoomIn
    case zoomOut
    case resetZoom
    case fitToContent
    case focusNode(String)
    case panToCanvasPoint(CGPoint)
}

struct WorkflowImportReportContext: Identifiable {
    let id = UUID()
    let fileName: String
    let workflowName: String
    let nodeCount: Int
    let edgeCount: Int
    let assetCount: Int
    let issues: [WorkflowImportIssue]
    let missingAssetURLs: [String]
}

struct CanvasViewportCommand: Equatable {
    let id = UUID()
    let action: CanvasViewportAction
}

struct ResultComparisonContext: Identifiable {
    let id = UUID()
    let nodeId: String
    let nodeLabel: String
    let initialVersionId: String?
    let initialItemIndex: Int
}

struct CanvasNodeResultPreview {
    let versionCount: Int
    let activeVersionIndex: Int // 1-based display index (e.g. v2 of 3)
    let activeItemCount: Int
    let latestImage: NSImage?
    let latestImages: [NSImage]
    let imageURLs: [String]
    let latestText: String?
    let texts: [String]
    let videos: [(url: String, name: String)]
    let audios: [(url: String, name: String)]
    let latestKind: IONodeKind?
    let liveBundle: ResolvedNodeMediaBundle?
}

struct DraggedMediaItemPayload: Codable, Equatable {
    static let pasteboardPrefix = "suelr-media-drag:"

    let sourceNodeId: String
    let isOwnAttachment: Bool
    let attachmentIndex: Int?
    let slotId: String?
    let kind: IONodeKind
    let urlOrText: String
    let displayName: String

    init(
        sourceNodeId: String,
        isOwnAttachment: Bool,
        attachmentIndex: Int?,
        slotId: String? = nil,
        kind: IONodeKind,
        urlOrText: String,
        displayName: String
    ) {
        self.sourceNodeId = sourceNodeId
        self.isOwnAttachment = isOwnAttachment
        self.attachmentIndex = attachmentIndex
        self.slotId = slotId
        self.kind = kind
        self.urlOrText = urlOrText
        self.displayName = displayName
    }

    func encodeToPasteboardString() -> String {
        guard let data = try? JSONEncoder().encode(self) else { return "" }
        return Self.pasteboardPrefix + data.base64EncodedString()
    }

    static func decodeFromPasteboardString(_ raw: String) -> DraggedMediaItemPayload? {
        guard raw.hasPrefix(pasteboardPrefix) else { return nil }
        let b64 = String(raw.dropFirst(pasteboardPrefix.count))
        guard let data = Data(base64Encoded: b64) else { return nil }
        return try? JSONDecoder().decode(DraggedMediaItemPayload.self, from: data)
    }
}

struct ActivePanelMediaDrag {
    let payload: DraggedMediaItemPayload
    let previewImage: NSImage?
    var workspacePoint: CGPoint
    var actionHint: String
    let target: DraggedMediaItemPayload?
}

@MainActor
final class CanvasDropBridge {
    weak var canvasView: WorkflowCanvasNSView?

    func updateHover(workspacePoint: CGPoint?, isMediaPayload: Bool) {
        canvasView?.setExternalPanelDragHover(workspacePoint: workspacePoint, isMediaPayload: isMediaPayload)
    }

    func resolveDrop(workspacePoint: CGPoint) -> (canvasPosition: WorkflowPosition, targetNodeId: String?, targetNodeLabel: String?, targetNodeType: String?) {
        canvasView?.resolveExternalPanelDrop(workspacePoint: workspacePoint)
            ?? (WorkflowPosition(x: Double(workspacePoint.x), y: Double(workspacePoint.y)), nil, nil, nil)
    }
}

struct NodeQuickMediaSummary {
    let images: [ImageWorkspaceGalleryItem]
    let texts: [String]
    let audioOrVideoURLs: [(url: String, data: Data?, name: String)]
    let storyboardShotCount: Int
    let isMixedIO: Bool
}

struct WorkspaceTabItem: Identifiable {
    let id: UUID
    var name: String
    var isModified: Bool
    var draft: WorkflowDraft
    var currentProjectId: String?
    var sourceFileName: String?
    var results: WorkflowResultsStore
    var outputMediaByURL: [String: Data]
    var outputThumbnails: [String: NSImage]
    var selectedNodeIds: Set<String>
    var nodeRunStates: [String: String]
    var nodeDurationsMs: [String: Int] = [:]
    var nodeFailures: [String: NodeExecutionFailure] = [:]
    var runPhase: WorkflowRunPhase = .idle
    var activeRunId: String?
    var needsRunVerification = false
    var runStatusMessage: String?
    var executionLogs: [ExecutionLogEntry] = []
    var runHistory: [ExecutionRunRecord] = []
    var cachedOutputs: [String: (fingerprint: String, outputs: [String: JSONValue])] = [:]
    var hasUnsavedResults = false
}

@MainActor
final class WorkspaceViewModel: ObservableObject {
    @Published var draft: WorkflowDraft?
    @Published var saving = false
    @Published var editingPrompt = false
    @Published var showingModelSettings = false
    @Published var previewItem: MediaPreviewItem?
    @Published var comparisonContext: ResultComparisonContext?
    @Published var imageWorkspaceContext: NodeImageWorkspaceContext?
    @Published var imageStudioContext: ImageStudioLaunchContext?
    var imageStudioHasUnsavedChanges = false
    @Published var textWorkspaceContext: TextWorkspaceContext?
    @Published var showingWorkflowLibrary = false
    @Published var showingAssetLibrary = false
    @Published var showingExportModal = false
    @Published var importReportContext: WorkflowImportReportContext?
    @Published var showingOnboarding = false
    @Published var showingCommandPalette = false
    @Published var showingResultsDrawer = false
    var resultsDrawerVisible: Bool { showingResultsDrawer && !showingAssetLibrary }
    @Published var showingArrangePopover = false
    @Published var showingShortcutHelp = false
    @Published var nodePickerCanvasPosition: WorkflowPosition?
    @Published var nodePickerSourceNodeId: String?
    @Published var nodePickerTargetNodeId: String?
    @Published var nodePickerBatchSourceIds: Set<String>?
    @Published var selectedNodeScreenRect: CGRect?
    @Published var visibleCanvasRect: CGRect = .zero
    @Published var openTabs: [WorkspaceTabItem] = []
    @Published var activeTabId: UUID = UUID()
    @Published var canvasZoomPercent = 100
    @Published var canvasCommand: CanvasViewportCommand?
    @Published var runBannerDismissed = false
    @Published var snapToGrid = true
    @Published var activePanelMediaDrag: ActivePanelMediaDrag?
    let canvasDropBridge = CanvasDropBridge()

    func toggleResultsDrawer() {
        let visible = resultsDrawerVisible
        showingAssetLibrary = false
        showingResultsDrawer = !visible
    }

    var appVersionLabel: String {
        let short = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        if let short, !short.isEmpty {
            return "v\(short)"
        }
        if let devVersion = ProcessInfo.processInfo.environment["SUELR_NATIVE_DEV_VERSION"], !devVersion.isEmpty {
            return "v\(devVersion) · dev"
        }
        return "for Mac"
    }

    var workflowDisplayName: String {
        let name = preview?.document.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "未命名工作流" : name
    }
    @Published var selectedNodeIds: Set<String> = []
    @Published var selectedEdgeId: String?
    @Published var nodeRunStates: [String: String] = [:]
    @Published var nodeDurationsMs: [String: Int] = [:]
    @Published var nodeWarnings: [String: PreflightWarning] = [:]
    @Published var runPhase: WorkflowRunPhase = .idle
    @Published var activeRunId: String?
    @Published var runStatusMessage: String?
    @Published var lastRunDurationMs: Int?
    @Published var runStepProgress: String?
    @Published var needsRunVerification = false
    @Published var nodeProgressMessages: [String: String] = [:]
    @Published var nodeStreamingText: [String: String] = [:]
    @Published var nodeFailures: [String: NodeExecutionFailure] = [:]
    @Published var executionLogs: [ExecutionLogEntry] = []
    @Published var runHistory: [ExecutionRunRecord] = []
    @Published private(set) var recoveringVideoId: String?
    @Published private(set) var videoRecoveryMessage: String?
    @Published var showMiniMap: Bool = true
    private var cachedOutputsByNode: [String: (fingerprint: String, outputs: [String: JSONValue])] = [:]
    private var currentRunStartedAt: Int64?
    private var currentRunTotalSteps: Int = 0
    private var currentRunDoneSteps: Int = 0
    @Published var results = WorkflowResultsStore()
    private var hasUnsavedResults = false
    @Published var outputMediaByURL: [String: Data] = [:]
    @Published var outputThumbnails: [String: NSImage] = [:]
    @Published var currentProjectId: String?
    @Published var recentProjects: [RecentProjectEntry] = []
    @Published var recoverableDrafts: [RecoveredDraftSnapshot] = []
    var recoverableDraft: RecoveredDraftSnapshot? { recoverableDrafts.first }
    private var clipboard: WorkflowClipboardPayload?
    @Published private(set) var catalog = ModelCatalog()
    @Published private(set) var checkingEngine = false
    @Published private(set) var catalogError: String?
    private(set) var settingsService: ModelSettingsService?
    private(set) var apiClient: StudioAPIClient?
    private var executionService: WorkflowExecutionService?
    var hasExecutionService: Bool { executionService != nil }
    private var executionTask: Task<Void, Never>?
    private var autoSaveTasks: [UUID: Task<Void, Never>] = [:]
    private let autoSaveQueue = DispatchQueue(label: "studio.workflow-autosave", qos: .utility)
    private var statusVerificationTask: Task<Void, Never>?
    var projectStore: NativeProjectStore { NativeProjectStore(layout: storageLayout) }
    @Published private(set) var storageOperation: String?
    @Published private(set) var storageNotice: String?
    @Published private(set) var storageError: String?
    func dismissStorageNotice() { storageNotice = nil }
    var preview: WorkflowImportPreview? { draft?.preview }
    var isRunning: Bool { runPhase == .uploadingAssets || runPhase == .running || runPhase == .cancelling }
    var busy: Bool {
        loading != nil || saving || editingPrompt || showingModelSettings || isRunning
            || recoveringVideoId != nil || storageOperation != nil
    }
    var canUndo: Bool { !busy && draft?.canUndo == true }
    var canRedo: Bool { !busy && draft?.canRedo == true }
    var canSave: Bool { !busy && draft != nil }
    var canRunWorkflow: Bool { canRun(targetNodeId: nil) }

    func canRun(targetNodeId: String?) -> Bool {
        guard !busy, !needsRunVerification, storageLayout.isAvailable, let draft else { return false }
        let execution = ExecutionPayloadBuilder.executionPreview(draft: draft, targetNodeId: targetNodeId)
        return execution.canExecuteSafely && !execution.document.nodes.isEmpty
    }

    var selectedNodeId: String? {
        get { selectedNodeIds.count == 1 ? selectedNodeIds.first : nil }
        set {
            selectedNodeIds = newValue.map { [$0] } ?? []
        }
    }

    private func syncDraftAssets() {
        guard let draft else {
            orderedAssets = []
            thumbnails = [:]
            return
        }
        orderedAssets = draft.liveAssets()
        thumbnails = draft.thumbnails.mapValues { NSImage(cgImage: $0, size: .zero) }
        scheduleAutoDraftSave()
    }

    private func scheduleAutoDraftSave(immediate: Bool = false) {
        syncActiveTabMetadata()
        guard storageOperation == nil, storageLayout.isAvailable else { return }
        let tabId = activeTabId
        autoSaveTasks[tabId]?.cancel()
        guard let tab = openTabs.first(where: { $0.id == tabId }) else { return }
        if immediate {
            autoSaveTasks[tabId] = nil
            enqueueAutoDraft(tab)
            return
        }
        autoSaveTasks[tabId] = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(450))
            guard let self, !Task.isCancelled else { return }
            self.autoSaveTasks[tabId] = nil
            self.enqueueAutoDraft(tab)
        }
    }

    private func enqueueAutoDraft(_ tab: WorkspaceTabItem, completion: (@Sendable (Error?) -> Void)? = nil) {
        let store = projectStore
        let hasPendingRun = tab.needsRunVerification || [.uploadingAssets, .running, .cancelling].contains(tab.runPhase)
        let marker = hasPendingRun ? ActiveRunMarker(
            runId: tab.activeRunId ?? "", workflowId: tab.draft.preview.document.id, phase: tab.runPhase
        ) : nil
        let tabId = tab.id
        let draft = tab.draft
        let project = tab.currentProjectId
        let fileName = tab.sourceFileName ?? "\(tab.name).json"
        let results = tab.results
        let media = tab.outputMediaByURL
        let unsavedResults = tab.hasUnsavedResults
        autoSaveQueue.async {
            guard store.layout.isAvailable else {
                completion?(NativeLibraryTransfer.TransferError.sourceUnavailable)
                return
            }
            if !draft.isModified && !hasPendingRun && !unsavedResults {
                store.clearAutoDraft(tabId: tabId)
                completion?(nil)
                return
            }
            do {
                try store.saveAutoDraft(projectId: project, sourceFileName: fileName, draft: draft,
                                        results: results, outputMediaByURL: media, activeRun: marker, tabId: tabId,
                                        hasUnsavedResults: unsavedResults)
                completion?(nil)
            } catch {
                NSLog("工作流草稿保存失败：%@", error.localizedDescription)
                completion?(error)
            }
        }
    }

    private func clearTabDraft(_ id: UUID?) {
        let store = projectStore
        if let id { autoSaveTasks.removeValue(forKey: id)?.cancel() }
        autoSaveQueue.async { if store.layout.isAvailable { store.clearAutoDraft(tabId: id) } }
    }

    // MARK: - M1.5 Workflow Execution (with Preflight + DAG Incremental Cache + Logs/History)

    func appendLog(_ level: ExecutionLogLevel, nodeId: String? = nil, nodeLabel: String? = nil, message: String) {
        executionLogs.insert(
            ExecutionLogEntry(level: level, nodeId: nodeId, nodeLabel: nodeLabel, message: message),
            at: 0
        )
        if executionLogs.count > 200 {
            executionLogs = Array(executionLogs.prefix(200))
        }
    }

    func clearExecutionLogs() {
        executionLogs = []
    }

    func runWorkflow(targetNodeId: String? = nil, ignoreCache: Bool = false) {
        guard canRun(targetNodeId: targetNodeId), let currentDraft = draft else { return }
        if executionService == nil {
            guard !checkingEngine else { return }
            Task { [weak self] in
                guard let self else { return }
                let tabId = self.activeTabId
                await self.connectEngine()
                guard self.activeTabId == tabId else { return }
                if self.executionService != nil {
                    self.runWorkflow(targetNodeId: targetNodeId, ignoreCache: ignoreCache)
                } else {
                    self.errorMessage = self.catalogError ?? "未连接到本地引擎，无法执行。"
                }
            }
            return
        }
        let preflight = ExecutionPayloadBuilder.preflightValidate(
            document: currentDraft.preview.document, targetNodeId: targetNodeId, catalog: catalog
        )
        nodeWarnings = Dictionary(preflight.map { ($0.nodeId, $0) }, uniquingKeysWith: { first, _ in first })
        if !preflight.isEmpty {
            showingResultsDrawer = true
            runStatusMessage = "运行前预检发现 \(preflight.count) 项待处理问题，请先完善后再执行。"
            appendLog(.warning, message: "运行前预检拦截：\(preflight.map { "\($0.nodeLabel)：\($0.message)" }.joined(separator: "；"))")
            return
        }

        // Compute valid DAG incremental cached outputs for unchanged upstream nodes
        let currentFingerprints = ExecutionPayloadBuilder.computeNodeFingerprints(document: currentDraft.preview.document)
        var validCache: [String: [String: JSONValue]] = [:]
        if !ignoreCache {
            for (nid, cached) in cachedOutputsByNode {
                // Never reuse cache for the explicitly targeted node (user clicked "运行至此" on it!)
                if nid == targetNodeId { continue }
                if currentFingerprints[nid] == cached.fingerprint {
                    validCache[nid] = cached.outputs
                }
            }
        }

        errorMessage = nil
        activeRunId = nil
        nodeFailures = [:]
        nodeProgressMessages = [:]
        nodeStreamingText = [:]
        if targetNodeId == nil {
            nodeRunStates = [:]
            nodeDurationsMs = [:]
        } else if let targetNodeId {
            nodeRunStates[targetNodeId] = "running"
            nodeDurationsMs.removeValue(forKey: targetNodeId)
        }
        runPhase = .uploadingAssets
        runBannerDismissed = false
        showingResultsDrawer = true
        currentRunStartedAt = Int64(Date().timeIntervalSince1970 * 1000)
        currentRunTotalSteps = 0
        currentRunDoneSteps = 0
        runStepProgress = nil
        runStatusMessage = validCache.isEmpty ? "正在准备引擎与素材…" : "正在准备执行（复用 \(validCache.count) 个未改动上游缓存）…"
        appendLog(.info, message: targetNodeId == nil ? "开始运行完整工作流\(validCache.isEmpty ? "" : "（增量缓存 \(validCache.count) 步）")" : "开始运行至所选节点\(validCache.isEmpty ? "" : "（增量缓存 \(validCache.count) 步）")")

        executionTask = Task { [weak self] in
            guard let self else { return }
            if self.executionService == nil {
                await self.connectEngine()
            }
            guard let service = self.executionService else {
                self.runPhase = .failed
                self.runStatusMessage = "未连接到本地引擎，无法执行。"
                self.appendLog(.error, message: "未连接到本地引擎，执行中止。")
                return
            }

            self.runPhase = .running
            self.runStatusMessage = targetNodeId == nil ? "正在运行工作流…" : "正在运行至所选节点…"

            let outcome = await service.execute(
                draft: currentDraft,
                targetNodeId: targetNodeId,
                cachedNodeOutputs: validCache.isEmpty ? nil : validCache
            ) { [weak self] event in
                await MainActor.run {
                    self?.handleExecutionEvent(event, fingerprints: currentFingerprints)
                }
            }

            self.runPhase = outcome.phase
            self.activeRunId = outcome.runId ?? self.activeRunId
            self.runStatusMessage = outcome.message
            self.needsRunVerification = outcome.needsStatusVerification
            self.scheduleAutoDraftSave(immediate: true)
            if self.needsRunVerification { self.verifyUncertainRunStatus() }
        }
    }

    private func handleExecutionEvent(_ event: WorkflowExecutionEvent, fingerprints: [String: String]) {
        switch event {
        case .runIdentified(let runId):
            activeRunId = runId
            appendLog(.info, message: "引擎分配任务标识：\(runId)")
            scheduleAutoDraftSave(immediate: true)
            if runPhase == .cancelling { requestRunCancellation(runId) }
        case .runStarted(let totalSteps):
            currentRunTotalSteps = totalSteps
            currentRunDoneSteps = 0
            runStepProgress = "0 / \(totalSteps)"
            runStatusMessage = "正在执行（共 \(totalSteps) 步）…"
        case .nodeStarted(let nodeId):
            let label = preview?.document.nodes.first(where: { $0.id == nodeId })?.label ?? nodeId
            nodeRunStates[nodeId] = "running"
            nodeProgressMessages[nodeId] = "运行中…"
            nodeStreamingText[nodeId] = ""
            nodeFailures.removeValue(forKey: nodeId)
            nodeWarnings.removeValue(forKey: nodeId)
            appendLog(.info, nodeId: nodeId, nodeLabel: label, message: "开始执行")
        case .nodeProgress(let nodeId, let message, let chunk, _):
            if !message.isEmpty { nodeProgressMessages[nodeId] = message }
            if let chunk, !chunk.isEmpty {
                nodeStreamingText[nodeId, default: ""].append(chunk)
            }
        case .nodeCompleted(let nodeId, let outputs, let durationMs):
            currentRunDoneSteps += 1
            if currentRunTotalSteps > 0 {
                runStepProgress = "\(min(currentRunDoneSteps, currentRunTotalSteps)) / \(currentRunTotalSteps)"
            }
            nodeRunStates[nodeId] = "completed"
            if let durationMs { nodeDurationsMs[nodeId] = durationMs }
            let durText = durationMs.map { "\(String(format: "%.1f", Double($0) / 1000.0))s" }
            nodeProgressMessages[nodeId] = durText.map { "已完成（\($0)）" } ?? "已完成"
            let node = preview?.document.nodes.first(where: { $0.id == nodeId })
            let label = node?.label ?? nodeId
            if let fp = fingerprints[nodeId], let document = draft?.preview.document,
               cachedOutputsByNode[nodeId]?.outputs != outputs {
                invalidateDownstreamCache(from: nodeId, in: document)
                cachedOutputsByNode[nodeId] = (fp, outputs)
            }
            let items = ExecutionPayloadBuilder.extractOutputItems(from: outputs)
            appendLog(.success, nodeId: nodeId, nodeLabel: label, message: "执行完成\(durText.map { "（\($0)）" } ?? "")，产出 \(items.count) 项")
            if !items.isEmpty {
                let params = node.map(ExecutionPayloadBuilder.summarizeParameters(for:)) ?? [:]
                let version = GenerationResultVersion(
                    runId: activeRunId ?? "run",
                    nodeId: nodeId,
                    nodeLabel: label,
                    durationMs: durationMs,
                    items: items,
                    parameters: params,
                    rawOutputs: outputs
                )
                results.record(version)
                hasUnsavedResults = true
                prefetchOutputMedia(for: items)
            }
        case .nodeFailed(let nodeId, let error, let interrupted):
            nodeRunStates[nodeId] = interrupted ? "cancelled" : "failed"
            nodeProgressMessages[nodeId] = interrupted ? "已中断" : "执行失败"
            let label = preview?.document.nodes.first(where: { $0.id == nodeId })?.label ?? nodeId
            nodeFailures[nodeId] = NodeExecutionFailure(nodeId: nodeId, nodeLabel: label, message: error, interrupted: interrupted)
            runBannerDismissed = false
            showingResultsDrawer = true
            appendLog(.error, nodeId: nodeId, nodeLabel: label, message: error)
        case .runCompleted(let ok, let fail, let totalDurationMs):
            runPhase = .completed
            runBannerDismissed = false
            let elapsed = totalDurationMs ?? currentRunStartedAt.map { Int(Int64(Date().timeIntervalSince1970 * 1000) - $0) }
            lastRunDurationMs = elapsed
            let summary = "成功 \(ok) 步，失败 \(fail) 步"
            runStatusMessage = "执行完成（\(summary)）"
            appendLog(fail > 0 ? .warning : .success, message: "本次运行结束：\(summary)")
            runHistory.insert(ExecutionRunRecord(
                runId: activeRunId ?? "run",
                startedAt: currentRunStartedAt ?? Int64(Date().timeIntervalSince1970 * 1000),
                durationMs: elapsed,
                status: fail > 0 ? "部分失败" : "已完成",
                successCount: ok,
                failCount: fail,
                summary: summary
            ), at: 0)
        case .runFailed(let error), .validationFailed(let error):
            runPhase = .failed
            runBannerDismissed = false
            let elapsed = currentRunStartedAt.map { Int(Int64(Date().timeIntervalSince1970 * 1000) - $0) }
            lastRunDurationMs = elapsed
            runStatusMessage = error
            errorMessage = error
            appendLog(.error, message: error)
            runHistory.insert(ExecutionRunRecord(
                runId: activeRunId ?? "run",
                startedAt: currentRunStartedAt ?? Int64(Date().timeIntervalSince1970 * 1000),
                durationMs: elapsed,
                status: "失败",
                successCount: currentRunDoneSteps,
                failCount: max(1, nodeFailures.count),
                summary: error
            ), at: 0)
        case .runCancelled(let message):
            runPhase = .cancelled
            runBannerDismissed = false
            let elapsed = currentRunStartedAt.map { Int(Int64(Date().timeIntervalSince1970 * 1000) - $0) }
            lastRunDurationMs = elapsed
            runStatusMessage = message
            appendLog(.warning, message: message)
            runHistory.insert(ExecutionRunRecord(
                runId: activeRunId ?? "run",
                startedAt: currentRunStartedAt ?? Int64(Date().timeIntervalSince1970 * 1000),
                durationMs: elapsed,
                status: "已取消",
                successCount: currentRunDoneSteps,
                failCount: 0,
                summary: message
            ), at: 0)
        }
    }

    func cancelWorkflowRun() {
        guard isRunning, runPhase != .cancelling else { return }
        runPhase = .cancelling
        if let runId = activeRunId {
            requestRunCancellation(runId)
        } else {
            runStatusMessage = "正在等待引擎分配任务标识，以便取消。"
        }
    }

    private func requestRunCancellation(_ runId: String) {
        guard let service = executionService else { return }
        runStatusMessage = "正在发送取消请求…"
        Task { [weak self] in
            do {
                let message = try await service.cancel(runId: runId)
                guard let self, self.activeRunId == runId, self.runPhase == .cancelling else { return }
                self.runStatusMessage = message
            } catch {
                guard let self, self.activeRunId == runId, self.runPhase == .cancelling else { return }
                self.runStatusMessage = "取消请求未获确认，请等待当前执行结果：\(error.localizedDescription)"
            }
        }
    }

    func acknowledgeUnverifiedRun() {
        guard needsRunVerification, !isRunning, statusVerificationTask == nil else { return }
        let panel = NSAlert()
        panel.messageText = "确认可以解除运行锁定？"
        panel.informativeText = "请先在供应商侧确认旧任务已结束，并核对计费。解除后可手动提交新的执行。"
        panel.addButton(withTitle: "继续核对")
        panel.addButton(withTitle: "已核对，解除锁定")
        guard panel.runModal() == .alertSecondButtonReturn else { return }
        needsRunVerification = false
        runStatusMessage = "已手动解除任务锁定。"
        scheduleAutoDraftSave(immediate: true)
    }

    func verifyUncertainRunStatus() {
        guard needsRunVerification, let runId = activeRunId, statusVerificationTask == nil else { return }
        let tabId = activeTabId
        statusVerificationTask = Task { [weak self] in
            guard let self else { return }
            defer {
                if self.activeTabId == tabId && self.activeRunId == runId {
                    self.statusVerificationTask = nil
                    if self.needsRunVerification { self.runPhase = .uncertain }
                }
            }
            if self.executionService == nil { await self.connectEngine() }
            guard let service = self.executionService, self.activeTabId == tabId else { return }
            do {
                while !Task.isCancelled {
                    let snapshot = try await service.fetchRunStatus(runId: runId)
                    guard !Task.isCancelled, self.activeTabId == tabId, self.activeRunId == runId else { return }
                    if snapshot.status == "running" {
                        self.runPhase = .running
                        self.runStatusMessage = "引擎仍在执行任务，正在同步状态…"
                        if let total = snapshot.totalSteps, total > 0 {
                            self.runStepProgress = "\(snapshot.successCount ?? 0) / \(total)"
                        }
                        try await Task.sleep(for: .seconds(2))
                        continue
                    }
                    if snapshot.status != "idle" {
                        for result in snapshot.nodeResults {
                            guard self.results.versions(for: result.nodeId).allSatisfy({ $0.runId != runId }) else { continue }
                            self.handleExecutionEvent(.nodeCompleted(nodeId: result.nodeId, outputs: result.outputs, durationMs: result.duration),
                                                      fingerprints: [:])
                        }
                        for failure in snapshot.failures where self.nodeFailures[failure.nodeId] == nil {
                            self.handleExecutionEvent(.nodeFailed(nodeId: failure.nodeId, error: failure.error, interrupted: false),
                                                      fingerprints: [:])
                        }
                        self.currentRunDoneSteps = snapshot.successCount ?? self.currentRunDoneSteps
                        if let total = snapshot.totalSteps, total > 0 {
                            self.runStepProgress = "\(self.currentRunDoneSteps + (snapshot.failCount ?? 0)) / \(total)"
                        }
                    }
                    if let terminal = snapshot.terminalEvent {
                        self.handleExecutionEvent(terminal, fingerprints: [:])
                        self.needsRunVerification = false
                    } else {
                        self.runStatusMessage = "引擎未能确认任务终态。请在供应商侧核对任务与计费，再决定是否解除锁定。"
                    }
                    self.scheduleAutoDraftSave(immediate: true)
                    return
                }
            } catch {
                guard !Task.isCancelled, self.activeTabId == tabId, self.activeRunId == runId else { return }
                self.runStatusMessage = "核对任务（\(runId)）状态失败：\(error.localizedDescription)"
            }
        }
    }

    private func refreshRunHistory() {
        guard let id = draft?.preview.document.id, let service = executionService else { return }
        let tabId = activeTabId
        Task { [weak self] in
            guard let loaded = try? await service.fetchRunHistory(workflowId: id),
                  let self, self.activeTabId == tabId, self.draft?.preview.document.id == id else { return }
            let known = Set(loaded.map(\.runId))
            let combined = loaded + self.runHistory.filter { !known.contains($0.runId) }
            self.runHistory = Array(combined.sorted { $0.startedAt > $1.startedAt }.prefix(30))
        }
    }

    func recoverVideo(_ recovery: ExecutionVideoRecovery, from record: ExecutionRunRecord) async {
        guard !busy, let client = apiClient,
              let node = preview?.document.nodes.first(where: { $0.id == recovery.nodeId }) else { return }
        recoveringVideoId = recovery.id
        videoRecoveryMessage = nil
        defer { recoveringVideoId = nil }
        do {
            let output = try await client.recoverExecutionVideo(runId: record.runId, recoveryId: recovery.id)
            let result = GeneratedOutputItem.video(id: recovery.id, url: output)
            let version = GenerationResultVersion(
                runId: record.runId, nodeId: node.id, nodeLabel: node.label, items: [result], parameters: [:],
                rawOutputs: ["result": .string(output)]
            )
            results.record(version)
            hasUnsavedResults = true
            if let document = draft?.preview.document { invalidateDownstreamCache(from: node.id, in: document) }
            cachedOutputsByNode.removeValue(forKey: node.id)
            prefetchOutputMedia(for: [result])
            scheduleAutoDraftSave(immediate: true)
            videoRecoveryMessage = "已取回视频，可在「\(node.label)」的结果版本中查看。"
            refreshRunHistory()
        } catch {
            videoRecoveryMessage = error.localizedDescription
        }
    }

    func triggerCanvasCommand(_ action: CanvasViewportAction) {
        canvasCommand = CanvasViewportCommand(action: action)
    }

    func locateNode(_ nodeId: String) {
        selectedNodeIds = [nodeId]
        selectedEdgeId = nil
        triggerCanvasCommand(.focusNode(nodeId))
    }

    func renameWorkflow(to newName: String) {
        guard !busy else { return }
        if draft == nil {
            draft = WorkflowDraft.blank(name: newName)
        } else {
            draft?.renameWorkflow(to: newName)
        }
        sourceFileName = "\(workflowDisplayName).json"
        scheduleAutoDraftSave()
    }

    func duplicateSelection() {
        guard !busy, !selectedNodeIds.isEmpty, let draft else { return }
        let payload = draft.copyNodes(selectedNodeIds)
        guard !payload.nodes.isEmpty else { return }
        if let pasted = self.draft?.pasteNodes(payload, snapToGrid: snapToGrid) {
            selectedNodeIds = Set(pasted)
            selectedEdgeId = nil
            syncDraftAssets()
            errorMessage = nil
        }
    }

    func updatePromptInline(_ nodeId: String, text: String) {
        guard canEdit(nodeId) else { return }
        let current = preview?.document.nodes.first(where: { $0.id == nodeId })
        let field = current?.promptField ?? "prompt"
        if current?.data[field]?.stringValue == text { return }
        do {
            try draft?.updatePrompt(nodeId, text: text)
            errorMessage = nil
            scheduleAutoDraftSave()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func openCenteredNodePicker(
        at canvasPosition: WorkflowPosition? = nil,
        connectingFrom sourceNodeId: String? = nil,
        connectingTo targetNodeId: String? = nil,
        connectingBatch batchSourceIds: Set<String>? = nil
    ) {
        guard !busy else { return }
        let count = preview?.document.nodes.count ?? 0
        nodePickerSourceNodeId = sourceNodeId
        nodePickerTargetNodeId = targetNodeId
        nodePickerBatchSourceIds = batchSourceIds
        nodePickerCanvasPosition = canvasPosition ?? WorkflowPosition(
            x: 160 + Double(count % 4) * 320,
            y: 140 + Double(count / 4) * 220
        )
    }

    func dismissNodePicker() {
        nodePickerCanvasPosition = nil
        nodePickerSourceNodeId = nil
        nodePickerTargetNodeId = nil
        nodePickerBatchSourceIds = nil
    }

    func addPickedNode(type: String) {
        guard let pos = nodePickerCanvasPosition else { return }
        let sourceId = nodePickerSourceNodeId
        let targetId = nodePickerTargetNodeId
        let batchIds = nodePickerBatchSourceIds
        dismissNodePicker()
        if let batchIds, !batchIds.isEmpty {
            do {
                if let created = try draft?.addNodeAndConnectBatch(from: batchIds, type: type, position: pos, snapToGrid: snapToGrid) {
                    selectedNodeIds = [created.node.id]
                    selectedEdgeId = nil
                    errorMessage = nil
                    syncActiveTabMetadata()
                    scheduleAutoDraftSave()
                }
            } catch {
                errorMessage = error.localizedDescription
            }
        } else if let sourceId {
            do {
                if let created = try draft?.addNodeAndConnect(from: sourceId, type: type, position: pos, snapToGrid: snapToGrid) {
                    selectedNodeIds = [created.node.id]
                    selectedEdgeId = nil
                    errorMessage = nil
                    syncActiveTabMetadata()
                    scheduleAutoDraftSave()
                }
            } catch {
                errorMessage = error.localizedDescription
            }
        } else if let targetId {
            do {
                if let created = try draft?.addNodeAndConnectToTarget(target: targetId, type: type, position: pos, snapToGrid: snapToGrid) {
                    selectedNodeIds = [created.node.id]
                    selectedEdgeId = nil
                    errorMessage = nil
                    syncActiveTabMetadata()
                    scheduleAutoDraftSave()
                }
            } catch {
                errorMessage = error.localizedDescription
            }
        } else {
            addCanvasNode(type: type, at: pos)
        }
    }

    func assignNodesToGroup(_ nodeIds: Set<String>, groupId: String) {
        guard !busy else { return }
        draft?.assignNodesToGroup(nodeIds, groupId: groupId)
        syncActiveTabMetadata()
        scheduleAutoDraftSave()
    }

    func releaseNodesFromGroup(_ nodeIds: Set<String>) {
        guard !busy else { return }
        draft?.releaseNodesFromGroup(nodeIds)
        syncActiveTabMetadata()
        scheduleAutoDraftSave()
    }

    func fitGroupToContent(_ groupId: String) {
        guard !busy else { return }
        draft?.fitGroupToContent(groupId)
        syncActiveTabMetadata()
        scheduleAutoDraftSave()
    }

    func connectBatch(sources: Set<String>, target: String) {
        guard !busy else { return }
        do {
            _ = try draft?.connectBatch(sources: sources, target: target)
            errorMessage = nil
            syncActiveTabMetadata()
            scheduleAutoDraftSave()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    // MARK: - Multi-Document Workspace Tabs & Starter Templates

    func syncActiveTabMetadata() {
        guard let draft, let idx = openTabs.firstIndex(where: { $0.id == activeTabId }) else { return }
        openTabs[idx].name = workflowDisplayName
        openTabs[idx].isModified = draft.isModified || hasUnsavedResults
        openTabs[idx].hasUnsavedResults = hasUnsavedResults
        openTabs[idx].draft = draft
        openTabs[idx].currentProjectId = currentProjectId
        openTabs[idx].sourceFileName = sourceFileName
        openTabs[idx].results = results
        openTabs[idx].outputMediaByURL = outputMediaByURL
        openTabs[idx].outputThumbnails = outputThumbnails
        openTabs[idx].selectedNodeIds = selectedNodeIds
        openTabs[idx].nodeRunStates = nodeRunStates
        openTabs[idx].nodeDurationsMs = nodeDurationsMs
        openTabs[idx].nodeFailures = nodeFailures
        openTabs[idx].runPhase = runPhase
        openTabs[idx].activeRunId = activeRunId
        openTabs[idx].needsRunVerification = needsRunVerification
        openTabs[idx].runStatusMessage = runStatusMessage
        openTabs[idx].executionLogs = executionLogs
        openTabs[idx].runHistory = runHistory
        openTabs[idx].cachedOutputs = cachedOutputsByNode
    }

    func openNewBlankTab() {
        guard !busy else { return }
        syncActiveTabMetadata()
        let item = makeBlankTab()
        openTabs.append(item)
        activateTabItem(item)
    }

    private func makeBlankTab() -> WorkspaceTabItem {
        let fresh = WorkflowDraft.blank(name: "未命名工作流")
        return WorkspaceTabItem(
            id: UUID(),
            name: fresh.preview.document.name,
            isModified: false,
            draft: fresh,
            currentProjectId: nil,
            sourceFileName: "未命名工作流.json",
            results: WorkflowResultsStore(),
            outputMediaByURL: [:],
            outputThumbnails: [:],
            selectedNodeIds: [],
            nodeRunStates: [:]
        )
    }

    func openStarterTemplate(_ template: StarterWorkflowTemplate) {
        guard !busy else { return }
        do {
            syncActiveTabMetadata()
            let tplDraft = try template.makeDraft()
            let item = WorkspaceTabItem(
                id: UUID(),
                name: tplDraft.preview.document.name,
                isModified: false,
                draft: tplDraft,
                currentProjectId: nil,
                sourceFileName: "\(tplDraft.preview.document.name).json",
                results: WorkflowResultsStore(),
                outputMediaByURL: [:],
                outputThumbnails: [:],
                selectedNodeIds: [],
                nodeRunStates: [:]
            )
            openTabs.append(item)
            activateTabItem(item)
            triggerCanvasCommand(.fitToContent)
        } catch {
            errorMessage = "加载模板失败：\(error.localizedDescription)"
        }
    }

    func switchToTab(_ tabId: UUID) {
        guard !busy, tabId != activeTabId, let target = openTabs.first(where: { $0.id == tabId }) else { return }
        syncActiveTabMetadata()
        activateTabItem(target)
    }

    func closeTab(_ tabId: UUID) {
        guard !busy, let idx = openTabs.firstIndex(where: { $0.id == tabId }) else { return }
        syncActiveTabMetadata()
        let tab = openTabs[idx]
        if tab.needsRunVerification {
            errorMessage = "请先在「\(tab.name)」中核对任务状态，再关闭该标签。"
            return
        }
        guard confirmDiscardChanges(tab.isModified ? [tab.name] : []) else { return }
        openTabs.remove(at: idx)
        clearTabDraft(tabId)
        if openTabs.isEmpty {
            openNewBlankTab()
            return
        }
        if tabId == activeTabId {
            let nextIdx = min(idx, openTabs.count - 1)
            activateTabItem(openTabs[nextIdx])
        }
    }

    private func activateTabItem(_ item: WorkspaceTabItem) {
        videoRecoveryMessage = nil
        activeTabId = item.id
        draft = item.draft
        currentProjectId = item.currentProjectId
        sourceFileName = item.sourceFileName
        results = item.results
        hasUnsavedResults = item.hasUnsavedResults
        outputMediaByURL = item.outputMediaByURL
        outputThumbnails = item.outputThumbnails
        selectedNodeIds = item.selectedNodeIds
        selectedEdgeId = nil
        resetRunPresentation()
        nodeRunStates = item.nodeRunStates
        nodeDurationsMs = item.nodeDurationsMs
        nodeFailures = item.nodeFailures
        runPhase = item.runPhase
        activeRunId = item.activeRunId
        needsRunVerification = item.needsRunVerification
        runStatusMessage = item.runStatusMessage
        executionLogs = item.executionLogs
        runHistory = item.runHistory
        cachedOutputsByNode = item.cachedOutputs
        if needsRunVerification { showingResultsDrawer = true }
        errorMessage = nil
        syncDraftAssets()
        refreshRunHistory()
    }

    private func resetRunPresentation() {
        statusVerificationTask?.cancel()
        statusVerificationTask = nil
        nodeRunStates = [:]
        nodeDurationsMs = [:]
        nodeWarnings = [:]
        nodeFailures = [:]
        nodeProgressMessages = [:]
        nodeStreamingText = [:]
        executionLogs = []
        runHistory = []
        cachedOutputsByNode = [:]
        activeRunId = nil
        needsRunVerification = false
        runPhase = .idle
        runStatusMessage = nil
        lastRunDurationMs = nil
        runStepProgress = nil
        currentRunStartedAt = nil
    }

    private func invalidateRunCache() {
        cachedOutputsByNode = [:]
        for index in openTabs.indices { openTabs[index].cachedOutputs = [:] }
    }

    func resizeNode(_ id: String, width: Double, height: Double) {
        guard canEdit(id) else { return }
        draft?.resizeNode(id, width: width, height: height, snapToGrid: snapToGrid)
        scheduleAutoDraftSave()
    }

    func toggleDisableSelection() {
        guard !busy, !selectedNodeIds.isEmpty, let preview else { return }
        let anyEnabled = selectedNodeIds.contains { id in
            preview.document.nodes.first(where: { $0.id == id })?.data["disabled"]?.boolValue != true
        }
        draft?.setDisabled(selectedNodeIds, disabled: anyEnabled)
        scheduleAutoDraftSave()
    }

    func toggleGroupCollapsed(_ id: String) {
        guard canEdit(id), let node = preview?.document.nodes.first(where: { $0.id == id }) else { return }
        let collapsed = node.data["collapsed"]?.boolValue == true
        draft?.setGroupCollapsed(id, collapsed: !collapsed)
        scheduleAutoDraftSave()
    }

    func setGroupColor(_ id: String, color: String?) {
        guard canEdit(id) else { return }
        draft?.setGroupColor(id, color: color)
        scheduleAutoDraftSave()
    }

    func autoArrangeCanvas(mode: CanvasLayoutMode, onlySelected: Bool = false) {
        guard !busy else { return }
        let scope: Set<String>? = onlySelected && selectedNodeIds.count >= 2 ? selectedNodeIds : nil
        draft?.autoArrange(mode: mode, selectedIds: scope)
        scheduleAutoDraftSave()
        triggerCanvasCommand(.fitToContent)
    }

    func alignSelectedNodes(_ action: NodeAlignAction) {
        guard !busy, selectedNodeIds.count >= 2 else { return }
        draft?.alignNodes(selectedNodeIds, action: action)
        scheduleAutoDraftSave()
    }

    func deleteResultVersion(_ versionId: String, for nodeId: String) {
        let wasActive = results.activeVersion(for: nodeId)?.id == versionId
        results.deleteVersion(versionId, for: nodeId)
        hasUnsavedResults = true
        if wasActive, let document = draft?.preview.document {
            invalidateDownstreamCache(from: nodeId, in: document)
            cachedOutputsByNode.removeValue(forKey: nodeId)
        }
        scheduleAutoDraftSave()
    }

    func clearOtherResultVersions(keeping versionId: String, for nodeId: String) {
        results.clearOtherVersions(keeping: versionId, for: nodeId)
        hasUnsavedResults = true
        scheduleAutoDraftSave()
    }

    func reuseGenerationParameters(from version: GenerationResultVersion) {
        guard canEdit(version.nodeId) else { return }
        draft?.applyGenerationParameters(version.parameters, to: version.nodeId)
        selectedNodeIds = [version.nodeId]
        selectedEdgeId = nil
        scheduleAutoDraftSave()
    }

    func upstreamBundle(for nodeId: String) -> ResolvedNodeMediaBundle {
        guard let doc = preview?.document else {
            return ResolvedNodeMediaBundle(hasUpstream: false, slots: [])
        }
        return WorkflowUpstreamResolver.resolveUpstream(for: nodeId, in: doc, results: results)
    }

    func ioContentBundle(for node: WorkflowNode) -> ResolvedNodeMediaBundle {
        guard let doc = preview?.document else {
            return ResolvedNodeMediaBundle(hasUpstream: false, slots: [])
        }
        return WorkflowUpstreamResolver.resolveIONodeContent(for: node, in: doc, results: results)
    }

    func reorderIncomingSlots(for nodeId: String, kind: IONodeKind, orderedIds: [String]) {
        guard canEdit(nodeId) else { return }
        do {
            try draft?.reorderIncomingSlots(for: nodeId, kind: kind, orderedEdgeOrSlotIds: orderedIds)
            errorMessage = nil
            scheduleAutoDraftSave()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func reorderAIIncomingEdges(for nodeId: String, from: Int, to: Int) {
        guard canEdit(nodeId) else { return }
        do {
            try draft?.reorderIncomingEdges(for: nodeId, from: from, to: to)
            errorMessage = nil
            scheduleAutoDraftSave()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func openSlotPreview(_ slot: ResolvedUpstreamSlot, onNodeId nodeId: String) {
        switch slot.kind {
        case .text:
            openTextWorkspace(
                for: nodeId,
                fieldKind: .outputText(slot.value),
                title: "\(slot.displayName) · 文本预览",
                readOnly: true
            )
        case .image:
            let gallery = buildImageWorkspaceGallery(for: nodeId)
            let idx = gallery.firstIndex(where: { $0.url == slot.value }) ?? 0
            if !gallery.isEmpty {
                imageWorkspaceContext = NodeImageWorkspaceContext(
                    nodeId: nodeId,
                    nodeLabel: preview?.document.nodes.first(where: { $0.id == nodeId })?.label ?? slot.displayName,
                    initialIndex: idx
                )
                return
            }
            let data = draft?.assetsByURL[slot.value]?.data ?? outputMediaByURL[slot.value]
            previewItem = MediaPreviewItem(title: slot.displayName, mimeType: "image/png", kind: .image, data: data, text: nil)
        case .video, .audio:
            let data = draft?.assetsByURL[slot.value]?.data ?? outputMediaByURL[slot.value]
            let mime = WorkflowArchiveInspector.resolveMimeType(fileName: slot.displayName, rawType: nil)
                ?? (slot.kind == .video ? "video/mp4" : "audio/mpeg")
            if let data {
                previewItem = MediaPreviewItem(title: slot.displayName, mimeType: mime, kind: slot.kind, data: data, text: nil)
            } else if let client = apiClient, WorkflowInspector.isLocalAssetURL(slot.value) {
                Task { [weak self] in
                    if let fetched = try? await client.fetchMediaData(relativeAPIPath: slot.value) {
                        self?.outputMediaByURL[slot.value] = fetched
                        self?.previewItem = MediaPreviewItem(title: slot.displayName, mimeType: mime, kind: slot.kind, data: fetched, text: nil)
                    }
                }
            } else {
                errorMessage = "尚未缓存媒体文件「\(slot.displayName)」。"
            }
        }
    }

    func handleCanvasFileDrop(urls: [URL], at canvasPoint: WorkflowPosition, targetNodeId: String?) {
        guard !busy, !urls.isEmpty else { return }
        // Check if dropping a workflow JSON/ZIP onto blank canvas
        if targetNodeId == nil, urls.count == 1 {
            let ext = urls[0].pathExtension.lowercased()
            if ext == "json" || ext == "zip" {
                openCopy(from: urls[0])
                return
            }
        }
        if let targetNodeId, let targetNode = preview?.document.nodes.first(where: { $0.id == targetNodeId }) {
            if targetNode.normalizedType == "io", canEdit(targetNodeId),
               let doc = preview?.document, !targetNode.hasUpstreamInput(in: doc) {
                importFilesIntoIO(targetNodeId, urls: urls)
                return
            }
            if targetNode.normalizedType == "ai", canEdit(targetNodeId) {
                dropFilesOntoAINode(targetNodeId, urls: urls)
                return
            }
        }
        // Drop onto blank canvas -> create a new IO node right at the drop coordinate
        if draft == nil {
            draft = WorkflowDraft.blank(name: "未命名工作流")
            sourceFileName = "未命名工作流.json"
        }
        do {
            let label = urls.count == 1 ? urls[0].deletingPathExtension().lastPathComponent : "素材 (\(urls.count))"
            if let created = try draft?.addNode(type: "io", position: canvasPoint, label: label, snapToGrid: snapToGrid) {
                selectedNodeIds = [created.id]
                selectedEdgeId = nil
                importFilesIntoIO(created.id, urls: urls)
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Handles dropping a dragged media item (from a node card body OR from BottomNodeStylePanel)
    /// onto: (1) another slot in the same IO node (reorder), (2) another IO node (move/copy),
    /// (3) an AI node (create upstream IO & wire), or (4) blank canvas (create standalone IO node).
    func handleDroppedMediaItem(
        _ payload: DraggedMediaItemPayload,
        at canvasPosition: WorkflowPosition,
        targetNodeId: String?,
        targetReorderIndex: Int? = nil,
        targetReorderSlotId: String? = nil
    ) {
        guard !busy, draft != nil else { return }

        // 1. Reorder within the exact same node (editable IO attachments OR downstream IO/AI upstream slots!)
        if targetNodeId == payload.sourceNodeId {
            if payload.isOwnAttachment,
               let fromIdx = payload.attachmentIndex,
               let toIdx = targetReorderIndex,
               fromIdx != toIdx {
                reorderImages(payload.sourceNodeId, from: fromIdx, to: toIdx)
            } else if let fromSlotId = payload.slotId,
                      let toSlotId = targetReorderSlotId,
                      fromSlotId != toSlotId,
                      let sourceNode = preview?.document.nodes.first(where: { $0.id == payload.sourceNodeId }) {
                let bundle = sourceNode.normalizedType == "io"
                    ? ioContentBundle(for: sourceNode)
                    : upstreamBundle(for: sourceNode.id)
                var ids = bundle.slots.filter { $0.kind == payload.kind }.map(\.id)
                if let fromPos = ids.firstIndex(of: fromSlotId),
                   let toPos = ids.firstIndex(of: toSlotId),
                   fromPos != toPos {
                    let moved = ids.remove(at: fromPos)
                    ids.insert(moved, at: toPos)
                    reorderIncomingSlots(for: payload.sourceNodeId, kind: payload.kind, orderedIds: ids)
                }
            }
            return
        }

        do {
            // 2. Drop onto ANOTHER node
            if let targetNodeId, let targetNode = preview?.document.nodes.first(where: { $0.id == targetNodeId }) {
                if targetNode.normalizedType == "io", canEdit(targetNodeId),
                   let doc = preview?.document, !targetNode.hasUpstreamInput(in: doc) {
                    if payload.isOwnAttachment, let srcIdx = payload.attachmentIndex {
                        try draft!.transferAttachment(from: payload.sourceNodeId, attachmentIndex: srcIdx, to: targetNodeId)
                    } else if payload.kind == .text {
                        let existing = targetNode.ioText.trimmingCharacters(in: .whitespacesAndNewlines)
                        let merged = existing.isEmpty ? payload.urlOrText : "\(existing)\n\n\(payload.urlOrText)"
                        try draft!.updateIOText(targetNodeId, text: merged)
                        if payload.isOwnAttachment, canEdit(payload.sourceNodeId) {
                            try? draft!.updateIOText(payload.sourceNodeId, text: "")
                        }
                    } else if let input = try buildImportedInput(for: payload) {
                        _ = try draft!.addAttachments(to: targetNodeId, inputs: [input])
                    }
                    selectedNodeIds = [targetNodeId]
                    selectedEdgeId = nil
                    syncDraftAssets()
                    errorMessage = nil
                    return
                }

                if targetNode.normalizedType == "ai", canEdit(targetNodeId) {
                    let aiPos = targetNode.position
                    let upstreamPos = WorkflowPosition(x: aiPos.x - 340, y: aiPos.y)
                    if payload.isOwnAttachment, let srcIdx = payload.attachmentIndex {
                        let created = try draft!.moveAttachmentToNewIONode(
                            from: payload.sourceNodeId,
                            attachmentIndex: srcIdx,
                            at: upstreamPos,
                            connectToAI: targetNodeId,
                            snapToGrid: snapToGrid
                        )
                        selectedNodeIds = [created.id]
                    } else {
                        let created = try createStandaloneIONode(for: payload, at: upstreamPos)
                        _ = try draft!.connect(source: created.id, target: targetNodeId)
                        if payload.isOwnAttachment && payload.kind == .text && canEdit(payload.sourceNodeId) {
                            try? draft!.updateIOText(payload.sourceNodeId, text: "")
                        }
                        selectedNodeIds = [created.id]
                    }
                    selectedEdgeId = nil
                    syncDraftAssets()
                    errorMessage = nil
                    return
                }
            }

            // 3. Drop onto BLANK CANVAS -> create standalone IO node right at drop coordinate!
            if payload.isOwnAttachment, let srcIdx = payload.attachmentIndex {
                let created = try draft!.moveAttachmentToNewIONode(
                    from: payload.sourceNodeId,
                    attachmentIndex: srcIdx,
                    at: canvasPosition,
                    connectToAI: nil,
                    snapToGrid: snapToGrid
                )
                selectedNodeIds = [created.id]
            } else {
                let created = try createStandaloneIONode(for: payload, at: canvasPosition)
                if payload.isOwnAttachment && payload.kind == .text && canEdit(payload.sourceNodeId) {
                    try? draft!.updateIOText(payload.sourceNodeId, text: "")
                }
                selectedNodeIds = [created.id]
            }
            selectedEdgeId = nil
            syncDraftAssets()
            errorMessage = nil
        } catch {
            errorMessage = "拖出素材失败：\(error.localizedDescription)"
        }
    }

    private func buildImportedInput(for payload: DraggedMediaItemPayload) throws -> ImportedMediaInput? {
        let data = draft?.assetsByURL[payload.urlOrText]?.data ?? outputMediaByURL[payload.urlOrText]
        guard let data, !data.isEmpty else { return nil }
        let fileName = payload.displayName.contains(".")
            ? payload.displayName
            : "\(payload.displayName).\(payload.kind == .video ? "mp4" : (payload.kind == .audio ? "mp3" : "png"))"
        let mime = WorkflowArchiveInspector.resolveMimeType(fileName: fileName, rawType: nil)
            ?? (payload.kind == .video ? "video/mp4" : (payload.kind == .audio ? "audio/mpeg" : "image/png"))
        return try ImportedMediaInput.fromData(data, fileName: fileName, preferredMimeType: mime)
    }

    private func createStandaloneIONode(for payload: DraggedMediaItemPayload, at position: WorkflowPosition) throws -> WorkflowNode {
        let label = URL(fileURLWithPath: payload.displayName).deletingPathExtension().lastPathComponent
        let nodeLabel = label.isEmpty ? payload.kind.title : label
        let created = try draft!.addNode(type: "io", position: position, label: nodeLabel, ioKind: payload.kind, snapToGrid: snapToGrid)
        if payload.kind == .text {
            try draft!.updateIOText(created.id, text: payload.urlOrText)
        } else if let input = try buildImportedInput(for: payload) {
            _ = try draft!.addAttachments(to: created.id, inputs: [input])
        }
        return created
    }

    func deleteManagedProject(_ entry: RecentProjectEntry) {
        deleteManagedProjectConfirmed(entry)
    }

    var assetLibraryTarget: WorkflowNode? {
        guard let node = selectedNode, node.normalizedType == "io", canEdit(node.id),
              let document = preview?.document, !node.hasUpstreamInput(in: document) else { return nil }
        return node
    }

    func importLibraryAssets(_ urls: [URL]) async throws {
        guard let service = executionService else { throw ModelSettingsError.message("请先连接本地引擎。") }
        for url in urls {
            let input = try ImportedMediaInput.fromFileURL(url)
            let asset = InspectedArchiveAsset(url: url.absoluteString, entry: input.fileName,
                                              fileName: input.fileName, mimeType: input.mimeType, data: input.data)
            _ = try await service.uploadAsset(asset)
        }
    }

    private var libraryDrag: (id: UUID, draftID: UUID, assets: [NativeLibraryAsset])?

    func beginLibraryDrag(_ assets: [NativeLibraryAsset]) -> NSItemProvider {
        guard canSave, let id = draft?.id, !assets.isEmpty, assets.allSatisfy({ $0.ioKind != nil }) else {
            return NSItemProvider()
        }
        let token = UUID()
        libraryDrag = (token, id, assets)
        return NSItemProvider(object: (NativeLibraryAsset.dragPrefix + token.uuidString) as NSString)
    }

    func canDropLibraryAssets(_ token: UUID, targetID: String?) -> Bool {
        guard showingAssetLibrary, canSave, let libraryDrag,
              libraryDrag.id == token, draft?.id == libraryDrag.draftID else { return false }
        return targetID.map(canEdit) ?? true
    }

    func dropLibraryAssets(_ token: UUID, at position: WorkflowPosition, targetID: String?) -> Bool {
        guard canDropLibraryAssets(token, targetID: targetID), let drag = libraryDrag else { return false }
        libraryDrag = nil
        Task {
            do { try await insertLibraryAssets(drag.assets, into: targetID, at: position) }
            catch { errorMessage = error.localizedDescription }
        }
        return true
    }

    func clearLibraryDrag() { libraryDrag = nil }

    func insertLibraryAssets(_ assets: [NativeLibraryAsset], into targetId: String?,
                             at position: WorkflowPosition? = nil) async throws {
        guard canSave, let client = apiClient, let draftId = draft?.id,
              !assets.isEmpty else { throw ModelSettingsError.message("当前工作流暂时无法添加素材。") }
        var inputs: [WorkflowLibraryInput] = []
        for asset in assets {
            guard let kind = asset.ioKind else {
                throw ModelSettingsError.message("该类型暂不支持直接回填：\(asset.name)")
            }
            let bytes = try await client.fetchMediaData(relativeAPIPath: asset.url)
            if kind == .text {
                guard let content = String(data: bytes, encoding: .utf8) else {
                    throw ModelSettingsError.message("无法读取文本素材：\(asset.name)")
                }
                inputs.append(.text(content))
            } else {
                let input = try ImportedMediaInput.fromData(bytes, fileName: asset.originalName,
                                                            preferredMimeType: asset.mimeType)
                inputs.append(.media(input))
            }
        }

        guard canSave, var draft, draft.id == draftId, apiClient?.baseURL == client.baseURL else {
            throw ModelSettingsError.message("工作流或素材库已切换，请重新选择回填位置。")
        }
        let origin = position ?? WorkflowPosition(x: visibleCanvasRect.midX - 140, y: visibleCanvasRect.midY - 90)
        let selected = try draft.insertLibraryInputs(inputs, at: origin, targetID: targetId,
                                                     appendOnly: position == nil && targetId != nil,
                                                     snapToGrid: snapToGrid)
        self.draft = draft
        selectedNodeIds = selected
        selectedEdgeId = nil
        syncDraftAssets()
    }

    func deleteManagedProjectConfirmed(_ entry: RecentProjectEntry) {
        guard storageOperation == nil else { return }
        do {
            if entry.isManagedProject {
                try projectStore.deleteManagedProject(id: entry.id)
                if currentProjectId == entry.id { currentProjectId = nil }
            } else {
                try projectStore.removeRecentEntry(id: entry.id)
            }
            recentProjects = projectStore.listRecentProjects()
        } catch {
            errorMessage = "删除项目失败：\(error.localizedDescription)"
        }
    }

    func renameManagedProject(_ entry: RecentProjectEntry, to rawName: String) {
        guard storageOperation == nil, entry.isManagedProject else { return }
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        do {
            try projectStore.renameManagedProject(id: entry.id, to: name)
            if currentProjectId == entry.id {
                draft?.renameWorkflow(to: name)
                sourceFileName = name
            }
            recentProjects = projectStore.listRecentProjects()
        } catch {
            errorMessage = "重命名项目失败：\(error.localizedDescription)"
        }
    }

    func exportWorkflowJSONOnly() {
        guard let draft, canSave else { return }
        let panel = NSSavePanel()
        panel.title = "仅导出工作流（JSON）"
        panel.allowedContentTypes = [.json]
        panel.nameFieldStringValue = WorkflowArchiveInspector.safeArchiveName(draft.preview.document.name) + ".json"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        saving = true
        errorMessage = nil
        Task {
            defer { saving = false }
            do {
                let (json, _) = try draft.editedJSON()
                try json.write(to: url, options: .atomic)
            } catch {
                errorMessage = "导出 JSON 失败：\(error.localizedDescription)"
            }
        }
    }

    func generatePromptVariationsAndExpand(fromNodeId: String, prompt: String, targetMode: String, count: Int, dimension: String) async throws -> String {
        let (client, _) = try await ensureConnectedClientAndService()
        let items = try await client.generatePromptVariations(prompt: prompt, targetMode: targetMode, count: count, dimension: dimension)
        guard let sourceNode = preview?.document.nodes.first(where: { $0.id == fromNodeId }), draft != nil else {
            return "已生成 \(items.count) 条变体"
        }
        let baseX = sourceNode.position.x + sourceNode.width + 120
        let baseY = sourceNode.position.y
        var createdIds: [String] = []
        for (idx, item) in items.enumerated() {
            let pos = WorkflowPosition(x: baseX, y: baseY + Double(idx) * 210)
            if let created = try? draft!.addNode(type: "io", position: pos, label: item.title, ioKind: .text, snapToGrid: snapToGrid) {
                try? draft!.updateIOText(created.id, text: item.prompt)
                createdIds.append(created.id)
            }
        }
        if let first = createdIds.first {
            selectedNodeIds = [first]
            syncDraftAssets()
        }
        appendLog(.success, nodeId: fromNodeId, message: "提示词裂变完成：已派生 \(createdIds.count) 个变体文本 IO 节点")
        return "已派生 \(createdIds.count) 个提示词变体节点到画布"
    }

    func restartLocalEngine() async {
        guard storageOperation == nil, !checkingEngine, !isRunning, recoveringVideoId == nil else { return }
        engine.stop()
        apiClient = nil
        executionService = nil
        settingsService = nil
        engineStatus = "正在重启引擎…"
        await connectEngine()
    }

    func openNativeDataFolder() {
        openStorageFolder(storageLayout.rootDirectory)
    }

    func openNativeLogsFolder() {
        openStorageFolder(storageLayout.logsDirectory)
    }

    private func openStorageFolder(_ url: URL) {
        do {
            try storageLayout.requireAvailable()
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            NSWorkspace.shared.open(url)
        } catch {
            storageError = error.localizedDescription
        }
    }

    var canChangeStorage: Bool {
        storageOperation == nil && !checkingEngine && !saving && !editingPrompt && loading == nil
            && !isRunning && !needsRunVerification && recoveringVideoId == nil && imageStudioContext == nil
            && !openTabs.contains { $0.id != activeTabId && $0.needsRunVerification }
    }

    func relocateNativeLibrary() {
        guard canChangeStorage, let destination = chooseNewLibraryFolder(name: "SueLr-Studio-Mac") else { return }
        changeStorage(to: destination, operation: .relocate)
    }

    func selectExistingNativeLibrary() {
        guard canChangeStorage, let url = chooseLibraryFolder(title: "打开已有原生库") else { return }
        changeStorage(to: url, operation: .open)
    }

    func useDefaultNativeLibrary() {
        guard canChangeStorage else { return }
        changeStorage(to: MacNativeStorageLayout.defaultLayout().rootDirectory, operation: .open)
    }

    func migrateElectronLibrary() {
        guard canChangeStorage else { return }
        let detected = storageLayout.probeLegacyElectronLibrary()
        guard let source = chooseLibraryFolder(title: "选择 Electron 存储根目录",
                                               startingAt: detected.exists ? detected.directoryURL : nil),
              let destination = chooseNewLibraryFolder(name: "SueLr-Studio-Mac-迁入") else { return }
        changeStorage(to: destination, operation: .electron(source))
    }

    private func chooseLibraryFolder(title: String, startingAt: URL? = nil) -> URL? {
        let panel = NSOpenPanel()
        panel.title = title
        panel.prompt = "选择"
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.directoryURL = startingAt
        return panel.runModal() == .OK ? panel.url : nil
    }

    private func chooseNewLibraryFolder(name: String) -> URL? {
        let panel = NSSavePanel()
        panel.title = "选择新库的位置和目录名称"
        panel.message = "请填写一个新目录名称。复制完成后会切换到新库，原目录会保留。"
        panel.prompt = "迁移到此处"
        panel.canCreateDirectories = true
        panel.nameFieldStringValue = name
        return panel.runModal() == .OK ? panel.url : nil
    }

    private enum StorageChange {
        case relocate
        case open
        case electron(URL)
    }

    private func changeStorage(to destination: URL, operation: StorageChange) {
        guard canChangeStorage else { return }
        syncActiveTabMetadata()
        storageOperation = "正在切换存储库…"
        storageError = nil
        storageNotice = nil
        let origin = storageLayout
        Task {
            defer { storageOperation = nil }
            var stopped = false
            var publishedRoot: URL?
            do {
                try await flushStorageDrafts()
                let proposed: URL
                let report: NativeLibraryTransfer.Report?
                let keepTabs: Bool
                switch operation {
                case .open:
                    proposed = destination
                    report = nil
                    keepTabs = false
                case .relocate:
                    storageOperation = "正在复制原生库…"
                    engine.stop()
                    stopped = true
                    report = try await Task.detached(priority: .utility) {
                        try NativeLibraryTransfer.copyNative(origin, to: destination)
                    }.value
                    publishedRoot = destination
                    proposed = destination
                    keepTabs = true
                case .electron(let source):
                    storageOperation = "正在复制 Electron 工作流和素材…"
                    report = try await Task.detached(priority: .utility) {
                        try NativeLibraryTransfer.importElectron(at: source, to: destination, active: origin)
                    }.value
                    publishedRoot = destination
                    proposed = destination
                    keepTabs = false
                }
                let next = try NativeLibraryTransfer.existingLayout(at: proposed, active: origin)
                guard next != origin else { return }
                storageOperation = "正在连接新库的本地引擎…"
                if !stopped { engine.stop(); stopped = true }
                invalidateRunCache()
                showingAssetLibrary = false
                storageLayout = next
                await connectActiveStorageEngine()
                if let catalogError { throw ModelSettingsError.message(catalogError) }
                if keepTabs, let settingsService {
                    catalog = try await settingsService.isolateRelocatedKeys(in: catalog)
                }
                next.rememberAsActive()
                if !keepTabs {
                    let blank = makeBlankTab()
                    openTabs = [blank]
                    activateTabItem(blank)
                }
                recentProjects = projectStore.listRecentProjects()
                let liveTabIDs = Set(openTabs.map(\.id))
                recoverableDrafts = projectStore.loadRecoverableDrafts().filter { snapshot in
                    snapshot.tabId.map { !liveTabIDs.contains($0) } ?? true
                }
                switch operation {
                case .electron:
                    let converted = report?.importedProjects ?? 0
                    let issues = report?.issues.count ?? 0
                    storageNotice = "已切换到迁入库，导入 \(converted) 个工作流，复制 \(report?.copiedFiles ?? 0) 个文件。"
                    if issues > 0 { storageNotice? += " 有 \(issues) 项需核对，详见新目录中的 electron-import-report.json。" }
                case .relocate:
                    storageNotice = "已切换到新目录并保留当前标签页。原目录仍可打开。"
                case .open:
                    storageNotice = "已打开原生库。原库里的未保存修改可在切回后恢复。"
                }
            } catch {
                if stopped {
                    engine.stop()
                    storageLayout = origin
                    await connectActiveStorageEngine()
                }
                var message = error.localizedDescription
                if let publishedRoot { message += " 已完成的副本保留在 \(publishedRoot.path)。" }
                storageError = message
                if !showingModelSettings { errorMessage = message }
            }
        }
    }

    private func flushStorageDrafts() async throws {
        for task in autoSaveTasks.values { task.cancel() }
        autoSaveTasks.removeAll()
        if !storageLayout.isAvailable {
            guard !openTabs.contains(where: { $0.draft.isModified || $0.hasUnsavedResults }) else {
                throw NativeLibraryTransfer.TransferError.sourceUnavailable
            }
            return
        }
        for tab in openTabs {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                enqueueAutoDraft(tab) { error in
                    if let error { continuation.resume(throwing: error) }
                    else { continuation.resume() }
                }
            }
        }
    }

    func duplicateManagedProject(_ entry: RecentProjectEntry) {
        guard storageOperation == nil, entry.isManagedProject else { return }
        do {
            _ = try projectStore.duplicateManagedProject(id: entry.id)
            recentProjects = projectStore.listRecentProjects()
        } catch {
            errorMessage = "复制项目失败：\(error.localizedDescription)"
        }
    }

    func renameManagedProject(_ entry: RecentProjectEntry) {
        guard storageOperation == nil, entry.isManagedProject else { return }
        let panel = NSAlert()
        panel.messageText = "重命名项目"
        let input = NSTextField(string: entry.name)
        input.frame = NSRect(x: 0, y: 0, width: 280, height: 24)
        panel.accessoryView = input
        panel.window.initialFirstResponder = input
        panel.addButton(withTitle: "确定")
        panel.addButton(withTitle: "取消")
        guard panel.runModal() == .alertFirstButtonReturn else { return }
        renameManagedProject(entry, to: input.stringValue)
    }

    func modelCountsByMode() -> [AIPrimaryMode: Int] {
        var counts: [AIPrimaryMode: Int] = [.chat: 0, .image: 0, .video: 0, .audio: 0]
        let dummy = WorkflowNode(id: "_probe", type: "ai", version: 1, position: WorkflowPosition(x: 0, y: 0), data: [:], ui: [:])
        for mode in AIPrimaryMode.allCases {
            var probe = dummy
            probe.data["mode"] = .string(mode.rawValue)
            counts[mode] = catalog.options(for: probe).count
        }
        return counts
    }

    func openResultComparison(for nodeId: String, initialVersionId: String? = nil, itemIndex: Int = 0) {
        let versions = results.versions(for: nodeId)
        guard !versions.isEmpty else { return }
        for ver in versions {
            prefetchOutputMedia(for: ver.items)
        }
        let label = preview?.document.nodes.first(where: { $0.id == nodeId })?.label ?? versions[0].nodeLabel
        comparisonContext = ResultComparisonContext(
            nodeId: nodeId,
            nodeLabel: label,
            initialVersionId: initialVersionId ?? results.activeVersion(for: nodeId)?.id ?? versions[0].id,
            initialItemIndex: itemIndex
        )
    }

    // MARK: - Node-Card Fullscreen Workspaces (Image Workspace + Text/Markdown Workspace + URL Fetch)

    func openNodeFullscreenWorkspace(for nodeId: String, initialImageIndex: Int = 0) {
        guard let node = preview?.document.nodes.first(where: { $0.id == nodeId }),
              node.normalizedType != "group" else { return }
        selectedNodeIds = [nodeId]
        selectedEdgeId = nil

        // 1. If node has generated results or IO image attachments -> route to the matching workspace
        let gallery = buildImageWorkspaceGallery(for: nodeId)
        if !gallery.isEmpty {
            for ver in results.versions(for: nodeId) {
                prefetchOutputMedia(for: ver.items)
            }
            imageWorkspaceContext = NodeImageWorkspaceContext(
                nodeId: nodeId,
                nodeLabel: node.label,
                initialIndex: min(max(0, initialImageIndex), max(0, gallery.count - 1))
            )
            return
        }

        // 2. Generated video/audio or IO video/audio -> native MediaPreviewSheet
        if let active = results.activeVersion(for: nodeId), let first = active.items.first {
            switch first {
            case .text(_, let content):
                textWorkspaceContext = TextWorkspaceContext(
                    nodeId: nodeId,
                    title: "\(node.label) · 文本结果",
                    fieldKind: .outputText(content),
                    readOnly: true
                )
                return
            case .video, .audio:
                previewResultItem(first, title: node.label)
                return
            case .image:
                break
            }
        }

        if node.normalizedType == "io" {
            if let firstMedia = node.attachments.first {
                openPreview(for: firstMedia)
                return
            }
            let isDownstream = preview.map { node.hasUpstreamInput(in: $0.document) } ?? false
            textWorkspaceContext = TextWorkspaceContext(
                nodeId: nodeId,
                title: "\(node.label) · 文本工作区",
                fieldKind: isDownstream ? .outputText(node.ioText) : .ioText,
                readOnly: isDownstream || !canEdit(nodeId)
            )
            return
        }

        if node.normalizedType == "ai", node.explicitAIMode != nil {
            textWorkspaceContext = TextWorkspaceContext(
                nodeId: nodeId,
                title: "\(node.label) · 提示词工作区",
                fieldKind: .aiPrompt,
                readOnly: !canEdit(nodeId)
            )
        }
    }

    func openTextWorkspace(for nodeId: String, fieldKind: TextWorkspaceContext.FieldKind, title: String, readOnly: Bool) {
        selectedNodeIds = [nodeId]
        selectedEdgeId = nil
        textWorkspaceContext = TextWorkspaceContext(
            nodeId: nodeId,
            title: title,
            fieldKind: fieldKind,
            readOnly: readOnly
        )
    }

    func buildImageWorkspaceGallery(for nodeId: String) -> [ImageWorkspaceGalleryItem] {
        guard let node = preview?.document.nodes.first(where: { $0.id == nodeId }) else { return [] }
        var items: [ImageWorkspaceGalleryItem] = []
        var seenURLs = Set<String>()

        // IO node image attachments
        for (idx, file) in node.attachments.enumerated() {
            let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
            guard kind == .image else { continue }
            seenURLs.insert(file.url)
            let data = draft?.assetsByURL[file.url]?.data
            let img = data.flatMap(NSImage.init(data:)) ?? thumbnails[file.url]
            items.append(ImageWorkspaceGalleryItem(id: "io-\(idx)-\(file.url)", title: file.name, url: file.url, data: data, image: img, attachment: file))
        }

        // Downstream IO live upstream images (even before executing!)
        if node.normalizedType == "io", let doc = preview?.document {
            let bundle = WorkflowUpstreamResolver.resolveIONodeContent(for: node, in: doc, results: results)
            for (idx, slot) in bundle.images.enumerated() where !slot.value.isEmpty && seenURLs.insert(slot.value).inserted {
                let data = draft?.assetsByURL[slot.value]?.data ?? outputMediaByURL[slot.value]
                let img = data.flatMap(NSImage.init(data:)) ?? thumbnails[slot.value] ?? outputThumbnails[slot.value]
                items.append(ImageWorkspaceGalleryItem(id: "up-\(idx)-\(slot.id)", title: slot.displayName, url: slot.value, data: data, image: img))
            }
        }

        // Generated image versions (newest first, active version prioritized)
        let versions = results.versions(for: nodeId)
        for (vIdx, ver) in versions.enumerated() {
            for (iIdx, outItem) in ver.items.enumerated() {
                guard case .image(_, let url) = outItem, seenURLs.insert(url).inserted else { continue }
                let data = outputMediaByURL[url]
                let img = data.flatMap(NSImage.init(data:)) ?? outputThumbnails[url]
                let versionNum = versions.count - vIdx
                let title = ver.items.count > 1 ? "v\(versionNum) · 图 \(iIdx + 1)" : "v\(versionNum) · \(node.label)"
                items.append(ImageWorkspaceGalleryItem(id: "\(ver.id)-\(iIdx)-\(url)", title: title, url: url, data: data, image: img))
            }
        }

        return items
    }

    private func ensureConnectedClientAndService() async throws -> (StudioAPIClient, WorkflowExecutionService) {
        if apiClient == nil || executionService == nil {
            await connectEngine()
        }
        guard let client = apiClient, let service = executionService else {
            throw StudioAPIError.httpStatus(0, "未连接到本地引擎，请先点击底部状态栏连接引擎。")
        }
        return (client, service)
    }

    private func ensureEngineImageURL(for item: ImageWorkspaceGalleryItem, service: WorkflowExecutionService) async throws -> String {
        if let asset = draft?.assetsByURL[item.url] {
            return try await service.uploadAsset(asset)
        }
        if WorkflowInspector.isLocalAssetURL(item.url), outputMediaByURL[item.url] != nil {
            return item.url
        }
        if let data = item.data {
            let fileName = WorkflowArchiveInspector.safeArchiveName(item.title) + (item.title.contains(".") ? "" : ".png")
            let mime = WorkflowArchiveInspector.resolveMimeType(fileName: fileName, rawType: nil) ?? "image/png"
            let temp = InspectedArchiveAsset(url: item.url, entry: "assets/\(fileName)", fileName: fileName, mimeType: mime, data: data)
            return try await service.uploadAsset(temp)
        }
        if WorkflowInspector.isLocalAssetURL(item.url) {
            return item.url
        }
        throw StudioAPIError.httpStatus(0, "无法读取该图片的二进制数据。")
    }

    private func deriveLinkedIONode(
        from sourceNodeId: String,
        label: String,
        fetchedURLs: [String],
        client: StudioAPIClient
    ) async throws -> String {
        guard !fetchedURLs.isEmpty else {
            throw StudioAPIError.httpStatus(200, "后端未返回任何输出图片。")
        }
        var inputs: [ImportedMediaInput] = []
        for (idx, url) in fetchedURLs.enumerated() {
            let data = try await client.fetchMediaData(relativeAPIPath: url)
            let remoteName = URL(string: url)?.lastPathComponent ?? "\(label)-\(idx + 1).png"
            let mime = WorkflowArchiveInspector.resolveMimeType(fileName: remoteName, rawType: nil) ?? "image/png"
            let input = try ImportedMediaInput.fromData(data, fileName: remoteName, preferredMimeType: mime)
            inputs.append(input)
        }
        let sourceNode = preview?.document.nodes.first(where: { $0.id == sourceNodeId })
        let basePos = sourceNode?.position ?? WorkflowPosition(x: 160, y: 160)
        let targetPos = WorkflowPosition(x: basePos.x + (sourceNode?.width ?? 280) + 120, y: basePos.y + 30)

        // Derived own-data IO nodes intentionally do NOT connect an incoming edge from source,
        // because an incoming edge turns an IO node into a passthrough mirror in SueLr Studio.
        guard let created = try draft?.addNode(type: "io", position: targetPos, label: label, ioKind: .image, snapToGrid: snapToGrid) else {
            throw StudioAPIError.httpStatus(0, "无法在画布上创建派生 IO 节点。")
        }
        let createdNodeId = created.id

        try draft?.addAttachments(to: createdNodeId, inputs: inputs)
        selectedNodeIds = [createdNodeId]
        selectedEdgeId = nil
        syncDraftAssets()
        appendLog(.success, nodeId: createdNodeId, nodeLabel: label, message: "已生成 \(inputs.count) 张图片并派生到画布节点")
        return "已生成 \(inputs.count) 张图片，派生到画布节点「\(label)」"
    }

    func runImageSplitGrid(fromNodeId: String, imageItem: ImageWorkspaceGalleryItem, rows: Int, cols: Int, label: String) async throws -> String {
        let (client, service) = try await ensureConnectedClientAndService()
        let engineURL = try await ensureEngineImageURL(for: imageItem, service: service)
        let urls = try await client.splitImageGrid(imageURL: engineURL, rows: rows, cols: cols)
        return try await deriveLinkedIONode(from: fromNodeId, label: label, fetchedURLs: urls, client: client)
    }

    func runImageStitch(fromNodeId: String, items: [ImageWorkspaceGalleryItem]) async throws -> String {
        let (client, service) = try await ensureConnectedClientAndService()
        var engineURLs: [String] = []
        for item in items {
            let u = try await ensureEngineImageURL(for: item, service: service)
            engineURLs.append(u)
        }
        guard let stitched = try await client.stitchImages(imageURLs: engineURLs, layout: "grid") else {
            throw StudioAPIError.httpStatus(200, "拼图接口未返回结果。")
        }
        return try await deriveLinkedIONode(from: fromNodeId, label: "拼图汇总（\(items.count)张）", fetchedURLs: [stitched], client: client)
    }

    func runImageControlMap(fromNodeId: String, imageItem: ImageWorkspaceGalleryItem, kind: String, label: String) async throws -> String {
        let (client, service) = try await ensureConnectedClientAndService()
        let engineURL = try await ensureEngineImageURL(for: imageItem, service: service)
        let res = try await client.extractControlMap(imageURL: engineURL, kind: kind)
        guard let imgURL = res.imageURL else {
            throw StudioAPIError.httpStatus(200, "控制图提取未返回结果。")
        }
        var msg = try await deriveLinkedIONode(from: fromNodeId, label: label, fetchedURLs: [imgURL], client: client)
        if !res.colors.isEmpty {
            msg += " · 主色：\(res.colors.prefix(5).joined(separator: " "))"
        }
        return msg
    }

    func deriveAndRunEnhancement(
        fromNodeId: String,
        imageItem: ImageWorkspaceGalleryItem,
        preset: EnhancementPreset,
        modelId: String,
        prompt: String
    ) async {
        guard !busy, draft != nil else { return }
        do {
            let sourceNode = preview?.document.nodes.first(where: { $0.id == fromNodeId })
            let basePos = sourceNode?.position ?? WorkflowPosition(x: 160, y: 160)

            // Determine whether we can connect directly to sourceNode or should stage the exact image in a linked IO node
            var upstreamId = fromNodeId
            var aiPos = WorkflowPosition(x: basePos.x + 340, y: basePos.y + 40)

            let canDirectConnect: Bool = {
                guard let sourceNode else { return false }
                if sourceNode.normalizedType == "io", sourceNode.attachments.count == 1, sourceNode.attachments[0].url == imageItem.url {
                    return true
                }
                if sourceNode.normalizedType == "ai",
                   let active = results.activeVersion(for: sourceNode.id),
                   active.items.count == 1,
                   active.items[0].mediaURL == imageItem.url,
                   cachedOutputsByNode[sourceNode.id] != nil {
                    return true
                }
                return false
            }()

            if !canDirectConnect {
                var imgData = imageItem.data
                if imgData == nil, let client = apiClient, WorkflowInspector.isLocalAssetURL(imageItem.url) {
                    imgData = try? await client.fetchMediaData(relativeAPIPath: imageItem.url)
                }
                if let data = imgData {
                    let fileName = WorkflowArchiveInspector.safeArchiveName(imageItem.title) + (imageItem.title.contains(".") ? "" : ".png")
                    let mime = WorkflowArchiveInspector.resolveMimeType(fileName: fileName, rawType: nil) ?? "image/png"
                    let input = try ImportedMediaInput.fromData(data, fileName: fileName, preferredMimeType: mime)
                    let refIO = try draft!.addNode(type: "io", position: WorkflowPosition(x: basePos.x + 320, y: basePos.y + 40), label: "参考图·\(preset.label)", ioKind: .image, snapToGrid: snapToGrid)
                    try draft!.addAttachments(to: refIO.id, inputs: [input])
                    upstreamId = refIO.id
                    aiPos = WorkflowPosition(x: basePos.x + 640, y: basePos.y + 40)
                }
            }

            let created = try draft!.addNodeAndConnect(from: upstreamId, type: "ai", position: aiPos, label: preset.label, snapToGrid: snapToGrid)
            _ = try draft!.switchAIMode(created.node.id, to: preset.mode, catalog: catalog)
            if !modelId.isEmpty {
                _ = try draft!.selectModel(modelId, for: created.node.id, catalog: catalog)
            }
            var patch: [String: JSONValue?] = [:]
            for (k, v) in preset.extraData {
                patch[k] = v
            }
            let trimmedPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedPrompt.isEmpty {
                let field = preset.mode == .chat ? "systemPrompt" : "prompt"
                patch[field] = .string(trimmedPrompt)
            }
            try draft!.updateAIParameters(created.node.id, patch: patch)
            selectedNodeIds = [created.node.id]
            selectedEdgeId = nil
            syncDraftAssets()
            triggerCanvasCommand(.focusNode(created.node.id))
            runWorkflow(targetNodeId: created.node.id)
        } catch {
            errorMessage = "派生 AI 增强节点失败：\(error.localizedDescription)"
        }
    }

    func optimizePromptViaEngine(prompt: String, targetMode: String, action: String) async throws -> String {
        let (client, _) = try await ensureConnectedClientAndService()
        return try await client.optimizePrompt(prompt: prompt, targetMode: targetMode, action: action)
    }

    func fetchURLIntoIONode(_ nodeId: String, urlString: String) async throws -> String {
        guard canEdit(nodeId) else {
            throw StudioAPIError.httpStatus(0, "当前节点不可编辑。")
        }
        let cleaned = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else {
            throw StudioAPIError.httpStatus(0, "请输入要抓取的网页 URL。")
        }
        let (client, _) = try await ensureConnectedClientAndService()
        let fetched = try await client.fetchReadableURL(cleaned)
        let combined = fetched.title.isEmpty ? fetched.content : "# \(fetched.title)\n\n\(fetched.content)"
        try draft?.updateIOText(nodeId, text: combined)
        scheduleAutoDraftSave()
        appendLog(.success, nodeId: nodeId, nodeLabel: preview?.document.nodes.first(where: { $0.id == nodeId })?.label, message: "已抓取网页正文（\(combined.count) 字符）")
        return "已抓取「\(fetched.title.isEmpty ? cleaned : fetched.title)」（\(combined.count) 字符）"
    }

    // MARK: - M2 Native Image Studio Integration

    func openImageStudio(
        for nodeId: String?,
        initialTab: ImageStudioTab = .draw,
        initialImageIndex: Int = 0,
        inpaintMode: ImageStudioInpaintTaskMode = .inpaint
    ) {
        guard let nodeId,
              let node = preview?.document.nodes.first(where: { $0.id == nodeId }) else {
            openImageStudioSketch(for: nil)
            return
        }
        let gallery = buildImageWorkspaceGallery(for: nodeId)
        if gallery.isEmpty {
            openImageStudioSketch(for: nodeId)
            return
        }
        imageWorkspaceContext = nil
        imageStudioContext = ImageStudioLaunchContext(
            sourceNodeId: nodeId,
            nodeLabel: node.label,
            isSketch: false,
            images: gallery,
            initialImageIndex: initialImageIndex,
            initialLayers: nil,
            initialTab: initialTab,
            initialInpaintTaskMode: inpaintMode
        )
    }

    func openImageStudioSketch(for nodeId: String?) {
        let label = nodeId.flatMap { id in preview?.document.nodes.first(where: { $0.id == id })?.label } ?? "绘制草图"
        imageWorkspaceContext = nil
        imageStudioContext = ImageStudioLaunchContext(
            sourceNodeId: nodeId,
            nodeLabel: label,
            isSketch: true,
            images: [],
            initialImageIndex: 0,
            initialLayers: nil,
            initialTab: .draw,
            initialInpaintTaskMode: .inpaint
        )
    }

    func openImageStudioLayerMergeForSelectedNodes() {
        let selectedNodes = (preview?.document.nodes ?? []).filter {
            selectedNodeIds.contains($0.id) && $0.normalizedType != "group"
        }
        var layers: [(name: String, data: Data)] = []
        for node in selectedNodes {
            let imgs = buildImageWorkspaceGallery(for: node.id)
            for (idx, item) in imgs.enumerated() {
                if let data = item.data {
                    let layerName = imgs.count > 1 ? "\(node.label) #\(idx + 1)" : node.label
                    layers.append((name: layerName, data: data))
                }
            }
        }
        guard !layers.isEmpty else {
            errorMessage = "所选节点暂无可用于图层融合的本地图片数据。"
            return
        }
        imageStudioContext = ImageStudioLaunchContext(
            sourceNodeId: selectedNodes.last?.id,
            nodeLabel: "图层融合（\(layers.count) 层）",
            isSketch: false,
            images: [],
            initialImageIndex: 0,
            initialLayers: layers,
            initialTab: .draw,
            initialInpaintTaskMode: .inpaint
        )
    }

    func openSingleNodeImageLayers(_ nodeId: String) {
        guard !busy, let node = preview?.document.nodes.first(where: { $0.id == nodeId }) else { return }
        let gallery = buildImageWorkspaceGallery(for: nodeId)
        let layers = gallery.compactMap { item in item.data.map { (name: item.title, data: $0) } }
        guard layers.count > 1, layers.count == gallery.count else {
            errorMessage = "请等待所有缩略图加载完成后再融合图层。"
            return
        }
        imageWorkspaceContext = nil
        imageStudioContext = ImageStudioLaunchContext(
            sourceNodeId: node.id, nodeLabel: node.label, isSketch: false, images: gallery,
            initialImageIndex: 0, initialLayers: layers, initialTab: .draw, initialInpaintTaskMode: .inpaint
        )
    }

    func commitImageStudioExport(
        pngData: Data,
        context: ImageStudioLaunchContext,
        destination: WorkflowDraft.StudioImageDestination,
        editableDocument: ImageStudioDocument? = nil
    ) throws {
        guard canSave, var draft, imageStudioContext?.id == context.id else {
            throw ModelSettingsError.message("当前工作流暂时无法写入，请稍后重试。")
        }
        let label = context.isSketch ? "手绘草图" : "\(context.nodeLabel) · 编辑"
        let originalAssets = draft.assetsByURL
        let saved = try draft.saveStudioImage(png: pngData, label: label, to: destination)
        if let editableDocument, let attachment = saved.attachments.first(where: { originalAssets[$0.url] == nil }) {
            let projectURL = projectStore.imageStudioProjectURL(for: attachment.url)
            try ImageStudioProjectCodec.saveProject(editableDocument, to: projectURL)
        }
        self.draft = draft
        selectedNodeIds = [saved.id]
        selectedEdgeId = nil
        syncDraftAssets()
        if case .newIO = destination { triggerCanvasCommand(.focusNode(saved.id)) }
        errorMessage = nil
        appendLog(.success, nodeId: saved.id, nodeLabel: saved.label, message: "图像工作室已保存到 IO 节点")
    }

    func runAiEditFromImageStudio(
        context: ImageStudioLaunchContext, task: WorkflowDraft.StudioEditTask, modelID: String,
        basePNG: Data, maskPNG: Data, prompt: String, ratio: String?
    ) throws {
        guard canSave, !needsRunVerification, var draft, imageStudioContext?.id == context.id else {
            throw ModelSettingsError.message("当前工作流暂时无法执行，请先完成任务状态核对。")
        }
        let target = try draft.addStudioEdit(
            task: task, basePNG: basePNG, maskPNG: maskPNG, prompt: prompt, ratio: ratio,
            modelID: modelID, catalog: catalog, sourceNodeID: context.sourceNodeId, snapToGrid: snapToGrid
        )
        self.draft = draft
        selectedNodeIds = [target.id]
        selectedEdgeId = nil
        syncDraftAssets()
        triggerCanvasCommand(.focusNode(target.id))
        runWorkflow(targetNodeId: target.id)
    }

    // MARK: - Wave 0 Quick Actions, Inline Rename, Output Subset, Storyboard & Document Parsing

    func commitInlineRename(_ nodeId: String, to rawName: String) {
        guard canEdit(nodeId), let node = preview?.document.nodes.first(where: { $0.id == nodeId }) else { return }
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name != node.label,
              !WorkflowInspector.isLocalAssetURL(name),
              !WorkflowInspector.isLocalAssetURL(node.label) else { return }
        draft?.rename(nodeId, to: name)
        errorMessage = nil
        scheduleAutoDraftSave()
    }

    func toggleSelectedOutputIndex(_ index: Int, totalCount: Int, for nodeId: String) {
        guard canEdit(nodeId), totalCount > 1,
              let node = preview?.document.nodes.first(where: { $0.id == nodeId }) else { return }
        let current = node.selectedOutputIndices(totalCount: totalCount) ?? Array(0..<totalCount)
        var next = Set(current)
        if next.contains(index) {
            if next.count > 1 { next.remove(index) }
        } else {
            next.insert(index)
        }
        draft?.setSelectedOutputIndices(Array(next).sorted(), totalCount: totalCount, for: nodeId)
        scheduleAutoDraftSave()
    }

    func preferredModelId(for mode: AIPrimaryMode) -> String? {
        let probe = WorkflowNode(id: "_pref", type: "ai", version: 1, position: WorkflowPosition(), data: ["mode": .string(mode.rawValue)], ui: [:])
        return catalog.options(for: probe).first?.id
    }

    func nodeQuickMediaSummary(for nodeId: String) -> NodeQuickMediaSummary {
        guard let node = preview?.document.nodes.first(where: { $0.id == nodeId }),
              node.normalizedType != "group" else {
            return NodeQuickMediaSummary(images: [], texts: [], audioOrVideoURLs: [], storyboardShotCount: 0, isMixedIO: false)
        }
        let images = buildImageWorkspaceGallery(for: nodeId)
        var texts: [String] = []
        var audioOrVideo: [(url: String, data: Data?, name: String)] = []

        if let active = results.activeVersion(for: nodeId) {
            for item in active.items {
                switch item {
                case .text(_, let content):
                    let t = content.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !t.isEmpty { texts.append(t) }
                case .audio(_, let url), .video(_, let url):
                    audioOrVideo.append((url, outputMediaByURL[url], URL(string: url)?.lastPathComponent ?? node.label))
                case .image:
                    break
                }
            }
        }

        if node.normalizedType == "io" {
            for slot in ioContentBundle(for: node).slots {
                switch slot.kind {
                case .text:
                    let text = slot.value.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !text.isEmpty && !texts.contains(text) { texts.append(text) }
                case .audio, .video:
                    if !audioOrVideo.contains(where: { $0.url == slot.value }) {
                        audioOrVideo.append((slot.value,
                                             draft?.assetsByURL[slot.value]?.data ?? outputMediaByURL[slot.value],
                                             slot.displayName))
                    }
                case .image: break
                }
            }
        }

        let joinedText = texts.joined(separator: "\n\n")
        let shotCount = joinedText.isEmpty ? 0 : WorkflowTextParser.parseStoryboardShots(joinedText).count
        let isEditableIO = node.normalizedType == "io" && (preview.map { !node.hasUpstreamInput(in: $0.document) } ?? true)
        let attKinds = Set(node.attachments.map { $0.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind($0.url) })
        let isMixed = isEditableIO && ((!node.ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !node.attachments.isEmpty) || attKinds.count > 1)

        return NodeQuickMediaSummary(
            images: images,
            texts: texts,
            audioOrVideoURLs: audioOrVideo,
            storyboardShotCount: shotCount,
            isMixedIO: isMixed
        )
    }

    func expandStoryboardFromNode(_ nodeId: String) {
        guard !busy, draft != nil else { return }
        let summary = nodeQuickMediaSummary(for: nodeId)
        let text = summary.texts.joined(separator: "\n\n")
        guard !text.isEmpty else { return }
        let res = draft!.expandStoryboard(
            from: nodeId,
            rawText: text,
            preferredImageModel: preferredModelId(for: .image),
            snapToGrid: snapToGrid
        )
        if res.createdCount > 0 {
            if let first = res.nodeIds.first { selectedNodeIds = [first] }
            syncDraftAssets()
            triggerCanvasCommand(.fitToContent)
            appendLog(.success, nodeId: nodeId, message: "已一键展开 \(res.createdCount) 个分镜镜头（共 \(res.nodeIds.count) 个节点）")
        } else {
            errorMessage = "未检测到可展开的分镜镜头结构。"
        }
    }

    func splitTextFromNode(_ nodeId: String) {
        guard !busy, draft != nil else { return }
        let summary = nodeQuickMediaSummary(for: nodeId)
        let text = summary.texts.joined(separator: "\n\n")
        let ids = draft!.splitTextIntoIONodes(from: nodeId, rawText: text, snapToGrid: snapToGrid)
        if !ids.isEmpty {
            selectedNodeIds = [ids[0]]
            syncDraftAssets()
            appendLog(.success, nodeId: nodeId, message: "已拆分为 \(ids.count) 个独立文本 IO 节点")
        } else {
            errorMessage = "当前文本无法拆分为多个片段（需包含至少 2 个段落、编号或 JSON 数组项）。"
        }
    }

    func mergeSelectedTextNodes() {
        guard !busy, draft != nil, selectedNodeIds.count >= 2 else { return }
        var textsById: [String: String] = [:]
        for nid in selectedNodeIds {
            let t = nodeQuickMediaSummary(for: nid).texts.joined(separator: "\n")
            if !t.isEmpty { textsById[nid] = t }
        }
        if let createdId = draft!.mergeTextNodes(selectedNodeIds, textsByNodeId: textsById, snapToGrid: snapToGrid) {
            selectedNodeIds = [createdId]
            selectedEdgeId = nil
            syncDraftAssets()
            appendLog(.success, nodeId: createdId, message: "已合并 \(textsById.count) 个文本节点")
        } else {
            errorMessage = "所选节点中不足 2 段有效文本可合并。"
        }
    }

    func deriveMergedAIFromSelectedTexts() {
        guard !busy, draft != nil, selectedNodeIds.count >= 2 else { return }
        let textNodeIds = selectedNodeIds.filter { !nodeQuickMediaSummary(for: $0).texts.isEmpty }
        guard textNodeIds.count >= 2 else { return }
        if let aiId = draft!.deriveMergedAINode(
            from: textNodeIds,
            mode: .chat,
            modelId: preferredModelId(for: .chat),
            snapToGrid: snapToGrid
        ) {
            selectedNodeIds = [aiId]
            selectedEdgeId = nil
            syncDraftAssets()
            appendLog(.success, nodeId: aiId, message: "已创建多文本融合 AI 节点（引用 \(textNodeIds.count) 段文本）")
        }
    }

    func stitchSelectedImageNodes() async throws -> String {
        guard selectedNodeIds.count >= 2 else {
            throw StudioAPIError.httpStatus(0, "请先框选至少 2 个含图节点。")
        }
        let sortedIds = (preview?.document.nodes ?? [])
            .filter { selectedNodeIds.contains($0.id) }
            .sorted { $0.position.y != $1.position.y ? $0.position.y < $1.position.y : $0.position.x < $1.position.x }
            .map(\.id)
        var allItems: [ImageWorkspaceGalleryItem] = []
        for nid in sortedIds {
            allItems.append(contentsOf: buildImageWorkspaceGallery(for: nid))
        }
        guard allItems.count >= 2, let anchorId = sortedIds.first else {
            throw StudioAPIError.httpStatus(0, "所选节点中不足 2 张图片。")
        }
        return try await runImageStitch(fromNodeId: anchorId, items: Array(allItems.prefix(16)))
    }

    func transcribeAudioFromNode(_ nodeId: String) async throws -> String {
        let summary = nodeQuickMediaSummary(for: nodeId)
        guard let target = summary.audioOrVideoURLs.first else {
            throw StudioAPIError.httpStatus(0, "当前节点未找到音频或视频文件。")
        }
        let (client, service) = try await ensureConnectedClientAndService()
        let engineURL: String
        if let asset = draft?.assetsByURL[target.url] {
            engineURL = try await service.uploadAsset(asset)
        } else if WorkflowInspector.isLocalAssetURL(target.url) {
            engineURL = target.url
        } else if let data = target.data {
            let mime = WorkflowArchiveInspector.resolveMimeType(fileName: target.name, rawType: nil) ?? "audio/mpeg"
            let temp = InspectedArchiveAsset(url: target.url, entry: "assets/\(target.name)", fileName: target.name, mimeType: mime, data: data)
            engineURL = try await service.uploadAsset(temp)
        } else {
            throw StudioAPIError.httpStatus(0, "无法读取该音视频数据。")
        }

        let transcript = try await client.transcribeAudio(mediaURL: engineURL)
        let sourceNode = preview?.document.nodes.first(where: { $0.id == nodeId })
        let pos = WorkflowPosition(
            x: (sourceNode?.position.x ?? 160) + (sourceNode?.width ?? 280) + 120,
            y: sourceNode?.position.y ?? 160
        )
        if let created = try draft?.addNode(type: "io", position: pos, label: "转写文本", ioKind: .text, snapToGrid: snapToGrid) {
            try draft?.updateIOText(created.id, text: transcript)
            selectedNodeIds = [created.id]
            selectedEdgeId = nil
            syncDraftAssets()
            appendLog(.success, nodeId: created.id, nodeLabel: "转写文本", message: "音视频转写完成（\(transcript.count) 字符）")
        }
        return "已完成语音转写（\(transcript.count) 字符）"
    }

    func splitMixedIONode(_ nodeId: String) {
        guard !busy, draft != nil else { return }
        let ids = draft!.splitMixedIONode(nodeId, snapToGrid: snapToGrid)
        if !ids.isEmpty {
            selectedNodeIds = [ids[0]]
            syncDraftAssets()
            appendLog(.success, nodeId: nodeId, message: "已将混合 IO 节点拆分为 \(ids.count) 个单一类型 IO 节点")
        }
    }

    func dropFilesOntoAINode(_ aiNodeId: String, urls: [URL]) {
        guard !busy, !urls.isEmpty, draft != nil,
              let aiNode = preview?.document.nodes.first(where: { $0.id == aiNodeId }),
              aiNode.normalizedType == "ai" else { return }
        let ioPos = WorkflowPosition(x: max(20, aiNode.position.x - 360), y: aiNode.position.y)
        do {
            let newIO = try draft!.addNode(type: "io", position: ioPos, label: "输入素材", snapToGrid: snapToGrid)
            importFilesIntoIO(newIO.id, urls: urls)
            _ = try draft!.connect(source: newIO.id, target: aiNodeId)
            syncDraftAssets()
            appendLog(.info, nodeId: aiNodeId, nodeLabel: aiNode.label, message: "已拖入 \(urls.count) 个文件并自动创建连线")
        } catch {
            errorMessage = "拖入文件创建连线失败：\(error.localizedDescription)"
        }
    }

    func runQuickSingleImageEnhancement(fromNodeId: String, kind: String) {
        let gallery = buildImageWorkspaceGallery(for: fromNodeId)
        guard let item = gallery.first else { return }
        let modelId = preferredModelId(for: .image) ?? ""
        guard !modelId.isEmpty else {
            showingModelSettings = true
            errorMessage = "请先在模型设置中启用图像模型。"
            return
        }
        let preset: EnhancementPreset
        if kind == "remove-bg" {
            preset = EnhancementPreset(
                id: "remove-bg",
                label: "智能抠图",
                symbol: "scissors",
                mode: .image,
                extraData: [
                    "imageTaskMode": .string("remove-bg"),
                    "background": .string("transparent"),
                    "output_format": .string("png"),
                    "prompt": .string("精准抠出参考图主体，边缘干净无白边，输出透明背景 PNG。"),
                ]
            )
        } else {
            preset = EnhancementPreset(
                id: "upscale-2x",
                label: "AI 放大 2×",
                symbol: "arrow.up.left.and.arrow.down.right",
                mode: .image,
                extraData: [
                    "imageTaskMode": .string("upscale"),
                    "upscaleScale": .string("2x"),
                    "upscaleMode": .string("faithful"),
                    "prompt": .string("忠实提升参考图清晰度与材质锐度，保持主体轮廓、配色与文字完全不变。"),
                ]
            )
        }
        Task {
            await deriveAndRunEnhancement(
                fromNodeId: fromNodeId,
                imageItem: item,
                preset: preset,
                modelId: modelId,
                prompt: preset.extraData["prompt"]?.stringValue ?? ""
            )
        }
    }

    func canvasResultPreviews() -> [String: CanvasNodeResultPreview] {
        guard let doc = preview?.document else { return [:] }
        var map: [String: CanvasNodeResultPreview] = [:]
        for node in doc.nodes where node.normalizedType != "group" {
            let versions = results.versions(for: node.id)
            let active = results.activeVersion(for: node.id)

            var latestImg: NSImage?
            var latestImgs: [NSImage] = []
            var imageURLs: [String] = []
            var texts: [String] = []
            var videos: [(url: String, name: String)] = []
            var audios: [(url: String, name: String)] = []
            var latestKind: IONodeKind?
            var liveBundle: ResolvedNodeMediaBundle?

            if node.normalizedType == "io" {
                let bundle = WorkflowUpstreamResolver.resolveIONodeContent(for: node, in: doc, results: results)
                liveBundle = bundle
                if bundle.hasUpstream && !bundle.isEmpty {
                    for slot in bundle.slots {
                        if latestKind == nil { latestKind = slot.kind }
                        switch slot.kind {
                        case .image:
                            let cachedImg: NSImage? = thumbnails[slot.value] ?? outputThumbnails[slot.value]
                            let fallbackData: Data? = draft?.assetsByURL[slot.value]?.data ?? outputMediaByURL[slot.value]
                            if let img = cachedImg ?? fallbackData.flatMap({ NSImage(data: $0) }) {
                                if latestImg == nil { latestImg = img }
                                latestImgs.append(img)
                                imageURLs.append(slot.value)
                            }
                        case .text:
                            if !slot.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                texts.append(slot.value)
                            }
                        case .video:
                            videos.append((url: slot.value, name: slot.displayName))
                        case .audio:
                            audios.append((url: slot.value, name: slot.displayName))
                        }
                    }
                    let activeIdxInList = active.flatMap { act in versions.firstIndex(where: { $0.id == act.id }) } ?? 0
                    map[node.id] = CanvasNodeResultPreview(
                        versionCount: versions.count,
                        activeVersionIndex: max(1, versions.count - activeIdxInList),
                        activeItemCount: bundle.slots.count,
                        latestImage: latestImg,
                        latestImages: latestImgs,
                        imageURLs: imageURLs,
                        latestText: texts.first,
                        texts: texts,
                        videos: videos,
                        audios: audios,
                        latestKind: latestKind,
                        liveBundle: bundle
                    )
                    continue
                }
            }

            guard !versions.isEmpty, let active else {
                if let bundle = liveBundle, !bundle.isEmpty {
                    map[node.id] = CanvasNodeResultPreview(
                        versionCount: 0,
                        activeVersionIndex: 0,
                        activeItemCount: bundle.slots.count,
                        latestImage: nil,
                        latestImages: [],
                        imageURLs: [],
                        latestText: bundle.texts.first?.value,
                        texts: bundle.texts.map(\.value),
                        videos: bundle.videos.map { ($0.value, $0.displayName) },
                        audios: bundle.audios.map { ($0.value, $0.displayName) },
                        latestKind: bundle.distinctKinds.first,
                        liveBundle: bundle
                    )
                }
                continue
            }

            for item in active.items {
                if latestKind == nil { latestKind = item.kind }
                switch item {
                case .image(_, let url):
                    if let img = outputThumbnails[url] ?? outputMediaByURL[url].flatMap(NSImage.init(data:)) {
                        if latestImg == nil { latestImg = img }
                        latestImgs.append(img)
                        imageURLs.append(url)
                    }
                case .text(_, let content):
                    if !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        texts.append(content)
                    }
                case .video(_, let url):
                    videos.append((url: url, name: URL(string: url)?.lastPathComponent ?? "视频"))
                case .audio(_, let url):
                    audios.append((url: url, name: URL(string: url)?.lastPathComponent ?? "音频"))
                }
            }
            let activeIdxInList = versions.firstIndex(where: { $0.id == active.id }) ?? 0
            let displayVersionNumber = versions.count - activeIdxInList
            map[node.id] = CanvasNodeResultPreview(
                versionCount: versions.count,
                activeVersionIndex: displayVersionNumber,
                activeItemCount: active.items.count,
                latestImage: latestImg,
                latestImages: latestImgs,
                imageURLs: imageURLs,
                latestText: texts.first,
                texts: texts,
                videos: videos,
                audios: audios,
                latestKind: latestKind,
                liveBundle: liveBundle
            )
        }
        return map
    }

    // MARK: - M1.6 Generation Results & History

    private func prefetchOutputMedia(for items: [GeneratedOutputItem]) {
        guard let client = apiClient else { return }
        let tabId = activeTabId
        let workflowId = draft?.id
        for item in items {
            guard let url = item.mediaURL, WorkflowInspector.isLocalAssetURL(url), outputMediaByURL[url] == nil else { continue }
            Task { [weak self] in
                guard let data = try? await client.fetchMediaData(relativeAPIPath: url), let self else { return }
                let mime = WorkflowArchiveInspector.resolveMimeType(fileName: URL(string: url)?.lastPathComponent ?? "out.png", rawType: nil) ?? "application/octet-stream"
                let cgThumb = ThumbnailGenerator.makeThumbnail(for: data, mimeType: mime, maxPixelSize: 512)
                let thumbnail = cgThumb.map { NSImage(cgImage: $0, size: .zero) }
                if self.activeTabId == tabId, self.draft?.id == workflowId {
                    self.outputMediaByURL[url] = data
                    self.outputThumbnails[url] = thumbnail
                    self.scheduleAutoDraftSave()
                } else if let index = self.openTabs.firstIndex(where: { $0.id == tabId && $0.draft.id == workflowId }) {
                    self.openTabs[index].outputMediaByURL[url] = data
                    self.openTabs[index].outputThumbnails[url] = thumbnail
                    self.autoSaveTasks.removeValue(forKey: tabId)?.cancel()
                    self.enqueueAutoDraft(self.openTabs[index])
                }
            }
        }
    }

    private func invalidateDownstreamCache(from nodeId: String, in document: WorkflowDocument) {
        let edges = ExecutionPayloadBuilder.selectSubgraph(document: document, targetNodeId: nil).edges
        let outgoing = Dictionary(grouping: edges, by: \.source)
        var queue = (outgoing[nodeId] ?? []).map(\.target)
        var visited: Set<String> = [nodeId]
        while let id = queue.popLast() {
            guard visited.insert(id).inserted else { continue }
            cachedOutputsByNode.removeValue(forKey: id)
            queue.append(contentsOf: (outgoing[id] ?? []).map(\.target))
        }
    }

    func selectResultVersion(_ versionId: String, for nodeId: String) {
        let previous = results.activeVersion(for: nodeId)?.id
        results.selectVersion(versionId, for: nodeId)
        if let active = results.activeVersion(for: nodeId) {
            if previous != active.id, let document = draft?.preview.document,
               let fingerprint = ExecutionPayloadBuilder.computeNodeFingerprints(document: document)[nodeId] {
                hasUnsavedResults = true
                invalidateDownstreamCache(from: nodeId, in: document)
                cachedOutputsByNode[nodeId] = (fingerprint, active.rawOutputs)
            }
            prefetchOutputMedia(for: active.items)
        }
        scheduleAutoDraftSave()
    }

    func cycleResultVersion(for nodeId: String) {
        let versions = results.versions(for: nodeId)
        guard versions.count > 1 else { return }
        let activeId = results.activeVersion(for: nodeId)?.id
        let currentIdx = versions.firstIndex(where: { $0.id == activeId }) ?? 0
        let nextIdx = (currentIdx + 1) % versions.count
        selectResultVersion(versions[nextIdx].id, for: nodeId)
    }

    func previewResultItem(_ item: GeneratedOutputItem, title: String) {
        switch item {
        case .text(_, let content):
            previewItem = MediaPreviewItem(title: title, mimeType: "text/plain", kind: .text, data: nil, text: content)
        case .image(_, let url), .video(_, let url), .audio(_, let url):
            let fileName = URL(string: url)?.lastPathComponent ?? title
            let mime = WorkflowArchiveInspector.resolveMimeType(fileName: fileName, rawType: nil) ?? "application/octet-stream"
            if let data = outputMediaByURL[url] {
                previewItem = MediaPreviewItem(title: fileName, mimeType: mime, kind: item.kind, data: data, text: nil)
            } else if let client = apiClient {
                Task { [weak self] in
                    do {
                        let data = try await client.fetchMediaData(relativeAPIPath: url)
                        self?.outputMediaByURL[url] = data
                        self?.previewItem = MediaPreviewItem(title: fileName, mimeType: mime, kind: item.kind, data: data, text: nil)
                    } catch {
                        self?.errorMessage = "无法读取生成结果文件：\(error.localizedDescription)"
                    }
                }
            } else {
                errorMessage = "未缓存该结果文件，请先连接本地引擎。"
            }
        }
    }

    func saveResultItemToDisk(_ item: GeneratedOutputItem, suggestedTitle: String) {
        let panel = NSSavePanel()
        panel.title = "保存生成结果到本地"
        switch item {
        case .text(_, let content):
            panel.allowedContentTypes = [.plainText]
            panel.nameFieldStringValue = WorkflowArchiveInspector.safeArchiveName(suggestedTitle) + ".txt"
            guard panel.runModal() == .OK, let dest = panel.url else { return }
            do {
                try Data(content.utf8).write(to: dest, options: .atomic)
                errorMessage = nil
            } catch {
                errorMessage = "保存文本失败：\(error.localizedDescription)"
            }
        case .image(_, let url), .video(_, let url), .audio(_, let url):
            let remoteName = URL(string: url)?.lastPathComponent ?? (suggestedTitle + ".png")
            panel.nameFieldStringValue = WorkflowArchiveInspector.safeArchiveName(remoteName)
            guard panel.runModal() == .OK, let dest = panel.url else { return }
            if let cached = outputMediaByURL[url] {
                do {
                    try cached.write(to: dest, options: .atomic)
                    errorMessage = nil
                } catch {
                    errorMessage = "保存文件失败：\(error.localizedDescription)"
                }
            } else if let client = apiClient {
                Task { [weak self] in
                    do {
                        let data = try await client.fetchMediaData(relativeAPIPath: url)
                        self?.outputMediaByURL[url] = data
                        try data.write(to: dest, options: .atomic)
                        self?.errorMessage = nil
                    } catch {
                        self?.errorMessage = "下载并保存文件失败：\(error.localizedDescription)"
                    }
                }
            }
        }
    }

    func reuseResultVersionAsInput(version: GenerationResultVersion, itemIndex: Int?) {
        guard !busy, draft != nil else { return }
        do {
            let (ioId, _) = try WorkflowResultsStore.reuseAsInput(
                version: version,
                itemIndex: itemIndex,
                mediaBytes: outputMediaByURL,
                into: &draft!
            )
            selectedNodeIds = [ioId]
            selectedEdgeId = nil
            syncDraftAssets()
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    // MARK: - M1.7 Managed Projects, Recent Projects, Recovery & Asset Relink

    func saveManagedProject() {
        guard let currentDraft = draft, canSave else { return }
        saving = true
        errorMessage = nil
        let targetId = currentProjectId ?? currentDraft.preview.document.id
        let currentResults = results
        let media = outputMediaByURL
        let store = projectStore
        Task {
            defer { saving = false }
            do {
                let entry = try await Task.detached(priority: .userInitiated) {
                    try store.saveProject(id: targetId, draft: currentDraft, results: currentResults, outputMediaByURL: media)
                }.value
                self.currentProjectId = entry.id
                self.draft?.markSaved()
                self.hasUnsavedResults = false
                self.sourceFileName = entry.name
                self.recentProjects = store.listRecentProjects()
                self.scheduleAutoDraftSave()
            } catch {
                self.errorMessage = "保存项目失败：\(error.localizedDescription)"
            }
        }
    }

    func openRecentProject(_ entry: RecentProjectEntry) {
        guard !busy, confirmDiscard() else { return }
        if !entry.isManagedProject {
            openCopy(from: URL(fileURLWithPath: entry.filePath))
            return
        }
        errorMessage = nil
        do {
            let loaded = try projectStore.openManagedProject(id: entry.id)
            draft = loaded.draft
            currentProjectId = loaded.projectId
            sourceFileName = loaded.sourceFileName
            results = loaded.results
            hasUnsavedResults = false
            outputMediaByURL = loaded.outputMediaByURL
            outputThumbnails = buildOutputThumbnails(from: loaded.outputMediaByURL)
            selectedNodeIds = loaded.draft.preview.document.nodes.first.map { [$0.id] } ?? []
            selectedEdgeId = nil
            resetRunPresentation()
            recentProjects = projectStore.listRecentProjects()
            syncDraftAssets()
            refreshRunHistory()
        } catch {
            errorMessage = "打开项目失败：\(error.localizedDescription)"
        }
    }

    func exportPortableZipForElectron() {
        guard let draft, canSave else { return }
        let panel = NSSavePanel()
        panel.title = "导出便携 ZIP 给 Electron"
        panel.message = "导出包含 workflow.json、assets.json 与全部内嵌素材的跨端便携包。"
        panel.allowedContentTypes = [.zip]
        panel.nameFieldStringValue = WorkflowArchiveInspector.safeArchiveName(draft.preview.document.name) + "-跨端导出.zip"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        saving = true
        errorMessage = nil
        Task {
            defer { saving = false }
            do {
                try await Task.detached(priority: .userInitiated) { try draft.writeCopy(to: url) }.value
            } catch POSIXError.EEXIST {
                errorMessage = "文件已存在，请换一个名称导出。"
            } catch {
                errorMessage = "跨端导出失败：\(error.localizedDescription)"
            }
        }
    }

    func relinkMissingAsset(_ missingURL: String) {
        guard !busy, draft != nil else { return }
        let panel = NSOpenPanel()
        panel.title = "重新关联缺失素材：\(URL(string: missingURL)?.lastPathComponent ?? missingURL)"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [.image, .movie, .audio]
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let input = try ImportedMediaInput.fromFileURL(url)
            try draft?.relinkMissingAsset(for: missingURL, with: input)
            invalidateRunCache()
            syncDraftAssets()
            errorMessage = nil
        } catch {
            errorMessage = "素材重连失败：\(error.localizedDescription)"
        }
    }

    func restoreRecoveredDraft() {
        guard !busy, let recovered = recoverableDraft else { return }
        var restored = recovered.draft
        if recovered.metadata.isDirty { restored.markRecoveredChanges() }
        let tab = WorkspaceTabItem(
            id: recovered.tabId ?? UUID(), name: recovered.metadata.name,
            isModified: restored.isModified, draft: restored, currentProjectId: recovered.metadata.projectId,
            sourceFileName: recovered.metadata.sourceFileName, results: recovered.results,
            outputMediaByURL: recovered.outputMediaByURL,
            outputThumbnails: buildOutputThumbnails(from: recovered.outputMediaByURL),
            selectedNodeIds: restored.preview.document.nodes.first.map { [$0.id] } ?? [],
            nodeRunStates: [:], runPhase: recovered.metadata.activeRun?.confirmedTerminal == false ? .uncertain : .idle,
            activeRunId: recovered.metadata.activeRun.flatMap { $0.runId.isEmpty ? nil : $0.runId },
            needsRunVerification: recovered.metadata.activeRun?.confirmedTerminal == false,
            runStatusMessage: recovered.metadata.activeRun?.confirmedTerminal == false
                ? "已恢复草稿。请核对未确认的运行状态后再执行。" : nil,
            hasUnsavedResults: recovered.metadata.hasUnsavedResults == true
        )
        recoverableDrafts.removeFirst()
        syncActiveTabMetadata()
        openTabs.append(tab)
        activateTabItem(tab)
        if recovered.tabId == nil {
            scheduleAutoDraftSave(immediate: true)
            clearTabDraft(nil)
        }
    }

    func discardRecoveredDraft() {
        guard storageOperation == nil, let recovered = recoverableDraft,
              confirmDiscardChanges([recovered.metadata.name]),
              storageOperation == nil, let current = recoverableDraft, current.tabId == recovered.tabId else { return }
        clearTabDraft(recovered.tabId)
        recoverableDrafts.removeFirst()
    }

    private func buildOutputThumbnails(from media: [String: Data]) -> [String: NSImage] {
        var result: [String: NSImage] = [:]
        for (url, data) in media {
            let fileName = URL(string: url)?.lastPathComponent ?? "out.png"
            let mime = WorkflowArchiveInspector.resolveMimeType(fileName: fileName, rawType: nil) ?? ""
            if let cg = ThumbnailGenerator.makeThumbnail(for: data, mimeType: mime, maxPixelSize: 512) {
                result[url] = NSImage(cgImage: cg, size: .zero)
            }
        }
        return result
    }

    func undo() {
        if canUndo {
            draft?.undo()
            syncDraftAssets()
        }
    }

    func redo() {
        if canRedo {
            draft?.redo()
            syncDraftAssets()
        }
    }

    func canEdit(_ id: String) -> Bool { !busy && draft?.canEdit(id) == true }
    func move(_ id: String, to position: WorkflowPosition) {
        if canEdit(id) { draft?.move(id, to: position, snapToGrid: snapToGrid) }
    }

    func moveNodes(_ updates: [String: WorkflowPosition]) {
        guard !busy else { return }
        draft?.moveNodes(updates, snapToGrid: snapToGrid)
    }

    func newBlankWorkflow() {
        guard !busy, confirmDiscard() else { return }
        cancelImport()
        draft = WorkflowDraft.blank(name: "未命名工作流")
        sourceFileName = "未命名工作流.json"
        currentProjectId = nil
        results = WorkflowResultsStore()
        hasUnsavedResults = false
        outputMediaByURL = [:]
        outputThumbnails = [:]
        selectedNodeIds = []
        selectedEdgeId = nil
        resetRunPresentation()
        errorMessage = nil
        syncDraftAssets()
    }

    func addCanvasNode(
        type: String,
        at position: WorkflowPosition? = nil,
        label: String? = nil,
        ioKind: IONodeKind? = nil,
        aiMode: AIPrimaryMode? = nil
    ) {
        guard !busy else { return }
        if draft == nil {
            draft = WorkflowDraft.blank(name: "未命名工作流")
            sourceFileName = "未命名工作流.json"
        }
        let existingCount = preview?.document.nodes.count ?? 0
        let pos = position ?? WorkflowPosition(x: 80 + Double(existingCount % 4) * 340, y: 100 + Double(existingCount / 4) * 240)
        do {
            if let created = try draft?.addNode(type: type, position: pos, label: label, ioKind: ioKind, aiMode: aiMode, snapToGrid: snapToGrid) {
                selectedNodeIds = [created.id]
                selectedEdgeId = nil
                nodePickerCanvasPosition = nil
                errorMessage = nil
                scheduleAutoDraftSave()
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func connectNodes(source: String, target: String) {
        guard !busy else { return }
        do {
            let edge = try draft?.connect(source: source, target: target)
            selectedEdgeId = edge?.id
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func disconnectEdge(_ edgeId: String) {
        guard !busy else { return }
        do {
            try draft?.disconnect(edgeId: edgeId)
            if selectedEdgeId == edgeId { selectedEdgeId = nil }
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func deleteSelection() {
        guard !busy else { return }
        if let edgeId = selectedEdgeId {
            disconnectEdge(edgeId)
            return
        }
        guard !selectedNodeIds.isEmpty else { return }
        do {
            try draft?.removeNodes(selectedNodeIds)
            selectedNodeIds = []
            syncDraftAssets()
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func copySelection() {
        guard !busy, !selectedNodeIds.isEmpty, let draft else { return }
        let payload = draft.copyNodes(selectedNodeIds)
        if !payload.nodes.isEmpty {
            clipboard = payload
            errorMessage = nil
        }
    }

    func pasteSelection() {
        guard !busy else { return }
        if let clipboard, !clipboard.nodes.isEmpty, let pasted = draft?.pasteNodes(clipboard, snapToGrid: snapToGrid) {
            selectedNodeIds = Set(pasted)
            selectedEdgeId = nil
            syncDraftAssets()
            errorMessage = nil
            return
        }
        if let node = selectedNode, node.normalizedType == "io", canEdit(node.id) {
            pasteImageIntoIO(node.id)
        }
    }

    func groupSelection() {
        guard !busy, !selectedNodeIds.isEmpty else { return }
        do {
            if let group = try draft?.groupNodes(selectedNodeIds) {
                selectedNodeIds = [group.id]
                selectedEdgeId = nil
                errorMessage = nil
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func ungroupSelected() {
        guard !busy, let node = selectedNode, node.normalizedType == "group" else { return }
        do {
            try draft?.ungroup(node.id)
            selectedNodeIds = []
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func toggleLockSelection() {
        guard !busy, !selectedNodeIds.isEmpty, let preview else { return }
        let anyUnlocked = selectedNodeIds.contains { id in
            preview.document.nodes.first(where: { $0.id == id })?.data["locked"]?.boolValue != true
        }
        draft?.setLocked(selectedNodeIds, locked: anyUnlocked)
    }

    func reorderImages(_ id: String, from: Int, to: Int) {
        guard canEdit(id) else { return }
        do {
            try draft?.reorderAttachments(id, from: from, to: to)
            syncDraftAssets()
            errorMessage = nil
            scheduleAutoDraftSave()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func updateIOText(_ id: String, text: String) {
        guard canEdit(id) else { return }
        do {
            try draft?.updateIOText(id, text: text)
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func switchIOKind(_ id: String, to kind: IONodeKind) {
        guard canEdit(id) else { return }
        do {
            try draft?.setIOKind(id, to: kind, forceClear: false)
            syncDraftAssets()
            errorMessage = nil
        } catch IOEditError.attachmentReferenced(_, let usages) {
            let targets = Array(Set(usages.map(\.nodeLabel))).sorted().joined(separator: "、")
            let alert = NSAlert()
            alert.messageText = "切换 IO 类型并移除引用？"
            alert.informativeText = "当前素材正被「\(targets)」的提示词引用。切换到「\(kind.title)」将清空当前素材并同步移除对应引用（支持撤销）。"
            alert.addButton(withTitle: "确认切换").hasDestructiveAction = true
            alert.addButton(withTitle: "取消")
            guard alert.runModal() == .alertFirstButtonReturn else { return }
            do {
                try draft?.setIOKind(id, to: kind, forceClear: true)
                syncDraftAssets()
                errorMessage = nil
            } catch {
                errorMessage = error.localizedDescription
            }
        } catch IOEditError.kindSwitchWouldClearContent(let current) {
            let alert = NSAlert()
            alert.messageText = "切换 IO 类型？"
            alert.informativeText = "切换到「\(kind.title)」将清空当前的「\(current.title)」内容（支持撤销）。"
            alert.addButton(withTitle: "确认切换").hasDestructiveAction = true
            alert.addButton(withTitle: "取消")
            guard alert.runModal() == .alertFirstButtonReturn else { return }
            do {
                try draft?.setIOKind(id, to: kind, forceClear: true)
                syncDraftAssets()
                errorMessage = nil
            } catch {
                errorMessage = error.localizedDescription
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func pickFilesForIO(_ id: String) {
        guard canEdit(id), let node = preview?.document.nodes.first(where: { $0.id == id }) else { return }
        let panel = NSOpenPanel()
        panel.title = "添加素材文件"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        switch node.ioKind {
        case .image: panel.allowedContentTypes = [.image]
        case .video: panel.allowedContentTypes = [.movie, .video]
        case .audio: panel.allowedContentTypes = [.audio]
        case .text:
            var types: [UTType] = [.plainText, .json, .pdf, .commaSeparatedText]
            if let docx = UTType(filenameExtension: "docx") { types.append(docx) }
            panel.allowedContentTypes = types
        case nil:
            var types: [UTType] = [.image, .movie, .audio, .plainText, .json, .pdf, .commaSeparatedText]
            if let docx = UTType(filenameExtension: "docx") { types.append(docx) }
            panel.allowedContentTypes = types
        }
        guard panel.runModal() == .OK, !panel.urls.isEmpty else { return }
        importFilesIntoIO(id, urls: panel.urls)
    }

    func importFilesIntoIO(_ id: String, urls: [URL]) {
        guard canEdit(id), !urls.isEmpty else { return }
        let structuredDocExts: Set<String> = ["docx", "pdf", "csv", "tsv"]
        do {
            var mediaInputs: [ImportedMediaInput] = []
            var textSnippets: [String] = []
            var structuredDocs: [URL] = []
            for url in urls {
                let ext = url.pathExtension.lowercased()
                if structuredDocExts.contains(ext) {
                    structuredDocs.append(url)
                } else if let media = try? ImportedMediaInput.fromFileURL(url) {
                    mediaInputs.append(media)
                } else {
                    let content = try ImportedMediaInput.readPlainText(from: url)
                    textSnippets.append("[\(url.lastPathComponent)]\n\(content)")
                }
            }
            if !mediaInputs.isEmpty {
                try draft?.addAttachments(to: id, inputs: mediaInputs)
                syncDraftAssets()
            }
            if !textSnippets.isEmpty, let node = preview?.document.nodes.first(where: { $0.id == id }) {
                let merged = ([node.ioText] + textSnippets).filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.joined(separator: "\n")
                try draft?.updateIOText(id, text: merged)
            }
            errorMessage = nil

            if !structuredDocs.isEmpty {
                Task { [weak self] in
                    guard let self else { return }
                    for docURL in structuredDocs {
                        do {
                            let data = try Data(contentsOf: docURL)
                            let (client, _) = try await self.ensureConnectedClientAndService()
                            let parsed = try await client.parseDocument(fileName: docURL.lastPathComponent, data: data)
                            if let node = self.preview?.document.nodes.first(where: { $0.id == id }) {
                                let entry = "[\(docURL.lastPathComponent)]\n\(parsed.text)"
                                let merged = ([node.ioText, entry]).filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.joined(separator: "\n\n")
                                try self.draft?.updateIOText(id, text: merged)
                                self.scheduleAutoDraftSave()
                                self.appendLog(.success, nodeId: id, nodeLabel: node.label, message: "已解析文档 \(docURL.lastPathComponent)（\(parsed.charCount) 字符）")
                            }
                        } catch {
                            self.errorMessage = "解析文档 \(docURL.lastPathComponent) 失败：\(error.localizedDescription)"
                        }
                    }
                }
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func pasteImageIntoIO(_ id: String) {
        guard canEdit(id) else { return }
        let pb = NSPasteboard.general
        if let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
            importFilesIntoIO(id, urls: urls)
            return
        }
        let pngData: Data?
        if let directPNG = pb.data(forType: .png) {
            pngData = directPNG
        } else if let tiff = pb.data(forType: .tiff), let rep = NSBitmapImageRep(data: tiff) {
            pngData = rep.representation(using: .png, properties: [:])
        } else {
            pngData = nil
        }
        guard let data = pngData, !data.isEmpty else {
            errorMessage = "剪贴板中没有可粘贴的图片或文件。"
            return
        }
        let stamp = Int(Date().timeIntervalSince1970)
        do {
            let input = try ImportedMediaInput.fromData(data, fileName: "粘贴图片-\(stamp).png", preferredMimeType: "image/png")
            try draft?.addAttachments(to: id, inputs: [input])
            syncDraftAssets()
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func replaceAttachmentForIO(_ id: String, at index: Int) {
        guard canEdit(id), let node = preview?.document.nodes.first(where: { $0.id == id }) else { return }
        let panel = NSOpenPanel()
        panel.title = "替换素材文件"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        switch node.ioKind {
        case .image: panel.allowedContentTypes = [.image]
        case .video: panel.allowedContentTypes = [.movie, .video]
        case .audio: panel.allowedContentTypes = [.audio]
        default: panel.allowedContentTypes = [.image, .movie, .audio]
        }
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let input = try ImportedMediaInput.fromFileURL(url)
            try draft?.replaceAttachment(in: id, at: index, with: input)
            syncDraftAssets()
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func removeAttachmentForIO(_ id: String, at index: Int) {
        guard canEdit(id), let draft else { return }
        let usages = draft.downstreamReferences(for: id, attachmentIndex: index)
        if !usages.isEmpty {
            let fileName = preview?.document.nodes.first(where: { $0.id == id })?.attachments[safe: index]?.name ?? "该素材"
            let targets = Array(Set(usages.map(\.nodeLabel))).sorted().joined(separator: "、")
            let tokens = Array(Set(usages.flatMap(\.tokens))).sorted().joined(separator: "、")
            let alert = NSAlert()
            alert.messageText = "删除被引用的素材？"
            alert.informativeText = "「\(fileName)」正被「\(targets)」的提示词引用（\(tokens)）。删除后将同步移除对应引用并重排后续编号（支持撤销）。"
            alert.addButton(withTitle: "确认删除").hasDestructiveAction = true
            alert.addButton(withTitle: "取消")
            guard alert.runModal() == .alertFirstButtonReturn else { return }
        }
        do {
            try self.draft?.removeAttachment(in: id, at: index, force: true)
            syncDraftAssets()
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func openPreview(for file: WorkflowFileAttachment) {
        let asset = draft?.assetsByURL[file.url]
        let mime = asset?.mimeType ?? file.mimeType ?? "application/octet-stream"
        let kind: IONodeKind = if mime.hasPrefix("image/") { .image }
            else if mime.hasPrefix("video/") { .video }
            else if mime.hasPrefix("audio/") { .audio }
            else { WorkflowNode.classifyURLKind(file.url) }
        previewItem = MediaPreviewItem(title: file.name, mimeType: mime, kind: kind, data: asset?.data, text: nil)
    }

    func openTextPreview(title: String, text: String) {
        previewItem = MediaPreviewItem(title: title, mimeType: "text/plain", kind: .text, data: nil, text: text)
    }

    func renameSelected() {
        guard let node = selectedNode else { return }
        renameNode(node.id)
    }

    func renameNode(_ nodeId: String) {
        guard canEdit(nodeId), let node = preview?.document.nodes.first(where: { $0.id == nodeId }) else { return }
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

    func openPromptEditor(for nodeId: String) {
        guard canEdit(nodeId),
              let node = preview?.document.nodes.first(where: { $0.id == nodeId }),
              node.normalizedType == "ai" else { return }
        selectedNodeIds = [nodeId]
        selectedEdgeId = nil
        editingPrompt = true
    }

    func confirmDiscardImageStudio() -> Bool {
        let panel = NSAlert()
        panel.messageText = "放弃图像工作室的未保存修改？"
        panel.informativeText = "选择“继续编辑”可返回工作室保存工程。"
        panel.addButton(withTitle: "继续编辑")
        panel.addButton(withTitle: "放弃修改").hasDestructiveAction = true
        return panel.runModal() == .alertSecondButtonReturn
    }

    private func confirmDiscardChanges(_ names: [String]) -> Bool {
        guard !names.isEmpty else { return true }
        let panel = NSAlert()
        panel.messageText = "放弃尚未保存的修改？"
        panel.informativeText = names.joined(separator: "、")
        panel.addButton(withTitle: "继续编辑")
        panel.addButton(withTitle: "放弃修改").hasDestructiveAction = true
        return panel.runModal() == .alertSecondButtonReturn
    }

    func confirmDiscard() -> Bool {
        guard !busy, !needsRunVerification else {
            if needsRunVerification {
                showingResultsDrawer = true
                errorMessage = "当前工作流还有待核对的运行，请先核对或另开标签。"
            }
            NSSound.beep()
            return false
        }
        return confirmDiscardChanges(draft?.isModified == true || hasUnsavedResults ? [workflowDisplayName] : [])
    }

    func confirmQuit() -> Bool {
        guard storageOperation == nil else { return false }
        if recoveringVideoId != nil {
            errorMessage = "视频正在取回，请等待完成后再退出。"
            return false
        }
        guard !saving, !editingPrompt, !showingModelSettings else { return false }
        if imageStudioHasUnsavedChanges && !confirmDiscardImageStudio() { return false }
        syncActiveTabMetadata()
        return confirmDiscardChanges(openTabs.filter { $0.draft.isModified }.map(\.name))
    }

    func saveCopy() {
        guard let draft, canSave, let sourceFileName else { return }
        let panel = NSSavePanel()
        panel.title = "另存工作流副本"
        panel.message = "请选择新文件名，已有文件将受到保护。"
        panel.allowedContentTypes = draft.prefersArchiveExport ? [.zip] : [.json]
        let stem = (sourceFileName as NSString).deletingPathExtension
        panel.nameFieldStringValue = stem + "-副本" + (draft.prefersArchiveExport ? ".zip" : ".json")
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
        guard storageOperation == nil else { return }
        await connectActiveStorageEngine()
    }

    private func connectActiveStorageEngine() async {
        guard !checkingEngine else { return }
        checkingEngine = true
        catalogError = nil
        defer { checkingEngine = false }
        engineStatus = "连接中…"
        do {
            try storageLayout.requireAvailable()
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
            if apiClient?.baseURL != client.baseURL { invalidateRunCache() }
            apiClient = client
            executionService = WorkflowExecutionService(client: client)
            settingsService = service
            catalog = loaded
            refreshRunHistory()
            engineStatus = "已连接 · 端口 " + String(connection.port)
            let hasAnyEnabledModel = loaded.runtime.configs.contains { cfg in
                cfg.enabled && cfg.projectModels.contains(where: \.enabled)
            }
            if storageOperation == nil, !hasAnyEnabledModel && !UserDefaults.standard.bool(forKey: "suelr.native.onboardingDismissed") {
                showingOnboarding = true
            }
        } catch {
            apiClient = nil
            executionService = nil
            settingsService = nil
            catalog = ModelCatalog()
            engineStatus = "未连接"
            catalogError = error.localizedDescription
            if (error as? URLError)?.code == .cannotConnectToHost { engine.stop() }
        }
    }

    func applyCatalog(_ value: ModelCatalog) {
        invalidateRunCache()
        catalog = value
        catalogError = nil
    }

    func chooseModel(_ id: String, for node: String) {
        guard canEdit(node) else { return }
        do {
            _ = try draft?.selectModel(id, for: node, catalog: catalog)
            errorMessage = nil
        } catch { errorMessage = error.localizedDescription }
    }

    func switchAIMode(_ nodeId: String, to mode: AIPrimaryMode) {
        guard canEdit(nodeId) else { return }
        do {
            _ = try draft?.switchAIMode(nodeId, to: mode, catalog: catalog)
            errorMessage = nil
        } catch { errorMessage = error.localizedDescription }
    }

    func updateAIParameters(_ nodeId: String, patch: [String: JSONValue?]) {
        guard canEdit(nodeId) else { return }
        do {
            try draft?.updateAIParameters(nodeId, patch: patch)
            errorMessage = nil
        } catch { errorMessage = error.localizedDescription }
    }

    func applyStoryBible(cards: [WorkflowStoryCard], selected: Set<String>, nodeId: String) throws {
        guard canEdit(nodeId) else { throw ModelSettingsError.message("当前节点无法修改设定。") }
        try draft?.updateStoryBible(cards: cards, selected: selected, for: nodeId)
        scheduleAutoDraftSave()
    }

    func resetIncompatibleAIParameters(_ nodeId: String) {
        guard canEdit(nodeId) else { return }
        do {
            try draft?.resetIncompatibleAIParameters(nodeId)
            errorMessage = nil
        } catch { errorMessage = error.localizedDescription }
    }

    func shutdown() {
        finishAutosave(preserveModifiedTabs: false)
    }

    func shutdownForDevReload() {
        finishAutosave(preserveModifiedTabs: true)
    }

    private func finishAutosave(preserveModifiedTabs: Bool) {
        cancelImport()
        executionTask?.cancel()
        statusVerificationTask?.cancel()
        autoSaveTasks.values.forEach { $0.cancel() }
        autoSaveTasks.removeAll()
        syncActiveTabMetadata()
        for tab in openTabs {
            if preserveModifiedTabs || (tab.hasUnsavedResults && !tab.draft.isModified) || tab.needsRunVerification ||
                [.running, .uploadingAssets, .cancelling].contains(tab.runPhase) {
                enqueueAutoDraft(tab)
            } else {
                clearTabDraft(tab.id)
            }
        }
        autoSaveQueue.sync {}
        engine.stop()
    }
    @Published var orderedAssets: [InspectedArchiveAsset] = []
    @Published var sourceFileName: String?
    @Published var errorMessage: String?
    @Published var themeMode: StudioThemeMode = {
        let raw = UserDefaults.standard.string(forKey: "suelr.native.themeMode") ?? StudioThemeMode.dark.rawValue
        return StudioThemeMode(rawValue: raw) ?? .dark
    }() {
        didSet {
            UserDefaults.standard.set(themeMode.rawValue, forKey: "suelr.native.themeMode")
            syncResolvedAppearance()
        }
    }
    @Published var edgeStyle: StudioEdgeStyle = {
        let raw = UserDefaults.standard.string(forKey: "suelr.native.edgeStyle") ?? StudioEdgeStyle.bezier.rawValue
        return StudioEdgeStyle(rawValue: raw) ?? .bezier
    }() {
        didSet {
            UserDefaults.standard.set(edgeStyle.rawValue, forKey: "suelr.native.edgeStyle")
        }
    }
    @Published var panMode: StudioPanMode = {
        let raw = UserDefaults.standard.string(forKey: "suelr.native.panMode") ?? StudioPanMode.trackpad.rawValue
        return StudioPanMode(rawValue: raw) ?? .trackpad
    }() {
        didSet {
            UserDefaults.standard.set(panMode.rawValue, forKey: "suelr.native.panMode")
        }
    }
    @Published var workflowConcurrency: Bool = {
        if UserDefaults.standard.object(forKey: "suelr.native.concurrency") == nil { return true }
        return UserDefaults.standard.bool(forKey: "suelr.native.concurrency")
    }() {
        didSet {
            UserDefaults.standard.set(workflowConcurrency, forKey: "suelr.native.concurrency")
        }
    }
    @Published var isDarkAppearance: Bool = true
    @Published var legacyLibrary: LegacyElectronLibrarySummary

    func syncResolvedAppearance() {
        switch themeMode {
        case .dark:
            isDarkAppearance = true
        case .light:
            isDarkAppearance = false
        case .system:
            let match = NSApp?.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua])
            isDarkAppearance = (match ?? .darkAqua) == .darkAqua
        }
    }

    var preferredSwiftUIColorScheme: ColorScheme? {
        switch themeMode {
        case .system: return nil
        case .dark: return .dark
        case .light: return .light
        }
    }

    @Published private(set) var storageLayout: MacNativeStorageLayout

    init(storageLayout: MacNativeStorageLayout = .activeLayout(), engine: EngineProcess = EngineProcess(),
         providerKeys: any ProviderKeyStore = KeychainProviderKeys()) {
        self.engine = engine
        self.providerKeys = providerKeys
        self.storageLayout = storageLayout
        self.legacyLibrary = storageLayout.probeLegacyElectronLibrary()
        let store = NativeProjectStore(layout: storageLayout)
        self.recentProjects = store.listRecentProjects()
        self.recoverableDrafts = store.loadRecoverableDrafts()
        syncResolvedAppearance()
        let initialDraft = WorkflowDraft.blank(name: "未命名工作流")
        let tabId = UUID()
        self.activeTabId = tabId
        self.draft = initialDraft
        self.sourceFileName = "未命名工作流.json"
        self.openTabs = [
            WorkspaceTabItem(
                id: tabId,
                name: initialDraft.preview.document.name,
                isModified: false,
                draft: initialDraft,
                currentProjectId: nil,
                sourceFileName: "未命名工作流.json",
                results: WorkflowResultsStore(),
                outputMediaByURL: [:],
                outputThumbnails: [:],
                selectedNodeIds: [],
                nodeRunStates: [:]
            ),
        ]
    }

    func importLegacyWorkflow() {
        let workflows = legacyLibrary.directoryURL.appendingPathComponent("workflows", isDirectory: true)
        openImportPanel(initialDirectory: workflows)
    }

    func openImportPanel() {
        openImportPanel(initialDirectory: nil)
    }

    private func openImportPanel(initialDirectory: URL?) {
        guard !busy else { return }
        let panel = NSOpenPanel()
        panel.title = "打开工作流副本（JSON / ZIP）"
        panel.directoryURL = initialDirectory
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
                self.currentProjectId = nil
                self.results = WorkflowResultsStore()
                self.hasUnsavedResults = false
                self.outputMediaByURL = [:]
                self.outputThumbnails = [:]
                self.resetRunPresentation()
                self.orderedAssets = result.assets
                self.thumbnails = result.thumbnails.mapValues { NSImage(cgImage: $0, size: .zero) }
                self.sourceFileName = fileURL.lastPathComponent
                self.selectedNodeId = result.preview.document.nodes.first?.id
                self.projectStore.recordRecentExternalFile(
                    url: fileURL,
                    name: result.preview.document.name,
                    nodeCount: result.preview.nodeCount
                )
                self.recentProjects = self.projectStore.listRecentProjects()
                self.scheduleAutoDraftSave()
                self.refreshRunHistory()
                self.importReportContext = WorkflowImportReportContext(
                    fileName: fileURL.lastPathComponent,
                    workflowName: result.preview.document.name,
                    nodeCount: result.preview.nodeCount,
                    edgeCount: result.preview.edgeCount,
                    assetCount: result.assets.count,
                    issues: result.preview.issues,
                    missingAssetURLs: result.preview.unresolvedAssetReferences
                )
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

private extension Array {
    subscript(safe index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}

@MainActor
final class NativeAppDelegate: NSObject, NSApplicationDelegate {
    weak var model: WorkspaceViewModel?
    var reopen: (() -> Void)?
    private var devReloadSignalSource: DispatchSourceSignal?
    private var bypassDiscardPromptOnTerminate = false

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if bypassDiscardPromptOnTerminate {
            return .terminateNow
        }
        if model?.confirmQuit() == false {
            reopen?()
            return .terminateCancel
        }
        model?.shutdown()
        return .terminateNow
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        if let iconPath = ProcessInfo.processInfo.environment["SUELR_NATIVE_DEV_ICON"],
           let icon = NSImage(contentsOfFile: iconPath) {
            NSApp.applicationIconImage = icon
        }
        installDevReloadSignalHandlerIfNeeded()
        NSApp.activate(ignoringOtherApps: true)
    }

    private func installDevReloadSignalHandlerIfNeeded() {
        guard ProcessInfo.processInfo.environment["SUELR_NATIVE_DEV_WATCH"] == "1" else { return }
        signal(SIGTERM, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        source.setEventHandler { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.bypassDiscardPromptOnTerminate = true
                self.model?.shutdownForDevReload()
                NSApp.terminate(nil)
            }
        }
        source.resume()
        devReloadSignalSource = source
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
                    Task { await model.connectEngine() }
                }
                .preferredColorScheme(model.preferredSwiftUIColorScheme)
                .frame(minWidth: 1024, minHeight: 680)
        }
        .windowStyle(.hiddenTitleBar)
        .commands {
            CommandGroup(replacing: .appSettings) {
                Button("模型设置…") { model.showingModelSettings = true }
                    .keyboardShortcut(",").disabled(model.busy)
            }
            CommandGroup(replacing: .newItem) {
                Button("新建空白工作流") {
                    model.newBlankWorkflow()
                }
                .keyboardShortcut("n", modifiers: [.command])
                .disabled(model.imageStudioContext != nil || model.busy)

                Button("打开工作流副本（JSON / ZIP）…") {
                    model.openImportPanel()
                }
                .keyboardShortcut("o", modifiers: [.command])
                .disabled(model.imageStudioContext != nil || model.busy)
            }
            CommandGroup(replacing: .saveItem) {
                Button("保存项目", action: model.saveManagedProject)
                    .keyboardShortcut("s", modifiers: [.command])
                    .disabled(model.imageStudioContext != nil || !model.canSave)
                Button("另存副本…", action: model.saveCopy)
                    .keyboardShortcut("s", modifiers: [.shift, .command])
                    .disabled(model.imageStudioContext != nil || !model.canSave)
                Button("跨端导出为 ZIP…", action: model.exportPortableZipForElectron)
                    .disabled(model.imageStudioContext != nil || !model.canSave)
            }
            CommandGroup(replacing: .undoRedo) {
                Button("撤销") {
                    if model.editingPrompt || model.showingModelSettings { NSApp.keyWindow?.undoManager?.undo() } else { model.undo() }
                }.keyboardShortcut("z").disabled(model.imageStudioContext != nil || !model.editingPrompt && !model.showingModelSettings && !model.canUndo)
                Button("重做") {
                    if model.editingPrompt || model.showingModelSettings { NSApp.keyWindow?.undoManager?.redo() } else { model.redo() }
                }.keyboardShortcut("z", modifiers: [.shift, .command]).disabled(model.imageStudioContext != nil || !model.editingPrompt && !model.showingModelSettings && !model.canRedo)
            }
            CommandMenu("工作流") {
                Button("添加 AI 节点") { model.addCanvasNode(type: "ai") }
                    .disabled(model.imageStudioContext != nil || model.busy)
                Button("添加 IO 节点") { model.addCanvasNode(type: "io") }
                    .disabled(model.imageStudioContext != nil || model.busy)
                Button("新建节点组") { model.addCanvasNode(type: "group") }
                    .disabled(model.imageStudioContext != nil || model.busy)
                Divider()
                Button("打开图像工作室 / 绘制草图…") {
                    if let node = model.selectedNode {
                        model.openImageStudio(for: node.id)
                    } else {
                        model.openImageStudioSketch(for: nil)
                    }
                }
                .keyboardShortcut("e", modifiers: [.shift, .command])
                .disabled(model.imageStudioContext != nil || model.busy)
                Divider()
                Button("整理布局（标准流程）") { model.autoArrangeCanvas(mode: .flow) }
                    .disabled(model.imageStudioContext != nil || model.busy)
                Divider()
                Button("复制所选节点") { model.copySelection() }
                    .keyboardShortcut("c", modifiers: [.control])
                    .disabled(model.imageStudioContext != nil || model.busy || model.selectedNodeIds.isEmpty)
                Button("粘贴节点") { model.pasteSelection() }
                    .keyboardShortcut("v", modifiers: [.control])
                    .disabled(model.imageStudioContext != nil || model.busy)
                Button("删除所选节点/连线") { model.deleteSelection() }
                    .keyboardShortcut(.delete, modifiers: [])
                    .disabled(model.imageStudioContext != nil || model.busy || (model.selectedNodeIds.isEmpty && model.selectedEdgeId == nil))
                Divider()
                Button("分组所选节点") { model.groupSelection() }
                    .keyboardShortcut("g", modifiers: [.option])
                    .disabled(model.imageStudioContext != nil || model.busy || model.selectedNodeIds.isEmpty)
                Button("锁定 / 解锁所选节点") { model.toggleLockSelection() }
                    .keyboardShortcut("l", modifiers: [.command])
                    .disabled(model.imageStudioContext != nil || model.busy || model.selectedNodeIds.isEmpty)
                Divider()
                Button("运行工作流") { model.runWorkflow() }
                    .keyboardShortcut(.return, modifiers: [.control, .shift])
                    .disabled(model.imageStudioContext != nil || !model.canRunWorkflow)
                Button("运行至所选节点") {
                    if let node = model.selectedNode { model.runWorkflow(targetNodeId: node.id) }
                }
                .disabled(model.imageStudioContext != nil || model.selectedNodeId.map { !model.canRun(targetNodeId: $0) } != false)
                Button("取消运行") { model.cancelWorkflowRun() }
                    .disabled(!model.isRunning)
            }
            CommandMenu("视图") {
                if model.imageStudioContext == nil {
                    Button("适配画布") { model.triggerCanvasCommand(.fitToContent) }
                        .keyboardShortcut("0", modifiers: [.command])
                    Button("重置缩放 100%") { model.triggerCanvasCommand(.resetZoom) }
                        .keyboardShortcut("0", modifiers: [.option, .command])
                    Button("放大画布") { model.triggerCanvasCommand(.zoomIn) }
                        .keyboardShortcut("=", modifiers: [.command])
                    Button("缩小画布") { model.triggerCanvasCommand(.zoomOut) }
                        .keyboardShortcut("-", modifiers: [.command])
                    Divider()
                    Button(model.resultsDrawerVisible ? "收起结果面板" : "展开结果面板") {
                        withAnimation(.easeInOut(duration: 0.18)) {
                            model.toggleResultsDrawer()
                        }
                    }
                    .keyboardShortcut("p", modifiers: [.command])
                    Button("命令面板…") {
                        model.showingCommandPalette = true
                    }
                    .keyboardShortcut("k", modifiers: [.command])
                    Button("工作流库…") {
                        model.showingWorkflowLibrary = true
                    }
                    .keyboardShortcut("l", modifiers: [.shift, .command])
                    Divider()
                    Button("切换外观（当前：\(model.themeMode.title)）") {
                        model.themeMode = model.themeMode.next
                    }
                    .keyboardShortcut("t", modifiers: [.command, .shift])
                    Button("切换连线风格（当前：\(model.edgeStyle.title)）") {
                        model.edgeStyle = model.edgeStyle == .bezier ? .smoothstep : .bezier
                    }
                }
            }
        }
    }
}
