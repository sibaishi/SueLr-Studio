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
            let drawerWidth = min(344, max(280, geo.size.width * 0.28))
            let assetWidth = min(440, max(336, geo.size.width * 0.35))
            let drawerInset = model.showingAssetLibrary ? assetWidth + 28 : (model.showingResultsDrawer ? drawerWidth + 28 : 0)
            let controlsWidth = geo.size.width - drawerInset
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
                    trailingOverlayWidth: drawerInset,
                    snapToGrid: model.snapToGrid,
                    edgeStyle: model.edgeStyle,
                    panMode: model.panMode,
                    isDark: model.isDarkAppearance,
                    viewportCommand: model.canvasCommand,
                    dropBridge: model.canvasDropBridge,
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
                    onCycleNodeVersion: { nodeId in model.cycleResultVersion(for: nodeId) },
                    onToggleOutputSubset: { nodeId, idx, total in model.toggleSelectedOutputIndex(idx, totalCount: total, for: nodeId) },
                    onDoubleClickNode: { nodeId in model.openNodeFullscreenWorkspace(for: nodeId) },
                    onDoubleClickBlank: { pos in model.openCenteredNodePicker(at: pos) },
                    onDropWireOnBlank: { sourceId, pos in model.openCenteredNodePicker(at: pos, connectingFrom: sourceId) },
                    onDropReverseWireOnBlank: { targetId, pos in model.openCenteredNodePicker(at: pos, connectingTo: targetId) },
                    onDropFilesOnCanvas: { urls, pos, targetId in model.handleCanvasFileDrop(urls: urls, at: pos, targetNodeId: targetId) },
                    canDropLibraryAssets: { token, target in model.canDropLibraryAssets(token, targetID: target) },
                    onDropLibraryAssets: { token, position, target in model.dropLibraryAssets(token, at: position, targetID: target) },
                    onDropMediaItem: { payload, pos, targetId, reorderIdx, reorderSlotId in
                        model.handleDroppedMediaItem(
                            payload,
                            at: pos,
                            targetNodeId: targetId,
                            targetReorderIndex: reorderIdx,
                            targetReorderSlotId: reorderSlotId
                        )
                    },
                    onConnectBatch: { sources, target in model.connectBatch(sources: sources, target: target) },
                    onDropBatchWireOnBlank: { sources, pos in model.openCenteredNodePicker(at: pos, connectingBatch: sources) },
                    onAssignNodesToGroup: { ids, groupId in model.assignNodesToGroup(ids, groupId: groupId) },
                    onReleaseNodesFromGroup: { ids in model.releaseNodesFromGroup(ids) },
                    onFitGroupToContent: { gid in model.fitGroupToContent(gid) },
                    onOpenShortcuts: { model.showingShortcutHelp = true },
                    onResizeNode: { id, w, h in model.resizeNode(id, width: w, height: h) },
                    onSelectedNodeRectChange: { rect in model.selectedNodeScreenRect = rect },
                    onViewportRectChange: { rect in model.visibleCanvasRect = rect },
                    onZoomChange: { pct in
                        if model.canvasZoomPercent != pct {
                            model.canvasZoomPercent = pct
                        }
                    }
                )
                .accessibilityLabel("工作流画布")

                // 2. Floating Node Action Bar directly above selected node
                if let node = model.selectedNode, let anchor = model.selectedNodeScreenRect,
                   anchor.intersects(CGRect(x: 64, y: 84, width: max(1, controlsWidth - 64),
                                            height: max(1, geo.size.height - 168))) {
                    let barY = anchor.minY > 120 ? anchor.minY - 26 : anchor.maxY + 26
                    let clampedX = min(max(anchor.midX, 210), max(210, controlsWidth - 158))
                    SelectedNodeActionBar(model: model, node: node)
                        .position(x: clampedX, y: min(max(barY, 94), max(94, geo.size.height - 206)))
                }

                // 3. Top-left Identity Pill + Workflow Library FAB & Top-right Run Controls
                // Vertically cleared below macOS traffic lights (top: 36) so left edge aligns at x = 16 with left toolbar & MiniMap!
                VStack(spacing: 0) {
                    HStack(alignment: .center, spacing: 10) {
                        StudioGlassGroup(spacing: 10) {
                            HStack(spacing: 10) {
                                workflowIdentityPill
                                workflowLibraryFAB
                                Button {
                                    model.showingAssetLibrary.toggle()
                                } label: {
                                    StudioFloatingSurface(isDark: model.isDarkAppearance, cornerRadius: 999, interactive: true) {
                                        Image(systemName: "photo.on.rectangle.angled")
                                            .font(.system(size: 14, weight: .semibold))
                                            .frame(width: 40, height: 40)
                                    }
                                }
                                .buttonStyle(StudioPressScaleStyle())
                                .help("打开素材库")
                                .accessibilityLabel("打开素材库")
                            }
                        }
                        if let stage = model.loading ?? model.storageOperation {
                            loadingPill(stage: stage)
                        }
                        Spacer(minLength: 12)
                        runControlsPill
                            .padding(.trailing, model.showingAssetLibrary ? 0 : drawerInset)
                    }
                    .padding(.leading, 16)
                    .padding(.trailing, 16)
                    .padding(.top, 36)

                    if let recovered = model.recoverableDraft {
                        recoveryBanner(recovered)
                            .disabled(model.storageOperation != nil)
                            .padding(.top, 10)
                    }
                    if let err = model.errorMessage {
                        errorToast(err)
                            .padding(.top, 8)
                    }
                    if let notice = model.storageNotice {
                        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 12) {
                            HStack(spacing: 10) {
                                Label(notice, systemImage: "checkmark.circle")
                                    .font(.caption)
                                Button("打开目录", action: model.openNativeDataFolder)
                                    .controlSize(.small)
                                Button("关闭提示", systemImage: "xmark", action: model.dismissStorageNotice)
                                    .labelStyle(.iconOnly).buttonStyle(.plain)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                        }
                        .frame(maxWidth: 560)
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

                // 4b. Bottom-left Liquid Glass MiniMap aligned cleanly at x = 16 above status bar
                VStack {
                    Spacer()
                    if model.selectedNodeIds.isEmpty || controlsWidth >= 1130 {
                        HStack {
                            CanvasMiniMapOverlay(model: model)
                                .padding(.leading, 16)
                                .padding(.bottom, 60)
                            Spacer()
                        }
                    }
                }

                // 5. Right-edge collapsible Results Drawer (hidden by default, mirrors ResultsPanel)
                if model.resultsDrawerVisible {
                    HStack {
                        Spacer()
                        ResultsDrawerView(model: model)
                            .buttonStyle(.borderless)
                            .frame(width: drawerWidth)
                            .padding(.top, 36)
                            .padding(.bottom, 60)
                            .padding(.trailing, 16)
                    }
                    .transition(.move(edge: .trailing).combined(with: .opacity))
                }

                // 6. Bottom-center Workspace Stack: NodeQuickActionBar -> BottomNodeStylePanel -> Compact StatusBar (exact Electron hierarchy!)
                VStack(spacing: 8) {
                    Spacer()
                    NodeQuickActionBar(model: model)
                        .padding(.leading, 74)
                        .padding(.trailing, max(28, drawerInset))
                        .animation(.easeOut(duration: 0.14), value: model.selectedNodeIds)
                    BottomNodeStylePanel(
                        model: model,
                        floatingBounds: CGRect(x: 68, y: 82, width: max(1, controlsWidth - 96),
                                               height: max(1, geo.size.height - 138))
                    )
                        .buttonStyle(.borderless)
                        .padding(.leading, 74)
                        .padding(.trailing, max(28, drawerInset))
                        .animation(.easeOut(duration: 0.16), value: model.selectedNodeIds)
                    bottomStatusBar
                }
                .padding(.bottom, 12)

                if model.showingAssetLibrary {
                    HStack {
                        Spacer(minLength: 0)
                        NativeAssetLibraryPanel(model: model)
                            .frame(width: assetWidth)
                            .padding(.top, 86)
                            .padding(.bottom, 60)
                            .padding(.trailing, 16)
                    }
                    .onDisappear { model.clearLibraryDrag() }
                }

                // 7. Centered Node Picker Overlay (double-click blank canvas or "+")
                if let pickerPos = model.nodePickerCanvasPosition {
                    NodePickerOverlay(model: model, canvasPosition: pickerPos)
                        .transition(.opacity)
                }

                // 8. Live Floating Drag Ghost for Bottom-Panel Media Reorder & Drag-to-Canvas
                if let panelDrag = model.activePanelMediaDrag {
                    VStack(spacing: 5) {
                        Text(panelDrag.actionHint)
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(palette.accent)
                            .clipShape(Capsule())
                            .shadow(color: Color.black.opacity(0.28), radius: 6, y: 2)

                        Group {
                            if let img = panelDrag.previewImage {
                                Image(nsImage: img)
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: 78, height: 54)
                                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            } else {
                                HStack(spacing: 5) {
                                    Image(systemName: panelDrag.payload.kind == .video ? "film.fill" : (panelDrag.payload.kind == .audio ? "waveform" : "text.alignleft"))
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(palette.accent)
                                    Text(panelDrag.payload.displayName)
                                        .font(.system(size: 11, weight: .medium))
                                        .lineLimit(1)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .background(.regularMaterial)
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            }
                        }
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .stroke(palette.accent, lineWidth: 1.8)
                        )
                        .shadow(color: Color.black.opacity(0.26), radius: 8, y: 4)
                    }
                    .position(x: panelDrag.workspacePoint.x, y: max(44, panelDrag.workspacePoint.y - 26))
                    .allowsHitTesting(false)
                }
            }
            .coordinateSpace(name: "workspaceRoot")
            .foregroundStyle(palette.foreground)
        }
        .ignoresSafeArea()
        .disabled(model.imageStudioContext != nil)
        .allowsHitTesting(model.imageStudioContext == nil)
        .accessibilityHidden(model.imageStudioContext != nil)
        .overlay {
            if let context = model.imageStudioContext {
                ImageStudioSession(model: model, context: context)
                    .equatable()
                    .id(context.id)
                    .background(Color(nsColor: .windowBackgroundColor).ignoresSafeArea())
            }
        }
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
        .sheet(isPresented: $model.showingExportModal) {
            WorkflowExportSheet(model: model) {
                model.showingExportModal = false
            }
        }
        .sheet(item: $model.importReportContext) { report in
            WorkflowImportReportSheet(model: model, report: report) {
                model.importReportContext = nil
            }
        }
        .sheet(isPresented: $model.showingOnboarding) {
            FirstRunOnboardingSheet(model: model) {
                model.showingOnboarding = false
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
            StudioFloatingSurface(isDark: model.isDarkAppearance, cornerRadius: 999, interactive: true) {
                Image(systemName: "square.stack.3d.up")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.primary)
                    .frame(width: 40, height: 40)
            }
            .overlay(alignment: .topTrailing) {
                if !model.recentProjects.isEmpty {
                    Text("\(model.recentProjects.count)")
                        .font(.system(size: 9.5, weight: .bold).monospacedDigit())
                        .foregroundStyle(.white)
                        .padding(.horizontal, 5.5)
                        .padding(.vertical, 1.5)
                        .background(palette.accent)
                        .clipShape(Capsule())
                        .shadow(color: .black.opacity(0.25), radius: 3, x: 0, y: 1)
                        .offset(x: 4, y: -3)
                        .allowsHitTesting(false)
                }
            }
        }
        .buttonStyle(StudioPressScaleStyle())
        .help("打开工作流库 ⇧⌘L（共 \(model.recentProjects.count) 项）")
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
        StudioFloatingSurface(isDark: model.isDarkAppearance, cornerRadius: 999, interactive: true) {
            HStack(spacing: 4) {
                StudioActionButton(
                    title: "运行",
                    symbol: "play.fill",
                    isDark: model.isDarkAppearance,
                    variant: .primary,
                    height: 30,
                    disabled: !model.canRunWorkflow,
                    helpText: "运行工作流 ⌃⇧⏎"
                ) {
                    model.runWorkflow()
                }

                StudioActionButton(
                    title: "停止",
                    symbol: "stop.fill",
                    isDark: model.isDarkAppearance,
                    variant: model.isRunning ? .destructive : .ghost,
                    height: 30,
                    disabled: !model.isRunning,
                    helpText: "停止当前执行"
                ) {
                    model.cancelWorkflowRun()
                }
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
                        active: model.resultsDrawerVisible
                    ) {
                        withAnimation(.easeInOut(duration: 0.18)) {
                            model.toggleResultsDrawer()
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
                    symbol: model.themeMode.symbol,
                    help: "外观：\(model.themeMode.title)（点击切换深色/浅色/跟随系统 ⇧⌘T）"
                ) {
                    model.themeMode = model.themeMode.next
                }
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 6)
        }
    }

    private func toolBtn(symbol: String, help: String, active: Bool = false, action: @escaping () -> Void) -> some View {
        StudioIconButton(
            symbol: symbol,
            help: help,
            isDark: model.isDarkAppearance,
            size: 34,
            iconSize: 14,
            active: active,
            action: action
        )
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
                statusBtn(symbol: "square.and.arrow.up", help: "导出工作流（JSON / 便携 ZIP）", disabled: !model.canSave) {
                    model.showingExportModal = true
                }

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
        StudioIconButton(
            symbol: symbol,
            help: help,
            isDark: model.isDarkAppearance,
            size: 25,
            iconSize: 12,
            active: active,
            disabled: disabled,
            action: action
        )
    }

    // MARK: - Unobtrusive Floating Banners

    private func recoveryBanner(_ recovered: RecoveredDraftSnapshot) -> some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 14) {
            HStack(spacing: 10) {
                Image(systemName: "arrow.counterclockwise.circle.fill")
                    .foregroundStyle(palette.warning)
                Text("待恢复草稿（\(model.recoverableDrafts.count)） · \(recovered.metadata.name)")
                    .lineLimit(1)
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
