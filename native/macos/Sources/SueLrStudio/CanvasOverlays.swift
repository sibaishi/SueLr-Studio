import AppKit
import StudioCore
import SwiftUI

// MARK: - True 2-Node Picker Overlay (Double-Click Blank Canvas, Left-Dock "+", or Drag Wire to Blank)

struct NodePickerOverlay: View {
    @ObservedObject var model: WorkspaceViewModel
    let canvasPosition: WorkflowPosition

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private var isWireConnection: Bool {
        model.nodePickerSourceNodeId != nil || model.nodePickerTargetNodeId != nil || (model.nodePickerBatchSourceIds?.isEmpty == false)
    }

    private var pickerTitle: String {
        if let batch = model.nodePickerBatchSourceIds, !batch.isEmpty {
            return "将 \(batch.count) 个节点连接到新节点"
        }
        if model.nodePickerTargetNodeId != nil {
            return "新建上游节点并连入"
        }
        return model.nodePickerSourceNodeId != nil ? "连接到新节点" : "添加节点"
    }

    var body: some View {
        ZStack {
            Color.black.opacity(model.isDarkAppearance ? 0.24 : 0.12)
                .ignoresSafeArea()
                .onTapGesture {
                    model.dismissNodePicker()
                }

            FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 20) {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text(pickerTitle)
                            .font(.headline)
                        Spacer()
                        Button {
                            model.dismissNodePicker()
                        } label: {
                            Image(systemName: "xmark")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                        .keyboardShortcut(.cancelAction)
                        .accessibilityLabel("关闭添加节点面板")
                    }

                    VStack(spacing: 8) {
                        nodeChoiceCard(
                            title: "AI 节点",
                            subtitle: "统一 AI 生成节点，选中后自由选择对话 / 图像 / 视频 / 音频",
                            symbol: "sparkles",
                            tint: Color(red: 0.545, green: 0.361, blue: 0.965)
                        ) {
                            model.addPickedNode(type: "ai")
                        }

                        nodeChoiceCard(
                            title: "IO 节点",
                            subtitle: "统一输入/输出节点，自动适配文本、图片、视频、音频或承接上游结果",
                            symbol: "tray.and.arrow.down.fill",
                            tint: Color(red: 0.369, green: 0.361, blue: 0.902)
                        ) {
                            model.addPickedNode(type: "io")
                        }

                        if !isWireConnection {
                            Divider().padding(.vertical, 2)
                            nodeChoiceCard(
                                title: "新建节点组",
                                subtitle: "组织和收纳相关节点，支持折叠、标记色与整体拖拽（也可用 ⌥G 建组）",
                                symbol: "rectangle.3.group",
                                tint: Color.secondary
                            ) {
                                model.addPickedNode(type: "group")
                            }
                        }
                    }
                    .frame(width: 340)
                }
                .padding(16)
            }
            .fixedSize()
        }
    }

    private func nodeChoiceCard(
        title: String,
        subtitle: String,
        symbol: String,
        tint: Color,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(width: 36, height: 36)
                    .background(tint.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.primary)
                    Text(subtitle)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(Color.secondary.opacity(0.06))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(palette.hairlineBorder, lineWidth: 0.8)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Arrange Layout & Alignment Popover (mirrors ArrangeLayoutPopover.tsx)

struct ArrangeLayoutPopover: View {
    @ObservedObject var model: WorkspaceViewModel
    @State private var onlySelected = false

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        let canScopeSelected = model.selectedNodeIds.count >= 2
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 16) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("整理布局")
                        .font(.caption.weight(.semibold))
                    Spacer()
                    if canScopeSelected {
                        Picker("范围", selection: $onlySelected) {
                            Text("全部").tag(false)
                            Text("所选").tag(true)
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .frame(width: 96)
                    }
                }

                VStack(spacing: 4) {
                    ForEach(CanvasLayoutMode.allCases, id: \.self) { mode in
                        Button {
                            model.autoArrangeCanvas(mode: mode, onlySelected: onlySelected && canScopeSelected)
                            model.showingArrangePopover = false
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: mode == .flow ? "arrow.right.to.line.compact" : (mode == .compact ? "rectangle.compress.vertical" : "square.grid.2x2"))
                                    .font(.caption)
                                    .foregroundStyle(palette.accent)
                                    .frame(width: 24, height: 24)
                                    .background(palette.accent.opacity(0.12))
                                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(mode.title).font(.caption.weight(.semibold)).foregroundStyle(.primary)
                                    Text(mode.subtitle).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 6)
                            .background(Color.secondary.opacity(0.06))
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }

                if canScopeSelected {
                    Divider()
                    Text("多选对齐与分布（已选 \(model.selectedNodeIds.count)）")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 4), spacing: 4) {
                        alignBtn(.alignLeft, symbol: "align.horizontal.left")
                        alignBtn(.alignCenterX, symbol: "align.horizontal.center")
                        alignBtn(.alignRight, symbol: "align.horizontal.right")
                        alignBtn(.distributeX, symbol: "distribute.horizontal.center")
                        alignBtn(.alignTop, symbol: "align.vertical.top")
                        alignBtn(.alignCenterY, symbol: "align.vertical.center")
                        alignBtn(.alignBottom, symbol: "align.vertical.bottom")
                        alignBtn(.distributeY, symbol: "distribute.vertical.center")
                    }
                }
            }
            .padding(12)
        }
        .frame(width: 248)
    }

    private func alignBtn(_ action: NodeAlignAction, symbol: String) -> some View {
        Button {
            model.alignSelectedNodes(action)
        } label: {
            Image(systemName: symbol)
                .font(.caption)
                .frame(maxWidth: .infinity)
                .frame(height: 26)
                .background(Color.secondary.opacity(0.09))
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        }
        .buttonStyle(.plain)
        .help(action.title)
        .accessibilityLabel(action.title)
    }
}

// MARK: - Contextual Business Quick Action Bar (mirrors NodeQuickActionBar.tsx)

struct NodeQuickActionBar: View {
    @ObservedObject var model: WorkspaceViewModel
    @State private var busyMessage: String?
    @State private var toastMessage: String?

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        let selectedNodes = (model.preview?.document.nodes ?? []).filter {
            model.selectedNodeIds.contains($0.id) && $0.normalizedType != "group"
        }
        let singleNode = selectedNodes.count == 1 ? selectedNodes[0] : nil
        let isMulti = selectedNodes.count >= 2

