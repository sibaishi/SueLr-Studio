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

// Keep source decoding scoped to one launch, even as the workspace publishes viewport changes.
struct ImageStudioSession: View, Equatable {
    let model: WorkspaceViewModel
    let context: ImageStudioLaunchContext

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool { lhs.context.id == rhs.context.id }

    var body: some View {
        ImageStudioView(model: model, context: context) { model.imageStudioContext = nil }
    }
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
    @State private var sourceLoaded = true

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
    @State private var shapeDraft: ImageStudioShapeDraft?
    @State private var selectionShape: ImageStudioSelectionShape = .rectangle
    @State private var selectionOp: ImageStudioSelectionOp = .replace
    @State private var selectionFeather: Double = 0
    @State private var magicWandTolerance: Int = 28
    @State private var magicWandContiguous = true
    @State private var fillTolerance: Int = 28

    // Crop / Resize / Transform / Text
    @State private var cropRect: ImageStudioCropRect?
    @State private var transformFrame: ImageStudioTransformFrame?
    @State private var showingResizePopover = false
    @State private var resizeMode: String = "canvas" // canvas | image | layer
    @State private var resizeWText: String = "768"
    @State private var resizeHText: String = "768"
    @State private var resizeLockAspect: Bool = true
    @State private var resizeAnchor: ImageStudioAnchor = .center
    @State private var showingOriginal = false
    @State private var pendingTextPoint: CGPoint?
    @State private var textInputDraft: String = ""
    @State private var textFontSize: CGFloat = 36
    @State private var textBold: Bool = false

    // Color Grading state
    @State private var colorGrading: ImageStudioColorGradingParams = .default
    @State private var showingTransformFields = false
    @State private var showHighlightWarning = false
    @State private var showShadowWarning = false
    @State private var wbPickerActive: Bool = false
    @State private var cubeLut: CubeLutState?
    @State private var refTransfer: ReferenceColorTransfer?
    @State private var customPresets: [ImageStudioColorPreset] = []
    @State private var histogram: ImageHistogramData = .empty

    // Inpaint & Outpaint state
    @State private var inpaintTaskMode: ImageStudioInpaintTaskMode
    @State private var editPrompts: [WorkflowDraft.StudioEditTask: String] = [:]
    @State private var editModelID = ""
    @State private var hasMask = false
    @State private var previousLayerID: String?
    @State private var outpaintRatio: String = "自由"
    @State private var outpaintExpand: ImageStudioOutpaintExpand = .zero

    // Layer rename / Render cache / UI feedback
    @State private var renamingLayerId: String?
    @State private var layerNameDraft: String = ""
    @State private var renderedDisplay: CGImage
    @State private var renderedBefore: CGImage?
    @State private var renderedMaskOverlay: CGImage?
    @State private var compactHeader = false
    @State private var standaloneProject = false
    @State private var savedState: EditState?

    private struct EditState: Equatable {
        let revision: UUID
        let selection: ImageStudioSelectionMask?
        let grading: ImageStudioColorGradingParams
        let lut: CubeLutState?
        let reference: ReferenceColorTransfer?
        let outpaint: ImageStudioOutpaintExpand
    }

    private var editState: EditState {
        EditState(revision: document.revision, selection: document.selection, grading: colorGrading,
                  lut: cubeLut, reference: refTransfer, outpaint: outpaintExpand)
    }

    private var hasUnsavedChanges: Bool {
        if shapeDraft != nil { return true }
        if let transformFrame, document.activeTransform != nil, transformFrame != initialTransformFrame { return true }
        return (savedState.map { $0 != editState } ?? false) || !textInputDraft.isEmpty
    }
    @State private var initialTransformFrame: ImageStudioTransformFrame?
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
        do {
            if let multi = context.initialLayers {
                doc = try ImageStudioDocument.fromMultipleImages(multi)
            } else if context.isSketch {
                doc = ImageStudioDocument.blankSketch()
            } else {
                let safeIdx = min(max(0, context.initialImageIndex), context.images.count - 1)
                guard context.images.indices.contains(safeIdx), let data = context.images[safeIdx].data else {
                    throw ImageStudioError.invalidImageData
                }
                doc = try Self.loadGalleryDocument(context.images[safeIdx], model: model, fallbackData: data)
            }
        } catch {
            doc = ImageStudioDocument.blankSketch()
            _sourceLoaded = State(initialValue: false)
            _errorBanner = State(initialValue: error.localizedDescription)
        }

