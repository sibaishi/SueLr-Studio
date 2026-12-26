import AppKit
import StudioCore
import SwiftUI

/// Full-bleed SueLr Studio canvas workspace matching the original Electron layout & interaction model:
/// - 100% edge-to-edge canvas with zero permanent sidebars
/// - Top-left floating Workflow Identity pill (inline rename) + circular Workflow Library FAB
/// - Top-right floating Run / Stop controls
/// - Left-edge vertical floating toolbar (+ Add Node, Results Drawer, Grid Snap, Fit, Settings, Theme)
/// - Floating Node Action Bar anchored above the selected node card
/// - Bottom-center floating AI/IO Style Panel with direct inline prompt & parameter controls
/// - Compact bottom StatusBar (Undo/Redo, Import/Export, New/Copy/Save, Zoom, Engine, Version)
/// - Collapsible right Results Drawer (hidden by default until opened or running)
struct MainWorkspaceView: View {
    @ObservedObject var model: WorkspaceViewModel
    @State private var editingWorkflowName = false
    @State private var workflowNameDraft = ""

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                // 1. Edge-to-edge infinite canvas
                WorkflowCanvasView(
                    draftID: model.draft?.id,
                    preview: model.preview,
                    thumbnails: model.thumbnails,
                    nodeResults: model.canvasResultPreviews(),
                    selectedNodeIds: model.selectedNodeIds,
                    selectedEdgeId: model.selectedEdgeId,
                    nodeStates: model.nodeRunStates,
                    nodeDurationsMs: model.nodeDurationsMs,
                    nodeWarnings: model.nodeWarnings.mapValues(\.message),
                    showMiniMap: model.showMiniMap,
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
                    onCommitInlineRename: { nodeId, newName in model.commitInlineRename(nodeId, to: newName) },
                    onOpenNodeResults: { nodeId in model.openResultComparison(for: nodeId) },
                    onDoubleClickNode: { nodeId in model.openNodeFullscreenWorkspace(for: nodeId) },
                    onDoubleClickBlank: { pos in model.openCenteredNodePicker(at: pos) },
                    onDropWireOnBlank: { sourceId, pos in model.openCenteredNodePicker(at: pos, connectingFrom: sourceId) },
                    onConnectBatch: { sources, target in model.connectBatch(sources: sources, target: target) },
                    onDropBatchWireOnBlank: { sources, pos in model.openCenteredNodePicker(at: pos, connectingBatch: sources) },
                    onAssignNodesToGroup: { ids, groupId in model.assignNodesToGroup(ids, groupId: groupId) },
                    onReleaseNodesFromGroup: { ids in model.releaseNodesFromGroup(ids) },
                    onFitGroupToContent: { gid in model.fitGroupToContent(gid) },
                    onOpenShortcuts: { model.showingShortcutHelp = true },
                    onResizeNode: { id, w, h in model.resizeNode(id, width: w, height: h) },
                    onSelectedNodeRectChange: { rect in model.selectedNodeScreenRect = rect },
                    onZoomChange: { pct in
                        if model.canvasZoomPercent != pct {
                            model.canvasZoomPercent = pct
                        }
                    }
                )
                .accessibilityLabel("工作流画布")

                // 2. Floating Node Action Bar directly above selected node
                if let node = model.selectedNode, let anchor = model.selectedNodeScreenRect {
                    let barY = anchor.minY > 82 ? (anchor.minY - 26) : (anchor.maxY + 26)
                    let clampedX = min(max(anchor.midX, 150), max(150, geo.size.width - (model.showingResultsDrawer ? 460 : 150)))
                    SelectedNodeActionBar(model: model, node: node)
                        .position(x: clampedX, y: min(max(barY, 56), max(56, geo.size.height - 230)))
                }

