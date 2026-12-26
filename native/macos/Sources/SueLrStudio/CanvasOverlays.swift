import AppKit
import StudioCore
import SwiftUI

// MARK: - Centered Node Picker Overlay (Double-Click Blank Canvas or Left-Dock "+")

struct NodePickerOverlay: View {
    @ObservedObject var model: WorkspaceViewModel
    let canvasPosition: WorkflowPosition

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        ZStack {
            Color.black.opacity(model.isDarkAppearance ? 0.28 : 0.14)
                .ignoresSafeArea()
                .onTapGesture {
                    model.nodePickerCanvasPosition = nil
                }

            FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 20) {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text("添加节点")
                            .font(.headline)
                        Spacer()
                        Button {
                            model.nodePickerCanvasPosition = nil
                        } label: {
                            Image(systemName: "xmark")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                        .keyboardShortcut(.cancelAction)
                        .accessibilityLabel("关闭添加节点面板")
                    }

                    HStack(alignment: .top, spacing: 14) {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("AI 生成")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                            pickerRow(title: "AI 对话", subtitle: "文本、分析与联网检索", symbol: "text.bubble", color: Color(red: 0.231, green: 0.510, blue: 0.965)) {
                                model.addCanvasNode(type: "ai", at: canvasPosition, label: "AI 对话", aiMode: .chat)
                            }
                            pickerRow(title: "AI 生图", subtitle: "文生图、多图参考编辑", symbol: "sparkles.rectangle.stack", color: Color(red: 0.545, green: 0.361, blue: 0.965)) {
                                model.addCanvasNode(type: "ai", at: canvasPosition, label: "AI 生图", aiMode: .image)
                            }
                            pickerRow(title: "AI 视频", subtitle: "图生视频、首尾帧运镜", symbol: "film", color: Color(red: 0.961, green: 0.620, blue: 0.043)) {
                                model.addCanvasNode(type: "ai", at: canvasPosition, label: "AI 视频", aiMode: .video)
                            }
                            pickerRow(title: "AI 音频", subtitle: "语音合成与配音", symbol: "waveform", color: Color(red: 0.063, green: 0.725, blue: 0.506)) {
                                model.addCanvasNode(type: "ai", at: canvasPosition, label: "AI 音频", aiMode: .audio)
                            }
                        }
                        .frame(width: 210)

                        Rectangle()
                            .fill(palette.hairlineBorder)
                            .frame(width: 1)

                        VStack(alignment: .leading, spacing: 6) {
                            Text("输入 / 输出 (IO)")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                            pickerRow(title: "图片输入", subtitle: "拖入、粘贴参考图并排序", symbol: "photo", color: Color(red: 0.545, green: 0.361, blue: 0.965)) {
                                model.addCanvasNode(type: "io", at: canvasPosition, label: "图片输入", ioKind: .image)
                            }
                            pickerRow(title: "文本输入", subtitle: "编写正文或导入文本文档", symbol: "doc.text", color: Color(red: 0.231, green: 0.510, blue: 0.965)) {
                                model.addCanvasNode(type: "io", at: canvasPosition, label: "文本输入", ioKind: .text)
                            }
                            pickerRow(title: "视频输入", subtitle: "作为参考视频接入下游", symbol: "film", color: Color(red: 0.961, green: 0.620, blue: 0.043)) {
                                model.addCanvasNode(type: "io", at: canvasPosition, label: "视频输入", ioKind: .video)
                            }
                            pickerRow(title: "音频输入", subtitle: "上传参考音轨或人声", symbol: "waveform", color: Color(red: 0.063, green: 0.725, blue: 0.506)) {
                                model.addCanvasNode(type: "io", at: canvasPosition, label: "音频输入", ioKind: .audio)
                            }
                            pickerRow(title: "输出展示", subtitle: "承接上游产物统一预览", symbol: "square.stack.3d.up", color: Color(red: 0.369, green: 0.361, blue: 0.902)) {
                                model.addCanvasNode(type: "io", at: canvasPosition, label: "输出节点")
                            }
                        }
                        .frame(width: 210)
                    }
                }
                .padding(18)
            }
            .fixedSize()
        }
    }

    private func pickerRow(title: String, subtitle: String, symbol: String, color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: symbol)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(color)
                    .frame(width: 30, height: 30)
                    .background(color.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.callout.weight(.medium)).foregroundStyle(.primary)
                    Text(subtitle).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(Color.secondary.opacity(0.06))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Floating Node Action Bar (Anchored Directly Above Selected Node)

struct SelectedNodeActionBar: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode

    var body: some View {
        let locked = node.data["locked"]?.boolValue == true
        let canEdit = model.canEdit(node.id)
        let accent = StudioPalette.modalityColor(for: node)

        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 4) {
                actionBtn(symbol: locked ? "lock.fill" : "lock.open", help: locked ? "解锁节点 ⌘L" : "锁定节点 ⌘L", tint: locked ? StudioPalette(isDark: model.isDarkAppearance).warning : .primary) {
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
                actionBtn(symbol: "trash", help: "删除节点", tint: StudioPalette(isDark: model.isDarkAppearance).danger, disabled: !canEdit) {
                    model.deleteSelection()
                }
                if node.normalizedType != "group" {
                    Rectangle()
                        .fill(StudioPalette(isDark: model.isDarkAppearance).hairlineBorder)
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
                .frame(width: 26, height: 24)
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
                    // Current workflow issues / asset relink if any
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
