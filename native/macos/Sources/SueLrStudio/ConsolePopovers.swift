import AppKit
import StudioCore
import SwiftUI

// MARK: - 1. 4-Column Visual Aspect Ratio Grid Popover (mirrors ParameterChoices showRatio)

struct RatioGridPopover: View {
    let ratios: [String]
    let selected: String
    let isDark: Bool
    let accent: Color
    let onSelect: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("画幅比例")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(62), spacing: 6), count: 4), spacing: 6) {
                ForEach(ratios, id: \.self) { ratio in
                    let isSelected = ratio == selected
                    Button {
                        onSelect(ratio)
                    } label: {
                        VStack(spacing: 5) {
                            ratioIcon(for: ratio, active: isSelected)
                                .frame(width: 24, height: 22)
                            Text(ratio == "auto" ? "自动" : ratio)
                                .font(.system(size: 11, weight: isSelected ? .semibold : .medium))
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .foregroundStyle(isSelected ? accent : .primary)
                        .background(isSelected ? accent.opacity(0.14) : Color.secondary.opacity(0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 9, style: .continuous)
                                .strokeBorder(isSelected ? accent.opacity(0.45) : Color.clear, lineWidth: 1)
                        )
                    }
                    .buttonStyle(StudioPressScaleStyle())
                }
            }
        }
        .padding(12)
    }

    @ViewBuilder
    private func ratioIcon(for ratio: String, active: Bool) -> some View {
        let parts = ratio.split(separator: ":").compactMap { Double($0) }
        if parts.count == 2, parts[0] > 0, parts[1] > 0 {
            let longest = max(parts[0], parts[1])
            let w = CGFloat(20.0 * parts[0] / longest)
            let h = CGFloat(20.0 * parts[1] / longest)
            RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                .strokeBorder(active ? accent : Color.secondary.opacity(0.85), lineWidth: 1.5)
                .background(
                    RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                        .fill(active ? accent.opacity(0.18) : Color.clear)
                )
                .frame(width: max(6, w), height: max(6, h))
        } else {
            Image(systemName: "slider.horizontal.3")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(active ? accent : .secondary)
        }
    }
}

// MARK: - 2. Grouped Provider Tree Model Selector Popover (mirrors ModelTreeSelector.tsx)

struct ModelTreePopover: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    let onDismiss: () -> Void
    @State private var search = ""

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }

    private struct ProviderGroup: Identifiable {
        let id: String
        let providerName: String
        let options: [ModelOption]
    }

    private var groups: [ProviderGroup] {
        let all = model.catalog.options(for: node)
        let q = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let filtered = q.isEmpty ? all : all.filter {
            $0.label.lowercased().contains(q)
                || $0.modelId.lowercased().contains(q)
                || $0.connection.lowercased().contains(q)
        }
        var grouped: [String: (name: String, items: [ModelOption])] = [:]
        var order: [String] = []
        for opt in filtered {
            let key = opt.connection
            if grouped[key] == nil {
                order.append(key)
                grouped[key] = (opt.connection, [])
            }
            grouped[key]?.items.append(opt)
        }
        return order.compactMap { cid in
            grouped[cid].map { ProviderGroup(id: cid, providerName: $0.name, options: $0.items) }
        }
    }

    var body: some View {
        let selected = node.data["model"]?.stringValue ?? ""
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary).font(.caption)
                TextField("搜索已启用的模型或供应商…", text: $search)
                    .textFieldStyle(.plain)
                    .font(.callout)
                if !search.isEmpty {
                    Button { search = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary).font(.caption)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 6)
            .background(Color.secondary.opacity(0.10))
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

            if groups.isEmpty {
                VStack(spacing: 8) {
                    Text(search.isEmpty ? "当前类型暂无已启用的项目模型" : "未找到匹配的模型")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    StudioActionButton(
                        title: "前往工作室设置导入模型",
                        symbol: "gearshape",
                        isDark: model.isDarkAppearance,
                        variant: .tinted
                    ) {
                        onDismiss()
                        model.showingModelSettings = true
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 20)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(groups) { group in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(group.providerName)
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 4)
                                ForEach(group.options) { opt in
                                    let isSelected = opt.id == selected
                                    Button {
                                        model.chooseModel(opt.id, for: node.id)
                                        onDismiss()
                                    } label: {
                                        HStack(spacing: 8) {
                                            Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                                                .font(.caption)
                                                .foregroundStyle(isSelected ? palette.accent : .secondary.opacity(0.5))
                                            VStack(alignment: .leading, spacing: 1) {
                                                Text(opt.label)
                                                    .font(.callout.weight(isSelected ? .semibold : .regular))
                                                    .foregroundStyle(.primary)
                                                    .lineLimit(1)
                                                Text(opt.endpointLabel)
                                                    .font(.caption2)
                                                    .foregroundStyle(.secondary)
                                                    .lineLimit(1)
                                            }
                                            Spacer()
                                        }
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 6)
                                        .background(isSelected ? palette.accent.opacity(0.12) : Color.secondary.opacity(0.05))
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }
                .frame(maxHeight: 280)
            }

            Divider()
            HStack {
                Text("共 \(model.catalog.options(for: node).count) 个可用模型")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                Spacer()
                StudioActionButton(
                    title: "管理模型设置…",
                    symbol: "gearshape",
                    isDark: model.isDarkAppearance,
                    variant: .ghost,
                    height: 24
                ) {
                    onDismiss()
                    model.showingModelSettings = true
                }
            }
        }
        .padding(12)
        .frame(width: 310)
    }
}

