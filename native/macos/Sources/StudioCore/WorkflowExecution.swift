import CryptoKit
import Foundation

public enum NodeExecutionStatus: String, Sendable, Equatable, Codable {
    case idle
    case running
    case completed
    case failed
    case cancelled
}

public enum WorkflowRunPhase: String, Sendable, Equatable, Codable {
    case idle
    case uploadingAssets
    case running
    case cancelling
    case completed
    case failed
    case cancelled
    case uncertain
}

public enum GeneratedOutputItem: Sendable, Equatable, Codable, Identifiable {
    case text(id: String, content: String)
    case image(id: String, url: String)
    case video(id: String, url: String)
    case audio(id: String, url: String)

    public var id: String {
        switch self {
        case .text(let id, _), .image(let id, _), .video(let id, _), .audio(let id, _):
            return id
        }
    }

    public var kind: IONodeKind {
        switch self {
        case .text: .text
        case .image: .image
        case .video: .video
        case .audio: .audio
        }
    }

    public var mediaURL: String? {
        switch self {
        case .text: nil
        case .image(_, let url), .video(_, let url), .audio(_, let url): url
        }
    }

    public var textContent: String? {
        switch self {
        case .text(_, let content): content
        default: nil
        }
    }
}

public struct GenerationResultVersion: Sendable, Equatable, Codable, Identifiable {
    public let id: String
    public let runId: String
    public let nodeId: String
    public let nodeLabel: String
    public let createdAt: Int64
    public let durationMs: Int?
    public let items: [GeneratedOutputItem]
    public let parameters: [String: String]
    public let rawOutputs: [String: JSONValue]

    public init(
        id: String = UUID().uuidString.lowercased(),
        runId: String,
        nodeId: String,
        nodeLabel: String,
        createdAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        durationMs: Int? = nil,
        items: [GeneratedOutputItem],
        parameters: [String: String],
        rawOutputs: [String: JSONValue]
    ) {
        self.id = id
        self.runId = runId
        self.nodeId = nodeId
        self.nodeLabel = nodeLabel
        self.createdAt = createdAt
        self.durationMs = durationMs
        self.items = items
        self.parameters = parameters
        self.rawOutputs = rawOutputs
    }
}

public struct PreflightWarning: Sendable, Equatable, Identifiable {
    public var id: String { "\(nodeId):\(message)" }
    public let nodeId: String
    public let nodeLabel: String
    public let message: String
    public let needsModelSettings: Bool

    public init(nodeId: String, nodeLabel: String, message: String, needsModelSettings: Bool = false) {
        self.nodeId = nodeId
        self.nodeLabel = nodeLabel
        self.message = message
        self.needsModelSettings = needsModelSettings
    }
}

public enum ExecutionLogLevel: String, Sendable, Codable {
    case info
    case success
    case warning
    case error
}

public struct ExecutionLogEntry: Sendable, Identifiable, Equatable {
    public let id: String
    public let timestamp: Int64
    public let level: ExecutionLogLevel
    public let nodeId: String?
    public let nodeLabel: String?
    public let message: String

    public init(
        id: String = UUID().uuidString.lowercased(),
        timestamp: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        level: ExecutionLogLevel,
        nodeId: String? = nil,
        nodeLabel: String? = nil,
        message: String
    ) {
        self.id = id
        self.timestamp = timestamp
        self.level = level
        self.nodeId = nodeId
        self.nodeLabel = nodeLabel
        self.message = message
    }
}

public struct ExecutionVideoRecovery: Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    public let nodeId: String
}

public struct ExecutionRunRecord: Sendable, Identifiable, Equatable {
    public let id: String
    public let runId: String
    public let startedAt: Int64
    public let durationMs: Int?
    public let status: String
    public let successCount: Int
    public let failCount: Int
    public let summary: String
    public let recoverableVideos: [ExecutionVideoRecovery]

    public init(
        id: String = UUID().uuidString.lowercased(),
        runId: String,
        startedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        durationMs: Int?,
        status: String,
        successCount: Int,
        failCount: Int,
        summary: String,
        recoverableVideos: [ExecutionVideoRecovery] = []
    ) {
        self.id = id
        self.runId = runId
        self.startedAt = startedAt
        self.durationMs = durationMs
        self.status = status
        self.successCount = successCount
        self.failCount = failCount
        self.summary = summary
        self.recoverableVideos = recoverableVideos
    }
}

public struct NodeExecutionFailure: Sendable, Equatable, Identifiable {
    public var id: String { "\(nodeId):\(message)" }
    public let nodeId: String
    public let nodeLabel: String
    public let message: String
    public let interrupted: Bool

    public init(nodeId: String, nodeLabel: String, message: String, interrupted: Bool) {
        self.nodeId = nodeId
        self.nodeLabel = nodeLabel
        self.message = message
        self.interrupted = interrupted
    }
}