        let singleSummary = singleNode.map { model.nodeQuickMediaSummary(for: $0.id) }
        let singleHasImages = (singleSummary?.images.isEmpty == false)
        let singleHasTexts = (singleSummary?.texts.isEmpty == false)
        let singleHasAV = (singleSummary?.audioOrVideoURLs.isEmpty == false)

        let multiImageCount = isMulti ? selectedNodes.reduce(0) { $0 + model.buildImageWorkspaceGallery(for: $1.id).count } : 0
        let multiTextCount = isMulti ? selectedNodes.filter { !model.nodeQuickMediaSummary(for: $0.id).texts.isEmpty }.count : 0

        let singleIsEmptyIO = singleNode.map { node in
            node.normalizedType == "io" && node.attachments.isEmpty && node.ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        } ?? false

        let shouldShow = (singleNode != nil && (singleHasImages || singleHasTexts || singleHasAV || singleIsEmptyIO))
            || (isMulti && (multiImageCount >= 2 || multiTextCount >= 2))

        if shouldShow {
            VStack(spacing: 6) {
                let actions = HStack(spacing: 6) {
                        // Multi-image contextual actions
                        if isMulti && multiImageCount >= 2 {
                            Text("已选 \(multiImageCount) 图")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .padding(.leading, 4)
                            quickBtn(title: "多图拼图", symbol: "square.grid.3x3", accent: true, disabled: busyMessage != nil) {
                                runAsync(busy: "正在拼接 \(multiImageCount) 张图片…") {
                                    try await model.stitchSelectedImageNodes()
                                }
                            }
                            quickBtn(title: "图层融合", symbol: "square.stack.3d.up", disabled: busyMessage != nil) {
                                model.openImageStudioLayerMergeForSelectedNodes()
                            }
                        }

                        if isMulti && multiImageCount >= 2 && multiTextCount >= 2 {
                            Divider().frame(height: 14)
                        }

                        // Multi-text contextual actions
                        if isMulti && multiTextCount >= 2 {
                            Text("已选 \(multiTextCount) 文本")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .padding(.leading, 4)
                            quickBtn(title: "合并文本", symbol: "arrow.triangle.merge", disabled: model.busy) {
                                model.mergeSelectedTextNodes()
                            }
                            quickBtn(title: "引用到 AI", symbol: "at", accent: true, disabled: model.busy) {
                                model.deriveMergedAIFromSelectedTexts()
                            }
                        }

                        // Single image node contextual actions
                        if let node = singleNode, singleHasImages {
                            quickBtn(title: "图像工作室", symbol: "paintbrush.pointed", accent: true, disabled: busyMessage != nil) {
                                model.openImageStudio(for: node.id, initialTab: .draw)
                            }
                            quickBtn(title: "专业调色", symbol: "slider.horizontal.3", disabled: busyMessage != nil) {
                                model.openImageStudio(for: node.id, initialTab: .color)
                            }
                            quickBtn(title: "局部重绘", symbol: "wand.and.rays", disabled: model.isRunning || busyMessage != nil) {
                                model.openImageStudio(for: node.id, initialTab: .inpaint)
                            }
                            quickBtn(title: "智能消除", symbol: "eraser", disabled: model.isRunning || busyMessage != nil) {
                                model.openImageStudio(for: node.id, initialTab: .inpaint, inpaintMode: .erase)
                            }
                            quickBtn(title: "自由扩图", symbol: "arrow.up.left.and.arrow.down.right", disabled: model.isRunning || busyMessage != nil) {
                                model.openImageStudio(for: node.id, initialTab: .outpaint)
                            }
                            quickBtn(title: "大图预览", symbol: "sparkles.rectangle.stack", disabled: busyMessage != nil) {
                                model.openNodeFullscreenWorkspace(for: node.id)
                            }
                            quickBtn(title: "智能抠图", symbol: "scissors", disabled: model.isRunning || busyMessage != nil) {
                                model.runQuickSingleImageEnhancement(fromNodeId: node.id, kind: "remove-bg")
                            }
                            if let firstImg = singleSummary?.images.first {
                                quickBtn(title: "切四宫格", symbol: "square.grid.2x2", disabled: busyMessage != nil) {
                                    runAsync(busy: "正在切四宫格…") {
                                        try await model.runImageSplitGrid(fromNodeId: node.id, imageItem: firstImg, rows: 2, cols: 2, label: "四宫格切图")
                                    }
                                }
                            }
                        } else if let node = singleNode, singleIsEmptyIO {
                            quickBtn(title: "绘制草图", symbol: "scribble.variable", accent: true, disabled: model.busy) {
                                model.openImageStudioSketch(for: node.id)
                            }
                        }

                        if singleNode != nil && singleHasImages && (singleHasTexts || singleHasAV) {
                            Divider().frame(height: 14)
                        }

                        // Single text node contextual actions
                        if let node = singleNode, singleHasTexts {
                            if let shotCount = singleSummary?.storyboardShotCount, shotCount > 0 {
                                quickBtn(title: "展开分镜 (\(shotCount) 镜)", symbol: "arrow.triangle.branch", accent: true, disabled: model.busy) {
                                    model.expandStoryboardFromNode(node.id)
                                }
                            }
                            quickBtn(title: "拆分为多节点", symbol: "list.bullet", disabled: model.busy) {
                                model.splitTextFromNode(node.id)
                            }
                        }

                        if singleNode != nil && singleHasTexts && singleHasAV {
                            Divider().frame(height: 14)
                        }

                        // Single audio/video node contextual actions
                        if let node = singleNode, singleHasAV {
                            quickBtn(title: "音视频转文字", symbol: "waveform.and.mic", accent: !singleHasTexts, disabled: busyMessage != nil) {
                                runAsync(busy: "正在转写音视频文字…") {
                                    try await model.transcribeAudioFromNode(node.id)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)

                FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
                    ViewThatFits(in: .horizontal) {
                        actions.fixedSize(horizontal: true, vertical: false)
                        ScrollView(.horizontal) { actions }
                            .defaultScrollAnchor(.leading)
                    }
                }

                if let msg = busyMessage ?? toastMessage {
                    FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
                        HStack(spacing: 6) {
                            if busyMessage != nil { ProgressView().controlSize(.mini) }
                            Text(msg).font(.caption2.weight(.medium))
                            if busyMessage == nil {
                                Button {
                                    toastMessage = nil
                                } label: {
                                    Image(systemName: "xmark").font(.system(size: 9, weight: .bold))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                    }
                }
            }
            .transition(.opacity.combined(with: .move(edge: .top)))
        }
    }

    private func quickBtn(title: String, symbol: String, accent: Bool = false, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        let singleAccent: Color? = model.selectedNode.map { StudioPalette.modalityColor(for: $0) }
        return StudioActionButton(
            title: title,
            symbol: symbol,
            isDark: model.isDarkAppearance,
            variant: accent ? .tinted : .ghost,
            accent: singleAccent ?? palette.accent,
            height: 27,
            disabled: disabled,
            helpText: title,
            action: action
        )
    }

    private func runAsync(busy: String, work: @escaping () async throws -> String) {
        busyMessage = busy
        toastMessage = nil
        Task {
            defer { busyMessage = nil }
            do {
                toastMessage = try await work()
            } catch {
                toastMessage = "失败：\(error.localizedDescription)"
            }
        }
    }
}

// MARK: - Floating Node Action Bar (Anchored Directly Above Selected Node)

struct SelectedNodeActionBar: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode

    var body: some View {
        let locked = node.data["locked"]?.boolValue == true
        let disabledNode = node.data["disabled"]?.boolValue == true
        let canEdit = model.canEdit(node.id)
        let accent = StudioPalette.modalityColor(for: node)
        let palette = StudioPalette(isDark: model.isDarkAppearance)

        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 4) {
                if node.normalizedType != "group" {
                    actionBtn(
                        symbol: "arrow.up.left.and.arrow.down.right",
                        help: "打开全屏工作区（大图工作室 / 文本编辑器，也可双击节点）"
                    ) {
                        model.openNodeFullscreenWorkspace(for: node.id)
                    }
                    actionBtn(
                        symbol: disabledNode ? "eye.slash.fill" : "eye",
                        help: disabledNode ? "启用节点" : "禁用节点（执行时透传跳过）",
                        tint: disabledNode ? palette.warning : .primary,
                        disabled: !canEdit
                    ) {
                        model.toggleDisableSelection()
                    }
                } else {
                    let collapsed = node.data["collapsed"]?.boolValue == true
                    actionBtn(
                        symbol: collapsed ? "chevron.down.circle" : "chevron.up.circle",
                        help: collapsed ? "展开节点组" : "折叠节点组",
                        disabled: !canEdit
                    ) {
                        model.toggleGroupCollapsed(node.id)
                    }
                    HStack(spacing: 4) {
                        ForEach(StudioPalette.groupColorPresets, id: \.id) { preset in
                            let currentColor = node.data["groupColor"]?.stringValue ?? "neutral"
                            Button {
                                model.setGroupColor(node.id, color: preset.id)
                            } label: {
                                Circle()
                                    .fill(Color(nsColor: preset.color))
                                    .frame(width: 11, height: 11)
                                    .overlay(
                                        Circle().stroke(Color.white, lineWidth: currentColor == preset.id ? 1.6 : 0)
                                    )
                            }
                            .buttonStyle(.plain)
                            .disabled(!canEdit)
                            .help("标记色：\(preset.title)")
                        }
                    }
                    .padding(.horizontal, 4)
                }

                actionBtn(
                    symbol: locked ? "lock.fill" : "lock.open",
                    help: locked ? "解锁节点 ⌘L" : "锁定节点 ⌘L",
                    tint: locked ? palette.warning : .primary
                ) {
                    model.toggleLockSelection()
                }
                actionBtn(symbol: "pencil", help: "重命名节点", disabled: !canEdit) {
                    model.renameNode(node.id)
                }
                actionBtn(symbol: "doc.on.doc", help: "复制节点", disabled: model.busy) {
                    model.duplicateSelection()
                }
                if node.normalizedType == "group" {
                    if node.data["collapsed"]?.boolValue != true {
                        actionBtn(symbol: "arrow.down.right.and.arrow.up.left", help: "贴合组内尺寸", disabled: !canEdit) {
                            model.fitGroupToContent(node.id)
                        }
                    }
                    actionBtn(symbol: "rectangle.3.group.bubble.left", help: "解组", disabled: !canEdit) {
                        model.ungroupSelected()
                    }
                } else if node.parentId != nil {
                    actionBtn(symbol: "arrow.up.forward.square", help: "从节点组释放", disabled: !canEdit) {
                        model.releaseNodesFromGroup([node.id])
                    }
                }
                actionBtn(symbol: "trash", help: "删除节点", tint: palette.danger, disabled: !canEdit) {
                    model.deleteSelection()
                }
                if node.normalizedType != "group" {
                    Rectangle()
                        .fill(palette.hairlineBorder)
                        .frame(width: 1, height: 14)
                        .padding(.horizontal, 2)
                    Button {
                        model.runWorkflow(targetNodeId: node.id)
                    } label: {
                        Image(systemName: "play.fill")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 24, height: 24)
                            .background(model.canRun(targetNodeId: node.id) ? accent : Color.secondary.opacity(0.45))
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!model.canRun(targetNodeId: node.id))
                    .help("运行至此节点")
                    .accessibilityLabel("运行至此节点")
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
        }
    }

    private func actionBtn(
        symbol: String,
        help: String,
        tint: Color = .primary,
        disabled: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        StudioIconButton(
            symbol: symbol,
            help: help,
            isDark: model.isDarkAppearance,
            size: 26,
            iconSize: 12,
            tint: tint == .primary ? nil : tint,
            disabled: disabled,
            action: action
        )
    }
}

// MARK: - Slide-In Right Results Drawer (3-Tab Results / Logs / History matching ResultsPanel.tsx)

struct ResultsDrawerView: View {
    @ObservedObject var model: WorkspaceViewModel
    @State private var activeTab: Int = 0

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private var statusDisplay: (text: String, tint: Color) {
        if model.isRunning { return ("运行中", palette.accent) }
        if !model.nodeWarnings.isEmpty { return ("预检提醒", palette.warning) }
        if model.needsRunVerification { return ("待核对", palette.warning) }
        if model.runPhase == .failed || !model.nodeFailures.isEmpty { return ("有失败", palette.danger) }
        if model.runPhase == .completed { return ("已完成", palette.success) }
        if model.runPhase == .cancelled { return ("已取消", palette.mutedForeground) }
        return ("空闲", palette.mutedForeground)
    }