// MARK: - 3. Image Task Grid Popover + Interactive 3D Relight Dial (mirrors ImageTaskPopover + RelightControlWidget)

struct ImageTaskGridPopover: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    let onDismiss: () -> Void
    @State private var showAdvanced = true

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }
    private var accent: Color { StudioPalette.modalityColor(for: node) }

    var body: some View {
        let taskMode = node.data["imageTaskMode"]?.stringValue ?? "generate"
        let primaryTasks: [(id: String, label: String, symbol: String)] = [
            ("generate", "文生 / 图生图", "sparkles"),
            ("upscale", "高清放大", "arrow.up.left.and.arrow.down.right"),
            ("remove-bg", "智能抠图", "scissors"),
        ]
        let advancedTasks: [(id: String, label: String, symbol: String)] = [
            ("relight", "AI 重打光", "sun.max"),
            ("decompose", "拆分图层", "square.3.layers.3d"),
            ("multi-view", "多视角 / 三视图", "view.3d"),
            ("scene-swap", "换背景 / 棚拍", "photo.on.rectangle.angled"),
            ("face-edit", "换脸 / 表情", "face.smiling"),
        ]

        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("常用图像任务")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                    ForEach(primaryTasks, id: \.id) { item in
                        taskChoiceCard(id: item.id, label: item.label, symbol: item.symbol, active: taskMode == item.id)
                    }
                }
                Text("局部重绘、智能消除与自由扩图请从图片卡片或大窗发起（M2 图像工作室）。")
                    .font(.caption2)
                    .foregroundStyle(.secondary)

                Divider()

                Button {
                    withAnimation(.easeOut(duration: 0.15)) { showAdvanced.toggle() }
                } label: {
                    HStack {
                        Text("高级图像任务").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Spacer()
                        Image(systemName: showAdvanced ? "chevron.down" : "chevron.right")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
                .buttonStyle(.plain)

                if showAdvanced {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                        ForEach(advancedTasks, id: \.id) { item in
                            taskChoiceCard(id: item.id, label: item.label, symbol: item.symbol, active: taskMode == item.id)
                        }
                    }
                }

                // Task-specific sub-controls
                if taskMode == "upscale" {
                    Divider()
                    let scale = node.data["upscaleScale"]?.stringValue ?? "2x"
                    let upMode = node.data["upscaleMode"]?.stringValue ?? "faithful"
                    VStack(alignment: .leading, spacing: 8) {
                        Text("放大倍率").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                        StudioSegmentedControl(
                            options: [.init(value: "2x", label: "2x"), .init(value: "4x", label: "4x")],
                            selection: Binding(
                                get: { scale },
                                set: { model.updateAIParameters(node.id, patch: ["upscaleScale": .string($0)]) }
                            ),
                            isDark: model.isDarkAppearance
                        )
                        Text("放大模式").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                        StudioSegmentedControl(
                            options: [.init(value: "faithful", label: "忠实超分"), .init(value: "creative", label: "创意细节")],
                            selection: Binding(
                                get: { upMode },
                                set: { model.updateAIParameters(node.id, patch: ["upscaleMode": .string($0)]) }
                            ),
                            isDark: model.isDarkAppearance
                        )
                    }
                } else if taskMode == "relight" {
                    Divider()
                    RelightDialSection(model: model, node: node)
                } else if taskMode == "decompose" {
                    Divider()
                    let layers = node.data["layerCount"]?.intValue ?? 3
                    VStack(alignment: .leading, spacing: 6) {
                        Text("拆分层数（RGBA 透明层）").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                        StudioSegmentedControl(
                            options: (2...6).map { .init(value: $0, label: "\($0)层") },
                            selection: Binding(
                                get: { layers },
                                set: { model.updateAIParameters(node.id, patch: ["layerCount": .int(Int64($0))]) }
                            ),
                            isDark: model.isDarkAppearance
                        )
                    }
                }
            }
            .padding(14)
        }
        .frame(width: 310, height: 390)
    }

    private func taskChoiceCard(id: String, label: String, symbol: String, active: Bool) -> some View {
        Button {
            var patch: [String: JSONValue?] = ["imageTaskMode": id == "generate" ? nil : .string(id)]
            if let mode = node.data["imageTaskMode"]?.stringValue, WorkflowDraft.StudioEditTask(rawValue: mode) != nil {
                patch.updateValue(nil, forKey: "mask")
            }
            if id == "remove-bg" {
                patch["background"] = .string("transparent")
                patch["output_format"] = .string("png")
            } else if id == "upscale" {
                if node.data["upscaleScale"] == nil { patch["upscaleScale"] = .string("2x") }
                if node.data["upscaleMode"] == nil { patch["upscaleMode"] = .string("faithful") }
            } else if id == "decompose" && node.data["layerCount"] == nil {
                patch["layerCount"] = .int(3)
            } else if id == "multi-view" && node.data["multiViewPreset"] == nil {
                patch["multiViewPreset"] = .string("three-view")
            } else if id == "scene-swap" && node.data["sceneSwapMode"] == nil {
                patch["sceneSwapMode"] = .string("replace-bg")
            } else if id == "face-edit" && node.data["faceEditMode"] == nil {
                patch["faceEditMode"] = .string("expression")
            } else if id == "relight" && node.data["relightConfig"] == nil {
                patch["relightConfig"] = .object([
                    "azimuth": .int(45), "elevation": .int(30), "colorTemp": .int(5500), "intensity": .int(75), "preset": .string("rembrandt"),
                ])
            }
            model.updateAIParameters(node.id, patch: patch)
        } label: {
            HStack(spacing: 6) {
                Image(systemName: symbol).font(.caption)
                Text(label).font(.caption.weight(active ? .semibold : .medium)).lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 7)
            .foregroundStyle(active ? accent : .primary)
            .background(active ? accent.opacity(0.14) : Color.secondary.opacity(0.08))
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(active ? accent.opacity(0.42) : Color.clear, lineWidth: 1)
            )
        }
        .buttonStyle(StudioPressScaleStyle())
    }
}