        _document = State(initialValue: doc)
        _colorGrading = State(initialValue: doc.colorGrading)
        _cubeLut = State(initialValue: doc.cubeLut)
        _refTransfer = State(initialValue: doc.refTransfer)
        _outpaintExpand = State(initialValue: doc.outpaintExpand)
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

    private static func loadGalleryDocument(_ item: ImageWorkspaceGalleryItem, model: WorkspaceViewModel,
                                            fallbackData: Data) throws -> ImageStudioDocument {
        let project = model.projectStore.imageStudioProjectURL(for: item.url)
        if FileManager.default.fileExists(atPath: project.path),
           let restored = try? ImageStudioProjectCodec.loadProject(from: project) {
            return restored
        }
        return try ImageStudioDocument.fromImageData(fallbackData, layerName: item.title)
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
                        displayImage: showingOriginal ? (renderedBefore ?? renderedDisplay) : renderedDisplay,
                        beforeImage: renderedBefore,
                        maskOverlayImage: renderedMaskOverlay,
                        selectionMask: document.selection,
                        canvasWidth: document.width,
                        canvasHeight: document.height,
                        studioTab: activeTab,
                        activeTool: activeTool,
                        compareMode: isEditingMask || showingOriginal ? .single : compareMode,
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
                        shapeDraft: shapeDraft,
                        selectionShape: selectionShape,
                        wbPickerActive: wbPickerActive,
                        cropRect: cropRect,
                        transformFrame: transformFrame,
                        outpaintExpand: outpaintExpand,
                        viewportCommandToken: viewportCommandToken,
                        requestedZoomAction: requestedZoomAction,
                        onCommitStroke: handleCommitStroke,
                        onCommitShape: { kind, start, end in shapeDraft = .init(kind: kind, start: start, end: end) },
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
                            updateFinishing()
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
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onGeometryChange(for: Bool.self) { $0.size.width < 1200 } action: { compactHeader = $0 }
        .onAppear {
            NSApp.keyWindow?.makeFirstResponder(nil)
            customPresets = ColorPresetStore.loadCustomPresets(layout: model.storageLayout)
            if activeTab == .inpaint {
                previousLayerID = document.snapshot.activeLayerId
                _ = document.ensureMaskLayer()
                activeTool = .brush
            }
            savedState = editState
            refreshStagePreview(recomputeHistogram: true)
        }
        .onChange(of: hasUnsavedChanges) { _, dirty in model.imageStudioHasUnsavedChanges = dirty }
        .onDisappear { model.imageStudioHasUnsavedChanges = false }
        .onChange(of: outpaintExpand) { _, _ in updateFinishing() }
        .onChange(of: shapeKind) { _, kind in
            if let draft = shapeDraft { shapeDraft = .init(kind: kind, start: draft.start, end: draft.end) }
        }
        .onChange(of: activeTab) { oldTab, nextTab in
            showingOriginal = false
            if oldTab == .inpaint {
                if let layer = document.snapshot.layers.first(where: { $0.id == previousLayerID && !$0.isMaskLayer })
                    ?? document.snapshot.layers.first(where: { !$0.isMaskLayer }) {
                    document.selectLayer(layer.id)
                }
                activeTool = .brush
            }
            wbPickerActive = false
            cropRect = nil
            if transformFrame != nil {
                document.cancelFreeTransform()
                transformFrame = nil
            }
            if nextTab == .inpaint {
                previousLayerID = document.snapshot.activeLayerId
                _ = document.ensureMaskLayer()
                activeTool = .brush
            }
            if oldTab == .outpaint || nextTab == .outpaint {
                triggerZoom(.fit)
            }
            refreshStagePreview(recomputeHistogram: nextTab == .color)
        }
    }

    // MARK: - Top Header Bar