    private var durationOrStepText: String {
        if model.isRunning, let step = model.runStepProgress {
            return step
        }
        if let ms = model.lastRunDurationMs {
            return String(format: "%.1fs", Double(ms) / 1000.0)
        }
        return "—"
    }

    var body: some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 18) {
            VStack(spacing: 0) {
                HStack {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("结果与经过").font(.headline)
                        Text("画布运行产物、日志与历史记录").font(.caption2).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button {
                        withAnimation(.easeInOut(duration: 0.18)) {
                            model.showingResultsDrawer = false
                        }
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .help("收起结果抽屉 ⌘P")
                    .accessibilityLabel("收起结果抽屉")
                }
                .padding(.horizontal, 14)
                .padding(.top, 12)
                .padding(.bottom, 8)

                // Top 2 Summary Cards (Status + Step/Duration)
                HStack(spacing: 8) {
                    summaryCard(label: "运行状态", value: statusDisplay.text, tint: statusDisplay.tint)
                    summaryCard(label: model.isRunning ? "执行进度" : "上次耗时", value: durationOrStepText, tint: palette.foreground)
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 8)

                StudioSegmentedControl(
                    options: [
                        .init(value: 0, label: "结果"),
                        .init(value: 1, label: "日志 (\(model.executionLogs.count))"),
                        .init(value: 2, label: "历史 (\(model.runHistory.count))"),
                    ],
                    selection: $activeTab,
                    isDark: model.isDarkAppearance
                )
                .padding(.horizontal, 14)
                .padding(.bottom, 10)

                Divider()

                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        if model.needsRunVerification && activeTab != 0 {
                            runSummaryCard
                        }
                        if activeTab == 0 {
                            resultsTabContent
                        } else if activeTab == 1 {
                            logsTabContent
                        } else {
                            historyTabContent
                        }
                    }
                    .padding(14)
                }
            }
        }
    }

    private func summaryCard(label: String, value: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.callout.weight(.semibold)).foregroundStyle(tint).lineLimit(1)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.cardSurface)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(palette.hairlineBorder, lineWidth: 1))
    }

    @ViewBuilder
    private var resultsTabContent: some View {
        if !model.nodeWarnings.isEmpty {
            InspectorCard(isDark: model.isDarkAppearance) {
                Label("运行前预检提醒（\(model.nodeWarnings.count)）", systemImage: "exclamationmark.triangle.fill")
                    .font(.caption.bold())
                    .foregroundStyle(palette.warning)
                ForEach(Array(model.nodeWarnings.values)) { warn in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(warn.nodeLabel).font(.caption.weight(.semibold))
                        Text(warn.message).font(.caption2).foregroundStyle(.secondary)
                        HStack(spacing: 8) {
                            Button("定位节点") { model.locateNode(warn.nodeId) }
                                .controlSize(.mini)
                            if warn.needsModelSettings {
                                Button("模型设置") { model.showingModelSettings = true }
                                    .controlSize(.mini)
                            }
                        }
                    }
                    .padding(.top, 2)
                }
            }
        }

        if model.runPhase != .idle || !model.nodeFailures.isEmpty {
            runSummaryCard
        }

        if let node = model.selectedNode, node.normalizedType != "group" {
            InspectorCard(isDark: model.isDarkAppearance) {
                ResultsInspectorSection(model: model, node: node)
            }
        }

        let allResultNodes = (model.preview?.document.nodes ?? []).filter {
            $0.id != model.selectedNodeId && !model.results.versions(for: $0.id).isEmpty
        }
        if !allResultNodes.isEmpty {
            Text("其他节点产物")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.top, 4)
            ForEach(allResultNodes) { node in
                InspectorCard(isDark: model.isDarkAppearance) {
                    HStack {
                        Text(node.label).font(.subheadline.weight(.semibold))
                        Spacer()
                        Button("定位") { model.locateNode(node.id) }
                            .controlSize(.mini)
                        Button("预览") { model.openResultComparison(for: node.id) }
                            .controlSize(.mini)
                    }
                    if let active = model.results.activeVersion(for: node.id),
                       let first = active.items.first {
                        switch first {
                        case .image(_, let url):
                            if let img = model.outputThumbnails[url] {
                                Button {
                                    model.openResultComparison(for: node.id, initialVersionId: active.id)
                                } label: {
                                    Image(nsImage: img)
                                        .resizable()
                                        .scaledToFit()
                                        .frame(maxWidth: .infinity, maxHeight: 140)
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                }
                                .buttonStyle(.plain)
                            }
                        case .text(_, let content):
                            Text(content).font(.caption).lineLimit(4)
                        case .video(_, let url), .audio(_, let url):
                            Text(URL(string: url)?.lastPathComponent ?? url).font(.caption)
                        }
                    }
                }
            }
        } else if model.selectedNode == nil && model.runPhase == .idle && model.nodeWarnings.isEmpty {
            VStack(spacing: 8) {
                Image(systemName: "tray")
                    .font(.title2)
                    .foregroundStyle(.secondary)
                Text("点击右上角「运行」或选中任意节点查看生成产物。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 36)
        }
    }

    @ViewBuilder
    private var logsTabContent: some View {
        if model.executionLogs.isEmpty {
            Text("暂无执行日志。运行工作流后将实时记录每个节点的执行经过。")
                .font(.caption)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.vertical, 36)
        } else {
            HStack {
                Text("共 \(model.executionLogs.count) 条记录").font(.caption2).foregroundStyle(.secondary)
                Spacer()
                Button("清空日志", role: .destructive, action: model.clearExecutionLogs)
                    .controlSize(.mini)
            }
            ForEach(model.executionLogs) { entry in
                let tint: Color = switch entry.level {
                case .info: .secondary
                case .success: palette.success
                case .warning: palette.warning
                case .error: palette.danger
                }
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Circle().fill(tint).frame(width: 6, height: 6)
                        if let label = entry.nodeLabel, let nid = entry.nodeId {
                            Button(label) { model.locateNode(nid) }
                                .buttonStyle(.plain)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.accent)
                        }
                        Spacer()
                        Text(formatLogTime(entry.timestamp))
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    Text(entry.message)
                        .font(.caption)
                        .foregroundStyle(entry.level == .error ? palette.danger : .primary)
                        .textSelection(.enabled)
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.cardSurface)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
        }
    }

    @ViewBuilder
    private var historyTabContent: some View {
        if let message = model.videoRecoveryMessage {
            Text(message).font(.caption).textSelection(.enabled)
        }
        if model.runHistory.isEmpty {
            Text("暂无运行历史记录。")
                .font(.caption)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.vertical, 36)
        } else {
            ForEach(model.runHistory) { rec in
                InspectorCard(isDark: model.isDarkAppearance) {
                    HStack {
                        Text(rec.status)
                            .font(.caption.bold())
                            .foregroundStyle(rec.status == "已完成" ? palette.success : (rec.status == "失败" ? palette.danger : palette.warning))
                        Spacer()
                        if let ms = rec.durationMs {
                            Text(String(format: "%.1fs", Double(ms) / 1000.0))
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        Text(formatLogTime(rec.startedAt))
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    Text(rec.summary).font(.caption).lineLimit(3)
                    Text("任务：\(rec.runId)")
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                    ForEach(rec.recoverableVideos) { recovery in
                        let node = model.preview?.document.nodes.first { $0.id == recovery.nodeId }
                        Button {
                            Task { await model.recoverVideo(recovery, from: rec) }
                        } label: {
                            Label(model.recoveringVideoId == recovery.id ? "正在取回…" : "取回视频 · \(node?.label ?? recovery.nodeId)",
                                  systemImage: "arrow.down.circle")
                        }
                        .disabled(model.busy || node == nil || !model.hasExecutionService)
                    }
                }
            }
        }
    }

    private func formatLogTime(_ ms: Int64) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(ms) / 1000.0)
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss"
        return f.string(from: date)
    }

    private var runSummaryCard: some View {
        InspectorCard(isDark: model.isDarkAppearance) {
            HStack(spacing: 8) {
                if model.isRunning {
                    ProgressView().controlSize(.small)
                } else if model.needsRunVerification {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(palette.warning)
                } else if model.runPhase == .failed || !model.nodeFailures.isEmpty {
                    Image(systemName: "xmark.octagon.fill").foregroundStyle(palette.danger)
                } else {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(palette.success)
                }
                Text(model.runStatusMessage ?? "运行状态")
                    .font(.caption.weight(.semibold))
                    .lineLimit(3)
            }
            if let runId = model.activeRunId {
                Text("任务：\(runId)")
                    .font(.caption2.monospaced())
                    .foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 6) {
                if let firstFailure = model.nodeFailures.values.first {
                    Button("定位出错：\(firstFailure.nodeLabel)") {
                        model.locateNode(firstFailure.nodeId)
                    }
                    .controlSize(.small)
                }
                if model.needsRunVerification && model.activeRunId != nil {
                    Button("核对状态", action: model.verifyUncertainRunStatus)
                        .controlSize(.small)
                }
                if model.needsRunVerification && !model.isRunning {
                    Button("已核对，解除锁定", action: model.acknowledgeUnverifiedRun).controlSize(.small)
                }
                if !model.isRunning && (model.runPhase == .failed || model.runPhase == .uncertain || model.runPhase == .cancelled) {
                    Button("重试") { model.runWorkflow() }
                        .controlSize(.small)
                        .disabled(!model.canRunWorkflow)
                }
                if !model.isRunning && model.runPhase == .completed {
                    Button("强制重跑（忽略缓存）") { model.runWorkflow(ignoreCache: true) }
                        .controlSize(.small)
                        .disabled(!model.canRunWorkflow)
                }
            }
        }
    }
}

