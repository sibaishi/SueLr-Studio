import AppKit
import StudioCore
import SwiftUI

// MARK: - SwiftUI Bridge for AppKit Image Studio Stage

struct ImageStudioShapeDraft: Equatable {
    let kind: ImageStudioShapeKind
    let start: CGPoint
    let end: CGPoint
}

struct ImageStudioCanvasView: NSViewRepresentable {
    let displayImage: CGImage
    let beforeImage: CGImage?
    let maskOverlayImage: CGImage?
    let selectionMask: ImageStudioSelectionMask?
    let canvasWidth: Int
    let canvasHeight: Int
    let studioTab: ImageStudioTab
    let activeTool: ImageStudioTool
    let compareMode: ImageStudioCompareMode
    let isDark: Bool
    let isSketch: Bool

    let brushSize: CGFloat
    let brushOpacity: Double
    let stabilization: Double
    let paintColor: ImageStudioColor
    let gradientEndColor: ImageStudioColor
    let shapeKind: ImageStudioShapeKind
    let shapeStrokeWidth: CGFloat
    let shapeFilled: Bool
    let shapeFillColor: ImageStudioColor
    let shapeSides: Int
    let shapeDraft: ImageStudioShapeDraft?
    let selectionShape: ImageStudioSelectionShape
    let wbPickerActive: Bool
    let cropRect: ImageStudioCropRect?
    let transformFrame: ImageStudioTransformFrame?
    let outpaintExpand: ImageStudioOutpaintExpand
    let viewportCommandToken: Int
    let requestedZoomAction: StageZoomAction?

    let onCommitStroke: ([ImageStudioStrokePoint], Bool) -> Void
    let onCommitShape: (ImageStudioShapeKind, CGPoint, CGPoint) -> Void
    let onCommitRecognizedFreehand: ([CGPoint]) -> Void
    let onCommitSelection: (ImageStudioSelectionShape, CGRect, [CGPoint]) -> Void
    let onMagicWandClick: (CGPoint) -> Void
    let onFloodFillClick: (CGPoint) -> Void
    let onCommitGradient: (CGPoint, CGPoint) -> Void
    let onSampleColor: (CGPoint, Bool) -> Void
    let onTextPlaceClick: (CGPoint) -> Void
    let onUpdateCropRect: (ImageStudioCropRect) -> Void
    let onUpdateTransformFrame: (ImageStudioTransformFrame) -> Void
    let onUpdateOutpaintExpand: (ImageStudioOutpaintExpand) -> Void
    let onZoomPercentChanged: (Int) -> Void

    enum StageZoomAction: Equatable {
        case fit
        case zoomIn
        case zoomOut
        case actualPixels
    }

    func makeNSView(context: Context) -> ImageStudioStageNSView {
        let view = ImageStudioStageNSView()
        view.configureCallbacks(
            onCommitStroke: onCommitStroke,
            onCommitShape: onCommitShape,
            onCommitRecognizedFreehand: onCommitRecognizedFreehand,
            onCommitSelection: onCommitSelection,
            onMagicWandClick: onMagicWandClick,
            onFloodFillClick: onFloodFillClick,
            onCommitGradient: onCommitGradient,
            onSampleColor: onSampleColor,
            onTextPlaceClick: onTextPlaceClick,
            onUpdateCropRect: onUpdateCropRect,
            onUpdateTransformFrame: onUpdateTransformFrame,
            onUpdateOutpaintExpand: onUpdateOutpaintExpand,
            onZoomPercentChanged: onZoomPercentChanged
        )
        return view
    }

    func updateNSView(_ nsView: ImageStudioStageNSView, context: Context) {
        nsView.configureCallbacks(
            onCommitStroke: onCommitStroke,
            onCommitShape: onCommitShape,
            onCommitRecognizedFreehand: onCommitRecognizedFreehand,
            onCommitSelection: onCommitSelection,
            onMagicWandClick: onMagicWandClick,
            onFloodFillClick: onFloodFillClick,
            onCommitGradient: onCommitGradient,
            onSampleColor: onSampleColor,
            onTextPlaceClick: onTextPlaceClick,
            onUpdateCropRect: onUpdateCropRect,
            onUpdateTransformFrame: onUpdateTransformFrame,
            onUpdateOutpaintExpand: onUpdateOutpaintExpand,
            onZoomPercentChanged: onZoomPercentChanged
        )

        let dimsChanged = nsView.canvasWidth != canvasWidth || nsView.canvasHeight != canvasHeight
        nsView.displayImage = displayImage
        nsView.beforeImage = beforeImage
        nsView.maskOverlayImage = maskOverlayImage
        nsView.selectionMask = selectionMask
        nsView.canvasWidth = canvasWidth
        nsView.canvasHeight = canvasHeight
        nsView.studioTab = studioTab
        nsView.activeTool = activeTool
        nsView.compareMode = compareMode
        nsView.isDark = isDark
        nsView.isSketch = isSketch
        nsView.brushSize = brushSize
        nsView.brushOpacity = brushOpacity
        nsView.stabilization = stabilization
        nsView.paintColor = paintColor
        nsView.gradientEndColor = gradientEndColor
        nsView.shapeKind = shapeKind
        nsView.shapeStrokeWidth = shapeStrokeWidth
        nsView.shapeFilled = shapeFilled
        nsView.shapeFillColor = shapeFillColor
        nsView.shapeSides = shapeSides
        nsView.shapeDraft = shapeDraft
        nsView.selectionShape = selectionShape
        nsView.wbPickerActive = wbPickerActive
        nsView.cropRect = cropRect
        nsView.transformFrame = transformFrame
        nsView.outpaintExpand = outpaintExpand

        if dimsChanged {
            nsView.fitCanvasToView()
        } else if nsView.lastHandledViewportCommandToken != viewportCommandToken {
            nsView.lastHandledViewportCommandToken = viewportCommandToken
            if let action = requestedZoomAction {
                nsView.applyZoomAction(action)
            }
        }
        nsView.needsDisplay = true
    }
}

// MARK: - Native AppKit High-FPS Stage NSView

final class ImageStudioStageNSView: NSView {
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    var displayImage: CGImage?
    var beforeImage: CGImage?
    var maskOverlayImage: CGImage?
    var selectionMask: ImageStudioSelectionMask? {
        didSet {
            if selectionMask != oldValue {
                selectionOverlayCG = selectionMask.flatMap { Self.makeSelectionTintOverlay($0) }
            }
        }
    }
    private var selectionOverlayCG: CGImage?

    var canvasWidth: Int = 768
    var canvasHeight: Int = 768
    var studioTab: ImageStudioTab = .draw
    var activeTool: ImageStudioTool = .brush
    var compareMode: ImageStudioCompareMode = .single
    var isDark: Bool = true
    var isSketch: Bool = false

