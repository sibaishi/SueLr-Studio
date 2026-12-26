import AppKit
import StudioCore
import SwiftUI

struct MainWorkspaceView: View {
    @ObservedObject var model: WorkspaceViewModel

    var body: some View {
        NavigationSplitView {
            ImportSummarySidebar(model: model)
                .navigationSplitViewColumnWidth(min: 280, ideal: 310, max: 380)
        } detail: {
            VStack(spacing: 0) {
                topToolbar
                Divider()
                HSplitView {
                    WorkflowCanvasView(
                        draftID: model.draft?.id,
                        preview: model.preview,
                        thumbnails: model.thumbnails,
                        selectedNodeId: model.selectedNodeId,
                        isDark: model.isDarkAppearance,
                        canMove: model.canEdit,
                        onMove: model.move,
                        onSelectNode: { nodeId in
                            model.selectedNodeId = nodeId
                        }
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
    }

    private var topToolbar: some View {
        HStack(spacing: 12) {
            Button(action: model.openImportPanel) {
                Label("打开", systemImage: "doc.badge.plus")
            }
            .accessibilityLabel("打开工作流 JSON 或 ZIP 副本")
            .disabled(model.busy)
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

            Button("模型设置", systemImage: "slider.horizontal.3") { model.showingModelSettings = true }
                .disabled(model.busy).help("模型设置 ⌘,")
            Button(model.saving ? "保存中…" : "另存副本", action: model.saveCopy)
                .disabled(!model.canSave)
                .help("另存副本 ⇧⌘S")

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

    private var references: [ReferenceImage] {
        (try? model.preview?.document.referenceImages(for: node)) ?? []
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
                    Button("重命名", action: model.renameSelected).disabled(!canEdit)
                }
                Text("ID：\(node.id) · 类型：\(node.normalizedType)")
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)

                if node.normalizedType == "ai" {
                    Divider()
                    NodeModelPicker(model: model, node: node)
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
                                thumbnail(ref.file)
                                Text(node.imageToken(index)).monospaced().font(.caption)
                                Text(ref.file.name).lineLimit(1).truncationMode(.middle)
                            }
                        }
                    } else if !node.promptReferences.isEmpty {
                        Text("无法解析当前参考图，请检查上游输入。").foregroundStyle(.orange)
                    }
                }

                if !files.isEmpty {
                    Divider()
                    Text("附件顺序（\(files.count)）").font(.headline)
                    ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                        HStack(spacing: 6) {
                            thumbnail(file)
                            VStack(alignment: .leading, spacing: 3) {
                                Text("\(index + 1) · \(file.name)").lineLimit(1).truncationMode(.middle)
                                if embedded.contains(file.url) {
                                    Text("已内嵌").font(.caption).foregroundStyle(.secondary)
                                } else {
                                    Text("未随包提供").font(.caption).foregroundStyle(.orange)
                                }
                            }
                            Spacer()
                            if node.normalizedType == "io" && files.count > 1 {
                                shift(index, by: -1).disabled(!canEdit || index == 0)
                                shift(index, by: 1).disabled(!canEdit || index == files.count - 1)
                            }
                        }
                    }
                    if files.count > 1 {
                        Text("调整图片顺序后，关联提示词中的编号会随之更新。")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .padding(14)
        }
        .sheet(isPresented: $model.editingPrompt) {
            PromptEditor(model: model, node: node, references: references)
                .interactiveDismissDisabled()
        }
    }

    @ViewBuilder private func thumbnail(_ file: WorkflowFileAttachment) -> some View {
        if let image = model.thumbnails[file.url] {
            Image(nsImage: image).resizable().scaledToFill()
                .frame(width: 36, height: 36).clipShape(RoundedRectangle(cornerRadius: 6))
        } else {
            Image(systemName: "photo").frame(width: 36, height: 36).foregroundStyle(.secondary)
        }
    }

    private func shift(_ index: Int, by delta: Int) -> some View {
        let title = delta < 0 ? "上移" : "下移"
        return Button(title, systemImage: delta < 0 ? "chevron.up" : "chevron.down") {
            model.reorderImages(node.id, from: index, to: index + delta)
        }
        .labelStyle(.iconOnly).help(title).accessibilityLabel("\(title)第 \(index + 1) 张图片")
    }
}