// MARK: - Workflow Library Modal (U4: Search + Live Graph Covers + Inline Rename + Confirm Dialog)

struct WorkflowLibrarySheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let onDismiss: () -> Void
    @State private var libraryTab: Int = 0
    @State private var roleFilter: String = "全部"
    @State private var searchQuery: String = ""
    @State private var editingProjectId: String?
    @State private var renameDraft: String = ""
    @State private var pendingDeleteEntry: RecentProjectEntry?

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private let roles = ["全部", "电商设计师", "短剧导演", "艺术家"]

    private var filteredProjects: [RecentProjectEntry] {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return model.recentProjects }
        return model.recentProjects.filter { $0.name.localizedCaseInsensitiveContains(q) || $0.id.localizedCaseInsensitiveContains(q) }
    }

    private var filteredTemplates: [StarterWorkflowTemplate] {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        return StarterWorkflowCatalog.all.filter { tpl in
            let roleOK = roleFilter == "全部" || tpl.role == roleFilter
            let queryOK = q.isEmpty || tpl.name.localizedCaseInsensitiveContains(q) || tpl.description.localizedCaseInsensitiveContains(q)
            return roleOK && queryOK
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            StudioModalHeader(
                eyebrow: "Workflow Library",
                title: "工作流库",
                description: "管理 Mac 独立本地项目、浏览 10 套带封面精选模板，或导出便携 ZIP 给 Electron。",
                isDark: model.isDarkAppearance,
                onClose: onDismiss
            ) {
                StudioActionButton(title: "新建标签页", symbol: "plus", isDark: model.isDarkAppearance, variant: .primary, disabled: model.busy) {
                    model.openNewBlankTab()
                    onDismiss()
                }
                StudioActionButton(title: "导入…", symbol: "square.and.arrow.down", isDark: model.isDarkAppearance, variant: .tinted, disabled: model.busy) {
                    onDismiss()
                    DispatchQueue.main.async { model.openImportPanel() }
                }
            }

            if model.legacyLibrary.exists {
                HStack {
                    Text("Electron 工作流库 · \(model.legacyLibrary.workflowFileCount) 个 JSON")
                        .font(.caption).foregroundStyle(.secondary)
                        .help(model.legacyLibrary.directoryURL.path)
                    Spacer()
                    Button("导入旧工作流…") {
                        onDismiss()
                        DispatchQueue.main.async { model.importLegacyWorkflow() }
                    }
                    .controlSize(.small)
                    Button("迁移整库…") {
                        onDismiss()
                        DispatchQueue.main.async { model.migrateElectronLibrary() }
                    }
                    .controlSize(.small)
                    .disabled(!model.canChangeStorage)
                }
                .padding(.horizontal, 18)
                .padding(.top, 8)
            }

            HStack(spacing: 12) {
                StudioSegmentedControl(
                    options: [
                        .init(value: 0, label: "我的项目（\(model.recentProjects.count)）"),
                        .init(value: 1, label: "精选模板（\(StarterWorkflowCatalog.all.count)）"),
                    ],
                    selection: $libraryTab,
                    isDark: model.isDarkAppearance
                )
                .frame(width: 260)

                if libraryTab == 1 {
                    HStack(spacing: 4) {
                        ForEach(roles, id: \.self) { role in
                            StudioActionButton(
                                title: role,
                                symbol: nil,
                                isDark: model.isDarkAppearance,
                                variant: roleFilter == role ? .tinted : .ghost,
                                height: 24
                            ) {
                                roleFilter = role
                            }
                        }
                    }
                }

                Spacer()

                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass").font(.caption).foregroundStyle(.secondary)
                    TextField("搜索名称或描述…", text: $searchQuery)
                        .textFieldStyle(.plain)
                        .font(.callout)
                        .frame(width: 170)
                    if !searchQuery.isEmpty {
                        Button { searchQuery = "" } label: {
                            Image(systemName: "xmark.circle.fill").font(.caption).foregroundStyle(.secondary)
                        }.buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(Color.secondary.opacity(0.10))
                .clipShape(Capsule())
            }
            .padding(.horizontal, 18)
            .padding(.bottom, 12)

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let preview = model.preview, !preview.issues.isEmpty {
                        StudioInsetCard(isDark: model.isDarkAppearance) {
                            Label("当前工作流诊断（\(preview.issues.count)）", systemImage: "exclamationmark.triangle.fill")
                                .font(.callout.weight(.semibold))
                                .foregroundStyle(palette.warning)
                            ForEach(preview.issues) { issue in
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(issue.location).font(.caption.bold())
                                        Text(issue.message).font(.caption).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if preview.unresolvedAssetReferences.contains(issue.location) {
                                        StudioActionButton(title: "重新关联素材…", symbol: "link", isDark: model.isDarkAppearance, variant: .tinted, height: 24) {
                                            model.relinkMissingAsset(issue.location)
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if libraryTab == 0 {
                        myProjectsGrid
                    } else {
                        starterTemplatesGrid
                    }
                }
                .padding(18)
            }

            Divider()

            HStack {
                Text("数据目录：\(MacNativeStorageLayout.nativeAppSupportDirectoryName)（与 Electron 库完全隔离）")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
                StudioActionButton(title: "另存副本…", symbol: "doc.on.doc", isDark: model.isDarkAppearance, variant: .ghost, disabled: !model.canSave) {
                    onDismiss()
                    DispatchQueue.main.async { model.saveCopy() }
                }
                StudioActionButton(title: "导出工作流…", symbol: "square.and.arrow.up", isDark: model.isDarkAppearance, variant: .tinted, disabled: !model.canSave) {
                    onDismiss()
                    DispatchQueue.main.async { model.showingExportModal = true }
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
        }
        .frame(minWidth: 790, idealWidth: 860, minHeight: 480, idealHeight: 600)
        .confirmationDialog(
            pendingDeleteEntry?.isManagedProject == true
                ? "删除本地项目「\(pendingDeleteEntry?.name ?? "")」？"
                : "从最近列表移除「\(pendingDeleteEntry?.name ?? "")」？",
            isPresented: Binding(get: { pendingDeleteEntry != nil }, set: { if !$0 { pendingDeleteEntry = nil } }),
            titleVisibility: .visible
        ) {
            Button(pendingDeleteEntry?.isManagedProject == true ? "确认删除" : "移除记录", role: .destructive) {
                if let target = pendingDeleteEntry {
                    model.deleteManagedProjectConfirmed(target)
                }
                pendingDeleteEntry = nil
            }
            Button("取消", role: .cancel) { pendingDeleteEntry = nil }
        } message: {
            Text(pendingDeleteEntry?.isManagedProject == true
                ? "将删除该项目及其保存的本地产物，无法撤销。"
                : "仅从最近记录移除，不会删除磁盘上的原文件。")
        }
    }

    @ViewBuilder
    private var myProjectsGrid: some View {
        if filteredProjects.isEmpty {
            ContentUnavailableView(
                searchQuery.isEmpty ? "暂无已保存的工作流" : "未找到匹配项目",
                systemImage: "square.stack.3d.up",
                description: Text(searchQuery.isEmpty ? "在画布按 ⌘S 保存当前工作流，或切换到「精选模板」一键开启创作。" : "换一个关键词试试。")
            )
            .frame(maxWidth: .infinity)
            .padding(.vertical, 56)
        } else {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], spacing: 14) {
                ForEach(filteredProjects) { entry in
                    let isCurrent = entry.isManagedProject && entry.id == model.currentProjectId
                    VStack(alignment: .leading, spacing: 0) {
                        Button {
                            model.openRecentProject(entry)
                            onDismiss()
                        } label: {
                            ZStack(alignment: .topTrailing) {
                                WorkflowMiniCoverView(
                                    nodes: isCurrent ? (model.preview?.document.nodes ?? []) : [],
                                    edges: isCurrent ? (model.preview?.document.edges ?? []) : [],
                                    isDark: model.isDarkAppearance,
                                    accent: isCurrent ? palette.accent : .secondary
                                )
                                .frame(height: 92)
                                if isCurrent {
                                    StatusPillBadge(text: "当前打开", symbol: "checkmark", tint: palette.accent)
                                        .padding(8)
                                }
                            }
                        }
                        .buttonStyle(.plain)

                        VStack(alignment: .leading, spacing: 6) {
                            if editingProjectId == entry.id {
                                TextField("项目名称", text: $renameDraft)
                                    .textFieldStyle(.roundedBorder)
                                    .font(.callout)
                                    .onSubmit {
                                        model.renameManagedProject(entry, to: renameDraft)
                                        editingProjectId = nil
                                    }
                                    .onExitCommand { editingProjectId = nil }
                            } else {
                                Button {
                                    model.openRecentProject(entry)
                                    onDismiss()
                                } label: {
                                    Text(entry.name)
                                        .font(.callout.weight(.semibold))
                                        .lineLimit(1)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .buttonStyle(.plain)
                            }

                            HStack(spacing: 6) {
                                Text("\(entry.nodeCount) 节点").font(.caption2).foregroundStyle(.secondary)
                                if entry.outputCount > 0 {
                                    Text("· \(entry.outputCount) 产物").font(.caption2).foregroundStyle(palette.success)
                                }
                                Spacer(minLength: 0)
                                if entry.isManagedProject {
                                    StudioIconButton(symbol: "pencil", help: "原地重命名", isDark: model.isDarkAppearance, size: 22, iconSize: 10.5) {
                                        renameDraft = entry.name
                                        editingProjectId = entry.id
                                    }
                                    StudioIconButton(symbol: "doc.on.doc", help: "复制项目", isDark: model.isDarkAppearance, size: 22, iconSize: 10.5) {
                                        model.duplicateManagedProject(entry)
                                    }
                                }
                                StudioIconButton(symbol: "trash", help: "删除项目", isDark: model.isDarkAppearance, size: 22, iconSize: 10.5, tint: palette.danger) {
                                    pendingDeleteEntry = entry
                                }
                            }
                        }
                        .padding(11)
                    }
                    .background(palette.cardSurface)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .strokeBorder(isCurrent ? palette.accent : palette.hairlineBorder, lineWidth: isCurrent ? 1.5 : 0.8)
                    )
                }
            }
        }
    }

    private var starterTemplatesGrid: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], spacing: 14) {
            ForEach(filteredTemplates) { tpl in
                Button {
                    model.openStarterTemplate(tpl)
                    onDismiss()
                } label: {
                    VStack(alignment: .leading, spacing: 0) {
                        ZStack(alignment: .topTrailing) {
                            WorkflowMiniCoverView(
                                nodes: tpl.nodes,
                                edges: tpl.edges,
                                isDark: model.isDarkAppearance,
                                accent: palette.accent
                            )
                            .frame(height: 104)
                            Text(tpl.role)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(palette.accent.opacity(0.88))
                                .clipShape(Capsule())
                                .padding(8)
                        }
                        VStack(alignment: .leading, spacing: 5) {
                            Text(tpl.name)
                                .font(.callout.weight(.semibold))
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                            Text(tpl.description)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                            HStack {
                                Text("\(tpl.nodes.count) 节点 · \(tpl.edges.count) 连线")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                Spacer()
                                Text("新标签打开 →")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.accent)
                            }
                            .padding(.top, 2)
                        }
                        .padding(12)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(palette.cardSurface)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .strokeBorder(palette.hairlineBorder, lineWidth: 0.8)
                    )
                }
                .buttonStyle(StudioPressScaleStyle())
            }
        }
    }
}

