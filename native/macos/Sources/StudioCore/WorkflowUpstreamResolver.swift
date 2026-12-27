import Foundation

// MARK: - Universal Multi-Modality Upstream Slot Resolver (mirrors Electron expandAiInputSlots + resolveIoUpstreamSnapshot)

public struct ResolvedUpstreamSlot: Identifiable, Equatable, Sendable {
    public let id: String          // e.g. "\(edgeId)/text", "\(edgeId)/f\(fileId)", "\(edgeId)/\(outputIndex)"
    public let edgeId: String
    public let sourceNodeId: String
    public let sourceNodeLabel: String
    public let sourceNodeType: String // "io" | "ai"
    public let kind: IONodeKind    // .image | .text | .video | .audio
    public let value: String       // text content OR media URL
    public let displayName: String
    public let fileId: String?
    public let typeIndex: Int      // 0-based index within its own modality (.image / .text / .video / .audio)

    public var promptToken: String {
        let n = typeIndex + 1
        switch kind {
        case .image: return "@image\(n)"
        case .text: return "@text\(n)"
        case .video: return "@video\(n)"
        case .audio: return "@audio\(n)"
        }
    }

    public func promptToken(for targetNode: WorkflowNode) -> String {
        if kind == .image {
            let promptText = targetNode.data[targetNode.promptField]?.stringValue ?? ""
            if promptText.contains("@图") {
                return "@图\(typeIndex + 1)"
            }
            return "@image\(typeIndex + 1)"
        }
        return promptToken
    }
}

public struct ResolvedNodeMediaBundle: Equatable, Sendable {
    public let hasUpstream: Bool
    public let slots: [ResolvedUpstreamSlot]

    public init(hasUpstream: Bool, slots: [ResolvedUpstreamSlot]) {
        self.hasUpstream = hasUpstream
        self.slots = slots
    }

    public var images: [ResolvedUpstreamSlot] { slots.filter { $0.kind == .image } }
    public var texts: [ResolvedUpstreamSlot] { slots.filter { $0.kind == .text } }
    public var videos: [ResolvedUpstreamSlot] { slots.filter { $0.kind == .video } }
    public var audios: [ResolvedUpstreamSlot] { slots.filter { $0.kind == .audio } }

    public var distinctKinds: [IONodeKind] {
        var list: [IONodeKind] = []
        if !images.isEmpty { list.append(.image) }
        if !texts.isEmpty { list.append(.text) }
        if !videos.isEmpty { list.append(.video) }
        if !audios.isEmpty { list.append(.audio) }
        return list
    }

    public var isEmpty: Bool { slots.isEmpty }
    public var isMixed: Bool { distinctKinds.count > 1 }

    public var summaryBadge: String {
        var parts: [String] = []
        if !images.isEmpty { parts.append("\(images.count)图") }
        if !texts.isEmpty { parts.append("\(texts.count)文") }
        if !videos.isEmpty { parts.append("\(videos.count)视频") }
        if !audios.isEmpty { parts.append("\(audios.count)音频") }
        return parts.joined(separator: "·")
    }
}

public enum WorkflowUpstreamResolver {
    /// Resolves ALL upstream inputs (image, text, video, audio) arriving at ANY AI or IO node,
    /// supporting multiple sources, mixed modalities, chained downstream IO passthrough, and AI outputs
    /// (with `selectedOutputIndices` filtering and per-modality `inputOrder` sorting).
    public static func resolveUpstream(
        for targetNodeId: String,
        in document: WorkflowDocument,
        results: WorkflowResultsStore
    ) -> ResolvedNodeMediaBundle {
        let structural = WorkflowInspector.projectedWorkflowEdges(document: document)
        let effective = ExecutionPayloadBuilder.selectSubgraph(document: document, targetNodeId: nil).edges
        return resolveUpstream(for: targetNodeId, in: document, results: results, visited: [],
                               incoming: Dictionary(grouping: effective, by: \.target),
                               linked: Set(structural.map(\.target)))
    }

