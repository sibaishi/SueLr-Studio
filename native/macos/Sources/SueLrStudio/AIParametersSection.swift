import StudioCore
import SwiftUI

struct AIParametersSection: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    let canEdit: Bool

    var body: some View {
        let warnings = node.incompatibleAIParameters()
        VStack(alignment: .leading, spacing: 10) {
            Text("生成模式").font(.headline)
            Picker("生成模式", selection: Binding(
                get: { node.aiPrimaryMode },
                set: { model.switchAIMode(node.id, to: $0) }
            )) {
                ForEach(AIPrimaryMode.allCases, id: \.self) { mode in
                    Text(mode.title).tag(mode)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .disabled(!canEdit)
            .accessibilityLabel("选择 AI 生成模式")

            if !warnings.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Label("参数与当前模型不兼容", systemImage: "exclamationmark.triangle.fill")
                        .font(.caption.bold())
                        .foregroundStyle(.orange)
                    ForEach(warnings) { warning in
                        Text("• \(warning.message)")
                            .font(.caption)
                            .foregroundStyle(.orange)
                    }
                    Button("重置不兼容参数") {
                        model.resetIncompatibleAIParameters(node.id)
                    }
                    .font(.caption)
                    .disabled(!canEdit)
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.orange.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }

            switch node.aiRuntimeMode {
            case "chat":
                chatControls
            case "midjourney":
                midjourneyControls
            case "image":
                imageControls
            case "video":
                videoControls
            case "audio":
                audioControls
            default:
                chatControls
            }
        }
    }

    @ViewBuilder
    private var chatControls: some View {
        let preset = AITextPreset(rawValue: node.data["textPreset"]?.stringValue ?? "chat") ?? .chat
        let webSearch = node.data["enableWebSearch"]?.boolValue ?? false

        Picker("场景预设", selection: Binding(
            get: { preset },
            set: { model.updateAIParameters(node.id, patch: ["textPreset": .string($0.rawValue)]) }
        )) {
            ForEach(AITextPreset.allCases, id: \.self) { item in
                Text(item.title).tag(item)
            }
        }
        .disabled(!canEdit)

        Toggle("启用联网搜索", isOn: Binding(
            get: { webSearch },
            set: { model.updateAIParameters(node.id, patch: ["enableWebSearch": .bool($0)]) }
        ))
        .disabled(!canEdit)
    }

    @ViewBuilder
    private var imageControls: some View {
        let caps = node.imageCapabilities
        let ratio = node.data["ratio"]?.stringValue ?? "auto"
        let resolution = node.data["imageResolution"]?.stringValue ?? "auto"
        let format = node.data["output_format"]?.stringValue ?? "png"
        let count = max(1, min(8, node.data["n"]?.intValue ?? 1))

        Picker("画面比例", selection: Binding(
            get: { ImageModelCapabilities.ratios.contains(ratio) ? ratio : "auto" },
            set: { newVal in
                var patch: [String: JSONValue?] = ["ratio": .string(newVal)]
                if caps.isSeedream55 {
                    patch["width"] = .int(0)
                    patch["height"] = .int(0)
                }
                model.updateAIParameters(node.id, patch: patch)
            }
        )) {
            ForEach(ImageModelCapabilities.ratios, id: \.self) { item in
                Text(item == "auto" ? "自动" : item).tag(item)
            }
        }
        .disabled(!canEdit)

        Picker("分辨率档位", selection: Binding(
            get: { caps.resolutions.contains(resolution) ? resolution : (caps.resolutions.first ?? "auto") },
            set: { model.updateAIParameters(node.id, patch: ["imageResolution": .string($0)]) }
        )) {
            ForEach(caps.resolutions, id: \.self) { item in
                Text(item == "auto" ? "自动" : item.uppercased()).tag(item)
            }
        }
        .disabled(!canEdit)

        if !caps.isSeedream55 {
            Picker("输出格式", selection: Binding(
                get: { ImageModelCapabilities.formats.contains(format) ? format : "png" },
                set: { model.updateAIParameters(node.id, patch: ["output_format": .string($0)]) }
            )) {
                ForEach(ImageModelCapabilities.formats, id: \.self) { item in
                    Text(item.uppercased()).tag(item)
                }
            }
            .disabled(!canEdit)
        } else {
            Text("Seedream 5.5 保留上游格式，最多支持 10 张参考图。")
                .font(.caption).foregroundStyle(.secondary)
        }

        Stepper(
            "生成数量：\(count) 张",
            value: Binding(
                get: { count },
                set: { model.updateAIParameters(node.id, patch: ["n": .int(Int64($0))]) }
            ),
            in: 1...8
        )
        .disabled(!canEdit)
    }

    @ViewBuilder
    private var midjourneyControls: some View {
        let mjMode = node.data["mjMode"]?.stringValue ?? "fast"
        let mjAr = node.data["mjAr"]?.stringValue ?? "1:1"
        Picker("Midjourney 模式", selection: Binding(
            get: { ImageModelCapabilities.midjourneyModes.contains(mjMode) ? mjMode : "fast" },
            set: { model.updateAIParameters(node.id, patch: ["mjMode": .string($0)]) }
        )) {
            ForEach(ImageModelCapabilities.midjourneyModes, id: \.self) { item in
                Text(item.capitalized).tag(item)
            }
        }
        .disabled(!canEdit)

        Picker("画面比例 (--ar)", selection: Binding(
            get: { ImageModelCapabilities.midjourneyRatios.contains(mjAr) ? mjAr : "1:1" },
            set: { model.updateAIParameters(node.id, patch: ["mjAr": .string($0)]) }
        )) {
            ForEach(ImageModelCapabilities.midjourneyRatios, id: \.self) { item in
                Text(item).tag(item)
            }
        }
        .disabled(!canEdit)
    }

    @ViewBuilder
    private var videoControls: some View {
        let caps = node.videoCapabilities
        let rawDuration = node.data["duration"]?.intValue ?? (caps.durationValues.first ?? 5)
        let durationOptions: [Int] = (caps.allowAutoDuration ? [-1] : []) + caps.durationValues
        let ratio = node.data["ratio"]?.stringValue ?? "auto"
        let resolution = node.data["videoResolution"]?.stringValue ?? "auto"
        let firstLastFrame = node.data["firstLastFrame"]?.boolValue ?? false

        Picker("视频时长", selection: Binding(
            get: { durationOptions.contains(rawDuration) ? rawDuration : (durationOptions.first ?? 5) },
            set: { model.updateAIParameters(node.id, patch: ["duration": .int(Int64($0))]) }
        )) {
            ForEach(durationOptions, id: \.self) { sec in
                Text(sec == -1 ? "自动" : "\(sec) 秒").tag(sec)
            }
        }
        .disabled(!canEdit)

        Picker("画面比例", selection: Binding(
            get: { caps.ratios.contains(ratio) ? ratio : (caps.ratios.first ?? "auto") },
            set: { model.updateAIParameters(node.id, patch: ["ratio": .string($0)]) }
        )) {
            ForEach(caps.ratios, id: \.self) { item in
                Text(item == "auto" ? "自动" : item).tag(item)
            }
        }
        .disabled(!canEdit)

        if !caps.resolutions.isEmpty {
            Picker("视频分辨率", selection: Binding(
                get: { caps.resolutions.contains(resolution) ? resolution : (caps.resolutions.first ?? "auto") },
                set: { model.updateAIParameters(node.id, patch: ["videoResolution": .string($0)]) }
            )) {
                ForEach(caps.resolutions, id: \.self) { item in
                    Text(item == "auto" ? "自动" : item.uppercased()).tag(item)
                }
            }
            .disabled(!canEdit)
        }

        if caps.firstLastFrame {
            Toggle("启用首尾帧", isOn: Binding(
                get: { firstLastFrame },
                set: { model.updateAIParameters(node.id, patch: ["firstLastFrame": .bool($0)]) }
            ))
            .disabled(!canEdit)
        }

        if caps.watermark {
            let wmState = node.data["watermark"]?.boolValue.map { $0 ? "on" : "off" } ?? "default"
            Picker("水印", selection: Binding(
                get: { wmState },
                set: { val in
                    let mapped: JSONValue? = val == "default" ? nil : .bool(val == "on")
                    model.updateAIParameters(node.id, patch: ["watermark": mapped])
                }
            )) {
                Text("默认").tag("default")
                Text("开启").tag("on")
                Text("关闭").tag("off")
            }
            .disabled(!canEdit)
        }

        if caps.generateAudio {
            let audState = node.data["generateAudio"]?.boolValue.map { $0 ? "on" : "off" } ?? "default"
            Picker("生成原生音频", selection: Binding(
                get: { audState },
                set: { val in
                    let mapped: JSONValue? = val == "default" ? nil : .bool(val == "on")
                    model.updateAIParameters(node.id, patch: ["generateAudio": mapped])
                }
            )) {
                Text("默认").tag("default")
                Text("开启").tag("on")
                Text("关闭").tag("off")
            }
            .disabled(!canEdit)
        }
    }

    @ViewBuilder
    private var audioControls: some View {
        let voice = node.data["voice"]?.stringValue ?? "alloy"
        HStack {
            Text("音色标识").font(.callout)
            TextField("alloy", text: Binding(
                get: { voice },
                set: { model.updateAIParameters(node.id, patch: ["voice": .string($0)]) }
            ))
            .textFieldStyle(.roundedBorder)
            .disabled(!canEdit)
        }
    }
}
