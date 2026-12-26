import Foundation

/// Each history step includes all affected nodes. Failed edits leave the draft untouched.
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
    private var undoStack: [[Edit]] = []
    private var redoStack: [[Edit]] = []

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

    public mutating func selectModel(_ route: String, for id: String, catalog: ModelCatalog) throws {
        guard canEdit(id), let index = indices[id], preview.document.nodes[index].normalizedType == "ai" else {
            throw ModelSettingsError.message("无法修改这个节点的模型。")
        }
        let node = preview.document.nodes[index]
        guard let option = catalog.options(for: node).first(where: { $0.id == route }) else {
            throw ModelSettingsError.message("模型不可用，请检查连接、启用状态和节点类型。")
        }
        guard node.data["model"]?.stringValue != route else { return }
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
        commit([Edit(index: index, before: node, after: updated)])
    }

    private mutating func edit(_ id: String, change: (inout WorkflowNode) -> Void) {
        guard let index = indices[id], canEdit(id) else { return }
        let before = preview.document.nodes[index]
        var after = before
        change(&after)
        guard before != after else { return }
        commit([Edit(index: index, before: before, after: after)])
    }

    private mutating func commit(_ changes: [Edit]) {
        guard !changes.isEmpty else { return }
        for edit in changes { apply(edit.after, at: edit.index) }
        undoStack.append(changes)
        redoStack.removeAll()
    }

    public mutating func updatePrompt(_ id: String, text: String) throws {
        guard canEdit(id), let index = indices[id] else { throw ImageEditError.locked }
        let node = preview.document.nodes[index]
        guard node.normalizedType == "ai" else { throw ImageEditError.unsupported }
        let field = node.promptField
        guard text != (node.data[field]?.stringValue ?? "") else { return }
        let images = (try? preview.document.referenceImages(for: node)) ?? []
        var updated = node
        try PromptBindings.update(&updated, field: field, text: text, previous: images, current: images, reordering: false)
        commit([Edit(index: index, before: node, after: updated)])
    }

    public mutating func reorderImages(_ id: String, from: Int, to: Int) throws {
        guard canEdit(id), let index = indices[id] else { throw ImageEditError.locked }
        let document = preview.document
        let source = document.nodes[index]
        guard source.normalizedType == "io", !document.edges.contains(where: { $0.target == id }) else {
            throw ImageEditError.unsupported
        }
        guard from != to else { return }
        var next = document
        try next.nodes[index].reorderImages(from: from, to: to)
        var changes = [Edit(index: index, before: source, after: next.nodes[index])]
        let targets = Set(document.edges.filter { $0.source == id }.map(\.target))
        for target in targets {
            guard let position = indices[target] else { throw ImageEditError.unsupported }
            let ai = document.nodes[position]
            let before = try document.referenceImages(for: ai)
            let after = try next.referenceImages(for: ai)
            guard canEdit(target) else { throw ImageEditError.locked }
            var updated = ai
            for field in ["prompt", "systemPrompt"] {
                try PromptBindings.update(&updated, field: field, text: ai.data[field]?.stringValue ?? "",
                                          previous: before, current: after, reordering: true)
            }
            if ai != updated { changes.append(Edit(index: position, before: ai, after: updated)) }
        }
        commit(changes)
    }

    public mutating func undo() {
        guard let item = undoStack.popLast() else { return }
        for change in item { apply(change.before, at: change.index) }
        redoStack.append(item)
    }

    public mutating func redo() {
        guard let item = redoStack.popLast() else { return }
        for change in item { apply(change.after, at: change.index) }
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
            if node.data != original[i].data {
                var data = nodes[i]["data"] as? [String: Any] ?? [:]
                for (key, value) in node.data where value != original[i].data[key] {
                    data[key] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(value), options: .fragmentsAllowed)
                }
                nodes[i]["data"] = data
            }
        }
        root["nodes"] = nodes
        let result = try JSONSerialization.data(withJSONObject: root, options: [.withoutEscapingSlashes])
        let checked = try WorkflowInspector.inspectJSONData(result, resolvedAssetURLs: Set(source.assets.map(\.url)))
        guard Set(checked.orderedAssetReferences) == Set(source.preview.orderedAssetReferences) else {
            throw WorkflowArchiveInspectionError.incompleteAssetManifest
        }
        return result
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