// MARK: - Command Palette Modal (U4: ↑/↓ Keyboard Selection + Enter Execute)

struct CommandPaletteSheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let onDismiss: () -> Void
    @State private var query = ""
    @State private var selectedIndex = 0

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }

    private struct CommandEntry: Identifiable {
        let id: String
        let title: String
        let category: String
        let symbol: String
        let shortcut: String?
        let run: () -> Void
    }

    private var entries: [CommandEntry] {
        var list: [CommandEntry] = [
            CommandEntry(id: "add-ai", title: "添加 AI 节点", category: "画布", symbol: "sparkles", shortcut: nil) {
                model.addCanvasNode(type: "ai")
            },
            CommandEntry(id: "add-io", title: "添加 IO 节点", category: "画布", symbol: "tray.and.arrow.down", shortcut: nil) {
                model.addCanvasNode(type: "io")
            },
            CommandEntry(id: "add-group", title: "新建节点组", category: "画布", symbol: "rectangle.3.group", shortcut: "⌥G") {
                model.addCanvasNode(type: "group")
            },
            CommandEntry(id: "run", title: "运行当前工作流", category: "执行", symbol: "play.fill", shortcut: "⌃⇧⏎") {
                model.runWorkflow()
            },
            CommandEntry(id: "arrange-flow", title: "整理布局（标准流程）", category: "排版", symbol: "arrow.right.to.line.compact", shortcut: nil) {
                model.autoArrangeCanvas(mode: .flow)
            },
            CommandEntry(id: "arrange-compact", title: "整理布局（紧凑流程）", category: "排版", symbol: "rectangle.compress.vertical", shortcut: nil) {
                model.autoArrangeCanvas(mode: .compact)
            },
            CommandEntry(id: "arrange-grid", title: "整理布局（规整网格）", category: "排版", symbol: "square.grid.2x2", shortcut: nil) {
                model.autoArrangeCanvas(mode: .grid)
            },
            CommandEntry(id: "fit", title: "适配画布内容", category: "视图", symbol: "arrow.up.left.and.arrow.down.right", shortcut: "⌘0") {
                model.triggerCanvasCommand(.fitToContent)
            },
            CommandEntry(id: "library", title: "打开工作流库与 10 套精选模板", category: "项目", symbol: "square.stack.3d.up", shortcut: "⇧⌘L") {
                model.showingWorkflowLibrary = true
            },
            CommandEntry(id: "new-tab", title: "新建工作流标签页", category: "项目", symbol: "plus.square", shortcut: "⌘N") {
                model.openNewBlankTab()
            },
            CommandEntry(id: "save", title: "保存当前项目", category: "项目", symbol: "square.and.arrow.down", shortcut: "⌘S") {
                model.saveManagedProject()
            },
            CommandEntry(id: "export", title: "导出工作流（JSON / 便携 ZIP）", category: "项目", symbol: "square.and.arrow.up", shortcut: nil) {
                model.showingExportModal = true
            },
            CommandEntry(id: "settings", title: "打开工作室设置中心", category: "设置", symbol: "gearshape", shortcut: "⌘,") {
                model.showingModelSettings = true
            },
            CommandEntry(id: "results", title: model.resultsDrawerVisible ? "收起结果抽屉" : "展开结果抽屉", category: "视图", symbol: "sidebar.right", shortcut: "⌘P") {
                model.toggleResultsDrawer()
            },
            CommandEntry(id: "theme", title: "切换外观（当前：\(model.themeMode.title)）", category: "外观", symbol: model.themeMode.symbol, shortcut: "⇧⌘T") {
                model.themeMode = model.themeMode.next
            },
            CommandEntry(id: "edge-style", title: "切换连线风格（当前：\(model.edgeStyle.title)）", category: "画布", symbol: "point.topleft.down.to.point.bottomright.curvepath", shortcut: nil) {
                model.edgeStyle = model.edgeStyle == .bezier ? .smoothstep : .bezier
            },
            CommandEntry(id: "shortcuts", title: "打开快捷键与手势速查", category: "帮助", symbol: "keyboard", shortcut: "?") {
                model.showingShortcutHelp = true
            },
        ]

        if let sel = model.selectedNode, sel.normalizedType != "group" {
            list.insert(CommandEntry(
                id: "open-node-workspace",
                title: "打开当前节点大窗工作区（\(sel.label)）",
                category: "节点",
                symbol: "arrow.up.left.and.arrow.down.right",
                shortcut: "双击节点"
            ) {
                model.openNodeFullscreenWorkspace(for: sel.id)
            }, at: 0)
        }

        for node in model.preview?.document.nodes ?? [] {
            list.append(CommandEntry(
                id: "node-\(node.id)",
                title: "定位节点：\(node.label)",
                category: StudioPalette.modalityTag(for: node),
                symbol: StudioPalette.modalitySymbol(for: node),
                shortcut: nil
            ) {
                model.locateNode(node.id)
            })
        }

        for tpl in StarterWorkflowCatalog.all {
            list.append(CommandEntry(
                id: "tpl-\(tpl.id)",
                title: "模板：\(tpl.name)",
                category: tpl.role,
                symbol: "sparkles.rectangle.stack",
                shortcut: nil
            ) {
                model.openStarterTemplate(tpl)
            })
        }
        return list
    }

    private var filtered: [CommandEntry] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return Array(entries.prefix(18)) }
        return entries.filter {
            $0.title.localizedCaseInsensitiveContains(q) || $0.category.localizedCaseInsensitiveContains(q)
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass")
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(palette.accent)
                TextField("输入命令、节点名或模板名称（↑/↓ 选择，⏎ 执行）…", text: $query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 15))
                    .onSubmit { executeSelected() }
                StudioIconButton(symbol: "xmark", help: "关闭", isDark: model.isDarkAppearance, size: 26, iconSize: 11, action: onDismiss)
                    .keyboardShortcut(.cancelAction)
            }
            .padding(14)

            Divider()

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 4) {
                        if filtered.isEmpty {
                            Text("未找到匹配的命令、节点或模板")
                                .font(.callout)
                                .foregroundStyle(.secondary)
                                .padding(.vertical, 36)
                        } else {
                            ForEach(Array(filtered.enumerated()), id: \.element.id) { idx, item in
                                let isActive = idx == min(selectedIndex, max(0, filtered.count - 1))
                                Button {
                                    onDismiss()
                                    DispatchQueue.main.async { item.run() }
                                } label: {
                                    HStack(spacing: 10) {
                                        Image(systemName: item.symbol)
                                            .frame(width: 22)
                                            .foregroundStyle(isActive ? palette.accent : .secondary)
                                        Text(item.title)
                                            .font(.callout.weight(isActive ? .semibold : .regular))
                                            .foregroundStyle(.primary)
                                        Spacer()
                                        Text(item.category)
                                            .font(.caption2)
                                            .foregroundStyle(isActive ? palette.accent : .secondary)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(isActive ? palette.accent.opacity(0.14) : Color.secondary.opacity(0.10))
                                            .clipShape(Capsule())
                                        if let sc = item.shortcut {
                                            Text(sc)
                                                .font(.caption2.monospaced().weight(.semibold))
                                                .foregroundStyle(.secondary)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 2)
                                                .background(Color.secondary.opacity(0.14))
                                                .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                                        }
                                    }
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 8)
                                    .background(isActive ? palette.accent.opacity(0.13) : Color.clear)
                                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                                            .strokeBorder(isActive ? palette.accent.opacity(0.32) : Color.clear, lineWidth: 0.8)
                                    )
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .id(item.id)
                                .onHover { over in if over { selectedIndex = idx } }
                            }
                        }
                    }
                    .padding(10)
                }
                .onChange(of: selectedIndex) { _, newIdx in
                    if filtered.indices.contains(newIdx) {
                        proxy.scrollTo(filtered[newIdx].id, anchor: .center)
                    }
                }
            }
        }
        .frame(width: 600, height: 440)
        .onChange(of: query) { _, _ in selectedIndex = 0 }
        .onKeyPress(.downArrow) {
            if !filtered.isEmpty { selectedIndex = (selectedIndex + 1) % filtered.count }
            return .handled
        }
        .onKeyPress(.upArrow) {
            if !filtered.isEmpty { selectedIndex = (selectedIndex - 1 + filtered.count) % filtered.count }
            return .handled
        }
    }

    private func executeSelected() {
        guard !filtered.isEmpty else { return }
        let target = filtered[min(max(0, selectedIndex), filtered.count - 1)]
        onDismiss()
        DispatchQueue.main.async { target.run() }
    }
}

