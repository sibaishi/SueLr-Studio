import Foundation

public struct WorkflowPosition: Sendable, Equatable, Codable {
    public var x: Double
    public var y: Double

    public init(x: Double = 0, y: Double = 0) {
        self.x = x
        self.y = y
    }
}

public struct WorkflowFileAttachment: Sendable, Equatable {
    public let id: String
    public let name: String
    public let url: String
    public let mimeType: String?
    public let kind: String?
}

public struct WorkflowPromptReference: Sendable, Equatable {
    public let start: Int
    public let length: Int
    public let slotId: String
}

public struct WorkflowNode: Sendable, Equatable, Codable, Identifiable {
    public static let canonicalSupportedTypes: Set<String> = ["io", "ai", "group"]

    public var id: String
    public var type: String
    public var version: Int
    public var position: WorkflowPosition
    public var data: [String: JSONValue]
    public var ui: [String: JSONValue]
    public var extraFields: [String: JSONValue]

    public var normalizedType: String {
        type == "aiV3" ? "ai" : type
    }

    public var isSupportedType: Bool {
        Self.canonicalSupportedTypes.contains(normalizedType)
    }

    var nameKey: String { normalizedType == "group" ? "title" : "label" }

    public var label: String {
        if let text = (data[nameKey] ?? data["label"])?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
            return text
        }
        return id
    }

    public var parentId: String? {
        ui["parentId"]?.stringValue ?? extraFields["parentId"]?.stringValue
    }

    public var width: Double {
        ui["width"]?.doubleValue ?? (normalizedType == "group" ? 420 : 280)
    }

    public var height: Double {
        ui["height"]?.doubleValue ?? (normalizedType == "group" ? 280 : 260)
    }

    public var attachments: [WorkflowFileAttachment] {
        if let files = indexedFiles { return files.map(\.file) }
        guard let rawFiles = data["files"]?.arrayValue else { return [] }
        return rawFiles.enumerated().compactMap { index, item in
            guard let object = item.objectValue else { return nil }
            let url = object["url"]?.stringValue ?? ""
            let name = object["name"]?.stringValue ?? "文件 \(index + 1)"
            let id = object["id"]?.stringValue ?? "file_\(index)"
            return WorkflowFileAttachment(
                id: id,
                name: name,
                url: url,
                mimeType: object["mimeType"]?.stringValue,
                kind: object["kind"]?.stringValue
            )
        }
    }

    public var promptReferences: [WorkflowPromptReference] {
        guard let rawRefs = (data["promptRefs"] ?? data["promptImageRefs"])?.arrayValue else { return [] }
        return rawRefs.compactMap { item in
            guard let obj = item.objectValue,
                  let start = (obj["offset"] ?? obj["start"])?.intValue,
                  let slotId = (obj["id"] ?? obj["slotId"])?.stringValue else {
                return nil
            }
            return WorkflowPromptReference(start: start, length: obj["length"]?.intValue ?? 0, slotId: slotId)
        }
    }

    public init(
        id: String,
        type: String,
        version: Int = 1,
        position: WorkflowPosition = WorkflowPosition(),
        data: [String: JSONValue] = [:],
        ui: [String: JSONValue] = [:],
        extraFields: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.type = type
        self.version = version
        self.position = position
        self.data = data
        self.ui = ui
        self.extraFields = extraFields
    }

    private static let knownKeys: Set<String> = ["id", "type", "version", "position", "data", "ui"]

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: DynamicCodingKey.self)
        self.id = try container.decode(String.self, forKey: DynamicCodingKey("id"))
        self.type = try container.decode(String.self, forKey: DynamicCodingKey("type"))
        self.version = (try? container.decode(Int.self, forKey: DynamicCodingKey("version"))) ?? 1
        self.position = (try? container.decode(WorkflowPosition.self, forKey: DynamicCodingKey("position"))) ?? WorkflowPosition()
        self.data = (try? container.decode([String: JSONValue].self, forKey: DynamicCodingKey("data"))) ?? [:]
        self.ui = (try? container.decode([String: JSONValue].self, forKey: DynamicCodingKey("ui"))) ?? [:]

        var extras: [String: JSONValue] = [:]
        for key in container.allKeys where !Self.knownKeys.contains(key.stringValue) {
            extras[key.stringValue] = try container.decode(JSONValue.self, forKey: key)
        }
        self.extraFields = extras
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: DynamicCodingKey.self)
        try container.encode(id, forKey: DynamicCodingKey("id"))
        try container.encode(type, forKey: DynamicCodingKey("type"))
        try container.encode(version, forKey: DynamicCodingKey("version"))
        try container.encode(position, forKey: DynamicCodingKey("position"))
        try container.encode(data, forKey: DynamicCodingKey("data"))
        try container.encode(ui, forKey: DynamicCodingKey("ui"))
        for (key, value) in extraFields {
            try container.encode(value, forKey: DynamicCodingKey(key))
        }
    }
}

