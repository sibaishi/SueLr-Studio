import AppKit
import StudioCore
import SwiftUI

/// High-DPI AppKit canvas for workflow editing: pan/zoom, marquee box selection, multi-node drag with snap, port drag-to-connect, edge selection, and node status rendering.
struct WorkflowCanvasView: NSViewRepresentable {
    let draftID: UUID?
    let preview: WorkflowImportPreview?
    let thumbnails: [String: NSImage]
    let selectedNodeIds: Set<String>
    let selectedEdgeId: String?
    let nodeStates: [String: String]
    let snapToGrid: Bool
    let isDark: Bool
    let canMove: (String) -> Bool
    let onMoveNodes: ([String: WorkflowPosition]) -> Void
    let onSelectNodes: (Set<String>) -> Void
    let onSelectEdge: (String?) -> Void
    let onConnect: (String, String) -> Void
    let onDeleteSelection: () -> Void
    let onCopySelection: () -> Void
    let onPasteSelection: () -> Void
    let onGroupSelection: () -> Void

    func makeNSView(context: Context) -> WorkflowCanvasNSView {
        let view = WorkflowCanvasNSView()
        return view
    }

    func updateNSView(_ nsView: WorkflowCanvasNSView, context: Context) {
        nsView.canMove = canMove
        nsView.onMoveNodes = onMoveNodes
        nsView.onSelectNodes = onSelectNodes
        nsView.onSelectEdge = onSelectEdge
        nsView.onConnect = onConnect
        nsView.onDeleteSelection = onDeleteSelection
        nsView.onCopySelection = onCopySelection
        nsView.onPasteSelection = onPasteSelection
        nsView.onGroupSelection = onGroupSelection
        nsView.update(
            draftID: draftID,
            preview: preview,
            thumbnails: thumbnails,
            selectedNodeIds: selectedNodeIds,
            selectedEdgeId: selectedEdgeId,
            nodeStates: nodeStates,
            snapToGrid: snapToGrid,
            isDark: isDark
        )
    }
}

final class WorkflowCanvasNSView: NSView {
    var canMove: ((String) -> Bool)?
    var onMoveNodes: (([String: WorkflowPosition]) -> Void)?
    var onSelectNodes: ((Set<String>) -> Void)?
    var onSelectEdge: ((String?) -> Void)?
    var onConnect: ((String, String) -> Void)?
    var onDeleteSelection: (() -> Void)?
    var onCopySelection: (() -> Void)?
    var onPasteSelection: (() -> Void)?
    var onGroupSelection: (() -> Void)?

    private var draftID: UUID?
    private struct MultiDrag {
        let startCanvas: CGPoint
        let originals: [String: WorkflowPosition]
        var current: [String: WorkflowPosition]
    }
    private struct WireDrag {
        let sourceNodeId: String
        let startPoint: CGPoint
        var currentPoint: CGPoint
        var hoveredTargetId: String?
    }
    private struct MarqueeDrag {
        let startCanvas: CGPoint
        var currentCanvas: CGPoint
        var rect: CGRect {
            CGRect(
                x: min(startCanvas.x, currentCanvas.x),
                y: min(startCanvas.y, currentCanvas.y),
                width: abs(currentCanvas.x - startCanvas.x),
                height: abs(currentCanvas.y - startCanvas.y)
            )
        }
    }

    private var drag: MultiDrag?
    private var wireDrag: WireDrag?
    private var marquee: MarqueeDrag?
    private var lastPanLocation: CGPoint?

    private var preview: WorkflowImportPreview?
    private var thumbnailCache: [String: NSImage] = [:]
    private var selectedNodeIds: Set<String> = []
    private var selectedEdgeId: String?
    private var nodeStates: [String: String] = [:]
    private var snapToGrid: Bool = true
    private var isDark: Bool = true

    private var panOffset = CGPoint(x: 60, y: 60)
    private var zoomScale: CGFloat = 1.0
    private var fitOnLayout = true

