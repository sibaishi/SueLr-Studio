import AppKit
import StudioCore
import SwiftUI

/// High-DPI AppKit canvas for SueLr Studio:
/// Electron-aligned matte node cards, 4-modality accents, inline result previews,
/// port hover & real-time validation, alignment snap guides, trackpad/mouse pan & zoom,
/// marquee multi-select, and native right-click context menus.
struct WorkflowCanvasView: NSViewRepresentable {
    let draftID: UUID?
    let preview: WorkflowImportPreview?
    let thumbnails: [String: NSImage]
    let nodeResults: [String: CanvasNodeResultPreview]
    let selectedNodeIds: Set<String>
    let selectedEdgeId: String?
    let nodeStates: [String: String]
    let nodeDurationsMs: [String: Int]
    let nodeWarnings: [String: String]
    let showMiniMap: Bool
    let trailingOverlayWidth: CGFloat
    let snapToGrid: Bool
    let edgeStyle: StudioEdgeStyle
    let panMode: StudioPanMode
    let isDark: Bool
    let viewportCommand: CanvasViewportCommand?
    let dropBridge: CanvasDropBridge
    let canMove: (String) -> Bool
    let onMoveNodes: ([String: WorkflowPosition]) -> Void
    let onSelectNodes: (Set<String>) -> Void
    let onSelectEdge: (String?) -> Void
    let onConnect: (String, String) -> Void
    let onDisconnectEdge: (String) -> Void
    let onDeleteSelection: () -> Void
    let onCopySelection: () -> Void
    let onPasteSelection: () -> Void
    let onGroupSelection: () -> Void
    let onUngroupSelected: () -> Void
    let onToggleLockSelection: () -> Void
    let onToggleSnapToGrid: () -> Void
    let onAddNodeAt: (String, WorkflowPosition, String?, IONodeKind?, AIPrimaryMode?) -> Void
    let onRunToNode: (String) -> Void
    let onEditPrompt: (String) -> Void
    let onRenameNode: (String) -> Void
    let onCommitInlineRename: (String, String) -> Void
    let onOpenNodeResults: (String) -> Void
    let onCycleNodeVersion: (String) -> Void
    let onToggleOutputSubset: (String, Int, Int) -> Void
    let onDoubleClickNode: (String) -> Void
    let onDoubleClickBlank: (WorkflowPosition) -> Void
    let onDropWireOnBlank: (String, WorkflowPosition) -> Void
    let onDropReverseWireOnBlank: (String, WorkflowPosition) -> Void
    let onDropFilesOnCanvas: ([URL], WorkflowPosition, String?) -> Void
    let canDropLibraryAssets: (UUID, String?) -> Bool
    let onDropLibraryAssets: (UUID, WorkflowPosition, String?) -> Bool
    let onDropMediaItem: (DraggedMediaItemPayload, WorkflowPosition, String?, Int?, String?) -> Void
    let onConnectBatch: (Set<String>, String) -> Void
    let onDropBatchWireOnBlank: (Set<String>, WorkflowPosition) -> Void
    let onAssignNodesToGroup: (Set<String>, String) -> Void
    let onReleaseNodesFromGroup: (Set<String>) -> Void
    let onFitGroupToContent: (String) -> Void
    let onOpenShortcuts: () -> Void
    let onResizeNode: (String, Double, Double) -> Void
    let onSelectedNodeRectChange: (CGRect?) -> Void
    let onViewportRectChange: (CGRect) -> Void
    let onZoomChange: (Int) -> Void

    func makeNSView(context: Context) -> WorkflowCanvasNSView {
        let view = WorkflowCanvasNSView()
        dropBridge.canvasView = view
        return view
    }

    func updateNSView(_ nsView: WorkflowCanvasNSView, context: Context) {
        dropBridge.canvasView = nsView
        nsView.canMove = canMove
        nsView.onMoveNodes = onMoveNodes
        nsView.onSelectNodes = onSelectNodes
        nsView.onSelectEdge = onSelectEdge
        nsView.onConnect = onConnect
        nsView.onDisconnectEdge = onDisconnectEdge
        nsView.onDeleteSelection = onDeleteSelection
        nsView.onCopySelection = onCopySelection
        nsView.onPasteSelection = onPasteSelection
        nsView.onGroupSelection = onGroupSelection
        nsView.onUngroupSelected = onUngroupSelected
        nsView.onToggleLockSelection = onToggleLockSelection
        nsView.onToggleSnapToGrid = onToggleSnapToGrid
        nsView.onAddNodeAt = onAddNodeAt
        nsView.onRunToNode = onRunToNode
        nsView.onEditPrompt = onEditPrompt
        nsView.onRenameNode = onRenameNode
        nsView.onCommitInlineRename = onCommitInlineRename
        nsView.onOpenNodeResults = onOpenNodeResults
        nsView.onCycleNodeVersion = onCycleNodeVersion
        nsView.onToggleOutputSubset = onToggleOutputSubset
        nsView.onDoubleClickNode = onDoubleClickNode
        nsView.onDoubleClickBlank = onDoubleClickBlank
        nsView.onDropWireOnBlank = onDropWireOnBlank
        nsView.onDropReverseWireOnBlank = onDropReverseWireOnBlank
        nsView.onDropFilesOnCanvas = onDropFilesOnCanvas
        nsView.canDropLibraryAssets = canDropLibraryAssets
        nsView.onDropLibraryAssets = onDropLibraryAssets
        nsView.onDropMediaItem = onDropMediaItem
        nsView.onConnectBatch = onConnectBatch
        nsView.onDropBatchWireOnBlank = onDropBatchWireOnBlank
        nsView.onAssignNodesToGroup = onAssignNodesToGroup
        nsView.onReleaseNodesFromGroup = onReleaseNodesFromGroup
        nsView.onFitGroupToContent = onFitGroupToContent
        nsView.onOpenShortcuts = onOpenShortcuts
        nsView.onResizeNode = onResizeNode
        nsView.onSelectedNodeRectChange = onSelectedNodeRectChange
        nsView.onViewportRectChange = onViewportRectChange
        nsView.onZoomChange = onZoomChange
        nsView.trailingOverlayWidth = trailingOverlayWidth
        nsView.update(
            draftID: draftID,
            preview: preview,
            thumbnails: thumbnails,
            nodeResults: nodeResults,
            selectedNodeIds: selectedNodeIds,
            selectedEdgeId: selectedEdgeId,
            nodeStates: nodeStates,
            nodeDurationsMs: nodeDurationsMs,
            nodeWarnings: nodeWarnings,
            showMiniMap: showMiniMap,
            snapToGrid: snapToGrid,
            edgeStyle: edgeStyle,
            panMode: panMode,
            isDark: isDark,
            viewportCommand: viewportCommand
        )
    }
}

final class WorkflowCanvasNSView: NSView {
    var trailingOverlayWidth: CGFloat = 0
    var canMove: ((String) -> Bool)?
    var onMoveNodes: (([String: WorkflowPosition]) -> Void)?
    var onSelectNodes: ((Set<String>) -> Void)?
    var onSelectEdge: ((String?) -> Void)?
    var onConnect: ((String, String) -> Void)?
    var onDisconnectEdge: ((String) -> Void)?
    var onDeleteSelection: (() -> Void)?
    var onCopySelection: (() -> Void)?
    var onPasteSelection: (() -> Void)?
    var onGroupSelection: (() -> Void)?
    var onUngroupSelected: (() -> Void)?
    var onToggleLockSelection: (() -> Void)?
    var onToggleSnapToGrid: (() -> Void)?
    var onAddNodeAt: ((String, WorkflowPosition, String?, IONodeKind?, AIPrimaryMode?) -> Void)?
    var onRunToNode: ((String) -> Void)?
    var onEditPrompt: ((String) -> Void)?
    var onRenameNode: ((String) -> Void)?
    var onCommitInlineRename: ((String, String) -> Void)?
    var onOpenNodeResults: ((String) -> Void)?
    var onCycleNodeVersion: ((String) -> Void)?
    var onToggleOutputSubset: ((String, Int, Int) -> Void)?
    var onDoubleClickNode: ((String) -> Void)?
    var onDoubleClickBlank: ((WorkflowPosition) -> Void)?
    var onDropWireOnBlank: ((String, WorkflowPosition) -> Void)?
    var onDropReverseWireOnBlank: ((String, WorkflowPosition) -> Void)?
    var onDropFilesOnCanvas: (([URL], WorkflowPosition, String?) -> Void)?
    var canDropLibraryAssets: ((UUID, String?) -> Bool)?
    var onDropLibraryAssets: ((UUID, WorkflowPosition, String?) -> Bool)?
    var onDropMediaItem: ((DraggedMediaItemPayload, WorkflowPosition, String?, Int?, String?) -> Void)?
    var onConnectBatch: ((Set<String>, String) -> Void)?
    var onDropBatchWireOnBlank: ((Set<String>, WorkflowPosition) -> Void)?
    var onAssignNodesToGroup: ((Set<String>, String) -> Void)?
    var onReleaseNodesFromGroup: ((Set<String>) -> Void)?
    var onFitGroupToContent: ((String) -> Void)?
    var onOpenShortcuts: (() -> Void)?
    var onResizeNode: ((String, Double, Double) -> Void)?
    var onSelectedNodeRectChange: ((CGRect?) -> Void)?
    var onViewportRectChange: ((CGRect) -> Void)?
    var onZoomChange: ((Int) -> Void)?

    private struct BatchWireDrag {
        let sourceIds: Set<String>
        let startPoint: CGPoint
        var currentPoint: CGPoint
        var hoveredTargetId: String?
        var invalidReason: String?
    }

    private enum ResizeAxis {
        case corner
        case rightEdge
        case bottomEdge
    }

    private struct ResizeDrag {
        let nodeId: String
        let axis: ResizeAxis
        let startCanvas: CGPoint
        let origWidth: CGFloat
        let origHeight: CGFloat
        var currentWidth: CGFloat
        var currentHeight: CGFloat
    }

    private var inlineRenameField: NSTextField?
    private var inlineRenameNodeId: String?

    private var lastReportedAnchorRect: CGRect?
    private var resizeDrag: ResizeDrag?
    private var batchWireDrag: BatchWireDrag?
    private var dropTargetGroupId: String?

    private var draftID: UUID?
    private var lastCommandID: UUID?

    private struct MultiDrag {
        let startCanvas: CGPoint
        let originals: [String: WorkflowPosition]
        var current: [String: WorkflowPosition]
    }
    private struct WireDrag {
        let anchorNodeId: String
        let startedFromInput: Bool
        let startPoint: CGPoint
        var currentPoint: CGPoint
        var hoveredTargetId: String?
        var invalidReason: String?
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
    private struct HoveredPort: Equatable {
        let nodeId: String
        let isOutput: Bool
    }
    private struct AlignmentGuide {
        let isVertical: Bool
        let coordinate: CGFloat
        let start: CGFloat
        let end: CGFloat
    }

    private struct MediaItemDrag {
        let payload: DraggedMediaItemPayload
        let previewImage: NSImage?
        let sourceRect: CGRect
        let startCanvas: CGPoint
        var currentCanvas: CGPoint
        var isActive: Bool
        var hoveredNodeId: String?
        var hoveredReorderIndex: Int?
        var hoveredReorderSlotId: String?
        var hoveredReorderRect: CGRect?
    }

    private var drag: MultiDrag?
    private var mediaItemDrag: MediaItemDrag?
    private var wireDrag: WireDrag?
    private var edgeCutTrail: [CGPoint] = []
    private var edgeCutRemovedIds: Set<String> = []
    private var fileDropCanvasPoint: CGPoint?
    private var fileDropTargetNodeId: String?
    private var fileDropIsMediaPayload: Bool = false
    private var marquee: MarqueeDrag?
    private var lastPanLocation: CGPoint?
    private var spacePressed = false
    private var hoveredPort: HoveredPort?
    private var hoveredNodeId: String?
    private var alignmentGuides: [AlignmentGuide] = []
    private var versionPillRects: [String: CGRect] = [:]
    private var subsetCheckRects: [(nodeId: String, index: Int, totalCount: Int, rect: CGRect)] = []
    private var mediaItemHitRects: [(rect: CGRect, payload: DraggedMediaItemPayload, previewImage: NSImage?)] = []

    // Context menu anchor state
    private var contextMenuCanvasPoint: CGPoint = .zero
    private var contextMenuNodeId: String?
    private var contextMenuEdgeId: String?

    private var preview: WorkflowImportPreview?
    private var thumbnailCache: [String: NSImage] = [:]
    private var nodeResults: [String: CanvasNodeResultPreview] = [:]
    private var selectedNodeIds: Set<String> = []
    private var selectedEdgeId: String?
    private var nodeStates: [String: String] = [:]
    private var nodeDurationsMs: [String: Int] = [:]
    private var nodeWarnings: [String: String] = [:]
    private var showMiniMap = true
    private var snapToGrid = true
    private var edgeStyle: StudioEdgeStyle = .bezier
    private var panMode: StudioPanMode = .trackpad
    private var isDark = true
    private var lastReportedViewportRect: CGRect = .zero

    private var panOffset = CGPoint(x: 80, y: 80)
    private var zoomScale: CGFloat = 1.0
    private var fitOnLayout = true