private struct RelightDialSection: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode

    var body: some View {
        let az = Double(node.data["relightConfig"]?["azimuth"]?.intValue ?? 45)
        let el = Double(node.data["relightConfig"]?["elevation"]?.intValue ?? 30)
        let temp = Double(node.data["relightConfig"]?["colorTemp"]?.intValue ?? 5500)
        let intensity = Double(node.data["relightConfig"]?["intensity"]?.intValue ?? 75)

        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("3D 主光源方位").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                Text("方位 \(Int(az))° · 仰角 \(Int(el))°").font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
            }
            HStack(spacing: 12) {
                // Interactive polar lighting sphere dial
                ZStack {
                    Circle().fill(
                        RadialGradient(
                            colors: [Color.orange.opacity(0.32), Color.secondary.opacity(0.08)],
                            center: .center,
                            startRadius: 4,
                            endRadius: 42
                        )
                    )
                    Circle().strokeBorder(Color.secondary.opacity(0.30), lineWidth: 1)
                    Circle().strokeBorder(Color.secondary.opacity(0.18), style: StrokeStyle(lineWidth: 0.8, dash: [3, 3])).padding(14)
                    let rad = az * .pi / 180.0
                    let r = max(4, (1.0 - el / 90.0) * 34.0)
                    Circle()
                        .fill(Color.orange)
                        .frame(width: 12, height: 12)
                        .shadow(color: .orange.opacity(0.7), radius: 5)
                        .offset(x: CGFloat(cos(rad) * r), y: CGFloat(sin(rad) * r))
                }
                .frame(width: 82, height: 82)
                .contentShape(Circle())
                .gesture(
                    DragGesture(minimumDistance: 0).onChanged { val in
                        let dx = val.location.x - 41
                        let dy = val.location.y - 41
                        let newAz = Int64((atan2(dy, dx) * 180.0 / .pi).rounded())
                        let dist = min(36.0, hypot(dx, dy))
                        let newEl = Int64(max(0, min(90, (1.0 - dist / 36.0) * 90.0)).rounded())
                        updateRelight(az: newAz, el: newEl, temp: Int64(temp), inten: Int64(intensity))
                    }
                )

                VStack(alignment: .leading, spacing: 6) {
                    Text("色温 \(Int(temp))K").font(.caption2).foregroundStyle(.secondary)
                    Slider(value: Binding(
                        get: { temp },
                        set: { updateRelight(az: Int64(az), el: Int64(el), temp: Int64($0), inten: Int64(intensity)) }
                    ), in: 2500...9000, step: 100)
                    Text("光强 \(Int(intensity))%").font(.caption2).foregroundStyle(.secondary)
                    Slider(value: Binding(
                        get: { intensity },
                        set: { updateRelight(az: Int64(az), el: Int64(el), temp: Int64(temp), inten: Int64($0)) }
                    ), in: 10...100, step: 5)
                }
            }
        }
    }

    private func updateRelight(az: Int64, el: Int64, temp: Int64, inten: Int64) {
        model.updateAIParameters(node.id, patch: [
            "relightConfig": .object([
                "azimuth": .int(az),
                "elevation": .int(el),
                "colorTemp": .int(temp),
                "intensity": .int(inten),
            ]),
        ])
    }
}

