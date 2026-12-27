import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

/// Iconic SueLr Studio bottom-centered floating parameter & inline prompt dock.
/// Supports true 2-node workflow:
/// - Blank AI node -> 4-card AiBlankModeMenu; Typed AI node -> inline prompt with `@` trigger + compact capability bar
/// - Unified IO node -> automatically adapts to typed text or dropped/pasted media, or displays upstream outputs
/// - Top drag handle adjusts panel height cleanly
struct BottomNodeStylePanel: View {
    @ObservedObject var model: WorkspaceViewModel
    let floatingBounds: CGRect
    @State private var isFloating = false
    @State private var floatOffset: CGSize = .zero
    @State private var dockedFrame: CGRect = .zero

    private var visibleOffset: CGSize {
        guard isFloating, model.selectedNode?.explicitAIMode != nil, !dockedFrame.isEmpty else { return .zero }
        let minX = floatingBounds.minX - dockedFrame.minX
        let maxX = floatingBounds.maxX - dockedFrame.maxX
        let minY = floatingBounds.minY - dockedFrame.minY
        let maxY = floatingBounds.maxY - dockedFrame.maxY
        return CGSize(width: max(minX, min(maxX, floatOffset.width)),
                      height: max(minY, min(maxY, floatOffset.height)))
    }

    private var constrainedOffset: Binding<CGSize> {
        Binding(get: { visibleOffset }, set: { floatOffset = $0 })
    }

    var body: some View {
        Group {
            if let node = model.selectedNode {
                if node.normalizedType == "ai" {
                    AiBottomStylePanel(
                        model: model,
                        node: node,
                        isFloating: $isFloating,
                        floatOffset: constrainedOffset
                    )
                } else if node.normalizedType == "io" {
                    IoBottomStylePanel(model: model, node: node)
                } else if node.normalizedType == "group" {
                    GroupBottomStylePanel(model: model, node: node)
                }
            } else if model.selectedNodeIds.count > 1 {
                MultiSelectionBottomBar(model: model)
            }
        }
        .modifier(PanelMediaDragModifier(model: model))
        .offset(visibleOffset)
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .named("workspaceRoot")) } action: { dockedFrame = $0 }
    }
}

// MARK: - AI Bottom Style Panel (mirrors AiBlankModeMenu + AiStylePanel)

