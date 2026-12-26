import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

struct MainWorkspaceView: View {
    @ObservedObject var model: WorkspaceViewModel

    var body: some View {
        NavigationSplitView {
            ImportSummarySidebar(model: model)
                .navigationSplitViewColumnWidth(min: 280, ideal: 310, max: 380)
        } detail: {
            VStack(spacing: 0) {
                topToolbar
                if let recovered = model.recoverableDraft {
                    Divider()
                    recoveryBanner(recovered)
                }
                if model.runPhase != .idle || !model.nodeFailures.isEmpty {
                    Divider()
                    executionStatusBanner
                }
                Divider()
                HSplitView {
                    WorkflowCanvasView(
                        draftID: model.draft?.id,
                        preview: model.preview,
                        thumbnails: model.thumbnails,
                        selectedNodeIds: model.selectedNodeIds,
                        selectedEdgeId: model.selectedEdgeId,
                        nodeStates: model.nodeRunStates,
                        snapToGrid: model.snapToGrid,
                        isDark: model.isDarkAppearance,
                        canMove: model.canEdit,
                        onMoveNodes: model.moveNodes,
                        onSelectNodes: { ids in model.selectedNodeIds = ids },
                        onSelectEdge: { edgeId in model.selectedEdgeId = edgeId },
                        onConnect: model.connectNodes,
                        onDeleteSelection: model.deleteSelection,
                        onCopySelection: model.copySelection,
                        onPasteSelection: model.pasteSelection,
                        onGroupSelection: model.groupSelection
                    )
                    .accessibilityLabel("工作流画布")

                    if let node = model.selectedNode {
                        NodeInspectorPane(model: model, node: node)
                            .frame(minWidth: 260, idealWidth: 300, maxWidth: 380)
                    }
                }
            }
        }
        .sheet(isPresented: $model.showingModelSettings) {
            ModelSettingsView(model: model).interactiveDismissDisabled()
        }
        .sheet(item: $model.previewItem) { item in
            MediaPreviewSheet(item: item) {
                model.previewItem = nil
            }
        }
    }