    private let portRadius: CGFloat = 7.0
    private let portHitRadius: CGFloat = 14.0

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        let magnify = NSMagnificationGestureRecognizer(target: self, action: #selector(handleMagnify(_:)))
        addGestureRecognizer(magnify)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func update(
        draftID: UUID?,
        preview: WorkflowImportPreview?,
        thumbnails: [String: NSImage],
        selectedNodeIds: Set<String>,
        selectedEdgeId: String?,
        nodeStates: [String: String],
        snapToGrid: Bool,
        isDark: Bool
    ) {
        if self.draftID != draftID {
            self.draftID = draftID
            fitOnLayout = true
            drag = nil
            wireDrag = nil
            marquee = nil
            lastPanLocation = nil
        }
        self.preview = preview
        self.selectedNodeIds = selectedNodeIds
        self.selectedEdgeId = selectedEdgeId
        self.nodeStates = nodeStates
        self.snapToGrid = snapToGrid
        self.isDark = isDark
        thumbnailCache = thumbnails
        needsDisplay = true
    }

    override func keyDown(with event: NSEvent) {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let chars = event.charactersIgnoringModifiers?.lowercased() ?? ""

        // Delete / Backspace
        if event.keyCode == 51 || event.keyCode == 117 {
            onDeleteSelection?()
            return
        }
        // Alt+G group selected nodes (required shortcut)
        if flags.contains(.option) && chars == "g" {
            onGroupSelection?()
            return
        }
        // Ctrl+C / Cmd+C copy nodes (required shortcut)
        if (flags.contains(.control) || flags.contains(.command)) && chars == "c" {
            onCopySelection?()
            return
        }
        // Ctrl+V / Cmd+V paste nodes (required shortcut)
        if (flags.contains(.control) || flags.contains(.command)) && chars == "v" {
            onPasteSelection?()
            return
        }
        super.keyDown(with: event)
    }

    private func fitDocumentIfNeeded(_ rects: [String: CGRect]) {
        guard fitOnLayout, bounds.width > 64, bounds.height > 64, !rects.isEmpty else { return }
        let content = rects.values.reduce(CGRect.null) { $0.union($1) }
        guard !content.isEmpty, content.width.isFinite, content.height.isFinite else { return }
        zoomScale = max(0.05, min(1, (bounds.width - 48) / content.width, (bounds.height - 48) / content.height))
        panOffset = CGPoint(x: bounds.midX - content.midX * zoomScale, y: bounds.midY - content.midY * zoomScale)
        fitOnLayout = false
    }

    private func zoom(by factor: CGFloat, at point: CGPoint) {
        fitOnLayout = false
        let anchor = toCanvasPoint(point)
        zoomScale = max(0.05, min(2.5, zoomScale * factor))
        panOffset = CGPoint(x: point.x - anchor.x * zoomScale, y: point.y - anchor.y * zoomScale)
        needsDisplay = true
    }

    @objc private func handleMagnify(_ gesture: NSMagnificationGestureRecognizer) {
        zoom(by: 1 + gesture.magnification, at: gesture.location(in: self))
        gesture.magnification = 0
    }

    override func scrollWheel(with event: NSEvent) {
        fitOnLayout = false
        if event.modifierFlags.contains(.command) || event.modifierFlags.contains(.option) {
            let factor = 1.0 + (event.scrollingDeltaY * 0.005)
            zoom(by: factor, at: convert(event.locationInWindow, from: nil))
        } else {
            panOffset.x += event.scrollingDeltaX
            panOffset.y += event.scrollingDeltaY
        }
        needsDisplay = true
    }

    private func outputPortPoint(for rect: CGRect) -> CGPoint {
        CGPoint(x: rect.maxX, y: rect.midY)
    }

    private func inputPortPoint(for rect: CGRect) -> CGPoint {
        CGPoint(x: rect.minX, y: rect.midY)
    }

    private func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat {
        hypot(a.x - b.x, a.y - b.y)
    }

    private func hitTestEdge(at canvasPoint: CGPoint, rects: [String: CGRect]) -> WorkflowEdge? {
        guard let edges = preview?.document.edges else { return nil }
        let threshold: CGFloat = max(8.0, 10.0 / zoomScale)
        for edge in edges.reversed() {
            guard let srcRect = rects[edge.source], let dstRect = rects[edge.target] else { continue }
            let start = outputPortPoint(for: srcRect)
            let end = inputPortPoint(for: dstRect)
            let deltaX = max(48, abs(end.x - start.x) * 0.45)
            let c1 = CGPoint(x: start.x + deltaX, y: start.y)
            let c2 = CGPoint(x: end.x - deltaX, y: end.y)
            // Sample cubic Bezier at 24 points
            for step in 0...24 {
                let t = CGFloat(step) / 24.0
                let mt = 1.0 - t
                let x = mt * mt * mt * start.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * end.x
                let y = mt * mt * mt * start.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * end.y
                if distance(canvasPoint, CGPoint(x: x, y: y)) <= threshold {
                    return edge
                }
            }
        }
        return nil
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        let local = convert(event.locationInWindow, from: nil)
        drag = nil
        wireDrag = nil
        marquee = nil
        lastPanLocation = nil
        let canvasPoint = toCanvasPoint(local)
        let shift = event.modifierFlags.contains(.shift)
        let option = event.modifierFlags.contains(.option)

        if option {
            lastPanLocation = local
            return
        }

        if let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)
            let nonGroups = nodes.filter { $0.normalizedType != "group" }.reversed()
            let groups = nodes.filter { $0.normalizedType == "group" }.reversed()

            // 1. Hit-test output port circles first for drag-to-connect
            for node in nonGroups where node.isSupportedType {
                if let rect = rects[node.id],
                   distance(canvasPoint, outputPortPoint(for: rect)) <= portHitRadius / max(0.4, zoomScale) {
                    wireDrag = WireDrag(
                        sourceNodeId: node.id,
                        startPoint: outputPortPoint(for: rect),
                        currentPoint: canvasPoint,
                        hoveredTargetId: nil
                    )
                    needsDisplay = true
                    return
                }
            }

            // 2. Hit-test node cards (non-groups before groups)
            for node in Array(nonGroups) + Array(groups) {
                if let rect = rects[node.id], rect.contains(canvasPoint) {
                    var nextSelection = selectedNodeIds
                    if shift {
                        if nextSelection.contains(node.id) {
                            nextSelection.remove(node.id)
                        } else {
                            nextSelection.insert(node.id)
                        }
                    } else if !nextSelection.contains(node.id) {
                        nextSelection = [node.id]
                    }
                    selectedNodeIds = nextSelection
                    selectedEdgeId = nil
                    onSelectEdge?(nil)
                    onSelectNodes?(nextSelection)

                    // Prepare multi-node drag for movable selected nodes
                    var originals: [String: WorkflowPosition] = [:]
                    for id in nextSelection {
                        if canMove?(id) == true, let n = nodes.first(where: { $0.id == id }) {
                            // Don't double-move children if their parent group is also selected
                            if let parentId = n.parentId, nextSelection.contains(parentId) { continue }
                            originals[id] = n.position
                        }
                    }
                    if !originals.isEmpty {
                        drag = MultiDrag(startCanvas: canvasPoint, originals: originals, current: originals)
                    }
                    needsDisplay = true
                    return
                }
            }

            // 3. Hit-test edges
            if let edge = hitTestEdge(at: canvasPoint, rects: rects) {
                selectedNodeIds = []
                selectedEdgeId = edge.id
                onSelectNodes?([])
                onSelectEdge?(edge.id)
                needsDisplay = true
                return
            }
        }