                // 3. Top-left Identity Pill + Workflow Library FAB & Top-right Run Controls
                VStack(spacing: 0) {
                    HStack(alignment: .center, spacing: 10) {
                        workflowIdentityPill
                        workflowLibraryFAB
                        if let stage = model.loading {
                            loadingPill(stage: stage)
                        }
                        Spacer(minLength: 12)
                        runControlsPill
                            .padding(.trailing, model.showingResultsDrawer ? 350 : 0)
                    }
                    .padding(.leading, 80) // Clear macOS traffic lights cleanly
                    .padding(.trailing, 16)
                    .padding(.top, 12)

                    if let recovered = model.recoverableDraft {
                        recoveryBanner(recovered)
                            .padding(.top, 10)
                    }
                    NodeQuickActionBar(model: model)
                        .padding(.top, 8)
                        .animation(.easeOut(duration: 0.14), value: model.selectedNodeIds)
                    if let err = model.errorMessage {
                        errorToast(err)
                            .padding(.top, 8)
                    }

                    Spacer()
                }

                // 4. Left-edge vertical floating toolbar + Arrange popover
                HStack(alignment: .center, spacing: 10) {
                    leftFloatingToolbar
                    if model.showingArrangePopover {
                        ArrangeLayoutPopover(model: model)
                            .transition(.opacity.combined(with: .move(edge: .leading)))
                    }
                    Spacer()
                }
                .padding(.leading, 16)

                // 5. Right-edge collapsible Results Drawer (hidden by default, mirrors ResultsPanel)
                if model.showingResultsDrawer {
                    HStack {
                        Spacer()
                        ResultsDrawerView(model: model)
                            .padding(.top, 12)
                            .padding(.bottom, 64)
                            .padding(.trailing, 14)
                    }
                    .transition(.move(edge: .trailing).combined(with: .opacity))
                }

                // 6. Bottom-center Floating AI/IO Style Panel + Bottom Status Bar
                VStack(spacing: 10) {
                    Spacer()
                    BottomNodeStylePanel(model: model)
                        .padding(.horizontal, 74)
                        .padding(.trailing, model.showingResultsDrawer ? 344 : 0)
                        .animation(.easeOut(duration: 0.16), value: model.selectedNodeIds)
                    bottomStatusBar
                }
                .padding(.bottom, 12)