public struct WorkflowEdge: Sendable, Equatable, Codable, Identifiable {
    public var id: String
    public var source: String
    public var target: String
    public var sourceHandle: String?
    public var targetHandle: String?
    public var extraFields: [String: JSONValue]

    public init(
        id: String,
        source: String,
        target: String,
        sourceHandle: String? = "result",
        targetHandle: String? = "input",
        extraFields: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.source = source
        self.target = target
        self.sourceHandle = sourceHandle
        self.targetHandle = targetHandle
        self.extraFields = extraFields
    }

    private static let knownKeys: Set<String> = ["id", "source", "target", "sourceHandle", "targetHandle"]

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: DynamicCodingKey.self)
        self.id = try container.decode(String.self, forKey: DynamicCodingKey("id"))
        self.source = try container.decode(String.self, forKey: DynamicCodingKey("source"))
        self.target = try container.decode(String.self, forKey: DynamicCodingKey("target"))
        self.sourceHandle = try container.decodeIfPresent(String.self, forKey: DynamicCodingKey("sourceHandle"))
        self.targetHandle = try container.decodeIfPresent(String.self, forKey: DynamicCodingKey("targetHandle"))

        var extras: [String: JSONValue] = [:]
        for key in container.allKeys where !Self.knownKeys.contains(key.stringValue) {
            extras[key.stringValue] = try container.decode(JSONValue.self, forKey: key)
        }
        self.extraFields = extras
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: DynamicCodingKey.self)
        try container.encode(id, forKey: DynamicCodingKey("id"))
        try container.encode(source, forKey: DynamicCodingKey("source"))
        try container.encode(target, forKey: DynamicCodingKey("target"))
        try container.encodeIfPresent(sourceHandle, forKey: DynamicCodingKey("sourceHandle"))
        try container.encodeIfPresent(targetHandle, forKey: DynamicCodingKey("targetHandle"))
        for (key, value) in extraFields {
            try container.encode(value, forKey: DynamicCodingKey(key))
        }
    }
}

public struct WorkflowDocument: Sendable, Equatable, Codable, Identifiable {
    public static let currentSchemaVersion = 1

    public var id: String
    public var name: String
    public var description: String?
    public var version: Int
    public var createdAt: Int64?
    public var updatedAt: Int64?
    public var coverUrl: String?
    public var nodes: [WorkflowNode]
    public var edges: [WorkflowEdge]
    public var settings: [String: JSONValue]
    public var metadata: [String: JSONValue]?
    public var extraFields: [String: JSONValue]

    public init(
        id: String,
        name: String,
        description: String? = nil,
        version: Int = WorkflowDocument.currentSchemaVersion,
        createdAt: Int64? = nil,
        updatedAt: Int64? = nil,
        coverUrl: String? = nil,
        nodes: [WorkflowNode] = [],
        edges: [WorkflowEdge] = [],
        settings: [String: JSONValue] = [:],
        metadata: [String: JSONValue]? = nil,
        extraFields: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.name = name
        self.description = description
        self.version = version
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.coverUrl = coverUrl
        self.nodes = nodes
        self.edges = edges
        self.settings = settings
        self.metadata = metadata
        self.extraFields = extraFields
    }