public struct RunStatusSnapshot: Sendable, Equatable {
    public let runId: String
    public let status: String
    public let workflowId: String?
    public let error: String?
    public let interrupted: Bool
    public let successCount: Int?
    public let failCount: Int?
    public let totalSteps: Int?
    public let outputs: [String]
    public let nodeResults: [RecoveredExecutionResult]
    public let failures: [RecoveredExecutionFailure]
    public let durationMs: Int?

    public var terminalEvent: WorkflowExecutionEvent? {
        guard !interrupted else { return nil }
        return switch status {
        case "completed":
            .runCompleted(successCount: successCount ?? 0, failCount: failCount ?? 0, totalDurationMs: durationMs)
        case "failed": .runFailed(error: error ?? "任务执行失败。")
        case "cancelled": .runCancelled(message: error ?? "任务已取消。")
        default: nil
        }
    }
}

public struct RecoveredExecutionResult: Decodable, Sendable, Equatable {
    public let nodeId: String
    public let outputs: [String: JSONValue]
    public let duration: Int?
}

public struct RecoveredExecutionFailure: Decodable, Sendable, Equatable {
    public let nodeId: String
    public let error: String
}

public enum WorkflowExecutionEvent: Sendable, Equatable {
    case runIdentified(runId: String)
    case runStarted(totalSteps: Int)
    case nodeStarted(nodeId: String)
    case nodeProgress(nodeId: String, message: String, streamChunk: String?, progress: Double?)
    case nodeCompleted(nodeId: String, outputs: [String: JSONValue], durationMs: Int?)
    case nodeFailed(nodeId: String, error: String, interrupted: Bool)
    case runCompleted(successCount: Int, failCount: Int, totalDurationMs: Int?)
    case runFailed(error: String)
    case runCancelled(message: String)
    case validationFailed(error: String)
}

public struct WorkflowExecutionOutcome: Sendable, Equatable {
    public let phase: WorkflowRunPhase
    public let runId: String?
    public let message: String?
    public let needsStatusVerification: Bool
}

public enum ExecutionPayloadBuilder {
    /// Collects targetNodeId and all its upstream ancestors (or full document when targetNodeId == nil).
    public static func selectSubgraph(
        document: WorkflowDocument,
        targetNodeId: String?
    ) -> (nodes: [WorkflowNode], edges: [WorkflowEdge]) {
        let nodes = document.nodes.filter { $0.normalizedType != "group" }
        let disabled = nodes.filter { $0.data["disabled"]?.boolValue == true }
        let disabledIds = Set(disabled.map(\.id))
        let executableNodes = nodes.filter { !disabledIds.contains($0.id) }
        let unifiedNodes = Set(nodes.filter { ["ai", "io"].contains($0.normalizedType) }.map(\.id))
        var edges = WorkflowInspector.projectedWorkflowEdges(document: document).map { edge in
            var canonical = edge
            if unifiedNodes.contains(edge.source), edge.sourceHandle == "out" { canonical.sourceHandle = "result" }
            if unifiedNodes.contains(edge.target), edge.targetHandle == "in" { canonical.targetHandle = "input" }
            return canonical
        }

        for node in disabled {
            let incoming = edges.filter { $0.target == node.id && ["input", "in"].contains($0.targetHandle ?? "") }
            let outgoing = edges.filter { $0.source == node.id && ["result", "out"].contains($0.sourceHandle ?? "") }
            edges.removeAll { $0.source == node.id || $0.target == node.id }
            guard node.normalizedType == "ai" || node.normalizedType == "io" else { continue }
            for source in incoming {
                for target in outgoing {
                    var projected = target
                    projected.id = "\(source.id):disabled:\(node.id):\(target.id)"
                    projected.source = source.source
                    projected.sourceHandle = source.sourceHandle
                    edges.append(projected)
                }
            }
        }

        guard let targetNodeId else { return (executableNodes, edges) }
        guard executableNodes.contains(where: { $0.id == targetNodeId }) else { return ([], []) }
        let incoming = Dictionary(grouping: edges, by: \.target)
        var required = Set<String>()
        var queue = [targetNodeId]
        while let current = queue.popLast() {
            guard required.insert(current).inserted else { continue }
            queue.append(contentsOf: (incoming[current] ?? []).map(\.source))
        }
        return (executableNodes.filter { required.contains($0.id) },
                edges.filter { required.contains($0.source) && required.contains($0.target) })
    }

    public static func executionPreview(draft: WorkflowDraft, targetNodeId: String?) -> WorkflowImportPreview {
        var document = draft.preview.document
        let graph = selectSubgraph(document: document, targetNodeId: targetNodeId)
        document.nodes = graph.nodes
        document.edges = graph.edges
        return WorkflowInspector.buildPreview(document: document, resolvedAssetURLs: Set(draft.assetsByURL.keys))
    }