                // 7. Centered Node Picker Overlay (double-click blank canvas or "+")
                if let pickerPos = model.nodePickerCanvasPosition {
                    NodePickerOverlay(model: model, canvasPosition: pickerPos)
                        .transition(.opacity)
                }
            }
        }
        .ignoresSafeArea()
        .sheet(isPresented: $model.showingModelSettings) {
            ModelSettingsView(model: model).interactiveDismissDisabled()
        }
        .sheet(isPresented: $model.showingWorkflowLibrary) {
            WorkflowLibrarySheet(model: model) {
                model.showingWorkflowLibrary = false
            }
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
        .sheet(item: $model.imageWorkspaceContext) { ctx in
            NodeImageWorkspaceSheet(model: model, context: ctx) {
                model.imageWorkspaceContext = nil
            }
        }
        .sheet(item: $model.textWorkspaceContext) { ctx in
            TextWorkspaceSheet(model: model, context: ctx) {
                model.textWorkspaceContext = nil
            }
        }
        .sheet(isPresented: $model.showingShortcutHelp) {
            ShortcutHelpSheet {
                model.showingShortcutHelp = false
            }
        }
        .sheet(isPresented: $model.showingCommandPalette) {
            CommandPaletteSheet(model: model) {
                model.showingCommandPalette = false
            }
        }
    }

    // MARK: - Top-Left Workflow Identity Pill & Library FAB (mirrors Toolbar.tsx)

    private var workflowIdentityPill: some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 14) {
            HStack(spacing: 9) {
                Image(systemName: "point.3.connected.trianglepath.dotted")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.accent)
                    .frame(width: 28, height: 28)
                    .background(palette.accent.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

                VStack(alignment: .leading, spacing: 1) {
                    Text("Workflow Studio")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    if editingWorkflowName {
                        TextField("未命名工作流", text: $workflowNameDraft)
                            .textFieldStyle(.plain)
                            .font(.callout.weight(.semibold))
                            .frame(minWidth: 110, maxWidth: 200)
                            .onSubmit {
                                commitWorkflowName()
                            }
                            .onExitCommand {
                                editingWorkflowName = false
                            }
                    } else {
                        Button {
                            workflowNameDraft = model.workflowDisplayName
                            editingWorkflowName = true
                        } label: {
                            HStack(spacing: 5) {
                                Text(model.workflowDisplayName)
                                    .font(.callout.weight(.semibold))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                if model.draft?.isModified == true {
                                    Circle()
                                        .fill(palette.warning)
                                        .frame(width: 6, height: 6)
                                        .help("有未保存修改")
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .help("点击修改工作流名称")
                    }
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
        }
    }

    private func commitWorkflowName() {
        editingWorkflowName = false
        let trimmed = workflowNameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty {
            model.renameWorkflow(to: trimmed)
        }
    }

    private var workflowLibraryFAB: some View {
        Button {
            model.showingWorkflowLibrary = true
        } label: {
            ZStack(alignment: .topTrailing) {
                FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
                    Image(systemName: "square.stack.3d.up")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.primary)
                        .frame(width: 40, height: 40)
                }
                if !model.recentProjects.isEmpty {
                    Text("\(model.recentProjects.count)")
                        .font(.system(size: 9, weight: .bold).monospacedDigit())
                        .foregroundStyle(.white)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1.5)
                        .background(palette.accent)
                        .clipShape(Capsule())
                        .offset(x: 4, y: -3)
                }
            }
        }
        .buttonStyle(.plain)
        .help("打开工作流库 ⌘K（共 \(model.recentProjects.count) 项）")
        .accessibilityLabel("打开工作流库")
    }

    private func loadingPill(stage: String) -> some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text(stage).font(.caption)
                Button("取消", action: model.cancelImport).controlSize(.mini)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        }
    }

    // MARK: - Top-Right Run / Stop Pill (mirrors CanvasRunControls.tsx)

    private var runControlsPill: some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 4) {
                Button {
                    model.runWorkflow()
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "play.fill").font(.system(size: 11, weight: .bold))
                        Text("运行").font(.callout.weight(.semibold))
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(model.canRunWorkflow ? palette.accent : Color.secondary.opacity(0.4))
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(!model.canRunWorkflow)
                .help("运行工作流 ⌃⇧⏎")
                .accessibilityLabel("运行工作流")

                Button {
                    model.cancelWorkflowRun()
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "stop.fill").font(.system(size: 10, weight: .bold))
                        Text("停止").font(.callout.weight(.medium))
                    }
                    .foregroundStyle(model.isRunning ? palette.danger : Color.secondary.opacity(0.5))
                    .padding(.horizontal, 11)
                    .padding(.vertical, 7)
                    .background(model.isRunning ? palette.danger.opacity(0.14) : Color.clear)
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(!model.isRunning)
                .help("停止当前执行")
                .accessibilityLabel("停止当前执行")
            }
            .padding(4)
        }
    }

    // MARK: - Left Vertical Floating Toolbar (mirrors FloatingToolbar.tsx)

    private var leftFloatingToolbar: some View {
        let hasResultNotice = !model.nodeFailures.isEmpty || model.isRunning

        return FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            VStack(spacing: 6) {
                toolBtn(
                    symbol: "plus",
                    help: "添加节点（或双击空白画布）",
                    active: model.nodePickerCanvasPosition != nil
                ) {
                    if model.nodePickerCanvasPosition != nil {
                        model.nodePickerCanvasPosition = nil
                    } else {
                        model.openCenteredNodePicker()
                    }
                }

                ZStack(alignment: .topTrailing) {
                    toolBtn(
                        symbol: "sidebar.right",
                        help: model.showingResultsDrawer ? "收起结果抽屉 ⌘P" : "展开结果抽屉 ⌘P",
                        active: model.showingResultsDrawer
                    ) {
                        withAnimation(.easeInOut(duration: 0.18)) {
                            model.showingResultsDrawer.toggle()
                        }
                    }
                    if hasResultNotice && !model.showingResultsDrawer {
                        Circle()
                            .fill(model.nodeFailures.isEmpty ? palette.accent : palette.danger)
                            .frame(width: 7, height: 7)
                            .offset(x: -4, y: 4)
                    }
                }

                toolBtn(
                    symbol: "square.grid.3x3",
                    help: model.snapToGrid ? "关闭网格吸附" : "开启网格吸附",
                    active: model.snapToGrid
                ) {
                    model.snapToGrid.toggle()
                }

                toolBtn(
                    symbol: "rectangle.3.group.bubble.left",
                    help: "整理布局与对齐",
                    active: model.showingArrangePopover
                ) {
                    withAnimation(.easeOut(duration: 0.14)) {
                        model.showingArrangePopover.toggle()
                    }
                }

                toolBtn(
                    symbol: "arrow.up.left.and.arrow.down.right",
                    help: "适配画布内容 ⌘0"
                ) {
                    model.triggerCanvasCommand(.fitToContent)
                }

                toolBtn(
                    symbol: "command",
                    help: "命令面板 ⌘K"
                ) {
                    model.showingCommandPalette = true
                }

                toolBtn(
                    symbol: "gearshape",
                    help: "模型与供应商设置 ⌘,"
                ) {
                    model.showingModelSettings = true
                }

                toolBtn(
                    symbol: model.isDarkAppearance ? "sun.max" : "moon",
                    help: model.isDarkAppearance ? "切换浅色主题 ⇧⌘T" : "切换深色主题 ⇧⌘T"
                ) {
                    model.isDarkAppearance.toggle()
                }
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 6)
        }
    }

    private func toolBtn(symbol: String, help: String, active: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(active ? palette.accent : Color.primary)
                .frame(width: 34, height: 34)
                .background(active ? palette.accent.opacity(0.14) : Color.clear)
                .clipShape(Circle())
        }
        .buttonStyle(.plain)
        .help(help)
        .accessibilityLabel(help)
    }

    // MARK: - Compact Bottom Status Bar (mirrors StatusBar.tsx)

    private var bottomStatusBar: some View {
        let isConnected = model.engineStatus.hasPrefix("已连接")
        let dotColor: Color = model.checkingEngine ? palette.warning : (isConnected ? palette.success : Color.secondary)

        return FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 8) {
                // Multi-document workspace tabs (mirrors StatusBar.tsx)
                if !model.openTabs.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 4) {
                            ForEach(model.openTabs) { tab in
                                let active = tab.id == model.activeTabId
                                HStack(spacing: 5) {
                                    Button {
                                        model.switchToTab(tab.id)
                                    } label: {
                                        HStack(spacing: 4) {
                                            Text(active ? model.workflowDisplayName : tab.name)
                                                .font(.caption.weight(active ? .semibold : .regular))
                                                .lineLimit(1)
                                            if active ? (model.draft?.isModified == true) : tab.isModified {
                                                Circle().fill(palette.warning).frame(width: 5, height: 5)
                                            }
                                        }
                                    }
                                    .buttonStyle(.plain)
                                    if model.openTabs.count > 1 {
                                        Button {
                                            model.closeTab(tab.id)
                                        } label: {
                                            Image(systemName: "xmark")
                                                .font(.system(size: 8.5, weight: .bold))
                                                .foregroundStyle(.secondary)
                                        }
                                        .buttonStyle(.plain)
                                        .help("关闭标签页")
                                    }
                                }
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3.5)
                                .background(active ? palette.accent.opacity(0.16) : Color.secondary.opacity(0.08))
                                .clipShape(Capsule())
                            }
                            Button {
                                model.openNewBlankTab()
                            } label: {
                                Image(systemName: "plus")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                    .frame(width: 20, height: 20)
                                    .background(Color.secondary.opacity(0.08))
                                    .clipShape(Circle())
                            }
                            .buttonStyle(.plain)
                            .help("新建工作流标签页")
                            .disabled(model.busy)
                        }
                    }
                    .frame(maxWidth: 320, maxHeight: 26)

                    statusSep
                }

                Button {
                    Task { await model.connectEngine() }
                } label: {
                    HStack(spacing: 6) {
                        Circle().fill(dotColor).frame(width: 7, height: 7)
                        Text(isConnected ? "引擎就绪" : model.engineStatus)
                            .font(.caption.weight(.medium))
                    }
                }
                .buttonStyle(.plain)
                .disabled(model.checkingEngine)
                .help("本地引擎：\(model.engineStatus)（点击重连）")

                statusSep

                statusBtn(symbol: "arrow.uturn.backward", help: "撤销 ⌘Z", disabled: !model.canUndo, action: model.undo)
                statusBtn(symbol: "arrow.uturn.forward", help: "重做 ⇧⌘Z", disabled: !model.canRedo, action: model.redo)

                statusSep

                statusBtn(symbol: "square.and.arrow.down", help: "导入 JSON / ZIP ⌘O", disabled: model.busy, action: model.openImportPanel)
                statusBtn(symbol: "square.and.arrow.up", help: "导出便携 ZIP 给 Electron", disabled: !model.canSave, action: model.exportPortableZipForElectron)

                statusSep

                statusBtn(symbol: "plus", help: "新建空白工作流 ⌘N", disabled: model.busy, action: model.newBlankWorkflow)
                statusBtn(symbol: "doc.on.doc", help: "另存副本 ⇧⌘S", disabled: !model.canSave, action: model.saveCopy)
                statusBtn(
                    symbol: "tray.and.arrow.down.fill",
                    help: "保存项目 ⌘S",
                    active: model.draft?.isModified == true,
                    disabled: !model.canSave,
                    action: model.saveManagedProject
                )

                statusSep

                HStack(spacing: 3) {
                    statusBtn(symbol: "minus", help: "缩小画布 ⌘-", action: { model.triggerCanvasCommand(.zoomOut) })
                    Button {
                        model.triggerCanvasCommand(.resetZoom)
                    } label: {
                        Text("\(model.canvasZoomPercent)%")
                            .font(.caption2.monospacedDigit().weight(.medium))
                            .frame(minWidth: 36)
                    }
                    .buttonStyle(.plain)
                    .help("点击重置 100% 缩放")
                    statusBtn(symbol: "plus", help: "放大画布 ⌘+", action: { model.triggerCanvasCommand(.zoomIn) })
                }

                statusSep

                statusBtn(symbol: "map", help: model.showMiniMap ? "隐藏小地图" : "显示小地图", active: model.showMiniMap) {
                    model.showMiniMap.toggle()
                }
                statusBtn(symbol: "keyboard", help: "快捷键与手势速查") {
                    model.showingShortcutHelp = true
                }

                Text("SueLr Studio \(model.appVersionLabel)")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 4)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        }
    }

    private var statusSep: some View {
        Rectangle()
            .fill(palette.hairlineBorder)
            .frame(width: 1, height: 14)
    }

    private func statusBtn(
        symbol: String,
        help: String,
        active: Bool = false,
        disabled: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(active ? palette.accent : (disabled ? Color.secondary.opacity(0.38) : Color.primary))
                .frame(width: 24, height: 24)
                .background(active ? palette.accent.opacity(0.14) : Color.clear)
                .clipShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .help(help)
        .accessibilityLabel(help)
    }

    // MARK: - Unobtrusive Floating Banners

    private func recoveryBanner(_ recovered: RecoveredDraftSnapshot) -> some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 14) {
            HStack(spacing: 10) {
                Image(systemName: "arrow.counterclockwise.circle.fill")
                    .foregroundStyle(palette.warning)
                Text("发现未恢复的自动草稿「\(recovered.metadata.name)」")
                    .font(.caption.weight(.semibold))
                Button("恢复草稿", action: model.restoreRecoveredDraft)
                    .buttonStyle(.borderedProminent)
                    .tint(palette.warning)
                    .controlSize(.small)
                Button("丢弃", role: .destructive, action: model.discardRecoveredDraft)
                    .controlSize(.small)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
        }
    }

    private func errorToast(_ message: String) -> some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 12) {
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(palette.danger)
                Text(message)
                    .font(.caption)
                    .foregroundStyle(palette.danger)
                    .lineLimit(2)
                Button {
                    model.errorMessage = nil
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
        }
        .frame(maxWidth: 560)
    }
}