    var brushSize: CGFloat = 26
    var brushOpacity: Double = 1.0
    var stabilization: Double = 25
    var paintColor: ImageStudioColor = ImageStudioColor(hex: "#ff375f")
    var gradientEndColor: ImageStudioColor = ImageStudioColor(hex: "#ffffff")
    var shapeKind: ImageStudioShapeKind = .rectangle
    var shapeStrokeWidth: CGFloat = 4
    var shapeFilled: Bool = false
    var shapeFillColor: ImageStudioColor = ImageStudioColor(hex: "#ffffff")
    var shapeSides: Int = 5
    var shapeDraft: ImageStudioShapeDraft?
    var selectionShape: ImageStudioSelectionShape = .rectangle
    var wbPickerActive: Bool = false
    var cropRect: ImageStudioCropRect?
    var transformFrame: ImageStudioTransformFrame?
    var outpaintExpand: ImageStudioOutpaintExpand = .zero

    private var fittedSize: CGSize? = .zero
    var lastHandledViewportCommandToken = 0

    // Viewport state
    private var zoom: CGFloat = 1.0
    private var panOffset: CGPoint = .zero
    private var splitRatio: CGFloat = 0.5
    private var spacePressed = false
    private var hoverCanvasPoint: CGPoint?
    private var hoverViewPoint: CGPoint?
    private var trackingAreaRef: NSTrackingArea?

    // Active drag state
    private enum DragKind {
        case none
        case pan(startView: CGPoint, startPan: CGPoint)
        case splitSlider
        case stroke(isEraser: Bool)
        case shape(anchor: CGPoint, current: CGPoint, movingStart: Bool)
        case recognizeFreehand
        case selectionRect(startCanvas: CGPoint, currentCanvas: CGPoint)
        case selectionLasso
        case gradient(startCanvas: CGPoint, currentCanvas: CGPoint)
        case cropHandle(handle: RectHandle, startCanvas: CGPoint, initial: ImageStudioCropRect)
        case transformHandle(handle: TransformHandle, startCanvas: CGPoint, initial: ImageStudioTransformFrame)
        case outpaintEdge(edge: OutpaintEdge, startCanvas: CGPoint, initial: ImageStudioOutpaintExpand)
    }

    private enum RectHandle {
        case move, topLeft, top, topRight, right, bottomRight, bottom, bottomLeft, left
    }

    private enum TransformHandle {
        case move, rotate
        case resize(x: CGFloat, y: CGFloat)
    }

    private static let transformHandleDirections: [CGPoint] = [
        .init(x: -1, y: -1), .init(x: 1, y: -1), .init(x: -1, y: 1), .init(x: 1, y: 1),
        .init(x: 0, y: -1), .init(x: 1, y: 0), .init(x: 0, y: 1), .init(x: -1, y: 0),
    ]

    private enum OutpaintEdge {
        case top, right, bottom, left
    }

    private var activeDrag: DragKind = .none
    private var liveStrokePoints: [ImageStudioStrokePoint] = []
    private var liveFreehandPoints: [CGPoint] = []
    private var lastStrokeTime: TimeInterval = 0

    // Callbacks
    private var onCommitStroke: (([ImageStudioStrokePoint], Bool) -> Void)?
    private var onCommitShape: ((ImageStudioShapeKind, CGPoint, CGPoint) -> Void)?
    private var onCommitRecognizedFreehand: (([CGPoint]) -> Void)?
    private var onCommitSelection: ((ImageStudioSelectionShape, CGRect, [CGPoint]) -> Void)?
    private var onMagicWandClick: ((CGPoint) -> Void)?
    private var onFloodFillClick: ((CGPoint) -> Void)?
    private var onCommitGradient: ((CGPoint, CGPoint) -> Void)?
    private var onSampleColor: ((CGPoint, Bool) -> Void)?
    private var onTextPlaceClick: ((CGPoint) -> Void)?
    private var onUpdateCropRect: ((ImageStudioCropRect) -> Void)?
    private var onUpdateTransformFrame: ((ImageStudioTransformFrame) -> Void)?
    private var onUpdateOutpaintExpand: ((ImageStudioOutpaintExpand) -> Void)?
    private var onZoomPercentChanged: ((Int) -> Void)?

    func configureCallbacks(
        onCommitStroke: @escaping ([ImageStudioStrokePoint], Bool) -> Void,
        onCommitShape: @escaping (ImageStudioShapeKind, CGPoint, CGPoint) -> Void,
        onCommitRecognizedFreehand: @escaping ([CGPoint]) -> Void,
        onCommitSelection: @escaping (ImageStudioSelectionShape, CGRect, [CGPoint]) -> Void,
        onMagicWandClick: @escaping (CGPoint) -> Void,
        onFloodFillClick: @escaping (CGPoint) -> Void,
        onCommitGradient: @escaping (CGPoint, CGPoint) -> Void,
        onSampleColor: @escaping (CGPoint, Bool) -> Void,
        onTextPlaceClick: @escaping (CGPoint) -> Void,
        onUpdateCropRect: @escaping (ImageStudioCropRect) -> Void,
        onUpdateTransformFrame: @escaping (ImageStudioTransformFrame) -> Void,
        onUpdateOutpaintExpand: @escaping (ImageStudioOutpaintExpand) -> Void,
        onZoomPercentChanged: @escaping (Int) -> Void
    ) {
        self.onCommitStroke = onCommitStroke
        self.onCommitShape = onCommitShape
        self.onCommitRecognizedFreehand = onCommitRecognizedFreehand
        self.onCommitSelection = onCommitSelection
        self.onMagicWandClick = onMagicWandClick
        self.onFloodFillClick = onFloodFillClick
        self.onCommitGradient = onCommitGradient
        self.onSampleColor = onSampleColor
        self.onTextPlaceClick = onTextPlaceClick
        self.onUpdateCropRect = onUpdateCropRect
        self.onUpdateTransformFrame = onUpdateTransformFrame
        self.onUpdateOutpaintExpand = onUpdateOutpaintExpand
        self.onZoomPercentChanged = onZoomPercentChanged
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingAreaRef {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.activeInKeyWindow, .mouseMoved, .mouseEnteredAndExited, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingAreaRef = area
    }

    override func layout() {
        super.layout()
        if let fittedSize, fittedSize != bounds.size {
            fitCanvasToView()
        }
    }

    func applyZoomAction(_ action: ImageStudioCanvasView.StageZoomAction) {
        switch action {
        case .fit:
            fitCanvasToView()
        case .zoomIn:
            setZoom(zoom * 1.25)
        case .zoomOut:
            setZoom(zoom / 1.25)
        case .actualPixels:
            panOffset = .zero
            setZoom(1.0)
        }
    }

    func fitCanvasToView() {
        guard bounds.width > 60, bounds.height > 60, canvasWidth > 0, canvasHeight > 0 else { return }
        fittedSize = bounds.size
        let pad: CGFloat = studioTab == .outpaint ? 72 : 36
        let totalW = CGFloat(canvasWidth + (studioTab == .outpaint ? (outpaintExpand.left + outpaintExpand.right) : 0))
        let totalH = CGFloat(canvasHeight + (studioTab == .outpaint ? (outpaintExpand.top + outpaintExpand.bottom) : 0))
        let availW = max(80, bounds.width - pad * 2)
        let availH = max(80, bounds.height - pad * 2)
        let fitScale = min(availW / max(1, totalW), availH / max(1, totalH))
        setZoom(min(2.0, fitScale), fitting: true)
        panOffset = studioTab == .outpaint ? CGPoint(
            x: CGFloat(outpaintExpand.left - outpaintExpand.right) * zoom / 2,
            y: CGFloat(outpaintExpand.top - outpaintExpand.bottom) * zoom / 2
        ) : .zero
    }

    private func setZoom(_ next: CGFloat, fitting: Bool = false) {
        if !fitting { fittedSize = nil }
        zoom = min(8.0, max(0.01, next))
        // Layout and updateNSView must finish before the SwiftUI zoom label changes.
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.onZoomPercentChanged?(Int((self.zoom * 100).rounded()))
        }
        needsDisplay = true
    }