    public static func remapURLs(in value: JSONValue, urlMap: [String: String]) -> JSONValue {
        guard !urlMap.isEmpty else { return value }
        switch value {
        case .string(let s):
            return .string(urlMap[s] ?? s)
        case .array(let arr):
            return .array(arr.map { remapURLs(in: $0, urlMap: urlMap) })
        case .object(let obj):
            return .object(obj.mapValues { remapURLs(in: $0, urlMap: urlMap) })
        default:
            return value
        }
    }

    /// Sorts incoming edges for multi-input AI/IO nodes by `inputOrder` matching Electron's `sortEdgesByInputOrder`.
    private static func sortEdgesByInputOrder(nodes: [WorkflowNode], edges: [WorkflowEdge]) -> [WorkflowEdge] {
        let multiInputById = Dictionary(
            nodes.filter { $0.normalizedType == "ai" || $0.normalizedType == "io" }.map { ($0.id, $0) },
            uniquingKeysWith: { first, _ in first }
        )
        var targetGroups: [String: [WorkflowEdge]] = [:]
        var targetOrder: [String] = []
        var otherEdges: [WorkflowEdge] = []

        for edge in edges {
            if multiInputById[edge.target] != nil {
                if targetGroups[edge.target] == nil { targetOrder.append(edge.target) }
                targetGroups[edge.target, default: []].append(edge)
            } else {
                otherEdges.append(edge)
            }
        }

        let typeKeys = ["text", "image", "video", "audio", "_legacy"]
        var sorted = otherEdges
        for targetId in targetOrder {
            var group = targetGroups[targetId] ?? []
            if group.count > 1, let node = multiInputById[targetId], let rawOrder = node.data["inputOrder"] {
                var orderedEdgeIds: [String] = []
                var seen = Set<String>()
                if let obj = rawOrder.objectValue {
                    for key in typeKeys {
                        for entry in obj[key]?.arrayValue ?? [] {
                            if let eid = entry.stringValue?.components(separatedBy: "/").first, seen.insert(eid).inserted {
                                orderedEdgeIds.append(eid)
                            }
                        }
                    }
                } else if let arr = rawOrder.arrayValue {
                    for entry in arr {
                        if let eid = entry.stringValue?.components(separatedBy: "/").first, seen.insert(eid).inserted {
                            orderedEdgeIds.append(eid)
                        }
                    }
                }
                if !orderedEdgeIds.isEmpty {
                    let rank = Dictionary(uniqueKeysWithValues: orderedEdgeIds.enumerated().map { ($1, $0) })
                    group.sort { a, b in
                        let ra = rank[a.id] ?? Int.max
                        let rb = rank[b.id] ?? Int.max
                        return ra < rb
                    }
                }
            }
            sorted.append(contentsOf: group)
        }
        return sorted
    }