    private var topHeaderBar: some View {
        VStack(spacing: 7) {
            HStack(spacing: 10) {
                Button {
                    if confirmDiscardEdits() { onDismiss() }
                } label: {
                    Label("返回画布", systemImage: "chevron.left")
                        .font(.callout.weight(.medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .keyboardShortcut(.cancelAction)
                .fixedSize()

                studioTitle
                Spacer(minLength: 6)

                if !compactHeader {
                    studioTabs
                    Spacer(minLength: 6)
                    headerActions
                } else {
                    workflowSaveButtons
                        .fixedSize()
                        .controlSize(.small)
                        .disabled(!sourceLoaded || !model.canSave)
                }
            }
            if compactHeader {
                HStack(spacing: 12) {
                    studioTabs
                    Spacer(minLength: 6)
                    headerActions
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(StudioVisualEffectBackdrop(material: .headerView, blendingMode: .withinWindow, isDark: model.isDarkAppearance))
    }

    private var studioTitle: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(context.nodeLabel.isEmpty ? "图像工作室" : "\(context.nodeLabel) · 图像工作室")
                .font(.callout.weight(.semibold))
                .lineLimit(1)
            Text("\(document.width) × \(document.height)")
                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                .foregroundStyle(.secondary)
                .fixedSize()
        }
        .help("\(context.nodeLabel) · \(document.snapshot.colorProfileName)")
    }

    private var studioTabs: some View {
        StudioSegmentedControl(
            options: ImageStudioTab.allCases.map { .init(value: $0, label: $0.title) },
            selection: $activeTab,
            isDark: model.isDarkAppearance
        )
        .frame(idealWidth: 344, maxWidth: 344)
    }

    private var headerActions: some View {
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
                Label(isEditingMask ? ImageStudioCompareMode.single.title : compareMode.title, systemImage: "rectangle.split.2x1")
                    .font(.caption)
            }
            .menuStyle(.borderlessButton)
            .frame(width: 82)
            .help("原图/效果对比视图")
            .disabled(isEditingMask)
            if activeTab == .color {
                Image(systemName: "eye")
                    .frame(width: 24, height: 25)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 0)
                        .onChanged { _ in showingOriginal = true }
                        .onEnded { _ in showingOriginal = false })
                    .help("按住查看调色前的图像")
                    .accessibilityLabel("按住查看调色前的图像")
            }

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
                if document.undo() { restoreFinishingAfterHistory() }
            }
            .keyboardShortcut("z", modifiers: [.command])

            StudioIconButton(symbol: "arrow.uturn.forward", help: "重做 (⇧⌘Z)", isDark: model.isDarkAppearance, size: 26, disabled: !document.canRedo) {
                if document.redo() { restoreFinishingAfterHistory() }
            }
            .keyboardShortcut("z", modifiers: [.shift, .command])

            Divider().frame(height: 16)

            Menu {
                if activeTab == .draw {
                    Section("整张画布") {
                        Button("水平翻转") { document.transformCanvas(exifOrientation: 2); restoreFinishingAfterHistory() }
                        Button("垂直翻转") { document.transformCanvas(exifOrientation: 4); restoreFinishingAfterHistory() }
                        Button("顺时针旋转 90°") { document.transformCanvas(exifOrientation: 6); restoreFinishingAfterHistory() }
                        Button("逆时针旋转 90°") { document.transformCanvas(exifOrientation: 8); restoreFinishingAfterHistory() }
                    }
                }
                Button("保存工程副本（.sstudio）…") { saveStudioProjectPanel() }
                Button("打开工程（.sstudio）…") { openStudioProjectPanel() }
                Divider()
                if case let .currentIO(nodeId, _) = currentIODestination {
                    Menu("将当前图层追加到当前 IO") {
                        Button("保留画布大小") { commitActiveLayerToWorkflow(to: .appendToIO(nodeId: nodeId), trimmed: false) }
                        Button("裁紧透明边") { commitActiveLayerToWorkflow(to: .appendToIO(nodeId: nodeId), trimmed: true) }
                    }
                    .disabled(!canExportLayer)
                }
                Button("将当前图层保存为新 IO") { commitActiveLayerToWorkflow(to: newIODestination) }
                    .disabled(!canExportLayer)
                Button("仅导出当前图层 PNG…") { exportActiveLayerToDisk() }
                Button("导出合并成图 PNG 到磁盘…") { exportFlattenedToDisk() }
            } label: {
                Image(systemName: "folder.badge.gearshape")
                    .font(.system(size: 13))
                    .frame(width: 26, height: 26)
            }
            .menuStyle(.borderlessButton)
            .frame(width: 38)
            .help("工程与磁盘导出")

            if !compactHeader {
                workflowSaveButtons
                    .fixedSize()
                    .controlSize(.small)
                    .disabled(!sourceLoaded || !model.canSave)
            }
        }
        .fixedSize()
    }

    private var currentIODestination: WorkflowDraft.StudioImageDestination? {
        guard !standaloneProject, context.initialLayers == nil, let id = context.sourceNodeId else { return nil }
        let attachment = context.images.indices.contains(selectedImageIndex)
            ? context.images[selectedImageIndex].attachment : nil
        guard context.isSketch || attachment != nil,
              model.draft?.canSaveStudioImage(to: id, replacing: attachment) == true else { return nil }
        return .currentIO(nodeId: id, attachment: attachment)
    }

    @ViewBuilder
    private var workflowSaveButtons: some View {
        if let current = currentIODestination {
            Button("另存为新 IO") { saveToNewIO() }
                .help("保留当前图片，将合并后的图片保存到新 IO 节点")
            Button("保存到当前 IO") { commitToWorkflow(current) }
                .buttonStyle(.borderedProminent)
                .help(context.isSketch ? "将草图添加到当前 IO 节点" : "替换正在编辑的图片，回到画布后可按 ⌘Z 撤销")
        } else {
            Button("保存到新 IO 节点") { saveToNewIO() }
                .buttonStyle(.borderedProminent)
                .help("将合并后的图片保存到独立的 IO 节点")
        }
    }

    private var newIODestination: WorkflowDraft.StudioImageDestination {
        let origin = model.preview?.document.nodes.first { $0.id == context.sourceNodeId }?.position
            ?? WorkflowPosition(x: 240, y: 180)
        return .newIO(position: .init(x: origin.x + 340, y: origin.y + 30), snapToGrid: model.snapToGrid)
    }

    private func saveToNewIO() { commitToWorkflow(newIODestination) }

    private var canExportLayer: Bool {
        sourceLoaded && model.canSave && document.snapshot.activeLayer?.isMaskLayer == false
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
                    Button("数值…") { showingTransformFields.toggle() }
                        .controlSize(.small)
                        .popover(isPresented: $showingTransformFields) {
                            VStack(alignment: .leading, spacing: 8) {
                                transformField("位置 X", \.x)
                                transformField("位置 Y", \.y)
                                transformField("宽度", \.width, minimum: 1)
                                transformField("高度", \.height, minimum: 1)
                                transformField("角度（°）", \.rotationRadians, unit: .pi / 180)
                                Text("按住 Shift 等比缩放，旋转每 15° 吸附。")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            .padding(12)
                            .frame(width: 245)
                        }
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
                        Toggle("连续区域", isOn: $magicWandContiguous).toggleStyle(.checkbox).controlSize(.small)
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

                    if activeTab == .draw, shapeDraft != nil {
                        Button("应用图形") {
                            do { try commitPendingShape() } catch { errorBanner = error.localizedDescription }
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                        Button("取消图形") { shapeDraft = nil }.controlSize(.small)
                    }

                    Spacer(minLength: 10)
                    Divider().frame(height: 16)

                    Button("自由变换 ⌘T") {
                        do {
                            try document.beginFreeTransform()
                            transformFrame = document.activeTransform?.frame
                            initialTransformFrame = transformFrame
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

    private func transformField(_ title: String, _ key: WritableKeyPath<ImageStudioTransformFrame, CGFloat>,
                                minimum: CGFloat = -32768, unit: CGFloat = 1) -> some View {
        let binding = Binding<Double>(
            get: { Double((transformFrame?[keyPath: key] ?? 0) / unit) },
            set: { value in
                guard var frame = transformFrame, value.isFinite else { return }
                frame[keyPath: key] = max(minimum, min(32768, CGFloat(value))) * unit
                transformFrame = frame
                document.updateFreeTransform(frame)
                refreshStagePreview()
            }
        )
        return HStack {
            Text(title)
            Spacer()
            TextField(title, value: binding, format: .number.precision(.fractionLength(0...2)))
                .labelsHidden()
                .frame(width: 88)
        }
    }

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
                showHighlightWarning: $showHighlightWarning,
                showShadowWarning: $showShadowWarning,
                wbPickerActive: $wbPickerActive,
                cubeLut: $cubeLut,
                refTransfer: $refTransfer,
                histogram: histogram,
                customPresets: customPresets,
                isDark: isDark,
                onAutoTone: {
                    let base = document.renderComposite(includeMaskOverlay: false, excludeMaskLayer: true, applyGrading: false)
                    colorGrading = ImageStudioColorEngine.computeAutoTone(from: base)
                    refreshStagePreview(recomputeHistogram: true)
                    showTemporaryStatus("已应用自动校色")
                },
                onApplyGrading: applyGrading,
                onResetAll: {
                    colorGrading = .default
                    cubeLut = nil
                    refTransfer = nil
                    showHighlightWarning = false
                    showShadowWarning = false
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
                    refreshStagePreview(recomputeHistogram: true)
                }
            )
        case .inpaint, .outpaint:
            aiEditInspector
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
                                document.setLayerOpacity(active.id, opacity: $0)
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
                .draggable("studio-layer:\(layer.id)")
                .help("拖动缩略图调整图层顺序")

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
        .dropDestination(for: String.self) { items, _ in
            guard let item = items.first, item.hasPrefix("studio-layer:") else { return false }
            let id = String(item.dropFirst("studio-layer:".count))
            guard id != layer.id, document.snapshot.layers.contains(where: { $0.id == id }) else { return false }
            document.moveLayer(id, toPositionOf: layer.id)
            refreshStagePreview()
            return true
        }
        .onTapGesture {
            document.selectLayer(layer.id)
            renderRevision += 1
        }
    }

    // MARK: - Inpaint / Erase Inspector

    private var isEditingMask: Bool { activeTab == .inpaint || activeTab == .outpaint }

    private var editTask: WorkflowDraft.StudioEditTask {
        activeTab == .outpaint ? .outpaint : (inpaintTaskMode == .erase ? .erase : .inpaint)
    }

    private var editPrompt: Binding<String> {
        let task = editTask
        return Binding(get: { editPrompts[task] ?? "" }, set: { editPrompts[task] = $0 })
    }

    private var aiEditInspector: some View {
        let options = model.catalog.studioEditOptions
        let route = options.first(where: { $0.id == editModelID })?.id ?? options.first?.id ?? ""
        let dims = outpaintExpand.outputDimensions(forWidth: document.width, height: document.height)
        let overLimit = !ImageStudioCodec.supportsCanvas(width: dims.width, height: dims.height)
        let ready = activeTab == .inpaint ? hasMask : (outpaintExpand.totalExpand > 0 && !overLimit)
        return VStack(alignment: .leading, spacing: 12) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if activeTab == .inpaint {
                        inpaintInspector
                    } else {
                        outpaintInspector
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            Divider()
            if model.checkingEngine {
                Text("正在连接本地引擎…").font(.caption)
            } else if !model.hasExecutionService {
                Button("连接本地引擎") { Task { await model.connectEngine() } }
                if let error = model.catalogError { Text(error).font(.caption).lineLimit(2).help(error) }
            } else if options.isEmpty {
                Text("请在模型设置中启用支持蒙版编辑的图片模型。").font(.caption)
                Button("打开模型设置") { model.showingModelSettings = true }
            } else {
                Picker("图片模型", selection: Binding(get: { route }, set: { editModelID = $0 })) {
                    ForEach(options) { option in Text(option.label).tag(option.id) }
                }
                .font(.caption)
            }
            if activeTab == .outpaint && !ready {
                Text(overLimit ? "扩图后的单边或总像素超出上限，请缩小边距。" : "请拖动边缘、填写边距或选择目标比例。")
                    .font(.caption).foregroundStyle(overLimit ? Color.red : Color.secondary)
            }
            Button { submitEdit(modelID: route) } label: {
                Text("执行\(editTask.title)").font(.callout.weight(.semibold)).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(!ready || !sourceLoaded || !model.canSave || model.needsRunVerification || !model.hasExecutionService ||
                      model.checkingEngine || route.isEmpty)
        }
        .padding(14)
        .frame(width: 296)
        .background(StudioVisualEffectBackdrop(material: .sidebar, blendingMode: .withinWindow, isDark: isDark))
    }

    private var inpaintInspector: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(inpaintTaskMode == .inpaint ? "局部重绘（Inpaint）" : "智能消除（Erase）")
                    .font(.callout.weight(.semibold))
                Text("用画笔涂抹要修改的区域，用橡皮擦去多余的蒙版。执行后会在画布上新建底图和 AI 节点，保留原图。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text(inpaintTaskMode == .inpaint ? "重绘提示词" : "消除说明（可选）")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                TextEditor(text: editPrompt)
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
                Text(hasMask ? "已选中红色覆盖区域" : "请先涂抹要修改的区域")
                    .font(.caption)
                    .foregroundStyle(hasMask ? .primary : .secondary)
            }
        }
    }

    // MARK: - Outpaint Inspector

    private var outpaintInspector: some View {
        let dims = outpaintExpand.outputDimensions(forWidth: document.width, height: document.height)
        let overLimit = !ImageStudioCodec.supportsCanvas(width: dims.width, height: dims.height)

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
                        updateFinishing()
                        outpaintRatio = "自由"
                        triggerZoom(.fit)
                    }
                    .controlSize(.mini)
                }
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                    outpaintEdgeField("向上", edge: \.top)
                    outpaintEdgeField("向下", edge: \.bottom)
                    outpaintEdgeField("向左", edge: \.left)
                    outpaintEdgeField("向右", edge: \.right)
                }
                Text("也可直接在画布上拖动四条虚线边缘手柄微调扩图范围。")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("扩图提示词（可选）").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                TextEditor(text: editPrompt)
                    .font(.callout)
                    .frame(height: 92)
                    .padding(6)
                    .background(Color.secondary.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).stroke(palette.hairlineBorder, lineWidth: 0.7))
            }
        }
    }

    private func outpaintEdgeField(_ label: String, edge: WritableKeyPath<ImageStudioOutpaintExpand, Int>) -> some View {
        let value = Binding(get: { outpaintExpand[keyPath: edge] }, set: { pixels in
            outpaintExpand[keyPath: edge] = min(ImageStudioCodec.maxImageSide, max(0, pixels))
            updateFinishing()
            outpaintRatio = "自由"
            triggerZoom(.fit)
        })
        return HStack(spacing: 4) {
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
                    Button("取消") { pendingTextPoint = nil; textInputDraft = "" }.controlSize(.small)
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
            if resizeMode == "canvas" {
                Picker("画布锚点", selection: $resizeAnchor) {
                    ForEach(ImageStudioAnchor.allCases, id: \.self) { anchor in
                        Text(anchor.title).tag(anchor)
                    }
                }
                .controlSize(.small)
            }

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

    private func updateFinishing() {
        document.updateFinishing(.init(grading: colorGrading, lut: cubeLut, reference: refTransfer, outpaint: outpaintExpand))
    }

    private func restoreFinishingAfterHistory() {
        colorGrading = document.colorGrading
        cubeLut = document.cubeLut
        refTransfer = document.refTransfer
        outpaintExpand = document.outpaintExpand
        outpaintRatio = "自由"
        transformFrame = nil
        cropRect = nil
        if activeTab == .inpaint { _ = document.ensureMaskLayer() }
        refreshStagePreview(recomputeHistogram: true)
        triggerZoom(.fit)
    }

    private func applyGrading(merged: Bool) {
        do {
            updateFinishing()
            try document.applyGrading(toMergedCanvas: merged)
            restoreFinishingAfterHistory()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func refreshStagePreview(recomputeHistogram: Bool = false) {
        updateFinishing()
        hasMask = activeTab == .inpaint && document.hasMaskPaintPixels()
        let base = document.renderComposite(includeMaskOverlay: false, excludeMaskLayer: true, applyGrading: false)
        renderedBefore = base
        let graded = ImageStudioColorEngine.applyGrading(
            to: base,
            params: colorGrading,
            cubeLut: cubeLut,
            refTransfer: refTransfer
        )
        renderedDisplay = ImageStudioColorEngine.applyGrading(
            to: graded,
            params: .default,
            showHighlightWarning: activeTab == .color && showHighlightWarning,
            showShadowWarning: activeTab == .color && showShadowWarning
        )

        renderedMaskOverlay = activeTab == .inpaint ? document.maskOverlay() : nil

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

    private func commitPendingShape() throws {
        guard let shapeDraft else { return }
        guard activeTab != .inpaint, document.snapshot.activeLayer?.isMaskLayer != true else {
            throw ModelSettingsError.message("请回到「绘制与合成」，应用或取消待提交的图形。")
        }
        try document.applyShape(kind: shapeDraft.kind, start: shapeDraft.start, end: shapeDraft.end,
                                strokeColor: paintColor, strokeWidth: shapeStrokeWidth,
                                filled: shapeFilled, fillColor: shapeFillColor, sides: shapeSides)
        self.shapeDraft = nil
        refreshStagePreview()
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
        document.applyMagicWand(at: point, tolerance: magicWandTolerance, contiguous: magicWandContiguous, op: selectionOp, featherRadius: selectionFeather)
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
        textInputDraft = ""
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
            default: try document.resizeCanvas(width: w, height: h, anchor: resizeAnchor)
            }
            showingResizePopover = false
            refreshStagePreview(recomputeHistogram: true)
            triggerZoom(.fit)
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func confirmDiscardEdits() -> Bool {
        guard hasUnsavedChanges else { return true }
        return model.confirmDiscardImageStudio()
    }

    private func switchActiveImage(to idx: Int) {
        guard context.images.indices.contains(idx), let data = context.images[idx].data,
              (idx != selectedImageIndex || standaloneProject), confirmDiscardEdits() else { return }
        do {
            let loaded = try Self.loadGalleryDocument(context.images[idx], model: model, fallbackData: data)
            selectedImageIndex = idx
            installDocument(loaded, standalone: false)
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func installDocument(_ loaded: ImageStudioDocument, standalone: Bool) {
        document = loaded
        standaloneProject = standalone
        sourceLoaded = true
        errorBanner = nil
        colorGrading = loaded.colorGrading
        outpaintExpand = loaded.outpaintExpand
        outpaintRatio = "自由"
        editPrompts = [:]
        cubeLut = loaded.cubeLut
        refTransfer = loaded.refTransfer
        cropRect = nil
        shapeDraft = nil
        transformFrame = nil
        pendingTextPoint = nil
        textInputDraft = ""
        previousLayerID = nil
        if activeTab == .inpaint {
            previousLayerID = loaded.snapshot.activeLayerId
            _ = loaded.ensureMaskLayer()
        }
        savedState = editState
        refreshStagePreview(recomputeHistogram: true)
        triggerZoom(.fit)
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
                commitPendingTransform()
                try commitPendingShape()
                updateFinishing()
                try ImageStudioProjectCodec.saveProject(document, to: url)
                savedState = editState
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
        if panel.runModal() == .OK, let url = panel.url, confirmDiscardEdits() {
            do {
                let loaded = try ImageStudioProjectCodec.loadProject(from: url)
                installDocument(loaded, standalone: true)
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
                try commitPendingShape()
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

    private func commitPendingTransform() {
        if transformFrame != nil {
            document.commitFreeTransform()
            transformFrame = nil
            refreshStagePreview()
        }
    }

    private func commitToWorkflow(_ destination: WorkflowDraft.StudioImageDestination) {
        do {
            commitPendingTransform()
            try commitPendingShape()
            updateFinishing()
            let png = try document.exportFlattenedPNG(cubeLut: cubeLut, refTransfer: refTransfer)
            try model.commitImageStudioExport(pngData: png, context: context, destination: destination, editableDocument: document)
            onDismiss()
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func commitActiveLayerToWorkflow(to destination: WorkflowDraft.StudioImageDestination, trimmed: Bool? = nil) {
        do {
            commitPendingTransform()
            try commitPendingShape()
            let png = try trimmed.map { try document.exportPlacedLayerPNG(trimmed: $0) } ?? document.exportActiveLayerPNG()
            try model.commitImageStudioExport(pngData: png, context: context, destination: destination)
            showTemporaryStatus("已将当前图层保存到 IO")
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func submitEdit(modelID: String) {
        do {
            if shapeDraft != nil {
                throw ModelSettingsError.message("请先在「绘制与合成」应用或取消待提交图形。")
            }
            let base: Data
            let mask: Data
            if editTask == .outpaint {
                let exported = try document.exportOutpaintBaseAndMask(expand: outpaintExpand, cubeLut: cubeLut, refTransfer: refTransfer)
                (base, mask) = (exported.paddedPNG, exported.maskPNG)
            } else {
                let exported = try document.exportInpaintBaseAndMask(cubeLut: cubeLut, refTransfer: refTransfer)
                (base, mask) = (exported.basePNG, exported.maskPNG)
            }
            try model.runAiEditFromImageStudio(
                context: context, task: editTask, modelID: modelID, basePNG: base, maskPNG: mask,
                prompt: editPrompts[editTask] ?? "", ratio: outpaintRatio == "自由" ? nil : outpaintRatio
            )
            onDismiss()
        } catch {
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
