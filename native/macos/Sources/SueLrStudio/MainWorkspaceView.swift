import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

struct MainWorkspaceView: View {
    @ObservedObject var model: WorkspaceViewModel

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        NavigationSplitView(columnVisibility: $model.columnVisibility) {
            ImportSummarySidebar(model: model)
                .navigationSplitViewColumnWidth(min: 230, ideal: 265, max: 340)
        } detail: {
            canvasStage
                .inspector(isPresented: $model.showingInspector) {
                    InspectorColumnView(model: model)
                        .inspectorColumnWidth(min: 290, ideal: 330, max: 420)
                }
        }
        .toolbar {
            workspaceToolbar
        }
        .sheet(isPresented: $model.showingModelSettings) {
            ModelSettingsView(model: model).interactiveDismissDisabled()
        }
        .sheet(item: $model.previewItem) { item in
            MediaPreviewSheet(item: item) {
                model.previewItem = nil
            }
        }
        .sheet(item: $model.comparisonContext) { ctx in
            ResultComparisonSheet(model: model, context: ctx) {
                model.comparisonContext = nil
            }
        }
    }

    // MARK: - Unified macOS Window Toolbar

    @ToolbarContentBuilder
    private var workspaceToolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .navigation) {
            Button(action: model.newBlankWorkflow) {
                Label("新建", systemImage: "plus.square")
            }
            .help("新建空白工作流 ⌘N")
            .accessibilityLabel("新建空白工作流")
            .disabled(model.busy)

            Button(action: model.openImportPanel) {
                Label("打开", systemImage: "folder")
            }
            .help("打开工作流 JSON 或 ZIP 副本 ⌘O")
            .accessibilityLabel("打开工作流 JSON 或 ZIP 副本")
            .disabled(model.busy)
        }

        ToolbarItem(placement: .principal) {
            documentTitleBadge
        }

        ToolbarItemGroup(placement: .primaryAction) {
            if model.isRunning {
                Button(role: .destructive, action: model.cancelWorkflowRun) {
                    Label("停止运行", systemImage: "stop.fill")
                }
                .tint(palette.danger)
                .help("取消当前工作流执行")
                .accessibilityLabel("取消当前工作流执行")
            } else {
                Button(action: { model.runWorkflow() }) {
                    Label("运行", systemImage: "play.fill")
                }
                .buttonStyle(.borderedProminent)
                .tint(palette.accent)
                .disabled(!model.canRunWorkflow)
                .help("运行工作流 ⌃⇧⏎")
                .accessibilityLabel("运行工作流")
            }

            Button(action: model.saveManagedProject) {
                Label("保存", systemImage: "square.and.arrow.down")
            }
            .disabled(!model.canSave)
            .help("保存项目 ⌘S")
            .accessibilityLabel("保存项目")

            Menu {
                Button("另存副本…", action: model.saveCopy)
                Button("导出便携 ZIP 给 Electron…", action: model.exportPortableZipForElectron)
            } label: {
                Label(model.saving ? "保存中…" : "导出", systemImage: "square.and.arrow.up")
            }
            .disabled(!model.canSave)
            .help("导出工作流副本或跨端便携包")
            .accessibilityLabel("导出工作流")

            Button {
                model.showingModelSettings = true
            } label: {
                Label("模型设置", systemImage: "slider.horizontal.3")
            }
            .disabled(model.busy)
            .help("模型与供应商设置 ⌘,")
            .accessibilityLabel("打开模型设置")

            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    model.showingInspector.toggle()
                }
            } label: {
                Label("检查器", systemImage: "sidebar.right")
            }
            .help(model.showingInspector ? "隐藏右侧检查器 ⌥⌘I" : "显示右侧检查器 ⌥⌘I")
            .accessibilityLabel(model.showingInspector ? "隐藏右侧检查器" : "显示右侧检查器")
        }
    }

    @ViewBuilder
    private var documentTitleBadge: some View {
        HStack(spacing: 8) {
            if let stage = model.loading {
                ProgressView().controlSize(.small)
                Text(stage)
                    .font(.callout.weight(.medium))
                    .lineLimit(1)
                Button("取消", action: model.cancelImport)
                    .controlSize(.small)
            } else if let sourceFileName = model.sourceFileName {
                Text(sourceFileName)
                    .font(.callout.weight(.semibold))
                    .lineLimit(1)
                    .truncationMode(.middle)
                if model.draft?.isModified == true {
                    Circle()
                        .fill(palette.warning)
                        .frame(width: 7, height: 7)
                        .help("有尚未保存的修改")
                        .accessibilityLabel("已修改")
                }
            } else {
                Text("SueLr Studio")
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: 320)
    }

    // MARK: - Canvas-First Stage + Floating Pill Docks

    private var canvasStage: some View {
        ZStack {
            WorkflowCanvasView(
                draftID: model.draft?.id,
                preview: model.preview,
                thumbnails: model.thumbnails,
                nodeResults: model.canvasResultPreviews(),
                selectedNodeIds: model.selectedNodeIds,
                selectedEdgeId: model.selectedEdgeId,
                nodeStates: model.nodeRunStates,
                snapToGrid: model.snapToGrid,
                isDark: model.isDarkAppearance,
                viewportCommand: model.canvasCommand,
                canMove: model.canEdit,
                onMoveNodes: model.moveNodes,
                onSelectNodes: { ids in model.selectedNodeIds = ids },
                onSelectEdge: { edgeId in model.selectedEdgeId = edgeId },
                onConnect: model.connectNodes,
                onDisconnectEdge: model.disconnectEdge,
                onDeleteSelection: model.deleteSelection,
                onCopySelection: model.copySelection,
                onPasteSelection: model.pasteSelection,
                onGroupSelection: model.groupSelection,
                onUngroupSelected: model.ungroupSelected,
                onToggleLockSelection: model.toggleLockSelection,
                onToggleSnapToGrid: { model.snapToGrid.toggle() },
                onAddNodeAt: { type, pos, label, ioKind, aiMode in
                    model.addCanvasNode(type: type, at: pos, label: label, ioKind: ioKind, aiMode: aiMode)
                },
                onRunToNode: { nodeId in model.runWorkflow(targetNodeId: nodeId) },
                onEditPrompt: { nodeId in model.openPromptEditor(for: nodeId) },
                onRenameNode: { nodeId in model.renameNode(nodeId) },
                onOpenNodeResults: { nodeId in model.openResultComparison(for: nodeId) },
                onZoomChange: { pct in
                    if model.canvasZoomPercent != pct {
                        model.canvasZoomPercent = pct
                    }
                }
            )
            .accessibilityLabel("工作流画布")
            .ignoresSafeArea(.container, edges: .bottom)

            // Top floating banners (recovery / execution status / error toast)
            VStack(spacing: 8) {
                if let recovered = model.recoverableDraft {
                    recoveryBanner(recovered)
                }
                if !model.runBannerDismissed && (model.runPhase != .idle || !model.nodeFailures.isEmpty) {
                    executionStatusBanner
                }
                Spacer()
            }
            .padding(.top, 12)
            .padding(.horizontal, 74)
            .allowsHitTesting(true)

            // Left vertical floating tool dock (Electron `.workflow-floating-toolbar` DNA)
            HStack {
                leftFloatingDock
                Spacer()
            }
            .padding(.leading, 14)

            // Bottom floating status & viewport pill
            VStack {
                Spacer()
                bottomStatusPill
            }
            .padding(.bottom, 14)
        }
    }

    private var leftFloatingDock: some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 18) {
            VStack(spacing: 6) {
                Menu {
                    Button("文本输入 (IO)", systemImage: "doc.text") {
                        model.addCanvasNode(type: "io", label: "文本输入", ioKind: .text)
                    }
                    Button("图片输入 (IO)", systemImage: "photo") {
                        model.addCanvasNode(type: "io", label: "图片输入", ioKind: .image)
                    }
                    Button("视频输入 (IO)", systemImage: "film") {
                        model.addCanvasNode(type: "io", label: "视频输入", ioKind: .video)
                    }
                    Button("音频输入 (IO)", systemImage: "waveform") {
                        model.addCanvasNode(type: "io", label: "音频输入", ioKind: .audio)
                    }
                    Divider()
                    Button("输出节点 (IO)", systemImage: "square.stack.3d.up") {
                        model.addCanvasNode(type: "io", label: "输出节点")
                    }
                } label: {
                    dockIcon(symbol: "tray.and.arrow.down", tint: Color(red: 0.369, green: 0.361, blue: 0.902))
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .frame(width: 34, height: 34)
                .disabled(model.busy)
                .help("添加输入/输出节点 (IO)")
                .accessibilityLabel("添加输入或输出节点")

                Menu {
                    Button("AI 对话", systemImage: "text.bubble") {
                        model.addCanvasNode(type: "ai", label: "AI 对话", aiMode: .chat)
                    }
                    Button("AI 生图", systemImage: "sparkles.rectangle.stack") {
                        model.addCanvasNode(type: "ai", label: "AI 生图", aiMode: .image)
                    }
                    Button("AI 视频", systemImage: "film") {
                        model.addCanvasNode(type: "ai", label: "AI 视频", aiMode: .video)
                    }
                    Button("AI 音频", systemImage: "waveform") {
                        model.addCanvasNode(type: "ai", label: "AI 音频", aiMode: .audio)
                    }
                } label: {
                    dockIcon(symbol: "sparkles", tint: Color(red: 0.545, green: 0.361, blue: 0.965))
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .frame(width: 34, height: 34)
                .disabled(model.busy)
                .help("添加 AI 节点")
                .accessibilityLabel("添加 AI 节点")

                Rectangle()
                    .fill(palette.hairlineBorder)
                    .frame(width: 20, height: 1)
                    .padding(.vertical, 2)

                dockButton(
                    symbol: "rectangle.3.group",
                    help: "分组所选节点 ⌥G",
                    accessibilityLabel: "分组所选节点",
                    disabled: model.busy || model.selectedNodeIds.isEmpty,
                    action: model.groupSelection
                )

                dockButton(
                    symbol: "arrow.uturn.backward",
                    help: "撤销 ⌘Z",
                    accessibilityLabel: "撤销",
                    disabled: !model.canUndo,
                    action: model.undo
                )

                dockButton(
                    symbol: "arrow.uturn.forward",
                    help: "重做 ⇧⌘Z",
                    accessibilityLabel: "重做",
                    disabled: !model.canRedo,
                    action: model.redo
                )

                Rectangle()
                    .fill(palette.hairlineBorder)
                    .frame(width: 20, height: 1)
                    .padding(.vertical, 2)

                dockButton(
                    symbol: model.snapToGrid ? "grid.circle.fill" : "grid.circle",
                    help: model.snapToGrid ? "关闭网格吸附" : "开启网格吸附",
                    accessibilityLabel: model.snapToGrid ? "关闭网格吸附" : "开启网格吸附",
                    active: model.snapToGrid,
                    action: { model.snapToGrid.toggle() }
                )

                dockButton(
                    symbol: "arrow.up.left.and.arrow.down.right",
                    help: "适配画布内容 ⌘0",
                    accessibilityLabel: "适配画布内容",
                    action: { model.triggerCanvasCommand(.fitToContent) }
                )
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 6)
        }
    }

    private func dockIcon(symbol: String, tint: Color) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: 34, height: 34)
            .contentShape(Rectangle())
    }

    private func dockButton(
        symbol: String,
        help: String,
        accessibilityLabel: String,
        active: Bool = false,
        disabled: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(active ? palette.accent : (disabled ? Color.secondary.opacity(0.45) : Color.primary))
                .frame(width: 34, height: 34)
                .background(active ? palette.accent.opacity(0.14) : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .help(help)
        .accessibilityLabel(accessibilityLabel)
    }

    private var bottomStatusPill: some View {
        let isConnected = model.engineStatus.hasPrefix("已连接")
        let dotColor: Color = model.checkingEngine ? palette.warning : (isConnected ? palette.success : Color.secondary)

        return FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 10) {
                Button {
                    Task { await model.connectEngine() }
                } label: {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(dotColor)
                            .frame(width: 7, height: 7)
                        Text(model.engineStatus)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.primary)
                    }
                }
                .buttonStyle(.plain)
                .disabled(model.checkingEngine)
                .help("点击检查或重连本地引擎")
                .accessibilityLabel("本地引擎状态：\(model.engineStatus)")

                if let preview = model.preview {
                    pillDivider
                    Text("\(preview.nodeCount) 节点 · \(preview.edgeCount) 连线")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }

                pillDivider

                HStack(spacing: 4) {
                    Button {
                        model.triggerCanvasCommand(.zoomOut)
                    } label: {
                        Image(systemName: "minus")
                            .font(.caption.weight(.semibold))
                            .frame(width: 22, height: 22)
                    }
                    .buttonStyle(.plain)
                    .help("缩小画布 ⌘-")
                    .accessibilityLabel("缩小画布")

                    Button {
                        model.triggerCanvasCommand(.resetZoom)
                    } label: {
                        Text("\(model.canvasZoomPercent)%")
                            .font(.caption.monospacedDigit().weight(.medium))
                            .frame(minWidth: 40)
                    }
                    .buttonStyle(.plain)
                    .help("点击重置为 100% 缩放 ⌥⌘0")
                    .accessibilityLabel("当前画布缩放 \(model.canvasZoomPercent)%，点击重置")

                    Button {
                        model.triggerCanvasCommand(.zoomIn)
                    } label: {
                        Image(systemName: "plus")
                            .font(.caption.weight(.semibold))
                            .frame(width: 22, height: 22)
                    }
                    .buttonStyle(.plain)
                    .help("放大画布 ⌘+")
                    .accessibilityLabel("放大画布")

                    Button {
                        model.triggerCanvasCommand(.fitToContent)
                    } label: {
                        Text("适配")
                            .font(.caption.weight(.medium))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 3)
                            .background(Color.secondary.opacity(0.12))
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .help("适配画布全部节点 ⌘0")
                    .accessibilityLabel("适配画布")
                }

                pillDivider

                Button {
                    model.isDarkAppearance.toggle()
                } label: {
                    Image(systemName: model.isDarkAppearance ? "sun.max" : "moon.stars")
                        .font(.caption.weight(.semibold))
                        .frame(width: 22, height: 22)
                }
                .buttonStyle(.plain)
                .help(model.isDarkAppearance ? "切换为浅色主题 ⇧⌘T" : "切换为深色主题 ⇧⌘T")
                .accessibilityLabel(model.isDarkAppearance ? "切换为浅色主题" : "切换为深色主题")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
        }
    }

    private var pillDivider: some View {
        Rectangle()
            .fill(palette.hairlineBorder)
            .frame(width: 1, height: 14)
    }

    // MARK: - Top Floating Banners

    @ViewBuilder
    private func recoveryBanner(_ recovered: RecoveredDraftSnapshot) -> some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 14) {
            HStack(spacing: 10) {
                Image(systemName: "arrow.counterclockwise.circle.fill")
                    .foregroundStyle(palette.warning)
                    .font(.title3)
                VStack(alignment: .leading, spacing: 2) {
                    Text("检测到上次未恢复的自动草稿「\(recovered.metadata.name)」")
                        .font(.callout.weight(.semibold))
                    if let run = recovered.metadata.activeRun, !run.confirmedTerminal {
                        Text("包含未确认终态的任务（\(run.runId)），恢复后请先核对任务状态。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 8)
                Button("恢复草稿", action: model.restoreRecoveredDraft)
                    .buttonStyle(.borderedProminent)
                    .tint(palette.warning)
                    .controlSize(.small)
                Button("丢弃", role: .destructive, action: model.discardRecoveredDraft)
                    .controlSize(.small)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
        .frame(maxWidth: 700)
    }

    @ViewBuilder
    private var executionStatusBanner: some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 14) {
            HStack(spacing: 10) {
                if model.isRunning {
                    ProgressView().controlSize(.small)
                } else if model.needsRunVerification {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(palette.warning)
                } else if model.runPhase == .failed || !model.nodeFailures.isEmpty {
                    Image(systemName: "xmark.octagon.fill").foregroundStyle(palette.danger)
                } else if model.runPhase == .completed {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(palette.success)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(model.runStatusMessage ?? "执行状态")
                        .font(.caption.weight(.semibold))
                        .lineLimit(2)
                    if let runId = model.activeRunId {
                        Text("任务标识：\(runId)")
                            .font(.caption2.monospaced())
                            .foregroundStyle(.secondary)
                    }
                }

                Spacer(minLength: 8)

                if let firstFailure = model.nodeFailures.values.first {
                    Button("定位出错节点：\(firstFailure.nodeLabel)") {
                        model.locateNode(firstFailure.nodeId)
                    }
                    .controlSize(.small)
                }
                if model.needsRunVerification && model.activeRunId != nil {
                    Button("核对任务状态", action: model.verifyUncertainRunStatus)
                        .controlSize(.small)
                }
                if !model.isRunning && (model.runPhase == .failed || model.runPhase == .uncertain || model.runPhase == .cancelled) {
                    Button("手动重试") {
                        model.runWorkflow()
                    }
                    .controlSize(.small)
                    .disabled(!model.canRunWorkflow)
                }
                if !model.isRunning {
                    Button {
                        model.runBannerDismissed = true
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption2.weight(.semibold))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
                    .help("关闭此状态条")
                    .accessibilityLabel("关闭执行状态提示")
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
        }
        .frame(maxWidth: 720)
    }
}

// MARK: - Project & Asset Sidebar

private struct ImportSummarySidebar: View {
    @ObservedObject var model: WorkspaceViewModel

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        List {
            if let errorMessage = model.errorMessage {
                Section("提示") {
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(palette.danger)
                        Text(errorMessage)
                            .foregroundStyle(palette.danger)
                            .font(.caption)
                    }
                }
            }

            if !model.recentProjects.isEmpty {
                Section("最近项目（\(model.recentProjects.count)）") {
                    ForEach(model.recentProjects.prefix(10)) { entry in
                        let isCurrent = entry.isManagedProject && entry.id == model.currentProjectId
                        Button {
                            model.openRecentProject(entry)
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: entry.isManagedProject ? "doc.richtext" : "archivebox")
                                    .foregroundStyle(isCurrent ? palette.accent : Color.secondary)
                                    .frame(width: 16)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(entry.name)
                                        .font(.callout.weight(isCurrent ? .semibold : .regular))
                                        .lineLimit(1)
                                    Text("\(entry.isManagedProject ? "本地项目" : "外部副本") · \(entry.nodeCount) 节点\(entry.outputCount > 0 ? " · \(entry.outputCount) 产物" : "")")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(.vertical, 2)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("打开项目 \(entry.name)，\(entry.nodeCount) 个节点")
                    }
                }
            }

            if let preview = model.preview {
                Section("当前工作流") {
                    LabeledContent("名称", value: preview.document.name)
                    LabeledContent("节点 / 分组", value: "\(preview.nodeCount) / \(preview.groupCount)")
                    LabeledContent("连线", value: "\(preview.edgeCount)")
                    LabeledContent("导入校验") {
                        StatusPillBadge(
                            text: preview.canExecuteSafely ? "可安全运行" : "已拦截",
                            symbol: preview.canExecuteSafely ? "checkmark.circle.fill" : "exclamationmark.triangle.fill",
                            tint: preview.canExecuteSafely ? palette.success : palette.danger
                        )
                    }
                }

                if !model.orderedAssets.isEmpty {
                    Section("包内素材（\(model.orderedAssets.count)）") {
                        ForEach(Array(model.orderedAssets.enumerated()), id: \.element.id) { index, asset in
                            HStack(spacing: 8) {
                                Text("#\(index + 1)")
                                    .font(.caption2.monospaced().bold())
                                    .foregroundStyle(.secondary)
                                    .frame(width: 22, alignment: .leading)
                                if let img = model.thumbnails[asset.url] {
                                    Image(nsImage: img)
                                        .resizable()
                                        .scaledToFill()
                                        .frame(width: 28, height: 28)
                                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                } else {
                                    Image(systemName: "doc")
                                        .frame(width: 28, height: 28)
                                        .background(Color.secondary.opacity(0.12))
                                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(asset.fileName)
                                        .font(.caption)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                    Text(asset.mimeType)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }

                if !preview.issues.isEmpty {
                    Section("导入诊断（\(preview.issues.count)）") {
                        ForEach(preview.issues) { issue in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(issue.location)
                                    .font(.caption.bold())
                                    .foregroundStyle(issue.severity == .error ? palette.danger : palette.warning)
                                Text(issue.message)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                if preview.unresolvedAssetReferences.contains(issue.location) {
                                    Button("重新关联素材…") {
                                        model.relinkMissingAsset(issue.location)
                                    }
                                    .controlSize(.small)
                                    .disabled(model.busy)
                                }
                            }
                        }
                    }
                }
            }

            Section("环境与隔离") {
                HStack {
                    Text("本地引擎").font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    Text(model.engineStatus).font(.caption.weight(.medium))
                }
                if let error = model.catalogError {
                    Text(error).font(.caption2).foregroundStyle(palette.warning)
                }
                Button("重新连接引擎", systemImage: "arrow.clockwise") {
                    Task { await model.connectEngine() }
                }
                .controlSize(.small)
                .disabled(model.checkingEngine)
                LabeledContent("原生目录", value: MacNativeStorageLayout.nativeAppSupportDirectoryName)
                    .font(.caption)
                LabeledContent(
                    "Electron 库",
                    value: model.legacyLibrary.exists
                        ? "只读 \(model.legacyLibrary.workflowFileCount) 份"
                        : "未检测到"
                )
                .font(.caption)
            }
        }
        .listStyle(.sidebar)
    }
}

// MARK: - Collapsible Right Inspector Column

private struct InspectorColumnView: View {
    @ObservedObject var model: WorkspaceViewModel

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        Group {
            if let node = model.selectedNode {
                NodeInspectorPane(model: model, node: node)
            } else if model.selectedNodeIds.count > 1 {
                multiSelectionInspector
            } else if let edgeId = model.selectedEdgeId,
                      let doc = model.preview?.document,
                      let edge = doc.edges.first(where: { $0.id == edgeId }) {
                edgeInspector(edge: edge, in: doc)
            } else {
                emptyInspector
            }
        }
        .background(palette.inspectorBackground)
    }

    private var multiSelectionInspector: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                InspectorCard(isDark: model.isDarkAppearance) {
                    Label("已选中 \(model.selectedNodeIds.count) 个节点", systemImage: "checkmark.rectangle.stack")
                        .font(.headline)
                    Text("可批量分组、锁定、复制或删除所选节点。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    VStack(spacing: 8) {
                        Button("分组所选节点 (⌥G)", systemImage: "rectangle.3.group", action: model.groupSelection)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .disabled(model.busy)
                        Button("锁定 / 解锁所选 (⌘L)", systemImage: "lock", action: model.toggleLockSelection)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .disabled(model.busy)
                        Button("复制所选节点 (⌃C)", systemImage: "doc.on.doc", action: model.copySelection)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .disabled(model.busy)
                        Button("删除所选节点", systemImage: "trash", role: .destructive, action: model.deleteSelection)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .disabled(model.busy)
                    }
                    .controlSize(.regular)
                }
            }
            .padding(14)
        }
    }

    private func edgeInspector(edge: WorkflowEdge, in doc: WorkflowDocument) -> some View {
        let sourceLabel = doc.nodes.first(where: { $0.id == edge.source })?.label ?? edge.source
        let targetLabel = doc.nodes.first(where: { $0.id == edge.target })?.label ?? edge.target
        return ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                InspectorCard(isDark: model.isDarkAppearance) {
                    Label("连线详情", systemImage: "point.topleft.down.to.point.bottomright.curvepath")
                        .font(.headline)
                    LabeledContent("来源节点", value: sourceLabel)
                    LabeledContent("目标节点", value: targetLabel)
                    Button("断开此连线", systemImage: "scissors", role: .destructive) {
                        model.disconnectEdge(edge.id)
                    }
                    .disabled(model.busy)
                }
            }
            .padding(14)
        }
    }

    private var emptyInspector: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                InspectorCard(isDark: model.isDarkAppearance) {
                    Label("未选中节点", systemImage: "cursorarrow.click.2")
                        .font(.headline)
                    Text("在画布点击节点以编辑参数、提示词或查看生成结果；也可以在画布空白处右键快速添加节点。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                InspectorCard(isDark: model.isDarkAppearance) {
                    Text("快捷键速查").font(.subheadline.weight(.semibold))
                    shortcutRow("运行工作流", "⌃⇧⏎")
                    shortcutRow("分组所选节点", "⌥G")
                    shortcutRow("复制 / 粘贴节点", "⌃C / ⌃V")
                    shortcutRow("适配画布", "⌘0")
                    shortcutRow("模型设置", "⌘,")
                    shortcutRow("切换深浅主题", "⇧⌘T")
                }
            }
            .padding(14)
        }
    }

    private func shortcutRow(_ title: String, _ keys: String) -> some View {
        HStack {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Spacer()
            Text(keys)
                .font(.caption2.monospaced().weight(.semibold))
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(Color.secondary.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
        }
    }
}