    private let portRadius: CGFloat = 6.5
    private let portHitRadius: CGFloat = 15.0

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        let magnify = NSMagnificationGestureRecognizer(target: self, action: #selector(handleMagnify(_:)))
        addGestureRecognizer(magnify)
        registerForDraggedTypes([.fileURL, .png, .tiff, .string])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        for area in trackingAreas {
            removeTrackingArea(area)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
    }

    func update(
        draftID: UUID?,
        preview: WorkflowImportPreview?,
        thumbnails: [String: NSImage],
        nodeResults: [String: CanvasNodeResultPreview],
        selectedNodeIds: Set<String>,
        selectedEdgeId: String?,
        nodeStates: [String: String],
        nodeDurationsMs: [String: Int],
        nodeWarnings: [String: String],
        showMiniMap: Bool,
        snapToGrid: Bool,
        edgeStyle: StudioEdgeStyle,
        panMode: StudioPanMode,
        isDark: Bool,
        viewportCommand: CanvasViewportCommand?
    ) {
        if self.draftID != draftID {
            self.draftID = draftID
            fitOnLayout = true
            drag = nil
            endInlineRename(commit: false)
            resizeDrag = nil
            wireDrag = nil
            batchWireDrag = nil
            dropTargetGroupId = nil
            marquee = nil
            lastPanLocation = nil
            alignmentGuides = []
        }
        self.preview = preview
        self.selectedNodeIds = selectedNodeIds
        self.selectedEdgeId = selectedEdgeId
        self.nodeStates = nodeStates
        self.nodeDurationsMs = nodeDurationsMs
        self.nodeWarnings = nodeWarnings
        self.showMiniMap = showMiniMap
        self.snapToGrid = snapToGrid
        self.edgeStyle = edgeStyle
        self.panMode = panMode
        self.isDark = isDark
        self.thumbnailCache = thumbnails
        self.nodeResults = nodeResults

        if let cmd = viewportCommand, cmd.id != lastCommandID {
            lastCommandID = cmd.id
            executeViewportCommand(cmd.action)
        }
        needsDisplay = true
    }

    // MARK: - Viewport Commands

    private func executeViewportCommand(_ action: CanvasViewportAction) {
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        switch action {
        case .zoomIn:
            zoom(by: 1.2, at: center)
        case .zoomOut:
            zoom(by: 1.0 / 1.2, at: center)
        case .resetZoom:
            fitOnLayout = false
            let anchor = toCanvasPoint(center)
            zoomScale = 1.0
            panOffset = CGPoint(x: center.x - anchor.x, y: center.y - anchor.y)
            notifyZoomChanged()
            needsDisplay = true
        case .fitToContent:
            let rects = computeAbsoluteRects(nodes: preview?.document.nodes ?? [])
            fitRects(rects)
        case .focusNode(let nodeId):
            let rects = computeAbsoluteRects(nodes: preview?.document.nodes ?? [])
            if let rect = rects[nodeId] {
                fitOnLayout = false
                if zoomScale < 0.75 { zoomScale = 0.9 }
                panOffset = CGPoint(
                    x: bounds.midX - rect.midX * zoomScale,
                    y: bounds.midY - rect.midY * zoomScale
                )
                notifyZoomChanged()
                needsDisplay = true
            }
        case .panToCanvasPoint(let point):
            fitOnLayout = false
            panOffset = CGPoint(
                x: bounds.midX - point.x * zoomScale,
                y: bounds.midY - point.y * zoomScale
            )
            needsDisplay = true
        }
    }

    private func notifyZoomChanged() {
        let pct = Int((zoomScale * 100.0).rounded())
        DispatchQueue.main.async { [weak self] in
            self?.onZoomChange?(pct)
        }
    }

    private func fitRects(_ rects: [String: CGRect]) {
        guard bounds.width > 80, bounds.height > 80, !rects.isEmpty else { return }
        let content = rects.values.reduce(CGRect.null) { $0.union($1) }
        guard !content.isEmpty, content.width.isFinite, content.height.isFinite else { return }
        let padX: CGFloat = 140
        let padY: CGFloat = 120
        let availW = max(120, bounds.width - padX)
        let availH = max(120, bounds.height - padY)
        zoomScale = max(0.15, min(1.0, availW / content.width, availH / content.height))
        panOffset = CGPoint(
            x: bounds.midX - content.midX * zoomScale,
            y: bounds.midY - content.midY * zoomScale
        )
        fitOnLayout = false
        notifyZoomChanged()
        needsDisplay = true
    }

    private func fitDocumentIfNeeded(_ rects: [String: CGRect]) {
        guard fitOnLayout, bounds.width > 80, bounds.height > 80, !rects.isEmpty else { return }
        fitRects(rects)
    }

    private func zoom(by factor: CGFloat, at point: CGPoint) {
        fitOnLayout = false
        let anchor = toCanvasPoint(point)
        zoomScale = max(0.15, min(2.5, zoomScale * factor))
        panOffset = CGPoint(x: point.x - anchor.x * zoomScale, y: point.y - anchor.y * zoomScale)
        notifyZoomChanged()
        needsDisplay = true
    }

    @objc private func handleMagnify(_ gesture: NSMagnificationGestureRecognizer) {
        zoom(by: 1 + gesture.magnification, at: gesture.location(in: self))
        gesture.magnification = 0
    }

    override func scrollWheel(with event: NSEvent) {
        fitOnLayout = false
        let modifierZoom = event.modifierFlags.contains(.command) || event.modifierFlags.contains(.option)
        if modifierZoom || (panMode == .zoom && !event.modifierFlags.contains(.shift)) {
            let factor = 1.0 + (event.scrollingDeltaY * 0.006)
            zoom(by: factor, at: convert(event.locationInWindow, from: nil))
        } else {
            panOffset.x += event.scrollingDeltaX
            panOffset.y += event.scrollingDeltaY
        }
        needsDisplay = true
    }

    // MARK: - Keyboard Shortcuts

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 49 { // Spacebar pan hold
            spacePressed = true
            NSCursor.openHand.set()
            return
        }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let chars = event.charactersIgnoringModifiers?.lowercased() ?? ""

        // `?` shortcut cheat sheet
        if event.characters == "?" {
            onOpenShortcuts?()
            return
        }
        // Delete / Backspace
        if event.keyCode == 51 || event.keyCode == 117 {
            onDeleteSelection?()
            return
        }
        // Alt+G group selected nodes (mandatory fixed shortcut)
        if flags.contains(.option) && chars == "g" {
            onGroupSelection?()
            return
        }
        // Ctrl+C / Cmd+C copy nodes (mandatory fixed shortcut)
        if (flags.contains(.control) || flags.contains(.command)) && chars == "c" {
            onCopySelection?()
            return
        }
        // Ctrl+V / Cmd+V paste nodes (mandatory fixed shortcut)
        if (flags.contains(.control) || flags.contains(.command)) && chars == "v" {
            onPasteSelection?()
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

    // MARK: - Port Geometry & Hit-Testing

    private func outputPortPoint(for rect: CGRect) -> CGPoint {
        CGPoint(x: rect.maxX, y: rect.midY)
    }

    private func inputPortPoint(for rect: CGRect) -> CGPoint {
        CGPoint(x: rect.minX, y: rect.midY)
    }

    private func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat {
        hypot(a.x - b.x, a.y - b.y)
    }

    private func hitTestPort(at canvasPoint: CGPoint, nodes: [WorkflowNode], rects: [String: CGRect]) -> HoveredPort? {
        let threshold = portHitRadius / max(0.45, zoomScale)
        for node in nodes.reversed() where node.normalizedType != "group" && node.isSupportedType {
            guard let rect = rects[node.id] else { continue }
            if distance(canvasPoint, outputPortPoint(for: rect)) <= threshold {
                return HoveredPort(nodeId: node.id, isOutput: true)
            }
            if distance(canvasPoint, inputPortPoint(for: rect)) <= threshold {
                return HoveredPort(nodeId: node.id, isOutput: false)
            }
        }
        return nil
    }

    private func hitTestNode(at canvasPoint: CGPoint, nodes: [WorkflowNode], rects: [String: CGRect]) -> WorkflowNode? {
        let nonGroups = nodes.filter { $0.normalizedType != "group" }.reversed()
        let groups = nodes.filter { $0.normalizedType == "group" }.reversed()
        for node in Array(nonGroups) + Array(groups) {
            if let rect = rects[node.id], rect.contains(canvasPoint) {
                return node
            }
        }
        return nil
    }

    private func hitTestEdge(at canvasPoint: CGPoint, rects: [String: CGRect]) -> WorkflowEdge? {
        guard let edges = preview?.document.edges else { return nil }
        let threshold: CGFloat = max(8.0, 10.0 / zoomScale)
        for edge in edges.reversed() {
            guard let srcRect = rects[edge.source], let dstRect = rects[edge.target] else { continue }
            let start = outputPortPoint(for: srcRect)
            let end = inputPortPoint(for: dstRect)
            let deltaX = max(56, abs(end.x - start.x) * 0.45)
            let c1 = CGPoint(x: start.x + deltaX, y: start.y)
            let c2 = CGPoint(x: end.x - deltaX, y: end.y)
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

    // MARK: - Pointer Interactions

    override func mouseMoved(with event: NSEvent) {
        guard drag == nil && wireDrag == nil && marquee == nil && resizeDrag == nil else { return }
        let local = convert(event.locationInWindow, from: nil)
        let canvasPoint = toCanvasPoint(local)
        var nextHoverPort: HoveredPort?
        var nextHoverNodeId: String?
        var desiredCursor: NSCursor = spacePressed ? .openHand : .arrow

        // 00. Option (⌥) + Left-Click / Drag = Edge Knife Slicer (exact Electron useFlowEdgeCutting.ts!)
        if event.modifierFlags.contains(.option), let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)
            edgeCutTrail = [canvasPoint]
            edgeCutRemovedIds = []
            if let edge = hitTestEdge(at: canvasPoint, rects: rects) {
                edgeCutRemovedIds.insert(edge.id)
                onDisconnectEdge?(edge.id)
            }
            needsDisplay = true
            return
        }

        if let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)
            nextHoverPort = hitTestPort(at: canvasPoint, nodes: nodes, rects: rects)
            if nextHoverPort != nil {
                desiredCursor = .crosshair
            } else if versionPillRects.values.contains(where: { $0.contains(canvasPoint) })
                || subsetCheckRects.contains(where: { $0.rect.contains(canvasPoint) }) {
                desiredCursor = .pointingHand
            } else {
                // Check resize handles on selected unlocked node
                if selectedNodeIds.count == 1,
                   let selId = selectedNodeIds.first,
                   canMove?(selId) == true,
                   let rect = rects[selId] {
                    let cornerRect = CGRect(x: rect.maxX - 18, y: rect.maxY - 18, width: 22, height: 22)
                    let rightEdgeRect = CGRect(x: rect.maxX - 8, y: rect.minY + 24, width: 14, height: max(20, rect.height - 42))
                    let bottomEdgeRect = CGRect(x: rect.minX + 24, y: rect.maxY - 8, width: max(20, rect.width - 42), height: 14)
                    if cornerRect.contains(canvasPoint) {
                        desiredCursor = .crosshair
                    } else if rightEdgeRect.contains(canvasPoint) {
                        desiredCursor = .resizeLeftRight
                    } else if bottomEdgeRect.contains(canvasPoint) {
                        desiredCursor = .resizeUpDown
                    }
                }
                if let hitNode = hitTestNode(at: canvasPoint, nodes: nodes, rects: rects), hitNode.normalizedType != "group" {
                    nextHoverNodeId = hitNode.id
                }
            }
        }

        desiredCursor.set()
        if nextHoverPort != hoveredPort || nextHoverNodeId != hoveredNodeId {
            hoveredPort = nextHoverPort
            hoveredNodeId = nextHoverNodeId
            needsDisplay = true
        }
    }

    override func mouseExited(with event: NSEvent) {
        if hoveredPort != nil || hoveredNodeId != nil {
            hoveredPort = nil
            hoveredNodeId = nil
            NSCursor.arrow.set()
            needsDisplay = true
        }
    }

    override func otherMouseDown(with event: NSEvent) {
        // Middle-mouse drag pan
        window?.makeFirstResponder(self)
        lastPanLocation = convert(event.locationInWindow, from: nil)
        NSCursor.closedHand.set()
    }

    override func otherMouseDragged(with event: NSEvent) {
        guard let last = lastPanLocation else { return }
        fitOnLayout = false
        let current = convert(event.locationInWindow, from: nil)

        panOffset.x += current.x - last.x
        panOffset.y += current.y - last.y
        lastPanLocation = current
        needsDisplay = true
    }

    override func otherMouseUp(with event: NSEvent) {
        lastPanLocation = nil
        NSCursor.arrow.set()
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        let local = convert(event.locationInWindow, from: nil)
        drag = nil
        endInlineRename(commit: true)
        resizeDrag = nil
        wireDrag = nil
        batchWireDrag = nil
        dropTargetGroupId = nil
        marquee = nil
        lastPanLocation = nil
        alignmentGuides = []

        let canvasPoint = toCanvasPoint(local)
        let shift = event.modifierFlags.contains(.shift)
        let option = event.modifierFlags.contains(.option)

        if spacePressed {
            lastPanLocation = local
            NSCursor.closedHand.set()
            return
        }

        if option, let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)
            edgeCutTrail = [canvasPoint]
            edgeCutRemovedIds = []
            if let edge = hitTestEdge(at: canvasPoint, rects: rects) {
                edgeCutRemovedIds.insert(edge.id)
                onDisconnectEdge?(edge.id)
            }
            needsDisplay = true
            return
        }