    private static func resolveUpstream(
        for targetNodeId: String, in document: WorkflowDocument, results: WorkflowResultsStore,
        visited: Set<String>, incoming: [String: [WorkflowEdge]], linked: Set<String>
    ) -> ResolvedNodeMediaBundle {
        guard !visited.contains(targetNodeId),
              let targetNode = document.nodes.first(where: { $0.id == targetNodeId }) else {
            return ResolvedNodeMediaBundle(hasUpstream: false, slots: [])
        }

        guard let edges = incoming[targetNodeId] else {
            return ResolvedNodeMediaBundle(hasUpstream: linked.contains(targetNodeId), slots: [])
        }

        var nextVisited = visited
        nextVisited.insert(targetNodeId)

        var rawItems: [(edgeId: String, sourceId: String, sourceLabel: String, sourceType: String, kind: IONodeKind, value: String, name: String, fileId: String?, subKey: String)] = []

        for route in edges {
            let edge = (edgeId: route.id, sourceId: route.source)
            guard let src = document.nodes.first(where: { $0.id == edge.sourceId }) else { continue }
            if src.data["disabled"]?.boolValue == true { continue }

            if src.normalizedType == "io" {
                let srcHasUpstream = linked.contains(src.id)
                if srcHasUpstream {
                    if let active = results.activeVersion(for: src.id), !active.items.isEmpty {
                        appendGeneratedItems(active.items, edgeId: edge.edgeId, source: src, into: &rawItems)
                    } else {
                        let nested = resolveUpstream(for: src.id, in: document, results: results, visited: nextVisited,
                                                     incoming: incoming, linked: linked)
                        for (idx, nestedSlot) in nested.slots.enumerated() {
                            rawItems.append((
                                edgeId: edge.edgeId,
                                sourceId: src.id,
                                sourceLabel: src.label,
                                sourceType: "io",
                                kind: nestedSlot.kind,
                                value: nestedSlot.value,
                                name: nestedSlot.displayName,
                                fileId: nestedSlot.fileId,
                                subKey: "pass_\(idx)"
                            ))
                        }
                    }
                    continue
                }

                // Direct source IO node: collect BOTH text AND all attachments (image/video/audio) simultaneously!
                let trimmedText = src.ioText.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmedText.isEmpty {
                    rawItems.append((
                        edgeId: edge.edgeId,
                        sourceId: src.id,
                        sourceLabel: src.label,
                        sourceType: "io",
                        kind: .text,
                        value: src.ioText,
                        name: src.label,
                        fileId: nil,
                        subKey: "text"
                    ))
                }

                for (fIdx, file) in src.attachments.enumerated() {
                    let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
                    let key = file.id.isEmpty ? "f_idx_\(fIdx)" : "f\(file.id)"
                    rawItems.append((
                        edgeId: edge.edgeId,
                        sourceId: src.id,
                        sourceLabel: src.label,
                        sourceType: "io",
                        kind: kind,
                        value: file.url,
                        name: file.name,
                        fileId: file.id.isEmpty ? nil : file.id,
                        subKey: key
                    ))
                }
            } else if src.normalizedType == "ai" {
                if let active = results.activeVersion(for: src.id), !active.items.isEmpty {
                    let total = active.items.count
                    let filteredItems: [GeneratedOutputItem]
                    if let subset = src.selectedOutputIndices(totalCount: total), !subset.isEmpty {
                        filteredItems = subset.compactMap { active.items.indices.contains($0) ? active.items[$0] : nil }
                    } else {
                        filteredItems = active.items
                    }
                    appendGeneratedItems(filteredItems, edgeId: edge.edgeId, source: src, into: &rawItems)
                } else {
                    let expectedKind: IONodeKind = switch src.aiPrimaryMode {
                    case .chat: .text
                    case .image: .image
                    case .video: .video
                    case .audio: .audio
                    }
                    if targetNode.normalizedType == "ai" {
                        rawItems.append((
                            edgeId: edge.edgeId,
                            sourceId: src.id,
                            sourceLabel: src.label,
                            sourceType: "ai",
                            kind: expectedKind,
                            value: "",
                            name: "\(src.label)（待运行输出）",
                            fileId: nil,
                            subKey: "pending"
                        ))
                    }
                }
            }
        }

        // Apply per-modality `inputOrder` sorting (matching Electron `sortSlotsByInputOrder`)
        let orderObj = targetNode.data["inputOrder"]?.objectValue
        let legacyArr = targetNode.data["inputOrder"]?.arrayValue?.compactMap(\.stringValue) ?? []

        func orderKeys(for kind: IONodeKind) -> [String] {
            if let arr = orderObj?[kind.rawValue]?.arrayValue?.compactMap(\.stringValue), !arr.isEmpty {
                return arr
            }
            if !legacyArr.isEmpty {
                return legacyArr
            }
            return []
        }

        var finalSlots: [ResolvedUpstreamSlot] = []
        for kind in [IONodeKind.image, .text, .video, .audio] {
            let group = rawItems.enumerated().filter { $0.element.kind == kind }
            let priority = orderKeys(for: kind)
            let sortedGroup: [(offset: Int, element: (edgeId: String, sourceId: String, sourceLabel: String, sourceType: String, kind: IONodeKind, value: String, name: String, fileId: String?, subKey: String))]
            if !priority.isEmpty {
                func rank(edgeId: String, sourceId: String, subKey: String) -> Int {
                    let legacy = "proj_\(sourceId)_\(targetNodeId)"
                    return priority.firstIndex(of: "\(edgeId)/\(subKey)") ?? priority.firstIndex(of: "\(legacy)/\(subKey)")
                        ?? priority.firstIndex(of: edgeId) ?? priority.firstIndex(of: legacy) ?? Int.max
                }
                sortedGroup = group.sorted { a, b in
                    let rankA = rank(edgeId: a.element.edgeId, sourceId: a.element.sourceId, subKey: a.element.subKey)
                    let rankB = rank(edgeId: b.element.edgeId, sourceId: b.element.sourceId, subKey: b.element.subKey)
                    if rankA != rankB { return rankA < rankB }
                    return a.offset < b.offset
                }
            } else {
                sortedGroup = group
            }

            for (typeIdx, entry) in sortedGroup.enumerated() {
                let item = entry.element
                let slotId = "\(item.edgeId)/\(item.subKey)"
                finalSlots.append(ResolvedUpstreamSlot(
                    id: slotId,
                    edgeId: item.edgeId,
                    sourceNodeId: item.sourceId,
                    sourceNodeLabel: item.sourceLabel,
                    sourceNodeType: item.sourceType,
                    kind: item.kind,
                    value: item.value,
                    displayName: item.name,
                    fileId: item.fileId,
                    typeIndex: typeIdx
                ))
            }
        }

        return ResolvedNodeMediaBundle(hasUpstream: true, slots: finalSlots)
    }