// MARK: - Segmented Node Inspector

private struct NodeInspectorPane: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    @State private var ioTextDraft: String = ""
    @State private var isDropTargeted = false

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private var references: [ReferenceImage] {
        (try? model.preview?.document.referenceImages(for: node)) ?? []
    }

    private var isEditableIO: Bool {
        guard node.normalizedType == "io", let doc = model.preview?.document else { return false }
        return !node.hasUpstreamInput(in: doc)
    }

    var body: some View {
        let files = node.attachments
        let canEdit = model.canEdit(node.id)
        let embedded = Set(model.orderedAssets.map(\.url))
        let versionsCount = model.results.versions(for: node.id).count
        let hasFailure = model.nodeFailures[node.id] != nil

        VStack(spacing: 0) {
            nodeHeader(canEdit: canEdit)
                .padding(.horizontal, 14)
                .padding(.top, 12)
                .padding(.bottom, 10)

            if node.normalizedType != "group" {
                Picker("检查器分页", selection: $model.inspectorTab) {
                    Text("属性与参数").tag(InspectorTab.properties)
                    Text(resultsTabTitle(versionsCount: versionsCount, hasFailure: hasFailure))
                        .tag(InspectorTab.results)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .padding(.horizontal, 14)
                .padding(.bottom, 10)
                .accessibilityLabel("切换属性与执行结果分页")
            }

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if node.normalizedType == "group" || model.inspectorTab == .properties {
                        propertiesContent(files: files, canEdit: canEdit, embedded: embedded)
                    } else {
                        InspectorCard(isDark: model.isDarkAppearance) {
                            ResultsInspectorSection(model: model, node: node)
                        }
                    }
                }
                .padding(14)
            }
        }
        .onAppear { ioTextDraft = node.ioText }
        .onChange(of: node.id) { _, _ in ioTextDraft = node.ioText }
        .onChange(of: node.ioText) { _, newValue in
            if ioTextDraft != newValue { ioTextDraft = newValue }
        }
        .sheet(isPresented: $model.editingPrompt) {
            PromptEditor(model: model, node: node, references: references)
                .interactiveDismissDisabled()
        }
    }

    private func resultsTabTitle(versionsCount: Int, hasFailure: Bool) -> String {
        if hasFailure { return "执行与结果 (!)" }
        if versionsCount > 0 { return "执行与结果 (\(versionsCount))" }
        return "执行与结果"
    }

    @ViewBuilder
    private func nodeHeader(canEdit: Bool) -> some View {
        let modalityColor = StudioPalette.modalityColor(for: node)
        let locked = node.data["locked"]?.boolValue == true
        let runState = model.nodeRunStates[node.id]

        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: StudioPalette.modalitySymbol(for: node))
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(modalityColor)
                    .frame(width: 26, height: 26)
                    .background(modalityColor.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

                VStack(alignment: .leading, spacing: 1) {
                    Text(node.label)
                        .font(.headline)
                        .lineLimit(1)
                    Text("\(StudioPalette.modalityTag(for: node)) · \(node.id)")
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }

                Spacer(minLength: 4)

                HStack(spacing: 4) {
                    Button {
                        model.toggleLockSelection()
                    } label: {
                        Image(systemName: locked ? "lock.fill" : "lock.open")
                            .foregroundStyle(locked ? palette.warning : Color.secondary)
                    }
                    .buttonStyle(.borderless)
                    .help(locked ? "解锁节点 ⌘L" : "锁定节点 ⌘L")
                    .accessibilityLabel(locked ? "解锁节点" : "锁定节点")

                    Button {
                        model.renameSelected()
                    } label: {
                        Image(systemName: "pencil")
                    }
                    .buttonStyle(.borderless)
                    .disabled(!canEdit)
                    .help("重命名节点")
                    .accessibilityLabel("重命名节点")

                    if node.normalizedType == "group" {
                        Button("解组", action: model.ungroupSelected)
                            .controlSize(.small)
                            .disabled(!canEdit)
                    }

                    Button(role: .destructive, action: model.deleteSelection) {
                        Image(systemName: "trash")
                    }
                    .buttonStyle(.borderless)
                    .disabled(!canEdit)
                    .help("删除节点")
                    .accessibilityLabel("删除节点")
                }
            }

            HStack(spacing: 6) {
                if locked {
                    StatusPillBadge(text: "已锁定", symbol: "lock.fill", tint: palette.warning)
                }
                if let runState {
                    stateBadge(for: runState)
                }
            }
        }
    }

    @ViewBuilder
    private func stateBadge(for state: String) -> some View {
        switch state {
        case "running":
            StatusPillBadge(text: "运行中", symbol: "hourglass", tint: palette.warning)
        case "completed":
            StatusPillBadge(text: "已完成", symbol: "checkmark.circle.fill", tint: palette.success)
        case "failed":
            StatusPillBadge(text: "执行失败", symbol: "xmark.octagon.fill", tint: palette.danger)
        case "cancelled":
            StatusPillBadge(text: "已中断", symbol: "stop.circle.fill", tint: .secondary)
        default:
            EmptyView()
        }
    }

    @ViewBuilder
    private func propertiesContent(
        files: [WorkflowFileAttachment],
        canEdit: Bool,
        embedded: Set<String>
    ) -> some View {
        if node.normalizedType == "ai" {
            InspectorCard(isDark: model.isDarkAppearance) {
                NodeModelPicker(model: model, node: node)
            }

            InspectorCard(isDark: model.isDarkAppearance) {
                AIParametersSection(model: model, node: node, canEdit: canEdit)
            }

            InspectorCard(isDark: model.isDarkAppearance) {
                HStack {
                    Text(node.promptField == "systemPrompt" ? "系统提示词" : "提示词")
                        .font(.headline)
                    Spacer()
                    Button("编辑提示词", systemImage: "square.and.pencil") {
                        model.editingPrompt = true
                    }
                    .controlSize(.small)
                    .disabled(!canEdit)
                }
                let prompt = node.data[node.promptField]?.stringValue ?? ""
                Text(prompt.isEmpty ? "尚未填写，点击右上角或双击画布节点编辑" : prompt)
                    .font(.callout)
                    .foregroundStyle(prompt.isEmpty ? .secondary : .primary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)

                if !references.isEmpty {
                    Divider()
                    Text("已绑定参考图（\(references.count)）")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    ForEach(Array(references.enumerated()), id: \.element.id) { index, ref in
                        HStack(spacing: 8) {
                            Button {
                                model.openPreview(for: ref.file)
                            } label: {
                                thumbnail(ref.file)
                            }
                            .buttonStyle(.plain)
                            .help("预览 \(ref.file.name)")
                            Text(node.imageToken(index))
                                .font(.caption.monospaced().weight(.semibold))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(palette.accent.opacity(0.14))
                                .foregroundStyle(palette.accent)
                                .clipShape(Capsule())
                            Text(ref.file.name)
                                .font(.caption)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                    }
                } else if !node.promptReferences.isEmpty {
                    Text("无法解析当前参考图，请检查上游连线。").font(.caption).foregroundStyle(palette.warning)
                }
            }
        }

        if node.normalizedType == "io" {
            InspectorCard(isDark: model.isDarkAppearance) {
                ioSection(files: files, canEdit: canEdit, embedded: embedded)
            }
        } else if !files.isEmpty {
            InspectorCard(isDark: model.isDarkAppearance) {
                Text("附件列表（\(files.count)）").font(.headline)
                ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                    HStack(spacing: 8) {
                        Button { model.openPreview(for: file) } label: { thumbnail(file) }.buttonStyle(.plain)
                        Text("\(index + 1) · \(file.name)").font(.caption).lineLimit(1).truncationMode(.middle)
                    }
                }
            }
        }

        if let doc = model.preview?.document {
            let connectedEdges = doc.edges.filter { $0.source == node.id || $0.target == node.id }
            if !connectedEdges.isEmpty {
                InspectorCard(isDark: model.isDarkAppearance) {
                    Text("端口连线（\(connectedEdges.count)）")
                        .font(.subheadline.weight(.semibold))
                    ForEach(connectedEdges) { edge in
                        HStack(spacing: 6) {
                            let isOut = edge.source == node.id
                            let peerId = isOut ? edge.target : edge.source
                            let peerLabel = doc.nodes.first(where: { $0.id == peerId })?.label ?? peerId
                            Image(systemName: isOut ? "arrow.right.circle" : "arrow.left.circle")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Text(peerLabel)
                                .font(.caption)
                                .lineLimit(1)
                            Spacer()
                            Button("定位") {
                                model.locateNode(peerId)
                            }
                            .font(.caption2)
                            .buttonStyle(.borderless)
                            Button("断开", role: .destructive) {
                                model.disconnectEdge(edge.id)
                            }
                            .font(.caption2)
                            .buttonStyle(.borderless)
                            .disabled(!canEdit)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func ioSection(files: [WorkflowFileAttachment], canEdit: Bool, embedded: Set<String>) -> some View {
        let activeKind = node.ioKind ?? .image
        if isEditableIO {
            VStack(alignment: .leading, spacing: 10) {
                Text("输入类型").font(.headline)
                Picker("输入类型", selection: Binding(
                    get: { node.ioKind ?? .text },
                    set: { model.switchIOKind(node.id, to: $0) }
                )) {
                    ForEach(IONodeKind.allCases, id: \.self) { kind in
                        Text(kind.title).tag(kind)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .disabled(!canEdit)
                .accessibilityLabel("选择 IO 输入类型")

                if (node.ioKind ?? (files.isEmpty ? .text : activeKind)) == .text {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("文本内容").font(.subheadline.weight(.semibold))
                            Spacer()
                            if !node.ioText.isEmpty {
                                Button("预览") {
                                    model.openTextPreview(title: node.label, text: node.ioText)
                                }
                                .controlSize(.small)
                            }
                            Button("应用") {
                                model.updateIOText(node.id, text: ioTextDraft)
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.small)
                            .disabled(!canEdit || ioTextDraft == node.ioText)
                        }
                        TextEditor(text: $ioTextDraft)
                            .font(.body)
                            .frame(minHeight: 110)
                            .padding(4)
                            .background(Color(nsColor: .textBackgroundColor))
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .stroke(isDropTargeted ? palette.accent : palette.hairlineBorder, lineWidth: isDropTargeted ? 1.5 : 1)
                            )
                            .disabled(!canEdit)
                            .onDrop(of: [.fileURL], isTargeted: $isDropTargeted) { providers in
                                handleDrop(providers)
                            }
                        HStack {
                            Button("导入文本文件…") { model.pickFilesForIO(node.id) }
                                .controlSize(.small)
                                .disabled(!canEdit)
                            Spacer()
                            Text("\(ioTextDraft.count) 字").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                } else {
                    HStack(spacing: 8) {
                        Button("添加文件…", systemImage: "plus") {
                            model.pickFilesForIO(node.id)
                        }
                        .controlSize(.small)
                        .disabled(!canEdit)
                        if activeKind == .image || node.ioKind == nil {
                            Button("粘贴图片", systemImage: "doc.on.clipboard") {
                                model.pasteImageIntoIO(node.id)
                            }
                            .controlSize(.small)
                            .disabled(!canEdit)
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        if files.isEmpty {
                            VStack(spacing: 6) {
                                Image(systemName: mediaSymbol(for: activeKind))
                                    .font(.title2).foregroundStyle(.secondary)
                                Text("拖入\(activeKind.title)文件到此处，或点击上方添加")
                                    .font(.caption).foregroundStyle(.secondary)
                                    .multilineTextAlignment(.center)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 20)
                        } else {
                            Text("附件顺序（\(files.count)）").font(.subheadline.weight(.semibold))
                            ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                                ioAttachmentRow(
                                    index: index,
                                    file: file,
                                    totalCount: files.count,
                                    canEdit: canEdit,
                                    isEmbedded: embedded.contains(file.url)
                                )
                            }
                            if files.count > 1 {
                                Text("调整顺序或替换参考图后，关联提示词的绑定关系会保持一致。")
                                    .font(.caption2).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .padding(8)
                    .background(isDropTargeted ? palette.accent.opacity(0.12) : Color.secondary.opacity(0.06))
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(isDropTargeted ? palette.accent : Color.clear, lineWidth: 1.5)
                    )
                    .onDrop(of: [.fileURL, .image], isTargeted: $isDropTargeted) { providers in
                        handleDrop(providers)
                    }
                }
            }
        } else {
            Text("该 IO 节点连接了上游输入，作为输出或中转节点展示。")
                .font(.caption)
                .foregroundStyle(.secondary)
            if !node.ioText.isEmpty {
                Text(node.ioText).textSelection(.enabled)
            }
            if !files.isEmpty {
                ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                    HStack(spacing: 8) {
                        Button { model.openPreview(for: file) } label: { thumbnail(file) }.buttonStyle(.plain)
                        Text("\(index + 1) · \(file.name)").font(.caption).lineLimit(1).truncationMode(.middle)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func ioAttachmentRow(
        index: Int,
        file: WorkflowFileAttachment,
        totalCount: Int,
        canEdit: Bool,
        isEmbedded: Bool
    ) -> some View {
        HStack(spacing: 6) {
            Button {
                model.openPreview(for: file)
            } label: {
                thumbnail(file)
            }
            .buttonStyle(.plain)
            .help("预览 \(file.name)")

            VStack(alignment: .leading, spacing: 2) {
                Text("\(index + 1) · \(file.name)")
                    .font(.caption)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text(isEmbedded ? "已内嵌" : "未随包提供")
                    .font(.caption2)
                    .foregroundStyle(isEmbedded ? Color.secondary : palette.warning)
            }
            Spacer(minLength: 4)
            Button("预览", systemImage: "eye") {
                model.openPreview(for: file)
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .help("预览")
            Button("替换", systemImage: "arrow.triangle.2.circlepath") {
                model.replaceAttachmentForIO(node.id, at: index)
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .disabled(!canEdit)
            .help("替换素材")
            if totalCount > 1 {
                shift(index, by: -1).disabled(!canEdit || index == 0)
                shift(index, by: 1).disabled(!canEdit || index == totalCount - 1)
            }
            Button("删除", systemImage: "trash", role: .destructive) {
                model.removeAttachmentForIO(node.id, at: index)
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .disabled(!canEdit)
            .help("删除素材")
        }
    }

    private func handleDrop(_ providers: [NSItemProvider]) -> Bool {
        let nodeId = node.id
        var handled = false
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                handled = true
                provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
                    let resolvedURL: URL?
                    if let data = item as? Data {
                        resolvedURL = URL(dataRepresentation: data, relativeTo: nil)
                    } else if let url = item as? URL {
                        resolvedURL = url
                    } else {
                        resolvedURL = nil
                    }
                    if let url = resolvedURL {
                        Task { @MainActor in
                            model.importFilesIntoIO(nodeId, urls: [url])
                        }
                    }
                }
            }
        }
        return handled
    }

    private func mediaSymbol(for kind: IONodeKind) -> String {
        switch kind {
        case .text: "doc.text"
        case .image: "photo.on.rectangle.angled"
        case .video: "film"
        case .audio: "waveform"
        }
    }

    @ViewBuilder private func thumbnail(_ file: WorkflowFileAttachment) -> some View {
        if let image = model.thumbnails[file.url] {
            Image(nsImage: image).resizable().scaledToFill()
                .frame(width: 36, height: 36)
                .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        } else {
            let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
            Image(systemName: mediaSymbol(for: kind))
                .frame(width: 36, height: 36)
                .foregroundStyle(.secondary)
                .background(Color.secondary.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
    }

    private func shift(_ index: Int, by delta: Int) -> some View {
        let title = delta < 0 ? "上移" : "下移"
        return Button(title, systemImage: delta < 0 ? "chevron.up" : "chevron.down") {
            model.reorderImages(node.id, from: index, to: index + delta)
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .help(title)
        .accessibilityLabel("\(title)第 \(index + 1) 个素材")
    }
}