private struct AiBottomStylePanel: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    @Binding var isFloating: Bool
    @Binding var floatOffset: CGSize
    @State private var dragStartOffset: CGSize = .zero
    @State private var promptDraft: String = ""
    @State private var insertTokenRequest: InsertTokenRequest?
    @State private var showAtMenu = false
    @State private var composerHeight: CGFloat = 82
    @State private var floatingWidth: CGFloat = 760
    @State private var resizeStartSize: CGSize = .zero
    @State private var isDropTargeted = false
    @State private var showModelPopover = false
    @State private var showRatioPopover = false
    @State private var showTaskPopover = false
    @State private var showPromptToolsPopover = false

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private var modalityColor: Color {
        StudioPalette.modalityColor(for: node)
    }

    private var references: [ReferenceImage] {
        (try? model.preview?.document.referenceImages(for: node)) ?? []
    }

    private var upstreamBundle: ResolvedNodeMediaBundle {
        model.upstreamBundle(for: node.id)
    }

    private var canEdit: Bool {
        model.canEdit(node.id)
    }

    var body: some View {
        if node.explicitAIMode == nil {
            blankAIModeMenu
        } else {
            typedAIPanel
        }
    }

    // Blank untyped AI node -> 4-modality selector menu (exact mirror of AiBlankModeMenu.tsx!)
    private var blankAIModeMenu: some View {
        let counts = model.modelCountsByMode()
        let cards: [(mode: AIPrimaryMode, title: String, desc: String, symbol: String, color: Color)] = [
            (.chat, "文本对话", "问答、文案、分镜与视觉分析", "text.bubble", Color(red: 0.231, green: 0.510, blue: 0.965)),
            (.image, "图像生成", "文生图、多图参考编辑与风格化", "sparkles.rectangle.stack", Color(red: 0.545, green: 0.361, blue: 0.965)),
            (.video, "视频生成", "图生视频、首尾帧运镜与原生音轨", "film", Color(red: 0.961, green: 0.620, blue: 0.043)),
            (.audio, "音频合成", "语音合成、旁白与角色配音", "waveform", Color(red: 0.063, green: 0.725, blue: 0.506)),
        ]

        return FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 20) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("选择 AI 节点类型")
                        .font(.callout.weight(.semibold))
                    Text("可用模型会随类型自动切换，后续可随时更改。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                }
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                    ForEach(cards, id: \.mode) { card in
                        let cnt = counts[card.mode] ?? 0
                        Button {
                            model.switchAIMode(node.id, to: card.mode)
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: card.symbol)
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundStyle(card.color)
                                    .frame(width: 34, height: 34)
                                    .background(card.color.opacity(0.14))
                                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 6) {
                                        Text(card.title).font(.callout.weight(.semibold)).foregroundStyle(.primary)
                                        Text(cnt > 0 ? "\(cnt) 模型" : "未启用")
                                            .font(.caption2.weight(.medium))
                                            .foregroundStyle(cnt > 0 ? card.color : .secondary)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 1.5)
                                            .background((cnt > 0 ? card.color : Color.secondary).opacity(0.12))
                                            .clipShape(Capsule())
                                    }
                                    Text(card.desc)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(Color.secondary.opacity(0.06))
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(palette.hairlineBorder, lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                        .disabled(!canEdit)
                    }
                }
            }
            .padding(14)
        }
        .frame(maxWidth: 660)
    }

    private var typedAIPanel: some View {
        let warnings = node.incompatibleAIParameters()
        let currentPrompt = node.data[node.promptField]?.stringValue ?? ""

        return VStack(spacing: 6) {
            // Live `@` mention popover right above the composer when user types `@` (supports ALL modalities: image/text/video/audio!)
            if showAtMenu && !upstreamBundle.isEmpty {
                FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 14) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            Text("插入上游引用：").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                            ForEach(upstreamBundle.slots) { slot in
                                let token = slot.promptToken(for: node)
                                let tint = slotColor(for: slot.kind)
                                Button {
                                    showAtMenu = false
                                    insertTokenRequest = InsertTokenRequest(token: token, replaceTrailingAt: true)
                                } label: {
                                    HStack(spacing: 5) {
                                        if slot.kind == .image, let img = model.thumbnails[slot.value] ?? model.outputThumbnails[slot.value] {
                                            Image(nsImage: img)
                                                .resizable()
                                                .scaledToFill()
                                                .frame(width: 22, height: 22)
                                                .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                                        } else {
                                            Image(systemName: slotSymbol(for: slot.kind))
                                                .font(.system(size: 11, weight: .semibold))
                                                .foregroundStyle(tint)
                                                .frame(width: 20, height: 20)
                                                .background(tint.opacity(0.14))
                                                .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                                        }
                                        Text(token).font(.caption.monospaced().weight(.semibold)).foregroundStyle(tint)
                                        Text(slot.displayName).font(.caption2).foregroundStyle(.secondary).lineLimit(1).frame(maxWidth: 92)
                                    }
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 4)
                                    .background(tint.opacity(0.12))
                                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                }
                                .buttonStyle(.plain)
                            }
                            Button {
                                showAtMenu = false
                            } label: {
                                Image(systemName: "xmark").font(.caption2).foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .bottom)))
            }

            FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 20) {
                VStack(alignment: .leading, spacing: 9) {
                    // Draggable top resize/move handle (mirrors WorkflowStylePanelShell)
                    HStack {
                        Spacer()
                        Capsule()
                            .fill(Color.secondary.opacity(0.32))
                            .frame(width: 36, height: 4)
                        Spacer()
                    }
                    .padding(.top, 4)
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture()
                            .onChanged { value in
                                if isFloating {
                                    floatOffset = CGSize(
                                        width: dragStartOffset.width + value.translation.width,
                                        height: dragStartOffset.height + value.translation.height
                                    )
                                } else {
                                    composerHeight = min(220, max(58, composerHeight - value.translation.height * 0.35))
                                }
                            }
                            .onEnded { _ in
                                if isFloating { dragStartOffset = floatOffset }
                            }
                    )
                    .help(isFloating ? "拖动移动浮动面板" : "上下拖动调整面板高度")

                    // Top attachment & identity row (shows ALL connected upstream modalities: image/text/video/audio + drag-to-reorder!)
                    HStack(spacing: 8) {
                        if !upstreamBundle.isEmpty {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 6) {
                                    ForEach(upstreamBundle.slots) { slot in
                                        let token = slot.promptToken(for: node)
                                        let tint = slotColor(for: slot.kind)
                                        let sameKindSlots = upstreamBundle.slots.filter { $0.kind == slot.kind }
                                        let payload = DraggedMediaItemPayload(nodeId: node.id, slot: slot)
                                        let isDraggingThis = model.activePanelMediaDrag?.target == payload

                                        HStack(spacing: 4) {
                                            Button {
                                                insertTokenRequest = InsertTokenRequest(token: token, replaceTrailingAt: false)
                                            } label: {
                                                HStack(spacing: 5) {
                                                    if slot.kind == .image, let img = model.thumbnails[slot.value] ?? model.outputThumbnails[slot.value] {
                                                        Image(nsImage: img)
                                                            .resizable()
                                                            .scaledToFill()
                                                            .frame(width: 22, height: 22)
                                                            .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                                                    } else {
                                                        Image(systemName: slotSymbol(for: slot.kind))
                                                            .font(.system(size: 10.5, weight: .semibold))
                                                            .foregroundStyle(tint)
                                                            .frame(width: 20, height: 20)
                                                            .background(tint.opacity(0.16))
                                                            .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                                                    }
                                                    Text(token)
                                                        .font(.caption2.monospaced().weight(.semibold))
                                                        .foregroundStyle(tint)
                                                    if slot.kind != .image {
                                                        Text(slot.displayName)
                                                            .font(.caption2)
                                                            .foregroundStyle(.secondary)
                                                            .lineLimit(1)
                                                            .frame(maxWidth: 68)
                                                    }
                                                }
                                            }
                                            .buttonStyle(.plain)
                                            .help("点击插入 \(token)（\(slot.displayName)）；同类型卡片可拖动排序")

                                            if sameKindSlots.count >= 2 && slot.typeIndex > 0 {
                                                Button {
                                                    moveSlot(slot, within: sameKindSlots, by: -1)
                                                } label: {
                                                    Image(systemName: "chevron.left").font(.system(size: 8.5, weight: .bold))
                                                }
                                                .buttonStyle(.plain)
                                                .foregroundStyle(.secondary)
                                                .disabled(!canEdit)
                                                .help("前移输入顺序")
                                            }
                                            if sameKindSlots.count >= 2 && slot.typeIndex < sameKindSlots.count - 1 {
                                                Button {
                                                    moveSlot(slot, within: sameKindSlots, by: 1)
                                                } label: {
                                                    Image(systemName: "chevron.right").font(.system(size: 8.5, weight: .bold))
                                                }
                                                .buttonStyle(.plain)
                                                .foregroundStyle(.secondary)
                                                .disabled(!canEdit)
                                                .help("后移输入顺序")
                                            }
                                        }
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 3)
                                        .background(tint.opacity(isDraggingThis ? 0.24 : 0.12))
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                                .stroke(isDraggingThis ? tint : Color.clear, lineWidth: 1.2)
                                        )
                                        .panelMediaItem(payload)
                                    }
                                }
                            }
                            .frame(maxHeight: 32)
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
                                Label("重置 \(warnings.count) 项不兼容", systemImage: "exclamationmark.triangle.fill")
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
                            .help("打开历史结果与滑动/并排对比")
                        }

                        Button {
                            withAnimation(.easeOut(duration: 0.16)) {
                                isFloating.toggle()
                                if isFloating && floatOffset == .zero {
                                    floatOffset = CGSize(width: 0, height: -120)
                                    dragStartOffset = floatOffset
                                }
                            }
                        } label: {
                            Image(systemName: isFloating ? "dock.arrow.down.rectangle" : "macwindow.on.rectangle")
                                .font(.caption)
                                .foregroundStyle(isFloating ? modalityColor : .secondary)
                                .frame(width: 24, height: 24)
                        }
                        .buttonStyle(.plain)
                        .help(isFloating ? "停靠到画布底部" : "脱离为浮动窗口")
                        .accessibilityLabel(isFloating ? "停靠到画布底部" : "脱离为浮动窗口")

                        Button {
                            model.openTextWorkspace(
                                for: node.id,
                                fieldKind: .aiPrompt,
                                title: "\(node.label) · 提示词工作区",
                                readOnly: !canEdit
                            )
                        } label: {
                            Image(systemName: "arrow.up.left.and.arrow.down.right")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .frame(width: 24, height: 24)
                        }
                        .buttonStyle(.plain)
                        .disabled(!canEdit)
                        .help("打开全屏提示词与 Markdown 工作区（含 AI 优化）")
                    }

                    // Inline multi-line prompt composer with `@` trigger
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
                            highlightColor: StudioPalette.modalityNSColor(for: node),
                            insertRequest: $insertTokenRequest,
                            onAtTyped: {
                                if !upstreamBundle.isEmpty {
                                    showAtMenu = true
                                }
                            },
                            onDismissAt: {
                                showAtMenu = false
                            },
                            onCommit: { newText in
                                model.updatePromptInline(node.id, text: newText)
                            }
                        )
                    }
                    .frame(height: composerHeight)
                    .background(model.isDarkAppearance ? Color.black.opacity(0.24) : Color.black.opacity(0.035))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .stroke(palette.hairlineBorder, lineWidth: 1)
                    )

                    // Compact bottom controls bar
                    HStack(spacing: 8) {
                        modeSwitcherPill
                        modelSelectorPill

                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                inlineCapabilityPills
                                promptSnippetsPill
                                storyBiblePill
                            }
                        }

                        Spacer(minLength: 4)

                        Button {
                            model.updatePromptInline(node.id, text: promptDraft)
                            model.runWorkflow(targetNodeId: node.id)
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: "play.fill").font(.caption2)
                                Text("生成").font(.caption.weight(.semibold))
                            }
                            .foregroundStyle(.white)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(model.canRun(targetNodeId: node.id) ? modalityColor : Color.secondary.opacity(0.45))
                            .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(!model.canRun(targetNodeId: node.id))
                        .help("运行至此节点")
                    }
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 12)
            }
            .overlay(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .stroke(isDropTargeted ? palette.accent : modalityColor.opacity(0.28), lineWidth: isDropTargeted ? 2 : 1)
            )
            .overlay(alignment: .bottomTrailing) {
                if isFloating {
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(.secondary.opacity(0.75))
                        .frame(width: 22, height: 22)
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture()
                                .onChanged { value in
                                    if resizeStartSize == .zero {
                                        resizeStartSize = CGSize(width: floatingWidth, height: composerHeight)
                                    }
                                    floatingWidth = min(980, max(540, resizeStartSize.width + value.translation.width * 1.4))
                                    composerHeight = min(320, max(72, resizeStartSize.height + value.translation.height))
                                }
                                .onEnded { _ in
                                    resizeStartSize = .zero
                                }
                        )
                        .help("拖动右下角调整浮动窗口大小")
                        .padding(4)
                }
            }
            .frame(maxWidth: isFloating ? floatingWidth : 760)
            .onDrop(of: [.fileURL], isTargeted: $isDropTargeted) { providers in
                handleAIPanelDrop(providers)
            }
        }
        .onAppear { promptDraft = currentPrompt }
        .onChange(of: node.id) { _, _ in
            promptDraft = node.data[node.promptField]?.stringValue ?? ""
            showAtMenu = false
        }
        .onChange(of: currentPrompt) { _, newValue in
            if promptDraft != newValue { promptDraft = newValue }
        }
        .sheet(isPresented: $model.editingPrompt) {
            PromptEditor(model: model, node: node, references: references)
                .interactiveDismissDisabled()
        }
    }

    private var promptPlaceholder: String {
        switch node.aiPrimaryMode {
        case .chat: return "输入系统提示词，键入 @ 引用上游素材…"
        case .image: return "输入图像提示词，键入 @ 引用上游参考图…"
        case .video: return "描述画面与运镜，键入 @ 引用上游素材…"
        case .audio: return "输入要合成的语音文本…"
        }
    }

    private var modeSwitcherPill: some View {
        let counts = model.modelCountsByMode()
        return Menu {
            ForEach(AIPrimaryMode.allCases, id: \.self) { mode in
                let cnt = counts[mode] ?? 0
                Button {
                    model.switchAIMode(node.id, to: mode)
                } label: {
                    let text = "\(mode.title)（\(cnt > 0 ? "\(cnt) 模型" : "未启用")）"
                    if mode == node.aiPrimaryMode {
                        Label(text, systemImage: "checkmark")
                    } else {
                        Text(text)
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
        .help("切换 AI 节点类型")
    }

    private var modelSelectorPill: some View {
        let options = model.catalog.options(for: node)
        let selected = node.data["model"]?.stringValue ?? ""
        let current = options.first { $0.id == selected }
        let title = current?.label ?? (selected.isEmpty ? "选择模型" : selected)

        return Button {
            showModelPopover.toggle()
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
        .buttonStyle(StudioPressScaleStyle())
        .disabled(!canEdit)
        .help(current.map { "\($0.label) · 接口：\($0.endpointLabel)" } ?? "选择已启用的项目模型")
        .popover(isPresented: $showModelPopover, arrowEdge: .top) {
            ModelTreePopover(model: model, node: node) {
                showModelPopover = false
            }
        }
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

            Button {
                showRatioPopover.toggle()
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "aspectratio").font(.caption2)
                    Text(ratio == "auto" ? "比例: 自动" : ratio).font(.caption)
                }
                .foregroundStyle(.primary)
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(Color.secondary.opacity(0.11))
                .clipShape(Capsule())
            }
            .buttonStyle(StudioPressScaleStyle())
            .disabled(!canEdit)
            .popover(isPresented: $showRatioPopover, arrowEdge: .top) {
                RatioGridPopover(
                    ratios: ImageModelCapabilities.ratios,
                    selected: ratio,
                    isDark: model.isDarkAppearance,
                    accent: modalityColor
                ) { item in
                    var patch: [String: JSONValue?] = ["ratio": .string(item)]
                    if caps.isSeedream55 {
                        patch["width"] = .int(0)
                        patch["height"] = .int(0)
                    }
                    model.updateAIParameters(node.id, patch: patch)
                    showRatioPopover = false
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

            // Canonical Electron image task modes (matches backend/src/engine/nodes/ai/image.ts 100%)
            let taskMode = node.data["imageTaskMode"]?.stringValue ?? "generate"
            let primaryTasks: [(String, String)] = [
                ("generate", "文生 / 图生图"),
                ("upscale", "高清放大"),
                ("remove-bg", "智能抠图"),
            ]
            let advancedTasks: [(String, String)] = [
                ("relight", "AI 重打光"),
                ("decompose", "拆分图层"),
                ("multi-view", "多视角 / 三视图"),
                ("scene-swap", "换背景 / 棚拍 / 换装"),
                ("face-edit", "换脸 / 表情微调"),
            ]
            let studioTask = WorkflowDraft.StudioEditTask(rawValue: taskMode)
            let allTaskTitles = Dictionary(uniqueKeysWithValues: primaryTasks + advancedTasks)
            let currentTaskTitle = studioTask?.title ?? allTaskTitles[taskMode] ?? "文生 / 图生图"

            if studioTask != nil {
                Button {
                    model.updateAIParameters(node.id, patch: ["imageTaskMode": nil, "mask": nil])
                } label: {
                    Label("\(currentTaskTitle)（切回生图）", systemImage: "paintbrush.pointed")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.warning)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 5)
                        .background(palette.warning.opacity(0.14))
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(!canEdit)
                .help("当前节点为画板蒙版任务，点击切换回普通生图")
            }

            Button {
                showTaskPopover.toggle()
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "wand.and.stars").font(.caption2)
                    Text(taskMode == "generate" ? "任务: 生图" : currentTaskTitle).font(.caption.weight(taskMode == "generate" ? .regular : .semibold))
                }
                .foregroundStyle(taskMode == "generate" ? Color.primary : modalityColor)
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(taskMode == "generate" ? Color.secondary.opacity(0.11) : modalityColor.opacity(0.14))
                .clipShape(Capsule())
            }
            .buttonStyle(StudioPressScaleStyle())
            .disabled(!canEdit)
            .popover(isPresented: $showTaskPopover, arrowEdge: .top) {
                ImageTaskGridPopover(model: model, node: node) {
                    showTaskPopover = false
                }
            }

            if taskMode == "upscale" {
                let scale = node.data["upscaleScale"]?.stringValue ?? "2x"
                let upMode = node.data["upscaleMode"]?.stringValue ?? "faithful"
                compactMenuPill(title: scale) {
                    Button("2x") { model.updateAIParameters(node.id, patch: ["upscaleScale": .string("2x")]) }
                    Button("4x") { model.updateAIParameters(node.id, patch: ["upscaleScale": .string("4x")]) }
                }
                compactMenuPill(title: upMode == "creative" ? "创意细节" : "忠实超分") {
                    Button("忠实超分") { model.updateAIParameters(node.id, patch: ["upscaleMode": .string("faithful")]) }
                    Button("创意细节") { model.updateAIParameters(node.id, patch: ["upscaleMode": .string("creative")]) }
                }
            } else if taskMode == "decompose" {
                let layers = node.data["layerCount"]?.intValue ?? 3
                compactMenuPill(title: "\(layers)层") {
                    ForEach(2...6, id: \.self) { cnt in
                        Button("\(cnt) 层") { model.updateAIParameters(node.id, patch: ["layerCount": .int(Int64(cnt))]) }
                    }
                }
            } else if taskMode == "multi-view" {
                let mv = node.data["multiViewPreset"]?.stringValue ?? "three-view"
                let mvLabels = [("three-view", "三视图"), ("turnaround", "四视角设定"), ("multi-angle", "多机位镜头")]
                compactMenuPill(title: mvLabels.first(where: { $0.0 == mv })?.1 ?? "三视图") {
                    ForEach(mvLabels, id: \.0) { id, label in
                        Button(label) { model.updateAIParameters(node.id, patch: ["multiViewPreset": .string(id)]) }
                    }
                }
            } else if taskMode == "scene-swap" {
                let ss = node.data["sceneSwapMode"]?.stringValue ?? "replace-bg"
                let ssLabels = [("replace-bg", "智能换背景"), ("ecommerce-studio", "电商棚拍"), ("virtual-tryon", "虚拟换装")]
                compactMenuPill(title: ssLabels.first(where: { $0.0 == ss })?.1 ?? "智能换背景") {
                    ForEach(ssLabels, id: \.0) { id, label in
                        Button(label) { model.updateAIParameters(node.id, patch: ["sceneSwapMode": .string(id)]) }
                    }
                }
            } else if taskMode == "face-edit" {
                let fe = node.data["faceEditMode"]?.stringValue ?? "expression"
                compactMenuPill(title: fe == "face-swap" ? "双图换脸" : "表情微调") {
                    Button("表情微调") { model.updateAIParameters(node.id, patch: ["faceEditMode": .string("expression")]) }
                    Button("双图换脸") { model.updateAIParameters(node.id, patch: ["faceEditMode": .string("face-swap")]) }
                }
                if fe == "expression" {
                    let expr = node.data["expressionPreset"]?.stringValue ?? "smile"
                    let exprLabels = [("smile", "微笑"), ("laugh", "大笑"), ("serious", "严肃"), ("surprised", "惊讶"), ("closed-eyes", "闭眼"), ("look-camera", "看镜头")]
                    compactMenuPill(title: exprLabels.first(where: { $0.0 == expr })?.1 ?? "微笑") {
                        ForEach(exprLabels, id: \.0) { id, label in
                            Button(label) { model.updateAIParameters(node.id, patch: ["expressionPreset": .string(id)]) }
                        }
                    }
                }
            } else if taskMode == "relight" {
                let preset = node.data["relightConfig"]?["preset"]?.stringValue ?? "rembrandt"
                let relightPresets: [(id: String, label: String, az: Int64, el: Int64, temp: Int64, inten: Int64)] = [
                    ("rembrandt", "伦勃朗戏剧光", 45, 30, 5200, 80),
                    ("golden-hour", "黄金暖逆光", -140, 15, 3800, 85),
                    ("cyber-neon", "双色霓虹光", 120, 10, 6800, 90),
                    ("studio-soft", "商业棚拍柔光", 20, 45, 5600, 70),
                ]
                compactMenuPill(title: relightPresets.first(where: { $0.id == preset })?.label ?? "伦勃朗戏剧光") {
                    ForEach(relightPresets, id: \.id) { p in
                        Button(p.label) {
                            model.updateAIParameters(node.id, patch: [
                                "relightConfig": .object([
                                    "azimuth": .int(p.az),
                                    "elevation": .int(p.el),
                                    "colorTemp": .int(p.temp),
                                    "intensity": .int(p.inten),
                                    "preset": .string(p.id),
                                ]),
                            ])
                        }
                    }
                }
            }

            let batchEnabled = node.data["batchMode"]?.boolValue == true
            compactTogglePill(title: "批量", symbol: "square.grid.2x2", active: batchEnabled) {
                model.updateAIParameters(node.id, patch: [
                    "batchMode": batchEnabled ? nil : .bool(true),
                    "batchSeparator": batchEnabled ? nil : .string(node.data["batchSeparator"]?.stringValue ?? "auto"),
                ])
            }
            if batchEnabled {
                let sep = node.data["batchSeparator"]?.stringValue ?? "auto"
                let sepLabels = [("auto", "自动分项"), ("line", "按行"), ("blank-line", "空行"), ("json", "JSON")]
                compactMenuPill(title: sepLabels.first(where: { $0.0 == sep })?.1 ?? "自动分项") {
                    ForEach(sepLabels, id: \.0) { id, label in
                        Button(label) {
                            model.updateAIParameters(node.id, patch: ["batchSeparator": .string(id)])
                        }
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

    @State private var showingStoryBible = false

    private var storyBiblePill: some View {
        Button {
            showingStoryBible = true
        } label: {
            let count = node.storyCardIds.count
            Label(count == 0 ? "故事圣经" : "故事圣经（\(count)）", systemImage: "book.closed")
                .font(.caption.weight(.medium))
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(Color.secondary.opacity(0.11), in: Capsule())
        }
        .buttonStyle(StudioPressScaleStyle())
        .disabled(!canEdit)
        .popover(isPresented: $showingStoryBible, arrowEdge: .top) {
            WorkflowStoryBibleView(model: model, node: node) { showingStoryBible = false }
        }
    }

    private var promptSnippetsPill: some View {
        Button {
            showPromptToolsPopover.toggle()
        } label: {
            Label("词库·裂变", systemImage: "sparkles")
                .font(.caption.weight(.medium))
                .foregroundStyle(.primary)
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(Color.secondary.opacity(0.11))
                .clipShape(Capsule())
        }
        .buttonStyle(StudioPressScaleStyle())
        .disabled(!canEdit)
        .help("AI 提示词优化、4 组裂变派生与个人词库管理")
        .popover(isPresented: $showPromptToolsPopover, arrowEdge: .top) {
            PromptToolsAndLibraryPopover(
                model: model,
                node: node,
                currentPrompt: promptDraft,
                onInsertSnippet: { snippet in
                    insertTokenRequest = InsertTokenRequest(token: snippet, replaceTrailingAt: false)
                },
                onReplacePrompt: { updated in
                    promptDraft = updated
                    model.updatePromptInline(node.id, text: updated)
                },
                onDismiss: {
                    showPromptToolsPopover = false
                }
            )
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

    private func slotColor(for kind: IONodeKind) -> Color {
        switch kind {
        case .image: return Color(red: 0.545, green: 0.361, blue: 0.965)
        case .text: return Color(red: 0.231, green: 0.510, blue: 0.965)
        case .video: return Color(red: 0.961, green: 0.620, blue: 0.043)
        case .audio: return Color(red: 0.063, green: 0.725, blue: 0.506)
        }
    }

    private func slotSymbol(for kind: IONodeKind) -> String {
        switch kind {
        case .image: return "photo"
        case .text: return "text.alignleft"
        case .video: return "film"
        case .audio: return "waveform"
        }
    }

    private func moveSlot(_ slot: ResolvedUpstreamSlot, within group: [ResolvedUpstreamSlot], by delta: Int) {
        guard let idx = group.firstIndex(where: { $0.id == slot.id }) else { return }
        let target = idx + delta
        guard group.indices.contains(target) else { return }
        var ids = group.map(\.id)
        let moved = ids.remove(at: idx)
        ids.insert(moved, at: target)
        model.reorderIncomingSlots(for: node.id, kind: slot.kind, orderedIds: ids)
    }

    private func handleAIPanelDrop(_ providers: [NSItemProvider]) -> Bool {
        let aiId = node.id
        var handled = false
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            handled = true
            provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
                let url: URL? = (item as? Data).flatMap { URL(dataRepresentation: $0, relativeTo: nil) } ?? (item as? URL)
                if let url {
                    Task { @MainActor in
                        model.dropFilesOntoAINode(aiId, urls: [url])
                    }
                }
            }
        }
        return handled
    }
}

// MARK: - Unified IO Bottom Style Panel (Auto-Adapts to Text or Media!)

private struct IoBottomStylePanel: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    @State private var textDraft: String = ""
    @State private var isDropTargeted = false
    @State private var showFetchURLPopover = false
    @State private var fetchURLInput = ""
    @State private var fetchingURL = false
    @State private var fetchNotice: String?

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

        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 20) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Circle().fill(modalityColor).frame(width: 8, height: 8)
                    Text(node.label)
                        .font(.caption.weight(.semibold))
                        .lineLimit(1)
                    Text(isEditableIO ? "· \(StudioPalette.modalityTag(for: node))" : "· 承接上游输出")
                        .font(.caption2)
                        .foregroundStyle(.secondary)

                    Spacer()

                    if isEditableIO {
                        Button("添加文件", systemImage: "paperclip") {
                            model.pickFilesForIO(node.id)
                        }
                        .controlSize(.small)
                        .disabled(!canEdit)

                        Button("粘贴图片", systemImage: "doc.on.clipboard") {
                            model.pasteImageIntoIO(node.id)
                        }
                        .controlSize(.small)
                        .disabled(!canEdit)

                        if files.isEmpty {
                            Button("绘制草图", systemImage: "scribble.variable") {
                                model.openImageStudioSketch(for: node.id)
                            }
                            .controlSize(.small)
                            .disabled(!canEdit)
                            .help("打开原生画板绘制手绘草图并写入当前 IO 节点")
                        } else if !model.buildImageWorkspaceGallery(for: node.id).isEmpty {
                            Button("图像工作室", systemImage: "slider.horizontal.3") {
                                model.openImageStudio(for: node.id, initialTab: .draw)
                            }
                            .controlSize(.small)
                            .disabled(!canEdit)
                            .help("在原生图像工作室中编辑、调色、局部重绘或自由扩图")
                        }

                        if files.isEmpty {
                            Button {
                                showFetchURLPopover.toggle()
                                fetchNotice = nil
                            } label: {
                                Label("抓取网页", systemImage: "globe")
                            }
                            .controlSize(.small)
                            .disabled(!canEdit)
                            .help("抓取网页正文填入当前 IO 文本节点")
                            .popover(isPresented: $showFetchURLPopover, arrowEdge: .top) {
                                VStack(alignment: .leading, spacing: 10) {
                                    Text("抓取网页正文").font(.headline)
                                    Text("输入公开网页链接，自动提取标题与正文并写入节点文本。")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                    TextField("https://example.com/article", text: $fetchURLInput)
                                        .textFieldStyle(.roundedBorder)
                                        .frame(width: 300)
                                        .onSubmit { performFetchURL() }
                                    if let fetchNotice {
                                        Text(fetchNotice)
                                            .font(.caption2)
                                            .foregroundStyle(fetchNotice.hasPrefix("抓取失败") ? palette.danger : palette.accent)
                                    }
                                    HStack {
                                        Spacer()
                                        Button("取消") { showFetchURLPopover = false }
                                            .controlSize(.small)
                                        Button(fetchingURL ? "抓取中…" : "开始抓取") {
                                            performFetchURL()
                                        }
                                        .buttonStyle(.borderedProminent)
                                        .tint(palette.accent)
                                        .controlSize(.small)
                                        .disabled(fetchingURL || fetchURLInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                                    }
                                }
                                .padding(14)
                            }
                        }

                        Button {
                            model.openNodeFullscreenWorkspace(for: node.id)
                        } label: {
                            Image(systemName: "arrow.up.left.and.arrow.down.right")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .frame(width: 24, height: 24)
                        }
                        .buttonStyle(.plain)
                        .help(files.isEmpty ? "全屏编辑长文本与 Markdown" : "打开大图工作室（AI 增强 / 切拼 / 控制图）")

                        if !files.isEmpty || !node.ioText.isEmpty {
                            let summary = model.nodeQuickMediaSummary(for: node.id)
                            if summary.isMixedIO {
                                Button("拆分混合", systemImage: "square.split.1x2") {
                                    model.splitMixedIONode(node.id)
                                }
                                .controlSize(.small)
                                .disabled(!canEdit)
                                .help("将当前混合内容拆分为多个单一类型的独立 IO 节点")
                            }
                            Menu {
                                ForEach(IONodeKind.allCases, id: \.self) { kind in
                                    Button("切换为\(kind.title)") {
                                        model.switchIOKind(node.id, to: kind)
                                    }
                                }
                            } label: {
                                Text("切换类型")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            .menuStyle(.borderlessButton)
                            .disabled(!canEdit)
                        }
                    }
                }

                if isEditableIO {
                    if !files.isEmpty {
                        mediaStrip(files: files)
                        if !node.ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            HStack(spacing: 8) {
                                Image(systemName: "text.alignleft").font(.caption).foregroundStyle(.blue)
                                Text(node.ioText)
                                    .font(.caption)
                                    .lineLimit(2)
                                    .foregroundStyle(.secondary)
                                Spacer()
                                Button("编辑文本") {
                                    model.openTextWorkspace(
                                        for: node.id,
                                        fieldKind: .ioText,
                                        title: "\(node.label) · 文本编辑",
                                        readOnly: !canEdit
                                    )
                                }
                                .controlSize(.mini)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Color.secondary.opacity(0.06))
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                    } else {
                        // Unified empty/text input: type directly OR drop any image/video/audio/text file!
                        ZStack(alignment: .topLeading) {
                            if textDraft.isEmpty {
                                Text("直接输入文本，或将图片 / 视频 / 音频文件拖入此处、点击右上角「添加文件」/「粘贴图片」…")
                                    .font(.system(size: 13))
                                    .foregroundStyle(.secondary.opacity(0.68))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 10)
                                    .allowsHitTesting(false)
                            }
                            TextEditor(text: $textDraft)
                                .font(.body)
                                .scrollContentBackground(.hidden)
                                .padding(6)
                                .disabled(!canEdit)
                                .onChange(of: textDraft) { _, newValue in
                                    model.updateIOText(node.id, text: newValue)
                                }
                        }
                        .frame(minHeight: 74, maxHeight: 112)
                        .background(isDropTargeted ? palette.accent.opacity(0.14) : (model.isDarkAppearance ? Color.black.opacity(0.24) : Color.black.opacity(0.035)))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .stroke(isDropTargeted ? palette.accent : palette.hairlineBorder, lineWidth: isDropTargeted ? 1.5 : 1)
                        )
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
                .stroke(isDropTargeted ? palette.accent : modalityColor.opacity(0.28), lineWidth: isDropTargeted ? 2 : 1)
        )
        .onDrop(of: [.fileURL, .image], isTargeted: $isDropTargeted) { providers in
            isEditableIO ? handleDrop(providers) : false
        }
        .frame(maxWidth: 760)
        .onAppear { textDraft = node.ioText }
        .onChange(of: node.id) { _, _ in textDraft = node.ioText }
        .onChange(of: node.ioText) { _, newVal in
            if textDraft != newVal { textDraft = newVal }
        }
    }

    private func mediaStrip(files: [WorkflowFileAttachment]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                    let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
                    let payload = DraggedMediaItemPayload(
                        sourceNodeId: node.id, isOwnAttachment: true, attachmentIndex: index,
                        kind: kind, urlOrText: file.url, displayName: file.name
                    )
                    let isDraggingThis = model.activePanelMediaDrag?.target == payload
                    let kindTint: Color = kind == .video ? .orange : (kind == .audio ? .green : palette.accent)

                    VStack(spacing: 4) {
                        ZStack(alignment: .topLeading) {
                            Button {
                                if kind == .image {
                                    let gallery = model.buildImageWorkspaceGallery(for: node.id)
                                    let imageIndex = gallery.firstIndex { $0.attachment == file } ?? 0
                                    model.openNodeFullscreenWorkspace(for: node.id, initialImageIndex: imageIndex)
                                } else {
                                    model.openPreview(for: file)
                                }
                            } label: {
                                if kind == .image, let img = model.thumbnails[file.url] {
                                    Image(nsImage: img)
                                        .resizable()
                                        .scaledToFill()
                                        .frame(width: 82, height: 58)
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                } else {
                                    VStack(spacing: 3) {
                                        Image(systemName: kind == .video ? "film.fill" : (kind == .audio ? "waveform" : "photo"))
                                            .font(.system(size: 16, weight: .semibold))
                                            .foregroundStyle(kindTint)
                                        Text(file.name)
                                            .font(.system(size: 9))
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                            .padding(.horizontal, 4)
                                    }
                                    .frame(width: 82, height: 58)
                                    .background(kindTint.opacity(0.14))
                                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                }
                            }
                            .buttonStyle(.plain)
                            .help("预览 \(file.name)（可按住拖动排序）")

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
                    .background(isDraggingThis ? palette.accent.opacity(0.18) : Color.secondary.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(isDraggingThis ? palette.accent : Color.clear, lineWidth: 1.5)
                    )
                    .panelMediaItem(payload)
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
    }

    private func downstreamOutputStrip(files: [WorkflowFileAttachment]) -> some View {
        let bundle = model.ioContentBundle(for: node)
        return VStack(alignment: .leading, spacing: 8) {
            if !bundle.isEmpty {
                HStack(spacing: 8) {
                    Text("已汇聚上游输入：\(bundle.summaryBadge)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.primary)
                    if bundle.slots.count > 1 {
                        Text("（同类型卡片支持拖动排序）")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if !bundle.images.isEmpty {
                        Button("图像工作室") {
                            model.openImageStudio(for: node.id, initialTab: .draw)
                        }
                        .controlSize(.small)
                    }
                    Button("全屏查看") {
                        model.openNodeFullscreenWorkspace(for: node.id)
                    }
                    .controlSize(.small)
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(bundle.slots) { slot in
                            let tint: Color = switch slot.kind {
                            case .image: Color(red: 0.545, green: 0.361, blue: 0.965)
                            case .text: Color(red: 0.231, green: 0.510, blue: 0.965)
                            case .video: Color(red: 0.961, green: 0.620, blue: 0.043)
                            case .audio: Color(red: 0.063, green: 0.725, blue: 0.506)
                            }
                            let payload = DraggedMediaItemPayload(nodeId: node.id, slot: slot)
                            let isDragging = model.activePanelMediaDrag?.target == payload

                            Button {
                                model.openSlotPreview(slot, onNodeId: node.id)
                            } label: {
                                Group {
                                    if slot.kind == .image, let img = model.thumbnails[slot.value] ?? model.outputThumbnails[slot.value] {
                                        ZStack(alignment: .topLeading) {
                                            Image(nsImage: img)
                                                .resizable()
                                                .scaledToFill()
                                                .frame(width: 86, height: 62)
                                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                            Text("图#\(slot.typeIndex + 1)")
                                                .font(.system(size: 9, weight: .bold))
                                                .foregroundStyle(.white)
                                                .padding(.horizontal, 5)
                                                .padding(.vertical, 1.5)
                                                .background(Color.black.opacity(0.68))
                                                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                                .padding(4)
                                        }
                                    } else if slot.kind == .text {
                                        VStack(alignment: .leading, spacing: 3) {
                                            HStack(spacing: 4) {
                                                Image(systemName: "text.alignleft").font(.system(size: 10, weight: .semibold)).foregroundStyle(tint)
                                                Text("文本#\(slot.typeIndex + 1)")
                                                    .font(.system(size: 9.5, weight: .semibold))
                                                    .foregroundStyle(tint)
                                            }
                                            Text(slot.value)
                                                .font(.system(size: 10.5))
                                                .foregroundStyle(.primary)
                                                .lineLimit(2)
                                                .multilineTextAlignment(.leading)
                                        }
                                        .padding(7)
                                        .frame(width: 146, height: 62, alignment: .topLeading)
                                        .background(tint.opacity(0.10))
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    } else {
                                        VStack(spacing: 4) {
                                            Image(systemName: slot.kind == .video ? "film.fill" : "waveform")
                                                .font(.system(size: 16, weight: .semibold))
                                                .foregroundStyle(tint)
                                            Text("\(slot.kind.title)#\(slot.typeIndex + 1) · \(slot.displayName)")
                                                .font(.system(size: 9.5))
                                                .foregroundStyle(.primary)
                                                .lineLimit(1)
                                        }
                                        .padding(6)
                                        .frame(width: 112, height: 62)
                                        .background(tint.opacity(0.12))
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    }
                                }
                                .overlay(
                                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .stroke(isDragging ? tint : tint.opacity(0.28), lineWidth: isDragging ? 1.8 : 0.8)
                                )
                            }
                            .buttonStyle(.plain)
                            .help("点击预览「\(slot.displayName)」，同类型卡片可拖动排序")
                            .panelMediaItem(payload)
                        }
                    }
                }
            } else {
                Text("连接上游节点（文本 / 图片 / 视频 / 音频）或运行工作流后，所有结果将同时汇聚显示在此处。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.vertical, 6)
            }
        }
    }

    private func performFetchURL() {
        let target = fetchURLInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !target.isEmpty, !fetchingURL else { return }
        fetchingURL = true
        fetchNotice = nil
        Task {
            defer { fetchingURL = false }
            do {
                let msg = try await model.fetchURLIntoIONode(node.id, urlString: target)
                fetchNotice = msg
                fetchURLInput = ""
                showFetchURLPopover = false
            } catch {
                fetchNotice = "抓取失败：\(error.localizedDescription)"
            }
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
}

// MARK: - Group & Multi-Selection Compact Bottom Bars

private struct GroupBottomStylePanel: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode

    var body: some View {
        let locked = node.data["locked"]?.boolValue == true
        let collapsed = node.data["collapsed"]?.boolValue == true
        let canEdit = model.canEdit(node.id)
        FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
            HStack(spacing: 12) {
                Label(node.label, systemImage: "rectangle.3.group")
                    .font(.caption.weight(.semibold))
                Button(collapsed ? "展开" : "折叠") { model.toggleGroupCollapsed(node.id) }
                    .controlSize(.small)
                    .disabled(!canEdit)
                Button("重命名") { model.renameNode(node.id) }
                    .controlSize(.small)
                    .disabled(!canEdit)
                Button(locked ? "解锁" : "锁定") { model.toggleLockSelection() }
                    .controlSize(.small)
                Button("解组") { model.ungroupSelected() }
                    .controlSize(.small)
                    .disabled(!canEdit)
                Button("删除", role: .destructive) { model.deleteSelection() }
                    .controlSize(.small)
                    .disabled(!canEdit)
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
                Button("启用/禁用", systemImage: "eye.slash", action: model.toggleDisableSelection)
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

// MARK: - Inline NSTextView Composer with `@` Trigger & Cursor-Aware Reference Insertion

private struct InsertTokenRequest: Equatable {
    let id = UUID()
    let token: String
    let replaceTrailingAt: Bool
}

private struct InlinePromptComposer: NSViewRepresentable {
    @Binding var text: String
    let editable: Bool
    let isDark: Bool
    let highlightColor: NSColor
    @Binding var insertRequest: InsertTokenRequest?
    let onAtTyped: () -> Void
    let onDismissAt: () -> Void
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
            applyTokenHighlighting(to: tv)
        }
        return scroll
    }

    func updateNSView(_ nsView: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let tv = nsView.documentView as? NSTextView else { return }
        tv.isEditable = editable
        let baseColor = isDark ? NSColor(white: 0.95, alpha: 1) : NSColor(white: 0.10, alpha: 1)
        tv.textColor = baseColor
        if tv.string != text {
            let sel = tv.selectedRange()
            tv.string = text
            let clamped = NSRange(location: min(sel.location, (text as NSString).length), length: 0)
            tv.setSelectedRange(clamped)
        }
        applyTokenHighlighting(to: tv)
        if let req = insertRequest, req.id != context.coordinator.lastInsertID {
            context.coordinator.lastInsertID = req.id
            tv.window?.makeFirstResponder(tv)
            var range = tv.selectedRange()
            let body = tv.string as NSString
            if req.replaceTrailingAt && range.location > 0 && range.length == 0 {
                let prevChar = body.substring(with: NSRange(location: range.location - 1, length: 1))
                if prevChar == "@" {
                    range = NSRange(location: range.location - 1, length: 1)
                }
            }
            let left = range.location > 0 ? body.substring(to: range.location).last : nil
            let right = NSMaxRange(range) < body.length ? body.substring(from: NSMaxRange(range)).first : nil
            func needsSpace(_ ch: Character?) -> Bool {
                guard let ch, ch.isASCII else { return false }
                return ch.isLetter || ch.isNumber || ch == "_"
            }
            let prefix = needsSpace(left) || ".+-".contains(left ?? " ") ? " " : ""
            let suffix = needsSpace(right) ? " " : ""
            tv.insertText(prefix + req.token + suffix, replacementRange: range)
            applyTokenHighlighting(to: tv)
            let updated = tv.string
            DispatchQueue.main.async {
                self.text = updated
                self.insertRequest = nil
                self.onCommit(updated)
            }
        }
    }

    private func applyTokenHighlighting(to tv: NSTextView) {
        guard let storage = tv.textStorage else { return }
        let full = NSRange(location: 0, length: storage.length)
        let baseColor = isDark ? NSColor(white: 0.95, alpha: 1) : NSColor(white: 0.10, alpha: 1)
        storage.beginEditing()
        storage.addAttributes([
            .foregroundColor: baseColor,
            .font: NSFont.systemFont(ofSize: 13.5),
            .backgroundColor: NSColor.clear,
        ], range: full)
        if let regex = try? NSRegularExpression(pattern: #"@(?:image|图|text|video|audio)\d+"#, options: []) {
            let matches = regex.matches(in: tv.string, options: [], range: full)
            for match in matches {
                storage.addAttributes([
                    .foregroundColor: highlightColor,
                    .font: NSFont.monospacedSystemFont(ofSize: 12.5, weight: .semibold),
                    .backgroundColor: highlightColor.withAlphaComponent(0.16),
                ], range: match.range)
            }
        }
        storage.endEditing()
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
            let loc = tv.selectedRange().location
            if loc > 0 {
                let ns = val as NSString
                let prev = ns.substring(with: NSRange(location: loc - 1, length: 1))
                if prev == "@" {
                    parent.onAtTyped()
                } else if prev == " " || prev == "\n" {
                    parent.onDismissAt()
                }
            } else {
                parent.onDismissAt()
            }
            parent.applyTokenHighlighting(to: tv)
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
            parent.onDismissAt()
            guard let tv = textView else { return }
            parent.onCommit(tv.string)
        }
    }
}

// MARK: - Panel media drag

private extension DraggedMediaItemPayload {
    init(nodeId: String, slot: ResolvedUpstreamSlot) {
        self.init(sourceNodeId: nodeId, isOwnAttachment: false, attachmentIndex: nil,
                  slotId: slot.id, kind: slot.kind, urlOrText: slot.value, displayName: slot.displayName)
    }
}

private struct PanelMediaItem: Equatable {
    let payload: DraggedMediaItemPayload
    let frame: CGRect
}

private struct PanelMediaFrames: PreferenceKey {
    static let defaultValue: [PanelMediaItem] = []
    static func reduce(value: inout [PanelMediaItem], nextValue: () -> [PanelMediaItem]) {
        value.append(contentsOf: nextValue())
    }
}

private extension View {
    func panelMediaItem(_ payload: DraggedMediaItemPayload) -> some View {
        background {
            GeometryReader { proxy in
                let frame = proxy.frame(in: .named("workspaceRoot"))
                let viewport = proxy.bounds(of: .scrollView(axis: .horizontal))?
                    .offsetBy(dx: frame.minX, dy: frame.minY) ?? frame
                let visible = frame.intersection(viewport)
                Color.clear.preference(key: PanelMediaFrames.self, value: visible.isEmpty ? [] : [
                    PanelMediaItem(payload: payload, frame: visible)
                ])
            }
        }
    }
}

/// Resolve targets in the same coordinate space as the canvas. Hovering must never
/// mutate the document: crossing multiple thumbnails should still be one undo step.
private struct PanelMediaDragModifier: ViewModifier {
    @ObservedObject var model: WorkspaceViewModel
    @State private var items: [PanelMediaItem] = []
    @State private var panel: CGRect = .zero
    @GestureState private var dragging = false

    func body(content: Content) -> some View {
        content
            .onPreferenceChange(PanelMediaFrames.self) { items = $0 }
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named("workspaceRoot")) } action: { panel = $0 }
            .simultaneousGesture(
                DragGesture(minimumDistance: 5, coordinateSpace: .named("workspaceRoot"))
                    .updating($dragging) { _, active, _ in active = true }
                    .onChanged { update($0, commit: false) }
                    .onEnded { update($0, commit: true) }
            )
            .onChange(of: dragging) { _, active in if !active { clear() } }
            .onDisappear { clear() }
    }

    private func clear() {
        guard model.activePanelMediaDrag != nil else { return }
        model.canvasDropBridge.updateHover(workspacePoint: nil, isMediaPayload: false)
        model.activePanelMediaDrag = nil
    }

    private func update(_ value: DragGesture.Value, commit: Bool) {
        defer { if commit { clear() } }
        guard let source = model.activePanelMediaDrag?.payload
                ?? items.first(where: { $0.frame.contains(value.startLocation) })?.payload,
              model.selectedNodeId == source.sourceNodeId, model.canEdit(source.sourceNodeId),
              items.contains(where: { $0.payload == source }) else { return }
        let point = value.location
        let onCanvas = !panel.insetBy(dx: -8, dy: -8).contains(point)
            && model.canvasDropBridge.canvasView?.bounds.contains(point) == true
        let target = items.first { item in
            item.frame.insetBy(dx: -3, dy: -3).contains(point)
                && (source.isOwnAttachment || item.payload.kind == source.kind)
        }?.payload
        let hint: String
        if onCanvas {
            let drop = model.canvasDropBridge.resolveDrop(workspacePoint: point)
            if commit {
                model.handleDroppedMediaItem(source, at: drop.canvasPosition, targetNodeId: drop.targetNodeId)
                return
            }
            hint = drop.targetNodeLabel.map { "拖到「\($0)」" } ?? "松手新建 IO 节点"
        } else if let target, target != source {
            if commit {
                model.handleDroppedMediaItem(source, at: .init(x: 0, y: 0), targetNodeId: source.sourceNodeId,
                                             targetReorderIndex: target.attachmentIndex, targetReorderSlotId: target.slotId)
                return
            }
            hint = target.attachmentIndex.map { "松手移到第 \($0 + 1) 位" } ?? "松手调整输入顺序"
        } else {
            hint = source.isOwnAttachment ? "拖到其他缩略图上排序" : "拖到同类型素材上排序"
        }
        guard !commit else { return }
        model.canvasDropBridge.updateHover(workspacePoint: onCanvas ? point : nil, isMediaPayload: true)
        model.activePanelMediaDrag = ActivePanelMediaDrag(
            payload: source, previewImage: model.thumbnails[source.urlOrText] ?? model.outputThumbnails[source.urlOrText],
            workspacePoint: point, actionHint: hint, target: onCanvas ? nil : target
        )
    }
}
