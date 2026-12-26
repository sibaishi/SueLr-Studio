import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

/// Iconic SueLr Studio bottom-centered floating parameter & inline prompt dock.
/// Appears only when a node (or multi-selection) is active; deselecting the canvas cleanly hides it.
struct BottomNodeStylePanel: View {
    @ObservedObject var model: WorkspaceViewModel

    var body: some View {
        if let node = model.selectedNode {
            if node.normalizedType == "ai" {
                AiBottomStylePanel(model: model, node: node)
            } else if node.normalizedType == "io" {
                IoBottomStylePanel(model: model, node: node)
            } else if node.normalizedType == "group" {
                GroupBottomStylePanel(model: model, node: node)
            }
        } else if model.selectedNodeIds.count > 1 {
            MultiSelectionBottomBar(model: model)
        }
    }
}

// MARK: - AI Bottom Style Panel (mirrors AiStylePanel + WorkflowStylePanelShell)

private struct AiBottomStylePanel: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    @State private var promptDraft: String = ""
    @State private var insertTokenRequest: InsertTokenRequest?

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private var modalityColor: Color {
        StudioPalette.modalityColor(for: node)
    }

    private var references: [ReferenceImage] {
        (try? model.preview?.document.referenceImages(for: node)) ?? []
    }

    private var canEdit: Bool {
        model.canEdit(node.id)
    }

    var body: some View {
        let warnings = node.incompatibleAIParameters()
        let currentPrompt = node.data[node.promptField]?.stringValue ?? ""

        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 20) {
            VStack(alignment: .leading, spacing: 10) {
                // Top attachment & identity row
                HStack(spacing: 8) {
                    if !references.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(Array(references.enumerated()), id: \.element.id) { index, ref in
                                    let token = node.imageToken(index)
                                    Button {
                                        insertTokenRequest = InsertTokenRequest(token: token)
                                    } label: {
                                        HStack(spacing: 5) {
                                            if let img = model.thumbnails[ref.file.url] {
                                                Image(nsImage: img)
                                                    .resizable()
                                                    .scaledToFill()
                                                    .frame(width: 22, height: 22)
                                                    .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                                            }
                                            Text(token)
                                                .font(.caption2.monospaced().weight(.semibold))
                                                .foregroundStyle(modalityColor)
                                        }
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 3)
                                        .background(modalityColor.opacity(0.12))
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    }
                                    .buttonStyle(.plain)
                                    .help("点击在光标处插入 \(token)（\(ref.file.name)）")
                                    .accessibilityLabel("插入参考图引用 \(token)")
                                }
                            }
                        }
                        .frame(maxHeight: 30)
                    } else {
                        HStack(spacing: 6) {
                            Circle().fill(modalityColor).frame(width: 8, height: 8)
                            Text(node.label)
                                .font(.caption.weight(.semibold))
                                .lineLimit(1)
                            Text("· \(StudioPalette.modalityTag(for: node))")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                    }

                    Spacer(minLength: 6)

                    if !warnings.isEmpty {
                        Button {
                            model.resetIncompatibleAIParameters(node.id)
                        } label: {
                            Label("重置 \(warnings.count) 项不兼容参数", systemImage: "exclamationmark.triangle.fill")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.warning)
                        }
                        .buttonStyle(.plain)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(palette.warning.opacity(0.14))
                        .clipShape(Capsule())
                        .disabled(!canEdit)
                        .help(warnings.map(\.message).joined(separator: "\n"))
                    }

                    if !model.results.versions(for: node.id).isEmpty {
                        Button {
                            model.openResultComparison(for: node.id)
                        } label: {
                            Label("结果 (\(model.results.versions(for: node.id).count))", systemImage: "photo.stack")
                                .font(.caption2.weight(.medium))
                        }
                        .buttonStyle(.plain)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(Color.secondary.opacity(0.12))
                        .clipShape(Capsule())
                        .help("打开历史结果与并排对比")
                    }

                    Button {
                        model.editingPrompt = true
                    } label: {
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(width: 24, height: 24)
                    }
                    .buttonStyle(.plain)
                    .disabled(!canEdit)
                    .help("展开大窗提示词编辑器")
                    .accessibilityLabel("展开大窗提示词编辑器")
                }

                // Inline multi-line prompt composer (direct editing on canvas!)
                ZStack(alignment: .topLeading) {
                    if promptDraft.isEmpty {
                        Text(promptPlaceholder)
                            .font(.system(size: 13.5))
                            .foregroundStyle(.secondary.opacity(0.65))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .allowsHitTesting(false)
                    }
                    InlinePromptComposer(
                        text: $promptDraft,
                        editable: canEdit,
                        isDark: model.isDarkAppearance,
                        insertRequest: $insertTokenRequest,
                        onCommit: { newText in
                            model.updatePromptInline(node.id, text: newText)
                        }
                    )
                }
                .frame(minHeight: 68, maxHeight: 112)
                .background(model.isDarkAppearance ? Color.black.opacity(0.24) : Color.black.opacity(0.035))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(palette.hairlineBorder, lineWidth: 1)
                )

                // Compact bottom controls bar (Mode · Model · Capability Pills · Run)
                HStack(spacing: 8) {
                    modeSwitcherPill
                    modelSelectorPill

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            inlineCapabilityPills
                        }
                    }

                    Spacer(minLength: 4)

                    Button {
                        model.updatePromptInline(node.id, text: promptDraft)
                        model.runWorkflow(targetNodeId: node.id)
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "play.fill")
                                .font(.caption2)
                            Text("生成")
                                .font(.caption.weight(.semibold))
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(model.canRunWorkflow ? modalityColor : Color.secondary.opacity(0.45))
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(!model.canRunWorkflow)
                    .help("运行至此节点")
                    .accessibilityLabel("运行当前 AI 节点")
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
        }
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(modalityColor.opacity(0.28), lineWidth: 1)
        )
        .frame(maxWidth: 760)
        .onAppear {
            promptDraft = currentPrompt
        }
        .onChange(of: node.id) { _, _ in
            promptDraft = node.data[node.promptField]?.stringValue ?? ""
        }
        .onChange(of: currentPrompt) { _, newValue in
            if promptDraft != newValue {
                promptDraft = newValue
            }
        }
        .sheet(isPresented: $model.editingPrompt) {
            PromptEditor(model: model, node: node, references: references)
                .interactiveDismissDisabled()
        }
    }

    private var promptPlaceholder: String {
        switch node.aiPrimaryMode {
        case .chat: return "输入系统提示词，点击上方参考图插入引用…"
        case .image: return "输入图像提示词，点击上方参考图插入 @image1…"
        case .video: return "描述画面与运镜，点击上方参考图插入引用…"
        case .audio: return "输入要合成的语音文本…"
        }
    }

    private var modeSwitcherPill: some View {
        Menu {
            ForEach(AIPrimaryMode.allCases, id: \.self) { mode in
                Button {
                    model.switchAIMode(node.id, to: mode)
                } label: {
                    if mode == node.aiPrimaryMode {
                        Label(mode.title, systemImage: "checkmark")
                    } else {
                        Text(mode.title)
                    }
                }
            }
        } label: {
            HStack(spacing: 4) {
                Image(systemName: StudioPalette.modalitySymbol(for: node))
                    .font(.caption2.weight(.semibold))
                Text(node.aiPrimaryMode.title)
                    .font(.caption.weight(.semibold))
            }
            .foregroundStyle(modalityColor)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(modalityColor.opacity(0.14))
            .clipShape(Capsule())
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .disabled(!canEdit)
        .help("切换 AI 生成模式")
        .accessibilityLabel("当前模式 \(node.aiPrimaryMode.title)，点击切换")
    }

    private var modelSelectorPill: some View {
        let options = model.catalog.options(for: node)
        let selected = node.data["model"]?.stringValue ?? ""
        let current = options.first { $0.id == selected }
        let title = current?.label ?? (selected.isEmpty ? "选择模型" : selected)

        return Menu {
            if options.isEmpty {
                Button("前往模型设置启用模型…") {
                    model.showingModelSettings = true
                }
            } else {
                ForEach(options) { option in
                    Button {
                        model.chooseModel(option.id, for: node.id)
                    } label: {
                        if option.id == selected {
                            Label("\(option.label) · \(option.endpointLabel)", systemImage: "checkmark")
                        } else {
                            Text("\(option.label) · \(option.endpointLabel)")
                        }
                    }
                }
                Divider()
                Button("管理模型设置…") {
                    model.showingModelSettings = true
                }
            }
        } label: {
            HStack(spacing: 5) {
                Text(title)
                    .font(.caption.weight(.medium))
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: 165, alignment: .leading)
                Image(systemName: "chevron.down")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Color.secondary.opacity(0.12))
            .clipShape(Capsule())
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .disabled(!canEdit)
        .help(current.map { "\($0.label) · 接口：\($0.endpointLabel)" } ?? "选择已启用的项目模型")
        .accessibilityLabel("选择模型，当前 \(title)")
    }

    @ViewBuilder
    private var inlineCapabilityPills: some View {
        switch node.aiRuntimeMode {
        case "chat":
            let preset = AITextPreset(rawValue: node.data["textPreset"]?.stringValue ?? "chat") ?? .chat
            let webSearch = node.data["enableWebSearch"]?.boolValue ?? false
            compactMenuPill(title: preset.title) {
                ForEach(AITextPreset.allCases, id: \.self) { item in
                    Button(item.title) {
                        model.updateAIParameters(node.id, patch: ["textPreset": .string(item.rawValue)])
                    }
                }
            }
            compactTogglePill(title: "联网", symbol: "globe", active: webSearch) {
                model.updateAIParameters(node.id, patch: ["enableWebSearch": .bool(!webSearch)])
            }

        case "image":
            let caps = node.imageCapabilities
            let ratio = node.data["ratio"]?.stringValue ?? "auto"
            let resolution = node.data["imageResolution"]?.stringValue ?? "auto"
            let format = node.data["output_format"]?.stringValue ?? "png"
            let count = max(1, min(8, node.data["n"]?.intValue ?? 1))

            compactMenuPill(title: ratio == "auto" ? "比例: 自动" : ratio) {
                ForEach(ImageModelCapabilities.ratios, id: \.self) { item in
                    Button(item == "auto" ? "自动" : item) {
                        var patch: [String: JSONValue?] = ["ratio": .string(item)]
                        if caps.isSeedream55 {
                            patch["width"] = .int(0)
                            patch["height"] = .int(0)
                        }
                        model.updateAIParameters(node.id, patch: patch)
                    }
                }
            }
            compactMenuPill(title: resolution == "auto" ? "分辨率: 自动" : resolution.uppercased()) {
                ForEach(caps.resolutions, id: \.self) { item in
                    Button(item == "auto" ? "自动" : item.uppercased()) {
                        model.updateAIParameters(node.id, patch: ["imageResolution": .string(item)])
                    }
                }
            }
            if !caps.isSeedream55 {
                compactMenuPill(title: format.uppercased()) {
                    ForEach(ImageModelCapabilities.formats, id: \.self) { item in
                        Button(item.uppercased()) {
                            model.updateAIParameters(node.id, patch: ["output_format": .string(item)])
                        }
                    }
                }
            }
            compactMenuPill(title: "\(count)张") {
                ForEach(1...8, id: \.self) { n in
                    Button("\(n) 张") {
                        model.updateAIParameters(node.id, patch: ["n": .int(Int64(n))])
                    }
                }
            }

        case "midjourney":
            let mjMode = node.data["mjMode"]?.stringValue ?? "fast"
            let mjAr = node.data["mjAr"]?.stringValue ?? "1:1"
            compactMenuPill(title: mjMode.capitalized) {
                ForEach(ImageModelCapabilities.midjourneyModes, id: \.self) { item in
                    Button(item.capitalized) {
                        model.updateAIParameters(node.id, patch: ["mjMode": .string(item)])
                    }
                }
            }
            compactMenuPill(title: "--ar \(mjAr)") {
                ForEach(ImageModelCapabilities.midjourneyRatios, id: \.self) { item in
                    Button(item) {
                        model.updateAIParameters(node.id, patch: ["mjAr": .string(item)])
                    }
                }
            }

        case "video":
            let caps = node.videoCapabilities
            let rawDuration = node.data["duration"]?.intValue ?? (caps.durationValues.first ?? 5)
            let durationOptions: [Int] = (caps.allowAutoDuration ? [-1] : []) + caps.durationValues
            let ratio = node.data["ratio"]?.stringValue ?? "auto"
            let resolution = node.data["videoResolution"]?.stringValue ?? "auto"
            let firstLast = node.data["firstLastFrame"]?.boolValue ?? false

            compactMenuPill(title: rawDuration == -1 ? "时长: 自动" : "\(rawDuration)s") {
                ForEach(durationOptions, id: \.self) { sec in
                    Button(sec == -1 ? "自动" : "\(sec) 秒") {
                        model.updateAIParameters(node.id, patch: ["duration": .int(Int64(sec))])
                    }
                }
            }
            compactMenuPill(title: ratio == "auto" ? "比例: 自动" : ratio) {
                ForEach(caps.ratios, id: \.self) { item in
                    Button(item == "auto" ? "自动" : item) {
                        model.updateAIParameters(node.id, patch: ["ratio": .string(item)])
                    }
                }
            }
            if !caps.resolutions.isEmpty {
                compactMenuPill(title: resolution == "auto" ? "清晰度: 自动" : resolution.uppercased()) {
                    ForEach(caps.resolutions, id: \.self) { item in
                        Button(item == "auto" ? "自动" : item.uppercased()) {
                            model.updateAIParameters(node.id, patch: ["videoResolution": .string(item)])
                        }
                    }
                }
            }
            if caps.firstLastFrame {
                compactTogglePill(title: "首尾帧", symbol: "film.stack", active: firstLast) {
                    model.updateAIParameters(node.id, patch: ["firstLastFrame": .bool(!firstLast)])
                }
            }
            if caps.watermark {
                let wm = node.data["watermark"]?.boolValue
                let wmTitle = wm == true ? "水印: 开" : (wm == false ? "水印: 关" : "水印: 默认")
                compactMenuPill(title: wmTitle) {
                    Button("默认") { model.updateAIParameters(node.id, patch: ["watermark": nil]) }
                    Button("开启") { model.updateAIParameters(node.id, patch: ["watermark": .bool(true)]) }
                    Button("关闭") { model.updateAIParameters(node.id, patch: ["watermark": .bool(false)]) }
                }
            }
            if caps.generateAudio {
                let aud = node.data["generateAudio"]?.boolValue
                let audTitle = aud == true ? "音频: 开" : (aud == false ? "音频: 关" : "音频: 默认")
                compactMenuPill(title: audTitle) {
                    Button("默认") { model.updateAIParameters(node.id, patch: ["generateAudio": nil]) }
                    Button("开启") { model.updateAIParameters(node.id, patch: ["generateAudio": .bool(true)]) }
                    Button("关闭") { model.updateAIParameters(node.id, patch: ["generateAudio": .bool(false)]) }
                }
            }

        case "audio":
            let voice = node.data["voice"]?.stringValue ?? "alloy"
            HStack(spacing: 4) {
                Text("音色").font(.caption2).foregroundStyle(.secondary)
                TextField("alloy", text: Binding(
                    get: { voice },
                    set: { model.updateAIParameters(node.id, patch: ["voice": .string($0)]) }
                ))
                .textFieldStyle(.plain)
                .font(.caption)
                .frame(width: 74)
                .disabled(!canEdit)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(Color.secondary.opacity(0.12))
            .clipShape(Capsule())

        default:
            EmptyView()
        }
    }

    private func compactMenuPill<MenuContent: View>(
        title: String,
        @ViewBuilder content: () -> MenuContent
    ) -> some View {
        Menu {
            content()
        } label: {
            Text(title)
                .font(.caption)
                .foregroundStyle(.primary)
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(Color.secondary.opacity(0.11))
                .clipShape(Capsule())
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .disabled(!canEdit)
    }

    private func compactTogglePill(title: String, symbol: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: symbol)
                .font(.caption.weight(active ? .semibold : .regular))
                .foregroundStyle(active ? modalityColor : .primary)
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(active ? modalityColor.opacity(0.16) : Color.secondary.opacity(0.11))
                .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(!canEdit)
    }
}

// MARK: - IO Bottom Style Panel (mirrors IoStylePanel)

private struct IoBottomStylePanel: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    @State private var textDraft: String = ""
    @State private var isDropTargeted = false

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private var modalityColor: Color {
        StudioPalette.modalityColor(for: node)
    }

    private var isEditableIO: Bool {
        guard let doc = model.preview?.document else { return true }
        return !node.hasUpstreamInput(in: doc)
    }

    private var canEdit: Bool {
        model.canEdit(node.id)
    }

    var body: some View {
        let files = node.attachments
        let activeKind = node.ioKind ?? (files.isEmpty ? .text : .image)

        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 20) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Circle().fill(modalityColor).frame(width: 8, height: 8)
                    Text(node.label)
                        .font(.caption.weight(.semibold))
                        .lineLimit(1)

                    if isEditableIO {
                        Picker("IO 类型", selection: Binding(
                            get: { activeKind },
                            set: { model.switchIOKind(node.id, to: $0) }
                        )) {
                            ForEach(IONodeKind.allCases, id: \.self) { kind in
                                Text(kind.title).tag(kind)
                            }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .frame(maxWidth: 210)
                        .disabled(!canEdit)
                    } else {
                        Text("· 接收上游输出")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }

                    Spacer()

                    if isEditableIO && activeKind != .text {
                        Button("添加文件", systemImage: "plus") {
                            model.pickFilesForIO(node.id)
                        }
                        .controlSize(.small)
                        .disabled(!canEdit)

                        if activeKind == .image {
                            Button("粘贴图片", systemImage: "doc.on.clipboard") {
                                model.pasteImageIntoIO(node.id)
                            }
                            .controlSize(.small)
                            .disabled(!canEdit)
                        }
                    } else if isEditableIO && activeKind == .text {
                        Button("导入文本…") {
                            model.pickFilesForIO(node.id)
                        }
                        .controlSize(.small)
                        .disabled(!canEdit)
                    }
                }

                if isEditableIO {
                    if activeKind == .text {
                        TextEditor(text: $textDraft)
                            .font(.body)
                            .scrollContentBackground(.hidden)
                            .padding(8)
                            .frame(minHeight: 72, maxHeight: 112)
                            .background(model.isDarkAppearance ? Color.black.opacity(0.24) : Color.black.opacity(0.035))
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(isDropTargeted ? palette.accent : palette.hairlineBorder, lineWidth: isDropTargeted ? 1.5 : 1)
                            )
                            .disabled(!canEdit)
                            .onChange(of: textDraft) { _, newValue in
                                model.updateIOText(node.id, text: newValue)
                            }
                            .onDrop(of: [.fileURL], isTargeted: $isDropTargeted) { providers in
                                handleDrop(providers)
                            }
                    } else {
                        mediaStrip(files: files, activeKind: activeKind)
                    }
                } else {
                    downstreamOutputStrip(files: files)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
        }
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(modalityColor.opacity(0.28), lineWidth: 1)
        )
        .frame(maxWidth: 740)
        .onAppear { textDraft = node.ioText }
        .onChange(of: node.id) { _, _ in textDraft = node.ioText }
        .onChange(of: node.ioText) { _, newVal in
            if textDraft != newVal { textDraft = newVal }
        }
    }

    private func mediaStrip(files: [WorkflowFileAttachment], activeKind: IONodeKind) -> some View {
        Group {
            if files.isEmpty {
                HStack(spacing: 10) {
                    Image(systemName: activeKind == .image ? "photo.on.rectangle.angled" : (activeKind == .video ? "film" : "waveform"))
                        .font(.title3)
                        .foregroundStyle(.secondary)
                    Text("将\(activeKind.title)拖入此处，或点击右上角「添加文件」/「粘贴图片」")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 22)
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                            VStack(spacing: 4) {
                                ZStack(alignment: .topLeading) {
                                    Button {
                                        model.openPreview(for: file)
                                    } label: {
                                        if let img = model.thumbnails[file.url] {
                                            Image(nsImage: img)
                                                .resizable()
                                                .scaledToFill()
                                                .frame(width: 72, height: 54)
                                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                        } else {
                                            Image(systemName: activeKind == .video ? "film" : (activeKind == .audio ? "waveform" : "photo"))
                                                .frame(width: 72, height: 54)
                                                .background(Color.secondary.opacity(0.14))
                                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                        }
                                    }
                                    .buttonStyle(.plain)
                                    .help("预览 \(file.name)")

                                    Text("#\(index + 1)")
                                        .font(.system(size: 9, weight: .bold).monospaced())
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 5)
                                        .padding(.vertical, 1.5)
                                        .background(Color.black.opacity(0.68))
                                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                        .padding(4)
                                }

                                HStack(spacing: 4) {
                                    if files.count > 1 {
                                        Button {
                                            model.reorderImages(node.id, from: index, to: index - 1)
                                        } label: {
                                            Image(systemName: "chevron.left").font(.caption2)
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(!canEdit || index == 0)
                                        .help("前移")

                                        Button {
                                            model.reorderImages(node.id, from: index, to: index + 1)
                                        } label: {
                                            Image(systemName: "chevron.right").font(.caption2)
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(!canEdit || index == files.count - 1)
                                        .help("后移")
                                    }

                                    Button {
                                        model.replaceAttachmentForIO(node.id, at: index)
                                    } label: {
                                        Image(systemName: "arrow.triangle.2.circlepath").font(.caption2)
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(!canEdit)
                                    .help("替换素材")

                                    Button(role: .destructive) {
                                        model.removeAttachmentForIO(node.id, at: index)
                                    } label: {
                                        Image(systemName: "trash").font(.caption2)
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(!canEdit)
                                    .help("删除素材")
                                }
                            }
                            .padding(6)
                            .background(Color.secondary.opacity(0.08))
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                }
            }
        }
        .padding(8)
        .background(isDropTargeted ? palette.accent.opacity(0.14) : Color.secondary.opacity(0.05))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(isDropTargeted ? palette.accent : palette.hairlineBorder, lineWidth: isDropTargeted ? 1.5 : 1)
        )
        .onDrop(of: [.fileURL, .image], isTargeted: $isDropTargeted) { providers in
            handleDrop(providers)
        }
    }

    private func downstreamOutputStrip(files: [WorkflowFileAttachment]) -> some View {
        HStack(spacing: 10) {
            if !model.results.versions(for: node.id).isEmpty {
                Text("已接收 \(model.results.versions(for: node.id).count) 个版本生成结果")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
                Button("打开大图与对比预览") {
                    model.openResultComparison(for: node.id)
                }
                .controlSize(.small)
            } else if !node.ioText.isEmpty {
                Text(node.ioText)
                    .font(.caption)
                    .lineLimit(3)
                    .textSelection(.enabled)
            } else if !files.isEmpty {
                Text("已包含 \(files.count) 个文件")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                Text("运行工作流后，上游输出将自动汇总到此节点。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
        }
        .padding(.vertical, 6)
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
}

// MARK: - Group & Multi-Selection Compact Bottom Bars

private struct GroupBottomStylePanel: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode

    var body: some View {
        let locked = node.data["locked"]?.boolValue == true
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 12) {
                Label(node.label, systemImage: "rectangle.3.group")
                    .font(.caption.weight(.semibold))
                Button("重命名") { model.renameNode(node.id) }
                    .controlSize(.small)
                    .disabled(!model.canEdit(node.id))
                Button(locked ? "解锁" : "锁定") { model.toggleLockSelection() }
                    .controlSize(.small)
                Button("解组") { model.ungroupSelected() }
                    .controlSize(.small)
                    .disabled(!model.canEdit(node.id))
                Button("删除", role: .destructive) { model.deleteSelection() }
                    .controlSize(.small)
                    .disabled(!model.canEdit(node.id))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
    }
}

private struct MultiSelectionBottomBar: View {
    @ObservedObject var model: WorkspaceViewModel

    var body: some View {
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 10) {
                Text("已选中 \(model.selectedNodeIds.count) 个节点")
                    .font(.caption.weight(.semibold))
                Divider().frame(height: 14)
                Button("分组 (⌥G)", systemImage: "rectangle.3.group", action: model.groupSelection)
                    .controlSize(.small)
                    .disabled(model.busy)
                Button("锁定/解锁", systemImage: "lock", action: model.toggleLockSelection)
                    .controlSize(.small)
                    .disabled(model.busy)
                Button("复制", systemImage: "doc.on.doc", action: model.duplicateSelection)
                    .controlSize(.small)
                    .disabled(model.busy)
                Button("删除", systemImage: "trash", role: .destructive, action: model.deleteSelection)
                    .controlSize(.small)
                    .disabled(model.busy)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
    }
}

// MARK: - Inline NSTextView Composer with Cursor-Aware Reference Insertion

private struct InsertTokenRequest: Equatable {
    let id = UUID()
    let token: String
}

private struct InlinePromptComposer: NSViewRepresentable {
    @Binding var text: String
    let editable: Bool
    let isDark: Bool
    @Binding var insertRequest: InsertTokenRequest?
    let onCommit: (String) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSTextView.scrollableTextView()
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        if let tv = scroll.documentView as? NSTextView {
            tv.drawsBackground = false
            tv.isRichText = false
            tv.allowsUndo = true
            tv.isAutomaticQuoteSubstitutionEnabled = false
            tv.isAutomaticDashSubstitutionEnabled = false
            tv.textContainerInset = NSSize(width: 8, height: 8)
            tv.font = .systemFont(ofSize: 13.5)
            tv.delegate = context.coordinator
            tv.setAccessibilityLabel("节点提示词输入框")
            tv.string = text
            context.coordinator.textView = tv
        }
        return scroll
    }

    func updateNSView(_ nsView: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let tv = nsView.documentView as? NSTextView else { return }
        tv.isEditable = editable
        tv.textColor = isDark ? NSColor(white: 0.95, alpha: 1) : NSColor(white: 0.10, alpha: 1)
        if tv.string != text {
            tv.string = text
        }
        if let req = insertRequest, req.id != context.coordinator.lastInsertID {
            context.coordinator.lastInsertID = req.id
            tv.window?.makeFirstResponder(tv)
            let range = tv.selectedRange()
            let body = tv.string as NSString
            let left = range.location > 0 ? body.substring(to: range.location).last : nil
            let right = NSMaxRange(range) < body.length ? body.substring(from: NSMaxRange(range)).first : nil
            func needsSpace(_ ch: Character?) -> Bool {
                guard let ch, ch.isASCII else { return false }
                return ch.isLetter || ch.isNumber || ch == "_"
            }
            let prefix = needsSpace(left) || ".+-".contains(left ?? " ") ? " " : ""
            let suffix = needsSpace(right) ? " " : ""
            tv.insertText(prefix + req.token + suffix, replacementRange: range)
            let updated = tv.string
            DispatchQueue.main.async {
                self.text = updated
                self.insertRequest = nil
                self.onCommit(updated)
            }
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: InlinePromptComposer
        weak var textView: NSTextView?
        var lastInsertID: UUID?
        private var debounceWork: DispatchWorkItem?

        init(_ parent: InlinePromptComposer) {
            self.parent = parent
        }

        func textDidChange(_ notification: Notification) {
            guard let tv = textView else { return }
            let val = tv.string
            parent.text = val
            debounceWork?.cancel()
            let work = DispatchWorkItem { [weak self] in
                self?.parent.onCommit(val)
            }
            debounceWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: work)
        }

        func textDidEndEditing(_ notification: Notification) {
            debounceWork?.cancel()
            guard let tv = textView else { return }
            parent.onCommit(tv.string)
        }
    }
}
