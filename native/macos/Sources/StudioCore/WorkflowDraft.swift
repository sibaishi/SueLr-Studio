import Foundation
import ImageIO

public enum CanvasLayoutMode: String, CaseIterable, Sendable {
    case flow
    case compact
    case grid

    public var title: String {
        switch self {
        case .flow: "标准流程"
        case .compact: "紧凑流程"
        case .grid: "规整网格"
        }
    }

    public var subtitle: String {
        switch self {
        case .flow: "按上下游依赖分层，留白舒展"
        case .compact: "更紧凑的列距与行距，适合大画布"
        case .grid: "统一行列网格排布，便于集中浏览"
        }
    }
}

public enum NodeAlignAction: String, CaseIterable, Sendable {
    case alignLeft
    case alignCenterX
    case alignRight
    case alignTop
    case alignCenterY
    case alignBottom
    case distributeX
    case distributeY

    public var title: String {
        switch self {
        case .alignLeft: "左对齐"
        case .alignCenterX: "水平居中"
        case .alignRight: "右对齐"
        case .alignTop: "顶对齐"
        case .alignCenterY: "垂直居中"
        case .alignBottom: "底对齐"
        case .distributeX: "水平等距"
        case .distributeY: "垂直等距"
        }
    }
}

public enum WorkflowLibraryInput: Sendable {
    case text(String)
    case media(ImportedMediaInput)

    var kind: IONodeKind {
        switch self {
        case .text: .text
        case .media(let input): input.kind
        }
    }
}

/// Full graph draft supporting atomic node/edge/IO/AI edits, undo/redo, and lossless round-trip serialization.
public struct WorkflowDraft: Sendable {
    public let id = UUID()
    public private(set) var preview: WorkflowImportPreview
    private let source: WorkflowImport

    private struct GraphState: Sendable, Equatable {
        let name: String
        let nodes: [WorkflowNode]
        let edges: [WorkflowEdge]
        let metadata: [String: JSONValue]?
    }

    private var hasRecoveredChanges = false
    private var savedState: GraphState
    private var undoStack: [GraphState] = []
    private var redoStack: [GraphState] = []
    public private(set) var assetsByURL: [String: InspectedArchiveAsset]
    public private(set) var thumbnails: [String: CGImage]

    public init(_ source: WorkflowImport) {
        self.source = source
        self.preview = source.preview
        self.savedState = GraphState(
            name: source.preview.document.name,
            nodes: source.preview.document.nodes,
            edges: source.preview.document.edges,
            metadata: source.preview.document.metadata
        )
        self.assetsByURL = Dictionary(source.assets.map { ($0.url, $0) }, uniquingKeysWith: { first, _ in first })
        self.thumbnails = source.thumbnails
    }

    public static func blank(name: String = "未命名工作流") -> WorkflowDraft {
        WorkflowDraft(WorkflowImport.blank(name: name))
    }

    private var currentState: GraphState {
        GraphState(
            name: preview.document.name,
            nodes: preview.document.nodes,
            edges: preview.document.edges,
            metadata: preview.document.metadata
        )
    }

    public var isArchive: Bool { source.archiveEntries != nil }
    public var prefersArchiveExport: Bool { isArchive || !liveAssets().isEmpty }
    public var isModified: Bool { hasRecoveredChanges || currentState != savedState }
    public var canUndo: Bool { !undoStack.isEmpty }
    public var canRedo: Bool { !redoStack.isEmpty }

    private func nodeIndex(_ id: String) -> Int? {
        preview.document.nodes.firstIndex(where: { $0.id == id })
    }

    public func liveAssets() -> [InspectedArchiveAsset] {
        guard let raw = try? JSONEncoder().encode(preview.document),
              let json = try? JSONDecoder().decode(JSONValue.self, from: raw) else {
            return source.assets
        }
        let refs = WorkflowInspector.extractOrderedAssetReferences(from: json)
        return refs.compactMap { assetsByURL[$0] }
    }

    public mutating func relinkMissingAsset(for missingURL: String, with input: ImportedMediaInput) throws {
        guard WorkflowInspector.isLocalAssetURL(missingURL) else {
            throw IOEditError.unsupportedFile(missingURL)
        }
        let asset = InspectedArchiveAsset(
            url: missingURL,
            entry: "assets/\(input.fileName)",
            fileName: input.fileName,
            mimeType: input.mimeType,
            data: input.data
        )
        assetsByURL[missingURL] = asset
        if let thumb = ThumbnailGenerator.makeThumbnail(for: asset.data, mimeType: asset.mimeType) {
            thumbnails[missingURL] = thumb
        }
        preview = WorkflowInspector.buildPreview(document: preview.document, resolvedAssetURLs: Set(assetsByURL.keys))
    }

    /// Drops a selection as one undoable graph change. A direct append must keep the target IO's modality.
    public mutating func insertLibraryInputs(_ inputs: [WorkflowLibraryInput], at position: WorkflowPosition,
                                            targetID: String?, appendOnly: Bool = false,
                                            snapToGrid: Bool = true) throws -> Set<String> {
        let kinds = inputs.map(\.kind).reduce(into: [IONodeKind]()) { result, kind in
            if !result.contains(kind) { result.append(kind) }
        }
        guard !kinds.isEmpty else { return [] }
        let document = preview.document
        let target = targetID.flatMap { id in document.nodes.first { $0.id == id } }
        if let targetID, !canEdit(targetID) { throw IOEditError.locked }
        let io = target.flatMap { node in
            node.normalizedType == "io" && !node.hasUpstreamInput(in: document) ? node : nil
        }
        let ai = target?.normalizedType == "ai" ? target : nil
        let occupiedKind = io.flatMap { node in
            node.ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && node.attachments.isEmpty
                ? nil as IONodeKind? : node.ioKind
        }
        let reusableKind = occupiedKind ?? kinds.first
        if appendOnly {
            guard io != nil, kinds.count == 1 else { throw IOEditError.notEditableIO }
            if let occupiedKind, occupiedKind != kinds[0] {
                throw IOEditError.kindMismatch(expected: occupiedKind, actual: kinds[0])
            }
        }

        var next = position
        if let anchor = ai ?? io {
            next = CanvasTopologyHelper.absolutePosition(of: anchor.id, in: document.nodes)
            if ai != nil { next.x -= 340 } else { next.y += 320 }
        }
        let occupied = document.nodes.map { CanvasTopologyHelper.absolutePosition(of: $0.id, in: document.nodes) }
        var staged = self
        var selected = Set<String>()
        for kind in kinds {
            let id: String
            if let io, kind == reusableKind {
                id = io.id
            } else {
                while occupied.contains(where: { abs($0.x - next.x) < 24 && abs($0.y - next.y) < 24 }) {
                    next.y += 320
                }
                id = try staged.addNode(type: "io", position: next, label: "素材库 · \(kind.title)",
                                        ioKind: kind, snapToGrid: snapToGrid).id
                next.y += 320
                if let ai { _ = try staged.connect(source: id, target: ai.id) }
            }
            if kind == .text {
                let current = staged.preview.document.nodes.first { $0.id == id }?.ioText ?? ""
                let added = inputs.compactMap { input -> String? in
                    if case .text(let text) = input { return text }
                    return nil
                }
                try staged.updateIOText(id, text: ([current] + added).filter { !$0.isEmpty }.joined(separator: "\n\n"))
            } else {
                let added = inputs.compactMap { input -> ImportedMediaInput? in
                    if case .media(let media) = input, media.kind == kind { return media }
                    return nil
                }
                _ = try staged.addAttachments(to: id, inputs: added)
            }
            selected.insert(id)
        }
        if staged.currentState != currentState {
            staged.undoStack = undoStack + [currentState]
            staged.redoStack = []
            self = staged
        }
        return selected
    }

    public mutating func markRecoveredChanges() { hasRecoveredChanges = true }

    public mutating func markSaved() {
        hasRecoveredChanges = false
        savedState = currentState
    }

    public mutating func renameWorkflow(to name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != preview.document.name else { return }
        commitGraph(name: trimmed)
    }

    private mutating func applyGraph(_ state: GraphState) {
        var doc = preview.document
        doc.name = state.name
        doc.nodes = state.nodes
        doc.edges = state.edges
        doc.metadata = state.metadata
        preview = WorkflowInspector.buildPreview(document: doc, resolvedAssetURLs: Set(assetsByURL.keys))
    }

    mutating func commitGraph(name: String? = nil, nodes: [WorkflowNode]? = nil, edges: [WorkflowEdge]? = nil,
                              metadata: [String: JSONValue]? = nil) {
        let before = currentState
        let after = GraphState(
            name: name ?? before.name,
            nodes: nodes ?? before.nodes,
            edges: edges ?? before.edges,
            metadata: metadata ?? before.metadata
        )
        guard before != after else { return }
        undoStack.append(before)
        redoStack.removeAll()
        applyGraph(after)
    }

