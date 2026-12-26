import AppKit
import StudioCore
import SwiftUI

/// High-DPI AppKit canvas for read-only workflow preview with trackpad pan/zoom and light/dark palettes.
struct WorkflowCanvasView: NSViewRepresentable {
    let preview: WorkflowImportPreview?
    let thumbnails: [String: NSImage]
    let selectedNodeId: String?
    let isDark: Bool
    let onSelectNode: (String?) -> Void

    func makeNSView(context: Context) -> WorkflowCanvasNSView {
        let view = WorkflowCanvasNSView()
        view.onSelectNode = onSelectNode
        return view
    }

    func updateNSView(_ nsView: WorkflowCanvasNSView, context: Context) {
        nsView.onSelectNode = onSelectNode
        nsView.update(
            preview: preview,
            thumbnails: thumbnails,
            selectedNodeId: selectedNodeId,
            isDark: isDark
        )
    }
}

final class WorkflowCanvasNSView: NSView {
    var onSelectNode: ((String?) -> Void)?

    private var preview: WorkflowImportPreview?
    private var thumbnailCache: [String: NSImage] = [:]
    private var selectedNodeId: String?
    private var isDark: Bool = true

    private var panOffset = CGPoint(x: 60, y: 60)
    private var zoomScale: CGFloat = 1.0
    private var fitOnLayout = true
    private var lastDragLocation: CGPoint?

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
        preview: WorkflowImportPreview?,
        thumbnails: [String: NSImage],
        selectedNodeId: String?,
        isDark: Bool
    ) {
        let documentChanged = self.preview?.document.id != preview?.document.id
        self.preview = preview
        self.selectedNodeId = selectedNodeId
        self.isDark = isDark

        thumbnailCache = thumbnails
        if documentChanged { fitOnLayout = true }
        needsDisplay = true
    }

    private func fitDocumentIfNeeded(_ rects: [String: CGRect]) {
        guard fitOnLayout, bounds.width > 64, bounds.height > 64, !rects.isEmpty else { return }
        let content = rects.values.reduce(CGRect.null) { $0.union($1) }
        guard !content.isEmpty, content.width.isFinite, content.height.isFinite else { return }
        zoomScale = max(0.05, min(1, (bounds.width - 48) / content.width, (bounds.height - 48) / content.height))
        panOffset = CGPoint(x: bounds.midX - content.midX * zoomScale, y: bounds.midY - content.midY * zoomScale)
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

    override func mouseDown(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        let canvasPoint = toCanvasPoint(local)

        if let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)
            // Hit-test non-group nodes first, then group nodes.
            let nonGroups = nodes.filter { $0.normalizedType != "group" }.reversed()
            let groups = nodes.filter { $0.normalizedType == "group" }.reversed()
            for node in Array(nonGroups) + Array(groups) {
                if let rect = rects[node.id], rect.contains(canvasPoint) {
                    selectedNodeId = node.id
                    onSelectNode?(node.id)
                    needsDisplay = true
                    return
                }
            }
        }

        lastDragLocation = local
        selectedNodeId = nil
        onSelectNode?(nil)
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        fitOnLayout = false
        guard let last = lastDragLocation else { return }
        let current = convert(event.locationInWindow, from: nil)
        panOffset.x += current.x - last.x
        panOffset.y += current.y - last.y
        lastDragLocation = current
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        lastDragLocation = nil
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
            guard depth < 16, let parentId = node.parentId, let parent = byId[parentId] else {
                return CGPoint(x: node.position.x, y: node.position.y)
            }
            let parentOrigin = resolveOrigin(parent, depth: depth + 1)
            return CGPoint(x: parentOrigin.x + node.position.x, y: parentOrigin.y + node.position.y)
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
            drawEmptyPlaceholder()
            return
        }

        ctx.saveGState()
        ctx.translateBy(x: panOffset.x, y: panOffset.y)
        ctx.scaleBy(x: zoomScale, y: zoomScale)


        // 1. Groups first
        for node in preview.document.nodes where node.normalizedType == "group" {
            if let rect = rects[node.id] {
                drawGroup(node: node, rect: rect, isSelected: node.id == selectedNodeId)
            }
        }

        // 2. Projected direct edges
        for edge in preview.projectedDirectEdges {
            if let srcRect = rects[edge.source], let dstRect = rects[edge.target] {
                drawEdge(from: srcRect, to: dstRect)
            }
        }

        // 3. Regular nodes
        for node in preview.document.nodes where node.normalizedType != "group" {
            if let rect = rects[node.id] {
                drawNodeCard(node: node, rect: rect, isSelected: node.id == selectedNodeId)
            }
        }

        ctx.restoreGState()
    }

    private func drawGrid(in ctx: CGContext) {
        let spacing = max(12.0, 24.0 * zoomScale)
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

    private func drawEmptyPlaceholder() {
        let text = "按 ⌘O 选择工作流 JSON 或便携 ZIP 进行只读预览"
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 15, weight: .medium),
            .foregroundColor: isDark ? NSColor.secondaryLabelColor : NSColor.secondaryLabelColor,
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

        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
            .foregroundColor: isDark ? NSColor.white : NSColor.labelColor,
        ]
        (node.label as NSString).draw(at: CGPoint(x: rect.minX + 14, y: rect.minY + 10), withAttributes: titleAttrs)
    }

    private func drawEdge(from srcRect: CGRect, to dstRect: CGRect) {
        let start = CGPoint(x: srcRect.maxX, y: srcRect.midY)
        let end = CGPoint(x: dstRect.minX, y: dstRect.midY)
        let deltaX = max(48, abs(end.x - start.x) * 0.45)

        let path = NSBezierPath()
        path.move(to: start)
        path.curve(
            to: end,
            controlPoint1: CGPoint(x: start.x + deltaX, y: start.y),
            controlPoint2: CGPoint(x: end.x - deltaX, y: end.y)
        )
        let color = isDark
            ? NSColor(calibratedRed: 0.52, green: 0.68, blue: 0.98, alpha: 0.78)
            : NSColor(calibratedRed: 0.20, green: 0.42, blue: 0.85, alpha: 0.75)
        color.setStroke()
        path.lineWidth = 2.0
        path.stroke()
    }

    private func drawNodeCard(node: WorkflowNode, rect: CGRect, isSelected: Bool) {
        let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)
        let surface = isDark
            ? NSColor(calibratedRed: 0.13, green: 0.14, blue: 0.17, alpha: 1)
            : NSColor(calibratedRed: 1.0, green: 1.0, blue: 1.0, alpha: 1)
        surface.setFill()
        path.fill()

        let borderColor: NSColor
        if !node.isSupportedType {
            borderColor = NSColor.systemRed
        } else if isSelected {
            borderColor = NSColor.controlAccentColor
        } else {
            borderColor = isDark ? NSColor(calibratedWhite: 1, alpha: 0.14) : NSColor(calibratedWhite: 0, alpha: 0.14)
        }
        borderColor.setStroke()
        path.lineWidth = isSelected ? 2.2 : 1.0
        path.stroke()

        // Badge + Title
        let badgeText = node.normalizedType.uppercased()
        let badgeAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedSystemFont(ofSize: 10, weight: .bold),
            .foregroundColor: node.normalizedType == "ai" ? NSColor.systemPurple : NSColor.systemBlue,
        ]
        (badgeText as NSString).draw(at: CGPoint(x: rect.minX + 14, y: rect.minY + 12), withAttributes: badgeAttrs)

        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
            .foregroundColor: isDark ? NSColor.white : NSColor.black,
        ]
        (node.label as NSString).draw(
            in: CGRect(x: rect.minX + 42, y: rect.minY + 10, width: rect.width - 54, height: 20),
            withAttributes: titleAttrs
        )

        // Ordered image thumbnails if present in archive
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
        let snippet = node.data["prompt"]?.stringValue ?? node.data["text"]?.stringValue ?? ""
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