    private static let knownKeys: Set<String> = [
        "id", "name", "description", "version", "createdAt", "updatedAt",
        "coverUrl", "nodes", "edges", "settings", "metadata",
    ]

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: DynamicCodingKey.self)
        self.id = try container.decode(String.self, forKey: DynamicCodingKey("id"))
        self.name = try container.decode(String.self, forKey: DynamicCodingKey("name"))
        self.description = try container.decodeIfPresent(String.self, forKey: DynamicCodingKey("description"))
        self.version = (try? container.decode(Int.self, forKey: DynamicCodingKey("version"))) ?? 1
        self.createdAt = try container.decodeIfPresent(Int64.self, forKey: DynamicCodingKey("createdAt"))
        self.updatedAt = try container.decodeIfPresent(Int64.self, forKey: DynamicCodingKey("updatedAt"))
        self.coverUrl = try container.decodeIfPresent(String.self, forKey: DynamicCodingKey("coverUrl"))
        self.nodes = try container.decode([WorkflowNode].self, forKey: DynamicCodingKey("nodes"))
        self.edges = try container.decode([WorkflowEdge].self, forKey: DynamicCodingKey("edges"))
        self.settings = (try? container.decode([String: JSONValue].self, forKey: DynamicCodingKey("settings"))) ?? [:]
        self.metadata = try container.decodeIfPresent([String: JSONValue].self, forKey: DynamicCodingKey("metadata"))

        var extras: [String: JSONValue] = [:]
        for key in container.allKeys where !Self.knownKeys.contains(key.stringValue) {
            extras[key.stringValue] = try container.decode(JSONValue.self, forKey: key)
        }
        self.extraFields = extras
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: DynamicCodingKey.self)
        try container.encode(id, forKey: DynamicCodingKey("id"))
        try container.encode(name, forKey: DynamicCodingKey("name"))
        try container.encodeIfPresent(description, forKey: DynamicCodingKey("description"))
        try container.encode(version, forKey: DynamicCodingKey("version"))
        try container.encodeIfPresent(createdAt, forKey: DynamicCodingKey("createdAt"))
        try container.encodeIfPresent(updatedAt, forKey: DynamicCodingKey("updatedAt"))
        try container.encodeIfPresent(coverUrl, forKey: DynamicCodingKey("coverUrl"))
        try container.encode(nodes, forKey: DynamicCodingKey("nodes"))
        try container.encode(edges, forKey: DynamicCodingKey("edges"))
        try container.encode(settings, forKey: DynamicCodingKey("settings"))
        try container.encodeIfPresent(metadata, forKey: DynamicCodingKey("metadata"))
        for (key, value) in extraFields {
            try container.encode(value, forKey: DynamicCodingKey(key))
        }
    }
}

public struct ProjectedDirectEdge: Sendable, Equatable {
    public let source: String
    public let sourceHandle: String
    public let target: String
    public let targetHandle: String

    public init(source: String, sourceHandle: String, target: String, targetHandle: String) {
        self.source = source
        self.sourceHandle = sourceHandle
        self.target = target
        self.targetHandle = targetHandle
    }
}

public enum WorkflowImportSeverity: String, Sendable, Equatable {
    case warning
    case error
}

public struct WorkflowImportIssue: Sendable, Equatable, Identifiable {
    public let id: String
    public let severity: WorkflowImportSeverity
    public let location: String
    public let message: String

    public init(severity: WorkflowImportSeverity, location: String, message: String) {
        self.id = "\(severity.rawValue):\(location):\(message)"
        self.severity = severity
        self.location = location
        self.message = message
    }
}

public struct WorkflowImportPreview: Sendable, Equatable {
    public internal(set) var document: WorkflowDocument
    public let nodeCount: Int
    public let groupCount: Int
    public let edgeCount: Int
    public let orderedAssetReferences: [String]
    public let unresolvedAssetReferences: [String]
    public let unsupportedNodeIds: [String]
    public let projectedDirectEdges: [ProjectedDirectEdge]
    public let issues: [WorkflowImportIssue]

    public var canExecuteSafely: Bool {
        unresolvedAssetReferences.isEmpty
            && unsupportedNodeIds.isEmpty
            && !issues.contains(where: { $0.severity == .error })
    }
}

public enum WorkflowInspectionError: Error, LocalizedError, Equatable {
    case invalidJSON(String)
    case duplicateNodeID(String)
    case unsupportedFutureVersion(Int)

    public var errorDescription: String? {
        switch self {
        case .duplicateNodeID(let id):
            return "节点 ID 重复：\(id)。请修复工作流后重新导入。"
        case .invalidJSON(let detail):
            return "工作流 JSON 无效：\(detail)"
        case .unsupportedFutureVersion(let version):
            return "暂不支持导入版本 \(version) 的工作流"
        }
    }
}

public enum WorkflowInspector {
    /// Checks whether a string matches the canonical local asset URL contract from `workflowArchive.ts`.
    public static func isLocalAssetURL(_ value: String) -> Bool {
        guard value.hasPrefix("/api/files/")
            || value.hasPrefix("/api/outputs/")
            || value.hasPrefix("/api/runtime/workflows/") else {
            return false
        }
        if value.contains("?") || value.contains("#") || value.contains("\\") {
            return false
        }
        let segments = value.split(separator: "/", omittingEmptySubsequences: false).dropFirst(3)
        guard !segments.isEmpty else { return false }
        for segment in segments {
            let raw = String(segment)
            guard !raw.isEmpty, let decoded = raw.removingPercentEncoding else { return false }
            if decoded.isEmpty || decoded == "." || decoded == ".." || decoded.contains("/") || decoded.contains("\\") {
                return false
            }
        }
        return true
    }

