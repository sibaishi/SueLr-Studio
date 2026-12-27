import AppKit
import StudioCore
import SwiftUI

struct ResultsInspectorSection: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        let versions = model.results.versions(for: node.id)
        let active = model.results.activeVersion(for: node.id)
        let progressText = model.nodeProgressMessages[node.id]
        let streamText = model.nodeStreamingText[node.id]
        let failure = model.nodeFailures[node.id]

        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("执行与结果").font(.headline)
                Spacer()
                StudioActionButton(title: "运行至此", symbol: "play.fill", isDark: model.isDarkAppearance,
                                   variant: .primary, height: 24, disabled: !model.canRun(targetNodeId: node.id)) {
                    model.runWorkflow(targetNodeId: node.id)
                }
                .accessibilityLabel("运行至此节点")
            }

            if let progressText, !progressText.isEmpty {
                HStack(spacing: 6) {
                    if model.nodeRunStates[node.id] == "running" {
                        ProgressView().controlSize(.small)
                    }
                    Text(progressText).font(.caption).foregroundStyle(.secondary)
                }
            }

            if let streamText, !streamText.isEmpty, model.nodeRunStates[node.id] == "running" {
                ScrollView {
                    Text(streamText)
                        .font(.caption)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                        .padding(8)
                }
                .frame(maxHeight: 110)
                .background(Color.secondary.opacity(0.08))
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            if let failure {
                VStack(alignment: .leading, spacing: 6) {
                    Label("节点执行失败", systemImage: "xmark.octagon.fill")
                        .font(.caption.bold())
                        .foregroundStyle(palette.danger)
                    Text(failure.message)
                        .font(.caption)
                        .foregroundStyle(palette.danger)
                        .textSelection(.enabled)
                    Button("手动重试此节点", systemImage: "arrow.clockwise") {
                        model.runWorkflow(targetNodeId: node.id)
                    }
                    .controlSize(.small)
                    .disabled(!model.canRun(targetNodeId: node.id))
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.danger.opacity(0.10))
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            if !versions.isEmpty {
                HStack(spacing: 6) {
                    Text("版本（\(versions.count)）").font(.subheadline.weight(.semibold))
                    Spacer()
                    Picker("历史版本", selection: Binding(
                        get: { active?.id ?? versions[0].id },
                        set: { model.selectResultVersion($0, for: node.id) }
                    )) {
                        ForEach(Array(versions.enumerated()), id: \.element.id) { idx, ver in
                            Text("v\(versions.count - idx) · \(formatTimestamp(ver.createdAt))").tag(ver.id)
                        }
                    }
                    .labelsHidden()
                    .frame(maxWidth: 145)
                    .accessibilityLabel("选择历史生成版本")

                    Button {
                        model.openResultComparison(for: node.id, initialVersionId: active?.id)
                    } label: {
                        Label(versions.count >= 2 ? "对比" : "大图", systemImage: versions.count >= 2 ? "square.split.2x1" : "arrow.up.left.and.arrow.down.right")
                    }
                    .controlSize(.small)
                    .help(versions.count >= 2 ? "打开多版本并排/滑动对比预览" : "打开大图预览与参数抽屉")
                    .accessibilityLabel(versions.count >= 2 ? "打开多版本对比预览" : "打开大图预览")

                    if let active {
                        Menu {
                            Button("删除当前版本", role: .destructive) {
                                model.deleteResultVersion(active.id, for: node.id)
                            }
                            if versions.count > 1 {
                                Button("仅保留当前版本（清除其他 \(versions.count - 1) 版）", role: .destructive) {
                                    model.clearOtherResultVersions(keeping: active.id, for: node.id)
                                }
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                                .font(.callout)
                                .foregroundStyle(.secondary)
                        }
                        .menuStyle(.borderlessButton)
                        .menuIndicator(.hidden)
                        .help("版本管理")
                        .accessibilityLabel("版本管理菜单")
                    }
                }

                if let active {
                    ForEach(Array(active.items.enumerated()), id: \.element.id) { index, item in
                        resultItemCard(version: active, index: index, item: item)
                    }

                    if !active.parameters.isEmpty {
                        DisclosureGroup("本次生成参数（\(active.parameters.count)）") {
                            VStack(alignment: .leading, spacing: 6) {
                                ForEach(active.parameters.keys.sorted(), id: \.self) { key in
                                    if let val = active.parameters[key] {
                                        HStack(alignment: .top, spacing: 6) {
                                            Text(key + ":")
                                                .font(.caption.bold())
                                                .foregroundStyle(.secondary)
                                            Text(val)
                                                .font(.caption)
                                                .textSelection(.enabled)
                                        }
                                    }
                                }
                                if node.normalizedType == "ai" {
                                    Button("一键复用参数到当前节点", systemImage: "arrow.uturn.backward.circle") {
                                        model.reuseGenerationParameters(from: active)
                                    }
                                    .controlSize(.mini)
                                    .disabled(!model.canEdit(node.id))
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.top, 4)
                        }
                        .font(.caption)
                    }
                }
            } else if model.nodeRunStates[node.id] == nil {
                Text("尚未生成结果。连接本地引擎后点击「运行」或按 ⌃⇧⏎ 执行。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private func resultItemCard(version: GenerationResultVersion, index: Int, item: GeneratedOutputItem) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            switch item {
            case .text(_, let content):
                Text(content)
                    .font(.callout)
                    .lineLimit(6)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            case .image(_, let url):
                if let nsImage = model.outputThumbnails[url] {
                    Button {
                        model.openNodeFullscreenWorkspace(for: node.id, initialImageIndex: index)
                    } label: {
                        Image(nsImage: nsImage)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: .infinity, maxHeight: 170)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .help("点击打开大图工作室（AI 增强 / 切拼·提取 / 对比）")
                    .accessibilityLabel("在大图工作室查看生成图片第 \(index + 1) 张")
                } else {
                    Label(URL(string: url)?.lastPathComponent ?? url, systemImage: "photo")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            case .video(_, let url):
                Label(URL(string: url)?.lastPathComponent ?? url, systemImage: "film")
                    .font(.callout)
            case .audio(_, let url):
                Label(URL(string: url)?.lastPathComponent ?? url, systemImage: "waveform")
                    .font(.callout)
            }

            HStack(spacing: 8) {
                if node.normalizedType == "ai" && version.items.count > 1 {
                    let subset = node.selectedOutputIndices(totalCount: version.items.count)
                    let isIncluded = subset == nil || subset?.contains(index) == true
                    Button {
                        model.toggleSelectedOutputIndex(index, totalCount: version.items.count, for: node.id)
                    } label: {
                        Image(systemName: isIncluded ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(isIncluded ? palette.accent : .secondary)
                    }
                    .buttonStyle(.plain)
                    .help(isIncluded ? "当前下传给下游节点（点击取消）" : "当前跳过下传（点击勾选）")
                }

                Button(item.kind == .image ? "大图工作室" : (item.kind == .text ? "全屏阅读" : "预览"), systemImage: item.kind == .image ? "sparkles.rectangle.stack" : "eye") {
                    switch item {
                    case .image:
                        model.openNodeFullscreenWorkspace(for: node.id, initialImageIndex: index)
                    case .text(_, let content):
                        model.openTextWorkspace(for: node.id, fieldKind: .outputText(content), title: "\(version.nodeLabel) · 文本结果", readOnly: true)
                    case .video, .audio:
                        model.previewResultItem(item, title: "\(version.nodeLabel)-\(index + 1)")
                    }
                }
                .controlSize(.small)

                Button("保存", systemImage: "square.and.arrow.down") {
                    model.saveResultItemToDisk(item, suggestedTitle: "\(version.nodeLabel)-\(index + 1)")
                }
                .controlSize(.small)

                Button("用作输入", systemImage: "arrow.uturn.right.circle") {
                    model.reuseResultVersionAsInput(version: version, itemIndex: index)
                }
                .controlSize(.small)
                .disabled(model.busy)
            }
        }
        .padding(10)
        .background(Color.secondary.opacity(0.07))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(palette.hairlineBorder, lineWidth: 1)
        )
    }

    private func formatTimestamp(_ ms: Int64) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(ms) / 1000.0)
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        return formatter.string(from: date)
    }
}
