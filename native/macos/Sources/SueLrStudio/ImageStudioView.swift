import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

// MARK: - Launch Context for Fullscreen Native Image Studio

struct ImageStudioLaunchContext: Identifiable {
    let id = UUID()
    let sourceNodeId: String?
    let nodeLabel: String
    let isSketch: Bool
    let images: [ImageWorkspaceGalleryItem]
    let initialImageIndex: Int
    let initialLayers: [(name: String, data: Data)]?
    let initialTab: ImageStudioTab
    let initialInpaintTaskMode: ImageStudioInpaintTaskMode
}

struct ImageStudioAiEditRequest {
    let taskMode: String // "inpaint" | "erase" | "outpaint"
    let basePNG: Data
    let maskPNG: Data
    let prompt: String
    let ratio: String?
}

// MARK: - Main Native Image Studio View (Draw + Color + Inpaint + Outpaint)

struct ImageStudioView: View {
    @ObservedObject var model: WorkspaceViewModel
    let context: ImageStudioLaunchContext
    let onDismiss: () -> Void

    @State private var document: ImageStudioDocument
    @State private var activeTab: ImageStudioTab
    @State private var activeTool: ImageStudioTool = .brush
    @State private var compareMode: ImageStudioCompareMode = .single
    @State private var selectedImageIndex: Int

    // Tool options
    @State private var brushSize: CGFloat = 26
    @State private var brushOpacity: Double = 1.0
    @State private var stabilization: Double = 25
    @State private var paintColor: ImageStudioColor
    @State private var gradientEndColor: ImageStudioColor = ImageStudioColor(hex: "#ffffff")
    @State private var shapeKind: ImageStudioShapeKind = .rectangle
    @State private var shapeStrokeWidth: CGFloat = 4
    @State private var shapeFilled: Bool = false
    @State private var shapeFillColor: ImageStudioColor = ImageStudioColor(hex: "#ffffff")
    @State private var shapeSides: Int = 5
    @State private var selectionShape: ImageStudioSelectionShape = .rectangle
    @State private var selectionOp: ImageStudioSelectionOp = .replace
    @State private var selectionFeather: Double = 0
    @State private var magicWandTolerance: Int = 28
    @State private var fillTolerance: Int = 28

    // Crop / Resize / Transform / Text
    @State private var cropRect: ImageStudioCropRect?
    @State private var transformFrame: ImageStudioTransformFrame?
    @State private var showingResizePopover = false
    @State private var resizeMode: String = "canvas" // canvas | image | layer
    @State private var resizeWText: String = "768"
    @State private var resizeHText: String = "768"
    @State private var resizeLockAspect: Bool = true
    @State private var pendingTextPoint: CGPoint?
    @State private var textInputDraft: String = ""
    @State private var textFontSize: CGFloat = 36
    @State private var textBold: Bool = false

    // Color Grading state
    @State private var colorGrading: ImageStudioColorGradingParams = .default
    @State private var showClippingWarning: Bool = false
    @State private var wbPickerActive: Bool = false
    @State private var cubeLut: CubeLutState?
    @State private var refTransfer: ReferenceColorTransfer?
    @State private var customPresets: [ImageStudioColorPreset] = []
    @State private var histogram: ImageHistogramData = .empty

    // Inpaint & Outpaint state
    @State private var inpaintTaskMode: ImageStudioInpaintTaskMode
    @State private var aiEditPrompt: String = ""
    @State private var outpaintRatio: String = "自由"
    @State private var outpaintExpand: ImageStudioOutpaintExpand = .zero
    @State private var isRunningAiEdit: Bool = false

    // Layer rename / Render cache / UI feedback
    @State private var renamingLayerId: String?
    @State private var layerNameDraft: String = ""
    @State private var renderedDisplay: CGImage
    @State private var renderedBefore: CGImage?
    @State private var renderedMaskOverlay: CGImage?
    @State private var zoomPercent: Int = 100
    @State private var viewportCommandToken: Int = 0
    @State private var requestedZoomAction: ImageStudioCanvasView.StageZoomAction?
    @State private var statusBanner: String?
    @State private var errorBanner: String?
    @State private var renderRevision: Int = 0

