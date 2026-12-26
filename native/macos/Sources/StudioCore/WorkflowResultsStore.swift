import Foundation

public enum ResultReuseError: LocalizedError, Equatable {
    case emptyVersion
    case missingMediaData(String)
    case incompatibleTargetIO(String)

    public var errorDescription: String? {
        switch self {
        case .emptyVersion:
            return "该历史版本没有可复用的结果内容。"
        case .missingMediaData(let url):
            return "尚未下载生成结果文件（\(url)），请稍候或重新加载后再复用。"
        case .incompatibleTargetIO(let detail):
            return "目标 IO 节点不可复用：\(detail)"
        }
    }
}

/// Persisted per-node generation result history with active version selection and non-destructive reuse.
public struct WorkflowResultsStore: Sendable, Codable, Equatable {
    public static let maxVersionsPerNode = 50

    public private(set) var versionsByNode: [String: [GenerationResultVersion]]
    public private(set) var selectedVersionByNode: [String: String]

    public init(
        versionsByNode: [String: [GenerationResultVersion]] = [:],
        selectedVersionByNode: [String: String] = [:]
    ) {
        self.versionsByNode = versionsByNode
        self.selectedVersionByNode = selectedVersionByNode
    }

    public var totalOutputCount: Int {
        versionsByNode.values.reduce(0) { sum, list in
            sum + list.reduce(0) { $0 + $1.items.count }
        }
    }

    public mutating func record(_ version: GenerationResultVersion) {
        var list = versionsByNode[version.nodeId] ?? []
        list.removeAll { $0.id == version.id }
        list.insert(version, at: 0)
        if list.count > Self.maxVersionsPerNode {
            list = Array(list.prefix(Self.maxVersionsPerNode))
        }
        versionsByNode[version.nodeId] = list
        selectedVersionByNode[version.nodeId] = version.id
    }

    public func versions(for nodeId: String) -> [GenerationResultVersion] {
        versionsByNode[nodeId] ?? []
    }

    public func activeVersion(for nodeId: String) -> GenerationResultVersion? {
        let list = versionsByNode[nodeId] ?? []
        if let selectedId = selectedVersionByNode[nodeId],
           let found = list.first(where: { $0.id == selectedId }) {
            return found
        }
        return list.first
    }

    public mutating func selectVersion(_ versionId: String, for nodeId: String) {
        guard let list = versionsByNode[nodeId], list.contains(where: { $0.id == versionId }) else { return }
        selectedVersionByNode[nodeId] = versionId
    }

    public mutating func deleteVersion(_ versionId: String, for nodeId: String) {
        guard var list = versionsByNode[nodeId] else { return }
        list.removeAll { $0.id == versionId }
        if list.isEmpty {
            versionsByNode.removeValue(forKey: nodeId)
            selectedVersionByNode.removeValue(forKey: nodeId)
        } else {
            versionsByNode[nodeId] = list
            if selectedVersionByNode[nodeId] == versionId {
                selectedVersionByNode[nodeId] = list[0].id
            }
        }
    }

    public mutating func clearOtherVersions(keeping versionId: String, for nodeId: String) {
        guard let list = versionsByNode[nodeId],
              let keep = list.first(where: { $0.id == versionId }) else { return }
        versionsByNode[nodeId] = [keep]
        selectedVersionByNode[nodeId] = keep.id
    }

    public func allMediaURLs() -> [String] {
        var seen = Set<String>()
        var urls: [String] = []
        for versions in versionsByNode.values {
            for version in versions {
                for item in version.items {
                    if let url = item.mediaURL, seen.insert(url).inserted {
                        urls.append(url)
                    }
                }
            }
        }
        return urls
    }

    /// Reuses a specific historical version (or one item from it) as an IO node input without mutating the original version!
    @discardableResult
    public static func reuseAsInput(
        version: GenerationResultVersion,
        itemIndex: Int? = nil,
        mediaBytes: [String: Data],
        into draft: inout WorkflowDraft,
        targetIONodeId: String? = nil
    ) throws -> (ioNodeId: String, createdNewNode: Bool) {
        let selectedItems: [GeneratedOutputItem]
        if let idx = itemIndex {
            guard version.items.indices.contains(idx) else { throw ResultReuseError.emptyVersion }
            selectedItems = [version.items[idx]]
        } else {
            selectedItems = version.items
        }
        guard let primary = selectedItems.first else { throw ResultReuseError.emptyVersion }
        let kind = primary.kind

        let ioId: String
        let createdNew: Bool
        if let targetId = targetIONodeId {
            guard let targetNode = draft.preview.document.nodes.first(where: { $0.id == targetId }),
                  targetNode.normalizedType == "io",
                  !targetNode.hasUpstreamInput(in: draft.preview.document) else {
                throw ResultReuseError.incompatibleTargetIO("找不到可编辑的输入 IO 节点")
            }
            ioId = targetId
            createdNew = false
        } else {
            let sourcePos = draft.preview.document.nodes.first(where: { $0.id == version.nodeId })?.position
                ?? WorkflowPosition(x: 80, y: 80)
            let created = try draft.addNode(
                type: "io",
                position: WorkflowPosition(x: sourcePos.x + 340, y: sourcePos.y + 40),
                label: "复用 · \(version.nodeLabel)",
                ioKind: kind,
                snapToGrid: true
            )
            ioId = created.id
            createdNew = true
        }

        if kind == .text {
            let textContent = selectedItems.compactMap(\.textContent).joined(separator: "\n\n")
            let existing = draft.preview.document.nodes.first(where: { $0.id == ioId })?.ioText ?? ""
            let combined = existing.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? textContent
                : existing + "\n\n" + textContent
            try draft.updateIOText(ioId, text: combined)
        } else {
            var inputs: [ImportedMediaInput] = []
            for (offset, item) in selectedItems.enumerated() where item.kind == kind {
                guard let url = item.mediaURL else { continue }
                guard let bytes = mediaBytes[url], !bytes.isEmpty else {
                    throw ResultReuseError.missingMediaData(url)
                }
                let rawName = URL(string: url)?.lastPathComponent ?? "result-\(offset + 1)"
                let ext = URL(fileURLWithPath: rawName).pathExtension
                let fallbackExt = kind == .image ? "png" : (kind == .video ? "mp4" : "mp3")
                let fileName = ext.isEmpty ? "\(rawName).\(fallbackExt)" : rawName
                inputs.append(try ImportedMediaInput.fromData(bytes, fileName: fileName))
            }
            guard !inputs.isEmpty else { throw ResultReuseError.emptyVersion }
            _ = try draft.addAttachments(to: ioId, inputs: inputs)
        }

        return (ioId, createdNew)
    }
}
