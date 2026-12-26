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
        model.nodePickerSourceNodeId != nil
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
                        Text(isWireConnection ? "连接到新节点" : "添加节点")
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
                    actionBtn(symbol: "rectangle.3.group.bubble.left", help: "解组", disabled: !canEdit) {
                        model.ungroupSelected()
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
                            .background(model.canRunWorkflow ? accent : Color.secondary.opacity(0.45))
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!model.canRunWorkflow)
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
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(disabled ? Color.secondary.opacity(0.4) : tint)
                .frame(width: 24, height: 24)
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .help(help)
        .accessibilityLabel(help)
    }
}

// MARK: - Slide-In Right Results Drawer (Hidden by Default, mirrors ResultsPanel)

struct ResultsDrawerView: View {
    @ObservedObject var model: WorkspaceViewModel

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 18) {
            VStack(spacing: 0) {
                HStack {
                    Label("结果与经过", systemImage: "sparkles.rectangle.stack")
                        .font(.headline)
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
                .padding(.vertical, 12)

                Divider()

                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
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
                        } else if model.selectedNode == nil && model.runPhase == .idle {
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
                    .padding(14)
                }
            }
        }
        .frame(width: 336)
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
            HStack(spacing: 8) {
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
                if !model.isRunning && (model.runPhase == .failed || model.runPhase == .uncertain || model.runPhase == .cancelled) {
                    Button("重试") { model.runWorkflow() }
                        .controlSize(.small)
                        .disabled(!model.canRunWorkflow)
                }
            }
        }
    }
}

// MARK: - Workflow Library Modal (mirrors WorkflowLibraryModal)

struct WorkflowLibrarySheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let onDismiss: () -> Void

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("工作流库")
                        .font(.title2.bold())
                    Text("管理本地独立项目、打开外部 JSON/ZIP 副本，或导出便携包给 Electron")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("新建空白流", systemImage: "plus") {
                    model.newBlankWorkflow()
                    onDismiss()
                }
                .buttonStyle(.borderedProminent)
                .tint(palette.accent)
                .disabled(model.busy)

                Button("导入 JSON / ZIP…", systemImage: "square.and.arrow.down") {
                    onDismiss()
                    DispatchQueue.main.async {
                        model.openImportPanel()
                    }
                }
                .disabled(model.busy)

                Button("关闭", action: onDismiss)
                    .keyboardShortcut(.cancelAction)
            }
            .padding(18)

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let preview = model.preview, !preview.issues.isEmpty {
                        InspectorCard(isDark: model.isDarkAppearance) {
                            Label("当前工作流诊断（\(preview.issues.count)）", systemImage: "exclamationmark.triangle.fill")
                                .font(.headline)
                                .foregroundStyle(palette.warning)
                            ForEach(preview.issues) { issue in
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(issue.location).font(.caption.bold())
                                        Text(issue.message).font(.caption).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if preview.unresolvedAssetReferences.contains(issue.location) {
                                        Button("重新关联素材…") {
                                            model.relinkMissingAsset(issue.location)
                                        }
                                        .controlSize(.small)
                                    }
                                }
                            }
                        }
                    }

                    if model.recentProjects.isEmpty {
                        ContentUnavailableView(
                            "暂无已保存的工作流",
                            systemImage: "square.stack.3d.up",
                            description: Text("在画布按 ⌘S 保存当前工作流，或点击右上角「导入 JSON / ZIP…」。")
                        )
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 60)
                    } else {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                            ForEach(model.recentProjects) { entry in
                                let isCurrent = entry.isManagedProject && entry.id == model.currentProjectId
                                Button {
                                    model.openRecentProject(entry)
                                    onDismiss()
                                } label: {
                                    VStack(alignment: .leading, spacing: 8) {
                                        HStack {
                                            Image(systemName: entry.isManagedProject ? "doc.richtext" : "archivebox")
                                                .foregroundStyle(isCurrent ? palette.accent : Color.secondary)
                                            Text(entry.name)
                                                .font(.headline)
                                                .lineLimit(1)
                                            Spacer()
                                            if isCurrent {
                                                StatusPillBadge(text: "当前", symbol: "checkmark", tint: palette.accent)
                                            }
                                        }
                                        HStack(spacing: 8) {
                                            Text(entry.isManagedProject ? "Mac 本地项目" : "外部文件副本")
                                                .font(.caption2)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 2)
                                                .background(Color.secondary.opacity(0.12))
                                                .clipShape(Capsule())
                                            Text("\(entry.nodeCount) 节点")
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                            if entry.outputCount > 0 {
                                                Text("\(entry.outputCount) 产物")
                                                    .font(.caption)
                                                    .foregroundStyle(palette.success)
                                            }
                                        }
                                    }
                                    .padding(14)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(palette.cardSurface)
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                                            .stroke(isCurrent ? palette.accent : palette.hairlineBorder, lineWidth: isCurrent ? 1.5 : 1)
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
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
                Button("另存副本…", action: {
                    onDismiss()
                    DispatchQueue.main.async { model.saveCopy() }
                })
                .disabled(!model.canSave)
                Button("跨端导出 ZIP 给 Electron…", action: {
                    onDismiss()
                    DispatchQueue.main.async { model.exportPortableZipForElectron() }
                })
                .disabled(!model.canSave)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
        }
        .frame(width: 720, height: 520)
    }
}

// MARK: - Shortcut Cheat Sheet Modal

struct ShortcutHelpSheet: View {
    let onDismiss: () -> Void

    private let items: [(String, String)] = [
        ("运行工作流", "⌃⇧⏎"),
        ("分组所选节点", "⌥G"),
        ("复制 / 粘贴节点", "⌃C / ⌃V"),
        ("删除所选节点或连线", "Delete"),
        ("撤销 / 重做", "⌘Z / ⇧⌘Z"),
        ("锁定 / 解锁所选节点", "⌘L"),
        ("保存本地项目 / 另存副本", "⌘S / ⇧⌘S"),
        ("新建 / 打开工作流", "⌘N / ⌘O"),
        ("打开工作流库", "⌘K"),
        ("展开 / 收起结果抽屉", "⌘P"),
        ("适配画布 / 重置 100%", "⌘0 / ⌥⌘0"),
        ("放大 / 缩小画布", "⌘+ / ⌘-"),
        ("模型与供应商设置", "⌘,"),
        ("切换深浅主题", "⇧⌘T"),
        ("添加节点", "双击空白画布 / 拖线至空白"),
        ("画布平移", "双指滑动 / 空格+拖动 / 中键"),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label("快捷键与手势速查", systemImage: "keyboard")
                    .font(.title3.bold())
                Spacer()
                Button("关闭", action: onDismiss)
                    .keyboardShortcut(.cancelAction)
            }
            Divider()
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 16), GridItem(.flexible(), spacing: 16)], spacing: 10) {
                ForEach(items, id: \.0) { title, keys in
                    HStack {
                        Text(title).font(.callout)
                        Spacer()
                        Text(keys)
                            .font(.caption.monospaced().weight(.semibold))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(Color.secondary.opacity(0.14))
                            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    }
                }
            }
        }
        .padding(20)
        .frame(width: 620)
    }
}