    /// Recursively collects ordered unique local media asset URLs from raw JSON data.
    public static func extractOrderedAssetReferences(from jsonValue: JSONValue) -> [String] {
        var seen = Set<String>()
        var ordered: [String] = []

        func walk(_ value: JSONValue) {
            switch value {
            case .string(let text):
                if isLocalAssetURL(text), seen.insert(text).inserted {
                    ordered.append(text)
                }
            case .array(let items):
                for item in items { walk(item) }
            case .object(let dict):
                // Stable traversal order for deterministic asset ordering; arrays preserve exact attachment order.
                for key in dict.keys.sorted() {
                    if let child = dict[key] { walk(child) }
                }
            default:
                break
            }
        }

        walk(jsonValue)
        return ordered
    }

    /// Projects legacy group-port edges (`group-port:...`) into direct node-to-node connections.
    public static func projectDirectEdges(document: WorkflowDocument) -> [ProjectedDirectEdge] {
        projectedWorkflowEdges(document: document).compactMap { edge in
            guard let sourceHandle = edge.sourceHandle, let targetHandle = edge.targetHandle else { return nil }
            return ProjectedDirectEdge(source: edge.source, sourceHandle: sourceHandle,
                                       target: edge.target, targetHandle: targetHandle)
        }
    }

    static func projectedWorkflowEdges(document: WorkflowDocument) -> [WorkflowEdge] {
        let nodeMap = Dictionary(document.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })

        func parseGroupHandle(_ handleId: String?) -> (side: String, role: String?, portId: String)? {
            guard let handleId, handleId.hasPrefix("group-port:") else { return nil }
            let parts = handleId.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
            guard parts.count >= 3 else { return nil }
            let side = parts[1]
            guard side == "input" || side == "output" else { return nil }
            if parts[2] == "external" || parts[2] == "internal" {
                return (side, parts[2], parts.dropFirst(3).joined(separator: ":"))
            }
            return (side, nil, parts.dropFirst(2).joined(separator: ":"))
        }

        func findGroupPortInsideLinks(group: WorkflowNode, side: String, portId: String) -> [(String, String)] {
            let key = side == "input" ? "groupInputs" : "groupOutputs"
            guard let ports = group.data[key]?.arrayValue else { return [] }
            for port in ports {
                guard let obj = port.objectValue, obj["id"]?.stringValue == portId else { continue }
                let links = obj["insideLinks"]?.arrayValue ?? []
                return links.compactMap { item in
                    guard let linkObj = item.objectValue,
                          let nodeId = linkObj["nodeId"]?.stringValue,
                          let handleId = linkObj["handleId"]?.stringValue else {
                        return nil
                    }
                    return (nodeId, handleId)
                }
            }
            return []
        }

        func resolveEndpoints(
            nodeId: String,
            handleId: String?,
            expectSide: String,
            visited: inout Set<String>
        ) -> [(String, String)] {
            guard let node = nodeMap[nodeId] else { return [] }
            if node.normalizedType != "group" {
                let fallback = expectSide == "output" ? "result" : "input"
                return [(nodeId, handleId ?? fallback)]
            }
            guard let handleId, let descriptor = parseGroupHandle(handleId),
                  descriptor.side == expectSide,
                  descriptor.role == nil || descriptor.role == "external" else {
                return []
            }
            let key = "\(nodeId):\(handleId):\(expectSide)"
            guard visited.insert(key).inserted else { return [] }

            var resolved: [(String, String)] = []
            for (insideNodeId, insideHandleId) in findGroupPortInsideLinks(group: node, side: expectSide, portId: descriptor.portId) {
                resolved.append(contentsOf: resolveEndpoints(
                    nodeId: insideNodeId,
                    handleId: insideHandleId,
                    expectSide: expectSide,
                    visited: &visited
                ))
            }
            return resolved
        }