    private let colorSwatches: [String] = [
        "#111111", "#ffffff", "#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899",
    ]
    private let outpaintRatios: [String] = ["自由", "16:9", "9:16", "4:3", "3:4", "1:1", "21:9"]
    private let cropRatioPresets: [(String, Double?)] = [
        ("自由", nil), ("1:1", 1.0), ("4:3", 4.0 / 3.0), ("3:4", 3.0 / 4.0), ("16:9", 16.0 / 9.0), ("9:16", 9.0 / 16.0),
    ]

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }

    init(model: WorkspaceViewModel, context: ImageStudioLaunchContext, onDismiss: @escaping () -> Void) {
        self.model = model
        self.context = context
        self.onDismiss = onDismiss

        let doc: ImageStudioDocument
        if let multi = context.initialLayers, !multi.isEmpty,
           let created = try? ImageStudioDocument.fromMultipleImages(multi) {
            doc = created
        } else if !context.isSketch, !context.images.isEmpty {
            let safeIdx = min(max(0, context.initialImageIndex), context.images.count - 1)
            if let data = context.images[safeIdx].data,
               let created = try? ImageStudioDocument.fromImageData(data, layerName: context.images[safeIdx].title) {
                doc = created
            } else {
                doc = ImageStudioDocument.blankSketch()
            }
        } else {
            doc = ImageStudioDocument.blankSketch()
        }

        _document = State(initialValue: doc)
        _activeTab = State(initialValue: context.initialTab)
        _selectedImageIndex = State(initialValue: min(max(0, context.initialImageIndex), max(0, context.images.count - 1)))
        _paintColor = State(initialValue: ImageStudioColor(hex: context.isSketch ? "#18181b" : "#ff375f"))
        _inpaintTaskMode = State(initialValue: context.initialInpaintTaskMode)
        let initialImg = doc.renderComposite(includeMaskOverlay: false, excludeMaskLayer: true, applyGrading: false)
        _renderedDisplay = State(initialValue: initialImg)
        _renderedBefore = State(initialValue: initialImg)
        _resizeWText = State(initialValue: String(doc.width))
        _resizeHText = State(initialValue: String(doc.height))
    }

    var body: some View {
        VStack(spacing: 0) {
            topHeaderBar
            Divider()
            if activeTab == .draw || activeTab == .inpaint {
                toolOptionsBar
                Divider()
            }
            HStack(spacing: 0) {
                if activeTab == .draw {
                    leftToolRail
                    Divider()
                }
                ZStack {
                    ImageStudioCanvasView(
                        displayImage: renderedDisplay,
                        beforeImage: renderedBefore,
                        maskOverlayImage: renderedMaskOverlay,
                        selectionMask: document.selection,
                        canvasWidth: document.width,
                        canvasHeight: document.height,
                        studioTab: activeTab,
                        activeTool: activeTool,
                        compareMode: compareMode,
                        isDark: model.isDarkAppearance,
                        isSketch: document.snapshot.isSketch,
                        brushSize: brushSize,
                        brushOpacity: brushOpacity,
                        stabilization: stabilization,
                        paintColor: paintColor,
                        gradientEndColor: gradientEndColor,
                        shapeKind: shapeKind,
                        shapeStrokeWidth: shapeStrokeWidth,
                        shapeFilled: shapeFilled,
                        shapeFillColor: shapeFillColor,
                        shapeSides: shapeSides,
                        selectionShape: selectionShape,
                        wbPickerActive: wbPickerActive,
                        cropRect: cropRect,
                        transformFrame: transformFrame,
                        outpaintExpand: outpaintExpand,
                        viewportCommandToken: viewportCommandToken,
                        requestedZoomAction: requestedZoomAction,
                        onCommitStroke: handleCommitStroke,
                        onCommitShape: handleCommitShape,
                        onCommitRecognizedFreehand: handleRecognizedFreehand,
                        onCommitSelection: handleCommitSelection,
                        onMagicWandClick: handleMagicWandClick,
                        onFloodFillClick: handleFloodFillClick,
                        onCommitGradient: handleCommitGradient,
                        onSampleColor: handleSampleColor,
                        onTextPlaceClick: { pt in
                            pendingTextPoint = pt
                            textInputDraft = ""
                        },
                        onUpdateCropRect: { rect in cropRect = rect },
                        onUpdateTransformFrame: { frame in
                            transformFrame = frame
                            document.updateFreeTransform(frame)
                            refreshStagePreview()
                        },
                        onUpdateOutpaintExpand: { exp in
                            outpaintExpand = exp
                            document.outpaintExpand = exp
                            outpaintRatio = "自由"
                        },
                        onZoomPercentChanged: { pct in zoomPercent = pct }
                    )
                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                    if let textPt = pendingTextPoint {
                        inlineTextOverlay(at: textPt)
                    }

                    if let status = statusBanner {
                        VStack {
                            Spacer()
                            FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 999) {
                                HStack(spacing: 6) {
                                    Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
                                    Text(status).font(.caption.weight(.medium))
                                }
                                .padding(.horizontal, 14)
                                .padding(.vertical, 7)
                            }
                            .padding(.bottom, 16)
                        }
                    }

                    if let err = errorBanner {
                        VStack {
                            FloatingPillSurface(isDark: model.isDarkAppearance, cornerRadius: 12) {
                                HStack(spacing: 8) {
                                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.red)
                                    Text(err).font(.caption)
                                    Button("关闭") { errorBanner = nil }.controlSize(.mini)
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                            }
                            .padding(.top, 12)
                            Spacer()
                        }
                    }
                }
                Divider()
                rightInspectorPanel
            }
        }
        .frame(minWidth: 1120, minHeight: 740)
        .onAppear {
            customPresets = ColorPresetStore.loadCustomPresets(layout: model.storageLayout)
            if activeTab == .inpaint {
                _ = document.ensureMaskLayer()
                activeTool = .brush
            }
            refreshStagePreview(recomputeHistogram: true)
        }
        .onChange(of: activeTab) { _, nextTab in
            wbPickerActive = false
            cropRect = nil
            if transformFrame != nil {
                document.cancelFreeTransform()
                transformFrame = nil
            }
            if nextTab == .inpaint {
                _ = document.ensureMaskLayer()
                activeTool = .brush
            } else if nextTab == .outpaint {
                triggerZoom(.fit)
            }
            refreshStagePreview(recomputeHistogram: nextTab == .color)
        }
    }

    // MARK: - Top Header Bar

    private var topHeaderBar: some View {
        HStack(spacing: 10) {
            Button(action: onDismiss) {
                HStack(spacing: 5) {
                    Image(systemName: "chevron.left")
                    Text("返回画布")
                }
                .font(.callout.weight(.medium))
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .keyboardShortcut(.cancelAction)

            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text(context.nodeLabel.isEmpty ? "图像工作室" : "\(context.nodeLabel) · 图像工作室")
                        .font(.callout.weight(.semibold))
                        .lineLimit(1)
                    Text("\(document.width) × \(document.height)")
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.secondary.opacity(0.12))
                        .clipShape(Capsule())
                    Text(document.snapshot.colorProfileName)
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.secondary.opacity(0.08))
                        .clipShape(Capsule())
                }
            }

            Spacer(minLength: 8)

            // 4-Tab Segmented Switcher
            StudioSegmentedControl(
                options: ImageStudioTab.allCases.map { .init(value: $0, label: $0.title) },
                selection: $activeTab,
                isDark: model.isDarkAppearance
            )
            .frame(width: 344)

            Spacer(minLength: 8)

            // Compare Mode + Zoom + Undo/Redo + Project + Export
            HStack(spacing: 5) {
                Menu {
                    ForEach(ImageStudioCompareMode.allCases) { mode in
                        Button {
                            compareMode = mode
                        } label: {
                            Label(mode.title, systemImage: compareMode == mode ? "checkmark" : "rectangle.split.2x1")
                        }
                    }
                } label: {
                    Label(compareMode.title, systemImage: "rectangle.split.2x1")
                        .font(.caption)
                }
                .menuStyle(.borderlessButton)
                .frame(width: 82)
                .help("原图/效果对比视图")

                Divider().frame(height: 16)

                StudioIconButton(symbol: "minus.magnifyingglass", help: "缩小", isDark: model.isDarkAppearance, size: 26) {
                    triggerZoom(.zoomOut)
                }
                Button("\(zoomPercent)%") { triggerZoom(.fit) }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium, design: .monospaced))
                    .frame(minWidth: 42)
                    .help("点击适配画布")
                StudioIconButton(symbol: "plus.magnifyingglass", help: "放大", isDark: model.isDarkAppearance, size: 26) {
                    triggerZoom(.zoomIn)
                }

                Divider().frame(height: 16)

                StudioIconButton(symbol: "arrow.uturn.backward", help: "撤销 (⌘Z)", isDark: model.isDarkAppearance, size: 26, disabled: !document.canUndo) {
                    if document.undo() { refreshStagePreview(recomputeHistogram: true) }
                }
                .keyboardShortcut("z", modifiers: [.command])

                StudioIconButton(symbol: "arrow.uturn.forward", help: "重做 (⇧⌘Z)", isDark: model.isDarkAppearance, size: 26, disabled: !document.canRedo) {
                    if document.redo() { refreshStagePreview(recomputeHistogram: true) }
                }
                .keyboardShortcut("z", modifiers: [.shift, .command])

                Divider().frame(height: 16)

                Menu {
                    Button("保存工程副本（.sstudio）…") { saveStudioProjectPanel() }
                    Button("打开工程（.sstudio）…") { openStudioProjectPanel() }
                    Divider()
                    Button("仅导出当前图层 PNG…") { exportActiveLayerToDisk() }
                    Button("导出合并成图 PNG 到磁盘…") { exportFlattenedToDisk() }
                } label: {
                    Image(systemName: "folder.badge.gearshape")
                        .font(.system(size: 13))
                        .frame(width: 26, height: 26)
                }
                .menuStyle(.borderlessButton)
                .help("工程与磁盘导出")

                Menu {
                    if context.sourceNodeId != nil {
                        Button("写回当前节点（保留原图不覆写）") { commitToWorkflow(asNewNode: false) }
                        Button("保存为新 IO 节点") { commitToWorkflow(asNewNode: true) }
                    } else {
                        Button("保存为新 IO 节点") { commitToWorkflow(asNewNode: true) }
                    }
                    Divider()
                    Button("导出 PNG 到磁盘…") { exportFlattenedToDisk() }
                } label: {
                    Label("完成并输出", systemImage: "square.and.arrow.down")
                        .font(.caption.weight(.semibold))
                } primaryAction: {
                    commitToWorkflow(asNewNode: context.sourceNodeId == nil)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .background(StudioVisualEffectBackdrop(material: .headerView, blendingMode: .withinWindow, isDark: model.isDarkAppearance))
    }

    // MARK: - Context-Sensitive Tool Options Bar

    private var toolOptionsBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 12) {
                if activeTab == .inpaint {
                    Picker("任务", selection: $inpaintTaskMode) {
                        ForEach(ImageStudioInpaintTaskMode.allCases) { m in
                            Text(m.title).tag(m)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .frame(width: 168)

                    Divider().frame(height: 16)
                    StudioActionButton(title: "涂抹蒙版", symbol: "paintbrush.pointed", isDark: isDark, variant: activeTool == .brush ? .tinted : .ghost, height: 24) {
                        activeTool = .brush
                    }
                    StudioActionButton(title: "擦除蒙版", symbol: "eraser", isDark: isDark, variant: activeTool == .eraser ? .tinted : .ghost, height: 24) {
                        activeTool = .eraser
                    }
                    brushSizeControls
                    StudioActionButton(title: "清空蒙版", symbol: "trash", isDark: isDark, variant: .ghost, height: 24) {
                        document.clearMaskLayer()
                        refreshStagePreview()
                    }
                } else if transformFrame != nil {
                    Text("自由变换（⌘T）").font(.caption.weight(.semibold)).foregroundStyle(palette.accent)
                    StudioActionButton(title: "水平翻转", symbol: "arrow.left.and.right.righttriangle.left.righttriangle.right", isDark: isDark, variant: .ghost, height: 24) {
                        if var tf = transformFrame {
                            tf.flipHorizontal.toggle()
                            transformFrame = tf
                            document.updateFreeTransform(tf)
                            refreshStagePreview()
                        }
                    }
                    StudioActionButton(title: "垂直翻转", symbol: "arrow.up.and.down.righttriangle.up.righttriangle.down", isDark: isDark, variant: .ghost, height: 24) {
                        if var tf = transformFrame {
                            tf.flipVertical.toggle()
                            transformFrame = tf
                            document.updateFreeTransform(tf)
                            refreshStagePreview()
                        }
                    }
                    StudioActionButton(title: "旋转 90°", symbol: "rotate.right", isDark: isDark, variant: .ghost, height: 24) {
                        if var tf = transformFrame {
                            tf.rotationRadians += .pi / 2
                            transformFrame = tf
                            document.updateFreeTransform(tf)
                            refreshStagePreview()
                        }
                    }
                    Button("应用变换") {
                        document.commitFreeTransform()
                        transformFrame = nil
                        refreshStagePreview(recomputeHistogram: true)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    Button("取消") {
                        document.cancelFreeTransform()
                        transformFrame = nil
                        refreshStagePreview()
                    }
                    .controlSize(.small)
                } else {
                    switch activeTool {
                    case .brush, .eraser:
                        brushSizeControls
                        HStack(spacing: 4) {
                            Text("不透明度").font(.caption2).foregroundStyle(.secondary)
                            Slider(value: $brushOpacity, in: 0.1...1.0).frame(width: 72).controlSize(.mini)
                            Text("\(Int((brushOpacity * 100).rounded()))%").font(.caption2.monospacedDigit()).frame(width: 32)
                        }
                        HStack(spacing: 4) {
                            Text("防抖").font(.caption2).foregroundStyle(.secondary)
                            Slider(value: $stabilization, in: 0...100).frame(width: 68).controlSize(.mini)
                        }
                        if activeTool == .brush {
                            Divider().frame(height: 16)
                            colorSwatchBar
                        }
                    case .shape, .recognize:
                        if activeTool == .shape {
                            Picker("图形", selection: $shapeKind) {
                                ForEach(ImageStudioShapeKind.allCases) { k in
                                    Text(k.title).tag(k)
                                }
                            }
                            .frame(width: 116)
                            .controlSize(.small)
                        } else {
                            Text("手绘线条/圆/矩形/多边形，抬笔自动识别规整矢量").font(.caption2).foregroundStyle(.secondary)
                        }
                        HStack(spacing: 4) {
                            Text("线宽").font(.caption2).foregroundStyle(.secondary)
                            Slider(value: $shapeStrokeWidth, in: 1...40).frame(width: 72).controlSize(.mini)
                            Text("\(Int(shapeStrokeWidth))px").font(.caption2.monospacedDigit())
                        }
                        Toggle("填充", isOn: $shapeFilled).controlSize(.small).font(.caption2)
                        colorSwatchBar
                    case .selection:
                        Picker("形状", selection: $selectionShape) {
                            ForEach(ImageStudioSelectionShape.allCases) { s in
                                Text(s.title).tag(s)
                            }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .frame(width: 210)
                        Picker("布尔", selection: $selectionOp) {
                            ForEach(ImageStudioSelectionOp.allCases) { op in
                                Text(op.title).tag(op)
                            }
                        }
                        .frame(width: 88)
                        .controlSize(.small)
                        HStack(spacing: 4) {
                            Text("羽化").font(.caption2).foregroundStyle(.secondary)
                            Slider(value: $selectionFeather, in: 0...40).frame(width: 66).controlSize(.mini)
                            Text("\(Int(selectionFeather))px").font(.caption2.monospacedDigit())
                        }
                        selectionActionButtons
                    case .magicWand:
                        HStack(spacing: 4) {
                            Text("容差").font(.caption2).foregroundStyle(.secondary)
                            Slider(value: Binding(get: { Double(magicWandTolerance) }, set: { magicWandTolerance = Int($0) }), in: 0...100)
                                .frame(width: 90).controlSize(.mini)
                            Text("\(magicWandTolerance)").font(.caption2.monospacedDigit())
                        }
                        Picker("布尔", selection: $selectionOp) {
                            ForEach(ImageStudioSelectionOp.allCases) { op in Text(op.title).tag(op) }
                        }
                        .frame(width: 88).controlSize(.small)
                        selectionActionButtons
                    case .fill:
                        HStack(spacing: 4) {
                            Text("容差").font(.caption2).foregroundStyle(.secondary)
                            Slider(value: Binding(get: { Double(fillTolerance) }, set: { fillTolerance = Int($0) }), in: 0...100)
                                .frame(width: 90).controlSize(.mini)
                            Text("\(fillTolerance)").font(.caption2.monospacedDigit())
                        }
                        colorSwatchBar
                    case .gradient:
                        Text("起点色 → 终点色").font(.caption2).foregroundStyle(.secondary)
                        colorSwatchBar
                        ColorPicker("", selection: Binding(
                            get: { Color(cgColor: gradientEndColor.cgColor) },
                            set: { newC in
                                if let rgb = NSColor(newC).usingColorSpace(.sRGB) {
                                    gradientEndColor = ImageStudioColor(r: rgb.redComponent, g: rgb.greenComponent, b: rgb.blueComponent, a: rgb.alphaComponent)
                                }
                            }
                        ))
                        .labelsHidden()
                        .help("渐变终点颜色")
                    case .text:
                        HStack(spacing: 4) {
                            Text("字号").font(.caption2).foregroundStyle(.secondary)
                            Slider(value: $textFontSize, in: 12...160).frame(width: 80).controlSize(.mini)
                            Text("\(Int(textFontSize))px").font(.caption2.monospacedDigit())
                        }
                        Toggle("加粗", isOn: $textBold).controlSize(.small).font(.caption2)
                        colorSwatchBar
                        Text("点击画布任意位置输入文字").font(.caption2).foregroundStyle(.secondary)
                    case .crop:
                        ForEach(cropRatioPresets, id: \.0) { (label, ratio) in
                            Button(label) { applyCropRatioPreset(ratio) }.controlSize(.mini)
                        }
                        Divider().frame(height: 16)
                        Button("应用裁剪") {
                            if let cr = cropRect {
                                document.applyCrop(cr)
                                cropRect = nil
                                activeTool = .brush
                                syncSizeFields()
                                refreshStagePreview(recomputeHistogram: true)
                                triggerZoom(.fit)
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                        Button("取消") {
                            cropRect = nil
                            activeTool = .brush
                        }
                        .controlSize(.small)
                    case .eyedropper:
                        Text("点击画布取色（当前：\(paintColor.hexString)）").font(.caption2).foregroundStyle(.secondary)
                        Circle().fill(Color(cgColor: paintColor.cgColor)).frame(width: 14, height: 14)
                    case .pan:
                        Text("拖动画布平移，双指捏合或 ⌘+滚轮缩放").font(.caption2).foregroundStyle(.secondary)
                    }

                    Spacer(minLength: 10)
                    Divider().frame(height: 16)

                    Button("自由变换 ⌘T") {
                        do {
                            try document.beginFreeTransform()
                            transformFrame = document.activeTransform?.frame
                            refreshStagePreview()
                        } catch {
                            errorBanner = error.localizedDescription
                        }
                    }
                    .controlSize(.small)
                    .keyboardShortcut("t", modifiers: [.command])

                    Button("调整尺寸…") {
                        syncSizeFields()
                        showingResizePopover.toggle()
                    }
                    .controlSize(.small)
                    .popover(isPresented: $showingResizePopover) {
                        resizePopoverContent
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        }
        .frame(height: 40)
        .background(Color.secondary.opacity(isDark ? 0.06 : 0.04))
    }

    private var isDark: Bool { model.isDarkAppearance }

    private var brushSizeControls: some View {
        HStack(spacing: 5) {
            Text("笔刷").font(.caption2).foregroundStyle(.secondary)
            Slider(value: $brushSize, in: 1...300).frame(width: 90).controlSize(.mini)
            Text("\(Int(brushSize))px").font(.caption2.monospacedDigit()).frame(width: 36, alignment: .trailing)
        }
    }

    private var colorSwatchBar: some View {
        HStack(spacing: 4) {
            ColorPicker("", selection: Binding(
                get: { Color(cgColor: paintColor.cgColor) },
                set: { newC in
                    if let rgb = NSColor(newC).usingColorSpace(.sRGB) {
                        paintColor = ImageStudioColor(r: rgb.redComponent, g: rgb.greenComponent, b: rgb.blueComponent, a: rgb.alphaComponent)
                    }
                }
            ))
            .labelsHidden()
            .frame(width: 24)
            ForEach(colorSwatches, id: \.self) { hex in
                let sw = ImageStudioColor(hex: hex)
                Button {
                    paintColor = sw
                } label: {
                    Circle()
                        .fill(Color(cgColor: sw.cgColor))
                        .frame(width: 16, height: 16)
                        .overlay(
                            Circle().stroke(paintColor.hexString == hex ? palette.accent : Color.secondary.opacity(0.45), lineWidth: paintColor.hexString == hex ? 2 : 0.8)
                        )
                }
                .buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder
    private var selectionActionButtons: some View {
        if document.selection?.hasSelection == true {
            Button("反选") {
                document.invertSelection()
                renderRevision += 1
            }
            .controlSize(.mini)
            Button("清除选区内容") {
                do {
                    try document.deleteSelectionPixels()
                    refreshStagePreview(recomputeHistogram: true)
                } catch { errorBanner = error.localizedDescription }
            }
            .controlSize(.mini)
            Button("取消选区") {
                document.clearSelection()
                renderRevision += 1
            }
            .controlSize(.mini)
        }
    }

    // MARK: - Left Vertical Tool Rail (Draw Tab)

    private var leftToolRail: some View {
        ScrollView {
            VStack(spacing: 4) {
                ForEach(ImageStudioTool.allCases) { tool in
                    let active = activeTool == tool && transformFrame == nil
                    Button {
                        if transformFrame != nil {
                            document.commitFreeTransform()
                            transformFrame = nil
                        }
                        activeTool = tool
                        if tool == .crop {
                            cropRect = ImageStudioCropRect(x: 0, y: 0, width: document.width, height: document.height)
                        } else {
                            cropRect = nil
                        }
                    } label: {
                        VStack(spacing: 2) {
                            Image(systemName: tool.symbol)
                                .font(.system(size: 14, weight: active ? .semibold : .regular))
                            Text(tool.shortLabel)
                                .font(.system(size: 9.5, weight: active ? .semibold : .regular))
                        }
                        .frame(width: 46, height: 42)
                        .background(active ? palette.accent.opacity(0.16) : Color.clear)
                        .foregroundStyle(active ? palette.accent : .primary)
                        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .help(tool.title)
                }
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 6)
        }
        .frame(width: 58)
        .background(StudioVisualEffectBackdrop(material: .sidebar, blendingMode: .withinWindow, isDark: isDark))
    }

    // MARK: - Right Inspector (Context per Studio Tab)

    @ViewBuilder
    private var rightInspectorPanel: some View {
        switch activeTab {
        case .draw:
            drawLayersInspector
        case .color:
            ImageStudioColorPanel(
                params: $colorGrading,
                showClippingWarning: $showClippingWarning,
                wbPickerActive: $wbPickerActive,
                cubeLut: $cubeLut,
                refTransfer: $refTransfer,
                histogram: histogram,
                customPresets: customPresets,
                isDark: isDark,
                onAutoTone: {
                    let base = document.renderComposite(includeMaskOverlay: false, excludeMaskLayer: true, applyGrading: false)
                    colorGrading = ImageStudioColorEngine.computeAutoTone(from: base)
                    document.colorGrading = colorGrading
                    refreshStagePreview(recomputeHistogram: true)
                    showTemporaryStatus("已应用自动校色")
                },
                onResetAll: {
                    colorGrading = .default
                    cubeLut = nil
                    refTransfer = nil
                    showClippingWarning = false
                    document.colorGrading = .default
                    refreshStagePreview(recomputeHistogram: true)
                },
                onSaveCustomPreset: { name in
                    let preset = ImageStudioColorPreset(name: name, params: colorGrading, isBuiltIn: false)
                    customPresets.append(preset)
                    try? ColorPresetStore.saveCustomPresets(customPresets, layout: model.storageLayout)
                    showTemporaryStatus("已保存调色预设「\(name)」")
                },
                onDeleteCustomPreset: { id in
                    customPresets.removeAll { $0.id == id }
                    try? ColorPresetStore.saveCustomPresets(customPresets, layout: model.storageLayout)
                },
                onImportCubeLut: { url in
                    do {
                        let text = try String(contentsOf: url, encoding: .utf8)
                        let lut = try CubeLutParser.parse(text, fallbackName: url.deletingPathExtension().lastPathComponent)
                        cubeLut = CubeLutState(lut: lut, strength: 1.0)
                        refreshStagePreview(recomputeHistogram: true)
                        showTemporaryStatus("已加载 3D LUT：\(lut.name)")
                    } catch {
                        errorBanner = error.localizedDescription
                    }
                },
                onImportReferenceImage: { url in
                    do {
                        let data = try Data(contentsOf: url)
                        let decoded = try ImageStudioCodec.decodeImage(from: data)
                        let stats = ImageStudioColorEngine.computeColorTransferStats(from: decoded.cgImage)
                        refTransfer = ReferenceColorTransfer(name: url.lastPathComponent, stats: stats, strength: 0.75)
                        refreshStagePreview(recomputeHistogram: true)
                        showTemporaryStatus("已提取参考图色彩风格")
                    } catch {
                        errorBanner = error.localizedDescription
                    }
                },
                onParamsChanged: {
                    document.colorGrading = colorGrading
                    refreshStagePreview(recomputeHistogram: true)
                }
            )
        case .inpaint:
            inpaintInspector
        case .outpaint:
            outpaintInspector
        }
    }

    // MARK: - Draw Layers Inspector

    private var drawLayersInspector: some View {
        VStack(spacing: 0) {
            // Optional multi-image switcher when node has multiple images
            if context.images.count > 1 && context.initialLayers == nil {
                VStack(alignment: .leading, spacing: 6) {
                    Text("节点多图切换（\(selectedImageIndex + 1)/\(context.images.count)）")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(Array(context.images.enumerated()), id: \.offset) { idx, item in
                                Button {
                                    switchActiveImage(to: idx)
                                } label: {
                                    Group {
                                        if let img = item.image {
                                            Image(nsImage: img).resizable().scaledToFill()
                                        } else {
                                            Color.secondary.opacity(0.2)
                                        }
                                    }
                                    .frame(width: 42, height: 42)
                                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                                            .stroke(selectedImageIndex == idx ? palette.accent : Color.clear, lineWidth: 2)
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(10)
                Divider()
            }

            // Active Layer Opacity & Blend Mode Header
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("图层（\(document.snapshot.layers.count)）")
                        .font(.caption.weight(.semibold))
                    Spacer()
                    StudioIconButton(symbol: "plus", help: "新建空白图层", isDark: isDark, size: 24) {
                        _ = document.addEmptyLayer()
                        refreshStagePreview()
                    }
                    StudioIconButton(symbol: "photo.badge.plus", help: "导入图片为新图层", isDark: isDark, size: 24) {
                        importImageLayerPanel()
                    }
                    StudioIconButton(symbol: "doc.on.doc", help: "复制当前图层", isDark: isDark, size: 24) {
                        if let id = document.snapshot.activeLayer?.id {
                            document.duplicateLayer(id)
                            refreshStagePreview()
                        }
                    }
                }

                if let active = document.snapshot.activeLayer {
                    HStack(spacing: 6) {
                        Text("混合").font(.caption2).foregroundStyle(.secondary)
                        Picker("混合模式", selection: Binding(
                            get: { active.blendMode },
                            set: {
                                document.setLayerBlendMode(active.id, blendMode: $0)
                                refreshStagePreview()
                            }
                        )) {
                            ForEach(ImageStudioBlendMode.allCases) { mode in
                                Text(mode.title).tag(mode)
                            }
                        }
                        .labelsHidden()
                        .controlSize(.small)
                    }

                    HStack(spacing: 6) {
                        Text("不透明度").font(.caption2).foregroundStyle(.secondary)
                        Slider(value: Binding(
                            get: { active.opacity },
                            set: {
                                document.setLayerOpacity(active.id, opacity: $0, commit: false)
                                refreshStagePreview()
                            }
                        ), in: 0...1)
                        .controlSize(.mini)
                        Text("\(Int((active.opacity * 100).rounded()))%")
                            .font(.system(size: 10.5, design: .monospaced))
                            .frame(width: 34, alignment: .trailing)
                    }
                }
            }
            .padding(10)

            Divider()

            // Reversed Layer Stack (topmost layer shown first, like Photoshop/Pixelmator)
            ScrollView {
                VStack(spacing: 5) {
                    ForEach(document.snapshot.layers.reversed()) { layer in
                        layerRow(layer)
                    }
                }
                .padding(8)
            }

            Divider()

            // Bottom Layer Stack Actions
            HStack(spacing: 6) {
                Button("向下合并") {
                    document.mergeActiveLayerDown()
                    refreshStagePreview()
                }
                .controlSize(.small)
                .disabled((document.snapshot.activeLayerIndex ?? 0) <= 0)

                Button("拼合全部") {
                    document.flattenAllLayers()
                    refreshStagePreview()
                }
                .controlSize(.small)
                .disabled(document.snapshot.layers.count <= 1)

                Spacer()

                Button {
                    if let id = document.snapshot.activeLayer?.id {
                        document.deleteLayer(id)
                        refreshStagePreview()
                    }
                } label: {
                    Image(systemName: "trash")
                }
                .controlSize(.small)
                .disabled(document.snapshot.layers.count <= 1)
                .help("删除当前图层")
            }
            .padding(10)
        }
        .frame(width: 280)
        .background(StudioVisualEffectBackdrop(material: .sidebar, blendingMode: .withinWindow, isDark: isDark))
    }

    private func layerRow(_ layer: ImageStudioLayer) -> some View {
        let isSelected = document.snapshot.activeLayerId == layer.id
        return HStack(spacing: 7) {
            Button {
                document.toggleLayerVisibility(layer.id)
                refreshStagePreview()
            } label: {
                Image(systemName: layer.visible ? "eye" : "eye.slash")
                    .font(.system(size: 11))
                    .foregroundStyle(layer.visible ? .primary : .secondary)
                    .frame(width: 18)
            }
            .buttonStyle(.plain)

            Image(nsImage: NSImage(cgImage: layer.pixels, size: .zero))
                .resizable()
                .scaledToFit()
                .frame(width: 32, height: 32)
                .background(Color.secondary.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).stroke(palette.hairlineBorder, lineWidth: 0.6))

            VStack(alignment: .leading, spacing: 2) {
                if renamingLayerId == layer.id {
                    TextField("图层名", text: $layerNameDraft)
                        .textFieldStyle(.plain)
                        .font(.caption.weight(.medium))
                        .onSubmit {
                            document.renameLayer(layer.id, to: layerNameDraft)
                            renamingLayerId = nil
                            renderRevision += 1
                        }
                } else {
                    Text(layer.name)
                        .font(.caption.weight(isSelected ? .semibold : .regular))
                        .lineLimit(1)
                        .onTapGesture(count: 2) {
                            layerNameDraft = layer.name
                            renamingLayerId = layer.id
                        }
                }
                Text("\(layer.blendMode.title) · \(Int((layer.opacity * 100).rounded()))%")
                    .font(.system(size: 9.5))
                    .foregroundStyle(.secondary)
            }

            Spacer(minLength: 0)

            Button {
                document.moveLayer(layer.id, byDelta: 1)
                refreshStagePreview()
            } label: {
                Image(systemName: "chevron.up").font(.system(size: 9.5))
            }
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)
            .help("上移图层")

            Button {
                document.moveLayer(layer.id, byDelta: -1)
                refreshStagePreview()
            } label: {
                Image(systemName: "chevron.down").font(.system(size: 9.5))
            }
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)
            .help("下移图层")

            Button {
                document.toggleLayerLock(layer.id)
                renderRevision += 1
            } label: {
                Image(systemName: layer.locked ? "lock.fill" : "lock.open")
                    .font(.system(size: 10))
                    .foregroundStyle(layer.locked ? .orange : .secondary.opacity(0.6))
            }
            .buttonStyle(.plain)
            .help(layer.locked ? "解锁图层" : "锁定图层")
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 6)
        .background(isSelected ? palette.accent.opacity(0.15) : Color.secondary.opacity(0.05))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .stroke(isSelected ? palette.accent.opacity(0.55) : Color.clear, lineWidth: 1)
        )
        .contentShape(Rectangle())
        .onTapGesture {
            document.selectLayer(layer.id)
            renderRevision += 1
        }
    }

    // MARK: - Inpaint / Erase Inspector

    private var inpaintInspector: some View {
        let hasMask = document.hasMaskPaintPixels()
        return VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(inpaintTaskMode == .inpaint ? "局部重绘（Inpaint）" : "智能消除（Erase）")
                    .font(.callout.weight(.semibold))
                Text("在左侧画布上用红色蒙版画笔涂抹需要重绘或消除的区域，提交后将自动派生已连线 AI 节点并执行。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("模式")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                Picker("模式", selection: $inpaintTaskMode) {
                    ForEach(ImageStudioInpaintTaskMode.allCases) { m in
                        Text(m.title).tag(m)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }

            VStack(alignment: .leading, spacing: 6) {
                Text(inpaintTaskMode == .inpaint ? "重绘提示词" : "消除说明（可选）")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                TextEditor(text: $aiEditPrompt)
                    .font(.callout)
                    .frame(height: 112)
                    .padding(6)
                    .background(Color.secondary.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).stroke(palette.hairlineBorder, lineWidth: 0.7))
            }

            HStack(spacing: 8) {
                Image(systemName: hasMask ? "checkmark.circle.fill" : "circle.dashed")
                    .foregroundStyle(hasMask ? .green : .secondary)
                Text(hasMask ? "已涂抹蒙版区域（白=重绘区，黑=保留区）" : "尚未涂抹蒙版区域")
                    .font(.caption)
                    .foregroundStyle(hasMask ? .primary : .secondary)
            }

            Spacer()

            Button {
                submitInpaintOrErase()
            } label: {
                HStack {
                    if isRunningAiEdit { ProgressView().controlSize(.small) }
                    Text(isRunningAiEdit ? "正在派发到画布…" : (inpaintTaskMode == .inpaint ? "执行局部重绘" : "执行智能消除"))
                        .font(.callout.weight(.semibold))
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(!hasMask || isRunningAiEdit)
        }
        .padding(14)
        .frame(width: 296)
        .background(StudioVisualEffectBackdrop(material: .sidebar, blendingMode: .withinWindow, isDark: isDark))
    }

    // MARK: - Outpaint Inspector

    private var outpaintInspector: some View {
        let dims = outpaintExpand.outputDimensions(forWidth: document.width, height: document.height)
        let overLimit = dims.width > ImageStudioCodec.maxImageSide || dims.height > ImageStudioCodec.maxImageSide
        let canExecute = outpaintExpand.totalExpand > 0 && !overLimit && !isRunningAiEdit

        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("自由扩图（Outpaint）")
                    .font(.callout.weight(.semibold))
                Spacer()
                Text("\(dims.width) × \(dims.height)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(overLimit ? .red : .secondary)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("目标画幅比例")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
                    ForEach(outpaintRatios, id: \.self) { ratio in
                        let selected = outpaintRatio == ratio
                        Button {
                            outpaintRatio = ratio
                            if ratio != "自由" {
                                outpaintExpand = ImageStudioOutpaintExpand.forRatio(ratio, width: document.width, height: document.height)
                                document.outpaintExpand = outpaintExpand
                                triggerZoom(.fit)
                            }
                        } label: {
                            Text(ratio)
                                .font(.caption.weight(selected ? .semibold : .regular))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 5)
                                .background(selected ? palette.accent.opacity(0.18) : Color.secondary.opacity(0.08))
                                .foregroundStyle(selected ? palette.accent : .primary)
                                .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("扩展边距（像素）").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                    Spacer()
                    Button("重置") {
                        outpaintExpand = .zero
                        document.outpaintExpand = .zero
                        outpaintRatio = "自由"
                    }
                    .controlSize(.mini)
                }
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                    outpaintEdgeField("向上", value: Binding(get: { outpaintExpand.top }, set: { outpaintExpand.top = $0; document.outpaintExpand = outpaintExpand; outpaintRatio = "自由" }))
                    outpaintEdgeField("向下", value: Binding(get: { outpaintExpand.bottom }, set: { outpaintExpand.bottom = $0; document.outpaintExpand = outpaintExpand; outpaintRatio = "自由" }))
                    outpaintEdgeField("向左", value: Binding(get: { outpaintExpand.left }, set: { outpaintExpand.left = $0; document.outpaintExpand = outpaintExpand; outpaintRatio = "自由" }))
                    outpaintEdgeField("向右", value: Binding(get: { outpaintExpand.right }, set: { outpaintExpand.right = $0; document.outpaintExpand = outpaintExpand; outpaintRatio = "自由" }))
                }
                Text("也可直接在画布上拖动四条虚线边缘手柄微调扩图范围。")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("扩图提示词（可选）").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                TextEditor(text: $aiEditPrompt)
                    .font(.callout)
                    .frame(height: 92)
                    .padding(6)
                    .background(Color.secondary.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).stroke(palette.hairlineBorder, lineWidth: 0.7))
            }

            Spacer()

            Button {
                submitOutpaint()
            } label: {
                HStack {
                    if isRunningAiEdit { ProgressView().controlSize(.small) }
                    Text(isRunningAiEdit ? "正在生成扩图节点…" : "执行自由扩图")
                        .font(.callout.weight(.semibold))
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(!canExecute)
        }
        .padding(14)
        .frame(width: 296)
        .background(StudioVisualEffectBackdrop(material: .sidebar, blendingMode: .withinWindow, isDark: isDark))
    }

    private func outpaintEdgeField(_ label: String, value: Binding<Int>) -> some View {
        HStack(spacing: 4) {
            Text(label).font(.caption2).foregroundStyle(.secondary).frame(width: 28, alignment: .leading)
            TextField("0", value: value, format: .number)
                .textFieldStyle(.roundedBorder)
                .controlSize(.small)
        }
    }

    // MARK: - Inline Text Overlay & Resize Popover

    private func inlineTextOverlay(at point: CGPoint) -> some View {
        FloatingPillSurface(isDark: isDark, cornerRadius: 14) {
            VStack(alignment: .leading, spacing: 8) {
                Text("输入画布文字（位置 \(Int(point.x)), \(Int(point.y))）")
                    .font(.caption.weight(.semibold))
                TextField("请输入文字内容…", text: $textInputDraft)
                    .textFieldStyle(.roundedBorder)
                    .frame(width: 260)
                    .onSubmit { commitPendingText(at: point) }
                HStack {
                    Spacer()
                    Button("取消") { pendingTextPoint = nil }.controlSize(.small)
                    Button("放置文字") { commitPendingText(at: point) }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                }
            }
            .padding(12)
        }
    }

    private var resizePopoverContent: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("调整尺寸").font(.headline)
            Picker("对象", selection: $resizeMode) {
                Text("画布").tag("canvas")
                Text("图像").tag("image")
                Text("当前图层").tag("layer")
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .frame(width: 220)

            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("宽度").font(.caption2).foregroundStyle(.secondary)
                    TextField("宽", text: $resizeWText).textFieldStyle(.roundedBorder).frame(width: 90)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text("高度").font(.caption2).foregroundStyle(.secondary)
                    TextField("高", text: $resizeHText).textFieldStyle(.roundedBorder).frame(width: 90)
                }
            }

            Toggle("保持原比例", isOn: $resizeLockAspect).font(.caption)

            HStack {
                Spacer()
                Button("取消") { showingResizePopover = false }.controlSize(.small)
                Button("应用") { applyResize() }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
            }
        }
        .padding(14)
    }

    // MARK: - Stage Action Handlers

    private func triggerZoom(_ action: ImageStudioCanvasView.StageZoomAction) {
        requestedZoomAction = action
        viewportCommandToken += 1
    }

    private func refreshStagePreview(recomputeHistogram: Bool = false) {
        let base = document.renderComposite(includeMaskOverlay: false, excludeMaskLayer: true, applyGrading: false)
        renderedBefore = base
        let graded = ImageStudioColorEngine.applyGrading(
            to: base,
            params: colorGrading,
            cubeLut: cubeLut,
            refTransfer: refTransfer,
            showClippingWarning: activeTab == .color && showClippingWarning
        )
        renderedDisplay = graded

        if activeTab == .inpaint,
           let maskLayer = document.snapshot.layers.first(where: { $0.isMaskLayer || $0.name == ImageStudioDocument.maskLayerName }) {
            renderedMaskOverlay = maskLayer.pixels
        } else {
            renderedMaskOverlay = nil
        }

        if recomputeHistogram {
            histogram = ImageStudioColorEngine.computeHistogram(from: graded)
        }
        renderRevision += 1
    }

    private func handleCommitStroke(_ points: [ImageStudioStrokePoint], isEraser: Bool) {
        do {
            if activeTab == .inpaint {
                _ = document.ensureMaskLayer()
                let maskTint = ImageStudioColor(r: 1.0, g: 0.22, b: 0.38, a: 1.0)
                try document.applyBrushStroke(points: points, color: maskTint, opacity: 1.0, isEraser: isEraser)
            } else {
                try document.applyBrushStroke(points: points, color: paintColor, opacity: brushOpacity, isEraser: isEraser)
            }
            refreshStagePreview(recomputeHistogram: activeTab == .color)
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func handleCommitShape(_ kind: ImageStudioShapeKind, start: CGPoint, end: CGPoint) {
        do {
            try document.applyShape(
                kind: kind,
                start: start,
                end: end,
                strokeColor: paintColor,
                strokeWidth: shapeStrokeWidth,
                filled: shapeFilled,
                fillColor: shapeFillColor,
                sides: shapeSides
            )
            refreshStagePreview()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func handleRecognizedFreehand(_ points: [CGPoint]) {
        guard let recognized = ImageStudioShapeRecognizer.recognize(points: points) else { return }
        let start = recognized.kind == .line ? recognized.startPoint : recognized.frame.origin
        let end = recognized.kind == .line
            ? recognized.endPoint
            : CGPoint(x: recognized.frame.maxX, y: recognized.frame.maxY)
        do {
            try document.applyShape(
                kind: recognized.kind,
                start: start,
                end: end,
                strokeColor: paintColor,
                strokeWidth: shapeStrokeWidth,
                filled: shapeFilled,
                fillColor: shapeFillColor,
                sides: max(3, recognized.sides)
            )
            showTemporaryStatus("已识别为\(recognized.kind.title)")
            refreshStagePreview()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func handleCommitSelection(_ shape: ImageStudioSelectionShape, rect: CGRect, lassoPoints: [CGPoint]) {
        document.updateSelection(shape: shape, rect: rect, lassoPoints: lassoPoints, op: selectionOp, featherRadius: selectionFeather)
        renderRevision += 1
    }

    private func handleMagicWandClick(_ point: CGPoint) {
        document.applyMagicWand(at: point, tolerance: magicWandTolerance, contiguous: true, op: selectionOp, featherRadius: selectionFeather)
        renderRevision += 1
    }

    private func handleFloodFillClick(_ point: CGPoint) {
        do {
            try document.applyFloodFill(at: point, color: paintColor, tolerance: fillTolerance)
            refreshStagePreview()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func handleCommitGradient(_ start: CGPoint, _ end: CGPoint) {
        do {
            try document.applyLinearGradient(start: start, end: end, startColor: paintColor, endColor: gradientEndColor)
            refreshStagePreview()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func handleSampleColor(_ point: CGPoint, forWhiteBalance: Bool) {
        guard let sampled = document.sampleColor(at: point, applyGrading: !forWhiteBalance) else { return }
        if forWhiteBalance {
            let wb = ImageStudioColorEngine.computeWhiteBalance(r: sampled.r * 255, g: sampled.g * 255, b: sampled.b * 255)
            colorGrading.temperature = wb.temperature
            colorGrading.tint = wb.tint
            document.colorGrading = colorGrading
            wbPickerActive = false
            refreshStagePreview(recomputeHistogram: true)
            showTemporaryStatus("已校正直白平衡（色温 \(Int(wb.temperature)) / 色调 \(Int(wb.tint))）")
        } else {
            paintColor = sampled
            showTemporaryStatus("已吸取颜色 \(sampled.hexString)")
        }
    }

    private func commitPendingText(at point: CGPoint) {
        let text = textInputDraft
        pendingTextPoint = nil
        do {
            try document.applyText(text, at: point, fontSize: textFontSize, color: paintColor, bold: textBold)
            refreshStagePreview()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func applyCropRatioPreset(_ ratio: Double?) {
        guard let ratio else {
            cropRect = ImageStudioCropRect(x: 0, y: 0, width: document.width, height: document.height)
            return
        }
        let w = Double(document.width)
        let h = Double(document.height)
        let cw: Int
        let ch: Int
        if w / h > ratio {
            ch = document.height
            cw = max(16, Int((h * ratio).rounded()))
        } else {
            cw = document.width
            ch = max(16, Int((w / ratio).rounded()))
        }
        cropRect = ImageStudioCropRect(x: (document.width - cw) / 2, y: (document.height - ch) / 2, width: cw, height: ch)
    }

    private func syncSizeFields() {
        if resizeMode == "layer", let active = document.snapshot.activeLayer {
            resizeWText = String(active.width)
            resizeHText = String(active.height)
        } else {
            resizeWText = String(document.width)
            resizeHText = String(document.height)
        }
    }

    private func applyResize() {
        guard var w = Int(resizeWText), var h = Int(resizeHText), w > 0, h > 0 else { return }
        if resizeLockAspect {
            let refW = resizeMode == "layer" ? (document.snapshot.activeLayer?.width ?? document.width) : document.width
            let refH = resizeMode == "layer" ? (document.snapshot.activeLayer?.height ?? document.height) : document.height
            if w != refW {
                h = max(1, Int((Double(w) * Double(refH) / Double(max(1, refW))).rounded()))
            } else if h != refH {
                w = max(1, Int((Double(h) * Double(refW) / Double(max(1, refH))).rounded()))
            }
        }
        do {
            switch resizeMode {
            case "image": try document.resizeImage(width: w, height: h)
            case "layer": try document.resizeActiveLayer(width: w, height: h)
            default: try document.resizeCanvas(width: w, height: h)
            }
            showingResizePopover = false
            refreshStagePreview(recomputeHistogram: true)
            triggerZoom(.fit)
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func switchActiveImage(to idx: Int) {
        guard idx >= 0 && idx < context.images.count, let data = context.images[idx].data else { return }
        do {
            document = try ImageStudioDocument.fromImageData(data, layerName: context.images[idx].title)
            selectedImageIndex = idx
            colorGrading = .default
            outpaintExpand = .zero
            cubeLut = nil
            refTransfer = nil
            cropRect = nil
            transformFrame = nil
            refreshStagePreview(recomputeHistogram: true)
            triggerZoom(.fit)
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    // MARK: - Project Persistence, Disk Export & Workflow Commit

    private func importImageLayerPanel() {
        let panel = NSOpenPanel()
        panel.title = "导入图片为新图层"
        panel.allowedContentTypes = [.image]
        if panel.runModal() == .OK, let url = panel.url {
            do {
                let data = try Data(contentsOf: url)
                try document.importImageAsLayer(data, name: url.deletingPathExtension().lastPathComponent)
                refreshStagePreview()
            } catch {
                errorBanner = error.localizedDescription
            }
        }
    }

    private func saveStudioProjectPanel() {
        let panel = NSSavePanel()
        panel.title = "保存图像工作室工程"
        panel.nameFieldStringValue = "\(context.nodeLabel.isEmpty ? "image-studio" : context.nodeLabel).sstudio"
        panel.allowedContentTypes = [UTType(filenameExtension: "sstudio") ?? .zip]
        if panel.runModal() == .OK, let url = panel.url {
            do {
                document.colorGrading = colorGrading
                document.outpaintExpand = outpaintExpand
                try ImageStudioProjectCodec.saveProject(document, to: url)
                showTemporaryStatus("已保存非破坏性工程：\(url.lastPathComponent)")
            } catch {
                errorBanner = error.localizedDescription
            }
        }
    }

    private func openStudioProjectPanel() {
        let panel = NSOpenPanel()
        panel.title = "打开图像工作室工程（.sstudio）"
        panel.allowedContentTypes = [UTType(filenameExtension: "sstudio") ?? .zip, .zip]
        if panel.runModal() == .OK, let url = panel.url {
            do {
                let loaded = try ImageStudioProjectCodec.loadProject(from: url)
                document = loaded
                colorGrading = loaded.colorGrading
                outpaintExpand = loaded.outpaintExpand
                refreshStagePreview(recomputeHistogram: true)
                triggerZoom(.fit)
                showTemporaryStatus("已打开工程：\(url.lastPathComponent)")
            } catch {
                errorBanner = error.localizedDescription
            }
        }
    }

    private func exportFlattenedToDisk() {
        let panel = NSSavePanel()
        panel.title = "导出合并成图（PNG）"
        panel.nameFieldStringValue = "\(context.nodeLabel.isEmpty ? "studio-export" : context.nodeLabel).png"
        panel.allowedContentTypes = [.png]
        if panel.runModal() == .OK, let url = panel.url {
            do {
                let png = try document.exportFlattenedPNG(cubeLut: cubeLut, refTransfer: refTransfer)
                try png.write(to: url, options: .atomic)
                showTemporaryStatus("已无损导出：\(url.lastPathComponent)")
            } catch {
                errorBanner = error.localizedDescription
            }
        }
    }

    private func exportActiveLayerToDisk() {
        let panel = NSSavePanel()
        panel.title = "导出当前图层（PNG）"
        let layerName = document.snapshot.activeLayer?.name ?? "layer"
        panel.nameFieldStringValue = "\(layerName).png"
        panel.allowedContentTypes = [.png]
        if panel.runModal() == .OK, let url = panel.url {
            do {
                let png = try document.exportActiveLayerPNG()
                try png.write(to: url, options: .atomic)
                showTemporaryStatus("已导出图层：\(url.lastPathComponent)")
            } catch {
                errorBanner = error.localizedDescription
            }
        }
    }

    private func commitToWorkflow(asNewNode: Bool) {
        do {
            let png = try document.exportFlattenedPNG(cubeLut: cubeLut, refTransfer: refTransfer)
            let activeURL = (selectedImageIndex < context.images.count) ? context.images[selectedImageIndex].url : nil
            model.commitImageStudioExport(
                pngData: png,
                sourceNodeId: context.sourceNodeId,
                activeImageURL: activeURL,
                isSketch: context.isSketch,
                asNewNode: asNewNode,
                suggestedLabel: context.isSketch ? "手绘草图" : "\(context.nodeLabel) · 编辑"
            )
            onDismiss()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func submitInpaintOrErase() {
        isRunningAiEdit = true
        do {
            let exported = try document.exportInpaintBaseAndMask(cubeLut: cubeLut, refTransfer: refTransfer)
            let req = ImageStudioAiEditRequest(
                taskMode: inpaintTaskMode.rawValue,
                basePNG: exported.basePNG,
                maskPNG: exported.maskPNG,
                prompt: aiEditPrompt.trimmingCharacters(in: .whitespacesAndNewlines),
                ratio: nil
            )
            Task {
                defer { isRunningAiEdit = false }
                do {
                    try await model.runAiEditFromImageStudio(request: req, sourceNodeId: context.sourceNodeId)
                    onDismiss()
                } catch {
                    errorBanner = error.localizedDescription
                }
            }
        } catch {
            isRunningAiEdit = false
            errorBanner = error.localizedDescription
        }
    }

    private func submitOutpaint() {
        isRunningAiEdit = true
        do {
            let exported = try document.exportOutpaintBaseAndMask(expand: outpaintExpand, cubeLut: cubeLut, refTransfer: refTransfer)
            let req = ImageStudioAiEditRequest(
                taskMode: "outpaint",
                basePNG: exported.paddedPNG,
                maskPNG: exported.maskPNG,
                prompt: aiEditPrompt.trimmingCharacters(in: .whitespacesAndNewlines),
                ratio: outpaintRatio == "自由" ? nil : outpaintRatio
            )
            Task {
                defer { isRunningAiEdit = false }
                do {
                    try await model.runAiEditFromImageStudio(request: req, sourceNodeId: context.sourceNodeId)
                    onDismiss()
                } catch {
                    errorBanner = error.localizedDescription
                }
            }
        } catch {
            isRunningAiEdit = false
            errorBanner = error.localizedDescription
        }
    }

    private func showTemporaryStatus(_ message: String) {
        statusBanner = message
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.4) {
            if statusBanner == message {
                statusBanner = nil
            }
        }
    }
}