    /// Resolves own content + live upstream content for an IO node (for unified card & panel rendering).
    public static func resolveIONodeContent(
        for node: WorkflowNode,
        in document: WorkflowDocument,
        results: WorkflowResultsStore
    ) -> ResolvedNodeMediaBundle {
        let upstream = resolveUpstream(for: node.id, in: document, results: results)
        if upstream.hasUpstream {
            // If this downstream IO node already has recorded execution outputs, prefer those when upstream items are empty
            if !upstream.slots.isEmpty {
                return upstream
            }
            if let active = results.activeVersion(for: node.id), !active.items.isEmpty {
                var slots: [ResolvedUpstreamSlot] = []
                var counts: [IONodeKind: Int] = [:]
                for (idx, item) in active.items.enumerated() {
                    let typeIdx = counts[item.kind, default: 0]
                    counts[item.kind] = typeIdx + 1
                    let val: String
                    let name: String
                    switch item {
                    case .text(_, let content):
                        val = content
                        name = "文本 \(typeIdx + 1)"
                    case .image(_, let url), .video(_, let url), .audio(_, let url):
                        val = url
                        name = URL(string: url)?.lastPathComponent ?? "\(item.kind.title) \(typeIdx + 1)"
                    }
                    slots.append(ResolvedUpstreamSlot(
                        id: "result_\(idx)",
                        edgeId: "",
                        sourceNodeId: node.id,
                        sourceNodeLabel: node.label,
                        sourceNodeType: "io",
                        kind: item.kind,
                        value: val,
                        displayName: name,
                        fileId: nil,
                        typeIndex: typeIdx
                    ))
                }
                return ResolvedNodeMediaBundle(hasUpstream: true, slots: slots)
            }
            return upstream
        }

        // Source IO node: resolve ALL own content (text + all image/video/audio attachments simultaneously!)
        var slots: [ResolvedUpstreamSlot] = []
        var counts: [IONodeKind: Int] = [:]

        let trimmedText = node.ioText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedText.isEmpty {
            slots.append(ResolvedUpstreamSlot(
                id: "own_text",
                edgeId: "",
                sourceNodeId: node.id,
                sourceNodeLabel: node.label,
                sourceNodeType: "io",
                kind: .text,
                value: node.ioText,
                displayName: node.label,
                fileId: nil,
                typeIndex: 0
            ))
            counts[.text] = 1
        }

        for (idx, file) in node.attachments.enumerated() {
            let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
            let typeIdx = counts[kind, default: 0]
            counts[kind] = typeIdx + 1
            slots.append(ResolvedUpstreamSlot(
                id: "own_file_\(idx)_\(file.id)",
                edgeId: "",
                sourceNodeId: node.id,
                sourceNodeLabel: node.label,
                sourceNodeType: "io",
                kind: kind,
                value: file.url,
                displayName: file.name,
                fileId: file.id.isEmpty ? nil : file.id,
                typeIndex: typeIdx
            ))
        }

        return ResolvedNodeMediaBundle(hasUpstream: false, slots: slots)
    }

    private static func appendGeneratedItems(
        _ items: [GeneratedOutputItem],
        edgeId: String,
        source: WorkflowNode,
        into rawItems: inout [(edgeId: String, sourceId: String, sourceLabel: String, sourceType: String, kind: IONodeKind, value: String, name: String, fileId: String?, subKey: String)]
    ) {
        for (idx, item) in items.enumerated() {
            switch item {
            case .text(_, let content):
                let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { continue }
                rawItems.append((
                    edgeId: edgeId,
                    sourceId: source.id,
                    sourceLabel: source.label,
                    sourceType: source.normalizedType,
                    kind: .text,
                    value: content,
                    name: items.count > 1 ? "\(source.label) #\(idx + 1)" : source.label,
                    fileId: nil,
                    subKey: "out_\(idx)"
                ))
            case .image(_, let url), .video(_, let url), .audio(_, let url):
                guard !url.isEmpty else { continue }
                let fileName = URL(string: url)?.lastPathComponent ?? "\(source.label) #\(idx + 1)"
                rawItems.append((
                    edgeId: edgeId,
                    sourceId: source.id,
                    sourceLabel: source.label,
                    sourceType: source.normalizedType,
                    kind: item.kind,
                    value: url,
                    name: fileName,
                    fileId: nil,
                    subKey: "out_\(idx)"
                ))
            }
        }
    }
}