    /// Builds the POST /api/execute/:id payload matching Electron's draft execution contract.
    public static func buildPayload(
        document: WorkflowDocument,
        targetNodeId: String? = nil,
        urlMap: [String: String] = [:],
        cachedNodeOutputs: [String: [String: JSONValue]]? = nil
    ) -> [String: JSONValue] {
        let graph = selectSubgraph(document: document, targetNodeId: targetNodeId)
        let unsortedEdges = graph.edges
        let edgesByTarget = Dictionary(grouping: unsortedEdges, by: \.target)
        let rawNodes = graph.nodes.map { original in
            var node = original
            guard let order = node.data["inputOrder"], let incoming = edgesByTarget[node.id] else { return node }
            let ids = Set(incoming.map(\.id))
            let aliases = Dictionary(incoming.map { ("proj_\($0.source)_\($0.target)", $0.id) },
                                     uniquingKeysWith: { first, _ in first })
            func remapOrder(_ entries: [JSONValue]) -> [JSONValue] {
                entries.map { entry in
                    guard let key = entry.stringValue else { return entry }
                    let parts = key.split(separator: "/", maxSplits: 1).map(String.init)
                    guard let id = parts.first, !ids.contains(id), let replacement = aliases[id] else { return entry }
                    return .string(([replacement] + parts.dropFirst()).joined(separator: "/"))
                }
            }
            if let entries = order.arrayValue {
                node.data["inputOrder"] = .array(remapOrder(entries))
            } else if let groups = order.objectValue {
                node.data["inputOrder"] = .object(groups.mapValues { value in
                    value.arrayValue.map { .array(remapOrder($0)) } ?? value
                })
            }
            return node
        }
        let rawEdges = sortEdgesByInputOrder(nodes: rawNodes, edges: unsortedEdges)
        let upstreamTargets = Set(rawEdges.map(\.target))

        var preparedNodes: [JSONValue] = []
        for original in rawNodes {
            var node = original
            var remappedData = node.data.mapValues { remapURLs(in: $0, urlMap: urlMap) }

            // Synthesize _rawContent + _rawImageIds/_rawVideoIds/_rawAudioIds for standalone IO nodes (payload only)
            if node.normalizedType == "io" && !upstreamTargets.contains(node.id) {
                var combined: [JSONValue] = []
                var rawImageIds: [JSONValue] = []
                var rawVideoIds: [JSONValue] = []
                var rawAudioIds: [JSONValue] = []

                let text = remappedData["text"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                if !text.isEmpty {
                    combined.append(.string(text))
                }
                for file in node.attachments {
                    let mappedURL = urlMap[file.url] ?? file.url
                    guard !mappedURL.isEmpty else { continue }
                    combined.append(.string(mappedURL))
                    let fileID = Int64(file.id).map(JSONValue.int) ?? .string(file.id)
                    let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(mappedURL)
                    switch kind {
                    case .image: rawImageIds.append(fileID)
                    case .video: rawVideoIds.append(fileID)
                    case .audio: rawAudioIds.append(fileID)
                    case .text: break
                    }
                }
                if combined.count == 1 {
                    remappedData["_rawContent"] = combined[0]
                } else if combined.count > 1 {
                    remappedData["_rawContent"] = .array(combined)
                }
                if !rawImageIds.isEmpty { remappedData["_rawImageIds"] = .array(rawImageIds) }
                if !rawVideoIds.isEmpty { remappedData["_rawVideoIds"] = .array(rawVideoIds) }
                if !rawAudioIds.isEmpty { remappedData["_rawAudioIds"] = .array(rawAudioIds) }
            }
            node.data = remappedData
            if let encoded = try? JSONEncoder().encode(node),
               let jsonVal = try? JSONDecoder().decode(JSONValue.self, from: encoded) {
                preparedNodes.append(jsonVal)
            }
        }

        var preparedEdges: [JSONValue] = []
        for edge in rawEdges {
            if let encoded = try? JSONEncoder().encode(edge),
               let jsonVal = try? JSONDecoder().decode(JSONValue.self, from: encoded) {
                preparedEdges.append(jsonVal)
            }
        }

        var payload: [String: JSONValue] = [
            "source": .string("draft"),
            "name": .string(document.name),
            "nodes": .array(preparedNodes),
            "edges": .array(preparedEdges),
        ]
        if let cachedNodeOutputs, !cachedNodeOutputs.isEmpty {
            payload["cachedNodeOutputs"] = .object(cachedNodeOutputs.mapValues { .object($0) })
        }
        return payload
    }

    public static func parseSSEEvent(_ frame: SSEEventFrame) -> WorkflowExecutionEvent? {
        let payload: [String: JSONValue]
        if let data = frame.data.data(using: .utf8),
           let decoded = try? JSONDecoder().decode(JSONValue.self, from: data),
           let obj = decoded.objectValue {
            payload = obj
        } else {
            payload = [:]
        }

        switch frame.event {
        case "workflow_log", "workflow_snapshot_built":
            if let runId = payload["runId"]?.stringValue, !runId.isEmpty {
                return .runIdentified(runId: runId)
            }
            return nil
        case "workflow_run_started":
            let steps = payload["totalSteps"]?.intValue ?? 0
            return .runStarted(totalSteps: steps)
        case "workflow_node_started":
            guard let nodeId = payload["nodeId"]?.stringValue else { return nil }
            return .nodeStarted(nodeId: nodeId)
        case "workflow_node_progress":
            guard let nodeId = payload["nodeId"]?.stringValue else { return nil }
            let msg = payload["message"]?.stringValue ?? ""
            let chunk = payload["chunk"]?.stringValue ?? payload["delta"]?.stringValue ?? payload["text"]?.stringValue
            let progress = payload["progress"]?.doubleValue
            return .nodeProgress(nodeId: nodeId, message: msg, streamChunk: chunk, progress: progress)
        case "workflow_node_completed":
            guard let nodeId = payload["nodeId"]?.stringValue else { return nil }
            let outputs = payload["outputs"]?.objectValue ?? [:]
            let duration = payload["duration"]?.intValue
            return .nodeCompleted(nodeId: nodeId, outputs: outputs, durationMs: duration)
        case "workflow_node_failed":
            guard let nodeId = payload["nodeId"]?.stringValue else { return nil }
            let error = payload["error"]?.stringValue ?? "节点执行失败"
            let interrupted = payload["interrupted"]?.boolValue ?? false
            return .nodeFailed(nodeId: nodeId, error: error, interrupted: interrupted)
        case "workflow_run_completed":
            return .runCompleted(
                successCount: payload["successCount"]?.intValue ?? 0,
                failCount: payload["failCount"]?.intValue ?? 0,
                totalDurationMs: payload["totalDuration"]?.intValue
            )
        case "workflow_run_failed", "workflow_error":
            return .runFailed(error: payload["error"]?.stringValue ?? "工作流执行失败")
        case "workflow_run_cancelled":
            return .runCancelled(message: payload["error"]?.stringValue ?? "已取消执行")
        case "workflow_validation_failed":
            return .validationFailed(error: payload["error"]?.stringValue ?? "工作流校验未通过")
        default:
            return nil
        }
    }

    public static func extractOutputItems(from outputs: [String: JSONValue]) -> [GeneratedOutputItem] {
        var rawValues: [String] = []

        func collect(_ value: JSONValue?) {
            guard let value else { return }
            switch value {
            case .string(let s):
                let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty { rawValues.append(trimmed) }
            case .array(let items):
                for item in items { collect(item) }
            default:
                break
            }
        }

        if let result = outputs["result"] {
            collect(result)
        } else {
            collect(outputs["images"])
            collect(outputs["video"])
            collect(outputs["audio"])
            collect(outputs["response"])
        }

        // Deduplicate while preserving order
        var seen = Set<String>()
        var items: [GeneratedOutputItem] = []
        for (idx, value) in rawValues.enumerated() where seen.insert(value).inserted {
            let itemId = "out_\(idx)_\(UUID().uuidString.prefix(6).lowercased())"
            let kind = classifyOutputString(value)
            switch kind {
            case .image: items.append(.image(id: itemId, url: value))
            case .video: items.append(.video(id: itemId, url: value))
            case .audio: items.append(.audio(id: itemId, url: value))
            case .text: items.append(.text(id: itemId, content: value))
            }
        }
        return items
    }

    public static func classifyOutputString(_ value: String) -> IONodeKind {
        let lower = value.lowercased()
        let isMediaPath = lower.hasPrefix("/api/outputs/") || lower.hasPrefix("/api/files/")
            || lower.hasPrefix("/api/runtime/") || lower.hasPrefix("data:") || lower.hasPrefix("http://") || lower.hasPrefix("https://")
        guard isMediaPath else { return .text }
        if lower.hasPrefix("data:video/") || lower.range(of: #"\.(mp4|webm|mov|m4v|mkv)([?#]|$)"#, options: .regularExpression) != nil {
            return .video
        }
        if lower.hasPrefix("data:audio/") || lower.range(of: #"\.(mp3|m4a|ogg|wav|aac|flac)([?#]|$)"#, options: .regularExpression) != nil {
            return .audio
        }
        if lower.hasPrefix("data:image/") || lower.range(of: #"\.(png|jpe?g|webp|gif|svg|avif|bmp|heic)([?#]|$)"#, options: .regularExpression) != nil {
            return .image
        }
        return .text
    }

    public static func summarizeParameters(for node: WorkflowNode) -> [String: String] {
        var params: [String: String] = ["类型": node.normalizedType]
        if node.normalizedType == "ai" {
            params["模式"] = node.aiPrimaryMode.title
            if !node.aiModelRoute.isEmpty { params["模型"] = node.aiModelRoute }
            let prompt = node.data[node.promptField]?.stringValue ?? ""
            if !prompt.isEmpty { params["提示词"] = prompt }
            if let ratio = node.data["ratio"]?.stringValue, !ratio.isEmpty { params["比例"] = ratio }
            if let res = node.data["imageResolution"]?.stringValue, !res.isEmpty { params["分辨率"] = res }
            if let vres = node.data["videoResolution"]?.stringValue, !vres.isEmpty { params["视频分辨率"] = vres }
            if let n = node.data["n"]?.intValue { params["数量"] = "\(n)" }
            if let duration = node.data["duration"]?.intValue { params["时长"] = duration == -1 ? "自动" : "\(duration) 秒" }
            if node.data["firstLastFrame"]?.boolValue == true { params["首尾帧"] = "开启" }
            if let voice = node.data["voice"]?.stringValue, !voice.isEmpty { params["音色"] = voice }
        }
        return params
    }

    /// Preflight checks enabled nodes in the target subgraph before launching a billed run.
    public static func preflightValidate(
        document: WorkflowDocument,
        targetNodeId: String?,
        catalog: ModelCatalog
    ) -> [PreflightWarning] {
        let (subNodes, subEdges) = selectSubgraph(document: document, targetNodeId: targetNodeId)
        let incomingTargets = Set(subEdges.map(\.target))
        var warnings: [PreflightWarning] = []

        for node in subNodes {
            guard node.normalizedType != "group", node.data["disabled"]?.boolValue != true else { continue }
            if node.normalizedType == "ai" {
                guard node.explicitAIMode != nil else {
                    warnings.append(PreflightWarning(
                        nodeId: node.id,
                        nodeLabel: node.label,
                        message: "尚未选择 AI 节点类型（对话 / 图像 / 视频 / 音频）。",
                        needsModelSettings: false
                    ))
                    continue
                }
                let selectedModel = node.data["model"]?.stringValue ?? ""
                let available = catalog.options(for: node)
                if selectedModel.isEmpty {
                    warnings.append(PreflightWarning(
                        nodeId: node.id,
                        nodeLabel: node.label,
                        message: available.isEmpty
                            ? "暂无已启用的\(node.aiPrimaryMode.title)模型，请先在模型设置中导入并启用。"
                            : "尚未选择\(node.aiPrimaryMode.title)模型。",
                        needsModelSettings: available.isEmpty
                    ))
                } else if !available.contains(where: { $0.id == selectedModel }) {
                    warnings.append(PreflightWarning(
                        nodeId: node.id,
                        nodeLabel: node.label,
                        message: "已选模型「\(selectedModel)」未在当前已启用的连接中匹配，请重新选择或检查密钥。",
                        needsModelSettings: true
                    ))
                }
            } else if node.normalizedType == "io" && !incomingTargets.contains(node.id) {
                if node.data["requireReferenceImage"]?.boolValue == true && node.attachments.isEmpty {
                    warnings.append(PreflightWarning(
                        nodeId: node.id,
                        nodeLabel: node.label,
                        message: "该模板节点需要先上传参考图后再运行。",
                        needsModelSettings: false
                    ))
                }
            }
        }
        return warnings
    }

    /// Computes a deterministic per-node DAG fingerprint (node data + upstream ancestors' fingerprints)
    /// so unchanged upstream nodes can reuse `cachedNodeOutputs` without re-running billed AI calls.
    public static func computeNodeFingerprints(document: WorkflowDocument) -> [String: String] {
        let byId = Dictionary(document.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let graph = selectSubgraph(document: document, targetNodeId: nil)
        let sortedEdges = sortEdgesByInputOrder(nodes: graph.nodes, edges: graph.edges)
        var incoming: [String: [WorkflowEdge]] = [:]
        for edge in sortedEdges {
            incoming[edge.target, default: []].append(edge)
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        var memo: [String: String] = [:]
        var visiting = Set<String>()

        func fingerprint(_ id: String) -> String {
            if let existing = memo[id] { return existing }
            guard let node = byId[id], visiting.insert(id).inserted else { return id }
            defer { visiting.remove(id) }
            let dataStr = (try? String(data: encoder.encode(node.data), encoding: .utf8)) ?? ""
            let upParts = (incoming[id] ?? []).map { "\($0.source):\($0.sourceHandle ?? "result")->\($0.targetHandle ?? "input")[\(fingerprint($0.source))]" }
            let combined = "\(node.normalizedType)|\(dataStr)|\(upParts.joined(separator: ","))"
            memo[id] = combined
            return combined
        }

        for node in document.nodes {
            _ = fingerprint(node.id)
        }
        return memo
    }
}

public actor WorkflowExecutionService {
    private let client: StudioAPIClient
    private var uploadedURLCache: [String: (digest: SHA256.Digest, url: String)] = [:]

    public init(client: StudioAPIClient) {
        self.client = client
    }

    public func uploadAsset(_ asset: InspectedArchiveAsset) async throws -> String {
        let cacheKey = asset.url
        let digest = SHA256.hash(data: asset.data)
        if let cached = uploadedURLCache[cacheKey], cached.digest == digest {
            return cached.url
        }
        let boundary = "SueLrBoundary-\(UUID().uuidString.replacingOccurrences(of: "-", with: ""))"
        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        let safeName = WorkflowArchiveInspector.safeArchiveName(asset.fileName).replacingOccurrences(of: "\"", with: "")
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"\(safeName)\"\r\n".utf8))
        body.append(Data("Content-Type: \(asset.mimeType)\r\n\r\n".utf8))
        body.append(asset.data)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))

