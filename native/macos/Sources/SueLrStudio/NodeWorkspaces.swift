import AppKit
import StudioCore
import SwiftUI

// MARK: - Context Models for Node-Card Fullscreen Workspaces

struct NodeImageWorkspaceContext: Identifiable {
    let id = UUID()
    let nodeId: String
    let nodeLabel: String
    let initialIndex: Int
}

struct TextWorkspaceContext: Identifiable {
    let id = UUID()
    let nodeId: String
    let title: String
    let fieldKind: FieldKind
    let readOnly: Bool

    enum FieldKind {
        case ioText
        case aiPrompt
        case outputText(String)
    }
}

struct ImageWorkspaceGalleryItem: Identifiable {
    let id: String
    let title: String
    let url: String
    let data: Data?
    let image: NSImage?
    var attachment: WorkflowFileAttachment? = nil
}

struct EnhancementPreset: Identifiable {
    let id: String
    let label: String
    let symbol: String
    let mode: AIPrimaryMode
    let extraData: [String: JSONValue]
}

// MARK: - 1. Fullscreen Node Image Workspace (mirrors ImagePreviewModal + ImagePreviewTools)

struct NodeImageWorkspaceSheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let context: NodeImageWorkspaceContext
    let onDismiss: () -> Void

    @State private var activeIndex = 0
    @State private var compareMode = false
    @State private var compareLayout: CompareLayout = .slider
    @State private var compareIndexA = 0
    @State private var compareIndexB = 1
    @State private var sliderRatio: CGFloat = 0.5
    @State private var zoomScale: CGFloat = 1.0
    @State private var panOffset: CGSize = .zero
    @State private var dragStartPan: CGSize = .zero
    @State private var busyMessage: String?
    @State private var statusNotice: String?
    @State private var pendingEnhancement: EnhancementPreset?
    @State private var enhancementModelId: String = ""
    @State private var enhancementPrompt: String = ""

    private enum CompareLayout: String, CaseIterable {
        case slider = "滑动"
        case sideBySide = "并排"
    }

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private var gallery: [ImageWorkspaceGalleryItem] {
        model.buildImageWorkspaceGallery(for: context.nodeId)
    }

    private var currentItem: ImageWorkspaceGalleryItem? {
        guard !gallery.isEmpty else { return nil }
        return gallery[min(max(0, activeIndex), gallery.count - 1)]
    }

    private let enhancements: [EnhancementPreset] = [
        EnhancementPreset(
            id: "upscale-2x",
            label: "高清放大 2x",
            symbol: "arrow.up.left.and.arrow.down.right",
            mode: .image,
            extraData: [
                "imageTaskMode": .string("upscale"),
                "upscaleScale": .string("2x"),
                "upscaleMode": .string("faithful"),
                "prompt": .string("忠实提升参考图清晰度与材质锐度，保持主体轮廓、配色与文字完全不变。"),
            ]
        ),
        EnhancementPreset(
            id: "upscale-4x",
            label: "创意超分 4x",
            symbol: "wand.and.stars",
            mode: .image,
            extraData: [
                "imageTaskMode": .string("upscale"),
                "upscaleScale": .string("4x"),
                "upscaleMode": .string("creative"),
                "prompt": .string("4倍创意超清放大参考图，丰富材质纹理与光影细节，保持构图一致。"),
            ]
        ),
        EnhancementPreset(
            id: "remove-bg",
            label: "智能抠图",
            symbol: "scissors",
            mode: .image,
            extraData: [
                "imageTaskMode": .string("remove-bg"),
                "background": .string("transparent"),
                "output_format": .string("png"),
                "prompt": .string("精准抠出参考图主体，边缘干净无白边，输出透明背景 PNG。"),
            ]
        ),
        EnhancementPreset(
            id: "reverse-prompt",
            label: "反推提示词",
            symbol: "sparkles",
            mode: .chat,
            extraData: [
                "textPreset": .string("reverse-prompt"),
                "systemPrompt": .string("请详细反推这张图片的主体构图、材质质感、布光方式、色彩搭配与画面风格，输出可直接用于 AI 生图的中文提示词。"),
            ]
        ),
    ]

    private let controlMaps: [(kind: String, label: String, symbol: String)] = [
        ("lineart", "线稿 (Lineart)", "pencil.tip"),
        ("canny", "边缘图 (Canny)", "viewfinder"),
        ("depth", "深度图 (Depth)", "mountain.2"),
        ("pose-guide", "轮廓姿态 (Pose)", "figure.stand"),
        ("palette", "主色卡 (Palette)", "paintpalette"),
    ]

    var body: some View {
        VStack(spacing: 0) {
            headerBar
            Divider()
            ZStack {
                stageView
                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                if let pending = pendingEnhancement {
                    enhancementConfirmOverlay(preset: pending)
                }
            }
            Divider()
            bottomToolbar
        }
        .frame(minWidth: 720, idealWidth: 940, minHeight: 460, idealHeight: 610)
        .onAppear {
            activeIndex = min(max(0, context.initialIndex), max(0, gallery.count - 1))
            compareIndexA = activeIndex
            compareIndexB = gallery.count > 1 ? (activeIndex + 1) % gallery.count : 0
        }
    }

    private var headerBar: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(context.nodeLabel) · 大图工作室")
                    .font(.headline)
                if let item = currentItem {
                    HStack(spacing: 8) {
                        Text(item.title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        if let rep = item.image?.representations.first, rep.pixelsWide > 0, rep.pixelsHigh > 0 {
                            Text("\(rep.pixelsWide) × \(rep.pixelsHigh) px")
                                .font(.caption2.monospaced())
                                .foregroundStyle(.secondary)
                        }
                        if gallery.count > 1 {
                            Text("\(activeIndex + 1) / \(gallery.count)")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }

            Spacer(minLength: 0)
            ScrollView(.horizontal) {
                headerTools
            }
            .defaultScrollAnchor(.trailing)
            .scrollIndicators(.hidden)
            Button("关闭", action: onDismiss)
                .keyboardShortcut(.cancelAction)
                .controlSize(.small)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private var headerTools: some View {
        HStack(spacing: 12) {
            HStack(spacing: 4) {
                Button {
                    zoomScale = max(0.5, zoomScale / 1.25)
                    if zoomScale <= 1.0 { panOffset = .zero; dragStartPan = .zero }
                } label: { Image(systemName: "minus.magnifyingglass") }
                .controlSize(.small)
                .help("缩小")

                Button(zoomScale == 1.0 ? "适应" : "\(Int((zoomScale * 100).rounded()))%") {
                    zoomScale = 1.0
                    panOffset = .zero
                    dragStartPan = .zero
                }
                .controlSize(.small)
                .buttonStyle(.bordered)
                .help("恢复适应窗口")

                Button {
                    zoomScale = min(8.0, zoomScale * 1.25)
                } label: { Image(systemName: "plus.magnifyingglass") }
                .controlSize(.small)
                .help("放大")
            }

            if gallery.count >= 2 {
                Button {
                    compareMode.toggle()
                    if compareMode {
                        compareIndexA = activeIndex
                        compareIndexB = (activeIndex + 1) % gallery.count
                    }
                } label: {
                    Label(compareMode ? "退出对比" : "对比", systemImage: "square.split.2x1")
                }
                .controlSize(.small)
                .buttonStyle(.bordered)
                .tint(compareMode ? palette.accent : .secondary)

                if compareMode {
                    Picker("对比布局", selection: $compareLayout) {
                        ForEach(CompareLayout.allCases, id: \.self) { layout in
                            Text(layout.rawValue).tag(layout)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .frame(width: 112)
                }
            }

            if let item = currentItem {
                if let node = model.preview?.document.nodes.first(where: { $0.id == context.nodeId }),
                   node.normalizedType == "ai",
                   let activeVer = model.results.activeVersion(for: node.id),
                   activeVer.items.count > 1,
                   let matchIdx = activeVer.items.firstIndex(where: { $0.mediaURL == item.url }) {
                    let subset = node.selectedOutputIndices(totalCount: activeVer.items.count)
                    let isIncluded = subset == nil || subset?.contains(matchIdx) == true
                    Button {
                        model.toggleSelectedOutputIndex(matchIdx, totalCount: activeVer.items.count, for: node.id)
                    } label: {
                        Label(
                            isIncluded ? "下传此图" : "已跳过下传",
                            systemImage: isIncluded ? "checkmark.circle.fill" : "circle"
                        )
                    }
                    .controlSize(.small)
                    .buttonStyle(.bordered)
                    .tint(isIncluded ? palette.accent : .secondary)
                    .help("勾选是否将当前图片传给下游节点（未全选时卡片顶栏显示「传 N/M」）")
                }

                Button("复制", systemImage: "doc.on.doc") {
                    copyImageToClipboard(item)
                }
                .controlSize(.small)

                Button("下载", systemImage: "square.and.arrow.down") {
                    saveImageToDisk(item)
                }
                .controlSize(.small)
            }

        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    @ViewBuilder
    private var stageView: some View {
        if gallery.isEmpty {
            ContentUnavailableView("当前节点暂无可预览图片", systemImage: "photo")
        } else if compareMode && gallery.count >= 2 {
            compareStageView
        } else if let item = currentItem, let img = item.image {
            ZStack {
                Image(nsImage: img)
                    .resizable()
                    .scaledToFit()
                    .scaleEffect(zoomScale)
                    .offset(panOffset)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipped()
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture()
                            .onChanged { value in
                                guard zoomScale > 1.01 else { return }
                                panOffset = CGSize(
                                    width: dragStartPan.width + value.translation.width,
                                    height: dragStartPan.height + value.translation.height
                                )
                            }
                            .onEnded { _ in dragStartPan = panOffset }
                    )
                    .padding(18)

                if gallery.count > 1 {
                    HStack {
                        Button {
                            stepImage(-1)
                        } label: {
                            Image(systemName: "chevron.left")
                                .font(.title3.bold())
                                .frame(width: 34, height: 34)
                                .background(palette.floatingSurface.opacity(0.88))
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .keyboardShortcut(.leftArrow, modifiers: [])

                        Spacer()

                        Button {
                            stepImage(1)
                        } label: {
                            Image(systemName: "chevron.right")
                                .font(.title3.bold())
                                .frame(width: 34, height: 34)
                                .background(palette.floatingSurface.opacity(0.88))
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .keyboardShortcut(.rightArrow, modifiers: [])
                    }
                    .padding(.horizontal, 18)
                }
            }
        } else {
            ProgressView("正在加载原图…")
        }
    }

    @ViewBuilder
    private var compareStageView: some View {
        let itemA = gallery[min(max(0, compareIndexA), gallery.count - 1)]
        let itemB = gallery[min(max(0, compareIndexB), gallery.count - 1)]
        VStack(spacing: 10) {
            HStack(spacing: 12) {
                Picker("A", selection: $compareIndexA) {
                    ForEach(Array(gallery.enumerated()), id: \.element.id) { idx, g in
                        Text("A · #\(idx + 1) \(g.title)").tag(idx)
                    }
                }
                .labelsHidden()
                .frame(maxWidth: 210)
                Spacer()
                Picker("B", selection: $compareIndexB) {
                    ForEach(Array(gallery.enumerated()), id: \.element.id) { idx, g in
                        Text("B · #\(idx + 1) \(g.title)").tag(idx)
                    }
                }
                .labelsHidden()
                .frame(maxWidth: 210)
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)

            if let imgA = itemA.image, let imgB = itemB.image {
                if compareLayout == .slider {
                    GeometryReader { geo in
                        let splitX = geo.size.width * sliderRatio
                        ZStack(alignment: .leading) {
                            Image(nsImage: imgB).resizable().scaledToFit().scaleEffect(zoomScale).offset(panOffset)
                                .frame(width: geo.size.width, height: geo.size.height)
                            Image(nsImage: imgA).resizable().scaledToFit().scaleEffect(zoomScale).offset(panOffset)
                                .frame(width: geo.size.width, height: geo.size.height)
                                .mask(HStack(spacing: 0) { Rectangle().frame(width: max(0, splitX)); Spacer(minLength: 0) })
                            Rectangle().fill(Color.white).frame(width: 2, height: geo.size.height)
                                .shadow(color: .black.opacity(0.6), radius: 3)
                                .position(x: splitX, y: geo.size.height / 2)
                            Circle().fill(Color.white).frame(width: 28, height: 28)
                                .overlay(Image(systemName: "arrow.left.and.right").font(.system(size: 11, weight: .bold)).foregroundStyle(.black))
                                .shadow(color: .black.opacity(0.45), radius: 5)
                                .position(x: splitX, y: geo.size.height / 2)
                        }
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture(minimumDistance: 0)
                                .onChanged { value in
                                    sliderRatio = min(0.98, max(0.02, value.location.x / max(1, geo.size.width)))
                                }
                        )
                    }
                    .padding(14)
                } else {
                    HStack(spacing: 12) {
                        Image(nsImage: imgA).resizable().scaledToFit().scaleEffect(zoomScale).offset(panOffset)
                            .frame(maxWidth: .infinity, maxHeight: .infinity).clipped()
                        Divider()
                        Image(nsImage: imgB).resizable().scaledToFit().scaleEffect(zoomScale).offset(panOffset)
                            .frame(maxWidth: .infinity, maxHeight: .infinity).clipped()
                    }
                    .padding(14)
                }
            }
        }
    }

    // Bottom toolbar mirroring ImagePreviewTools.tsx (AI 增强 + 切拼·提取 + 缩略图胶片条)
    private var bottomToolbar: some View {
        VStack(spacing: 8) {
            if let busyMessage {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(busyMessage).font(.caption)
                }
            } else if let statusNotice {
                Text(statusNotice)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(palette.accent)
            }

            HStack(spacing: 10) {
                // 1. AI 增强 menu
                Menu {
                    ForEach(enhancements) { preset in
                        Button(preset.label, systemImage: preset.symbol) {
                            beginEnhancement(preset)
                        }
                    }
                } label: {
                    Label("AI 增强", systemImage: "sparkles")
                }
                .menuStyle(.borderedButton)
                .disabled(busyMessage != nil || model.isRunning || currentItem == nil)
                .help("派生已连接的 AI 节点执行高清放大、智能抠图或反推提示词")

                // 2. 切拼·提取 menu (Live backend Sharp/ControlMap APIs!)
                Menu {
                    Button("切四宫格 (2×2)", systemImage: "square.grid.2x2") {
                        runSplitGrid(size: 2, label: "四宫格切图")
                    }
                    Button("切九宫格 (3×3)", systemImage: "square.grid.3x3") {
                        runSplitGrid(size: 3, label: "九宫格切图")
                    }
                    if gallery.count > 1 {
                        Button("多图拼图（\(min(gallery.count, 16)) 张）", systemImage: "square.stack") {
                            runStitchImages()
                        }
                    }
                    Divider()
                    Section("结构控制图提取") {
                        ForEach(controlMaps, id: \.kind) { cmap in
                            Button("提取\(cmap.label)", systemImage: cmap.symbol) {
                                runControlMap(kind: cmap.kind, label: cmap.label)
                            }
                        }
                    }
                } label: {
                    Label("切拼·提取", systemImage: "square.grid.3x3")
                }
                .menuStyle(.borderedButton)
                .disabled(busyMessage != nil || currentItem == nil)
                .help("宫格切图、多图拼接与线稿/边缘/深度/姿态/主色卡提取，结果自动派生为新 IO 节点")

                // 3. M2 Native Image Studio entrypoints (Draw / Color / Inpaint / Erase / Outpaint)
                Menu {
                    Button("绘制与合成（多图层画板）", systemImage: "paintbrush.pointed") {
                        model.openImageStudio(for: context.nodeId, initialTab: .draw, initialImageIndex: activeIndex)
                    }
                    if gallery.count > 1 {
                        Button("将全部图片打开为图层", systemImage: "square.stack") {
                            model.openSingleNodeImageLayers(context.nodeId)
                        }
                        .disabled(gallery.contains { $0.data == nil })
                    }
                    Button("专业调色（曲线 / 色轮 / LUT）", systemImage: "slider.horizontal.3") {
                        model.openImageStudio(for: context.nodeId, initialTab: .color, initialImageIndex: activeIndex)
                    }
                    Divider()
                    Button("局部重绘（蒙版画笔）", systemImage: "wand.and.rays") {
                        model.openImageStudio(for: context.nodeId, initialTab: .inpaint, initialImageIndex: activeIndex, inpaintMode: .inpaint)
                    }
                    Button("智能消除（涂抹去物）", systemImage: "eraser") {
                        model.openImageStudio(for: context.nodeId, initialTab: .inpaint, initialImageIndex: activeIndex, inpaintMode: .erase)
                    }
                    Button("自由扩图（拖边扩展画幅）", systemImage: "arrow.up.left.and.arrow.down.right") {
                        model.openImageStudio(for: context.nodeId, initialTab: .outpaint, initialImageIndex: activeIndex)
                    }
                } label: {
                    Label("图像工作室", systemImage: "slider.horizontal.3")
                }
                .menuStyle(.borderedButton)
                .disabled(busyMessage != nil || currentItem == nil)
                .help("在原生图像工作室中打开当前图片，支持多图层绘制、Core Image 专业调色、局部重绘与自由扩图")

                Spacer()

                // Thumbnail filmstrip when 2+ images
                if gallery.count > 1 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(Array(gallery.enumerated()), id: \.element.id) { idx, item in
                                Button {
                                    activeIndex = idx
                                    zoomScale = 1.0
                                    panOffset = .zero
                                } label: {
                                    if let img = item.image {
                                        Image(nsImage: img)
                                            .resizable()
                                            .scaledToFill()
                                            .frame(width: 34, height: 34)
                                            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                            .overlay(
                                                RoundedRectangle(cornerRadius: 6, style: .continuous)
                                                    .stroke(activeIndex == idx ? palette.accent : Color.clear, lineWidth: 2)
                                            )
                                    }
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .frame(maxWidth: 320, maxHeight: 38)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
    }

    private func enhancementConfirmOverlay(preset: EnhancementPreset) -> some View {
        let probeNode = WorkflowNode(id: "_enh", type: "ai", version: 1, position: WorkflowPosition(x: 0, y: 0), data: ["mode": .string(preset.mode.rawValue)], ui: [:])
        let options = model.catalog.options(for: probeNode)
        return ZStack {
            Color.black.opacity(0.35)
            FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 18) {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Label(preset.label, systemImage: preset.symbol).font(.headline)
                        Spacer()
                        Button("取消") { pendingEnhancement = nil }.controlSize(.small)
                    }
                    Text("将自动派生一个已连线的 AI 节点并立即执行：")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Picker("使用模型", selection: $enhancementModelId) {
                        if options.isEmpty {
                            Text("请先在模型设置中启用\(preset.mode.title)模型").tag("")
                        } else {
                            ForEach(options) { opt in
                                Text("\(opt.label) · \(opt.endpointLabel)").tag(opt.id)
                            }
                        }
                    }
                    TextEditor(text: $enhancementPrompt)
                        .font(.callout)
                        .frame(height: 80)
                        .padding(4)
                        .background(Color(nsColor: .textBackgroundColor))
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                    HStack {
                        Spacer()
                        Button("开始执行") {
                            guard let item = currentItem else { return }
                            pendingEnhancement = nil
                            onDismiss()
                            Task {
                                await model.deriveAndRunEnhancement(
                                    fromNodeId: context.nodeId,
                                    imageItem: item,
                                    preset: preset,
                                    modelId: enhancementModelId,
                                    prompt: enhancementPrompt
                                )
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(palette.accent)
                        .disabled(enhancementModelId.isEmpty)
                    }
                }
                .padding(18)
            }
            .frame(width: 440)
        }
    }

    private func beginEnhancement(_ preset: EnhancementPreset) {
        let probeNode = WorkflowNode(id: "_enh", type: "ai", version: 1, position: WorkflowPosition(x: 0, y: 0), data: ["mode": .string(preset.mode.rawValue)], ui: [:])
        let options = model.catalog.options(for: probeNode)
        enhancementModelId = options.first?.id ?? ""
        enhancementPrompt = preset.extraData["prompt"]?.stringValue ?? preset.extraData["systemPrompt"]?.stringValue ?? ""
        pendingEnhancement = preset
    }

    private func runSplitGrid(size: Int, label: String) {
        guard let item = currentItem else { return }
        busyMessage = "正在处理\(label)…"
        statusNotice = nil
        Task {
            defer { busyMessage = nil }
            do {
                let msg = try await model.runImageSplitGrid(fromNodeId: context.nodeId, imageItem: item, rows: size, cols: size, label: label)
                statusNotice = msg
            } catch {
                statusNotice = "失败：\(error.localizedDescription)"
            }
        }
    }

    private func runStitchImages() {
        busyMessage = "正在拼接多图…"
        statusNotice = nil
        Task {
            defer { busyMessage = nil }
            do {
                let msg = try await model.runImageStitch(fromNodeId: context.nodeId, items: Array(gallery.prefix(16)))
                statusNotice = msg
            } catch {
                statusNotice = "失败：\(error.localizedDescription)"
            }
        }
    }

    private func runControlMap(kind: String, label: String) {
        guard let item = currentItem else { return }
        busyMessage = "正在提取\(label)…"
        statusNotice = nil
        Task {
            defer { busyMessage = nil }
            do {
                let msg = try await model.runImageControlMap(fromNodeId: context.nodeId, imageItem: item, kind: kind, label: label)
                statusNotice = msg
            } catch {
                statusNotice = "失败：\(error.localizedDescription)"
            }
        }
    }

    private func stepImage(_ delta: Int) {
        guard gallery.count > 1 else { return }
        activeIndex = (activeIndex + delta + gallery.count) % gallery.count
        zoomScale = 1.0
        panOffset = .zero
        dragStartPan = .zero
    }

    private func copyImageToClipboard(_ item: ImageWorkspaceGalleryItem) {
        guard let img = item.image else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.writeObjects([img])
        statusNotice = "已复制图片到剪贴板"
    }

    private func saveImageToDisk(_ item: ImageWorkspaceGalleryItem) {
        let panel = NSSavePanel()
        panel.title = "保存图片到本地"
        panel.nameFieldStringValue = WorkflowArchiveInspector.safeArchiveName(item.title) + (item.title.contains(".") ? "" : ".png")
        guard panel.runModal() == .OK, let dest = panel.url else { return }
        if let data = item.data {
            try? data.write(to: dest, options: .atomic)
            statusNotice = "已保存到 \(dest.lastPathComponent)"
        } else if let tiff = item.image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
            try? png.write(to: dest, options: .atomic)
            statusNotice = "已保存到 \(dest.lastPathComponent)"
        }
    }
}

// MARK: - 2. Fullscreen Text & Markdown Workspace (mirrors LongTextEditorModal + TextWorkspace.tsx)

struct TextWorkspaceSheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let context: TextWorkspaceContext
    let onDismiss: () -> Void

    @State private var textValue: String = ""
    @State private var viewMode: WorkspaceMode = .split
    @State private var showOutline = false
    @State private var showFindBar = false
    @State private var findQuery = ""
    @State private var fontSize: CGFloat = 14
    @State private var optimizing = false
    @State private var notice: String?
    @State private var contentWidth: CGFloat = 680

    private enum WorkspaceMode: String, CaseIterable {
        case edit = "编辑"
        case split = "分屏"
        case preview = "预览"
    }

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    private var headings: [(level: Int, title: String)] {
        textValue.components(separatedBy: "\n").compactMap { line in
            let t = line.trimmingCharacters(in: .whitespaces)
            if t.hasPrefix("### ") { return (3, String(t.dropFirst(4))) }
            if t.hasPrefix("## ") { return (2, String(t.dropFirst(3))) }
            if t.hasPrefix("# ") { return (1, String(t.dropFirst(2))) }
            return nil
        }
    }

    private var matchCount: Int {
        let q = findQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return 0 }
        return textValue.lowercased().components(separatedBy: q.lowercased()).count - 1
    }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            if !context.readOnly && viewMode != .preview {
                Divider()
                markdownFormatToolbar
            }
            if showFindBar {
                Divider()
                findBar
            }
            Divider()
            HStack(spacing: 0) {
                if showOutline {
                    outlineSidebar
                    Divider()
                }
                workspaceContent
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { contentWidth = $0 }
            }
            Divider()
            footerStatsBar
        }
        .frame(minWidth: 680, idealWidth: 920, minHeight: 480, idealHeight: 620)
        .onAppear {
            textValue = loadInitialText()
            viewMode = context.readOnly ? .preview : .split
        }
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            Text(context.title).font(.headline).lineLimit(1)
                .frame(minWidth: 100, alignment: .leading)

            Spacer()

            if !context.readOnly {
                StudioSegmentedControl(
                    options: WorkspaceMode.allCases.map { .init(value: $0, label: $0.rawValue) },
                    selection: $viewMode,
                    isDark: model.isDarkAppearance
                )
                .frame(width: 176)
            } else {
                StudioSegmentedControl(
                    options: [.init(value: WorkspaceMode.preview, label: "预览"), .init(value: WorkspaceMode.edit, label: "原文")],
                    selection: $viewMode,
                    isDark: model.isDarkAppearance
                )
                .frame(width: 124)
            }

            Button {
                showOutline.toggle()
            } label: {
                Label("大纲", systemImage: "list.bullet.indent")
            }
            .controlSize(.small)
            .buttonStyle(.bordered)
            .tint(showOutline ? palette.accent : .secondary)

            Button {
                showFindBar.toggle()
            } label: {
                Label("查找", systemImage: "magnifyingglass")
            }
            .controlSize(.small)
            .buttonStyle(.bordered)
            .keyboardShortcut("f", modifiers: [.command])

            HStack(spacing: 2) {
                Button("A-") { fontSize = max(12, fontSize - 1) }.controlSize(.small)
                Button("A+") { fontSize = min(22, fontSize + 1) }.controlSize(.small)
            }

            Button("复制", systemImage: "doc.on.doc") {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(textValue, forType: .string)
                notice = "已复制全文"
            }
            .controlSize(.small)

            Button("导出", systemImage: "square.and.arrow.up") {
                exportTextFile()
            }
            .controlSize(.small)

            Button("完成", action: {
                commitIfEditable()
                onDismiss()
            })
            .keyboardShortcut(.cancelAction)
            .buttonStyle(.borderedProminent)
            .tint(palette.accent)
            .controlSize(.small)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private var markdownFormatToolbar: some View {
        ScrollView(.horizontal) {
        HStack(spacing: 6) {
            formatBtn("H1") { appendPrefix("# ") }
            formatBtn("H2") { appendPrefix("## ") }
            formatBtn("H3") { appendPrefix("### ") }
            Divider().frame(height: 14)
            formatBtn("B") { wrapSelection("**", "**") }
            formatBtn("I") { wrapSelection("*", "*") }
            formatBtn("`Code`") { wrapSelection("`", "`") }
            formatBtn("代码块") { appendBlock("\n```\n\n```\n") }
            formatBtn("引用") { appendPrefix("> ") }
            formatBtn("列表") { appendPrefix("- ") }
            formatBtn("分割线") { appendBlock("\n---\n") }
            formatBtn("{ } JSON") { formatJSONIfValid() }

            Spacer()

            // Live AI Prompt Optimizer (calls backend /api/capabilities/optimize-prompt!)
            Menu {
                Button("智能润色扩写") { runOptimize(action: "enhance") }
                Button("翻译为英文提示词") { runOptimize(action: "translate-en") }
                Button("翻译为中文提示词") { runOptimize(action: "translate-zh") }
                Button("电影级光影改写") { runOptimize(action: "cinematic") }
                Button("精简提炼") { runOptimize(action: "concise") }
            } label: {
                if optimizing {
                    Label("AI 优化中…", systemImage: "sparkles")
                } else {
                    Label("AI 优化提示词", systemImage: "sparkles")
                }
            }
            .menuStyle(.borderedButton)
            .controlSize(.small)
            .disabled(optimizing || textValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(.horizontal, 16)
        }
        .padding(.vertical, 6)
    }

    private var findBar: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("查找文本…", text: $findQuery)
                .textFieldStyle(.roundedBorder)
                .frame(maxWidth: 260)
            Text(findQuery.isEmpty ? "" : "共找到 \(matchCount) 处匹配")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()
            Button("关闭查找") {
                findQuery = ""
                showFindBar = false
            }
            .controlSize(.small)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
    }

    private var outlineSidebar: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text("目录大纲").font(.caption.bold()).foregroundStyle(.secondary)
                if headings.isEmpty {
                    Text("未检测到 Markdown 标题（# / ## / ###）")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(Array(headings.enumerated()), id: \.offset) { _, h in
                        Button {
                            findQuery = h.title
                            showFindBar = true
                            notice = "已定位大纲「\(h.title)」"
                        } label: {
                            Text(h.title)
                                .font(.caption)
                                .foregroundStyle(.primary)
                                .padding(.leading, CGFloat((h.level - 1) * 10))
                                .padding(.vertical, 3)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .lineLimit(2)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(width: 200)
        .background(palette.inspectorBackground)
    }

    @ViewBuilder
    private var workspaceContent: some View {
        switch viewMode {
        case .edit:
            editorPane
        case .preview:
            StructuredTextPreview(text: textValue, isDark: model.isDarkAppearance)
                .padding(12)
        case .split:
            if contentWidth < 625 {
                VSplitView {
                    editorPane.frame(minHeight: 110)
                    StructuredTextPreview(text: textValue, isDark: model.isDarkAppearance)
                        .padding(10)
                        .frame(minHeight: 110)
                }
            } else {
                HSplitView {
                    editorPane.frame(minWidth: 280)
                    StructuredTextPreview(text: textValue, isDark: model.isDarkAppearance)
                        .padding(10)
                        .frame(minWidth: 280)
                }
            }
        }
    }

    private var editorPane: some View {
        Group {
            if context.readOnly {
                ScrollView([.vertical, .horizontal]) {
                    Text(textValue)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                TextEditor(text: $textValue)
                    .onChange(of: textValue) { _, _ in commitIfEditable() }
            }
        }
        .font(.system(size: fontSize, design: .monospaced))
        .padding(10)
    }

    private var footerStatsBar: some View {
        let lines = textValue.isEmpty ? 0 : textValue.components(separatedBy: "\n").count
        let mins = max(1, Int(ceil(Double(textValue.count) / 400.0)))
        return HStack(spacing: 12) {
            Text("\(textValue.count) 字符 · \(lines) 行 · 约 \(mins) 分钟阅读")
                .font(.caption)
                .foregroundStyle(.secondary)
            if let notice {
                Text("· \(notice)").font(.caption).foregroundStyle(palette.accent)
            }
            Spacer()
            if !context.readOnly {
                Text("实时同步至画布节点").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private func formatBtn(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .controlSize(.small)
            .buttonStyle(.bordered)
    }

    private func appendPrefix(_ prefix: String) {
        if textValue.isEmpty || textValue.hasSuffix("\n") {
            textValue += prefix
        } else {
            textValue += "\n" + prefix
        }
    }

    private func wrapSelection(_ left: String, _ right: String) {
        textValue += "\(left)文本\(right)"
    }

    private func appendBlock(_ block: String) {
        textValue += block
    }

    private func formatJSONIfValid() {
        let trimmed = textValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let data = trimmed.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data),
              let pretty = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys]),
              let str = String(data: pretty, encoding: .utf8) else {
            notice = "当前文本不是合法 JSON"
            return
        }
        textValue = str
        commitIfEditable()
        notice = "已格式化 JSON"
    }

    private func loadInitialText() -> String {
        switch context.fieldKind {
        case .ioText:
            return model.preview?.document.nodes.first(where: { $0.id == context.nodeId })?.ioText ?? ""
        case .aiPrompt:
            guard let node = model.preview?.document.nodes.first(where: { $0.id == context.nodeId }) else { return "" }
            return node.data[node.promptField]?.stringValue ?? ""
        case .outputText(let text):
            return text
        }
    }

    private func commitIfEditable() {
        guard !context.readOnly else { return }
        switch context.fieldKind {
        case .ioText:
            model.updateIOText(context.nodeId, text: textValue)
        case .aiPrompt:
            model.updatePromptInline(context.nodeId, text: textValue)
        case .outputText:
            break
        }
    }

    private func runOptimize(action: String) {
        optimizing = true
        notice = "正在调用模型优化提示词…"
        let mode: String
        if let node = model.preview?.document.nodes.first(where: { $0.id == context.nodeId }), node.normalizedType == "ai" {
            mode = node.aiPrimaryMode == .video ? "video" : (node.aiPrimaryMode == .chat ? "chat" : "image")
        } else {
            mode = "image"
        }
        Task {
            defer { optimizing = false }
            do {
                let result = try await model.optimizePromptViaEngine(prompt: textValue, targetMode: mode, action: action)
                textValue = result
                commitIfEditable()
                notice = "已完成 AI 优化"
            } catch {
                notice = "优化失败：\(error.localizedDescription)"
            }
        }
    }

    private func exportTextFile() {
        let panel = NSSavePanel()
        panel.title = "导出文本文件"
        let trimmed = textValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let ext = (trimmed.hasPrefix("{") || trimmed.hasPrefix("[")) ? "json" : "md"
        panel.nameFieldStringValue = WorkflowArchiveInspector.safeArchiveName(context.title) + ".\(ext)"
        guard panel.runModal() == .OK, let dest = panel.url else { return }
        try? Data(textValue.utf8).write(to: dest, options: .atomic)
        notice = "已导出 \(dest.lastPathComponent)"
    }
}