        if let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)

            // 0a. Interactive in-card version pill (`v2/3`) & multi-image subset checkmark clicks
            for (nid, vRect) in versionPillRects where vRect.contains(canvasPoint) {
                selectedNodeIds = [nid]
                selectedEdgeId = nil
                onSelectEdge?(nil)
                onSelectNodes?([nid])
                onCycleNodeVersion?(nid)
                return
            }
            for item in subsetCheckRects where item.rect.contains(canvasPoint) {
                selectedNodeIds = [item.nodeId]
                selectedEdgeId = nil
                onSelectEdge?(nil)
                onSelectNodes?([item.nodeId])
                onToggleOutputSubset?(item.nodeId, item.index, item.totalCount)
                return
            }

            // 0. Right-edge, bottom-edge, or bottom-right corner resize grip for single selected unlocked node
            if selectedNodeIds.count == 1,
               let selId = selectedNodeIds.first,
               canMove?(selId) == true,
               let rect = rects[selId] {
                let cornerRect = CGRect(x: rect.maxX - 18, y: rect.maxY - 18, width: 22, height: 22)
                let rightEdgeRect = CGRect(x: rect.maxX - 8, y: rect.minY + 24, width: 14, height: max(20, rect.height - 42))
                let bottomEdgeRect = CGRect(x: rect.minX + 24, y: rect.maxY - 8, width: max(20, rect.width - 42), height: 14)
                let axis: ResizeAxis? = cornerRect.contains(canvasPoint)
                    ? .corner
                    : (rightEdgeRect.contains(canvasPoint) ? .rightEdge : (bottomEdgeRect.contains(canvasPoint) ? .bottomEdge : nil))
                if let axis {
                    resizeDrag = ResizeDrag(
                        nodeId: selId,
                        axis: axis,
                        startCanvas: canvasPoint,
                        origWidth: rect.width,
                        origHeight: rect.height,
                        currentWidth: rect.width,
                        currentHeight: rect.height
                    )
                    needsDisplay = true
                    return
                }
            }

            // 0b. Multi-selection batch output handle (2+ unlocked non-group selected nodes)
            if let batchInfo = multiSelectionBatchAnchor(nodes: nodes, rects: rects),
               distance(canvasPoint, batchInfo.handlePoint) <= (portHitRadius + 3) / max(0.45, zoomScale) {
                batchWireDrag = BatchWireDrag(
                    sourceIds: batchInfo.sourceIds,
                    startPoint: batchInfo.handlePoint,
                    currentPoint: canvasPoint,
                    hoveredTargetId: nil,
                    invalidReason: nil
                )
                needsDisplay = true
                return
            }

            // 1. Bidirectional Port drag-to-connect (BOTH right output port AND left input port!)
            if let port = hitTestPort(at: canvasPoint, nodes: nodes, rects: rects),
               let rect = rects[port.nodeId] {
                let startPt = port.isOutput ? outputPortPoint(for: rect) : inputPortPoint(for: rect)
                wireDrag = WireDrag(
                    anchorNodeId: port.nodeId,
                    startedFromInput: !port.isOutput,
                    startPoint: startPt,
                    currentPoint: canvasPoint,
                    hoveredTargetId: nil,
                    invalidReason: nil
                )
                needsDisplay = true
                return
            }

            // 2. Node hit-test
            if let node = hitTestNode(at: canvasPoint, nodes: nodes, rects: rects) {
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

                // Double-click ergonomics:
                // - Header bar (top 34px) -> crisp inline title rename directly on the node card!
                // - Node card body -> open node-card fullscreen workspace (Image Workspace / Text Markdown Workspace / Media Player)
                if event.clickCount == 2 {
                    if let rect = rects[node.id],
                       canvasPoint.y <= rect.minY + 34,
                       canMove?(node.id) == true {
                        beginInlineRename(for: node, nodeRect: rect)
                        return
                    }
                    if node.normalizedType != "group" {
                        onDoubleClickNode?(node.id)
                        return
                    }
                }

                // Check if clicking directly on a draggable media item inside a single node's card body (below top 34px header bar!)
                // Dragging the header bar (top 34px) or a multi-selection ALWAYS moves nodes;
                // dragging a media tile/row inside the card body extracts/moves/transfers that item (exact Electron IoContent/AiContent behavior!).
                if nextSelection.count == 1,
                   let nodeRect = rects[node.id],
                   canvasPoint.y > nodeRect.minY + 34,
                   let hitMedia = mediaItemHitRects.last(where: { $0.payload.sourceNodeId == node.id && $0.rect.contains(canvasPoint) }) {
                    mediaItemDrag = MediaItemDrag(
                        payload: hitMedia.payload,
                        previewImage: hitMedia.previewImage,
                        sourceRect: hitMedia.rect,
                        startCanvas: canvasPoint,
                        currentCanvas: canvasPoint,
                        isActive: false,
                        hoveredNodeId: node.id,
                        hoveredReorderIndex: hitMedia.payload.attachmentIndex,
                        hoveredReorderSlotId: hitMedia.payload.slotId,
                        hoveredReorderRect: nil
                    )
                    needsDisplay = true
                    return
                }

                // Multi-node drag
                var originals: [String: WorkflowPosition] = [:]
                for id in nextSelection {
                    if canMove?(id) == true, let n = nodes.first(where: { $0.id == id }) {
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

            // 3. Edge hit-test
            if let edge = hitTestEdge(at: canvasPoint, rects: rects) {
                selectedNodeIds = []
                selectedEdgeId = edge.id
                onSelectNodes?([])
                onSelectEdge?(edge.id)
                needsDisplay = true
                return
            }
        }

        // 4. Double-click empty canvas opens centered node picker (matching original Electron!)
        if event.clickCount == 2 {
            onDoubleClickBlank?(WorkflowPosition(x: Double(canvasPoint.x), y: Double(canvasPoint.y)))
            return
        }

        // 5. Marquee selection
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

        if var mDrag = mediaItemDrag {
            mDrag.currentCanvas = canvasPoint
            if !mDrag.isActive && distance(mDrag.startCanvas, canvasPoint) >= 6.0 / max(0.5, zoomScale) {
                mDrag.isActive = true
            }
            if mDrag.isActive, let nodes = preview?.document.nodes {
                let rects = computeAbsoluteRects(nodes: nodes)
                let hit = hitTestNode(at: canvasPoint, nodes: nodes, rects: rects)
                if let hit, hit.normalizedType == "io" || hit.normalizedType == "ai" {
                    mDrag.hoveredNodeId = hit.id
                    if hit.id == mDrag.payload.sourceNodeId {
                        let sameNodeCandidates = mediaItemHitRects.filter { entry in
                            guard entry.payload.sourceNodeId == hit.id else { return false }
                            if mDrag.payload.isOwnAttachment {
                                return entry.payload.isOwnAttachment && entry.payload.attachmentIndex != nil
                            }
                            if mDrag.payload.slotId != nil {
                                return entry.payload.slotId != nil && entry.payload.kind == mDrag.payload.kind
                            }
                            return false
                        }
                        let matched = sameNodeCandidates.last(where: { $0.rect.contains(canvasPoint) })
                            ?? sameNodeCandidates.min(by: { a, b in
                                distance(canvasPoint, CGPoint(x: a.rect.midX, y: a.rect.midY))
                                    < distance(canvasPoint, CGPoint(x: b.rect.midX, y: b.rect.midY))
                            })
                        mDrag.hoveredReorderIndex = matched?.payload.attachmentIndex
                        mDrag.hoveredReorderSlotId = matched?.payload.slotId
                        let isDifferentTarget: Bool = {
                            if mDrag.payload.isOwnAttachment {
                                return matched?.payload.attachmentIndex != nil && matched?.payload.attachmentIndex != mDrag.payload.attachmentIndex
                            }
                            return matched?.payload.slotId != nil && matched?.payload.slotId != mDrag.payload.slotId
                        }()
                        mDrag.hoveredReorderRect = isDifferentTarget ? matched?.rect : nil
                    } else {
                        mDrag.hoveredReorderIndex = nil
                        mDrag.hoveredReorderSlotId = nil
                        mDrag.hoveredReorderRect = nil
                    }
                } else {
                    mDrag.hoveredNodeId = nil
                    mDrag.hoveredReorderIndex = nil
                    mDrag.hoveredReorderSlotId = nil
                    mDrag.hoveredReorderRect = nil
                }
            }
            mediaItemDrag = mDrag
            needsDisplay = true
            return
        }

        if !edgeCutTrail.isEmpty {
            let prev = edgeCutTrail.last ?? canvasPoint
            edgeCutTrail.append(canvasPoint)
            if let doc = preview?.document {
                let rects = computeAbsoluteRects(nodes: doc.nodes)
                cutEdgesAlongSegment(from: prev, to: canvasPoint, rects: rects)
            }
            needsDisplay = true
            return
        }

        if var bWire = batchWireDrag {
            bWire.currentPoint = canvasPoint
            bWire.hoveredTargetId = nil
            bWire.invalidReason = nil
            if let doc = preview?.document {
                let rects = computeAbsoluteRects(nodes: doc.nodes)
                for node in doc.nodes.reversed() where node.isSupportedType && node.normalizedType != "group" {
                    guard let rect = rects[node.id] else { continue }
                    let nearPort = distance(canvasPoint, inputPortPoint(for: rect)) <= portHitRadius / max(0.45, zoomScale)
                    if rect.insetBy(dx: -8, dy: -4).contains(canvasPoint) || nearPort {
                        bWire.hoveredTargetId = node.id
                        if bWire.sourceIds.contains(node.id) {
                            bWire.invalidReason = "目标不能在已选来源中"
                        } else if bWire.sourceIds.contains(where: { CanvasTopologyHelper.wouldCreateCycle(source: $0, target: node.id, edges: doc.edges) }) {
                            bWire.invalidReason = "批量连线会产生循环依赖"
                        }
                        break
                    }
                }
            }
            batchWireDrag = bWire
            needsDisplay = true
            return
        }

        if var wire = wireDrag {
            wire.currentPoint = canvasPoint
            wire.hoveredTargetId = nil
            wire.invalidReason = nil
            if let doc = preview?.document {
                let rects = computeAbsoluteRects(nodes: doc.nodes)
                for node in doc.nodes.reversed() where node.isSupportedType {
                    guard let rect = rects[node.id] else { continue }
                    let targetPort = wire.startedFromInput ? outputPortPoint(for: rect) : inputPortPoint(for: rect)
                    let nearPort = distance(canvasPoint, targetPort) <= portHitRadius / max(0.45, zoomScale)
                    if rect.insetBy(dx: -8, dy: -4).contains(canvasPoint) || nearPort {
                        wire.hoveredTargetId = node.id
                        let srcId = wire.startedFromInput ? node.id : wire.anchorNodeId
                        let dstId = wire.startedFromInput ? wire.anchorNodeId : node.id
                        do {
                            try CanvasTopologyHelper.validateConnection(
                                source: srcId,
                                sourceHandle: "result",
                                target: dstId,
                                targetHandle: "input",
                                nodes: doc.nodes,
                                edges: doc.edges
                            )
                        } catch {
                            wire.invalidReason = error.localizedDescription
                        }
                        break
                    }
                }
            }
            wireDrag = wire
            needsDisplay = true
            return
        }

        if var resize = resizeDrag {
            let dx = canvasPoint.x - resize.startCanvas.x
            let dy = canvasPoint.y - resize.startCanvas.y
            let rawW = resize.axis == .bottomEdge ? resize.origWidth : max(220, resize.origWidth + dx)
            let rawH = resize.axis == .rightEdge ? resize.origHeight : max(130, resize.origHeight + dy)
            resize.currentWidth = snapToGrid ? (rawW / 20.0).rounded() * 20.0 : rawW
            resize.currentHeight = snapToGrid ? (rawH / 20.0).rounded() * 20.0 : rawH
            resizeDrag = resize
            needsDisplay = true
            return
        }

        if let activeDrag = drag {
            let dx = canvasPoint.x - activeDrag.startCanvas.x
            let dy = canvasPoint.y - activeDrag.startCanvas.y
            let nodes = preview?.document.nodes ?? []
            var nextPositions: [String: WorkflowPosition] = [:]
            for (id, orig) in activeDrag.originals {
                guard let node = nodes.first(where: { $0.id == id }) else { continue }
                let raw = WorkflowPosition(x: orig.x + dx, y: orig.y + dy)
                let parent = node.parentId.flatMap { id in nodes.first { $0.id == id } }
                nextPositions[id] = CanvasTopologyHelper.constrainToParent(
                    CanvasTopologyHelper.snap(raw, enabled: snapToGrid), node: node, parent: parent
                )
            }
            drag?.current = nextPositions
            updateAlignmentGuides(draggedIds: Set(activeDrag.originals.keys))
            updateDropTargetGroup(draggedIds: Set(activeDrag.originals.keys))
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
        if let mDrag = mediaItemDrag {
            mediaItemDrag = nil
            if mDrag.isActive {
                let dropPos = WorkflowPosition(x: Double(mDrag.currentCanvas.x - 140), y: Double(mDrag.currentCanvas.y - 100))
                onDropMediaItem?(mDrag.payload, dropPos, mDrag.hoveredNodeId, mDrag.hoveredReorderIndex, mDrag.hoveredReorderSlotId)
            }
            needsDisplay = true
            return
        }

        if !edgeCutTrail.isEmpty {
            edgeCutTrail = []
            edgeCutRemovedIds = []
            needsDisplay = true
            return
        }

        if let wire = wireDrag {
            if let hoveredId = wire.hoveredTargetId, wire.invalidReason == nil {
                if wire.startedFromInput {
                    onConnect?(hoveredId, wire.anchorNodeId)
                } else {
                    onConnect?(wire.anchorNodeId, hoveredId)
                }
            } else if wire.hoveredTargetId == nil && distance(wire.startPoint, wire.currentPoint) > 28 {
                if wire.startedFromInput {
                    let dropPos = WorkflowPosition(x: Double(wire.currentPoint.x - 280), y: Double(wire.currentPoint.y - 90))
                    onDropReverseWireOnBlank?(wire.anchorNodeId, dropPos)
                } else {
                    let dropPos = WorkflowPosition(x: Double(wire.currentPoint.x), y: Double(wire.currentPoint.y - 90))
                    onDropWireOnBlank?(wire.anchorNodeId, dropPos)
                }
            }
        }
        wireDrag = nil

        if let resize = resizeDrag {
            if abs(resize.currentWidth - resize.origWidth) > 1 || abs(resize.currentHeight - resize.origHeight) > 1 {
                onResizeNode?(resize.nodeId, Double(resize.currentWidth), Double(resize.currentHeight))
            }
        }
        resizeDrag = nil

        if let bWire = batchWireDrag {
            if let targetId = bWire.hoveredTargetId, bWire.invalidReason == nil {
                onConnectBatch?(bWire.sourceIds, targetId)
            } else if bWire.hoveredTargetId == nil && distance(bWire.startPoint, bWire.currentPoint) > 28 {
                let dropPos = WorkflowPosition(x: Double(bWire.currentPoint.x), y: Double(bWire.currentPoint.y - 90))
                onDropBatchWireOnBlank?(bWire.sourceIds, dropPos)
            }
        }
        batchWireDrag = nil

        if let activeDrag = drag {
            let moved = activeDrag.current.filter { id, pos in
                activeDrag.originals[id] != pos
            }
            if !moved.isEmpty {
                onMoveNodes?(moved)
            }
            if let targetGroup = dropTargetGroupId {
                let eligible = Set(activeDrag.originals.keys)
                if !eligible.isEmpty {
                    onAssignNodesToGroup?(eligible, targetGroup)
                }
            }
        }
        drag = nil
        dropTargetGroupId = nil
        marquee = nil
        lastPanLocation = nil
        alignmentGuides = []
        NSCursor.arrow.set()
        needsDisplay = true
    }

    private func updateDropTargetGroup(draggedIds: Set<String>) {
        guard let nodes = preview?.document.nodes, !draggedIds.isEmpty else {
            dropTargetGroupId = nil
            return
        }
        let draggedNodes = nodes.filter { draggedIds.contains($0.id) && $0.normalizedType != "group" }
        guard !draggedNodes.isEmpty else {
            dropTargetGroupId = nil
            return
        }
        let rects = computeAbsoluteRects(nodes: nodes)
        let groups = nodes.filter {
            $0.normalizedType == "group"
                && !draggedIds.contains($0.id)
                && $0.data["collapsed"]?.boolValue != true
                && canMove?($0.id) == true
        }
        var found: String?
        for group in groups.reversed() {
            guard let gRect = rects[group.id] else { continue }
            let anyInside = draggedNodes.contains { dn in
                guard dn.parentId != group.id, let r = rects[dn.id] else { return false }
                return gRect.contains(CGPoint(x: r.midX, y: r.midY))
            }
            if anyInside {
                found = group.id
                break
            }
        }
        dropTargetGroupId = found
    }

    private func multiSelectionBatchAnchor(nodes: [WorkflowNode], rects: [String: CGRect]) -> (sourceIds: Set<String>, bounds: CGRect, handlePoint: CGPoint)? {
        guard selectedNodeIds.count >= 2 else { return nil }
        let eligible = nodes.filter {
            selectedNodeIds.contains($0.id)
                && $0.normalizedType != "group"
                && $0.isSupportedType
                && canMove?($0.id) == true
        }
        guard eligible.count >= 2 else { return nil }
        var unionRect = CGRect.null
        for n in eligible {
            if let r = rects[n.id] { unionRect = unionRect.union(r) }
        }
        guard !unionRect.isNull else { return nil }
        let padded = unionRect.insetBy(dx: -12, dy: -12)
        return (Set(eligible.map(\.id)), padded, CGPoint(x: padded.maxX, y: padded.midY))
    }

    private func updateAlignmentGuides(draggedIds: Set<String>) {
        guard let nodes = preview?.document.nodes, !draggedIds.isEmpty else {
            alignmentGuides = []
            return
        }
        let rects = computeAbsoluteRects(nodes: nodes)
        let threshold: CGFloat = 6.0
        var guides: [AlignmentGuide] = []

        let draggedRects = draggedIds.compactMap { rects[$0] }
        let otherRects = nodes.filter { !draggedIds.contains($0.id) && $0.normalizedType != "group" }.compactMap { rects[$0.id] }
        guard let primary = draggedRects.first else {
            alignmentGuides = []
            return
        }

        for other in otherRects {
            // Vertical alignment (X edges & center)
            let xCandidates: [(CGFloat, CGFloat)] = [
                (primary.minX, other.minX),
                (primary.midX, other.midX),
                (primary.maxX, other.maxX),
            ]
            for (px, ox) in xCandidates where abs(px - ox) <= threshold {
                guides.append(AlignmentGuide(
                    isVertical: true,
                    coordinate: ox,
                    start: min(primary.minY, other.minY) - 24,
                    end: max(primary.maxY, other.maxY) + 24
                ))
            }
            // Horizontal alignment (Y edges & center)
            let yCandidates: [(CGFloat, CGFloat)] = [
                (primary.minY, other.minY),
                (primary.midY, other.midY),
                (primary.maxY, other.maxY),
            ]
            for (py, oy) in yCandidates where abs(py - oy) <= threshold {
                guides.append(AlignmentGuide(
                    isVertical: false,
                    coordinate: oy,
                    start: min(primary.minX, other.minX) - 24,
                    end: max(primary.maxX, other.maxX) + 24
                ))
            }
        }
        alignmentGuides = Array(guides.prefix(6))
    }

    // MARK: - Native Right-Click Context Menu

    override func menu(for event: NSEvent) -> NSMenu? {
        let local = convert(event.locationInWindow, from: nil)
        let canvasPoint = toCanvasPoint(local)
        contextMenuCanvasPoint = canvasPoint
        contextMenuNodeId = nil
        contextMenuEdgeId = nil

        let menu = NSMenu()
        let nodes = preview?.document.nodes ?? []
        let rects = computeAbsoluteRects(nodes: nodes)

        // 1. Node context menu
        if let node = hitTestNode(at: canvasPoint, nodes: nodes, rects: rects) {
            contextMenuNodeId = node.id
            if !selectedNodeIds.contains(node.id) {
                selectedNodeIds = [node.id]
                selectedEdgeId = nil
                onSelectEdge?(nil)
                onSelectNodes?([node.id])
                needsDisplay = true
            }
            if node.normalizedType != "group" {
                menu.addItem(makeMenuItem("打开大图 / 全屏工作区", action: #selector(ctxOpenFullscreenWorkspace)))
                menu.addItem(makeMenuItem("运行至此节点", action: #selector(ctxRunToNode)))
            }
            if node.normalizedType == "ai" {
                menu.addItem(makeMenuItem("编辑提示词…", action: #selector(ctxEditPrompt)))
            }
            if nodeResults[node.id] != nil {
                menu.addItem(makeMenuItem("查看结果与对比…", action: #selector(ctxOpenResults)))
            }
            menu.addItem(.separator())
            menu.addItem(makeMenuItem("重命名…", action: #selector(ctxRenameNode)))
            menu.addItem(makeMenuItem("复制节点", action: #selector(ctxCopy)))
            let locked = node.data["locked"]?.boolValue == true
            menu.addItem(makeMenuItem(locked ? "解锁节点" : "锁定节点", action: #selector(ctxToggleLock)))
            if node.normalizedType == "group" {
                if node.data["collapsed"]?.boolValue != true {
                    menu.addItem(makeMenuItem("贴合组内尺寸", action: #selector(ctxFitGroup)))
                }
                menu.addItem(makeMenuItem("解组", action: #selector(ctxUngroup)))
            } else {
                if node.parentId != nil {
                    menu.addItem(makeMenuItem("从节点组释放", action: #selector(ctxReleaseFromGroup)))
                }
                menu.addItem(makeMenuItem("分组所选节点 (⌥G)", action: #selector(ctxGroup)))
            }
            menu.addItem(.separator())
            menu.addItem(makeMenuItem("删除", action: #selector(ctxDelete)))
            return menu
        }

        // 2. Edge context menu
        if let edge = hitTestEdge(at: canvasPoint, rects: rects) {
            contextMenuEdgeId = edge.id
            selectedNodeIds = []
            selectedEdgeId = edge.id
            onSelectNodes?([])
            onSelectEdge?(edge.id)
            needsDisplay = true
            menu.addItem(makeMenuItem("断开连线", action: #selector(ctxDisconnectEdge)))
            return menu
        }

        // 3. Empty canvas context menu (true 2-node SueLr Studio catalog!)
        menu.addItem(makeMenuItem("在此处添加 AI 节点", action: #selector(ctxAddAI)))
        menu.addItem(makeMenuItem("在此处添加 IO 节点", action: #selector(ctxAddIO)))
        menu.addItem(makeMenuItem("在此处新建节点组", action: #selector(ctxAddGroup)))
        menu.addItem(.separator())
        menu.addItem(makeMenuItem("粘贴节点", action: #selector(ctxPaste)))
        menu.addItem(.separator())
        menu.addItem(makeMenuItem("适配画布 (⌘0)", action: #selector(ctxFitCanvas)))
        menu.addItem(makeMenuItem("重置缩放 100%", action: #selector(ctxResetZoom)))
        let snapItem = makeMenuItem("网格吸附", action: #selector(ctxToggleSnap))
        snapItem.state = snapToGrid ? .on : .off
        menu.addItem(snapItem)

        return menu
    }

    private func makeMenuItem(_ title: String, action: Selector) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
        item.target = self
        return item
    }

    private var ctxPosition: WorkflowPosition {
        WorkflowPosition(x: Double(contextMenuCanvasPoint.x), y: Double(contextMenuCanvasPoint.y))
    }

    @objc private func ctxAddAI() { onAddNodeAt?("ai", ctxPosition, nil, nil, nil) }
    @objc private func ctxAddIO() { onAddNodeAt?("io", ctxPosition, nil, nil, nil) }
    @objc private func ctxAddGroup() { onAddNodeAt?("group", ctxPosition, nil, nil, nil) }
    @objc private func ctxPaste() { onPasteSelection?() }
    @objc private func ctxCopy() { onCopySelection?() }
    @objc private func ctxDelete() { onDeleteSelection?() }
    @objc private func ctxGroup() { onGroupSelection?() }
    @objc private func ctxUngroup() { onUngroupSelected?() }
    @objc private func ctxFitGroup() { if let id = contextMenuNodeId { onFitGroupToContent?(id) } }
    @objc private func ctxReleaseFromGroup() {
        if !selectedNodeIds.isEmpty {
            onReleaseNodesFromGroup?(selectedNodeIds)
        } else if let id = contextMenuNodeId {
            onReleaseNodesFromGroup?([id])
        }
    }
    @objc private func ctxToggleLock() { onToggleLockSelection?() }
    @objc private func ctxToggleSnap() { onToggleSnapToGrid?() }
    @objc private func ctxFitCanvas() { executeViewportCommand(.fitToContent) }
    @objc private func ctxResetZoom() { executeViewportCommand(.resetZoom) }
    @objc private func ctxRunToNode() { if let id = contextMenuNodeId { onRunToNode?(id) } }
    @objc private func ctxOpenFullscreenWorkspace() { if let id = contextMenuNodeId { onDoubleClickNode?(id) } }
    @objc private func ctxEditPrompt() { if let id = contextMenuNodeId { onEditPrompt?(id) } }
    @objc private func ctxRenameNode() { if let id = contextMenuNodeId { onRenameNode?(id) } }
    @objc private func ctxOpenResults() { if let id = contextMenuNodeId { onOpenNodeResults?(id) } }
    @objc private func ctxDisconnectEdge() { if let id = contextMenuEdgeId { onDisconnectEdge?(id) } }

    // MARK: - Coordinate Helpers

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
            let w: CGFloat
            let h: CGFloat
            if let resize = resizeDrag, resize.nodeId == node.id {
                w = resize.currentWidth
                h = resize.currentHeight
            } else if node.normalizedType == "group" && node.data["collapsed"]?.boolValue == true {
                w = max(220, min(node.width, 280))
                h = 46
            } else {
                w = node.width
                h = node.height
            }
            rects[node.id] = CGRect(x: origin.x, y: origin.y, width: w, height: h)
        }
        return rects
    }

    private func hiddenByCollapsedGroup(nodes: [WorkflowNode]) -> Set<String> {
        let collapsedGroupIds = Set(nodes.filter { $0.normalizedType == "group" && $0.data["collapsed"]?.boolValue == true }.map(\.id))
        guard !collapsedGroupIds.isEmpty else { return [] }
        let byId = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        var hidden = Set<String>()
        for node in nodes {
            var cur = node.parentId
            var depth = 0
            while let pid = cur, depth < 16 {
                if collapsedGroupIds.contains(pid) {
                    hidden.insert(node.id)
                    break
                }
                cur = byId[pid]?.parentId
                depth += 1
            }
        }
        return hidden
    }

    // MARK: - Drawing

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let palette = StudioPalette(isDark: isDark)

        palette.canvasBackgroundNS.setFill()
        ctx.fill(bounds)

        let rects = computeAbsoluteRects(nodes: preview?.document.nodes ?? [])
        fitDocumentIfNeeded(rects)
        drawGrid(in: ctx, palette: palette)

        guard let preview else {
            reportSelectedNodeAnchor(rects: [:])
            drawEmptyPlaceholder(
                title: "SueLr Studio 工作流画布",
                subtitle: "双击空白画布添加节点，或点击左上角工作流库打开已有项目",
                palette: palette
            )
            return
        }

        if preview.document.nodes.isEmpty {
            drawEmptyPlaceholder(
                title: "双击画布空白处添加节点",
                subtitle: "或点击左侧 + 按钮创建 AI / IO 节点，拖拽右侧端口连线",
                palette: palette
            )
        }

        versionPillRects.removeAll(keepingCapacity: true)
        subsetCheckRects.removeAll(keepingCapacity: true)
        mediaItemHitRects.removeAll(keepingCapacity: true)
        reportSelectedNodeAnchor(rects: rects)

        ctx.saveGState()
        ctx.translateBy(x: panOffset.x, y: panOffset.y)
        ctx.scaleBy(x: zoomScale, y: zoomScale)

        let hiddenIds = hiddenByCollapsedGroup(nodes: preview.document.nodes)

        // 1. Groups
        for node in preview.document.nodes where node.normalizedType == "group" && !hiddenIds.contains(node.id) {
            if let rect = rects[node.id] {
                let childCount = preview.document.nodes.filter { $0.parentId == node.id }.count
                drawGroup(node: node, rect: rect, childCount: childCount, isSelected: selectedNodeIds.contains(node.id), palette: palette)
            }
        }

        // 2. Alignment snap guides while dragging
        if !alignmentGuides.isEmpty {
            drawAlignmentGuides(palette: palette)
        }

        // 3. Edges
        let nodesById = Dictionary(uniqueKeysWithValues: preview.document.nodes.map { ($0.id, $0) })
        for edge in preview.document.edges where !hiddenIds.contains(edge.source) && !hiddenIds.contains(edge.target) {
            if let srcRect = rects[edge.source], let dstRect = rects[edge.target] {
                let isSelected = edge.id == selectedEdgeId
                let srcColor = nodesById[edge.source].map { StudioPalette.modalityNSColor(for: $0) }
                drawEdge(
                    from: outputPortPoint(for: srcRect),
                    to: inputPortPoint(for: dstRect),
                    isSelected: isSelected,
                    isPreview: false,
                    overrideColor: isSelected ? palette.accentNS : srcColor?.withAlphaComponent(isDark ? 0.68 : 0.72),
                    palette: palette
                )
            }
        }

        // 4. Node cards
        for node in preview.document.nodes where node.normalizedType != "group" && !hiddenIds.contains(node.id) {
            if let rect = rects[node.id] {
                let isHoveredTarget = wireDrag?.hoveredTargetId == node.id
                let isInvalidTarget = isHoveredTarget && wireDrag?.invalidReason != nil
                drawNodeCard(
                    node: node,
                    rect: rect,
                    isSelected: selectedNodeIds.contains(node.id),
                    isValidConnectionTarget: isHoveredTarget && !isInvalidTarget,
                    isInvalidConnectionTarget: isInvalidTarget,
                    runState: nodeStates[node.id],
                    resultPreview: nodeResults[node.id],
                    palette: palette
                )
            }
        }

        // 5. Live wire drag preview + validation pill (supports forward output->input AND reverse input->output!)
        if let wire = wireDrag {
            let endPoint: CGPoint
            if let targetId = wire.hoveredTargetId, let targetRect = rects[targetId] {
                endPoint = wire.startedFromInput ? outputPortPoint(for: targetRect) : inputPortPoint(for: targetRect)
            } else {
                endPoint = wire.currentPoint
            }
            let wireColor: NSColor
            if wire.invalidReason != nil {
                wireColor = palette.dangerNS
            } else if wire.hoveredTargetId != nil {
                wireColor = palette.successNS
            } else {
                wireColor = palette.accentNS
            }
            let drawFrom = wire.startedFromInput ? endPoint : wire.startPoint
            let drawTo = wire.startedFromInput ? wire.startPoint : endPoint
            drawEdge(
                from: drawFrom,
                to: drawTo,
                isSelected: true,
                isPreview: true,
                overrideColor: wireColor,
                palette: palette
            )
            if let reason = wire.invalidReason {
                drawFloatingPill(
                    text: "✕ \(reason)",
                    at: CGPoint(x: endPoint.x + 12, y: endPoint.y - 28),
                    bgColor: palette.dangerNS,
                    textColor: .white
                )
            }
        }

        // 5a. Option+Drag edge-cutting knife trail
        if edgeCutTrail.count >= 2 {
            let trail = NSBezierPath()
            trail.move(to: edgeCutTrail[0])
            for pt in edgeCutTrail.dropFirst() {
                trail.line(to: pt)
            }
            palette.dangerNS.withAlphaComponent(0.92).setStroke()
            trail.lineWidth = 2.4 / max(0.5, zoomScale)
            trail.lineCapStyle = .round
            trail.lineJoinStyle = .round
            trail.setLineDash([6, 4], count: 2, phase: 0)
            trail.stroke()
        }

        // 5aa. Finder file-drop OR Bottom-Panel media-drag target highlight
        if let dropPt = fileDropCanvasPoint {
            if let targetId = fileDropTargetNodeId, let r = rects[targetId] {
                let targetNode = preview.document.nodes.first(where: { $0.id == targetId })
                let p = NSBezierPath(roundedRect: r.insetBy(dx: -4, dy: -4), xRadius: 18, yRadius: 18)
                palette.accentNS.withAlphaComponent(0.14).setFill()
                p.fill()
                palette.accentNS.setStroke()
                p.lineWidth = 2.4
                p.stroke()
                let hint: String = if fileDropIsMediaPayload {
                    targetNode?.normalizedType == "ai" ? "松手新建上游 IO 并连入此 AI 节点" : "松手移入此 IO 节点"
                } else {
                    "松手导入到此节点"
                }
                drawFloatingPill(text: hint, at: CGPoint(x: r.minX + 10, y: r.minY - 26), bgColor: palette.accentNS, textColor: .white)
            } else {
                drawFloatingPill(
                    text: fileDropIsMediaPayload ? "松手在此处新建独立 IO 节点" : "松手在此处新建 IO 素材节点",
                    at: CGPoint(x: dropPt.x + 12, y: dropPt.y - 16),
                    bgColor: palette.accentNS,
                    textColor: .white
                )
            }
        }

        // 5ab. Live Node-Body Media Item Drag Ghost & Target Highlight
        if let mDrag = mediaItemDrag, mDrag.isActive {
            // Dim source cell so user clearly sees which slot was lifted
            let srcDim = NSBezierPath(roundedRect: mDrag.sourceRect, xRadius: 9, yRadius: 9)
            NSColor.black.withAlphaComponent(0.35).setFill()
            srcDim.fill()

            if let targetId = mDrag.hoveredNodeId, let r = rects[targetId] {
                let targetNode = preview.document.nodes.first(where: { $0.id == targetId })
                if targetId == mDrag.payload.sourceNodeId, let reorderRect = mDrag.hoveredReorderRect {
                    let rp = NSBezierPath(roundedRect: reorderRect.insetBy(dx: -2, dy: -2), xRadius: 10, yRadius: 10)
                    palette.accentNS.withAlphaComponent(0.22).setFill()
                    rp.fill()
                    palette.accentNS.setStroke()
                    rp.lineWidth = 2.6
                    rp.stroke()
                } else {
                    let p = NSBezierPath(roundedRect: r.insetBy(dx: -4, dy: -4), xRadius: 18, yRadius: 18)
                    palette.accentNS.withAlphaComponent(0.14).setFill()
                    p.fill()
                    palette.accentNS.setStroke()
                    p.lineWidth = 2.2
                    p.stroke()
                }
                let actionHint: String = {
                    if targetId == mDrag.payload.sourceNodeId {
                        if let toIdx = mDrag.hoveredReorderIndex, let fromIdx = mDrag.payload.attachmentIndex, toIdx != fromIdx {
                            return "松手调换到 #\(toIdx + 1)"
                        }
                        if let toSlot = mDrag.hoveredReorderSlotId, let fromSlot = mDrag.payload.slotId, toSlot != fromSlot {
                            return "松手调换顺序"
                        }
                        return "拖到同节点其他素材排序，或拖出新建 IO / 移入其他节点"
                    }
                    if targetNode?.normalizedType == "ai" {
                        return "松手新建上游 IO 并连入「\(targetNode?.label ?? "AI")」"
                    }
                    return mDrag.payload.isOwnAttachment ? "松手移入「\(targetNode?.label ?? "IO")」" : "松手复制到「\(targetNode?.label ?? "IO")」"
                }()
                drawFloatingPill(text: actionHint, at: CGPoint(x: r.minX + 8, y: r.minY - 26), bgColor: palette.accentNS, textColor: .white)
            } else {
                drawFloatingPill(
                    text: mDrag.payload.isOwnAttachment ? "松手移出并新建 IO 节点" : "松手复制并新建 IO 节点",
                    at: CGPoint(x: mDrag.currentCanvas.x + 14, y: mDrag.currentCanvas.y - 26),
                    bgColor: palette.accentNS,
                    textColor: .white
                )
            }

            // Floating ghost thumbnail card under cursor
            let ghostRect = CGRect(x: mDrag.currentCanvas.x - 42, y: mDrag.currentCanvas.y - 30, width: 84, height: 60)
            let ghostPath = NSBezierPath(roundedRect: ghostRect, xRadius: 10, yRadius: 10)
            palette.nodeCardBgNS.withAlphaComponent(0.94).setFill()
            ghostPath.fill()
            if let img = mDrag.previewImage {
                drawRoundedImage(img, in: ghostRect.insetBy(dx: 3, dy: 3), cornerRadius: 8, palette: palette, aspectFit: false)
            } else {
                let para = NSMutableParagraphStyle()
                para.alignment = .center
                para.lineBreakMode = .byTruncatingTail
                let iconPrefix = mDrag.payload.kind == .video ? "🎬 " : (mDrag.payload.kind == .audio ? "🎵 " : "📝 ")
                ((iconPrefix + mDrag.payload.displayName) as NSString).draw(
                    in: ghostRect.insetBy(dx: 6, dy: 20),
                    withAttributes: [.font: NSFont.systemFont(ofSize: 10, weight: .semibold), .foregroundColor: palette.nodeInkNS, .paragraphStyle: para]
                )
            }
            palette.accentNS.setStroke()
            ghostPath.lineWidth = 1.8
            ghostPath.stroke()
        }

        // 5b. Multi-selection bounding box & batch output handle
        if let batchInfo = multiSelectionBatchAnchor(nodes: preview.document.nodes, rects: rects), drag == nil {
            let boxPath = NSBezierPath(roundedRect: batchInfo.bounds, xRadius: 16, yRadius: 16)
            palette.accentNS.withAlphaComponent(0.05).setFill()
            boxPath.fill()
            palette.accentNS.withAlphaComponent(0.65).setStroke()
            boxPath.lineWidth = 1.4 / max(0.6, zoomScale)
            boxPath.setLineDash([6, 4], count: 2, phase: 0)
            boxPath.stroke()

            let hp = batchInfo.handlePoint
            let hr: CGFloat = 9.0
            let hRect = CGRect(x: hp.x - hr, y: hp.y - hr, width: hr * 2, height: hr * 2)
            palette.accentNS.setFill()
            NSBezierPath(ovalIn: hRect).fill()
            palette.handleRingNS.setStroke()
            let hPath = NSBezierPath(ovalIn: hRect)
            hPath.lineWidth = 2.0
            hPath.stroke()

            let plusAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 11, weight: .bold),
                .foregroundColor: NSColor.white,
            ]
            let pSize = ("+" as NSString).size(withAttributes: plusAttrs)
            ("+" as NSString).draw(at: CGPoint(x: hp.x - pSize.width / 2, y: hp.y - pSize.height / 2 - 0.5), withAttributes: plusAttrs)
        }

        // 5c. Live batch wire drag preview
        if let bWire = batchWireDrag {
            let endPoint: CGPoint
            if let targetId = bWire.hoveredTargetId, let targetRect = rects[targetId] {
                endPoint = inputPortPoint(for: targetRect)
            } else {
                endPoint = bWire.currentPoint
            }
            let wireColor = bWire.invalidReason != nil ? palette.dangerNS : (bWire.hoveredTargetId != nil ? palette.successNS : palette.accentNS)
            drawEdge(from: bWire.startPoint, to: endPoint, isSelected: true, isPreview: true, overrideColor: wireColor, palette: palette)
            if let reason = bWire.invalidReason {
                drawFloatingPill(text: "✕ \(reason)", at: CGPoint(x: endPoint.x + 12, y: endPoint.y - 28), bgColor: palette.dangerNS, textColor: .white)
            } else {
                drawFloatingPill(text: "批量连接 \(bWire.sourceIds.count) 个节点", at: CGPoint(x: endPoint.x + 12, y: endPoint.y - 28), bgColor: wireColor, textColor: .white)
            }
        }

        // 6. Marquee box
        if let box = marquee {
            let r = box.rect
            palette.accentNS.withAlphaComponent(0.12).setFill()
            NSBezierPath(roundedRect: r, xRadius: 4, yRadius: 4).fill()
            palette.accentNS.withAlphaComponent(0.85).setStroke()
            let stroke = NSBezierPath(roundedRect: r, xRadius: 4, yRadius: 4)
            stroke.lineWidth = 1.2 / zoomScale
            stroke.stroke()
        }

        ctx.restoreGState()

        let visRect = CGRect(
            x: (0 - panOffset.x) / max(0.1, zoomScale),
            y: (0 - panOffset.y) / max(0.1, zoomScale),
            width: bounds.width / max(0.1, zoomScale),
            height: bounds.height / max(0.1, zoomScale)
        )
        if abs(visRect.minX - lastReportedViewportRect.minX) > 2
            || abs(visRect.minY - lastReportedViewportRect.minY) > 2
            || abs(visRect.width - lastReportedViewportRect.width) > 2
            || abs(visRect.height - lastReportedViewportRect.height) > 2 {
            lastReportedViewportRect = visRect
            DispatchQueue.main.async { [weak self] in
                self?.onViewportRectChange?(visRect)
            }
        }
    }

    private func miniMapFrame() -> CGRect {
        let w: CGFloat = 154
        let h: CGFloat = 104
        return CGRect(x: 74, y: max(80, bounds.height - h - 64), width: w, height: h)
    }

    private func miniMapWorldBounds(rects: [String: CGRect]) -> CGRect {
        let content = rects.values.reduce(CGRect.null) { $0.union($1) }
        guard !content.isNull else { return CGRect(x: 0, y: 0, width: 1000, height: 600) }
        return content.insetBy(dx: -180, dy: -140)
    }

    private func panViewportFromMiniMap(localPoint: CGPoint, mapRect: CGRect, rects: [String: CGRect]) {
        fitOnLayout = false
        let world = miniMapWorldBounds(rects: rects)
        let inner = mapRect.insetBy(dx: 8, dy: 8)
        let scale = min(inner.width / max(1, world.width), inner.height / max(1, world.height))
        let offsetX = inner.midX - world.midX * scale
        let offsetY = inner.midY - world.midY * scale
        let canvasX = (localPoint.x - offsetX) / max(0.0001, scale)
        let canvasY = (localPoint.y - offsetY) / max(0.0001, scale)
        panOffset = CGPoint(x: bounds.midX - canvasX * zoomScale, y: bounds.midY - canvasY * zoomScale)
        needsDisplay = true
    }

    private func drawMiniMap(nodes: [WorkflowNode], rects: [String: CGRect], palette: StudioPalette) {
        let mapRect = miniMapFrame()
        let bgPath = NSBezierPath(roundedRect: mapRect, xRadius: 12, yRadius: 12)
        (isDark ? NSColor(srgbRed: 0.12, green: 0.13, blue: 0.16, alpha: 0.92) : NSColor(white: 1.0, alpha: 0.92)).setFill()
        bgPath.fill()
        palette.nodeBorderStrongNS.setStroke()
        bgPath.lineWidth = 1.0
        bgPath.stroke()

        let world = miniMapWorldBounds(rects: rects)
        let inner = mapRect.insetBy(dx: 8, dy: 8)
        let scale = min(inner.width / max(1, world.width), inner.height / max(1, world.height))
        let offsetX = inner.midX - world.midX * scale
        let offsetY = inner.midY - world.midY * scale

        for node in nodes {
            guard let r = rects[node.id] else { continue }
            let mr = CGRect(
                x: r.minX * scale + offsetX,
                y: r.minY * scale + offsetY,
                width: max(4, r.width * scale),
                height: max(3, r.height * scale)
            )
            let col = StudioPalette.modalityNSColor(for: node)
            (node.normalizedType == "group" ? col.withAlphaComponent(0.25) : col.withAlphaComponent(selectedNodeIds.contains(node.id) ? 1.0 : 0.72)).setFill()
            NSBezierPath(roundedRect: mr, xRadius: 2, yRadius: 2).fill()
        }

        // Live viewport indicator box
        let visMinX = (0 - panOffset.x) / zoomScale
        let visMinY = (0 - panOffset.y) / zoomScale
        let visW = bounds.width / zoomScale
        let visH = bounds.height / zoomScale
        let vpRect = CGRect(
            x: visMinX * scale + offsetX,
            y: visMinY * scale + offsetY,
            width: visW * scale,
            height: visH * scale
        ).intersection(inner)
        if !vpRect.isNull && !vpRect.isEmpty {
            palette.accentNS.withAlphaComponent(0.14).setFill()
            NSBezierPath(roundedRect: vpRect, xRadius: 3, yRadius: 3).fill()
            palette.accentNS.withAlphaComponent(0.85).setStroke()
            let vpStroke = NSBezierPath(roundedRect: vpRect, xRadius: 3, yRadius: 3)
            vpStroke.lineWidth = 1.2
            vpStroke.stroke()
        }
    }

    private func drawGrid(in ctx: CGContext, palette: StudioPalette) {
        let spacing = max(14.0, 22.0 * zoomScale)
        palette.gridDotNS.setFill()

        let startX = panOffset.x.truncatingRemainder(dividingBy: spacing)
        let startY = panOffset.y.truncatingRemainder(dividingBy: spacing)
        let dotRadius: CGFloat = zoomScale >= 0.7 ? 1.0 : 0.8
        var x = startX
        while x < bounds.width {
            var y = startY
            while y < bounds.height {
                ctx.fillEllipse(in: CGRect(x: x - dotRadius, y: y - dotRadius, width: dotRadius * 2, height: dotRadius * 2))
                y += spacing
            }
            x += spacing
        }
    }

    private func drawAlignmentGuides(palette: StudioPalette) {
        palette.accentNS.withAlphaComponent(0.75).setStroke()
        for guide in alignmentGuides {
            let path = NSBezierPath()
            if guide.isVertical {
                path.move(to: CGPoint(x: guide.coordinate, y: guide.start))
                path.line(to: CGPoint(x: guide.coordinate, y: guide.end))
            } else {
                path.move(to: CGPoint(x: guide.start, y: guide.coordinate))
                path.line(to: CGPoint(x: guide.end, y: guide.coordinate))
            }
            path.lineWidth = 1.0 / max(0.5, zoomScale)
            path.setLineDash([4, 3], count: 2, phase: 0)
            path.stroke()
        }
    }

    private func drawEmptyPlaceholder(title: String, subtitle: String, palette: StudioPalette) {
        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 16, weight: .semibold),
            .foregroundColor: palette.nodeInkNS,
        ]
        let subAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 12.5, weight: .regular),
            .foregroundColor: palette.nodeFaintNS,
        ]
        let tSize = (title as NSString).size(withAttributes: titleAttrs)
        let sSize = (subtitle as NSString).size(withAttributes: subAttrs)
        let cy = bounds.midY - (tSize.height + sSize.height + 8) / 2
        let centerX = bounds.midX - trailingOverlayWidth / 2
        (title as NSString).draw(at: CGPoint(x: centerX - tSize.width / 2, y: cy), withAttributes: titleAttrs)
        (subtitle as NSString).draw(at: CGPoint(x: centerX - sSize.width / 2, y: cy + tSize.height + 8), withAttributes: subAttrs)
    }

    private func drawGroup(node: WorkflowNode, rect: CGRect, childCount: Int, isSelected: Bool, palette: StudioPalette) {
        let collapsed = node.data["collapsed"]?.boolValue == true
        let markerColor = StudioPalette.groupMarkerNSColor(for: node.data["groupColor"]?.stringValue)
        let path = NSBezierPath(roundedRect: rect, xRadius: collapsed ? 14 : 20, yRadius: collapsed ? 14 : 20)
        let fill = markerColor?.withAlphaComponent(isDark ? 0.16 : 0.12) ?? palette.groupFillNS
        fill.setFill()
        path.fill()

        let isDropTarget = dropTargetGroupId == node.id
        let stroke = isDropTarget ? palette.accentNS : (isSelected ? palette.accentNS : (markerColor?.withAlphaComponent(0.55) ?? palette.groupBorderNS))
        stroke.setStroke()
        path.lineWidth = (isDropTarget || isSelected) ? 2.4 : 1.2
        if !isSelected && !collapsed && !isDropTarget {
            path.setLineDash([6, 4], count: 2, phase: 0)
        }
        path.stroke()
        if isDropTarget {
            drawFloatingPill(text: "松手加入此组", at: CGPoint(x: rect.maxX - 96, y: rect.minY + 8), bgColor: palette.accentNS, textColor: .white)
        }

        let locked = node.data["locked"]?.boolValue == true
        let title = (locked ? "🔒 " : "") + (collapsed ? "▸ " : "") + node.label + (collapsed ? "（\(childCount) 节点）" : "")
        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 12.5, weight: .semibold),
            .foregroundColor: palette.nodeInkNS,
        ]
        (title as NSString).draw(at: CGPoint(x: rect.minX + 14, y: rect.minY + (collapsed ? 14 : 10)), withAttributes: titleAttrs)
    }

    private func drawEdge(
        from start: CGPoint,
        to end: CGPoint,
        isSelected: Bool,
        isPreview: Bool,
        overrideColor: NSColor?,
        palette: StudioPalette
    ) {
        let path = NSBezierPath()
        path.move(to: start)
        if edgeStyle == .smoothstep && !isPreview {
            let midX = (start.x + end.x) * 0.5
            let dx = end.x - start.x
            let dy = end.y - start.y
            let r = min(14.0, abs(dy) * 0.45, max(0, abs(dx) * 0.25))
            if abs(dy) < 2 || dx < 24 {
                let deltaX = max(56, abs(dx) * 0.45)
                path.curve(
                    to: end,
                    controlPoint1: CGPoint(x: start.x + deltaX, y: start.y),
                    controlPoint2: CGPoint(x: end.x - deltaX, y: end.y)
                )
            } else {
                let dirY: CGFloat = dy > 0 ? 1 : -1
                path.line(to: CGPoint(x: midX - r, y: start.y))
                path.curve(
                    to: CGPoint(x: midX, y: start.y + dirY * r),
                    controlPoint1: CGPoint(x: midX, y: start.y),
                    controlPoint2: CGPoint(x: midX, y: start.y)
                )
                path.line(to: CGPoint(x: midX, y: end.y - dirY * r))
                path.curve(
                    to: CGPoint(x: midX + r, y: end.y),
                    controlPoint1: CGPoint(x: midX, y: end.y),
                    controlPoint2: CGPoint(x: midX, y: end.y)
                )
                path.line(to: end)
            }
        } else {
            let deltaX = max(56, abs(end.x - start.x) * 0.45)
            path.curve(
                to: end,
                controlPoint1: CGPoint(x: start.x + deltaX, y: start.y),
                controlPoint2: CGPoint(x: end.x - deltaX, y: end.y)
            )
        }
        if isPreview {
            path.setLineDash([6, 4], count: 2, phase: 0)
        }
        let color = overrideColor ?? (isSelected ? palette.accentNS : palette.nodeBorderStrongNS)
        color.setStroke()
        path.lineWidth = isSelected ? 2.8 : 2.0
        path.lineCapStyle = .round
        path.stroke()
    }

    private func drawNodeCard(
        node: WorkflowNode,
        rect: CGRect,
        isSelected: Bool,
        isValidConnectionTarget: Bool,
        isInvalidConnectionTarget: Bool,
        runState: String?,
        resultPreview: CanvasNodeResultPreview?,
        palette: StudioPalette
    ) {
        let modalityColor = StudioPalette.modalityNSColor(for: node)
        let isHovered = hoveredNodeId == node.id
        let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)

        // Soft matte elevation shadow (Electron card shadow DNA + subtle hover lift)
        if let ctx = NSGraphicsContext.current?.cgContext {
            ctx.saveGState()
            let shadow = NSShadow()
            shadow.shadowOffset = NSSize(width: 0, height: isSelected ? -6 : (isHovered ? -5 : -3))
            shadow.shadowBlurRadius = isSelected ? 20 : (isHovered ? 16 : 11)
            shadow.shadowColor = isDark
                ? NSColor.black.withAlphaComponent(isSelected ? 0.56 : (isHovered ? 0.44 : 0.32))
                : NSColor(srgbRed: 0.06, green: 0.09, blue: 0.16, alpha: isSelected ? 0.16 : (isHovered ? 0.12 : 0.08))
            shadow.set()
            palette.nodeCardBgNS.setFill()
            path.fill()
            ctx.restoreGState()
        } else {
            palette.nodeCardBgNS.setFill()
            path.fill()
        }

        // Semantic state border
        let borderColor: NSColor
        let borderWidth: CGFloat
        if !node.isSupportedType || runState == "failed" || isInvalidConnectionTarget {
            borderColor = palette.dangerNS
            borderWidth = 2.2
        } else if runState == "running" {
            borderColor = palette.warningNS
            borderWidth = 2.2
        } else if isValidConnectionTarget || runState == "completed" {
            borderColor = palette.successNS
            borderWidth = isValidConnectionTarget ? 2.4 : 1.5
        } else if isSelected {
            borderColor = modalityColor
            borderWidth = 2.0
        } else if isHovered {
            borderColor = palette.nodeBorderStrongNS
            borderWidth = 1.2
        } else {
            borderColor = palette.nodeBorderNS
            borderWidth = 1.0
        }
        borderColor.setStroke()
        path.lineWidth = borderWidth
        path.stroke()

        // 32px Minimalist Integrated Identity Header (SF Symbol + Title + Right Faint Meta)
        let headerHeight: CGFloat = 32
        let symbolName = StudioPalette.modalitySymbol(for: node)
        if let symImg = NSImage(systemSymbolName: symbolName, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 12, weight: .semibold)) {
            let tinted = tintSymbolImage(symImg, color: modalityColor)
            let symSize = tinted.size
            let iconRect = CGRect(
                x: rect.minX + 10 + (16 - symSize.width) / 2,
                y: rect.minY + (headerHeight - symSize.height) / 2,
                width: symSize.width,
                height: symSize.height
            )
            tinted.draw(in: iconRect)
        } else {
            let dotRect = CGRect(x: rect.minX + 13, y: rect.minY + 12, width: 8, height: 8)
            modalityColor.setFill()
            NSBezierPath(ovalIn: dotRect).fill()
        }

        let disabled = node.data["disabled"]?.boolValue == true
        let cgCtx = NSGraphicsContext.current?.cgContext
        if disabled {
            cgCtx?.saveGState()
            cgCtx?.setAlpha(0.55)
        }
        defer {
            if disabled { cgCtx?.restoreGState() }
        }

        let locked = node.data["locked"]?.boolValue == true
        let statusPill = statusPillDescriptor(locked: locked, disabled: disabled, runState: runState, palette: palette)
        let hasUpstream = preview.map { node.hasUpstreamInput(in: $0.document) } ?? false
        let liveBundle = resultPreview?.liveBundle
        let metaText: String = {
            guard statusPill == nil else { return "" }
            if let bundle = liveBundle, !bundle.isEmpty, (bundle.isMixed || !bundle.videos.isEmpty || !bundle.audios.isEmpty || bundle.texts.count > 1 || bundle.hasUpstream) {
                return bundle.summaryBadge
            }
            return node.compactHeaderMetaBadge(hasUpstream: hasUpstream, outputCount: resultPreview?.activeItemCount ?? 0)
        }()
        let reservedRight: CGFloat = statusPill != nil ? 76 : (metaText.isEmpty ? 12 : 98)

        let titleParagraph = NSMutableParagraphStyle()
        titleParagraph.lineBreakMode = .byTruncatingTail
        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 12, weight: .medium),
            .foregroundColor: palette.nodeInkNS,
            .paragraphStyle: titleParagraph,
        ]
        (node.label as NSString).draw(
            in: CGRect(x: rect.minX + 30, y: rect.minY + 8.5, width: max(40, rect.width - 30 - reservedRight), height: 16),
            withAttributes: titleAttrs
        )

        if let pill = statusPill {
            drawCompactBadge(
                text: pill.text,
                rightEdge: rect.maxX - 10,
                y: rect.minY + 7,
                tint: pill.color
            )
        } else if !metaText.isEmpty {
            let metaPara = NSMutableParagraphStyle()
            metaPara.alignment = .right
            metaPara.lineBreakMode = .byTruncatingTail
            let metaAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 10.5, weight: .medium),
                .foregroundColor: metaText.hasPrefix("传 ") ? modalityColor : palette.nodeFaintNS,
                .paragraphStyle: metaPara,
            ]
            (metaText as NSString).draw(
                in: CGRect(x: rect.maxX - 96, y: rect.minY + 9.5, width: 85, height: 15),
                withAttributes: metaAttrs
            )
        }

        // Hairline header divider (70% opacity, matching node-v2.css)
        let divider = NSBezierPath()
        divider.move(to: CGPoint(x: rect.minX + 1, y: rect.minY + headerHeight))
        divider.line(to: CGPoint(x: rect.maxX - 1, y: rect.minY + headerHeight))
        palette.nodeBorderNS.withAlphaComponent(0.70).setStroke()
        divider.lineWidth = 0.8
        divider.stroke()

        // Art-First Full-Bleed Card Body (supports ALL modalities: single/multi images, video, audio, multiple texts & mixed multi-type!)
        let bodyRect = CGRect(
            x: rect.minX + 8,
            y: rect.minY + headerHeight + 8,
            width: max(40, rect.width - 16),
            height: max(40, rect.height - headerHeight - 16)
        )
        let attachments = node.attachments
        let resultImages = resultPreview?.latestImages ?? []
        let resultTexts = resultPreview?.texts ?? []
        let resultVideos = resultPreview?.videos ?? []
        let resultAudios = resultPreview?.audios ?? []

        // Determine if IO node holds mixed modalities or non-image media (video / audio / multi-text),
        // preserving each attachment's TRUE index inside `node.attachments` so drag-reorder always maps accurately!
        let indexedAttachments = attachments.enumerated().map { (idx: $0.offset, file: $0.element, kind: $0.element.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind($0.element.url)) }
        let imageAttachments = indexedAttachments.filter { $0.kind == .image }
        let videoAttachments = indexedAttachments.filter { $0.kind == .video }
        let audioAttachments = indexedAttachments.filter { $0.kind == .audio }
        let ownTrimmedText = node.ioText.trimmingCharacters(in: .whitespacesAndNewlines)

        let combinedImages: [NSImage?] = !imageAttachments.isEmpty
            ? imageAttachments.map { thumbnailCache[$0.file.url] }
            : resultImages.map { Optional($0) }
        let combinedTexts: [(text: String, slotId: String?)] = {
            if let bundle = liveBundle, !bundle.texts.isEmpty {
                return bundle.texts.map { ($0.value, $0.id) }
            }
            if !resultTexts.isEmpty {
                return resultTexts.map { ($0, nil) }
            }
            if node.normalizedType == "io" && !ownTrimmedText.isEmpty {
                return [(ownTrimmedText, nil)]
            }
            return []
        }()
        let combinedVideos: [(url: String, name: String, attIdx: Int?, slotId: String?)] = !videoAttachments.isEmpty
            ? videoAttachments.map { ($0.file.url, $0.file.name, $0.idx, nil) }
            : (liveBundle != nil && !(liveBundle?.videos.isEmpty ?? true)
                ? liveBundle!.videos.map { ($0.value, $0.displayName, nil, $0.id) }
                : resultVideos.map { ($0.url, $0.name, nil, nil) })
        let combinedAudios: [(url: String, name: String, attIdx: Int?, slotId: String?)] = !audioAttachments.isEmpty
            ? audioAttachments.map { ($0.file.url, $0.file.name, $0.idx, nil) }
            : (liveBundle != nil && !(liveBundle?.audios.isEmpty ?? true)
                ? liveBundle!.audios.map { ($0.value, $0.displayName, nil, $0.id) }
                : resultAudios.map { ($0.url, $0.name, nil, nil) })

        let imgMetaList: [(url: String, name: String, attIdx: Int?, slotId: String?)] = !imageAttachments.isEmpty
            ? imageAttachments.map { ($0.file.url, $0.file.name, $0.idx, nil) }
            : (liveBundle != nil && !(liveBundle?.images.isEmpty ?? true)
                ? liveBundle!.images.map { ($0.value, $0.displayName, nil, $0.id) }
                : (resultPreview?.imageURLs ?? []).enumerated().map { ($0.element, "\(node.label) #\($0.offset + 1)", nil, nil) })

        let activeModalityCount =
            (combinedImages.isEmpty ? 0 : 1)
            + (combinedTexts.isEmpty ? 0 : 1)
            + (combinedVideos.isEmpty ? 0 : 1)
            + (combinedAudios.isEmpty ? 0 : 1)

        if activeModalityCount > 1 {
            // Mixed multi-type card (e.g. downstream IO or mixed IO receiving images + texts + videos + audios simultaneously!)
            drawMixedModalityBody(
                images: combinedImages,
                imageMeta: imgMetaList,
                isOwnImageAttachments: !imageAttachments.isEmpty && !hasUpstream,
                texts: combinedTexts,
                videos: combinedVideos,
                audios: combinedAudios,
                isOwnVideoAttachments: !videoAttachments.isEmpty && !hasUpstream,
                isOwnAudioAttachments: !audioAttachments.isEmpty && !hasUpstream,
                in: bodyRect,
                palette: palette,
                node: node,
                modalityColor: modalityColor
            )
        } else if !combinedImages.isEmpty {
            let isOwnEditable = !imageAttachments.isEmpty && !hasUpstream

            if combinedImages.count == 1 {
                drawRoundedImage(combinedImages[0], in: bodyRect, cornerRadius: 11, palette: palette, aspectFit: true)
                if !imageAttachments.isEmpty {
                    drawIndexTag("#1", in: bodyRect)
                }
                if let meta = imgMetaList.first {
                    mediaItemHitRects.append((
                        rect: bodyRect,
                        payload: DraggedMediaItemPayload(
                            sourceNodeId: node.id,
                            isOwnAttachment: isOwnEditable,
                            attachmentIndex: meta.attIdx,
                            slotId: meta.slotId,
                            kind: .image,
                            urlOrText: meta.url,
                            displayName: meta.name
                        ),
                        previewImage: combinedImages[0]
                    ))
                }
            } else {
                let isSubsetSelectable = node.normalizedType == "ai" && imageAttachments.isEmpty && (resultPreview?.activeItemCount ?? 0) > 1
                drawImageGrid(
                    images: Array(combinedImages.prefix(4)),
                    imageMeta: Array(imgMetaList.prefix(4)),
                    isOwnEditable: isOwnEditable,
                    in: bodyRect,
                    palette: palette,
                    node: node,
                    isOutputSubsetSelectable: isSubsetSelectable,
                    totalOutputCount: max(combinedImages.count, resultPreview?.activeItemCount ?? combinedImages.count),
                    modalityColor: modalityColor
                )
            }
            if let res = resultPreview, res.versionCount >= 1 && imageAttachments.isEmpty {
                let vText = res.versionCount > 1 ? "v\(res.activeVersionIndex)/\(res.versionCount) ▾" : "v1"
                let vRect = drawInteractiveVersionPill(vText, in: bodyRect, clickable: res.versionCount > 1)
                if res.versionCount > 1 {
                    versionPillRects[node.id] = vRect
                }
            }
        } else if !combinedVideos.isEmpty {
            drawMediaListCard(
                nodeId: node.id,
                isOwnEditable: !videoAttachments.isEmpty && !hasUpstream,
                kind: .video,
                items: combinedVideos,
                in: bodyRect,
                palette: palette
            )
            if let res = resultPreview, res.versionCount > 1 {
                let vRect = drawInteractiveVersionPill("v\(res.activeVersionIndex)/\(res.versionCount) ▾", in: bodyRect, clickable: true)
                versionPillRects[node.id] = vRect
            }
        } else if !combinedAudios.isEmpty {
            drawMediaListCard(
                nodeId: node.id,
                isOwnEditable: !audioAttachments.isEmpty && !hasUpstream,
                kind: .audio,
                items: combinedAudios,
                in: bodyRect,
                palette: palette
            )
            if let res = resultPreview, res.versionCount > 1 {
                let vRect = drawInteractiveVersionPill("v\(res.activeVersionIndex)/\(res.versionCount) ▾", in: bodyRect, clickable: true)
                versionPillRects[node.id] = vRect
            }
        } else if node.normalizedType == "io" && combinedTexts.count > 1 {
            drawMultiTextBody(nodeId: node.id, texts: combinedTexts, in: bodyRect, palette: palette)
        } else {
            let hasInlineTextResult = (resultPreview?.latestText?.isEmpty == false) && bodyRect.height >= 48
            let textReserve: CGFloat = hasInlineTextResult ? min(96, bodyRect.height * 0.56) : 0
            let promptHeight = bodyRect.height - textReserve - (hasInlineTextResult ? 6 : 0)

            let snippet = node.data[node.promptField]?.stringValue ?? node.data["text"]?.stringValue ?? ""
            if !snippet.isEmpty && promptHeight >= 18 {
                let bodyParagraph = NSMutableParagraphStyle()
                bodyParagraph.lineBreakMode = .byTruncatingTail
                bodyParagraph.lineSpacing = 2.5
                let bodyAttrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: 12, weight: .regular),
                    .foregroundColor: palette.nodeMutedNS,
                    .paragraphStyle: bodyParagraph,
                ]
                (snippet as NSString).draw(
                    in: CGRect(x: bodyRect.minX + 4, y: bodyRect.minY + 2, width: bodyRect.width - 8, height: promptHeight),
                    withAttributes: bodyAttrs
                )
            } else if !hasInlineTextResult {
                let hintText: String = {
                    if node.normalizedType == "ai" {
                        return node.explicitAIMode == nil ? "选中后在底部选择节点类型" : "点击底部面板输入提示词"
                    }
                    return hasUpstream ? "运行后自动承接上游结果" : "输入文本或拖入图片 / 音视频"
                }()
                drawEmptyCardState(symbol: symbolName, hint: hintText, in: bodyRect, color: modalityColor, palette: palette)
            }

            if hasInlineTextResult, let res = resultPreview, let txt = res.latestText {
                let stripRect = CGRect(x: bodyRect.minX, y: bodyRect.maxY - textReserve, width: bodyRect.width, height: textReserve)
                let stripPath = NSBezierPath(roundedRect: stripRect, xRadius: 10, yRadius: 10)
                palette.nodeCardSoftNS.setFill()
                stripPath.fill()
                palette.nodeBorderNS.setStroke()
                stripPath.lineWidth = 0.8
                stripPath.stroke()
                let para = NSMutableParagraphStyle()
                para.lineBreakMode = .byTruncatingTail
                para.lineSpacing = 2
                let txtAttrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: 11),
                    .foregroundColor: palette.nodeInkNS,
                    .paragraphStyle: para,
                ]
                (txt as NSString).draw(
                    in: stripRect.insetBy(dx: 9, dy: 7),
                    withAttributes: txtAttrs
                )
                if res.versionCount > 1 {
                    let vRect = drawInteractiveVersionPill("v\(res.activeVersionIndex)/\(res.versionCount) ▾", in: stripRect, clickable: true)
                    versionPillRects[node.id] = vRect
                }
            }
        }

        // Subtle 4-corner resize dots on selected or hovered unlocked node (matching Electron NodeResizer!)
        if (isSelected || isHovered) && canMove?(node.id) == true {
            let dotSize: CGFloat = 6.5
            let corners = [
                CGPoint(x: rect.minX + 3, y: rect.minY + 3),
                CGPoint(x: rect.maxX - 3, y: rect.minY + 3),
                CGPoint(x: rect.minX + 3, y: rect.maxY - 3),
                CGPoint(x: rect.maxX - 3, y: rect.maxY - 3),
            ]
            for pt in corners {
                let cRect = CGRect(x: pt.x - dotSize / 2, y: pt.y - dotSize / 2, width: dotSize, height: dotSize)
                let circle = NSBezierPath(ovalIn: cRect)
                palette.nodeCardBgNS.setFill()
                circle.fill()
                (isSelected ? modalityColor : palette.nodeBorderStrongNS).setStroke()
                circle.lineWidth = 1.4
                circle.stroke()
            }
        }

        // Input & Output Ports with Hover Highlight (highlights input on forward drag, output on reverse drag!)
        if node.isSupportedType {
            let reverseDrag = wireDrag?.startedFromInput == true
            drawPort(
                center: inputPortPoint(for: rect),
                nodeId: node.id,
                isOutput: false,
                isValidTarget: !reverseDrag && isValidConnectionTarget,
                isInvalidTarget: !reverseDrag && isInvalidConnectionTarget,
                modalityColor: modalityColor,
                palette: palette
            )
            drawPort(
                center: outputPortPoint(for: rect),
                nodeId: node.id,
                isOutput: true,
                isValidTarget: reverseDrag && isValidConnectionTarget,
                isInvalidTarget: reverseDrag && isInvalidConnectionTarget,
                modalityColor: modalityColor,
                palette: palette
            )
        }

        // Bottom Status / Duration / Warning Appendix (mirrors WorkflowNodeStatus below card)
        if let warn = nodeWarnings[node.id], !warn.isEmpty {
            drawFloatingPill(
                text: "⚠ \(warn.count > 26 ? String(warn.prefix(25)) + "…" : warn)",
                at: CGPoint(x: rect.minX + 6, y: rect.maxY + 6),
                bgColor: palette.warningNS.withAlphaComponent(0.92),
                textColor: .black
            )
        } else if runState == "completed", let ms = nodeDurationsMs[node.id] {
            drawFloatingPill(
                text: "✓ 已完成 · \(String(format: "%.1f", Double(ms) / 1000.0))s",
                at: CGPoint(x: rect.minX + 6, y: rect.maxY + 6),
                bgColor: palette.successNS.withAlphaComponent(0.18),
                textColor: palette.successNS
            )
        } else if runState == "running" {
            drawFloatingPill(
                text: "⏳ 正在执行…",
                at: CGPoint(x: rect.minX + 6, y: rect.maxY + 6),
                bgColor: palette.warningNS.withAlphaComponent(0.20),
                textColor: palette.warningNS
            )
        }
    }

    private func drawPort(
        center: CGPoint,
        nodeId: String,
        isOutput: Bool,
        isValidTarget: Bool,
        isInvalidTarget: Bool,
        modalityColor: NSColor,
        palette: StudioPalette
    ) {
        let isHovered = hoveredPort == HoveredPort(nodeId: nodeId, isOutput: isOutput)
        let r: CGFloat = (isHovered || isValidTarget || isInvalidTarget) ? (portRadius + 2.2) : portRadius
        let portRect = CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)

        if isHovered || isValidTarget || isInvalidTarget {
            let haloColor = isInvalidTarget ? palette.dangerNS : (isValidTarget ? palette.successNS : modalityColor)
            let haloRect = portRect.insetBy(dx: -4, dy: -4)
            haloColor.withAlphaComponent(0.24).setFill()
            NSBezierPath(ovalIn: haloRect).fill()
        }

        let fill: NSColor
        if isInvalidTarget {
            fill = palette.dangerNS
        } else if isValidTarget {
            fill = palette.successNS
        } else if isHovered {
            fill = palette.accentNS
        } else {
            fill = modalityColor
        }

        let portPath = NSBezierPath(ovalIn: portRect)
        fill.setFill()
        portPath.fill()
        palette.handleRingNS.setStroke()
        portPath.lineWidth = 2.0
        portPath.stroke()
    }

    private func statusPillDescriptor(
        locked: Bool,
        disabled: Bool,
        runState: String?,
        palette: StudioPalette
    ) -> (text: String, color: NSColor)? {
        if disabled { return ("⊘ 已禁用", palette.nodeFaintNS) }
        switch runState {
        case "running": return ("⏳ 运行中", palette.warningNS)
        case "failed": return ("✕ 失败", palette.dangerNS)
        case "completed": return ("✓ 已完成", palette.successNS)
        case "cancelled": return ("■ 已中断", palette.nodeFaintNS)
        default:
            if locked { return ("🔒 已锁定", palette.warningNS) }
            return nil
        }
    }

    private func buildAIChips(for node: WorkflowNode) -> [String] {
        var chips: [String] = []
        if let modelId = node.data["model"]?.stringValue, !modelId.isEmpty {
            let shortModel = modelId.count > 18 ? String(modelId.prefix(17)) + "…" : modelId
            chips.append(shortModel)
        } else {
            chips.append(StudioPalette.modalityTag(for: node))
        }
        switch node.aiRuntimeMode {
        case "image":
            if let ratio = node.data["ratio"]?.stringValue, ratio != "auto", !ratio.isEmpty {
                chips.append(ratio)
            }
            if let res = node.data["imageResolution"]?.stringValue, res != "auto", !res.isEmpty {
                chips.append(res.uppercased())
            }
            if let n = node.data["n"]?.intValue, n > 1 {
                chips.append("\(n)张")
            }
        case "midjourney":
            if let ar = node.data["mjAr"]?.stringValue, !ar.isEmpty { chips.append(ar) }
            if let mode = node.data["mjMode"]?.stringValue, !mode.isEmpty { chips.append(mode) }
        case "video":
            if let dur = node.data["duration"]?.intValue, dur > 0 { chips.append("\(dur)s") }
            if let ratio = node.data["ratio"]?.stringValue, ratio != "auto", !ratio.isEmpty { chips.append(ratio) }
            if node.data["firstLastFrame"]?.boolValue == true { chips.append("首尾帧") }
        case "chat":
            if node.data["enableWebSearch"]?.boolValue == true { chips.append("联网") }
        default:
            break
        }
        return chips
    }

    private func drawChipRow(chips: [String], x: CGFloat, y: CGFloat, maxWidth: CGFloat, accent: NSColor, palette: StudioPalette) {
        var curX = x
        for (idx, chip) in chips.enumerated() {
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 10, weight: idx == 0 ? .semibold : .medium),
                .foregroundColor: idx == 0 ? accent : palette.nodeMutedNS,
            ]
            let size = (chip as NSString).size(withAttributes: attrs)
            let pillW = size.width + 12
            if curX + pillW > x + maxWidth && idx > 0 { break }
            let pillRect = CGRect(x: curX, y: y, width: min(pillW, maxWidth), height: 18)
            let pillPath = NSBezierPath(roundedRect: pillRect, xRadius: 9, yRadius: 9)
            (idx == 0 ? accent.withAlphaComponent(0.14) : palette.nodeCardSoftNS).setFill()
            pillPath.fill()
            if idx > 0 {
                palette.nodeBorderNS.setStroke()
                pillPath.lineWidth = 0.8
                pillPath.stroke()
            }
            (chip as NSString).draw(at: CGPoint(x: curX + 6, y: y + 2.5), withAttributes: attrs)
            curX += pillW + 5
        }
    }

    private func drawCompactBadge(text: String, rightEdge: CGFloat, y: CGFloat, tint: NSColor) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 9.5, weight: .semibold),
            .foregroundColor: tint,
        ]
        let size = (text as NSString).size(withAttributes: attrs)
        let w = size.width + 12
        let rect = CGRect(x: rightEdge - w, y: y, width: w, height: 18)
        let path = NSBezierPath(roundedRect: rect, xRadius: 9, yRadius: 9)
        tint.withAlphaComponent(0.14).setFill()
        path.fill()
        (text as NSString).draw(at: CGPoint(x: rect.minX + 6, y: rect.minY + 3), withAttributes: attrs)
    }

    private func drawFloatingPill(text: String, at origin: CGPoint, bgColor: NSColor, textColor: NSColor) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
            .foregroundColor: textColor,
        ]
        let size = (text as NSString).size(withAttributes: attrs)
        let rect = CGRect(x: origin.x, y: origin.y, width: size.width + 16, height: size.height + 8)
        let path = NSBezierPath(roundedRect: rect, xRadius: 10, yRadius: 10)
        bgColor.setFill()
        path.fill()
        (text as NSString).draw(at: CGPoint(x: rect.minX + 8, y: rect.minY + 4), withAttributes: attrs)
    }

    private func reportSelectedNodeAnchor(rects: [String: CGRect]) {
        let nextAnchor: CGRect?
        if drag == nil && resizeDrag == nil && wireDrag == nil && marquee == nil && lastPanLocation == nil,
           selectedNodeIds.count == 1,
           let id = selectedNodeIds.first,
           let canvasRect = rects[id] {
            let screenRect = CGRect(
                x: canvasRect.minX * zoomScale + panOffset.x,
                y: canvasRect.minY * zoomScale + panOffset.y,
                width: canvasRect.width * zoomScale,
                height: canvasRect.height * zoomScale
            )
            nextAnchor = screenRect
        } else {
            nextAnchor = nil
        }
        let changed: Bool
        switch (lastReportedAnchorRect, nextAnchor) {
        case (nil, nil): changed = false
        case (let a?, let b?):
            changed = abs(a.minX - b.minX) > 1 || abs(a.minY - b.minY) > 1 || abs(a.width - b.width) > 1 || abs(a.height - b.height) > 1
        default: changed = true
        }
        if changed {
            lastReportedAnchorRect = nextAnchor
            DispatchQueue.main.async { [weak self] in
                self?.onSelectedNodeRectChange?(nextAnchor)
            }
        }
    }

    private func drawRoundedImage(_ image: NSImage?, in rect: CGRect, cornerRadius: CGFloat, palette: StudioPalette, aspectFit: Bool = false) {
        let clipPath = NSBezierPath(roundedRect: rect, xRadius: cornerRadius, yRadius: cornerRadius)
        if let ctx = NSGraphicsContext.current?.cgContext {
            ctx.saveGState()
            clipPath.addClip()
            palette.nodeCardSoftNS.setFill()
            clipPath.fill()
            if let image, image.size.width > 0, image.size.height > 0 {
                let scale = aspectFit
                    ? min(rect.width / image.size.width, rect.height / image.size.height)
                    : max(rect.width / image.size.width, rect.height / image.size.height)
                let drawW = image.size.width * scale
                let drawH = image.size.height * scale
                let drawRect = CGRect(
                    x: rect.midX - drawW / 2,
                    y: rect.midY - drawH / 2,
                    width: drawW,
                    height: drawH
                )
                image.draw(in: drawRect, from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
            }
            ctx.restoreGState()
        }
        palette.nodeBorderNS.setStroke()
        clipPath.lineWidth = 0.8
        clipPath.stroke()
    }

    private func beginInlineRename(for node: WorkflowNode, nodeRect: CGRect) {
        endInlineRename(commit: false)
        let viewRect = CGRect(
            x: (nodeRect.minX + 24) * zoomScale + panOffset.x,
            y: (nodeRect.minY + 5) * zoomScale + panOffset.y,
            width: max(110, (nodeRect.width - 42) * zoomScale),
            height: max(22, 24 * zoomScale)
        )
        let field = NSTextField(frame: viewRect)
        field.stringValue = node.label
        field.font = .systemFont(ofSize: max(11, 12.5 * zoomScale), weight: .semibold)
        field.isBezeled = true
        field.bezelStyle = .roundedBezel
        field.focusRingType = .default
        field.delegate = self
        addSubview(field)
        inlineRenameField = field
        inlineRenameNodeId = node.id
        window?.makeFirstResponder(field)
        field.selectText(nil)
    }

    private func endInlineRename(commit: Bool) {
        guard let field = inlineRenameField, let nodeId = inlineRenameNodeId else { return }
        let value = field.stringValue
        inlineRenameField = nil
        inlineRenameNodeId = nil
        field.removeFromSuperview()
        if commit {
            onCommitInlineRename?(nodeId, value)
        }
        window?.makeFirstResponder(self)
        needsDisplay = true
    }

    private func tintSymbolImage(_ image: NSImage, color: NSColor) -> NSImage {
        let copy = image.copy() as? NSImage ?? image
        copy.lockFocus()
        color.set()
        CGRect(origin: .zero, size: copy.size).fill(using: .sourceAtop)
        copy.unlockFocus()
        copy.isTemplate = false
        return copy
    }

    private func drawEmptyCardState(symbol: String, hint: String, in rect: CGRect, color: NSColor, palette: StudioPalette) {
        let softBg = NSBezierPath(roundedRect: rect, xRadius: 11, yRadius: 11)
        palette.nodeCardSoftNS.withAlphaComponent(0.62).setFill()
        softBg.fill()

        if let symImg = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 22, weight: .light)) {
            let tinted = tintSymbolImage(symImg, color: color.withAlphaComponent(0.55))
            let s = tinted.size
            tinted.draw(in: CGRect(x: rect.midX - s.width / 2, y: rect.midY - s.height / 2 - 12, width: s.width, height: s.height))
        }
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        para.lineBreakMode = .byTruncatingTail
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 11, weight: .regular),
            .foregroundColor: palette.nodeFaintNS,
            .paragraphStyle: para,
        ]
        (hint as NSString).draw(
            in: CGRect(x: rect.minX + 12, y: rect.midY + 10, width: max(20, rect.width - 24), height: 28),
            withAttributes: attrs
        )
    }

    private func drawImageGrid(
        images: [NSImage?],
        imageMeta: [(url: String, name: String, attIdx: Int?, slotId: String?)],
        isOwnEditable: Bool,
        in rect: CGRect,
        palette: StudioPalette,
        node: WorkflowNode,
        isOutputSubsetSelectable: Bool,
        totalOutputCount: Int,
        modalityColor: NSColor
    ) {
        let cols = min(2, images.count)
        let rows = min(2, (images.count + 1) / 2)
        let gap: CGFloat = 5
        let cellW = (rect.width - gap * CGFloat(cols - 1)) / CGFloat(cols)
        let cellH = (rect.height - gap * CGFloat(rows - 1)) / CGFloat(rows)
        let subset = isOutputSubsetSelectable ? node.selectedOutputIndices(totalCount: totalOutputCount) : nil

        for (index, img) in images.prefix(4).enumerated() {
            let col = index % cols
            let row = index / cols
            let cellRect = CGRect(
                x: rect.minX + CGFloat(col) * (cellW + gap),
                y: rect.minY + CGFloat(row) * (cellH + gap),
                width: cellW,
                height: cellH
            )
            drawRoundedImage(img, in: cellRect, cornerRadius: 9, palette: palette, aspectFit: false)
            if index < imageMeta.count {
                let meta = imageMeta[index]
                mediaItemHitRects.append((
                    rect: cellRect,
                    payload: DraggedMediaItemPayload(
                        sourceNodeId: node.id,
                        isOwnAttachment: isOwnEditable,
                        attachmentIndex: meta.attIdx,
                        slotId: meta.slotId,
                        kind: .image,
                        urlOrText: meta.url,
                        displayName: meta.name
                    ),
                    previewImage: img
                ))
            }
            if isOutputSubsetSelectable {
                let included = subset == nil || subset?.contains(index) == true
                if !included {
                    NSColor.black.withAlphaComponent(0.45).setFill()
                    NSBezierPath(roundedRect: cellRect, xRadius: 9, yRadius: 9).fill()
                }
                let checkRect = CGRect(x: cellRect.minX + 5, y: cellRect.minY + 5, width: 17, height: 17)
                let checkPath = NSBezierPath(ovalIn: checkRect)
                (included ? modalityColor : NSColor.black.withAlphaComponent(0.55)).setFill()
                checkPath.fill()
                NSColor.white.withAlphaComponent(0.92).setStroke()
                checkPath.lineWidth = 1.1
                checkPath.stroke()
                if included {
                    let markAttrs: [NSAttributedString.Key: Any] = [
                        .font: NSFont.systemFont(ofSize: 9.5, weight: .bold),
                        .foregroundColor: NSColor.white,
                    ]
                    ("✓" as NSString).draw(at: CGPoint(x: checkRect.minX + 4.5, y: checkRect.minY + 2), withAttributes: markAttrs)
                }
                subsetCheckRects.append((node.id, index, totalOutputCount, checkRect.insetBy(dx: -3, dy: -3)))
            } else {
                drawIndexTag("#\(index + 1)", in: cellRect)
            }
        }
    }

    private func drawInteractiveVersionPill(_ text: String, in mediaRect: CGRect, clickable: Bool) -> CGRect {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedSystemFont(ofSize: 10, weight: .semibold),
            .foregroundColor: NSColor.white,
        ]
        let size = (text as NSString).size(withAttributes: attrs)
        let w = size.width + 12
        let h = size.height + 5
        let pillRect = CGRect(x: mediaRect.maxX - w - 5, y: mediaRect.minY + 5, width: w, height: h)
        let path = NSBezierPath(roundedRect: pillRect, xRadius: h / 2, yRadius: h / 2)
        NSColor.black.withAlphaComponent(clickable ? 0.72 : 0.56).setFill()
        path.fill()
        NSColor.white.withAlphaComponent(0.22).setStroke()
        path.lineWidth = 0.7
        path.stroke()
        (text as NSString).draw(at: CGPoint(x: pillRect.minX + 6, y: pillRect.minY + 2.5), withAttributes: attrs)
        return pillRect
    }

    private func drawIndexTag(_ text: String, in thumbRect: CGRect) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedSystemFont(ofSize: 9.5, weight: .bold),
            .foregroundColor: NSColor.white,
        ]
        let size = (text as NSString).size(withAttributes: attrs)
        let tagRect = CGRect(x: thumbRect.minX + 4, y: thumbRect.minY + 4, width: size.width + 8, height: size.height + 3)
        let path = NSBezierPath(roundedRect: tagRect, xRadius: 5, yRadius: 5)
        NSColor.black.withAlphaComponent(0.66).setFill()
        path.fill()
        (text as NSString).draw(at: CGPoint(x: tagRect.minX + 4, y: tagRect.minY + 1.5), withAttributes: attrs)
    }

    // MARK: - Multi-Modality Card Body Renderers (Video / Audio / Multi-Text / Mixed Downstream IO)

    private func drawMediaListCard(
        nodeId: String,
        isOwnEditable: Bool,
        kind: IONodeKind,
        items: [(url: String, name: String, attIdx: Int?, slotId: String?)],
        in rect: CGRect,
        palette: StudioPalette
    ) {
        let tint: NSColor = kind == .video
            ? NSColor(srgbRed: 0.961, green: 0.620, blue: 0.043, alpha: 1)
            : NSColor(srgbRed: 0.063, green: 0.725, blue: 0.506, alpha: 1)
        let symbol = kind == .video ? "film.fill" : "waveform"

        let bg = NSBezierPath(roundedRect: rect, xRadius: 11, yRadius: 11)
        tint.withAlphaComponent(isDark ? 0.14 : 0.10).setFill()
        bg.fill()
        tint.withAlphaComponent(0.32).setStroke()
        bg.lineWidth = 0.9
        bg.stroke()

        let visibleCount = min(items.count, 3)
        let rowH: CGFloat = min(44, max(28, (rect.height - 16) / CGFloat(max(1, visibleCount)) - 5))
        var y = rect.minY + 8
        for (idx, item) in items.prefix(3).enumerated() {
            let rowRect = CGRect(x: rect.minX + 8, y: y, width: rect.width - 16, height: rowH)
            mediaItemHitRects.append((
                rect: rowRect,
                payload: DraggedMediaItemPayload(
                    sourceNodeId: nodeId,
                    isOwnAttachment: isOwnEditable,
                    attachmentIndex: item.attIdx,
                    slotId: item.slotId,
                    kind: kind,
                    urlOrText: item.url,
                    displayName: item.name
                ),
                previewImage: nil
            ))
            let rowPath = NSBezierPath(roundedRect: rowRect, xRadius: 8, yRadius: 8)
            palette.nodeCardBgNS.withAlphaComponent(0.85).setFill()
            rowPath.fill()

            if let symImg = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
                .withSymbolConfiguration(.init(pointSize: 13, weight: .semibold)) {
                let tinted = tintSymbolImage(symImg, color: tint)
                tinted.draw(in: CGRect(x: rowRect.minX + 8, y: rowRect.midY - tinted.size.height / 2, width: tinted.size.width, height: tinted.size.height))
            }

            let para = NSMutableParagraphStyle()
            para.lineBreakMode = .byTruncatingMiddle
            let titleAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 11, weight: .medium),
                .foregroundColor: palette.nodeInkNS,
                .paragraphStyle: para,
            ]
            let label = items.count > 1 ? "#\(idx + 1) \(item.name)" : item.name
            (label as NSString).draw(
                in: CGRect(x: rowRect.minX + 30, y: rowRect.midY - 7, width: max(20, rowRect.width - 38), height: 15),
                withAttributes: titleAttrs
            )
            y += rowH + 5
        }

        if items.count > 3 {
            drawIndexTag("+\(items.count - 3) \(kind.title)", in: CGRect(x: rect.maxX - 66, y: rect.maxY - 24, width: 62, height: 20))
        }
    }

    private func drawMultiTextBody(nodeId: String, texts: [(text: String, slotId: String?)], in rect: CGRect, palette: StudioPalette) {
        let visible = min(texts.count, 3)
        let gap: CGFloat = 5
        let itemH = max(32, (rect.height - gap * CGFloat(visible - 1)) / CGFloat(visible))
        var y = rect.minY
        for (idx, item) in texts.prefix(3).enumerated() {
            let box = CGRect(x: rect.minX, y: y, width: rect.width, height: itemH)
            mediaItemHitRects.append((
                rect: box,
                payload: DraggedMediaItemPayload(
                    sourceNodeId: nodeId,
                    isOwnAttachment: false,
                    attachmentIndex: nil,
                    slotId: item.slotId,
                    kind: .text,
                    urlOrText: item.text,
                    displayName: "文本 #\(idx + 1)"
                ),
                previewImage: nil
            ))
            let p = NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9)
            palette.nodeCardSoftNS.setFill()
            p.fill()
            palette.nodeBorderNS.setStroke()
            p.lineWidth = 0.8
            p.stroke()

            let para = NSMutableParagraphStyle()
            para.lineBreakMode = .byTruncatingTail
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 10.5),
                .foregroundColor: palette.nodeInkNS,
                .paragraphStyle: para,
            ]
            ("#\(idx + 1)  \(item.text)" as NSString).draw(in: box.insetBy(dx: 8, dy: 5), withAttributes: attrs)
            y += itemH + gap
        }
    }

    private func drawMixedModalityBody(
        images: [NSImage?],
        imageMeta: [(url: String, name: String, attIdx: Int?, slotId: String?)],
        isOwnImageAttachments: Bool,
        texts: [(text: String, slotId: String?)],
        videos: [(url: String, name: String, attIdx: Int?, slotId: String?)],
        audios: [(url: String, name: String, attIdx: Int?, slotId: String?)],
        isOwnVideoAttachments: Bool,
        isOwnAudioAttachments: Bool,
        in rect: CGRect,
        palette: StudioPalette,
        node: WorkflowNode,
        modalityColor: NSColor
    ) {
        var cursorY = rect.minY
        let remainingBottom = rect.maxY

        // 1. Compact image strip at top if images exist
        if !images.isEmpty {
            let imgH = min(rect.height * 0.46, 94)
            let imgArea = CGRect(x: rect.minX, y: cursorY, width: rect.width, height: imgH)
            let show = min(images.count, 3)
            let gap: CGFloat = 4
            let cellW = (imgArea.width - gap * CGFloat(show - 1)) / CGFloat(show)
            for idx in 0..<show {
                let cell = CGRect(x: imgArea.minX + CGFloat(idx) * (cellW + gap), y: imgArea.minY, width: cellW, height: imgArea.height)
                drawRoundedImage(images[idx], in: cell, cornerRadius: 8, palette: palette, aspectFit: false)
                drawIndexTag("图\(idx + 1)", in: cell)
                if idx < imageMeta.count {
                    let meta = imageMeta[idx]
                    mediaItemHitRects.append((
                        rect: cell,
                        payload: DraggedMediaItemPayload(
                            sourceNodeId: node.id,
                            isOwnAttachment: isOwnImageAttachments,
                            attachmentIndex: meta.attIdx,
                            slotId: meta.slotId,
                            kind: .image,
                            urlOrText: meta.url,
                            displayName: meta.name
                        ),
                        previewImage: images[idx]
                    ))
                }
            }
            cursorY += imgH + 6
        }

        // 2. Text preview block (shows count if multiple texts)
        if !texts.isEmpty && cursorY + 26 <= remainingBottom {
            let mediaReserve: CGFloat = (!videos.isEmpty || !audios.isEmpty) ? 32 : 0
            let txtH = max(28, min(68, remainingBottom - cursorY - mediaReserve))
            let txtRect = CGRect(x: rect.minX, y: cursorY, width: rect.width, height: txtH)
            mediaItemHitRects.append((
                rect: txtRect,
                payload: DraggedMediaItemPayload(
                    sourceNodeId: node.id,
                    isOwnAttachment: false,
                    attachmentIndex: nil,
                    slotId: texts[0].slotId,
                    kind: .text,
                    urlOrText: texts.map(\.text).joined(separator: "\n\n"),
                    displayName: texts.count > 1 ? "文本 (\(texts.count))" : "文本"
                ),
                previewImage: nil
            ))
            let p = NSBezierPath(roundedRect: txtRect, xRadius: 8, yRadius: 8)
            NSColor(srgbRed: 0.231, green: 0.510, blue: 0.965, alpha: isDark ? 0.15 : 0.10).setFill()
            p.fill()
            let para = NSMutableParagraphStyle()
            para.lineBreakMode = .byTruncatingTail
            let previewStr = texts.count > 1
                ? "[\(texts.count) 段文本] " + texts.prefix(2).map(\.text).joined(separator: " / ")
                : texts[0].text
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 10.5),
                .foregroundColor: palette.nodeInkNS,
                .paragraphStyle: para,
            ]
            (previewStr as NSString).draw(in: txtRect.insetBy(dx: 7, dy: 5), withAttributes: attrs)
            cursorY += txtH + 5
        }

        // 3. Video & Audio compact badges row at bottom
        if (!videos.isEmpty || !audios.isEmpty) && cursorY + 20 <= remainingBottom {
            let rowH = min(28, remainingBottom - cursorY)
            var x = rect.minX
            if !videos.isEmpty {
                let w = audios.isEmpty ? rect.width : (rect.width - 5) / 2
                let vRect = CGRect(x: x, y: cursorY, width: w, height: rowH)
                mediaItemHitRects.append((
                    rect: vRect,
                    payload: DraggedMediaItemPayload(
                        sourceNodeId: node.id,
                        isOwnAttachment: isOwnVideoAttachments,
                        attachmentIndex: videos[0].attIdx,
                        slotId: videos[0].slotId,
                        kind: .video,
                        urlOrText: videos[0].url,
                        displayName: videos[0].name
                    ),
                    previewImage: nil
                ))
                let vp = NSBezierPath(roundedRect: vRect, xRadius: 7, yRadius: 7)
                NSColor(srgbRed: 0.961, green: 0.620, blue: 0.043, alpha: 0.18).setFill()
                vp.fill()
                let label = "🎬 \(videos.count) 视频 · \(videos[0].name)"
                let para = NSMutableParagraphStyle()
                para.lineBreakMode = .byTruncatingTail
                (label as NSString).draw(
                    in: vRect.insetBy(dx: 6, dy: 5),
                    withAttributes: [.font: NSFont.systemFont(ofSize: 10, weight: .medium), .foregroundColor: palette.nodeInkNS, .paragraphStyle: para]
                )
                x += w + 5
            }
            if !audios.isEmpty {
                let w = rect.maxX - x
                let aRect = CGRect(x: x, y: cursorY, width: max(40, w), height: rowH)
                mediaItemHitRects.append((
                    rect: aRect,
                    payload: DraggedMediaItemPayload(
                        sourceNodeId: node.id,
                        isOwnAttachment: isOwnAudioAttachments,
                        attachmentIndex: audios[0].attIdx,
                        slotId: audios[0].slotId,
                        kind: .audio,
                        urlOrText: audios[0].url,
                        displayName: audios[0].name
                    ),
                    previewImage: nil
                ))
                let ap = NSBezierPath(roundedRect: aRect, xRadius: 7, yRadius: 7)
                NSColor(srgbRed: 0.063, green: 0.725, blue: 0.506, alpha: 0.18).setFill()
                ap.fill()
                let label = "🎵 \(audios.count) 音频 · \(audios[0].name)"
                let para = NSMutableParagraphStyle()
                para.lineBreakMode = .byTruncatingTail
                (label as NSString).draw(
                    in: aRect.insetBy(dx: 6, dy: 5),
                    withAttributes: [.font: NSFont.systemFont(ofSize: 10, weight: .medium), .foregroundColor: palette.nodeInkNS, .paragraphStyle: para]
                )
            }
        }
    }

    // MARK: - Option+Drag Edge Knife Intersection Helper

    private func cutEdgesAlongSegment(from p1: CGPoint, to p2: CGPoint, rects: [String: CGRect]) {
        guard let edges = preview?.document.edges else { return }
        for edge in edges where !edgeCutRemovedIds.contains(edge.id) {
            guard let srcRect = rects[edge.source], let dstRect = rects[edge.target] else { continue }
            let start = outputPortPoint(for: srcRect)
            let end = inputPortPoint(for: dstRect)
            let deltaX = max(56, abs(end.x - start.x) * 0.45)
            let c1 = CGPoint(x: start.x + deltaX, y: start.y)
            let c2 = CGPoint(x: end.x - deltaX, y: end.y)

            var prevSample = start
            var hit = false
            for step in 1...20 {
                let t = CGFloat(step) / 20.0
                let mt = 1 - t
                let bx = mt * mt * mt * start.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * end.x
                let by = mt * mt * mt * start.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * end.y
                let sample = CGPoint(x: bx, y: by)
                if segmentsIntersect(p1, p2, prevSample, sample) || distance(p2, sample) <= 10.0 / max(0.5, zoomScale) {
                    hit = true
                    break
                }
                prevSample = sample
            }
            if hit {
                edgeCutRemovedIds.insert(edge.id)
                onDisconnectEdge?(edge.id)
            }
        }
    }

    private func segmentsIntersect(_ a: CGPoint, _ b: CGPoint, _ c: CGPoint, _ d: CGPoint) -> Bool {
        func cross(_ o: CGPoint, _ p: CGPoint, _ q: CGPoint) -> CGFloat {
            (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
        }
        let d1 = cross(a, b, c)
        let d2 = cross(a, b, d)
        let d3 = cross(c, d, a)
        let d4 = cross(c, d, b)
        return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
    }

    // MARK: - Native Finder Drag-and-Drop onto Canvas (NSDraggingDestination)

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        draggingUpdated(sender)
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        updateFileDropHighlight(sender)
        if let token = libraryDragToken(from: sender.draggingPasteboard),
           canDropLibraryAssets?(token, fileDropTargetNodeId) != true {
            draggingExited(sender)
            return []
        }
        return .copy
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        fileDropCanvasPoint = nil
        fileDropTargetNodeId = nil
        fileDropIsMediaPayload = false
        needsDisplay = true
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let local = convert(sender.draggingLocation, from: nil)
        let canvasPoint = toCanvasPoint(local)
        updateFileDropHighlight(sender)
        let targetNodeId = fileDropTargetNodeId
        fileDropCanvasPoint = nil
        fileDropTargetNodeId = nil
        fileDropIsMediaPayload = false
        needsDisplay = true

        let pb = sender.draggingPasteboard
        if let token = libraryDragToken(from: pb) {
            let position = WorkflowPosition(x: canvasPoint.x - 140, y: canvasPoint.y - 100)
            return onDropLibraryAssets?(token, position, targetNodeId) == true
        }

        // 1. Check for SueLr internal dragged media item (dragged out of BottomNodeStylePanel onto canvas!)
        if let str = pb.string(forType: .string),
           let mediaPayload = DraggedMediaItemPayload.decodeFromPasteboardString(str) {
            let dropPos = WorkflowPosition(x: Double(canvasPoint.x - 140), y: Double(canvasPoint.y - 100))
            onDropMediaItem?(mediaPayload, dropPos, targetNodeId, nil, nil)
            return true
        }

        // 2. Otherwise handle Finder file URLs or pasted image bytes
        var urls: [URL] = []
        if let objs = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] {
            urls = objs
        }
        if urls.isEmpty, let imgData = pb.data(forType: .png) ?? pb.data(forType: .tiff) {
            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("drop-\(UUID().uuidString.prefix(8)).png")
            if let nsImg = NSImage(data: imgData), let tiff = nsImg.tiffRepresentation,
               let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
                try? png.write(to: tmp)
                urls = [tmp]
            }
        }
        guard !urls.isEmpty else { return false }
        onDropFilesOnCanvas?(urls, WorkflowPosition(x: Double(canvasPoint.x - 140), y: Double(canvasPoint.y - 100)), targetNodeId)
        return true
    }

    private func libraryDragToken(from pasteboard: NSPasteboard) -> UUID? {
        guard let text = pasteboard.string(forType: .string), text.hasPrefix(NativeLibraryAsset.dragPrefix) else { return nil }
        return UUID(uuidString: String(text.dropFirst(NativeLibraryAsset.dragPrefix.count)))
    }

    private func updateFileDropHighlight(_ sender: NSDraggingInfo) {
        let local = convert(sender.draggingLocation, from: nil)
        let canvasPoint = toCanvasPoint(local)
        fileDropCanvasPoint = canvasPoint
        if let str = sender.draggingPasteboard.string(forType: .string),
           str.hasPrefix(DraggedMediaItemPayload.pasteboardPrefix) || str.hasPrefix(NativeLibraryAsset.dragPrefix) {
            fileDropIsMediaPayload = true
        } else {
            fileDropIsMediaPayload = false
        }
        if let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)
            let hit = hitTestNode(at: canvasPoint, nodes: nodes, rects: rects)
            fileDropTargetNodeId = (hit?.normalizedType == "io" || hit?.normalizedType == "ai") ? hit?.id : nil
        } else {
            fileDropTargetNodeId = nil
        }
        needsDisplay = true
    }

    // MARK: - Live Coordinate Bridge for BottomNodeStylePanel Gesture Drags

    func setExternalPanelDragHover(workspacePoint: CGPoint?, isMediaPayload: Bool) {
        guard let workspacePoint else {
            if fileDropCanvasPoint != nil || fileDropTargetNodeId != nil {
                fileDropCanvasPoint = nil
                fileDropTargetNodeId = nil
                fileDropIsMediaPayload = false
                needsDisplay = true
            }
            return
        }
        let canvasPoint = toCanvasPoint(workspacePoint)
        fileDropCanvasPoint = canvasPoint
        fileDropIsMediaPayload = isMediaPayload
        if let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)
            let hit = hitTestNode(at: canvasPoint, nodes: nodes, rects: rects)
            fileDropTargetNodeId = (hit?.normalizedType == "io" || hit?.normalizedType == "ai") ? hit?.id : nil
        } else {
            fileDropTargetNodeId = nil
        }
        needsDisplay = true
    }

    func resolveExternalPanelDrop(workspacePoint: CGPoint) -> (canvasPosition: WorkflowPosition, targetNodeId: String?, targetNodeLabel: String?, targetNodeType: String?) {
        let canvasPoint = toCanvasPoint(workspacePoint)
        let dropPos = WorkflowPosition(x: Double(canvasPoint.x - 140), y: Double(canvasPoint.y - 100))
        if let nodes = preview?.document.nodes {
            let rects = computeAbsoluteRects(nodes: nodes)
            if let hit = hitTestNode(at: canvasPoint, nodes: nodes, rects: rects),
               hit.normalizedType == "io" || hit.normalizedType == "ai" {
                return (dropPos, hit.id, hit.label, hit.normalizedType)
            }
        }
        return (dropPos, nil, nil, nil)
    }
}

extension WorkflowCanvasNSView: NSTextFieldDelegate {
    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            endInlineRename(commit: true)
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            endInlineRename(commit: false)
            return true
        }
        return false
    }

    func controlTextDidEndEditing(_ obj: Notification) {
        endInlineRename(commit: true)
    }
}