    // MARK: Coordinate Conversion

    private var canvasScreenRect: CGRect {
        let w = CGFloat(canvasWidth) * zoom
        let h = CGFloat(canvasHeight) * zoom
        let cx = bounds.midX + panOffset.x
        let cy = bounds.midY + panOffset.y
        return CGRect(x: cx - w / 2, y: cy - h / 2, width: w, height: h)
    }

    private func viewToCanvas(_ pt: CGPoint) -> CGPoint {
        let r = canvasScreenRect
        return CGPoint(x: (pt.x - r.minX) / zoom, y: (pt.y - r.minY) / zoom)
    }

    private func canvasToView(_ pt: CGPoint) -> CGPoint {
        let r = canvasScreenRect
        return CGPoint(x: r.minX + pt.x * zoom, y: r.minY + pt.y * zoom)
    }

    // MARK: Keyboard & Gesture Events

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 49 { // Spacebar
            spacePressed = true
            NSCursor.openHand.set()
            return
        }
        super.keyDown(with: event)
    }

    override func keyUp(with event: NSEvent) {
        if event.keyCode == 49 {
            spacePressed = false
            NSCursor.arrow.set()
            return
        }
        super.keyUp(with: event)
    }

    override func magnify(with event: NSEvent) {
        setZoom(zoom * (1.0 + event.magnification))
    }

    override func scrollWheel(with event: NSEvent) {
        if event.modifierFlags.contains(.command) || event.modifierFlags.contains(.option) {
            let factor = 1.0 + (event.scrollingDeltaY * 0.008)
            setZoom(zoom * max(0.5, min(1.5, factor)))
        } else {
            fittedSize = nil
            panOffset.x += event.scrollingDeltaX
            panOffset.y += event.scrollingDeltaY
            needsDisplay = true
        }
    }

    override func mouseMoved(with event: NSEvent) {
        let vp = convert(event.locationInWindow, from: nil)
        hoverViewPoint = vp
        hoverCanvasPoint = viewToCanvas(vp)
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        hoverViewPoint = nil
        hoverCanvasPoint = nil
        needsDisplay = true
    }

    // MARK: Mouse Down / Dragged / Up

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        let vp = convert(event.locationInWindow, from: nil)
        let cp = viewToCanvas(vp)
        hoverViewPoint = vp
        hoverCanvasPoint = cp

        // 1. Split compare slider hit test
        if compareMode == .split {
            let r = canvasScreenRect
            let splitX = r.minX + r.width * splitRatio
            if abs(vp.x - splitX) <= 14 && vp.y >= r.minY - 24 && vp.y <= r.maxY + 24 {
                activeDrag = .splitSlider
                return
            }
        }

        // 2. Spacebar or Pan tool
        if spacePressed || (studioTab == .draw && activeTool == .pan) || (studioTab == .color && !wbPickerActive) {
            if studioTab == .color && wbPickerActive {
                onSampleColor?(cp, true)
                return
            }
            activeDrag = .pan(startView: vp, startPan: panOffset)
            NSCursor.closedHand.set()
            return
        }

        // 3. White-balance picker in Color tab
        if wbPickerActive {
            onSampleColor?(cp, true)
            return
        }

        // 4. Outpaint 4-edge handles
        if studioTab == .outpaint {
            if let edge = hitTestOutpaintEdge(viewPoint: vp) {
                activeDrag = .outpaintEdge(edge: edge, startCanvas: cp, initial: outpaintExpand)
                return
            }
            activeDrag = .pan(startView: vp, startPan: panOffset)
            return
        }

        // 5. Free Transform (⌘T) handles
        if let tf = transformFrame {
            let handle = hitTestTransformHandle(viewPoint: vp, frame: tf)
            activeDrag = .transformHandle(handle: handle, startCanvas: cp, initial: tf)
            return
        }

        // 6. Crop tool handles
        if studioTab == .draw && activeTool == .crop {
            let current = cropRect ?? ImageStudioCropRect(x: 0, y: 0, width: canvasWidth, height: canvasHeight)
            let handle = hitTestCropHandle(viewPoint: vp, crop: current)
            activeDrag = .cropHandle(handle: handle, startCanvas: cp, initial: current)
            return
        }

        // 7. Inpaint mask painting / erasing
        if studioTab == .inpaint {
            let isEraser = (activeTool == .eraser)
            let radius = max(1, (brushSize * max(0.2, CGFloat(event.pressure > 0 ? event.pressure : 1.0))) / 2)
            liveStrokePoints = [ImageStudioStrokePoint(x: cp.x, y: cp.y, radius: radius)]
            lastStrokeTime = event.timestamp
            activeDrag = .stroke(isEraser: isEraser)
            needsDisplay = true
            return
        }

        // 8. Draw tab tools
        switch activeTool {
        case .pan:
            activeDrag = .pan(startView: vp, startPan: panOffset)
        case .brush, .eraser:
            let pressure = event.pressure > 0 ? CGFloat(max(0.18, min(1.0, event.pressure))) : 1.0
            let r = max(0.5, (brushSize * pressure) / 2.0)
            liveStrokePoints = [ImageStudioStrokePoint(x: cp.x, y: cp.y, radius: r)]
            lastStrokeTime = event.timestamp
            activeDrag = .stroke(isEraser: activeTool == .eraser)
        case .eyedropper:
            onSampleColor?(cp, false)
        case .text:
            onTextPlaceClick?(cp)
        case .magicWand:
            onMagicWandClick?(cp)
        case .fill:
            onFloodFillClick?(cp)
        case .gradient:
            activeDrag = .gradient(startCanvas: cp, currentCanvas: cp)
        case .shape:
            if let draft = shapeDraft {
                if hypot(vp.x - canvasToView(draft.start).x, vp.y - canvasToView(draft.start).y) <= 12 {
                    activeDrag = .shape(anchor: draft.end, current: draft.start, movingStart: true)
                } else if hypot(vp.x - canvasToView(draft.end).x, vp.y - canvasToView(draft.end).y) <= 12 {
                    activeDrag = .shape(anchor: draft.start, current: draft.end, movingStart: false)
                }
            } else {
                activeDrag = .shape(anchor: cp, current: cp, movingStart: false)
            }
        case .recognize:
            liveFreehandPoints = [cp]
            activeDrag = .recognizeFreehand
        case .selection:
            if selectionShape == .lasso {
                liveFreehandPoints = [cp]
                activeDrag = .selectionLasso
            } else {
                activeDrag = .selectionRect(startCanvas: cp, currentCanvas: cp)
            }
        case .crop:
            break
        }
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        let vp = convert(event.locationInWindow, from: nil)
        let cp = viewToCanvas(vp)
        hoverViewPoint = vp
        hoverCanvasPoint = cp

        switch activeDrag {
        case .none:
            break
        case .pan(let startView, let startPan):
            fittedSize = nil
            panOffset = CGPoint(x: startPan.x + (vp.x - startView.x), y: startPan.y + (vp.y - startView.y))
        case .splitSlider:
            let r = canvasScreenRect
            if r.width > 1 {
                splitRatio = min(0.98, max(0.02, (vp.x - r.minX) / r.width))
            }
        case .stroke:
            let pressure = event.pressure > 0 ? CGFloat(max(0.18, min(1.0, event.pressure))) : 1.0
            let rawRadius = max(0.5, (brushSize * pressure) / 2.0)
            let elapsedMs = max(1.0, (event.timestamp - lastStrokeTime) * 1000.0)
            lastStrokeTime = event.timestamp
            if let prev = liveStrokePoints.last, studioTab == .draw, stabilization > 0 {
                let w = CGFloat(-expm1(-elapsedMs / (8.0 + stabilization * 0.9)))
                let sx = prev.x + (cp.x - prev.x) * w
                let sy = prev.y + (cp.y - prev.y) * w
                let sr = prev.radius + (rawRadius - prev.radius) * w
                liveStrokePoints.append(ImageStudioStrokePoint(x: sx, y: sy, radius: sr))
            } else {
                liveStrokePoints.append(ImageStudioStrokePoint(x: cp.x, y: cp.y, radius: rawRadius))
            }
        case .shape(let start, _, let movingStart):
            var end = cp
            if event.modifierFlags.contains(.shift) {
                let dx = end.x - start.x
                let dy = end.y - start.y
                let side = max(abs(dx), abs(dy))
                end = CGPoint(x: start.x + (dx >= 0 ? side : -side), y: start.y + (dy >= 0 ? side : -side))
            }
            activeDrag = .shape(anchor: start, current: end, movingStart: movingStart)
        case .recognizeFreehand, .selectionLasso:
            if let last = liveFreehandPoints.last, hypot(cp.x - last.x, cp.y - last.y) >= 2.0 {
                liveFreehandPoints.append(cp)
            }
        case .selectionRect(let start, _):
            var end = cp
            if event.modifierFlags.contains(.shift) {
                let side = max(abs(end.x - start.x), abs(end.y - start.y))
                end = CGPoint(x: start.x + (end.x >= start.x ? side : -side), y: start.y + (end.y >= start.y ? side : -side))
            }
            activeDrag = .selectionRect(startCanvas: start, currentCanvas: end)
        case .gradient(let start, _):
            activeDrag = .gradient(startCanvas: start, currentCanvas: cp)
        case .cropHandle(let handle, let start, let initial):
            let dx = Int((cp.x - start.x).rounded())
            let dy = Int((cp.y - start.y).rounded())
            let updated = applyCropDrag(initial: initial, handle: handle, dx: dx, dy: dy)
            cropRect = updated
            onUpdateCropRect?(updated)
        case .transformHandle(let handle, let start, let initial):
            let updated = applyTransformDrag(initial: initial, handle: handle, start: start, current: cp,
                                             constrained: event.modifierFlags.contains(.shift))
            transformFrame = updated
            onUpdateTransformFrame?(updated)
        case .outpaintEdge(let edge, let start, let initial):
            let dx = Int((cp.x - start.x).rounded())
            let dy = Int((cp.y - start.y).rounded())
            var next = initial
            let maxSide = ImageStudioCodec.maxImageSide
            switch edge {
            case .top: next.top = max(0, min(maxSide, initial.top - dy))
            case .bottom: next.bottom = max(0, min(maxSide, initial.bottom + dy))
            case .left: next.left = max(0, min(maxSide, initial.left - dx))
            case .right: next.right = max(0, min(maxSide, initial.right + dx))
            }
            outpaintExpand = next
            onUpdateOutpaintExpand?(next)
        }
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        let finished = activeDrag
        activeDrag = .none
        if spacePressed { NSCursor.openHand.set() } else { NSCursor.arrow.set() }

        switch finished {
        case .outpaintEdge:
            fitCanvasToView()
        case .stroke(let isEraser):
            let pts = liveStrokePoints
            liveStrokePoints = []
            if !pts.isEmpty {
                onCommitStroke?(pts, isEraser)
            }
        case .shape(let anchor, let current, let movingStart):
            let start = movingStart ? current : anchor
            let end = movingStart ? anchor : current
            if hypot(end.x - start.x, end.y - start.y) >= 2 {
                onCommitShape?(shapeKind, start, end)
            }
        case .recognizeFreehand:
            let pts = liveFreehandPoints
            liveFreehandPoints = []
            if pts.count >= 2 {
                onCommitRecognizedFreehand?(pts)
            }
        case .selectionRect(let start, let end):
            let rect = CGRect(
                x: min(start.x, end.x),
                y: min(start.y, end.y),
                width: abs(end.x - start.x),
                height: abs(end.y - start.y)
            )
            onCommitSelection?(selectionShape, rect, [])
        case .selectionLasso:
            let pts = liveFreehandPoints
            liveFreehandPoints = []
            if pts.count >= 3 {
                onCommitSelection?(.lasso, .zero, pts)
            }
        case .gradient(let start, let end):
            if hypot(end.x - start.x, end.y - start.y) >= 4 {
                onCommitGradient?(start, end)
            }
        default:
            break
        }
        needsDisplay = true
    }

    // MARK: Drawing

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }

        // 1. Studio dark/light stage backdrop
        let bgColor = isDark
            ? NSColor(red: 0.068, green: 0.072, blue: 0.088, alpha: 1.0)
            : NSColor(red: 0.918, green: 0.928, blue: 0.946, alpha: 1.0)
        ctx.setFillColor(bgColor.cgColor)
        ctx.fill(bounds)

        // Subtle studio dot grid
        drawSubtleStageDots(in: ctx)

        if compareMode == .sideBySide, let before = beforeImage, let after = displayImage {
            drawSideBySide(before: before, after: after, in: ctx)
            return
        }

        let r = canvasScreenRect

        // Outpaint expanded region preview backdrop
        if studioTab == .outpaint {
            drawOutpaintFrame(baseRect: r, in: ctx)
        }

        // Canvas drop shadow + checkerboard transparency
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: 8), blur: 24, color: NSColor.black.withAlphaComponent(isDark ? 0.55 : 0.2).cgColor)
        ctx.setFillColor((isSketch ? NSColor.white : NSColor(white: isDark ? 0.16 : 0.88, alpha: 1)).cgColor)
        ctx.fill(r)
        ctx.restoreGState()

        drawCheckerboard(in: r, ctx: ctx)

        // Main composite image (or split compare)
        if compareMode == .split, let before = beforeImage, let after = displayImage {
            let splitX = r.minX + r.width * splitRatio
            // Left = Before
            ctx.saveGState()
            ctx.clip(to: CGRect(x: r.minX, y: r.minY, width: splitX - r.minX, height: r.height))
            drawCGImageFlipped(before, in: r, ctx: ctx)
            ctx.restoreGState()
            // Right = After
            ctx.saveGState()
            ctx.clip(to: CGRect(x: splitX, y: r.minY, width: r.maxX - splitX, height: r.height))
            drawCGImageFlipped(after, in: r, ctx: ctx)
            ctx.restoreGState()
            drawSplitDivider(rect: r, splitX: splitX, ctx: ctx)
        } else if let img = displayImage {
            drawCGImageFlipped(img, in: r, ctx: ctx)
        }

        // Mask overlay in Inpaint tab (crimson translucent tint)
        if studioTab == .inpaint, let maskImg = maskOverlayImage {
            ctx.saveGState()
            ctx.setAlpha(0.62)
            drawCGImageFlipped(maskImg, in: r, ctx: ctx)
            ctx.restoreGState()
        }

        // Active selection tint + dashed outline
        if let selOverlay = selectionOverlayCG {
            drawCGImageFlipped(selOverlay, in: r, ctx: ctx)
            if let bb = selectionMask?.boundingBox {
                let viewBB = CGRect(
                    x: r.minX + bb.minX * zoom,
                    y: r.minY + bb.minY * zoom,
                    width: bb.width * zoom,
                    height: bb.height * zoom
                )
                ctx.saveGState()
                ctx.setStrokeColor(NSColor.white.cgColor)
                ctx.setLineWidth(1.2)
                ctx.stroke(viewBB)
                ctx.setStrokeColor(NSColor.systemBlue.cgColor)
                ctx.setLineDash(phase: 0, lengths: [5, 5])
                ctx.stroke(viewBB)
                ctx.restoreGState()
            }
        }

        // Live stroke / shape / selection / gradient overlays
        drawLiveToolPreview(in: ctx)

        // Crop overlay
        if studioTab == .draw && activeTool == .crop, let crop = cropRect {
            drawCropOverlay(crop: crop, baseRect: r, in: ctx)
        }

        // Free Transform overlay
        if let tf = transformFrame {
            drawTransformOverlay(frame: tf, in: ctx)
        }

        // Canvas hairline border
        ctx.setStrokeColor((isDark ? NSColor.white.withAlphaComponent(0.16) : NSColor.black.withAlphaComponent(0.16)).cgColor)
        ctx.setLineWidth(1)
        ctx.stroke(r)

        if studioTab == .outpaint {
            drawOutpaintHandles(baseRect: r, in: ctx)
        }

        // Hover brush cursor ring / Eyedropper loupe
        drawHoverCursor(in: ctx)
    }

    private func drawCGImageFlipped(_ image: CGImage, in rect: CGRect, ctx: CGContext) {
        ctx.saveGState()
        ctx.translateBy(x: rect.minX, y: rect.maxY)
        ctx.scaleBy(x: 1, y: -1)
        ctx.interpolationQuality = zoom >= 3.0 ? .none : .high
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: rect.width, height: rect.height))
        ctx.restoreGState()
    }

    private func drawSubtleStageDots(in ctx: CGContext) {
        let step: CGFloat = 24
        ctx.setFillColor((isDark ? NSColor.white.withAlphaComponent(0.05) : NSColor.black.withAlphaComponent(0.06)).cgColor)
        var y: CGFloat = 12
        while y < bounds.height {
            var x: CGFloat = 12
            while x < bounds.width {
                ctx.fill(CGRect(x: x, y: y, width: 1.5, height: 1.5))
                x += step
            }
            y += step
        }
    }

    private func drawCheckerboard(in rect: CGRect, ctx: CGContext) {
        ctx.saveGState()
        ctx.clip(to: rect)
        let tile: CGFloat = 10
        let light = isDark ? NSColor(white: 0.22, alpha: 1).cgColor : NSColor(white: 0.96, alpha: 1).cgColor
        let dark = isDark ? NSColor(white: 0.16, alpha: 1).cgColor : NSColor(white: 0.86, alpha: 1).cgColor
        ctx.setFillColor(light)
        ctx.fill(rect)
        ctx.setFillColor(dark)
        var row = 0
        var y = rect.minY
        while y < rect.maxY {
            var col = row % 2
            var x = rect.minX + CGFloat(col) * tile
            while x < rect.maxX {
                ctx.fill(CGRect(x: x, y: y, width: tile, height: tile))
                x += tile * 2
                col += 2
            }
            y += tile
            row += 1
        }
        ctx.restoreGState()
    }

    private func drawSideBySide(before: CGImage, after: CGImage, in ctx: CGContext) {
        let gap: CGFloat = 20
        let pad: CGFloat = 44
        let halfW = max(80, (bounds.width - pad * 2 - gap) / 2)
        let availH = max(80, bounds.height - pad * 2)
        let scale = min(halfW / CGFloat(max(1, canvasWidth)), availH / CGFloat(max(1, canvasHeight)))
        let imgW = CGFloat(canvasWidth) * scale
        let imgH = CGFloat(canvasHeight) * scale
        let y = (bounds.height - imgH) / 2
        let leftRect = CGRect(x: bounds.midX - gap / 2 - imgW, y: y, width: imgW, height: imgH)
        let rightRect = CGRect(x: bounds.midX + gap / 2, y: y, width: imgW, height: imgH)

        for (label, img, rect) in [("原图", before, leftRect), ("效果", after, rightRect)] {
            drawCheckerboard(in: rect, ctx: ctx)
            drawCGImageFlipped(img, in: rect, ctx: ctx)
            ctx.setStrokeColor(NSColor.white.withAlphaComponent(0.22).cgColor)
            ctx.stroke(rect)
            drawPillLabel(label, at: CGPoint(x: rect.minX + 10, y: rect.minY + 10), in: ctx)
        }
    }

    private func drawSplitDivider(rect: CGRect, splitX: CGFloat, ctx: CGContext) {
        ctx.saveGState()
        ctx.setStrokeColor(NSColor.white.cgColor)
        ctx.setLineWidth(2)
        ctx.move(to: CGPoint(x: splitX, y: rect.minY))
        ctx.addLine(to: CGPoint(x: splitX, y: rect.maxY))
        ctx.strokePath()

        let handleRect = CGRect(x: splitX - 13, y: rect.midY - 13, width: 26, height: 26)
        ctx.setFillColor(NSColor.white.cgColor)
        ctx.fillEllipse(in: handleRect)
        ctx.setStrokeColor(NSColor.black.withAlphaComponent(0.35).cgColor)
        ctx.setLineWidth(1)
        ctx.strokeEllipse(in: handleRect)

        drawPillLabel("原图", at: CGPoint(x: rect.minX + 10, y: rect.minY + 10), in: ctx)
        drawPillLabel("效果", at: CGPoint(x: rect.maxX - 54, y: rect.minY + 10), in: ctx)
        ctx.restoreGState()
    }

    private func drawPillLabel(_ text: String, at origin: CGPoint, in ctx: CGContext) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
            .foregroundColor: NSColor.white,
        ]
        let str = NSAttributedString(string: text, attributes: attrs)
        let size = str.size()
        let bg = CGRect(x: origin.x, y: origin.y, width: size.width + 14, height: size.height + 6)
        let path = CGPath(roundedRect: bg, cornerWidth: 7, cornerHeight: 7, transform: nil)
        ctx.setFillColor(NSColor.black.withAlphaComponent(0.68).cgColor)
        ctx.addPath(path)
        ctx.fillPath()
        NSGraphicsContext.saveGraphicsState()
        str.draw(at: CGPoint(x: origin.x + 7, y: origin.y + 3))
        NSGraphicsContext.restoreGraphicsState()
    }

    private func drawLiveToolPreview(in ctx: CGContext) {
        switch activeDrag {
        case .shape: break
        default:
            if studioTab == .draw, let draft = shapeDraft {
                drawShapePreview(draft, in: ctx, showHandles: true)
            }
        }
        switch activeDrag {
        case .stroke(let isEraser):
            guard !liveStrokePoints.isEmpty else { return }
            ctx.saveGState()
            let strokeColor: NSColor = if studioTab == .inpaint {
                isEraser ? NSColor.white.withAlphaComponent(0.6) : NSColor(red: 1.0, green: 0.24, blue: 0.42, alpha: 0.65)
            } else {
                isEraser ? NSColor.white.withAlphaComponent(0.55) : NSColor(cgColor: paintColor.cgColor)?.withAlphaComponent(CGFloat(brushOpacity)) ?? .systemPink
            }
            ctx.setFillColor(strokeColor.cgColor)
            for p in liveStrokePoints {
                let vp = canvasToView(CGPoint(x: p.x, y: p.y))
                let vr = p.radius * zoom
                ctx.fillEllipse(in: CGRect(x: vp.x - vr, y: vp.y - vr, width: vr * 2, height: vr * 2))
            }
            ctx.restoreGState()

        case .shape(let anchor, let current, let movingStart):
            drawShapePreview(.init(kind: shapeKind, start: movingStart ? current : anchor,
                                   end: movingStart ? anchor : current), in: ctx, showHandles: shapeDraft != nil)

        case .recognizeFreehand, .selectionLasso:
            guard liveFreehandPoints.count >= 2 else { return }
            ctx.saveGState()
            ctx.setStrokeColor(NSColor.systemCyan.cgColor)
            ctx.setLineWidth(2)
            ctx.setLineDash(phase: 0, lengths: [5, 3])
            ctx.beginPath()
            let first = canvasToView(liveFreehandPoints[0])
            ctx.move(to: first)
            for p in liveFreehandPoints.dropFirst() {
                ctx.addLine(to: canvasToView(p))
            }
            ctx.strokePath()
            ctx.restoreGState()

        case .selectionRect(let start, let end):
            let s = canvasToView(start)
            let e = canvasToView(end)
            let rect = CGRect(x: min(s.x, e.x), y: min(s.y, e.y), width: abs(e.x - s.x), height: abs(e.y - s.y))
            ctx.saveGState()
            ctx.setFillColor(NSColor.systemBlue.withAlphaComponent(0.14).cgColor)
            ctx.setStrokeColor(NSColor.white.cgColor)
            ctx.setLineWidth(1.5)
            ctx.setLineDash(phase: 0, lengths: [5, 4])
            if selectionShape == .ellipse {
                ctx.fillEllipse(in: rect)
                ctx.strokeEllipse(in: rect)
            } else {
                ctx.fill(rect)
                ctx.stroke(rect)
            }
            ctx.restoreGState()

        case .gradient(let start, let end):
            let s = canvasToView(start)
            let e = canvasToView(end)
            ctx.saveGState()
            ctx.setStrokeColor(NSColor.white.cgColor)
            ctx.setLineWidth(2)
            ctx.move(to: s)
            ctx.addLine(to: e)
            ctx.strokePath()
            ctx.setFillColor(paintColor.cgColor)
            ctx.fillEllipse(in: CGRect(x: s.x - 5, y: s.y - 5, width: 10, height: 10))
            ctx.setFillColor(gradientEndColor.cgColor)
            ctx.fillEllipse(in: CGRect(x: e.x - 5, y: e.y - 5, width: 10, height: 10))
            ctx.restoreGState()

        default:
            break
        }
    }

    private func drawShapePreview(_ draft: ImageStudioShapeDraft, in ctx: CGContext, showHandles: Bool) {
        ctx.saveGState()
        ctx.translateBy(x: canvasScreenRect.minX, y: canvasScreenRect.minY)
        ctx.scaleBy(x: zoom, y: zoom)
        ctx.setStrokeColor(paintColor.cgColor)
        ctx.setFillColor(shapeFillColor.cgColor)
        ctx.setLineWidth(shapeStrokeWidth)
        ctx.addPath(draft.kind.path(from: draft.start, to: draft.end, sides: shapeSides))
        ctx.drawPath(using: shapeFilled && draft.kind != .line && draft.kind != .arrow ? .fillStroke : .stroke)
        ctx.restoreGState()
        guard showHandles else { return }
        ctx.saveGState()
        ctx.setFillColor(NSColor.white.cgColor)
        ctx.setStrokeColor(NSColor.systemBlue.cgColor)
        ctx.setLineWidth(2)
        for point in [draft.start, draft.end].map(canvasToView) {
            let knob = CGRect(x: point.x - 5, y: point.y - 5, width: 10, height: 10)
            ctx.fillEllipse(in: knob)
            ctx.strokeEllipse(in: knob)
        }
        ctx.restoreGState()
    }

    private func drawCropOverlay(crop: ImageStudioCropRect, baseRect: CGRect, in ctx: CGContext) {
        let cr = CGRect(
            x: baseRect.minX + CGFloat(crop.x) * zoom,
            y: baseRect.minY + CGFloat(crop.y) * zoom,
            width: CGFloat(crop.width) * zoom,
            height: CGFloat(crop.height) * zoom
        )
        ctx.saveGState()
        // Dim outside area
        let path = CGMutablePath()
        path.addRect(baseRect)
        path.addRect(cr)
        ctx.addPath(path)
        ctx.setFillColor(NSColor.black.withAlphaComponent(0.54).cgColor)
        ctx.fillPath(using: .evenOdd)

        // Rule of thirds
        ctx.setStrokeColor(NSColor.white.withAlphaComponent(0.42).cgColor)
        ctx.setLineWidth(0.8)
        for i in 1...2 {
            let x = cr.minX + cr.width * CGFloat(i) / 3
            let y = cr.minY + cr.height * CGFloat(i) / 3
            ctx.move(to: CGPoint(x: x, y: cr.minY)); ctx.addLine(to: CGPoint(x: x, y: cr.maxY))
            ctx.move(to: CGPoint(x: cr.minX, y: y)); ctx.addLine(to: CGPoint(x: cr.maxX, y: y))
        }
        ctx.strokePath()

        // Outer border + 4 corner handles
        ctx.setStrokeColor(NSColor.white.cgColor)
        ctx.setLineWidth(1.8)
        ctx.stroke(cr)
        ctx.setFillColor(NSColor.white.cgColor)
        for pt in [CGPoint(x: cr.minX, y: cr.minY), CGPoint(x: cr.maxX, y: cr.minY), CGPoint(x: cr.minX, y: cr.maxY), CGPoint(x: cr.maxX, y: cr.maxY)] {
            ctx.fill(CGRect(x: pt.x - 5, y: pt.y - 5, width: 10, height: 10))
        }
        drawPillLabel("\(crop.width) × \(crop.height)", at: CGPoint(x: cr.minX + 6, y: max(8, cr.minY - 26)), in: ctx)
        ctx.restoreGState()
    }

    private func drawTransformOverlay(frame: ImageStudioTransformFrame, in ctx: CGContext) {
        let vr = CGRect(
            x: canvasScreenRect.minX + frame.x * zoom,
            y: canvasScreenRect.minY + frame.y * zoom,
            width: frame.width * zoom,
            height: frame.height * zoom
        )
        ctx.saveGState()
        ctx.translateBy(x: vr.midX, y: vr.midY)
        ctx.rotate(by: frame.rotationRadians)
        let local = CGRect(x: -vr.width / 2, y: -vr.height / 2, width: vr.width, height: vr.height)
        ctx.setStrokeColor(NSColor.systemBlue.cgColor)
        ctx.setLineWidth(1.6)
        ctx.stroke(local)

        // Rotation handle lollipop above top center
        ctx.move(to: CGPoint(x: 0, y: local.minY))
        ctx.addLine(to: CGPoint(x: 0, y: local.minY - 24))
        ctx.strokePath()
        ctx.setFillColor(NSColor.white.cgColor)
        ctx.fillEllipse(in: CGRect(x: -6, y: local.minY - 30, width: 12, height: 12))
        ctx.strokeEllipse(in: CGRect(x: -6, y: local.minY - 30, width: 12, height: 12))

        for direction in Self.transformHandleDirections {
            let hr = CGRect(x: direction.x * local.width / 2 - 5, y: direction.y * local.height / 2 - 5,
                            width: 10, height: 10)
            ctx.fill(hr)
            ctx.stroke(hr)
        }
        ctx.restoreGState()
    }

    private func expandedCanvasRect(_ baseRect: CGRect) -> CGRect {
        CGRect(
            x: baseRect.minX - CGFloat(outpaintExpand.left) * zoom,
            y: baseRect.minY - CGFloat(outpaintExpand.top) * zoom,
            width: baseRect.width + CGFloat(outpaintExpand.left + outpaintExpand.right) * zoom,
            height: baseRect.height + CGFloat(outpaintExpand.top + outpaintExpand.bottom) * zoom
        )
    }

    private func drawOutpaintFrame(baseRect: CGRect, in ctx: CGContext) {
        let expandedRect = expandedCanvasRect(baseRect)
        ctx.saveGState()
        drawCheckerboard(in: expandedRect, ctx: ctx)
        ctx.setFillColor(NSColor.systemBlue.withAlphaComponent(0.08).cgColor)
        ctx.fill(expandedRect)

        ctx.restoreGState()
    }

    private func drawOutpaintHandles(baseRect: CGRect, in ctx: CGContext) {
        let expandedRect = expandedCanvasRect(baseRect)
        ctx.saveGState()
        ctx.setStrokeColor(NSColor.systemCyan.cgColor)
        ctx.setLineWidth(2)
        ctx.setLineDash(phase: 0, lengths: [7, 5])
        ctx.stroke(expandedRect)
        ctx.setLineDash(phase: 0, lengths: [])

        // 4 interactive edge drag pills
        let handles: [(CGRect, String)] = [
            (CGRect(x: expandedRect.midX - 24, y: expandedRect.minY - 5, width: 48, height: 10), "+\(outpaintExpand.top)"),
            (CGRect(x: expandedRect.midX - 24, y: expandedRect.maxY - 5, width: 48, height: 10), "+\(outpaintExpand.bottom)"),
            (CGRect(x: expandedRect.minX - 5, y: expandedRect.midY - 24, width: 10, height: 48), "+\(outpaintExpand.left)"),
            (CGRect(x: expandedRect.maxX - 5, y: expandedRect.midY - 24, width: 10, height: 48), "+\(outpaintExpand.right)"),
        ]
        for (hr, _) in handles {
            let pill = CGPath(roundedRect: hr, cornerWidth: 5, cornerHeight: 5, transform: nil)
            ctx.setFillColor(NSColor.systemCyan.cgColor)
            ctx.addPath(pill)
            ctx.fillPath()
            ctx.setStrokeColor(NSColor.white.cgColor)
            ctx.setLineWidth(1.2)
            ctx.addPath(pill)
            ctx.strokePath()
        }

        let dims = outpaintExpand.outputDimensions(forWidth: canvasWidth, height: canvasHeight)
        drawPillLabel("扩图画幅 \(dims.width) × \(dims.height)", at: CGPoint(x: expandedRect.minX + 6, y: max(8, expandedRect.minY - 28)), in: ctx)
        ctx.restoreGState()
    }

    private func drawHoverCursor(in ctx: CGContext) {
        guard let vp = hoverViewPoint, !spacePressed else { return }
        if studioTab == .inpaint || (studioTab == .draw && (activeTool == .brush || activeTool == .eraser)) {
            let r = max(3, (brushSize * zoom) / 2)
            ctx.saveGState()
            ctx.setStrokeColor(NSColor.white.cgColor)
            ctx.setLineWidth(1.4)
            ctx.strokeEllipse(in: CGRect(x: vp.x - r, y: vp.y - r, width: r * 2, height: r * 2))
            ctx.setStrokeColor(NSColor.black.withAlphaComponent(0.55).cgColor)
            ctx.setLineWidth(0.8)
            ctx.strokeEllipse(in: CGRect(x: vp.x - r - 1, y: vp.y - r - 1, width: r * 2 + 2, height: r * 2 + 2))
            ctx.restoreGState()
        } else if wbPickerActive || (studioTab == .draw && activeTool == .eyedropper) {
            drawPillLabel(wbPickerActive ? "点击取中性灰白平衡" : "点击吸取颜色", at: CGPoint(x: vp.x + 14, y: vp.y - 12), in: ctx)
        }
    }

    // MARK: Hit-Testing Helpers

    private func hitTestOutpaintEdge(viewPoint vp: CGPoint) -> OutpaintEdge? {
        let er = expandedCanvasRect(canvasScreenRect)
        let tol: CGFloat = 18
        if abs(vp.y - er.minY) <= tol && vp.x >= er.minX - tol && vp.x <= er.maxX + tol { return .top }
        if abs(vp.y - er.maxY) <= tol && vp.x >= er.minX - tol && vp.x <= er.maxX + tol { return .bottom }
        if abs(vp.x - er.minX) <= tol && vp.y >= er.minY - tol && vp.y <= er.maxY + tol { return .left }
        if abs(vp.x - er.maxX) <= tol && vp.y >= er.minY - tol && vp.y <= er.maxY + tol { return .right }
        return nil
    }

    private func hitTestCropHandle(viewPoint vp: CGPoint, crop: ImageStudioCropRect) -> RectHandle {
        let r = canvasScreenRect
        let cr = CGRect(x: r.minX + CGFloat(crop.x) * zoom, y: r.minY + CGFloat(crop.y) * zoom, width: CGFloat(crop.width) * zoom, height: CGFloat(crop.height) * zoom)
        let tol: CGFloat = 14
        if hypot(vp.x - cr.minX, vp.y - cr.minY) <= tol { return .topLeft }
        if hypot(vp.x - cr.maxX, vp.y - cr.minY) <= tol { return .topRight }
        if hypot(vp.x - cr.minX, vp.y - cr.maxY) <= tol { return .bottomLeft }
        if hypot(vp.x - cr.maxX, vp.y - cr.maxY) <= tol { return .bottomRight }
        if abs(vp.y - cr.minY) <= tol { return .top }
        if abs(vp.y - cr.maxY) <= tol { return .bottom }
        if abs(vp.x - cr.minX) <= tol { return .left }
        if abs(vp.x - cr.maxX) <= tol { return .right }
        return .move
    }

    private func applyCropDrag(initial: ImageStudioCropRect, handle: RectHandle, dx: Int, dy: Int) -> ImageStudioCropRect {
        var x = initial.x, y = initial.y, w = initial.width, h = initial.height
        switch handle {
        case .move:
            x = min(max(0, initial.x + dx), max(0, canvasWidth - initial.width))
            y = min(max(0, initial.y + dy), max(0, canvasHeight - initial.height))
        case .left:
            let nx = min(initial.x + initial.width - 16, max(0, initial.x + dx))
            w = initial.width + (initial.x - nx); x = nx
        case .right:
            w = max(16, min(canvasWidth - initial.x, initial.width + dx))
        case .top:
            let ny = min(initial.y + initial.height - 16, max(0, initial.y + dy))
            h = initial.height + (initial.y - ny); y = ny
        case .bottom:
            h = max(16, min(canvasHeight - initial.y, initial.height + dy))
        case .topLeft:
            let nx = min(initial.x + initial.width - 16, max(0, initial.x + dx))
            let ny = min(initial.y + initial.height - 16, max(0, initial.y + dy))
            w = initial.width + (initial.x - nx); h = initial.height + (initial.y - ny); x = nx; y = ny
        case .topRight:
            let ny = min(initial.y + initial.height - 16, max(0, initial.y + dy))
            w = max(16, min(canvasWidth - initial.x, initial.width + dx))
            h = initial.height + (initial.y - ny); y = ny
        case .bottomLeft:
            let nx = min(initial.x + initial.width - 16, max(0, initial.x + dx))
            w = initial.width + (initial.x - nx); x = nx
            h = max(16, min(canvasHeight - initial.y, initial.height + dy))
        case .bottomRight:
            w = max(16, min(canvasWidth - initial.x, initial.width + dx))
            h = max(16, min(canvasHeight - initial.y, initial.height + dy))
        }
        return ImageStudioCropRect(x: x, y: y, width: w, height: h).clamped(maxWidth: canvasWidth, maxHeight: canvasHeight)
    }

    private func hitTestTransformHandle(viewPoint vp: CGPoint, frame: ImageStudioTransformFrame) -> TransformHandle {
        let vr = CGRect(x: canvasScreenRect.minX + frame.x * zoom, y: canvasScreenRect.minY + frame.y * zoom, width: frame.width * zoom, height: frame.height * zoom)
        let local = CGPoint(x: vp.x - vr.midX, y: vp.y - vr.midY)
            .applying(CGAffineTransform(rotationAngle: -frame.rotationRadians))
        if hypot(local.x, local.y + vr.height / 2 + 24) <= 12 { return .rotate }
        if let handle = Self.transformHandleDirections.min(by: {
            hypot(local.x - $0.x * vr.width / 2, local.y - $0.y * vr.height / 2) <
                hypot(local.x - $1.x * vr.width / 2, local.y - $1.y * vr.height / 2)
        }), hypot(local.x - handle.x * vr.width / 2, local.y - handle.y * vr.height / 2) <= 12 {
            return .resize(x: handle.x, y: handle.y)
        }
        return .move
    }

    private func applyTransformDrag(initial: ImageStudioTransformFrame, handle: TransformHandle, start: CGPoint,
                                    current: CGPoint, constrained: Bool) -> ImageStudioTransformFrame {
        var next = initial
        let dx = current.x - start.x
        let dy = current.y - start.y
        switch handle {
        case .move:
            next.x = initial.x + dx
            next.y = initial.y + dy
        case .rotate:
            let cx = initial.x + initial.width / 2
            let cy = initial.y + initial.height / 2
            let a0 = atan2(start.y - cy, start.x - cx)
            let a1 = atan2(current.y - cy, current.x - cx)
            next.rotationRadians = initial.rotationRadians + (a1 - a0)
            if constrained {
                let snap = CGFloat.pi / 12
                next.rotationRadians = (next.rotationRadians / snap).rounded() * snap
            }
        case .resize(let x, let y):
            let delta = CGPoint(x: dx, y: dy).applying(CGAffineTransform(rotationAngle: -initial.rotationRadians))
            let minWidth = min(16, initial.width)
            let minHeight = min(16, initial.height)
            next.width = max(minWidth, initial.width + x * delta.x)
            next.height = max(minHeight, initial.height + y * delta.y)
            if constrained {
                let widthScale = next.width / initial.width
                let heightScale = next.height / initial.height
                let factor = abs(widthScale - 1) > abs(heightScale - 1) ? widthScale : heightScale
                let scale = max(factor, minWidth / initial.width, minHeight / initial.height)
                next.width = initial.width * scale
                next.height = initial.height * scale
            }
            let dw = next.width - initial.width
            let dh = next.height - initial.height
            let shift = CGPoint(x: x * dw / 2, y: y * dh / 2)
                .applying(CGAffineTransform(rotationAngle: initial.rotationRadians))
            next.x = initial.x + shift.x - dw / 2
            next.y = initial.y + shift.y - dh / 2
        }
        return next
    }

    private static func makeSelectionTintOverlay(_ mask: ImageStudioSelectionMask) -> CGImage? {
        guard mask.hasSelection else { return nil }
        let count = mask.width * mask.height
        var rgba = [UInt8](repeating: 0, count: count * 4)
        for i in 0..<count {
            let a = mask.alpha[i]
            if a > 0 {
                let off = i * 4
                rgba[off] = 56
                rgba[off + 1] = 148
                rgba[off + 2] = 255
                rgba[off + 3] = UInt8(Int(a) / 5)
            }
        }
        return ImageStudioCodec.makeImage(fromRGBABytes: rgba, width: mask.width, height: mask.height)
    }
}