        var seen = Set<String>()
        var usedIds = Set<String>()
        let canvasIds = Set(document.edges.map(\.id))
        var result: [WorkflowEdge] = []
        for edge in document.edges {
            var srcVisited = Set<String>()
            var dstVisited = Set<String>()
            let sources = resolveEndpoints(nodeId: edge.source, handleId: edge.sourceHandle, expectSide: "output", visited: &srcVisited)
            let targets = resolveEndpoints(nodeId: edge.target, handleId: edge.targetHandle, expectSide: "input", visited: &dstVisited)
            for (srcId, srcHandle) in sources {
                for (dstId, dstHandle) in targets {
                    let dedupeKey = "\(srcId):\(srcHandle)->\(dstId):\(dstHandle)"
                    guard seen.insert(dedupeKey).inserted else { continue }
                    var projected = edge
                    var suffix = 2
                    if usedIds.contains(projected.id) {
                        repeat {
                            projected.id = "\(edge.id):route:\(suffix)"
                            suffix += 1
                        } while usedIds.contains(projected.id) || canvasIds.contains(projected.id)
                    }
                    usedIds.insert(projected.id)
                    projected.source = srcId
                    projected.sourceHandle = srcHandle
                    projected.target = dstId
                    projected.targetHandle = dstHandle
                    result.append(projected)
                }
            }
        }
        return result
    }

    public static func buildPreview(
        document: WorkflowDocument,
        resolvedAssetURLs: Set<String> = []
    ) -> WorkflowImportPreview {
        let orderedRefs: [String]
        if let raw = try? JSONEncoder().encode(document),
           let json = try? JSONDecoder().decode(JSONValue.self, from: raw) {
            orderedRefs = extractOrderedAssetReferences(from: json)
        } else {
            orderedRefs = []
        }
        let unresolvedRefs = orderedRefs.filter { !resolvedAssetURLs.contains($0) }
        var issues: [WorkflowImportIssue] = []
        var unsupportedNodeIds: [String] = []
        var groupCount = 0
        for node in document.nodes {
            if node.normalizedType == "group" { groupCount += 1 }
            if !node.isSupportedType {
                unsupportedNodeIds.append(node.id)
                issues.append(WorkflowImportIssue(
                    severity: .error,
                    location: "节点 \(node.id)",
                    message: "暂不支持的节点类型「\(node.type)」，已阻止执行并保留原文"
                ))
            }
        }
        for missingURL in unresolvedRefs {
            issues.append(WorkflowImportIssue(
                severity: .warning,
                location: missingURL,
                message: "缺少本地素材副本（禁止跨库默默绑定同名文件），请使用便携 ZIP 包导入"
            ))
        }
        return WorkflowImportPreview(
            document: document,
            nodeCount: document.nodes.count,
            groupCount: groupCount,
            edgeCount: document.edges.count,
            orderedAssetReferences: orderedRefs,
            unresolvedAssetReferences: unresolvedRefs,
            unsupportedNodeIds: unsupportedNodeIds,
            projectedDirectEdges: projectDirectEdges(document: document),
            issues: issues
        )
    }

    /// Read-only inspection of a JSON workflow payload. Performs zero network requests and zero disk writes.
    public static func inspectJSONData(_ data: Data, resolvedAssetURLs: Set<String> = []) throws -> WorkflowImportPreview {
        let rawJSON: JSONValue
        let document: WorkflowDocument
        do {
            rawJSON = try JSONDecoder().decode(JSONValue.self, from: data)
            document = try JSONDecoder().decode(WorkflowDocument.self, from: data)
        } catch {
            throw WorkflowInspectionError.invalidJSON(error.localizedDescription)
        }

        if document.version > WorkflowDocument.currentSchemaVersion {
            throw WorkflowInspectionError.unsupportedFutureVersion(document.version)
        }

        let orderedRefs = extractOrderedAssetReferences(from: rawJSON)
        let unresolvedRefs = orderedRefs.filter { !resolvedAssetURLs.contains($0) }

        var issues: [WorkflowImportIssue] = []
        var unsupportedNodeIds: [String] = []
        var groupCount = 0

        var identifiers = Set<String>()
        for node in document.nodes {
            guard identifiers.insert(node.id).inserted else {
                throw WorkflowInspectionError.duplicateNodeID(node.id)
            }
            if node.normalizedType == "group" {
                groupCount += 1
            }
            if !node.isSupportedType {
                unsupportedNodeIds.append(node.id)
                issues.append(WorkflowImportIssue(
                    severity: .error,
                    location: "节点 \(node.id)",
                    message: "暂不支持的节点类型「\(node.type)」，已阻止执行并保留原文"
                ))
            }
        }

        for missingURL in unresolvedRefs {
            issues.append(WorkflowImportIssue(
                severity: .warning,
                location: missingURL,
                message: "缺少本地素材副本（禁止跨库默默绑定同名文件），请使用便携 ZIP 包导入"
            ))
        }

        let projected = projectDirectEdges(document: document)

        return WorkflowImportPreview(
            document: document,
            nodeCount: document.nodes.count,
            groupCount: groupCount,
            edgeCount: document.edges.count,
            orderedAssetReferences: orderedRefs,
            unresolvedAssetReferences: unresolvedRefs,
            unsupportedNodeIds: unsupportedNodeIds,
            projectedDirectEdges: projected,
            issues: issues
        )
    }
}
