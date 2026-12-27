import Foundation

public struct WorkflowClipboardPayload: Sendable, Equatable, Codable {
    public let nodes: [WorkflowNode]
    public let edges: [WorkflowEdge]

    public init(nodes: [WorkflowNode], edges: [WorkflowEdge]) {
        self.nodes = nodes
        self.edges = edges
    }
}

public enum CanvasEditError: LocalizedError, Equatable {
    case locked
    case missingNode(String)
    case unsupportedNodeType(String)
    case selfLoop
    case groupPortUnsupported
    case invalidPort(String)
    case duplicateEdge
    case cycleDetected
    case edgeNotFound(String)
    case invalidGroupSelection

    public var errorDescription: String? {
        switch self {
        case .locked:
            return "节点或所属分组已锁定，无法修改。"
        case .missingNode(let id):
            return "找不到目标节点：\(id)。"
        case .unsupportedNodeType(let type):
            return "暂不支持编辑节点类型「\(type)」。"
        case .selfLoop:
            return "不能将节点连接到自身。"
        case .groupPortUnsupported:
            return "不能直接从或向分组节点连线，请连接组内具体节点。"
        case .invalidPort(let port):
            return "无效的端口标识：「\(port)」。"
        case .duplicateEdge:
            return "这两个端口之间已存在相同连线。"
        case .cycleDetected:
            return "检测到循环依赖，已拦截该连线。"
        case .edgeNotFound(let id):
            return "找不到指定连线：\(id)。"
        case .invalidGroupSelection:
            return "请选择至少一个未锁定且可分组的节点。"
        }
    }
}

public enum CanvasTopologyHelper {
    public static let gridSize: Double = 20.0

    public static func snap(_ position: WorkflowPosition, enabled: Bool) -> WorkflowPosition {
        guard enabled else { return position }
        return WorkflowPosition(
            x: (position.x / gridSize).rounded() * gridSize,
            y: (position.y / gridSize).rounded() * gridSize
        )
    }

    public static func constrainToParent(_ position: WorkflowPosition, node: WorkflowNode, parent: WorkflowNode?) -> WorkflowPosition {
        guard let parent, parent.normalizedType == "group" else { return position }
        let left = 20.0
        let top = 44.0
        return WorkflowPosition(
            x: min(max(left, position.x), max(left, parent.width - node.width - left)),
            y: min(max(top, position.y), max(top, parent.height - node.height - left))
        )
    }

    public static func absolutePosition(of nodeId: String, in nodes: [WorkflowNode]) -> WorkflowPosition {
        let byId = Dictionary(nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var x = 0.0
        var y = 0.0
        var current: String? = nodeId
        var depth = 0
        while let id = current, let node = byId[id], depth < 16 {
            x += node.position.x
            y += node.position.y
            current = node.parentId
            depth += 1
        }
        return WorkflowPosition(x: x, y: y)
    }

    public static func wouldCreateCycle(source: String, target: String, edges: [WorkflowEdge]) -> Bool {
        if source == target { return true }
        var adjacency: [String: [String]] = [:]
        for edge in edges {
            adjacency[edge.source, default: []].append(edge.target)
        }
        var visited = Set<String>()
        var queue = [target]
        while !queue.isEmpty {
            let current = queue.removeFirst()
            if current == source { return true }
            guard visited.insert(current).inserted else { continue }
            if let neighbors = adjacency[current] {
                queue.append(contentsOf: neighbors)
            }
        }
        return false
    }

    public static func validateConnection(
        source: String,
        sourceHandle: String,
        target: String,
        targetHandle: String,
        nodes: [WorkflowNode],
        edges: [WorkflowEdge]
    ) throws {
        guard source != target else { throw CanvasEditError.selfLoop }
        guard let srcNode = nodes.first(where: { $0.id == source }) else {
            throw CanvasEditError.missingNode(source)
        }
        guard let dstNode = nodes.first(where: { $0.id == target }) else {
            throw CanvasEditError.missingNode(target)
        }
        guard srcNode.isSupportedType else { throw CanvasEditError.unsupportedNodeType(srcNode.type) }
        guard dstNode.isSupportedType else { throw CanvasEditError.unsupportedNodeType(dstNode.type) }
        guard srcNode.normalizedType != "group" && dstNode.normalizedType != "group" else {
            throw CanvasEditError.groupPortUnsupported
        }
        let validSourceHandles: Set<String> = ["result", "out"]
        let validTargetHandles: Set<String> = ["input", "in"]
        guard validSourceHandles.contains(sourceHandle) else {
            throw CanvasEditError.invalidPort(sourceHandle)
        }
        guard validTargetHandles.contains(targetHandle) else {
            throw CanvasEditError.invalidPort(targetHandle)
        }
        let duplicate = edges.contains {
            $0.source == source && $0.target == target
                && ($0.sourceHandle ?? "result") == sourceHandle
                && ($0.targetHandle ?? "input") == targetHandle
        }
        guard !duplicate else { throw CanvasEditError.duplicateEdge }
        guard !wouldCreateCycle(source: source, target: target, edges: edges) else {
            throw CanvasEditError.cycleDetected
        }
    }
}