// MARK: - 4. Prompt Tools & Personal Snippets Popover (Optimize + Live Variations + Custom Library)

struct PromptToolsAndLibraryPopover: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    let currentPrompt: String
    let onInsertSnippet: (String) -> Void
    let onReplacePrompt: (String) -> Void
    let onDismiss: () -> Void

    @State private var activeTab = 0
    @State private var busy = false
    @State private var statusMsg: String?
    @State private var newSnippetTitle = ""
    @State private var newSnippetBody = ""
    @State private var customSnippets: [SavedPromptSnippet] = SavedPromptSnippet.loadAll()

    struct SavedPromptSnippet: Codable, Identifiable {
        let id: UUID
        let title: String
        let body: String

        static let defaults: [SavedPromptSnippet] = [
            .init(id: UUID(), title: "商业棚拍质感", body: "商业静物棚拍质感，柔和漫射主光，细腻材质反光，自然接触阴影，干净无文字水印。"),
            .init(id: UUID(), title: "35mm 电影胶片", body: "35mm 胶片电影质感，浅景深自然散景，细腻颗粒，克制电影色调，高动态范围光影。"),
            .init(id: UUID(), title: "角色一致三视图", body: "严格保持人物面容、发型、服装与配饰完全一致，生成正面/侧面/背面全身三视图设定，浅灰纯色背景。"),
            .init(id: UUID(), title: "保持原图细节", body: "严格保持参考图主体轮廓、材质肌理、包装文字与商标不变，仅提升画面光影与清晰度。"),
        ]

        static func loadAll() -> [SavedPromptSnippet] {
            guard let data = UserDefaults.standard.data(forKey: "suelr.native.promptSnippets"),
                  let decoded = try? JSONDecoder().decode([SavedPromptSnippet].self, from: data),
                  !decoded.isEmpty else {
                return defaults
            }
            return decoded
        }

        static func saveAll(_ items: [SavedPromptSnippet]) {
            if let data = try? JSONEncoder().encode(items) {
                UserDefaults.standard.set(data, forKey: "suelr.native.promptSnippets")
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            StudioSegmentedControl(
                options: [
                    .init(value: 0, label: "AI 优化与裂变"),
                    .init(value: 1, label: "常用词库 (\(customSnippets.count))"),
                ],
                selection: $activeTab,
                isDark: model.isDarkAppearance
            )

            if let statusMsg {
                Text(statusMsg)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(statusMsg.hasPrefix("失败") ? StudioPalette(isDark: model.isDarkAppearance).danger : StudioPalette(isDark: model.isDarkAppearance).accent)
            }

            if activeTab == 0 {
                aiToolsTab
            } else {
                snippetsTab
            }
        }
        .padding(12)
        .frame(width: 320)
    }

    private var aiToolsTab: some View {
        let disabled = busy || currentPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let mode = node.aiPrimaryMode == .video ? "video" : (node.aiPrimaryMode == .chat ? "chat" : "image")

        return VStack(alignment: .leading, spacing: 8) {
            Text("一键优化当前提示词").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                ForEach([
                    ("enhance", "润色扩写"),
                    ("translate-en", "专业英译"),
                    ("translate-zh", "专业中译"),
                    ("cinematic", "镜头感增强"),
                    ("concise", "精简提炼"),
                ], id: \.0) { action, title in
                    StudioActionButton(title: title, symbol: "sparkles", isDark: model.isDarkAppearance, variant: .tinted, height: 28, disabled: disabled) {
                        busy = true
                        statusMsg = "正在优化提示词…"
                        Task {
                            defer { busy = false }
                            do {
                                let res = try await model.optimizePromptViaEngine(prompt: currentPrompt, targetMode: mode, action: action)
                                onReplacePrompt(res)
                                statusMsg = "已完成「\(title)」"
                            } catch {
                                statusMsg = "失败：\(error.localizedDescription)"
                            }
                        }
                    }
                }
            }

            Divider()

            Text("提示词裂变（派生 4 个变体 IO 节点）").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                ForEach([
                    ("mixed", "综合裂变 4 组"),
                    ("angle", "多机位视角"),
                    ("mood", "光影情绪变体"),
                    ("style", "视觉风格变体"),
                ], id: \.0) { dim, label in
                    StudioActionButton(title: label, symbol: "arrow.triangle.branch", isDark: model.isDarkAppearance, variant: .ghost, height: 28, disabled: disabled) {
                        busy = true
                        statusMsg = "正在裂变 4 组变体…"
                        Task {
                            defer { busy = false }
                            do {
                                let msg = try await model.generatePromptVariationsAndExpand(
                                    fromNodeId: node.id,
                                    prompt: currentPrompt,
                                    targetMode: mode,
                                    count: 4,
                                    dimension: dim
                                )
                                statusMsg = msg
                            } catch {
                                statusMsg = "失败：\(error.localizedDescription)"
                            }
                        }
                    }
                }
            }
        }
    }

    private var snippetsTab: some View {
        VStack(alignment: .leading, spacing: 8) {
            ScrollView {
                VStack(spacing: 5) {
                    ForEach(customSnippets) { item in
                        HStack(spacing: 6) {
                            Button {
                                onInsertSnippet(item.body)
                                onDismiss()
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.title).font(.caption.weight(.semibold)).foregroundStyle(.primary)
                                    Text(item.body).font(.caption2).foregroundStyle(.secondary).lineLimit(2)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(7)
                                .background(Color.secondary.opacity(0.08))
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            }
                            .buttonStyle(.plain)

                            StudioIconButton(symbol: "trash", help: "删除词条", isDark: model.isDarkAppearance, size: 24, iconSize: 11, tint: StudioPalette(isDark: model.isDarkAppearance).danger) {
                                customSnippets.removeAll { $0.id == item.id }
                                SavedPromptSnippet.saveAll(customSnippets)
                            }
                        }
                    }
                }
            }
            .frame(maxHeight: 165)

            Divider()

            Text("新增个人词条").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            TextField("词条标题（如：电商白底主图）", text: $newSnippetTitle)
                .textFieldStyle(.roundedBorder)
                .font(.caption)
            TextField("提示词正文…", text: $newSnippetBody)
                .textFieldStyle(.roundedBorder)
                .font(.caption)
            HStack {
                Spacer()
                StudioActionButton(
                    title: "保存到词库",
                    symbol: "plus",
                    isDark: model.isDarkAppearance,
                    variant: .tinted,
                    height: 26,
                    disabled: newSnippetTitle.trimmingCharacters(in: .whitespaces).isEmpty || newSnippetBody.trimmingCharacters(in: .whitespaces).isEmpty
                ) {
                    customSnippets.insert(.init(id: UUID(), title: newSnippetTitle.trimmingCharacters(in: .whitespaces), body: newSnippetBody.trimmingCharacters(in: .whitespaces)), at: 0)
                    SavedPromptSnippet.saveAll(customSnippets)
                    newSnippetTitle = ""
                    newSnippetBody = ""
                }
            }
        }
    }
}