        // 4. Empty canvas: start marquee box selection
        if !shift {
            selectedNodeIds = []
            selectedEdgeId = nil
            onSelectNodes?([])
            onSelectEdge?(nil)
        }
        marquee = MarqueeDrag(startCanvas: canvasPoint, currentCanvas: canvasPoint)
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        fitOnLayout = false
        let current = convert(event.locationInWindow, from: nil)

        if let last = lastPanLocation {
            panOffset.x += current.x - last.x
            panOffset.y += current.y - last.y
            lastPanLocation = current
            needsDisplay = true
            return
        }

        let canvasPoint = toCanvasPoint(current)

        if var wire = wireDrag {
            wire.currentPoint = canvasPoint
            wire.hoveredTargetId = nil
            if let nodes = preview?.document.nodes {
                let rects = computeAbsoluteRects(nodes: nodes)
                for node in nodes.reversed() where node.normalizedType != "group" && node.id != wire.sourceNodeId && node.isSupportedType {
                    if let rect = rects[node.id],
                       rect.insetBy(dx: -10, dy: -6).contains(canvasPoint)
                        || distance(canvasPoint, inputPortPoint(for: rect)) <= portHitRadius / max(0.4, zoomScale) {
                        wire.hoveredTargetId = node.id
                        break
                    }
                }
            }
            wireDrag = wire
            needsDisplay = true
            return
        }