    public func canEdit(_ id: String) -> Bool {
        let byId = Dictionary(preview.document.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var current: String? = id
        var visited = Set<String>()
        while let key = current {
            guard let node = byId[key], visited.insert(key).inserted else { return false }
            guard node.isSupportedType, node.data["locked"]?.boolValue != true else { return false }
            current = node.parentId
        }
        return true
    }

    public func isAncestorLocked(_ id: String) -> Bool {
        let byId = Dictionary(preview.document.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        guard let selfNode = byId[id] else { return false }
        var current = selfNode.parentId
        var visited: Set<String> = [id]
        while let key = current {
            guard let node = byId[key], visited.insert(key).inserted else { return true }
            if node.data["locked"]?.boolValue == true { return true }
            current = node.parentId
        }
        return false
    }

    public mutating func renameDocument(to name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != preview.document.name else { return }
        commitGraph(name: trimmed)
    }

    public mutating func rename(_ id: String, to name: String) {
        let text = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !WorkflowInspector.isLocalAssetURL(text) else { return }
        editNode(id) { node in
            if text != node.label, !WorkflowInspector.isLocalAssetURL(node.label) {
                node.data[node.nameKey] = .string(text)
            }
        }
    }

    public mutating func move(_ id: String, to position: WorkflowPosition, snapToGrid: Bool = false) {
        moveNodes([id: position], snapToGrid: snapToGrid)
    }

    public mutating func moveNodes(_ updates: [String: WorkflowPosition], snapToGrid: Bool = false) {
        guard !updates.isEmpty else { return }
        var nodes = preview.document.nodes
        var changed = false
        for (id, rawPos) in updates {
            guard rawPos.x.isFinite, rawPos.y.isFinite, canEdit(id),
                  let idx = nodes.firstIndex(where: { $0.id == id }) else { continue }
            let parent = nodes[idx].parentId.flatMap { id in nodes.first { $0.id == id } }
            let position = CanvasTopologyHelper.constrainToParent(
                CanvasTopologyHelper.snap(rawPos, enabled: snapToGrid), node: nodes[idx], parent: parent
            )
            if nodes[idx].position != position {
                nodes[idx].position = position
                changed = true
            }
        }
        if changed { commitGraph(nodes: nodes) }
    }

    public mutating func setLocked(_ ids: Set<String>, locked: Bool) {
        var nodes = preview.document.nodes
        var changed = false
        for id in ids {
            guard let idx = nodes.firstIndex(where: { $0.id == id }),
                  nodes[idx].isSupportedType,
                  !isAncestorLocked(id) else { continue }
            let currentlyLocked = nodes[idx].data["locked"]?.boolValue == true
            guard currentlyLocked != locked else { continue }
            if locked {
                nodes[idx].data["locked"] = .bool(true)
            } else {
                nodes[idx].data.removeValue(forKey: "locked")
            }
            changed = true
        }
        if changed { commitGraph(nodes: nodes) }
    }

    private mutating func editNode(_ id: String, change: (inout WorkflowNode) -> Void) {
        guard let index = nodeIndex(id), canEdit(id) else { return }
        var nodes = preview.document.nodes
        let before = nodes[index]
        change(&nodes[index])
        guard nodes[index] != before else { return }
        commitGraph(nodes: nodes)
    }

    // MARK: - M1.4 Canvas Topology Editing

    @discardableResult
    public mutating func addNode(
        type: String,
        position: WorkflowPosition,
        label: String? = nil,
        ioKind: IONodeKind? = nil,
        aiMode: AIPrimaryMode? = nil,
        snapToGrid: Bool = true
    ) throws -> WorkflowNode {
        let node = try makeNode(type: type, position: position, label: label, ioKind: ioKind,
                                aiMode: aiMode, snapToGrid: snapToGrid)
        commitGraph(nodes: preview.document.nodes + [node])
        return node
    }

    private func makeNode(
        type: String, position: WorkflowPosition, label: String?,
        ioKind: IONodeKind?, aiMode: AIPrimaryMode?, snapToGrid: Bool
    ) throws -> WorkflowNode {
        let normalized = type == "aiV3" ? "ai" : type
        guard WorkflowNode.canonicalSupportedTypes.contains(normalized) else {
            throw CanvasEditError.unsupportedNodeType(type)
        }
        let pos = CanvasTopologyHelper.snap(position, enabled: snapToGrid)
        let prefix = normalized == "group" ? "group" : normalized
        let newId = "\(prefix)_\(UUID().uuidString.prefix(8).lowercased())"
        var data: [String: JSONValue] = [:]
        var ui: [String: JSONValue] = [:]

        switch normalized {
        case "io":
            data["label"] = .string(label ?? "IO")
            if let ioKind { data["ioKind"] = .string(ioKind.rawValue) }
            ui["width"] = .int(280)
            ui["height"] = .int(260)
        case "ai":
            data["label"] = .string(label ?? "AI")
            if let aiMode { data["mode"] = .string(aiMode.rawValue) }
            data["model"] = .string("")
            ui["width"] = .int(280)
            ui["height"] = .int(260)
        case "group":
            data["title"] = .string(label ?? "节点组")
            ui["width"] = .int(420)
            ui["height"] = .int(280)
        default:
            break
        }

        return WorkflowNode(id: newId, type: normalized, version: 1, position: pos, data: data, ui: ui)
    }

    public enum StudioImageDestination: Sendable {
        case currentIO(nodeId: String, attachment: WorkflowFileAttachment?)
        case appendToIO(nodeId: String)
        case newIO(position: WorkflowPosition, snapToGrid: Bool)
    }

    /// A nil attachment is a sketch started on an empty IO. Never overwrite a
    /// different file if the gallery or the workflow changed during editing.
    public func canSaveStudioImage(to id: String, replacing attachment: WorkflowFileAttachment?) -> Bool {
        guard canEdit(id), let index = nodeIndex(id) else { return false }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "io", !node.hasUpstreamInput(in: preview.document) else { return false }
        if let attachment {
            let kind = attachment.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(attachment.url)
            return kind == .image && node.attachments.contains(attachment)
        }
        return node.attachments.isEmpty && node.ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    @discardableResult
    public mutating func saveStudioImage(
        png: Data, label: String, to destination: StudioImageDestination
    ) throws -> WorkflowNode {
        let fileName = String(WorkflowArchiveInspector.safeArchiveName(label).prefix(176)) + ".png"
        let input = try ImportedMediaInput.fromData(png, fileName: fileName, preferredMimeType: "image/png")
        switch destination {
        case let .currentIO(id, attachment):
            guard canSaveStudioImage(to: id, replacing: attachment), let index = nodeIndex(id) else {
                throw IOEditError.notEditableIO
            }
            if let attachment {
                guard let slot = preview.document.nodes[index].attachments.firstIndex(of: attachment) else {
                    throw IOEditError.invalidAttachmentIndex
                }
                try replaceAttachment(in: id, at: slot, with: input)
            } else {
                try addAttachments(to: id, inputs: [input])
            }
            return preview.document.nodes[index]
        case let .appendToIO(id):
            guard let index = nodeIndex(id) else { throw IOEditError.notEditableIO }
            try addAttachments(to: id, inputs: [input])
            return preview.document.nodes[index]
        case let .newIO(position, snapToGrid):
            var node = try makeNode(type: "io", position: position, label: label, ioKind: .image,
                                    aiMode: nil, snapToGrid: snapToGrid)
            let asset = input.makeAsset()
            try node.appendAttachment(asset: asset, kind: .image)
            assetsByURL[asset.url] = asset
            thumbnails[asset.url] = ThumbnailGenerator.makeThumbnail(for: png, mimeType: asset.mimeType)
            commitGraph(nodes: preview.document.nodes + [node])
            return node
        }
    }

    public enum StudioEditTask: String, CaseIterable, Sendable {
        case inpaint, erase, outpaint

        public var title: String {
            switch self {
            case .inpaint: "局部重绘"
            case .erase: "智能消除"
            case .outpaint: "自由扩图"
            }
        }
    }

    /// Stage both assets and the IO → AI branch before publishing one undoable edit.
    public mutating func addStudioEdit(
        task: StudioEditTask, basePNG: Data, maskPNG: Data, prompt: String, ratio: String?,
        modelID: String, catalog: ModelCatalog, sourceNodeID: String?, snapToGrid: Bool
    ) throws -> WorkflowNode {
        guard catalog.studioEditOptions.contains(where: { $0.id == modelID }) else {
            throw ModelSettingsError.message("请先在模型设置中启用支持蒙版编辑的图片模型。")
        }
        let source = preview.document.nodes.first { $0.id == sourceNodeID }
        let origin = source?.position ?? .init(x: 180, y: 180)
        let left = origin.x + (source?.width ?? 280) + 40
        var top = origin.y + 40
        // Repeated edits of the same source should not cover earlier branches.
        for node in preview.document.nodes.sorted(by: { $0.position.y < $1.position.y })
        where node.position.x < left + 640 && node.position.x + node.width > left - 20 {
            if node.position.y < top + 280 && node.position.y + node.height > top - 20 {
                top = node.position.y + node.height + 40
            }
        }
        var staged = self
        let base = try staged.saveStudioImage(
            png: basePNG, label: "\(task.title)底图",
            to: .newIO(position: .init(x: left, y: top), snapToGrid: snapToGrid)
        )
        let ai = try staged.addNodeAndConnect(
            from: base.id, type: "ai", position: .init(x: left + 340, y: top),
            label: task.title, snapToGrid: snapToGrid
        ).node
        let mask = try ImportedMediaInput.fromData(maskPNG, fileName: "\(task.rawValue)-mask.png", preferredMimeType: "image/png").makeAsset()
        staged.assetsByURL[mask.url] = mask
        try staged.switchAIMode(ai.id, to: .image, catalog: catalog)
        try staged.selectModel(modelID, for: ai.id, catalog: catalog)
        var patch: [String: JSONValue?] = [
            "imageTaskMode": .string(task.rawValue), "mask": .string(mask.url),
            "prompt": .string(prompt.trimmingCharacters(in: .whitespacesAndNewlines))
        ]
        if task == .outpaint, let ratio { patch["ratio"] = .string(ratio) }
        try staged.updateAIParameters(ai.id, patch: patch)

        let doc = staged.preview.document
        guard staged.preview.canExecuteSafely, let target = doc.nodes.first(where: { $0.id == ai.id }) else {
            throw ModelSettingsError.message("工作流存在缺失素材或不支持的节点，请先检查工作流。")
        }
        if let issue = ExecutionPayloadBuilder.preflightValidate(document: doc, targetNodeId: ai.id, catalog: catalog).first {
            throw ModelSettingsError.message(issue.message)
        }
        assetsByURL = staged.assetsByURL
        thumbnails = staged.thumbnails
        commitGraph(nodes: doc.nodes, edges: doc.edges)
        return target
    }

    /// Atomically creates a new node and connects `sourceNodeId` -> new node in a single undo step.
    @discardableResult
    public mutating func addNodeAndConnect(
        from sourceNodeId: String,
        type: String,
        position: WorkflowPosition,
        label: String? = nil,
        snapToGrid: Bool = true
    ) throws -> (node: WorkflowNode, edge: WorkflowEdge) {
        let normalized = type == "aiV3" ? "ai" : type
        guard normalized == "ai" || normalized == "io" else {
            throw CanvasEditError.unsupportedNodeType(type)
        }
        guard canEdit(sourceNodeId) else { throw CanvasEditError.locked }
        let pos = CanvasTopologyHelper.snap(position, enabled: snapToGrid)
        let newId = "\(normalized)_\(UUID().uuidString.prefix(8).lowercased())"
        var data: [String: JSONValue] = [:]
        if normalized == "io" {
            data["label"] = .string(label ?? "IO")
        } else {
            data["label"] = .string(label ?? "AI")
            data["model"] = .string("")
        }
        let ui: [String: JSONValue] = ["width": .int(280), "height": .int(260)]
        let node = WorkflowNode(id: newId, type: normalized, version: 1, position: pos, data: data, ui: ui)
        let nextNodes = preview.document.nodes + [node]
        try CanvasTopologyHelper.validateConnection(
            source: sourceNodeId,
            sourceHandle: "result",
            target: newId,
            targetHandle: "input",
            nodes: nextNodes,
            edges: preview.document.edges
        )
        let edge = WorkflowEdge(
            id: "edge_\(UUID().uuidString.prefix(8).lowercased())",
            source: sourceNodeId,
            target: newId,
            sourceHandle: "result",
            targetHandle: "input"
        )
        commitGraph(nodes: nextNodes, edges: preview.document.edges + [edge])
        return (node, edge)
    }

    public mutating func resizeNode(_ id: String, width: Double, height: Double, snapToGrid: Bool = true) {
        guard width.isFinite, height.isFinite else { return }
        let minW = 220.0
        let minH = 130.0
        let snappedW = snapToGrid ? max(minW, (width / CanvasTopologyHelper.gridSize).rounded() * CanvasTopologyHelper.gridSize) : max(minW, width)
        let snappedH = snapToGrid ? max(minH, (height / CanvasTopologyHelper.gridSize).rounded() * CanvasTopologyHelper.gridSize) : max(minH, height)
        editNode(id) { node in
            node.ui["width"] = .int(Int64(snappedW.rounded()))
            node.ui["height"] = .int(Int64(snappedH.rounded()))
        }
    }

    public mutating func setDisabled(_ ids: Set<String>, disabled: Bool) {
        var nodes = preview.document.nodes
        var changed = false
        for id in ids {
            guard canEdit(id), let idx = nodes.firstIndex(where: { $0.id == id }) else { continue }
            let currentlyDisabled = nodes[idx].data["disabled"]?.boolValue == true
            guard currentlyDisabled != disabled else { continue }
            if disabled {
                nodes[idx].data["disabled"] = .bool(true)
            } else {
                nodes[idx].data.removeValue(forKey: "disabled")
            }
            changed = true
        }
        if changed { commitGraph(nodes: nodes) }
    }

    public mutating func setGroupCollapsed(_ id: String, collapsed: Bool) {
        editNode(id) { node in
            guard node.normalizedType == "group" else { return }
            if collapsed {
                node.data["collapsed"] = .bool(true)
            } else {
                node.data.removeValue(forKey: "collapsed")
            }
        }
    }

    public mutating func setGroupColor(_ id: String, color: String?) {
        editNode(id) { node in
            guard node.normalizedType == "group" else { return }
            if let color, !color.isEmpty, color != "neutral" {
                node.data["groupColor"] = .string(color)
            } else {
                node.data.removeValue(forKey: "groupColor")
            }
        }
    }

    /// Assigns external unlocked nodes into an expanded unlocked group, converting coordinates into group-local space.
    public mutating func assignNodesToGroup(_ nodeIds: Set<String>, groupId: String) {
        var nodes = preview.document.nodes
        guard canEdit(groupId),
              let gIdx = nodes.firstIndex(where: { $0.id == groupId }),
              nodes[gIdx].normalizedType == "group",
              nodes[gIdx].data["collapsed"]?.boolValue != true else { return }

        let groupAbs = CanvasTopologyHelper.absolutePosition(of: groupId, in: nodes)
        var groupRight = nodes[gIdx].width
        var groupBottom = nodes[gIdx].height
        var changed = false

        for id in nodeIds {
            guard id != groupId, canEdit(id), let idx = nodes.firstIndex(where: { $0.id == id }) else { continue }
            guard nodes[idx].normalizedType != "group", nodes[idx].parentId != groupId else { continue }
            let absPos = CanvasTopologyHelper.absolutePosition(of: id, in: nodes)
            let localX = max(20.0, absPos.x - groupAbs.x)
            let localY = max(44.0, absPos.y - groupAbs.y)
            nodes[idx].position = WorkflowPosition(x: localX, y: localY)
            nodes[idx].ui["parentId"] = .string(groupId)
            nodes[idx].extraFields.removeValue(forKey: "parentId")
            groupRight = max(groupRight, localX + nodes[idx].width + 24)
            groupBottom = max(groupBottom, localY + nodes[idx].height + 24)
            changed = true
        }
        guard changed else { return }
        nodes[gIdx].ui["width"] = .int(Int64(groupRight.rounded()))
        nodes[gIdx].ui["height"] = .int(Int64(groupBottom.rounded()))
        commitGraph(nodes: nodes)
    }

    /// Releases child nodes from their parent group back into top-level canvas coordinates.
    public mutating func releaseNodesFromGroup(_ nodeIds: Set<String>) {
        var nodes = preview.document.nodes
        var changed = false
        for id in nodeIds {
            guard canEdit(id), let idx = nodes.firstIndex(where: { $0.id == id }),
                  nodes[idx].parentId != nil else { continue }
            let absPos = CanvasTopologyHelper.absolutePosition(of: id, in: nodes)
            nodes[idx].position = absPos
            nodes[idx].ui.removeValue(forKey: "parentId")
            nodes[idx].extraFields.removeValue(forKey: "parentId")
            changed = true
        }
        if changed { commitGraph(nodes: nodes) }
    }

    /// Fits an expanded unlocked group tightly around its direct children with standard padding.
    public mutating func fitGroupToContent(_ groupId: String) {
        var nodes = preview.document.nodes
        guard canEdit(groupId),
              let gIdx = nodes.firstIndex(where: { $0.id == groupId }),
              nodes[gIdx].normalizedType == "group",
              nodes[gIdx].data["collapsed"]?.boolValue != true else { return }
        let childIndices = nodes.indices.filter { nodes[$0].parentId == groupId }
        guard !childIndices.isEmpty else { return }

        let padX = 24.0
        let padTop = 48.0
        let padBottom = 24.0
        let minChildX = childIndices.map { nodes[$0].position.x }.min() ?? 0
        let minChildY = childIndices.map { nodes[$0].position.y }.min() ?? 0
        let shiftX = minChildX - padX
        let shiftY = minChildY - padTop
        nodes[gIdx].position = WorkflowPosition(x: nodes[gIdx].position.x + shiftX, y: nodes[gIdx].position.y + shiftY)
        var maxRight = 280.0
        var maxBottom = 180.0
        for ci in childIndices {
            nodes[ci].position = WorkflowPosition(x: nodes[ci].position.x - shiftX, y: nodes[ci].position.y - shiftY)
            maxRight = max(maxRight, nodes[ci].position.x + nodes[ci].width + padX)
            maxBottom = max(maxBottom, nodes[ci].position.y + nodes[ci].height + padBottom)
        }
        nodes[gIdx].ui["width"] = .int(Int64(maxRight.rounded()))
        nodes[gIdx].ui["height"] = .int(Int64(maxBottom.rounded()))
        commitGraph(nodes: nodes)
    }

    /// Connects multiple selected source nodes to a single target node in one atomic undo step.
    @discardableResult
    public mutating func connectBatch(sources: Set<String>, target: String) throws -> [WorkflowEdge] {
        guard canEdit(target) else { throw CanvasEditError.locked }
        var edges = preview.document.edges
        var created: [WorkflowEdge] = []
        let orderedSources = preview.document.nodes.filter { sources.contains($0.id) && $0.normalizedType != "group" && $0.isSupportedType }.map(\.id)
        for src in orderedSources {
            guard src != target, canEdit(src) else { continue }
            do {
                try CanvasTopologyHelper.validateConnection(
                    source: src,
                    sourceHandle: "result",
                    target: target,
                    targetHandle: "input",
                    nodes: preview.document.nodes,
                    edges: edges
                )
                let edge = WorkflowEdge(
                    id: "edge_\(UUID().uuidString.prefix(8).lowercased())",
                    source: src,
                    target: target,
                    sourceHandle: "result",
                    targetHandle: "input"
                )
                edges.append(edge)
                created.append(edge)
            } catch CanvasEditError.duplicateEdge {
                continue
            }
        }
        guard !created.isEmpty else { return [] }
        commitGraph(edges: edges)
        return created
    }

    /// Creates a new AI/IO node at `position` and connects all valid selected source nodes to it atomically.
    @discardableResult
    public mutating func addNodeAndConnectBatch(
        from sources: Set<String>,
        type: String,
        position: WorkflowPosition,
        snapToGrid: Bool = true
    ) throws -> (node: WorkflowNode, edges: [WorkflowEdge]) {
        let normalized = type == "aiV3" ? "ai" : type
        guard normalized == "ai" || normalized == "io" else {
            throw CanvasEditError.unsupportedNodeType(type)
        }
        let pos = CanvasTopologyHelper.snap(position, enabled: snapToGrid)
        let newId = "\(normalized)_\(UUID().uuidString.prefix(8).lowercased())"
        var data: [String: JSONValue] = ["label": .string(normalized == "io" ? "IO" : "AI")]
        if normalized == "ai" { data["model"] = .string("") }
        let node = WorkflowNode(id: newId, type: normalized, version: 1, position: pos, data: data, ui: ["width": .int(280), "height": .int(180)])
        let nextNodes = preview.document.nodes + [node]
        var nextEdges = preview.document.edges
        var created: [WorkflowEdge] = []
        let orderedSources = preview.document.nodes.filter { sources.contains($0.id) && $0.normalizedType != "group" && $0.isSupportedType }.map(\.id)
        for src in orderedSources where canEdit(src) {
            try CanvasTopologyHelper.validateConnection(
                source: src,
                sourceHandle: "result",
                target: newId,
                targetHandle: "input",
                nodes: nextNodes,
                edges: nextEdges
            )
            let edge = WorkflowEdge(
                id: "edge_\(UUID().uuidString.prefix(8).lowercased())",
                source: src,
                target: newId,
                sourceHandle: "result",
                targetHandle: "input"
            )
            nextEdges.append(edge)
            created.append(edge)
        }
        commitGraph(nodes: nextNodes, edges: nextEdges)
        return (node, created)
    }

    /// Creates a new node at `position` and connects it upstream into `targetNodeId` (`newNode -> targetNodeId`),
    /// used when dragging a wire out from a node's left INPUT port onto blank canvas.
    @discardableResult
    public mutating func addNodeAndConnectToTarget(
        target targetNodeId: String,
        type: String,
        position: WorkflowPosition,
        label: String? = nil,
        ioKind: IONodeKind? = nil,
        aiMode: AIPrimaryMode? = nil,
        snapToGrid: Bool = true
    ) throws -> (node: WorkflowNode, edge: WorkflowEdge) {
        let normalized = type.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard ["ai", "io"].contains(normalized) else { throw CanvasEditError.unsupportedNodeType(type) }
        guard preview.document.nodes.contains(where: { $0.id == targetNodeId }) else {
            throw CanvasEditError.missingNode(targetNodeId)
        }
        let snapped = CanvasTopologyHelper.snap(position, enabled: snapToGrid)
        let id = "node_\(UUID().uuidString.prefix(8).lowercased())"
        let defaultLabel = label ?? (normalized == "ai" ? "AI" : "IO")
        var data: [String: JSONValue] = ["label": .string(defaultLabel)]
        if normalized == "io" {
            data["text"] = .string("")
            if let ioKind { data["ioKind"] = .string(ioKind.rawValue) }
        } else if normalized == "ai", let aiMode {
            data["mode"] = .string(aiMode.rawValue)
            data[aiMode == .chat ? "systemPrompt" : "prompt"] = .string("")
        }
        let node = WorkflowNode(
            id: id,
            type: normalized,
            version: 1,
            position: snapped,
            data: data,
            ui: ["width": .double(280), "height": .double(260)]
        )
        var nextNodes = preview.document.nodes
        nextNodes.append(node)
        try CanvasTopologyHelper.validateConnection(
            source: node.id,
            sourceHandle: "result",
            target: targetNodeId,
            targetHandle: "input",
            nodes: nextNodes,
            edges: preview.document.edges
        )
        let edge = WorkflowEdge(
            id: "edge_\(UUID().uuidString.prefix(8).lowercased())",
            source: node.id,
            target: targetNodeId,
            sourceHandle: "result",
            targetHandle: "input"
        )
        var nextEdges = preview.document.edges
        nextEdges.append(edge)
        commitGraph(nodes: nextNodes, edges: nextEdges)
        return (node, edge)
    }

    /// Reorders incoming upstream slots/edges for an AI or downstream IO node within a specific modality
    /// (`image`, `text`, `video`, `audio`), updating `data.inputOrder[kind]` and syncing `@imageN` prompt bindings when applicable.
    public mutating func reorderIncomingSlots(
        for nodeId: String,
        kind: IONodeKind,
        orderedEdgeOrSlotIds: [String]
    ) throws {
        guard canEdit(nodeId), let idx = nodeIndex(nodeId) else { throw CanvasEditError.locked }
        let doc = preview.document
        let node = doc.nodes[idx]
        guard node.normalizedType == "ai" || node.normalizedType == "io" else { return }
        guard orderedEdgeOrSlotIds.count >= 2 else { return }

        let beforeRefs = (try? doc.referenceImages(for: node)) ?? []
        var nextDoc = doc
        var updated = node
        var orderObj = updated.data["inputOrder"]?.objectValue ?? [:]
        orderObj[kind.rawValue] = .array(orderedEdgeOrSlotIds.map { .string($0) })
        updated.data["inputOrder"] = .object(orderObj)
        nextDoc.nodes[idx] = updated

        if kind == .image && node.normalizedType == "ai" {
            let afterRefs = (try? nextDoc.referenceImages(for: updated)) ?? []
            if !beforeRefs.isEmpty && beforeRefs.count == afterRefs.count {
                for field in ["prompt", "systemPrompt"] {
                    try PromptBindings.update(&updated, field: field, text: updated.data[field]?.stringValue ?? "", previous: beforeRefs, current: afterRefs, reordering: true)
                }
                nextDoc.nodes[idx] = updated
            }
        }
        commitGraph(nodes: nextDoc.nodes)
    }

    /// Reorders incoming upstream edges for an AI node (updates `data.inputOrder` and keeps `@imageN` prompt bindings synchronized).
    public mutating func reorderIncomingEdges(for nodeId: String, from: Int, to: Int) throws {
        guard canEdit(nodeId), let idx = nodeIndex(nodeId) else { throw CanvasEditError.locked }
        let doc = preview.document
        let node = doc.nodes[idx]
        guard node.normalizedType == "ai" || node.normalizedType == "io" else { return }

        let incomingEdges = doc.edges.filter { $0.target == nodeId }
        guard incomingEdges.count >= 2 else { return }

        var orderedIds = incomingEdges.map(\.id)
        if let existing = node.data["inputOrder"]?.objectValue?["image"]?.arrayValue?.compactMap(\.stringValue), !existing.isEmpty {
            let valid = existing.filter { orderedIds.contains($0) }
            let missing = orderedIds.filter { !valid.contains($0) }
            orderedIds = valid + missing
        }
        guard orderedIds.indices.contains(from), orderedIds.indices.contains(to), from != to else { return }

        let moved = orderedIds.remove(at: from)
        orderedIds.insert(moved, at: to)
        try reorderIncomingSlots(for: nodeId, kind: .image, orderedEdgeOrSlotIds: orderedIds)
    }

    /// Backfills recorded generation parameters from a historical result back onto an AI node in one undoable step.
    public mutating func applyGenerationParameters(_ parameters: [String: String], to nodeId: String) {
        editNode(nodeId) { node in
            guard node.normalizedType == "ai" else { return }
            if let prompt = parameters["提示词"], !prompt.isEmpty {
                node.data[node.promptField] = .string(prompt)
            }
            if let ratio = parameters["比例"], !ratio.isEmpty {
                node.data["ratio"] = .string(ratio)
            }
            if let res = parameters["分辨率"], !res.isEmpty {
                node.data["imageResolution"] = .string(res)
            }
            if let vres = parameters["视频分辨率"], !vres.isEmpty {
                node.data["videoResolution"] = .string(vres)
            }
            if let nStr = parameters["数量"], let n = Int64(nStr), (1...8).contains(n) {
                node.data["n"] = .int(n)
            }
            if let durStr = parameters["时长"] {
                if durStr == "自动" {
                    node.data["duration"] = .int(-1)
                } else if let sec = Int64(durStr.replacingOccurrences(of: " 秒", with: "").trimmingCharacters(in: .whitespaces)) {
                    node.data["duration"] = .int(sec)
                }
            }
            if let fl = parameters["首尾帧"] {
                node.data["firstLastFrame"] = .bool(fl == "开启")
            }
            if let voice = parameters["音色"], !voice.isEmpty {
                node.data["voice"] = .string(voice)
            }
        }
    }

    public mutating func autoArrange(mode: CanvasLayoutMode, selectedIds: Set<String>? = nil) {
        var nodes = preview.document.nodes
        let edges = preview.document.edges
        let scopeIds: Set<String>
        if let selectedIds, selectedIds.count >= 2 {
            scopeIds = selectedIds
        } else {
            scopeIds = Set(nodes.filter { $0.parentId == nil }.map(\.id))
        }
        let targetIndices = nodes.indices.filter { scopeIds.contains(nodes[$0].id) && canEdit(nodes[$0].id) }
        guard targetIndices.count >= 2 else { return }

        let colGap: Double = mode == .compact ? 40 : 80
        let rowGap: Double = mode == .compact ? 24 : 40
        let targetIdSet = Set(targetIndices.map { nodes[$0].id })

        if mode == .grid {
            let cols = max(2, min(4, Int(ceil(sqrt(Double(targetIndices.count))))))
            let sorted = targetIndices.sorted {
                if abs(nodes[$0].position.y - nodes[$1].position.y) > 40 {
                    return nodes[$0].position.y < nodes[$1].position.y
                }
                return nodes[$0].position.x < nodes[$1].position.x
            }
            let originX = sorted.map { nodes[$0].position.x }.min() ?? 60
            let originY = sorted.map { nodes[$0].position.y }.min() ?? 60
            var curY = originY
            var row = 0
            while row * cols < sorted.count {
                var curX = originX
                var maxH = 0.0
                for c in 0..<cols {
                    let i = row * cols + c
                    guard i < sorted.count else { break }
                    let idx = sorted[i]
                    nodes[idx].position = CanvasTopologyHelper.snap(WorkflowPosition(x: curX, y: curY), enabled: true)
                    curX += nodes[idx].width + colGap
                    maxH = max(maxH, nodes[idx].height)
                }
                curY += maxH + rowGap
                row += 1
            }
            commitGraph(nodes: nodes)
            return
        }

        // Topological layered flow layout (Kahn's layering)
        var inDegree: [String: Int] = [:]
        var outgoing: [String: [String]] = [:]
        for id in targetIdSet { inDegree[id] = 0 }
        for edge in edges where targetIdSet.contains(edge.source) && targetIdSet.contains(edge.target) && edge.source != edge.target {
            outgoing[edge.source, default: []].append(edge.target)
            inDegree[edge.target, default: 0] += 1
        }
        var layerOf: [String: Int] = [:]
        var queue = targetIdSet.filter { (inDegree[$0] ?? 0) == 0 }.sorted()
        for id in queue { layerOf[id] = 0 }
        while !queue.isEmpty {
            let cur = queue.removeFirst()
            let curLayer = layerOf[cur] ?? 0
            for nxt in outgoing[cur] ?? [] {
                layerOf[nxt] = max(layerOf[nxt] ?? 0, curLayer + 1)
                inDegree[nxt, default: 0] -= 1
                if inDegree[nxt] == 0 { queue.append(nxt) }
            }
        }
        for id in targetIdSet where layerOf[id] == nil {
            layerOf[id] = 0
        }

        var columns: [Int: [Int]] = [:]
        for idx in targetIndices {
            columns[layerOf[nodes[idx].id] ?? 0, default: []].append(idx)
        }
        let originX = targetIndices.map { nodes[$0].position.x }.min() ?? 60
        let originY = targetIndices.map { nodes[$0].position.y }.min() ?? 60
        var curX = originX
        for layer in columns.keys.sorted() {
            let colIndices = (columns[layer] ?? []).sorted { nodes[$0].position.y < nodes[$1].position.y }
            var curY = originY
            var maxW = 0.0
            for idx in colIndices {
                nodes[idx].position = CanvasTopologyHelper.snap(WorkflowPosition(x: curX, y: curY), enabled: true)
                curY += nodes[idx].height + rowGap
                maxW = max(maxW, nodes[idx].width)
            }
            curX += maxW + colGap
        }
        commitGraph(nodes: nodes)
    }

    public mutating func alignNodes(_ ids: Set<String>, action: NodeAlignAction) {
        var nodes = preview.document.nodes
        let indices = nodes.indices.filter { ids.contains(nodes[$0].id) && canEdit(nodes[$0].id) }
        guard indices.count >= 2 else { return }

        switch action {
        case .alignLeft:
            let minX = indices.map { nodes[$0].position.x }.min() ?? 0
            for i in indices { nodes[i].position.x = minX }
        case .alignCenterX:
            let minX = indices.map { nodes[$0].position.x }.min() ?? 0
            let maxX = indices.map { nodes[$0].position.x + nodes[$0].width }.max() ?? 0
            let midX = (minX + maxX) / 2
            for i in indices { nodes[i].position.x = midX - nodes[i].width / 2 }
        case .alignRight:
            let maxX = indices.map { nodes[$0].position.x + nodes[$0].width }.max() ?? 0
            for i in indices { nodes[i].position.x = maxX - nodes[i].width }
        case .alignTop:
            let minY = indices.map { nodes[$0].position.y }.min() ?? 0
            for i in indices { nodes[i].position.y = minY }
        case .alignCenterY:
            let minY = indices.map { nodes[$0].position.y }.min() ?? 0
            let maxY = indices.map { nodes[$0].position.y + nodes[$0].height }.max() ?? 0
            let midY = (minY + maxY) / 2
            for i in indices { nodes[i].position.y = midY - nodes[i].height / 2 }
        case .alignBottom:
            let maxY = indices.map { nodes[$0].position.y + nodes[$0].height }.max() ?? 0
            for i in indices { nodes[i].position.y = maxY - nodes[i].height }
        case .distributeX:
            guard indices.count >= 3 else { return }
            let sorted = indices.sorted { nodes[$0].position.x < nodes[$1].position.x }
            let first = nodes[sorted.first!].position.x
            let lastRight = nodes[sorted.last!].position.x + nodes[sorted.last!].width
            let totalW = sorted.reduce(0.0) { $0 + nodes[$1].width }
            let gap = max(20.0, (lastRight - first - totalW) / Double(sorted.count - 1))
            var curX = first
            for i in sorted {
                nodes[i].position.x = curX
                curX += nodes[i].width + gap
            }
        case .distributeY:
            guard indices.count >= 3 else { return }
            let sorted = indices.sorted { nodes[$0].position.y < nodes[$1].position.y }
            let first = nodes[sorted.first!].position.y
            let lastBottom = nodes[sorted.last!].position.y + nodes[sorted.last!].height
            let totalH = sorted.reduce(0.0) { $0 + nodes[$1].height }
            let gap = max(20.0, (lastBottom - first - totalH) / Double(sorted.count - 1))
            var curY = first
            for i in sorted {
                nodes[i].position.y = curY
                curY += nodes[i].height + gap
            }
        }
        commitGraph(nodes: nodes)
    }

    public mutating func removeNodes(_ ids: Set<String>) throws {
        guard !ids.isEmpty else { return }
        let existingIds = Set(preview.document.nodes.map(\.id))
        let targetIds = ids.intersection(existingIds)
        guard !targetIds.isEmpty else { return }
        for id in targetIds {
            guard canEdit(id) else { throw CanvasEditError.locked }
        }

        let beforeDoc = preview.document
        var remainingNodes = beforeDoc.nodes.filter { !targetIds.contains($0.id) }

        // Detach children of deleted groups into absolute canvas coordinates
        for idx in remainingNodes.indices {
            if let parentId = remainingNodes[idx].parentId, targetIds.contains(parentId) {
                let abs = CanvasTopologyHelper.absolutePosition(of: remainingNodes[idx].id, in: beforeDoc.nodes)
                remainingNodes[idx].position = abs
                remainingNodes[idx].ui.removeValue(forKey: "parentId")
                remainingNodes[idx].extraFields.removeValue(forKey: "parentId")
            }
        }

        let removedEdges = beforeDoc.edges.filter { targetIds.contains($0.source) || targetIds.contains($0.target) }
        let remainingEdges = beforeDoc.edges.filter { !targetIds.contains($0.source) && !targetIds.contains($0.target) }

        var nextDoc = beforeDoc
        nextDoc.nodes = remainingNodes
        nextDoc.edges = remainingEdges

        // Clean prompt bindings on surviving AI nodes whose incoming edges were removed
        let affectedAIIds = Set(removedEdges.map(\.target)).subtracting(targetIds)
        for aiId in affectedAIIds {
            guard let idx = nextDoc.nodes.firstIndex(where: { $0.id == aiId }),
                  nextDoc.nodes[idx].normalizedType == "ai" else { continue }
            let removedEdgeIds = Set(removedEdges.filter { $0.target == aiId }.map(\.id))
            let beforeRefs = (try? beforeDoc.referenceImages(for: beforeDoc.nodes.first { $0.id == aiId }!)) ?? []
            let afterRefs = (try? nextDoc.referenceImages(for: nextDoc.nodes[idx])) ?? []
            let removingSlots = Set(beforeRefs.filter { ref in
                removedEdgeIds.contains(ref.id.components(separatedBy: "/").first ?? "")
            }.map(\.id))
            if !removingSlots.isEmpty {
                var updatedAI = nextDoc.nodes[idx]
                for field in ["prompt", "systemPrompt"] {
                    let key = field == "systemPrompt" ? "systemPromptRefs" :
                        (updatedAI.data["promptRefs"] == nil && updatedAI.data["promptImageRefs"] != nil ? "promptImageRefs" : "promptRefs")
                    if updatedAI.data[key]?.arrayValue?.isEmpty == false {
                        try? PromptBindings.update(
                            &updatedAI,
                            field: field,
                            text: updatedAI.data[field]?.stringValue ?? "",
                            previous: beforeRefs,
                            current: afterRefs,
                            reordering: true,
                            removingIDs: removingSlots
                        )
                    }
                }
                nextDoc.nodes[idx] = updatedAI
            }
        }

        commitGraph(nodes: nextDoc.nodes, edges: nextDoc.edges)
    }

    public func copyNodes(_ ids: Set<String>) -> WorkflowClipboardPayload {
        guard !ids.isEmpty else { return WorkflowClipboardPayload(nodes: [], edges: []) }
        var includedIds = Set<String>()
        var queue = Array(ids)
        while !queue.isEmpty {
            let current = queue.removeFirst()
            guard includedIds.insert(current).inserted else { continue }
            // Include child nodes inside copied groups
            for child in preview.document.nodes where child.parentId == current {
                queue.append(child.id)
            }
        }
        let copiedNodes = preview.document.nodes.filter { includedIds.contains($0.id) && $0.isSupportedType }
        let finalIds = Set(copiedNodes.map(\.id))
        let copiedEdges = preview.document.edges.filter { finalIds.contains($0.source) && finalIds.contains($0.target) }
        return WorkflowClipboardPayload(nodes: copiedNodes, edges: copiedEdges)
    }

    @discardableResult
    public mutating func pasteNodes(
        _ payload: WorkflowClipboardPayload,
        offset: WorkflowPosition = WorkflowPosition(x: 40, y: 40),
        snapToGrid: Bool = true
    ) -> [String] {
        guard !payload.nodes.isEmpty else { return [] }
        let copiedIds = Set(payload.nodes.map(\.id))
        var nodeIdMap: [String: String] = [:]
        for node in payload.nodes {
            let prefix = node.normalizedType == "group" ? "group" : node.normalizedType
            nodeIdMap[node.id] = "\(prefix)_\(UUID().uuidString.prefix(8).lowercased())"
        }
        var edgeIdMap: [String: String] = [:]
        for edge in payload.edges {
            edgeIdMap[edge.id] = "edge_\(UUID().uuidString.prefix(8).lowercased())"
        }

        var newNodes: [WorkflowNode] = []
        for original in payload.nodes {
            guard let newId = nodeIdMap[original.id] else { continue }
            var copy = original
            copy.id = newId
            copy.data.removeValue(forKey: "locked")
            if let parentId = original.parentId, let mappedParent = nodeIdMap[parentId], copiedIds.contains(parentId) {
                copy.ui["parentId"] = .string(mappedParent)
                copy.extraFields.removeValue(forKey: "parentId")
            } else {
                copy.ui.removeValue(forKey: "parentId")
                copy.extraFields.removeValue(forKey: "parentId")
                copy.position = CanvasTopologyHelper.snap(
                    WorkflowPosition(x: original.position.x + offset.x, y: original.position.y + offset.y),
                    enabled: snapToGrid
                )
            }
            // Remap edge IDs inside promptRefs / promptImageRefs / systemPromptRefs
            for refKey in ["promptRefs", "promptImageRefs", "systemPromptRefs"] {
                if var list = copy.data[refKey]?.arrayValue {
                    for i in list.indices {
                        if var obj = list[i].objectValue {
                            for idField in ["id", "slotId"] {
                                if let oldSlot = obj[idField]?.stringValue {
                                    let parts = oldSlot.split(separator: "/", maxSplits: 1).map(String.init)
                                    if parts.count == 2, let mappedEdge = edgeIdMap[parts[0]] {
                                        obj[idField] = .string("\(mappedEdge)/\(parts[1])")
                                    }
                                }
                            }
                            list[i] = .object(obj)
                        }
                    }
                    copy.data[refKey] = .array(list)
                }
            }
            newNodes.append(copy)
        }

        var newEdges: [WorkflowEdge] = []
        for original in payload.edges {
            guard let newId = edgeIdMap[original.id],
                  let newSource = nodeIdMap[original.source],
                  let newTarget = nodeIdMap[original.target] else { continue }
            var copy = original
            copy.id = newId
            copy.source = newSource
            copy.target = newTarget
            newEdges.append(copy)
        }

        commitGraph(
            nodes: preview.document.nodes + newNodes,
            edges: preview.document.edges + newEdges
        )
        return newNodes.map(\.id)
    }

    @discardableResult
    public mutating func connect(
        source: String,
        sourceHandle: String = "result",
        target: String,
        targetHandle: String = "input"
    ) throws -> WorkflowEdge {
        guard canEdit(source), canEdit(target) else {
            throw CanvasEditError.locked
        }
        try CanvasTopologyHelper.validateConnection(
            source: source,
            sourceHandle: sourceHandle,
            target: target,
            targetHandle: targetHandle,
            nodes: preview.document.nodes,
            edges: preview.document.edges
        )
        let edge = WorkflowEdge(
            id: "edge_\(UUID().uuidString.prefix(8).lowercased())",
            source: source,
            target: target,
            sourceHandle: sourceHandle,
            targetHandle: targetHandle
        )
        commitGraph(edges: preview.document.edges + [edge])
        return edge
    }

    public mutating func disconnect(edgeId: String) throws {
        guard let edge = preview.document.edges.first(where: { $0.id == edgeId }) else {
            throw CanvasEditError.edgeNotFound(edgeId)
        }
        guard canEdit(edge.source) || canEdit(edge.target) else {
            throw CanvasEditError.locked
        }
        let beforeDoc = preview.document
        var nextDoc = beforeDoc
        nextDoc.edges.removeAll { $0.id == edgeId }

        if let aiIndex = nextDoc.nodes.firstIndex(where: { $0.id == edge.target }),
           nextDoc.nodes[aiIndex].normalizedType == "ai" {
            let beforeRefs = (try? beforeDoc.referenceImages(for: beforeDoc.nodes[aiIndex])) ?? []
            let afterRefs = (try? nextDoc.referenceImages(for: nextDoc.nodes[aiIndex])) ?? []
            let removingSlots = Set(beforeRefs.filter {
                $0.id.hasPrefix("\(edgeId)/")
            }.map(\.id))
            if !removingSlots.isEmpty {
                guard canEdit(edge.target) else { throw CanvasEditError.locked }
                var updatedAI = nextDoc.nodes[aiIndex]
                for field in ["prompt", "systemPrompt"] {
                    let key = field == "systemPrompt" ? "systemPromptRefs" :
                        (updatedAI.data["promptRefs"] == nil && updatedAI.data["promptImageRefs"] != nil ? "promptImageRefs" : "promptRefs")
                    if updatedAI.data[key]?.arrayValue?.isEmpty == false {
                        try? PromptBindings.update(
                            &updatedAI,
                            field: field,
                            text: updatedAI.data[field]?.stringValue ?? "",
                            previous: beforeRefs,
                            current: afterRefs,
                            reordering: true,
                            removingIDs: removingSlots
                        )
                    }
                }
                nextDoc.nodes[aiIndex] = updatedAI
            }
        }
        commitGraph(nodes: nextDoc.nodes, edges: nextDoc.edges)
    }

    @discardableResult
    public mutating func groupNodes(_ ids: Set<String>, title: String = "节点组") throws -> WorkflowNode {
        let members = preview.document.nodes.filter {
            ids.contains($0.id) && $0.normalizedType != "group" && canEdit($0.id)
        }
        guard !members.isEmpty else { throw CanvasEditError.invalidGroupSelection }

        var minX = Double.infinity
        var minY = Double.infinity
        var maxX = -Double.infinity
        var maxY = -Double.infinity
        var absMap: [String: WorkflowPosition] = [:]
        for member in members {
            let abs = CanvasTopologyHelper.absolutePosition(of: member.id, in: preview.document.nodes)
            absMap[member.id] = abs
            minX = min(minX, abs.x)
            minY = min(minY, abs.y)
            maxX = max(maxX, abs.x + member.width)
            maxY = max(maxY, abs.y + member.height)
        }

        let padX = 32.0
        let padTop = 52.0
        let padBottom = 32.0
        let groupOrigin = WorkflowPosition(x: minX - padX, y: minY - padTop)
        let groupWidth = max(360.0, (maxX - minX) + padX * 2)
        let groupHeight = max(240.0, (maxY - minY) + padTop + padBottom)

        let groupId = "group_\(UUID().uuidString.prefix(8).lowercased())"
        let groupNode = WorkflowNode(
            id: groupId,
            type: "group",
            version: 1,
            position: groupOrigin,
            data: ["title": .string(title)],
            ui: ["width": .double(groupWidth), "height": .double(groupHeight)]
        )

        var nodes = preview.document.nodes
        let memberIds = Set(members.map(\.id))
        for i in nodes.indices where memberIds.contains(nodes[i].id) {
            if let abs = absMap[nodes[i].id] {
                nodes[i].position = WorkflowPosition(x: abs.x - groupOrigin.x, y: abs.y - groupOrigin.y)
            }
            nodes[i].ui["parentId"] = .string(groupId)
            nodes[i].extraFields.removeValue(forKey: "parentId")
        }
        // Insert group before its children so serialization matches React Flow parent-before-child order
        nodes.insert(groupNode, at: 0)
        commitGraph(nodes: nodes)
        return groupNode
    }

    public mutating func ungroup(_ groupId: String) throws {
        guard let group = preview.document.nodes.first(where: { $0.id == groupId && $0.normalizedType == "group" }) else {
            throw CanvasEditError.missingNode(groupId)
        }
        guard canEdit(groupId) else { throw CanvasEditError.locked }
        var nodes = preview.document.nodes
        for i in nodes.indices where nodes[i].parentId == groupId {
            let abs = CanvasTopologyHelper.absolutePosition(of: nodes[i].id, in: preview.document.nodes)
            nodes[i].position = abs
            nodes[i].ui.removeValue(forKey: "parentId")
            nodes[i].extraFields.removeValue(forKey: "parentId")
        }
        nodes.removeAll { $0.id == group.id }
        let edges = preview.document.edges.filter { $0.source != groupId && $0.target != groupId }
        commitGraph(nodes: nodes, edges: edges)
    }

    // MARK: - M1.1 & M1.3 AI Model & Parameter Editing

    @discardableResult
    public mutating func selectModel(_ route: String, for id: String, catalog: ModelCatalog) throws -> [AIParameterIncompatibility] {
        guard canEdit(id), let index = nodeIndex(id), preview.document.nodes[index].normalizedType == "ai" else {
            throw ModelSettingsError.message("无法修改这个节点的模型。")
        }
        let node = preview.document.nodes[index]
        guard let option = catalog.options(for: node).first(where: { $0.id == route }) else {
            throw ModelSettingsError.message("模型不可用，请检查连接、启用状态和节点类型。")
        }
        guard node.data["model"]?.stringValue != route else { return node.incompatibleAIParameters() }
        var updated = node
        updated.data["model"] = .string(route)
        updated.data["mode"] = .string(option.kind.rawValue)
        var modes = node.data["_modeModels"]?.objectValue ?? [:]
        modes[option.kind.category] = .string(route)
        updated.data["_modeModels"] = .object(modes)
        if option.kind.category == "image", let images = try? preview.document.referenceImages(for: node),
           images.count > 9, (try? preview.document.referenceImages(for: updated)) == nil {
            throw ModelSettingsError.message("新模型最多支持 9 张参考图，请先减少输入图片。")
        }
        var nodes = preview.document.nodes
        nodes[index] = updated
        commitGraph(nodes: nodes)
        return updated.incompatibleAIParameters()
    }

    @discardableResult
    public mutating func switchAIMode(_ id: String, to mode: AIPrimaryMode, catalog: ModelCatalog? = nil) throws -> [AIParameterIncompatibility] {
        guard canEdit(id), let index = nodeIndex(id) else { throw ModelSettingsError.message("节点已锁定，无法切换模式。") }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "ai" else { throw ModelSettingsError.message("只有 AI 节点支持模式切换。") }

        let oldCategory = node.aiPrimaryMode.rawValue
        let targetCategory = mode.rawValue
        if oldCategory == targetCategory && node.data["mode"]?.stringValue != nil {
            return node.incompatibleAIParameters()
        }

        var updated = node
        var modeModels = node.data["_modeModels"]?.objectValue ?? [:]
        if let currentModel = node.data["model"]?.stringValue, !currentModel.isEmpty {
            modeModels[oldCategory] = .string(currentModel)
        }
        updated.data["_modeModels"] = .object(modeModels)

        let restoredRoute = modeModels[targetCategory]?.stringValue ?? ""
        if !restoredRoute.isEmpty {
            updated.data["model"] = .string(restoredRoute)
            if let catalog, let opt = catalog.options.first(where: { $0.id == restoredRoute && $0.kind.category == targetCategory }) {
                updated.data["mode"] = .string(opt.kind.rawValue)
            } else {
                updated.data["mode"] = .string(targetCategory)
            }
        } else {
            updated.data["mode"] = .string(targetCategory)
            updated.data["model"] = .string("")
        }

        var nodes = preview.document.nodes
        nodes[index] = updated
        commitGraph(nodes: nodes)
        return updated.incompatibleAIParameters()
    }

    public mutating func updateAIParameters(_ id: String, patch: [String: JSONValue?]) throws {
        guard canEdit(id), let index = nodeIndex(id) else { throw ModelSettingsError.message("节点已锁定，无法修改参数。") }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "ai" else { throw ModelSettingsError.message("只有 AI 节点支持参数配置。") }
        var updated = node
        for (key, maybeValue) in patch {
            if let value = maybeValue {
                updated.data[key] = value
            } else {
                updated.data.removeValue(forKey: key)
            }
        }
        guard updated != node else { return }
        var nodes = preview.document.nodes
        nodes[index] = updated
        commitGraph(nodes: nodes)
    }

    public mutating func updateStoryBible(cards: [WorkflowStoryCard], selected: Set<String>, for nodeId: String) throws {
        guard canEdit(nodeId), let index = nodeIndex(nodeId),
              preview.document.nodes[index].normalizedType == "ai", cards.allSatisfy(\.valid) else {
            throw ModelSettingsError.message("请检查节点权限及设定卡的名称和特征。")
        }
        let previous = preview.document.storyCards
        let previousById = Dictionary(previous.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let previousIds = Set(previousById.keys)
        let currentIds = Set(cards.map(\.id))
        let removed = previousIds.subtracting(currentIds)
        let updated = Set(cards.filter { previousById[$0.id] != nil && previousById[$0.id] != $0 }.map(\.id))
        let changedIds = removed.union(updated)
        var nodes = preview.document.nodes
        if nodes.contains(where: { !$0.storyCardIds.isDisjoint(with: changedIds) && !canEdit($0.id) }) {
            throw ModelSettingsError.message("有锁定节点引用了即将更改的设定，请先解除相应节点的锁定。")
        }
        for i in nodes.indices where nodes[i].normalizedType == "ai" {
            let originalIds = nodes[i].storyCardIds
            let explicitlyBound = i == index
            guard explicitlyBound || !originalIds.isDisjoint(with: changedIds) else { continue }
            let newIds = explicitlyBound ? selected.intersection(currentIds) : originalIds.subtracting(removed)
            let externalIds = originalIds.subtracting(previousIds).subtracting(currentIds)
            let survivingCards = cards.filter { newIds.contains($0.id) }
            var contextLines = survivingCards.map(\.contextLine)
            if !externalIds.isEmpty || (originalIds.isEmpty && selected.isEmpty) {
                let localLines = Set(previous.filter { originalIds.contains($0.id) }.map(\.contextLine))
                let existing = (nodes[i].data["storyBibleContext"]?.stringValue ?? "").components(separatedBy: "\n")
                contextLines += existing.filter { !$0.isEmpty && !localLines.contains($0) }
            }
            let orderedIds = survivingCards.map(\.id) + externalIds.sorted()
            nodes[i].data["storyBibleIds"] = orderedIds.isEmpty ? nil : .array(orderedIds.map(JSONValue.string))
            nodes[i].data["storyBibleContext"] = contextLines.isEmpty ? nil : .string(contextLines.joined(separator: "\n"))
        }
        var metadata = preview.document.metadata ?? [:]
        metadata["storyBibleCards"] = cards.isEmpty ? nil : try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(cards))
        if !metadata.isEmpty || preview.document.metadata != nil {
            commitGraph(nodes: nodes, metadata: metadata)
        } else {
            commitGraph(nodes: nodes)
        }
    }

    public mutating func resetIncompatibleAIParameters(_ id: String) throws {
        guard canEdit(id), let index = nodeIndex(id) else { throw ModelSettingsError.message("节点已锁定，无法重置参数。") }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "ai" else { return }
        let warnings = node.incompatibleAIParameters()
        guard !warnings.isEmpty else { return }

        var updated = node
        for warning in warnings {
            switch warning.key {
            case "imageResolution":
                updated.data["imageResolution"] = .string("auto")
            case "n":
                updated.data["n"] = .int(1)
            case "duration":
                let fallback = updated.videoCapabilities.durationValues.first ?? 5
                updated.data["duration"] = .int(Int64(fallback))
            case "ratio":
                updated.data["ratio"] = .string(updated.videoCapabilities.ratios.first ?? "auto")
            case "videoResolution":
                if let first = updated.videoCapabilities.resolutions.first {
                    updated.data["videoResolution"] = .string(first)
                } else {
                    updated.data.removeValue(forKey: "videoResolution")
                }
            case "firstLastFrame":
                updated.data["firstLastFrame"] = .bool(false)
            case "watermark":
                updated.data.removeValue(forKey: "watermark")
            case "generateAudio":
                updated.data.removeValue(forKey: "generateAudio")
            default:
                break
            }
        }
        guard updated != node else { return }
        var nodes = preview.document.nodes
        nodes[index] = updated
        commitGraph(nodes: nodes)
    }

    // MARK: - M1.2 IO Input Editing

    public mutating func updateIOText(_ id: String, text: String) throws {
        guard canEdit(id), let index = nodeIndex(id) else { throw IOEditError.locked }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "io", !node.hasUpstreamInput(in: preview.document) else {
            throw IOEditError.notEditableIO
        }
        guard !WorkflowInspector.isLocalAssetURL(text) else {
            throw IOEditError.unsupportedFile(text)
        }
        if let existingKind = node.ioKind, existingKind.isMedia, !node.attachments.isEmpty {
            throw IOEditError.kindMismatch(expected: existingKind, actual: .text)
        }
        guard text != node.ioText else { return }
        var updated = node
        updated.data["text"] = .string(text)
        if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            updated.data["ioKind"] = .string(IONodeKind.text.rawValue)
        } else if updated.attachments.isEmpty, updated.data["ioKind"]?.stringValue == IONodeKind.text.rawValue {
            updated.data["ioKind"] = .string(IONodeKind.text.rawValue)
        }
        var nodes = preview.document.nodes
        nodes[index] = updated
        commitGraph(nodes: nodes)
    }

    public mutating func setIOKind(_ id: String, to targetKind: IONodeKind, forceClear: Bool = false) throws {
        guard canEdit(id), let index = nodeIndex(id) else { throw IOEditError.locked }
        let document = preview.document
        let node = document.nodes[index]
        guard node.normalizedType == "io", !node.hasUpstreamInput(in: document) else {
            throw IOEditError.notEditableIO
        }
        let currentKind = node.ioKind
        if currentKind == targetKind && node.data["ioKind"]?.stringValue == targetKind.rawValue {
            return
        }

        let hasText = !node.ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasFiles = !node.attachments.isEmpty
        let hasIncompatibleContent = (targetKind == .text && hasFiles)
            || (targetKind.isMedia && (hasText || (hasFiles && currentKind != nil && currentKind != targetKind)))

        if hasIncompatibleContent {
            if hasFiles {
                var allUsages: [ReferencedAttachmentUsage] = []
                for idx in node.attachments.indices {
                    allUsages.append(contentsOf: downstreamReferences(for: id, attachmentIndex: idx))
                }
                if !allUsages.isEmpty && !forceClear {
                    let firstFile = node.attachments.first?.name ?? "附件"
                    throw IOEditError.attachmentReferenced(fileName: firstFile, usages: allUsages)
                }
            }
            if !forceClear, let currentKind {
                throw IOEditError.kindSwitchWouldClearContent(current: currentKind)
            }
        }

        var next = document
        var updated = node
        if hasIncompatibleContent {
            updated.clearIOContent(keepKind: targetKind)
        } else {
            updated.data["ioKind"] = .string(targetKind.rawValue)
        }
        next.nodes[index] = updated

        if hasIncompatibleContent && hasFiles {
            let removedSlotIDs = Set(slotIDsForAllAttachments(of: node, in: document))
            try applyDownstreamRebindAfterRemoval(
                sourceID: id,
                removingSlotIDs: removedSlotIDs,
                from: document,
                to: &next
            )
        }
        commitGraph(nodes: next.nodes)
    }

    @discardableResult
    public mutating func addAttachments(to id: String, inputs: [ImportedMediaInput]) throws -> [InspectedArchiveAsset] {
        guard !inputs.isEmpty else { return [] }
        guard canEdit(id), let index = nodeIndex(id) else { throw IOEditError.locked }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "io", !node.hasUpstreamInput(in: preview.document) else {
            throw IOEditError.notEditableIO
        }

        let firstKind = inputs[0].kind
        for input in inputs where input.kind != firstKind {
            throw IOEditError.kindMismatch(expected: firstKind, actual: input.kind)
        }
        if let existingKind = node.ioKind, existingKind != firstKind {
            let hasContent = existingKind == .text
                ? !node.ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                : !node.attachments.isEmpty
            if hasContent {
                throw IOEditError.kindMismatch(expected: existingKind, actual: firstKind)
            }
        }

        var updated = node
        var createdAssets: [InspectedArchiveAsset] = []
        var createdThumbs: [String: CGImage] = [:]
        for input in inputs {
            let asset = input.makeAsset()
            try updated.appendAttachment(asset: asset, kind: input.kind)
            createdAssets.append(asset)
            if let thumb = ThumbnailGenerator.makeThumbnail(for: asset.data, mimeType: asset.mimeType) {
                createdThumbs[asset.url] = thumb
            }
        }

        for asset in createdAssets { assetsByURL[asset.url] = asset }
        for (url, thumb) in createdThumbs { thumbnails[url] = thumb }
        var nodes = preview.document.nodes
        nodes[index] = updated
        commitGraph(nodes: nodes)
        return createdAssets
    }

    @discardableResult
    public mutating func replaceAttachment(in id: String, at attachmentIndex: Int, with input: ImportedMediaInput) throws -> InspectedArchiveAsset {
        guard canEdit(id), let index = nodeIndex(id) else { throw IOEditError.locked }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "io", !node.hasUpstreamInput(in: preview.document) else {
            throw IOEditError.notEditableIO
        }
        let files = node.attachments
        guard files.indices.contains(attachmentIndex) else { throw IOEditError.invalidAttachmentIndex }

        if let existingKind = node.ioKind, existingKind.isMedia, existingKind != input.kind, files.count > 1 {
            throw IOEditError.kindMismatch(expected: existingKind, actual: input.kind)
        }

        let asset = input.makeAsset()
        var updated = node
        try updated.replaceAttachment(at: attachmentIndex, asset: asset, kind: input.kind)

        assetsByURL[asset.url] = asset
        if let thumb = ThumbnailGenerator.makeThumbnail(for: asset.data, mimeType: asset.mimeType) {
            thumbnails[asset.url] = thumb
        }
        var nodes = preview.document.nodes
        nodes[index] = updated
        commitGraph(nodes: nodes)
        return asset
    }

    public func downstreamReferences(for id: String, attachmentIndex: Int) -> [ReferencedAttachmentUsage] {
        guard let index = nodeIndex(id) else { return [] }
        let document = preview.document
        let node = document.nodes[index]
        let files = node.attachments
        guard files.indices.contains(attachmentIndex) else { return [] }
        let file = files[attachmentIndex]

        let outgoingEdges = document.edges.filter { $0.source == id }
        var usages: [ReferencedAttachmentUsage] = []
        for edge in outgoingEdges {
            guard let targetNode = document.nodes.first(where: { $0.id == edge.target }) else { continue }
            let slotId = "\(edge.id)/f\(file.id)"
            usages.append(contentsOf: PromptBindings.usages(in: targetNode, slotIDs: [slotId]))
        }
        return usages
    }

    public mutating func removeAttachment(in id: String, at attachmentIndex: Int, force: Bool = false) throws {
        guard canEdit(id), let index = nodeIndex(id) else { throw IOEditError.locked }
        let document = preview.document
        let sourceNode = document.nodes[index]
        guard sourceNode.normalizedType == "io", !sourceNode.hasUpstreamInput(in: document) else {
            throw IOEditError.notEditableIO
        }
        let files = sourceNode.attachments
        guard files.indices.contains(attachmentIndex) else { throw IOEditError.invalidAttachmentIndex }

        let usages = downstreamReferences(for: id, attachmentIndex: attachmentIndex)
        if !usages.isEmpty && !force {
            throw IOEditError.attachmentReferenced(fileName: files[attachmentIndex].name, usages: usages)
        }

        var next = document
        let removedFile = try next.nodes[index].removeAttachment(at: attachmentIndex)

        let outgoingEdges = document.edges.filter { $0.source == id }
        let removedSlotIDs = Set(outgoingEdges.map { "\($0.id)/f\(removedFile.id)" })
        try applyDownstreamRebindAfterRemoval(
            sourceID: id,
            removingSlotIDs: removedSlotIDs,
            from: document,
            to: &next
        )
        commitGraph(nodes: next.nodes)
    }

    private func slotIDsForAllAttachments(of node: WorkflowNode, in document: WorkflowDocument) -> [String] {
        let outgoing = document.edges.filter { $0.source == node.id }
        var slots: [String] = []
        for edge in outgoing {
            for file in node.attachments {
                slots.append("\(edge.id)/f\(file.id)")
            }
        }
        return slots
    }

    private func applyDownstreamRebindAfterRemoval(
        sourceID: String,
        removingSlotIDs: Set<String>,
        from beforeDoc: WorkflowDocument,
        to afterDoc: inout WorkflowDocument
    ) throws {
        let targets = Set(beforeDoc.edges.filter { $0.source == sourceID }.map(\.target))
        for target in targets {
            guard let position = afterDoc.nodes.firstIndex(where: { $0.id == target }) else { continue }
            let ai = beforeDoc.nodes[position]
            guard ai.normalizedType == "ai" else { continue }
            let usages = PromptBindings.usages(in: ai, slotIDs: removingSlotIDs)
            let beforeRefs = (try? beforeDoc.referenceImages(for: ai)) ?? []
            let afterRefs = (try? afterDoc.referenceImages(for: ai)) ?? []
            guard !usages.isEmpty || !ai.promptReferences.isEmpty || ai.data["systemPromptRefs"]?.arrayValue?.isEmpty == false else {
                continue
            }
            guard canEdit(target) else { throw IOEditError.locked }
            var updated = ai
            for field in ["prompt", "systemPrompt"] {
                let text = ai.data[field]?.stringValue ?? ""
                let key = field == "systemPrompt" ? "systemPromptRefs" :
                    (ai.data["promptRefs"] == nil && ai.data["promptImageRefs"] != nil ? "promptImageRefs" : "promptRefs")
                if ai.data[key]?.arrayValue?.isEmpty == false {
                    try PromptBindings.update(
                        &updated,
                        field: field,
                        text: text,
                        previous: beforeRefs,
                        current: afterRefs,
                        reordering: true,
                        removingIDs: removingSlotIDs
                    )
                }
            }
            afterDoc.nodes[position] = updated
        }
    }

    public mutating func reorderAttachments(_ id: String, from: Int, to: Int) throws {
        guard canEdit(id), let index = nodeIndex(id) else { throw ImageEditError.locked }
        let document = preview.document
        let source = document.nodes[index]
        guard source.normalizedType == "io", !source.hasUpstreamInput(in: document) else {
            throw ImageEditError.unsupported
        }
        guard from != to else { return }

        if (try? source.imageFiles()) != nil {
            try reorderImages(id, from: from, to: to, allowOtherTargets: true)
            return
        }

        var nodes = document.nodes
        try nodes[index].reorderAttachments(from: from, to: to)
        commitGraph(nodes: nodes)
    }

    /// Atomically moves an attachment from an editable source IO node into a brand-new standalone IO node
    /// at `position` (and optionally wires `newIO -> targetAIId` when dropped onto an AI node).
    @discardableResult
    public mutating func moveAttachmentToNewIONode(
        from sourceNodeId: String,
        attachmentIndex: Int,
        at position: WorkflowPosition,
        connectToAI targetAIId: String? = nil,
        snapToGrid: Bool = true
    ) throws -> WorkflowNode {
        guard canEdit(sourceNodeId), let srcIdx = nodeIndex(sourceNodeId) else { throw IOEditError.locked }
        let doc = preview.document
        let source = doc.nodes[srcIdx]
        guard source.normalizedType == "io", !source.hasUpstreamInput(in: doc) else {
            throw IOEditError.notEditableIO
        }
        let files = source.attachments
        guard files.indices.contains(attachmentIndex) else { throw IOEditError.invalidAttachmentIndex }
        let file = files[attachmentIndex]
        let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
        let asset = assetsByURL[file.url] ?? InspectedArchiveAsset(
            url: file.url,
            entry: "assets/\(file.name)",
            fileName: file.name,
            mimeType: file.mimeType ?? (kind == .video ? "video/mp4" : (kind == .audio ? "audio/mpeg" : "image/png")),
            data: Data()
        )

        var nextNodes = doc.nodes
        var updatedSource = source
        _ = try updatedSource.removeAttachment(at: attachmentIndex)
        nextNodes[srcIdx] = updatedSource

        let snapped = CanvasTopologyHelper.snap(position, enabled: snapToGrid)
        let newId = "node_\(UUID().uuidString.prefix(8).lowercased())"
        let baseName = URL(fileURLWithPath: file.name).deletingPathExtension().lastPathComponent
        var newNode = WorkflowNode(
            id: newId,
            type: "io",
            version: 1,
            position: snapped,
            data: ["label": .string(baseName.isEmpty ? "IO" : baseName), "ioKind": .string(kind.rawValue)],
            ui: ["width": .double(280), "height": .double(260)]
        )
        try newNode.appendAttachment(asset: asset, kind: kind)
        nextNodes.append(newNode)

        var nextEdges = doc.edges
        if let targetAIId, nextNodes.contains(where: { $0.id == targetAIId }) {
            try CanvasTopologyHelper.validateConnection(
                source: newNode.id,
                sourceHandle: "result",
                target: targetAIId,
                targetHandle: "input",
                nodes: nextNodes,
                edges: nextEdges
            )
            nextEdges.append(WorkflowEdge(
                id: "edge_\(UUID().uuidString.prefix(8).lowercased())",
                source: newNode.id,
                target: targetAIId,
                sourceHandle: "result",
                targetHandle: "input"
            ))
        }
        commitGraph(nodes: nextNodes, edges: nextEdges)
        return newNode
    }

    /// Atomically transfers (moves) an attachment from one editable source IO node to another editable IO node.
    public mutating func transferAttachment(
        from sourceNodeId: String,
        attachmentIndex: Int,
        to targetNodeId: String
    ) throws {
        guard sourceNodeId != targetNodeId else { return }
        guard canEdit(sourceNodeId), canEdit(targetNodeId),
              let srcIdx = nodeIndex(sourceNodeId),
              let dstIdx = nodeIndex(targetNodeId) else { throw IOEditError.locked }
        let doc = preview.document
        let source = doc.nodes[srcIdx]
        let target = doc.nodes[dstIdx]
        guard source.normalizedType == "io", !source.hasUpstreamInput(in: doc),
              target.normalizedType == "io", !target.hasUpstreamInput(in: doc) else {
            throw IOEditError.notEditableIO
        }
        let files = source.attachments
        guard files.indices.contains(attachmentIndex) else { throw IOEditError.invalidAttachmentIndex }
        let file = files[attachmentIndex]
        let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
        let asset = assetsByURL[file.url] ?? InspectedArchiveAsset(
            url: file.url,
            entry: "assets/\(file.name)",
            fileName: file.name,
            mimeType: file.mimeType ?? (kind == .video ? "video/mp4" : (kind == .audio ? "audio/mpeg" : "image/png")),
            data: Data()
        )

        var nextNodes = doc.nodes
        var updatedSource = source
        _ = try updatedSource.removeAttachment(at: attachmentIndex)
        var updatedTarget = target
        try updatedTarget.appendAttachment(asset: asset, kind: kind)
        nextNodes[srcIdx] = updatedSource
        nextNodes[dstIdx] = updatedTarget
        commitGraph(nodes: nextNodes)
    }

    public mutating func updatePrompt(_ id: String, text: String) throws {
        guard canEdit(id), let index = nodeIndex(id) else { throw ImageEditError.locked }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "ai" else { throw ImageEditError.unsupported }
        let field = node.promptField
        guard text != (node.data[field]?.stringValue ?? "") else { return }

        var updated = node
        if let images = try? preview.document.referenceImages(for: node) {
            try PromptBindings.update(&updated, field: field, text: text, previous: images, current: images, reordering: false)
        } else {
            // Mixed-modality or non-image upstream inputs (text / video / audio / upstream AI):
            // Store prompt text directly without failing strict image-only binding check.
            updated.data[field] = .string(text)
        }
        var nodes = preview.document.nodes
        nodes[index] = updated
        commitGraph(nodes: nodes)
    }

    public mutating func reorderImages(_ id: String, from: Int, to: Int) throws {
        try reorderImages(id, from: from, to: to, allowOtherTargets: false)
    }

    private mutating func reorderImages(_ id: String, from: Int, to: Int, allowOtherTargets: Bool) throws {
        guard canEdit(id), let index = nodeIndex(id) else { throw ImageEditError.locked }
        let document = preview.document
        let source = document.nodes[index]
        guard source.normalizedType == "io", !document.edges.contains(where: { $0.target == id }) else {
            throw ImageEditError.unsupported
        }
        guard from != to else { return }
        var next = document
        try next.nodes[index].reorderImages(from: from, to: to)
        let targets = Set(document.edges.filter { $0.source == id }.map(\.target))
        for target in targets {
            guard let position = next.nodes.firstIndex(where: { $0.id == target }) else { throw ImageEditError.unsupported }
            let ai = document.nodes[position]
            // A second connection to a passthrough IO must not suppress prompt updates on this AI.
            let before: [ReferenceImage]
            do {
                before = try document.referenceImages(for: ai)
            } catch ImageEditError.unsupported where allowOtherTargets {
                continue
            }
            let after = try next.referenceImages(for: ai)
            guard canEdit(target) else { throw ImageEditError.locked }
            var updated = ai
            for field in ["prompt", "systemPrompt"] {
                try PromptBindings.update(&updated, field: field, text: ai.data[field]?.stringValue ?? "",
                                          previous: before, current: after, reordering: true)
            }
            next.nodes[position] = updated
        }
        commitGraph(nodes: next.nodes)
    }

    public mutating func undo() {
        guard let prev = undoStack.popLast() else { return }
        redoStack.append(currentState)
        applyGraph(prev)
    }

    public mutating func redo() {
        guard let next = redoStack.popLast() else { return }
        undoStack.append(currentState)
        applyGraph(next)
    }

    // Patch the source object so absent defaults, explicit nulls and extension fields survive.
    public func serializedJSON() throws -> Data {
        try editedJSON().data
    }

    public func editedJSON() throws -> (data: Data, orderedRefs: [String]) {
        let origDoc = source.preview.document
        let currDoc = preview.document
        let result: Data
        if origDoc.name == currDoc.name && origDoc.nodes == currDoc.nodes && origDoc.edges == currDoc.edges &&
            origDoc.metadata == currDoc.metadata {
            result = source.sourceJSON
        } else {
            guard var root = try JSONSerialization.jsonObject(with: source.sourceJSON) as? [String: Any] else {
                throw CocoaError(.fileReadCorruptFile)
            }
            if currDoc.name != origDoc.name {
                root["name"] = currDoc.name
            }

            let rawOrigNodes = root["nodes"] as? [[String: Any]] ?? []
            var rawNodeById: [String: [String: Any]] = [:]
            for item in rawOrigNodes {
                if let id = item["id"] as? String { rawNodeById[id] = item }
            }
            let origNodeById = Dictionary(origDoc.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            let encoder = JSONEncoder()
            if currDoc.metadata != origDoc.metadata, let metadata = currDoc.metadata {
                root["metadata"] = try JSONSerialization.jsonObject(with: encoder.encode(metadata))
            }

            var nextRawNodes: [[String: Any]] = []
            nextRawNodes.reserveCapacity(currDoc.nodes.count)
            for node in currDoc.nodes {
                if let origNode = origNodeById[node.id], var rawNode = rawNodeById[node.id] {
                    if node != origNode {
                        if node.position != origNode.position {
                            var position = rawNode["position"] as? [String: Any] ?? [:]
                            position["x"] = node.position.x
                            position["y"] = node.position.y
                            rawNode["position"] = position
                        }
                        if node.data != origNode.data {
                            var data = rawNode["data"] as? [String: Any] ?? [:]
                            for key in origNode.data.keys where node.data[key] == nil {
                                data.removeValue(forKey: key)
                            }
                            for (key, value) in node.data where value != origNode.data[key] {
                                data[key] = try JSONSerialization.jsonObject(with: encoder.encode(value), options: .fragmentsAllowed)
                            }
                            rawNode["data"] = data
                        }
                        if node.ui != origNode.ui {
                            var ui = rawNode["ui"] as? [String: Any] ?? [:]
                            for key in origNode.ui.keys where node.ui[key] == nil {
                                ui.removeValue(forKey: key)
                            }
                            for (key, value) in node.ui where value != origNode.ui[key] {
                                ui[key] = try JSONSerialization.jsonObject(with: encoder.encode(value), options: .fragmentsAllowed)
                            }
                            if ui.isEmpty { rawNode.removeValue(forKey: "ui") } else { rawNode["ui"] = ui }
                        }
                        if node.extraFields != origNode.extraFields {
                            for key in origNode.extraFields.keys where node.extraFields[key] == nil {
                                rawNode.removeValue(forKey: key)
                            }
                        }
                    }
                    nextRawNodes.append(rawNode)
                } else {
                    let encoded = try JSONSerialization.jsonObject(with: encoder.encode(node))
                    guard let dict = encoded as? [String: Any] else { throw CocoaError(.fileReadCorruptFile) }
                    nextRawNodes.append(dict)
                }
            }
            root["nodes"] = nextRawNodes

            let rawOrigEdges = root["edges"] as? [[String: Any]] ?? []
            var rawEdgeById: [String: [String: Any]] = [:]
            for item in rawOrigEdges {
                if let id = item["id"] as? String { rawEdgeById[id] = item }
            }
            let origEdgeById = Dictionary(origDoc.edges.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            var nextRawEdges: [[String: Any]] = []
            nextRawEdges.reserveCapacity(currDoc.edges.count)
            for edge in currDoc.edges {
                if let origEdge = origEdgeById[edge.id], origEdge == edge, let rawEdge = rawEdgeById[edge.id] {
                    nextRawEdges.append(rawEdge)
                } else {
                    let encoded = try JSONSerialization.jsonObject(with: encoder.encode(edge))
                    guard let dict = encoded as? [String: Any] else { throw CocoaError(.fileReadCorruptFile) }
                    nextRawEdges.append(dict)
                }
            }
            root["edges"] = nextRawEdges

            result = try JSONSerialization.data(withJSONObject: root, options: [.withoutEscapingSlashes])
        }
        let checked = try WorkflowInspector.inspectJSONData(result, resolvedAssetURLs: Set(assetsByURL.keys))
        return (result, checked.orderedAssetReferences)
    }

    public func writeCopy(to url: URL, allowOverwrite: Bool = false) throws {
        let ext = url.pathExtension.lowercased()
        let writeZip = ext == "zip"
        guard url.isFileURL, (writeZip || (!isArchive && ext == "json")) else {
            throw CocoaError(.fileWriteInvalidFileName)
        }
        let (json, orderedRefs) = try editedJSON()
        guard json.count <= ZipArchiveReader.maxArchiveBytes else { throw ZipArchiveError.sizeLimitExceeded }

        let temp = url.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).tmp")
        try Data().write(to: temp, options: .withoutOverwriting)
        defer { try? FileManager.default.removeItem(at: temp) }
        let file = try FileHandle(forWritingTo: temp)
        do {
            if writeZip {
                let originalRefSet = Set(source.preview.orderedAssetReferences)
                let currentRefSet = Set(orderedRefs)
                let originalAssetsUnchanged = source.archiveEntries != nil
                    && originalRefSet == currentRefSet
                    && orderedRefs.allSatisfy { url in
                        guard let orig = source.assets.first(where: { $0.url == url }),
                              let curr = assetsByURL[url] else { return false }
                        return orig == curr
                    }
                if originalAssetsUnchanged, let entries = source.archiveEntries {
                    try ZipCopyWriter.write(entries, workflow: json, to: file)
                } else {
                    var resolvedAssets: [InspectedArchiveAsset] = []
                    resolvedAssets.reserveCapacity(orderedRefs.count)
                    for ref in orderedRefs {
                        guard let asset = assetsByURL[ref] else {
                            throw WorkflowArchiveInspectionError.incompleteAssetManifest
                        }
                        resolvedAssets.append(asset)
                    }
                    try ZipCopyWriter.writeArchive(workflow: json, assets: resolvedAssets, to: file)
                }
            } else {
                try file.write(contentsOf: json)
            }
            try file.close()
        } catch {
            try? file.close()
            throw error
        }
        if allowOverwrite {
            _ = try FileManager.default.replaceItemAt(url, withItemAt: temp)
        } else {
            // A destination created while writing must never be replaced, including a symlink.
            guard renamex_np(temp.path, url.path, UInt32(RENAME_EXCL)) == 0 else {
                throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
            }
        }
    }
}