    private var topToolbar: some View {
        HStack(spacing: 10) {
            Button(action: model.newBlankWorkflow) {
                Label("新建", systemImage: "plus.square")
            }
            .help("新建空白工作流 ⌘N")
            .disabled(model.busy)

            Button(action: model.openImportPanel) {
                Label("打开", systemImage: "doc.badge.plus")
            }
            .accessibilityLabel("打开工作流 JSON 或 ZIP 副本")
            .disabled(model.busy)

            Divider().frame(height: 18)

            Menu {
                Button("文本输入 (IO)") { model.addCanvasNode(type: "io", label: "文本输入", ioKind: .text) }
                Button("图片输入 (IO)") { model.addCanvasNode(type: "io", label: "图片输入", ioKind: .image) }
                Button("视频输入 (IO)") { model.addCanvasNode(type: "io", label: "视频输入", ioKind: .video) }
                Button("音频输入 (IO)") { model.addCanvasNode(type: "io", label: "音频输入", ioKind: .audio) }
                Divider()
                Button("AI 对话节点") { model.addCanvasNode(type: "ai", label: "AI 对话", aiMode: .chat) }
                Button("AI 生图节点") { model.addCanvasNode(type: "ai", label: "AI 生图", aiMode: .image) }
                Button("AI 视频节点") { model.addCanvasNode(type: "ai", label: "AI 视频", aiMode: .video) }
                Button("AI 音频节点") { model.addCanvasNode(type: "ai", label: "AI 音频", aiMode: .audio) }
                Divider()
                Button("输出节点 (IO)") { model.addCanvasNode(type: "io", label: "输出节点") }
            } label: {
                Label("添加节点", systemImage: "plus.circle")
            }
            .disabled(model.busy)

            Button("分组", systemImage: "rectangle.3.group") { model.groupSelection() }
                .labelStyle(.iconOnly)
                .disabled(model.busy || model.selectedNodeIds.isEmpty)
                .help("分组所选节点 ⌥G")

            Button("网格吸附", systemImage: model.snapToGrid ? "grid.circle.fill" : "grid.circle") {
                model.snapToGrid.toggle()
            }
            .labelStyle(.iconOnly)
            .help(model.snapToGrid ? "关闭网格吸附" : "开启网格吸附")

            Button("撤销", systemImage: "arrow.uturn.backward", action: model.undo)
                .labelStyle(.iconOnly).disabled(!model.canUndo).help("撤销 ⌘Z")
            Button("重做", systemImage: "arrow.uturn.forward", action: model.redo)
                .labelStyle(.iconOnly).disabled(!model.canRedo).help("重做 ⇧⌘Z")

            if let stage = model.loading {
                ProgressView().controlSize(.small)
                Text(stage).lineLimit(1)
                Button("取消", action: model.cancelImport)
            } else if let sourceFileName = model.sourceFileName {
                Text(sourceFileName + (model.draft?.isModified == true ? " · 已编辑" : ""))
                    .font(.headline)
                    .lineLimit(1)
            } else {
                Text("未加载样本")
                    .foregroundStyle(.secondary)
            }

            Spacer()

            if model.isRunning {
                Button("取消运行", systemImage: "stop.fill", role: .destructive) {
                    model.cancelWorkflowRun()
                }
                .help("取消当前执行")
            } else {
                Button("运行", systemImage: "play.fill") {
                    model.runWorkflow()
                }
                .disabled(!model.canRunWorkflow)
                .help("运行工作流 ⌃⇧⏎")
            }

            Button("保存项目", systemImage: "square.and.arrow.down", action: model.saveManagedProject)
                .disabled(!model.canSave)
                .help("保存项目 ⌘S")

            Button("模型设置", systemImage: "slider.horizontal.3") { model.showingModelSettings = true }
                .disabled(model.busy).help("模型设置 ⌘,")

            Menu {
                Button("另存副本…", action: model.saveCopy)
                Button("导出便携 ZIP 给 Electron…", action: model.exportPortableZipForElectron)
            } label: {
                Text(model.saving ? "保存中…" : "导出")
            }
            .disabled(!model.canSave)

            Button {
                model.isDarkAppearance.toggle()
            } label: {
                Image(systemName: model.isDarkAppearance ? "sun.max" : "moon")
            }
            .help("切换浅色 / 深色主题")
            .accessibilityLabel("切换浅色或深色主题")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    @ViewBuilder
    private func recoveryBanner(_ recovered: RecoveredDraftSnapshot) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "arrow.counterclockwise.circle.fill")
                .foregroundStyle(.orange)
            VStack(alignment: .leading, spacing: 2) {
                Text("检测到上次未恢复的自动草稿「\(recovered.metadata.name)」")
                    .font(.callout.bold())
                if let run = recovered.metadata.activeRun, !run.confirmedTerminal {
                    Text("包含未确认终态的任务（\(run.runId)），恢复后请先核对任务状态。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            Button("恢复草稿", action: model.restoreRecoveredDraft)
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
            Button("丢弃", role: .destructive, action: model.discardRecoveredDraft)
                .controlSize(.small)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color.orange.opacity(0.12))
    }

    @ViewBuilder
    private var executionStatusBanner: some View {
        HStack(spacing: 10) {
            if model.isRunning {
                ProgressView().controlSize(.small)
            } else if model.needsRunVerification {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
            } else if model.runPhase == .failed || !model.nodeFailures.isEmpty {
                Image(systemName: "xmark.octagon.fill").foregroundStyle(.red)
            } else if model.runPhase == .completed {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(model.runStatusMessage ?? "执行状态")
                    .font(.caption.bold())
                    .lineLimit(2)
                if let runId = model.activeRunId {
                    Text("任务标识：\(runId)")
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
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
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
        .background(Color.secondary.opacity(0.08))
    }
}

private struct ImportSummarySidebar: View {
    @ObservedObject var model: WorkspaceViewModel

    var body: some View {
        List {
            Section("数据隔离状态") {
                LabeledContent("本地引擎", value: model.engineStatus)
                Button("检查引擎连接") { Task { await model.connectEngine() } }
                    .disabled(model.checkingEngine)
                if let error = model.catalogError { Text(error).font(.caption).foregroundStyle(.orange) }
                LabeledContent("独立目录", value: MacNativeStorageLayout.nativeAppSupportDirectoryName)
                LabeledContent(
                    "原 Electron 库",
                    value: model.legacyLibrary.exists
                        ? "只读探测到 \(model.legacyLibrary.workflowFileCount) 个工作流"
                        : "未检测到"
                )
            }

            if let errorMessage = model.errorMessage {
                Section("操作失败") {
                    Text(errorMessage)
                        .foregroundStyle(.red)
                        .font(.callout)
                }
            }

            if !model.recentProjects.isEmpty {
                Section("最近项目（\(model.recentProjects.count)）") {
                    ForEach(model.recentProjects.prefix(8)) { entry in
                        Button {
                            model.openRecentProject(entry)
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(entry.name).font(.callout).lineLimit(1)
                                Text("\(entry.isManagedProject ? "本地项目" : "外部副本") · \(entry.nodeCount) 节点\(entry.outputCount > 0 ? " · \(entry.outputCount) 产物" : "")")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if let preview = model.preview {
                Section("工作流摘要") {
                    LabeledContent("名称", value: preview.document.name)
                    LabeledContent("节点数", value: "\(preview.nodeCount)")
                    LabeledContent("分组数", value: "\(preview.groupCount)")
                    LabeledContent("连线数", value: "\(preview.edgeCount)（投影 \(preview.projectedDirectEdges.count)）")
                    LabeledContent("导入检查", value: preview.canExecuteSafely ? "通过" : "已拦截")
                }

                if !model.orderedAssets.isEmpty {
                    Section("原包素材清单（\(model.orderedAssets.count)）") {
                        ForEach(Array(model.orderedAssets.enumerated()), id: \.element.id) { index, asset in
                            HStack(spacing: 8) {
                                Text("#\(index + 1)")
                                    .font(.caption.monospaced())
                                    .foregroundStyle(.secondary)
                                if let img = model.thumbnails[asset.url] {
                                    Image(nsImage: img)
                                        .resizable()
                                        .scaledToFill()
                                        .frame(width: 28, height: 28)
                                        .clipShape(RoundedRectangle(cornerRadius: 6))
                                }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(asset.fileName)
                                        .font(.callout)
                                        .lineLimit(1)
                                    Text(asset.mimeType)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }

                if !preview.issues.isEmpty {
                    Section("缺失项与不支持项（\(preview.issues.count)）") {
                        ForEach(preview.issues) { issue in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(issue.location)
                                    .font(.caption.bold())
                                    .foregroundStyle(issue.severity == .error ? .red : .orange)
                                Text(issue.message)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                if preview.unresolvedAssetReferences.contains(issue.location) {
                                    Button("重新关联素材…") {
                                        model.relinkMissingAsset(issue.location)
                                    }
                                    .font(.caption2)
                                    .disabled(model.busy)
                                }
                            }
                        }
                    }
                }
            }
        }
        .listStyle(.sidebar)
    }
}

private struct NodeInspectorPane: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    @State private var ioTextDraft: String = ""
    @State private var isDropTargeted = false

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
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text(node.label).font(.title3.bold())
                    Spacer()
                    Button(node.data["locked"]?.boolValue == true ? "解锁" : "锁定",
                           systemImage: node.data["locked"]?.boolValue == true ? "lock.fill" : "lock.open") {
                        model.toggleLockSelection()
                    }
                    .labelStyle(.iconOnly)
                    .help(node.data["locked"]?.boolValue == true ? "解锁节点" : "锁定节点")
                    if node.normalizedType == "group" {
                        Button("解组", action: model.ungroupSelected).disabled(!canEdit)
                    }
                    Button("重命名", action: model.renameSelected).disabled(!canEdit)
                    Button("删除", systemImage: "trash", role: .destructive, action: model.deleteSelection)
                        .labelStyle(.iconOnly)
                        .disabled(!canEdit)
                        .help("删除节点")
                }
                Text("ID：\(node.id) · 类型：\(node.normalizedType)")
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)

                if let doc = model.preview?.document {
                    let connectedEdges = doc.edges.filter { $0.source == node.id || $0.target == node.id }
                    if !connectedEdges.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("端口连线（\(connectedEdges.count)）").font(.caption.bold()).foregroundStyle(.secondary)
                            ForEach(connectedEdges) { edge in
                                HStack(spacing: 6) {
                                    let isOut = edge.source == node.id
                                    let peerId = isOut ? edge.target : edge.source
                                    let peerLabel = doc.nodes.first(where: { $0.id == peerId })?.label ?? peerId
                                    Text(isOut ? "→ \(peerLabel)" : "← \(peerLabel)")
                                        .font(.caption)
                                        .lineLimit(1)
                                    Spacer()
                                    Button("断开") {
                                        model.disconnectEdge(edge.id)
                                    }
                                    .font(.caption2)
                                    .disabled(!canEdit)
                                }
                            }
                        }
                    }
                }

                if node.normalizedType == "ai" {
                    Divider()
                    NodeModelPicker(model: model, node: node)
                    Divider()
                    AIParametersSection(model: model, node: node, canEdit: canEdit)
                    Divider()
                    HStack {
                        Text(node.promptField == "systemPrompt" ? "系统提示词" : "提示词").font(.headline)
                        Spacer()
                        Button("编辑") { model.editingPrompt = true }.disabled(!canEdit)
                    }
                    let prompt = node.data[node.promptField]?.stringValue ?? ""
                    Text(prompt.isEmpty ? "尚未填写" : prompt)
                        .foregroundStyle(prompt.isEmpty ? .secondary : .primary)
                        .textSelection(.enabled)
                    if !references.isEmpty {
                        Text("参考图").font(.headline)
                        ForEach(Array(references.enumerated()), id: \.element.id) { index, ref in
                            HStack {
                                Button {
                                    model.openPreview(for: ref.file)
                                } label: {
                                    thumbnail(ref.file)
                                }
                                .buttonStyle(.plain)
                                .help("预览 \(ref.file.name)")
                                Text(node.imageToken(index)).monospaced().font(.caption)
                                Text(ref.file.name).lineLimit(1).truncationMode(.middle)
                            }
                        }
                    } else if !node.promptReferences.isEmpty {
                        Text("无法解析当前参考图，请检查上游输入。").foregroundStyle(.orange)
                    }
                }

                if node.normalizedType == "io" {
                    ioSection(files: files, canEdit: canEdit, embedded: embedded)
                } else if !files.isEmpty {
                    Divider()
                    Text("附件列表（\(files.count)）").font(.headline)
                    ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                        HStack(spacing: 6) {
                            Button { model.openPreview(for: file) } label: { thumbnail(file) }.buttonStyle(.plain)
                            Text("\(index + 1) · \(file.name)").lineLimit(1).truncationMode(.middle)
                        }
                    }
                }
                if node.normalizedType != "group" {
                    Divider()
                    ResultsInspectorSection(model: model, node: node)
                }
            }
            .padding(14)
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

    @ViewBuilder
    private func ioSection(files: [WorkflowFileAttachment], canEdit: Bool, embedded: Set<String>) -> some View {
        Divider()
        let activeKind = node.ioKind ?? .image
        if isEditableIO {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("输入类型").font(.headline)
                    Spacer()
                }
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

                if (node.ioKind ?? (files.isEmpty ? .text : activeKind)) == .text {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("文本内容").font(.headline)
                            Spacer()
                            if !node.ioText.isEmpty {
                                Button("预览") {
                                    model.openTextPreview(title: node.label, text: node.ioText)
                                }
                                .font(.caption)
                            }
                            Button("应用") {
                                model.updateIOText(node.id, text: ioTextDraft)
                            }
                            .disabled(!canEdit || ioTextDraft == node.ioText)
                        }
                        TextEditor(text: $ioTextDraft)
                            .font(.body)
                            .frame(minHeight: 110)
                            .padding(4)
                            .background(Color(nsColor: .textBackgroundColor))
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(isDropTargeted ? Color.accentColor : Color.secondary.opacity(0.3)))
                            .disabled(!canEdit)
                            .onDrop(of: [.fileURL], isTargeted: $isDropTargeted) { providers in
                                handleDrop(providers)
                            }
                        HStack {
                            Button("导入文本文件…") { model.pickFilesForIO(node.id) }.disabled(!canEdit)
                            Spacer()
                            Text("\(ioTextDraft.count) 字").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                } else {
                    HStack(spacing: 8) {
                        Button("添加文件…", systemImage: "plus") {
                            model.pickFilesForIO(node.id)
                        }
                        .disabled(!canEdit)
                        if activeKind == .image || node.ioKind == nil {
                            Button("粘贴图片", systemImage: "doc.on.clipboard") {
                                model.pasteImageIntoIO(node.id)
                            }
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
                            Text("附件顺序（\(files.count)）").font(.headline)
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
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .padding(8)
                    .background(isDropTargeted ? Color.accentColor.opacity(0.12) : Color.secondary.opacity(0.06))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(isDropTargeted ? Color.accentColor : Color.clear, lineWidth: 1.5))
                    .onDrop(of: [.fileURL, .image], isTargeted: $isDropTargeted) { providers in
                        handleDrop(providers)
                    }
                }
            }
        } else {
            Text("该 IO 节点连接了上游输入，作为输出/中转展示。").font(.caption).foregroundStyle(.secondary)
            if !node.ioText.isEmpty {
                Text(node.ioText).textSelection(.enabled)
            }
            if !files.isEmpty {
                ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                    HStack(spacing: 6) {
                        Button { model.openPreview(for: file) } label: { thumbnail(file) }.buttonStyle(.plain)
                        Text("\(index + 1) · \(file.name)").lineLimit(1).truncationMode(.middle)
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
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text(isEmbedded ? "已内嵌" : "未随包提供")
                    .font(.caption2)
                    .foregroundStyle(isEmbedded ? Color.secondary : Color.orange)
            }
            Spacer()
            Button("预览", systemImage: "eye") {
                model.openPreview(for: file)
            }
            .labelStyle(.iconOnly)
            .help("预览")
            Button("替换", systemImage: "arrow.triangle.2.circlepath") {
                model.replaceAttachmentForIO(node.id, at: index)
            }
            .labelStyle(.iconOnly)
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
                .frame(width: 36, height: 36).clipShape(RoundedRectangle(cornerRadius: 6))
        } else {
            let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
            Image(systemName: mediaSymbol(for: kind))
                .frame(width: 36, height: 36)
                .foregroundStyle(.secondary)
                .background(Color.secondary.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 6))
        }
    }

    private func shift(_ index: Int, by delta: Int) -> some View {
        let title = delta < 0 ? "上移" : "下移"
        return Button(title, systemImage: delta < 0 ? "chevron.up" : "chevron.down") {
            model.reorderImages(node.id, from: index, to: index + delta)
        }
        .labelStyle(.iconOnly).help(title).accessibilityLabel("\(title)第 \(index + 1) 个素材")
    }
}