        if let activeDrag = drag {
            let dx = canvasPoint.x - activeDrag.startCanvas.x
            let dy = canvasPoint.y - activeDrag.startCanvas.y
            var nextPositions: [String: WorkflowPosition] = [:]
            for (id, orig) in activeDrag.originals {
                let raw = WorkflowPosition(x: orig.x + dx, y: orig.y + dy)
                nextPositions[id] = CanvasTopologyHelper.snap(raw, enabled: snapToGrid)
            }
            drag?.current = nextPositions
            needsDisplay = true
            return
        }

        if var box = marquee {
            box.currentCanvas = canvasPoint
            marquee = box
            if let nodes = preview?.document.nodes {
                let rects = computeAbsoluteRects(nodes: nodes)
                let boxRect = box.rect
                let hits = Set(nodes.filter { node in
                    guard let rect = rects[node.id] else { return false }
                    return boxRect.intersects(rect)
                }.map(\.id))
                selectedNodeIds = hits
                onSelectNodes?(hits)
            }
            needsDisplay = true
        }
    }

    override func mouseUp(with event: NSEvent) {
        if let wire = wireDrag, let targetId = wire.hoveredTargetId {
            onConnect?(wire.sourceNodeId, targetId)
        }
        wireDrag = nil

        if let activeDrag = drag {
            let moved = activeDrag.current.filter { id, pos in
                activeDrag.originals[id] != pos
            }
            if !moved.isEmpty {
                onMoveNodes?(moved)
            }
        }
        drag = nil
        marquee = nil
        lastPanLocation = nil
        needsDisplay = true
    }

    private func toCanvasPoint(_ viewPoint: CGPoint) -> CGPoint {
        CGPoint(
            x: (viewPoint.x - panOffset.x) / zoomScale,
            y: (viewPoint.y - panOffset.y) / zoomScale
        )
    }

    private func computeAbsoluteRects(nodes: [WorkflowNode]) -> [String: CGRect] {
        let byId = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        var rects: [String: CGRect] = [:]

        func resolveOrigin(_ node: WorkflowNode, depth: Int = 0) -> CGPoint {
            let position = drag?.current[node.id] ?? node.position
            guard depth < 16, let parentId = node.parentId, let parent = byId[parentId] else {
                return CGPoint(x: position.x, y: position.y)
            }
            let parentOrigin = resolveOrigin(parent, depth: depth + 1)
            return CGPoint(x: parentOrigin.x + position.x, y: parentOrigin.y + position.y)
        }

        for node in nodes {
            let origin = resolveOrigin(node)
            rects[node.id] = CGRect(x: origin.x, y: origin.y, width: node.width, height: node.height)
        }
        return rects
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }

        let bgColor = isDark
            ? NSColor(calibratedRed: 0.08, green: 0.09, blue: 0.11, alpha: 1)
            : NSColor(calibratedRed: 0.95, green: 0.96, blue: 0.98, alpha: 1)
        bgColor.setFill()
        ctx.fill(bounds)

        let rects = computeAbsoluteRects(nodes: preview?.document.nodes ?? [])
        fitDocumentIfNeeded(rects)
        drawGrid(in: ctx)

        guard let preview else {
            drawEmptyPlaceholder(text: "按 ⌘N 新建空白流程，或按 ⌘O 打开工作流 JSON / ZIP 副本")
            return
        }

        if preview.document.nodes.isEmpty {
            drawEmptyPlaceholder(text: "空白画布 · 使用上方「+ IO」「+ AI」按钮添加节点，拖拽右侧端口连线")
        }

        ctx.saveGState()
        ctx.translateBy(x: panOffset.x, y: panOffset.y)
        ctx.scaleBy(x: zoomScale, y: zoomScale)

        // 1. Groups first
        for node in preview.document.nodes where node.normalizedType == "group" {
            if let rect = rects[node.id] {
                drawGroup(node: node, rect: rect, isSelected: selectedNodeIds.contains(node.id))
            }
        }

        // 2. Direct & projected edges
        for edge in preview.document.edges {
            if let srcRect = rects[edge.source], let dstRect = rects[edge.target] {
                drawEdge(from: outputPortPoint(for: srcRect), to: inputPortPoint(for: dstRect), isSelected: edge.id == selectedEdgeId, isPreview: false)
            }
        }

        // 3. Regular nodes
        for node in preview.document.nodes where node.normalizedType != "group" {
            if let rect = rects[node.id] {
                let isHoveredTarget = wireDrag?.hoveredTargetId == node.id
                drawNodeCard(
                    node: node,
                    rect: rect,
                    isSelected: selectedNodeIds.contains(node.id),
                    isConnectionTarget: isHoveredTarget,
                    runState: nodeStates[node.id]
                )
            }
        }

        // 4. Live wire drag preview
        if let wire = wireDrag {
            let endPoint: CGPoint
            if let targetId = wire.hoveredTargetId, let targetRect = rects[targetId] {
                endPoint = inputPortPoint(for: targetRect)
            } else {
                endPoint = wire.currentPoint
            }
            drawEdge(from: wire.startPoint, to: endPoint, isSelected: true, isPreview: true)
        }

        // 5. Marquee selection box
        if let box = marquee {
            let r = box.rect
            NSColor.controlAccentColor.withAlphaComponent(0.14).setFill()
            NSBezierPath(rect: r).fill()
            NSColor.controlAccentColor.setStroke()
            let stroke = NSBezierPath(rect: r)
            stroke.lineWidth = 1.2 / zoomScale
            stroke.stroke()
        }

        ctx.restoreGState()
    }

    private func drawGrid(in ctx: CGContext) {
        let spacing = max(12.0, 20.0 * zoomScale)
        let dotColor = isDark
            ? NSColor(calibratedWhite: 1.0, alpha: 0.09)
            : NSColor(calibratedWhite: 0.0, alpha: 0.09)
        dotColor.setFill()

        let startX = panOffset.x.truncatingRemainder(dividingBy: spacing)
        let startY = panOffset.y.truncatingRemainder(dividingBy: spacing)
        var x = startX
        while x < bounds.width {
            var y = startY
            while y < bounds.height {
                ctx.fillEllipse(in: CGRect(x: x - 1, y: y - 1, width: 2, height: 2))
                y += spacing
            }
            x += spacing
        }
    }

    private func drawEmptyPlaceholder(text: String) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 14, weight: .medium),
            .foregroundColor: NSColor.secondaryLabelColor,
        ]
        let size = (text as NSString).size(withAttributes: attrs)
        let point = CGPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2)
        (text as NSString).draw(at: point, withAttributes: attrs)
    }

    private func drawGroup(node: WorkflowNode, rect: CGRect, isSelected: Bool) {
        let path = NSBezierPath(roundedRect: rect, xRadius: 20, yRadius: 20)
        let fill = isDark
            ? NSColor(calibratedRed: 0.14, green: 0.16, blue: 0.21, alpha: 0.45)
            : NSColor(calibratedRed: 0.86, green: 0.89, blue: 0.94, alpha: 0.55)
        fill.setFill()
        path.fill()

        let stroke = isSelected
            ? NSColor.controlAccentColor
            : (isDark ? NSColor(calibratedWhite: 1, alpha: 0.18) : NSColor(calibratedWhite: 0, alpha: 0.16))
        stroke.setStroke()
        path.lineWidth = isSelected ? 2.0 : 1.0
        path.stroke()

        let locked = node.data["locked"]?.boolValue == true
        let title = locked ? "🔒 \(node.label)" : node.label
        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
            .foregroundColor: isDark ? NSColor.white : NSColor.labelColor,
        ]
        (title as NSString).draw(at: CGPoint(x: rect.minX + 14, y: rect.minY + 10), withAttributes: titleAttrs)
    }

    private func drawEdge(from start: CGPoint, to end: CGPoint, isSelected: Bool, isPreview: Bool) {
        let deltaX = max(48, abs(end.x - start.x) * 0.45)
        let path = NSBezierPath()
        path.move(to: start)
        path.curve(
            to: end,
            controlPoint1: CGPoint(x: start.x + deltaX, y: start.y),
            controlPoint2: CGPoint(x: end.x - deltaX, y: end.y)
        )
        if isPreview {
            path.setLineDash([6, 4], count: 2, phase: 0)
        }
        let color: NSColor = if isSelected {
            NSColor.controlAccentColor
        } else {
            isDark
                ? NSColor(calibratedRed: 0.52, green: 0.68, blue: 0.98, alpha: 0.78)
                : NSColor(calibratedRed: 0.20, green: 0.42, blue: 0.85, alpha: 0.75)
        }
        color.setStroke()
        path.lineWidth = isSelected ? 3.0 : 2.0
        path.stroke()
    }

    private func drawNodeCard(
        node: WorkflowNode,
        rect: CGRect,
        isSelected: Bool,
        isConnectionTarget: Bool,
        runState: String?
    ) {
        let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)
        let surface = isDark
            ? NSColor(calibratedRed: 0.13, green: 0.14, blue: 0.17, alpha: 1)
            : NSColor(calibratedRed: 1.0, green: 1.0, blue: 1.0, alpha: 1)
        surface.setFill()
        path.fill()

        let borderColor: NSColor
        if !node.isSupportedType || runState == "failed" {
            borderColor = NSColor.systemRed
        } else if runState == "running" {
            borderColor = NSColor.systemOrange
        } else if runState == "completed" {
            borderColor = NSColor.systemGreen
        } else if isConnectionTarget {
            borderColor = NSColor.systemGreen
        } else if isSelected {
            borderColor = NSColor.controlAccentColor
        } else {
            borderColor = isDark ? NSColor(calibratedWhite: 1, alpha: 0.14) : NSColor(calibratedWhite: 0, alpha: 0.14)
        }
        borderColor.setStroke()
        path.lineWidth = (isSelected || isConnectionTarget || runState == "running" || runState == "failed") ? 2.4 : 1.0
        path.stroke()

        // Input & output ports for supported nodes
        if node.isSupportedType {
            for portCenter in [inputPortPoint(for: rect), outputPortPoint(for: rect)] {
                let portRect = CGRect(
                    x: portCenter.x - portRadius,
                    y: portCenter.y - portRadius,
                    width: portRadius * 2,
                    height: portRadius * 2
                )
                let portPath = NSBezierPath(ovalIn: portRect)
                (isConnectionTarget ? NSColor.systemGreen : NSColor.controlAccentColor).setFill()
                portPath.fill()
                surface.setStroke()
                portPath.lineWidth = 2.0
                portPath.stroke()
            }
        }

        // Badge + Title + Lock/State indicator
        let badgeText = node.normalizedType.uppercased()
        let badgeAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedSystemFont(ofSize: 10, weight: .bold),
            .foregroundColor: node.normalizedType == "ai" ? NSColor.systemPurple : NSColor.systemBlue,
        ]
        (badgeText as NSString).draw(at: CGPoint(x: rect.minX + 14, y: rect.minY + 12), withAttributes: badgeAttrs)

        let locked = node.data["locked"]?.boolValue == true
        let stateTag: String = switch runState {
        case "running": " ⏳"
        case "completed": " ✓"
        case "failed": " ✕"
        default: ""
        }
        let displayTitle = (locked ? "🔒 " : "") + node.label + stateTag
        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
            .foregroundColor: isDark ? NSColor.white : NSColor.black,
        ]
        (displayTitle as NSString).draw(
            in: CGRect(x: rect.minX + 42, y: rect.minY + 10, width: rect.width - 54, height: 20),
            withAttributes: titleAttrs
        )

        // Ordered image thumbnails if present
        let attachments = node.attachments
        if !attachments.isEmpty {
            var thumbX = rect.minX + 14
            let thumbY = rect.minY + 42
            for (index, file) in attachments.prefix(4).enumerated() {
                let thumbRect = CGRect(x: thumbX, y: thumbY, width: 52, height: 52)
                if let image = thumbnailCache[file.url] {
                    image.draw(in: thumbRect)
                } else {
                    let placeholder = NSBezierPath(roundedRect: thumbRect, xRadius: 8, yRadius: 8)
                    NSColor.systemGray.withAlphaComponent(0.25).setFill()
                    placeholder.fill()
                }
                let indexAttrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.monospacedSystemFont(ofSize: 10, weight: .bold),
                    .foregroundColor: NSColor.white,
                ]
                ("#\(index + 1)" as NSString).draw(at: CGPoint(x: thumbRect.minX + 4, y: thumbRect.minY + 4), withAttributes: indexAttrs)
                thumbX += 60
            }
        }

        // Prompt / text snippet
        let snippet = node.data[node.promptField]?.stringValue ?? node.data["text"]?.stringValue ?? ""
        if !snippet.isEmpty {
            let textY = attachments.isEmpty ? rect.minY + 44 : rect.minY + 104
            let bodyAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 11.5),
                .foregroundColor: isDark ? NSColor(calibratedWhite: 0.78, alpha: 1) : NSColor(calibratedWhite: 0.25, alpha: 1),
            ]
            (snippet as NSString).draw(
                in: CGRect(x: rect.minX + 14, y: textY, width: rect.width - 28, height: max(24, rect.maxY - textY - 12)),
                withAttributes: bodyAttrs
            )
        }
    }
}