        var request = try client.makeRequest(
            path: "/api/files/upload",
            method: "POST",
            body: body,
            contentType: "multipart/form-data; boundary=\(boundary)"
        )
        request.timeoutInterval = 120
        let (data, response) = try await client.session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let text = String(data: data, encoding: .utf8) ?? ""
            throw StudioAPIError.httpStatus((response as? HTTPURLResponse)?.statusCode ?? 0, text)
        }
        let parsed = try JSONDecoder().decode(JSONValue.self, from: data)
        guard parsed["success"]?.boolValue == true,
              let uploadedURL = parsed["data"]?["url"]?.stringValue, !uploadedURL.isEmpty else {
            throw StudioAPIError.httpStatus(http.statusCode, "上传响应缺少 url")
        }
        uploadedURLCache[cacheKey] = (digest, uploadedURL)
        return uploadedURL
    }

    public func syncDraftAssets(_ draft: WorkflowDraft, targetNodeId: String? = nil) async throws -> [String: String] {
        let neededRefs = ExecutionPayloadBuilder.executionPreview(draft: draft, targetNodeId: targetNodeId).orderedAssetReferences

        var urlMap: [String: String] = [:]
        for ref in neededRefs {
            if let asset = draft.assetsByURL[ref] {
                urlMap[ref] = try await uploadAsset(asset)
            }
        }
        return urlMap
    }

    /// Streams workflow execution via SSE. Never auto-retries when connection drops or outcome is uncertain!
    public func execute(
        draft: WorkflowDraft,
        targetNodeId: String? = nil,
        cachedNodeOutputs: [String: [String: JSONValue]]? = nil,
        onEvent: @Sendable (WorkflowExecutionEvent) async -> Void
    ) async -> WorkflowExecutionOutcome {
        let execution = ExecutionPayloadBuilder.executionPreview(draft: draft, targetNodeId: targetNodeId)
        guard !execution.document.nodes.isEmpty, execution.canExecuteSafely else {
            let msg = execution.document.nodes.isEmpty ? "所选范围没有可执行节点。" : "执行范围包含不支持的节点或缺失素材。"
            await onEvent(.validationFailed(error: msg))
            return WorkflowExecutionOutcome(phase: .failed, runId: nil, message: msg, needsStatusVerification: false)
        }

        let urlMap: [String: String]
        do {
            urlMap = try await syncDraftAssets(draft, targetNodeId: targetNodeId)
        } catch {
            let msg = "上传素材到本地引擎失败：\(error.localizedDescription)"
            await onEvent(.runFailed(error: msg))
            return WorkflowExecutionOutcome(phase: .failed, runId: nil, message: msg, needsStatusVerification: false)
        }

        let workflowId = sanitizeWorkflowId(draft.preview.document.id)
        let payload = ExecutionPayloadBuilder.buildPayload(
            document: draft.preview.document,
            targetNodeId: targetNodeId,
            urlMap: urlMap,
            cachedNodeOutputs: cachedNodeOutputs
        )

        let bodyData: Data
        let request: URLRequest
        do {
            bodyData = try JSONEncoder().encode(payload)
            var req = try client.makeRequest(
                path: "/api/execute/\(workflowId)",
                method: "POST",
                body: bodyData,
                contentType: "application/json"
            )
            req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
            req.timeoutInterval = 3600
            request = req
        } catch {
            let msg = "构造执行请求失败：\(error.localizedDescription)"
            await onEvent(.runFailed(error: msg))
            return WorkflowExecutionOutcome(phase: .failed, runId: nil, message: msg, needsStatusVerification: false)
        }

        var activeRunId: String?
        var terminalOutcome: WorkflowExecutionOutcome?

        do {
            let (bytes, response) = try await client.session.bytes(for: request)
            guard let http = response as? HTTPURLResponse else {
                return WorkflowExecutionOutcome(phase: .uncertain, runId: activeRunId, message: "本地引擎未返回有效响应，请核对任务状态。", needsStatusVerification: true)
            }
            guard (200..<300).contains(http.statusCode) else {
                var errData = Data()
                for try await byte in bytes { errData.append(byte) }
                let detail = String(data: errData, encoding: .utf8) ?? "HTTP \(http.statusCode)"
                await onEvent(.runFailed(error: detail))
                return WorkflowExecutionOutcome(phase: .failed, runId: activeRunId, message: detail, needsStatusVerification: false)
            }

            var parser = SSEEventParser()
            var lineBuffer = Data()
            for try await byte in bytes {
                lineBuffer.append(byte)
                if byte == 0x0A { // '\n'
                    if let chunk = String(data: lineBuffer, encoding: .utf8) {
                        for frame in parser.feed(chunk) {
                            guard let event = ExecutionPayloadBuilder.parseSSEEvent(frame) else { continue }
                            if case .runIdentified(let runId) = event {
                                activeRunId = runId
                            }
                            await onEvent(event)
                            switch event {
                            case .runCompleted(let ok, let fail, _):
                                terminalOutcome = WorkflowExecutionOutcome(
                                    phase: .completed,
                                    runId: activeRunId,
                                    message: "执行完成（成功 \(ok) 步，失败 \(fail) 步）",
                                    needsStatusVerification: false
                                )
                            case .runFailed(let err), .validationFailed(let err):
                                terminalOutcome = WorkflowExecutionOutcome(
                                    phase: .failed,
                                    runId: activeRunId,
                                    message: err,
                                    needsStatusVerification: false
                                )
                            case .runCancelled(let msg):
                                terminalOutcome = WorkflowExecutionOutcome(
                                    phase: .cancelled,
                                    runId: activeRunId,
                                    message: msg,
                                    needsStatusVerification: false
                                )
                            default:
                                break
                            }
                        }
                    }
                    lineBuffer.removeAll(keepingCapacity: true)
                }
            }
        } catch {
            // A transport failure does not establish whether the provider ran the request.
            let detail = activeRunId.map {
                "连接中断，任务（\($0)）结果尚未确认。为避免重复扣费已停止自动重试，请核对任务状态后再决定是否手动重试。"
            } ?? "执行连接中断：\(error.localizedDescription)。请核对后再决定是否手动重试。"
            return WorkflowExecutionOutcome(phase: .uncertain, runId: activeRunId, message: detail, needsStatusVerification: true)
        }

        if let terminalOutcome { return terminalOutcome }

        return WorkflowExecutionOutcome(
            phase: .uncertain,
            runId: activeRunId,
            message: "流式连接已关闭但未收到结束状态\(activeRunId.map { "（\($0)）" } ?? "")。请核对任务状态，切勿盲目重复提交。",
            needsStatusVerification: true
        )
    }

    public func cancel(runId: String) async throws -> String {
        let request = try client.makeRequest(path: "/api/execute/runs/\(runId)/cancel", method: "POST")
        let (data, response) = try await client.session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let text = String(data: data, encoding: .utf8) ?? ""
            throw StudioAPIError.httpStatus((response as? HTTPURLResponse)?.statusCode ?? 0, text)
        }
        let parsed = try JSONDecoder().decode(JSONValue.self, from: data)
        return parsed["data"]?["message"]?.stringValue ?? "已发送取消请求"
    }

    public func fetchRunStatus(runId: String) async throws -> RunStatusSnapshot {
        let request = try client.makeRequest(path: "/api/execute/runs/\(runId)/status", method: "GET")
        let (data, response) = try await client.session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let text = String(data: data, encoding: .utf8) ?? ""
            throw StudioAPIError.httpStatus((response as? HTTPURLResponse)?.statusCode ?? 0, text)
        }
        let parsed = try JSONDecoder().decode(JSONValue.self, from: data)
        let payload = parsed["data"]?.objectValue ?? [:]
        return RunStatusSnapshot(
            runId: payload["runId"]?.stringValue ?? runId,
            status: payload["status"]?.stringValue ?? "idle",
            workflowId: payload["workflowId"]?.stringValue,
            error: payload["error"]?.stringValue,
            interrupted: payload["interrupted"]?.boolValue == true,
            successCount: payload["successCount"]?.intValue,
            failCount: payload["failCount"]?.intValue,
            totalSteps: payload["totalSteps"]?.intValue,
            outputs: (payload["outputs"]?.arrayValue ?? []).compactMap(\.stringValue),
            nodeResults: decodeStatusEntries(payload["nodeResults"]),
            failures: decodeStatusEntries(payload["failures"]),
            durationMs: payload["totalDuration"]?.intValue
        )
    }

    private func decodeStatusEntries<T: Decodable>(_ value: JSONValue?) -> [T] {
        guard let value, let data = try? JSONEncoder().encode(value) else { return [] }
        return (try? JSONDecoder().decode([T].self, from: data)) ?? []
    }

    public func fetchRunHistory(workflowId: String) async throws -> [ExecutionRunRecord] {
        let request = try client.makeRequest(path: "/api/execute/\(sanitizeWorkflowId(workflowId))/history", method: "GET")
        let (data, response) = try await client.session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw StudioAPIError.httpStatus((response as? HTTPURLResponse)?.statusCode ?? 0, "无法读取运行历史。")
        }
        let payload = try JSONDecoder().decode(JSONValue.self, from: data)
        return (payload["data"]?.arrayValue ?? []).compactMap { entry in
            guard let runId = entry["runId"]?.stringValue,
                  let startedAt = entry["startedAt"]?.intValue else { return nil }
            let successes = entry["successCount"]?.intValue ?? 0
            let failures = entry["failCount"]?.intValue ?? 0
            let status = switch entry["status"]?.stringValue {
            case "completed": failures > 0 ? "部分失败" : "已完成"
            case "cancelled": "已取消"
            case "running": "运行中"
            case "interrupted": "已中断"
            default: "失败"
            }
            return ExecutionRunRecord(id: runId, runId: runId, startedAt: Int64(startedAt),
                                      durationMs: entry["totalDuration"]?.intValue, status: status,
                                      successCount: successes, failCount: failures,
                                      summary: entry["error"]?.stringValue ?? "成功 \(successes) 步，失败 \(failures) 步",
                                      recoverableVideos: decodeStatusEntries(entry["recoverableVideos"]))
        }
    }

    private func sanitizeWorkflowId(_ raw: String) -> String {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
        let filtered = String(raw.unicodeScalars.filter { allowed.contains($0) }.prefix(100))
        return filtered.isEmpty ? "wf_native_draft" : filtered
    }
}