// MARK: - Categorized Shortcut Cheat Sheet Modal

struct ShortcutHelpSheet: View {
    let onDismiss: () -> Void
    @Environment(\.colorScheme) private var colorScheme

    private var isDark: Bool { colorScheme == .dark }

    private let sections: [(title: String, items: [(String, String)])] = [
        ("画布与节点编辑", [
            ("添加节点", "双击空白画布 / 正反向拖线至空白"),
            ("割断 / 断开连线", "⌥ + 拖动划过连线 / ⌥ + 点击连线"),
            ("原地重命名节点", "双击节点顶栏标题"),
            ("拖入本地素材", "从访达直接拖入画布或节点"),
            ("分组所选节点", "⌥G"),
            ("复制 / 粘贴节点", "⌃C / ⌃V"),
            ("锁定 / 解锁所选节点", "⌘L"),
            ("删除所选节点或连线", "Delete"),
            ("撤销 / 重做", "⌘Z / ⇧⌘Z"),
        ]),
        ("执行与节点大窗", [
            ("运行工作流", "⌃⇧⏎"),
            ("打开图像工作室 / 绘制草图", "⇧⌘E"),
            ("打开大图预览 / 全屏文本", "双击节点卡片主体"),
            ("展开 / 收起结果抽屉", "⌘P"),
            ("文本大窗查找", "⌘F"),
        ]),
        ("视图与项目管理", [
            ("命令面板（支持 ↑/↓）", "⌘K"),
            ("工作流库与精选模板", "⇧⌘L"),
            ("保存项目 / 另存副本", "⌘S / ⇧⌘S"),
            ("新建 / 打开工作流", "⌘N / ⌘O"),
            ("适配画布 / 重置 100%", "⌘0 / ⌥⌘0"),
            ("放大 / 缩小画布", "⌘+ / ⌘-"),
            ("工作室设置中心", "⌘,"),
            ("切换深浅 / 跟随系统外观", "⇧⌘T"),
        ]),
    ]

    var body: some View {
        VStack(spacing: 0) {
            StudioModalHeader(
                eyebrow: "Keyboard & Gestures",
                title: "快捷键与手势速查",
                description: "保留全部核心工作流快捷键，支持触控板双指平移与捏合缩放。",
                isDark: isDark,
                onClose: onDismiss
            )
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(sections, id: \.title) { sec in
                        StudioInsetCard(isDark: isDark) {
                            Text(sec.title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 16), GridItem(.flexible(), spacing: 16)], spacing: 8) {
                                ForEach(sec.items, id: \.0) { title, keys in
                                    HStack {
                                        Text(title).font(.callout)
                                        Spacer()
                                        Text(keys)
                                            .font(.caption2.monospaced().weight(.semibold))
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 3)
                                            .background(Color.secondary.opacity(0.14))
                                            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }
        }
        .frame(width: 680, height: 500)
    }
}
