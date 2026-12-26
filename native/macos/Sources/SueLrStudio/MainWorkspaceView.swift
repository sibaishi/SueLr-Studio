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
                        NodeInspectorPane(
                            node: node, embeddedURLs: Set(model.orderedAssets.map(\.url)),
                            canEdit: model.canEdit(node.id), rename: model.renameSelected
                        )
                            .frame(minWidth: 260, idealWidth: 300, maxWidth: 380)
                    }
                }
            }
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
                    .disabled(model.engineStatus == "连接中…")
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
                    LabeledContent("可执行检查", value: preview.canExecuteSafely ? "通过" : "已拦截")
                }

                if !model.orderedAssets.isEmpty {
                    Section("随包素材顺序（\(model.orderedAssets.count)）") {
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
    let node: WorkflowNode
    let embeddedURLs: Set<String>
    let canEdit: Bool
    let rename: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text(node.label).font(.title3.bold())
                    Spacer()
                    Button("重命名", action: rename).disabled(!canEdit)
                }
                Text("ID：\(node.id) · 类型：\(node.normalizedType)")
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)

                if let prompt = node.data["prompt"]?.stringValue, !prompt.isEmpty {
                    GroupBox("提示词") {
                        Text(prompt)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                }

                if !node.promptReferences.isEmpty {
                    GroupBox("提示词引用（\(node.promptReferences.count)）") {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(Array(node.promptReferences.enumerated()), id: \.offset) { idx, ref in
                                Text("#\(idx + 1) offset=\(ref.start) len=\(ref.length) slot=\(ref.slotId)")
                                    .font(.caption.monospaced())
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }

                if !node.attachments.isEmpty {
                    GroupBox("附件顺序（\(node.attachments.count)）") {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(Array(node.attachments.enumerated()), id: \.element.id) { idx, file in
                                HStack {
                                    Text("#\(idx + 1) \(file.name)")
                                        .font(.callout)
                                    Spacer()
                                    Text(embeddedURLs.contains(file.url) ? "已内嵌" : "缺失")
                                        .font(.caption)
                                        .foregroundStyle(embeddedURLs.contains(file.url) ? .green : .orange)
                                }
                            }
                        }
                    }
                }
            }
            .padding(14)
        }
    }
}
