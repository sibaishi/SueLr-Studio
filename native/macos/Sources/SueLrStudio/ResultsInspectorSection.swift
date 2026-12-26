import AppKit
import StudioCore
import SwiftUI

struct ResultsInspectorSection: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode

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
                Button("运行至此", systemImage: "play.fill") {
                    model.runWorkflow(targetNodeId: node.id)
                }
                .font(.caption)
                .disabled(!model.canRunWorkflow)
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
                        .padding(6)
                }
                .frame(maxHeight: 100)
                .background(Color.secondary.opacity(0.08))
                .clipShape(RoundedRectangle(cornerRadius: 6))
            }

            if let failure {
                VStack(alignment: .leading, spacing: 6) {
                    Label("节点执行失败", systemImage: "xmark.octagon.fill")
                        .font(.caption.bold())
                        .foregroundStyle(.red)
                    Text(failure.message)
                        .font(.caption)
                        .foregroundStyle(.red)
                        .textSelection(.enabled)
                    Button("手动重试此节点") {
                        model.runWorkflow(targetNodeId: node.id)
                    }
                    .font(.caption)
                    .disabled(!model.canRunWorkflow)
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.red.opacity(0.10))
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }

            if !versions.isEmpty {
                HStack {
                    Text("历史版本（\(versions.count)）").font(.subheadline.bold())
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
                    .frame(maxWidth: 160)
                }

                if let active {
                    ForEach(Array(active.items.enumerated()), id: \.element.id) { index, item in
                        resultItemCard(version: active, index: index, item: item)
                    }

                    if !active.parameters.isEmpty {
                        DisclosureGroup("本次生成参数（\(active.parameters.count)）") {
                            VStack(alignment: .leading, spacing: 4) {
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
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.top, 4)
                        }
                        .font(.caption)
                    }
                }
            } else if model.nodeRunStates[node.id] == nil {
                Text("尚未生成结果。连接本地引擎后点击「运行」或按 ⌃⇧⏎ 执行。").font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private func resultItemCard(version: GenerationResultVersion, index: Int, item: GeneratedOutputItem) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            switch item {
            case .text(_, let content):
                Text(content)
                    .font(.callout)
                    .lineLimit(6)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            case .image(_, let url):
                if let nsImage = model.outputThumbnails[url] {
                    Image(nsImage: nsImage)
                        .resizable()
                        .scaledToFit()
                        .frame(maxHeight: 160)
                        .clipShape(RoundedRectangle(cornerRadius: 6))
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
                Button("预览", systemImage: "eye") {
                    model.previewResultItem(item, title: "\(version.nodeLabel) #\(index + 1)")
                }
                .font(.caption)

                Button("保存到本地", systemImage: "square.and.arrow.down") {
                    model.saveResultItemToDisk(item, suggestedTitle: "\(version.nodeLabel)-\(index + 1)")
                }
                .font(.caption)

                Button("用作输入", systemImage: "arrow.uturn.right.circle") {
                    model.reuseResultVersionAsInput(version: version, itemIndex: index)
                }
                .font(.caption)
                .disabled(model.busy)
            }
        }
        .padding(8)
        .background(Color.secondary.opacity(0.08))
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private func formatTimestamp(_ ms: Int64) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(ms) / 1000.0)
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        return formatter.string(from: date)
    }
}
