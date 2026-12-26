import Foundation

/// Edits never change IDs, references, topology or the import's validation results.
public struct WorkflowDraft: Sendable {
    public let id = UUID()
    public private(set) var preview: WorkflowImportPreview
    private let source: WorkflowImport
    private let indices: [String: Int]
    private var savedNodes: [WorkflowNode]
    private var changedIndices = Set<Int>()
    private struct Edit: Sendable {
        let index: Int
        let before: WorkflowNode
        let after: WorkflowNode
    }
    private var undoStack: [Edit] = []
    private var redoStack: [Edit] = []

    public init(_ source: WorkflowImport) {
        self.source = source
        preview = source.preview
        savedNodes = source.preview.document.nodes
        indices = Dictionary(uniqueKeysWithValues: savedNodes.enumerated().map { ($1.id, $0) })
    }

    public var isArchive: Bool { source.archiveEntries != nil }
    public var isModified: Bool { !changedIndices.isEmpty }
    public var canUndo: Bool { !undoStack.isEmpty }
    public var canRedo: Bool { !redoStack.isEmpty }

    public mutating func markSaved() {
        savedNodes = preview.document.nodes
        changedIndices.removeAll()
    }

    private mutating func apply(_ node: WorkflowNode, at index: Int) {
        preview.document.nodes[index] = node
        if savedNodes[index] == node {
            changedIndices.remove(index)
        } else {
            changedIndices.insert(index)
        }
    }

    public func canEdit(_ id: String) -> Bool {
        var current: String? = id
        var visited = Set<String>()
        while let key = current {
            guard let index = indices[key], visited.insert(key).inserted else { return false }
            let node = preview.document.nodes[index]
            guard node.isSupportedType, node.data["locked"]?.boolValue != true else { return false }
            current = node.parentId
        }
        return true
    }

    public mutating func rename(_ id: String, to name: String) {
        let text = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !WorkflowInspector.isLocalAssetURL(text) else { return }
        edit(id) { node in
            if text != node.label, !WorkflowInspector.isLocalAssetURL(node.label) {
                node.data[node.nameKey] = .string(text)
            }
        }
    }

    public mutating func move(_ id: String, to position: WorkflowPosition) {
        guard position.x.isFinite, position.y.isFinite else { return }
        edit(id) { $0.position = position }
    }

    private mutating func edit(_ id: String, change: (inout WorkflowNode) -> Void) {
        guard let index = indices[id], canEdit(id) else { return }
        let before = preview.document.nodes[index]
        var after = before
        change(&after)
        guard before != after else { return }
        apply(after, at: index)
        undoStack.append(Edit(index: index, before: before, after: after))
        redoStack.removeAll()
    }

    public mutating func undo() {
        guard let item = undoStack.popLast() else { return }
        apply(item.before, at: item.index)
        redoStack.append(item)
    }

    public mutating func redo() {
        guard let item = redoStack.popLast() else { return }
        apply(item.after, at: item.index)
        undoStack.append(item)
    }

    // Patch the source object so absent defaults, explicit nulls and extension fields survive.
    private func editedJSON() throws -> Data {
        let original = source.preview.document.nodes
        guard original != preview.document.nodes else { return source.sourceJSON }
        guard var root = try JSONSerialization.jsonObject(with: source.sourceJSON) as? [String: Any],
              var nodes = root["nodes"] as? [[String: Any]], nodes.count == original.count else {
            throw CocoaError(.fileReadCorruptFile)
        }
        for (i, node) in preview.document.nodes.enumerated() where node != original[i] {
            guard nodes[i]["id"] as? String == node.id else { throw CocoaError(.fileReadCorruptFile) }
            if node.position != original[i].position {
                var position = nodes[i]["position"] as? [String: Any] ?? [:]
                position["x"] = node.position.x
                position["y"] = node.position.y
                nodes[i]["position"] = position
            }
            if node.data[node.nameKey] != original[i].data[node.nameKey] {
                var data = nodes[i]["data"] as? [String: Any] ?? [:]
                data[node.nameKey] = node.label
                nodes[i]["data"] = data
            }
        }
        root["nodes"] = nodes
        return try JSONSerialization.data(withJSONObject: root, options: [.withoutEscapingSlashes])
    }

    public func writeCopy(to url: URL) throws {
        guard url.isFileURL, url.pathExtension.lowercased() == (isArchive ? "zip" : "json") else {
            throw CocoaError(.fileWriteInvalidFileName)
        }
        let json = try editedJSON()
        guard json.count <= ZipArchiveReader.maxArchiveBytes else { throw ZipArchiveError.sizeLimitExceeded }
        let temp = url.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).tmp")
        try Data().write(to: temp, options: .withoutOverwriting)
        defer { try? FileManager.default.removeItem(at: temp) }
        let file = try FileHandle(forWritingTo: temp)
        do {
            if let entries = source.archiveEntries {
                try ZipCopyWriter.write(entries, workflow: json, to: file)
            } else {
                try file.write(contentsOf: json)
            }
            try file.close()
        } catch {
            try? file.close()
            throw error
        }
        // A destination created while writing must never be replaced, including a symlink.
        guard renamex_np(temp.path, url.path, UInt32(RENAME_EXCL)) == 0 else {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
    }
}
