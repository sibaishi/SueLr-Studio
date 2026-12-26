import Foundation

public struct ReferenceImage: Identifiable, Sendable {
    public let id: String
    public let file: WorkflowFileAttachment
}

public enum ImageEditError: LocalizedError {
    case unsupported, locked, invalidReference(String), invalidPrompt

    public var errorDescription: String? {
        switch self {
        case .unsupported: "当前仅支持直接连接、文件标识完整的图片输入。原工作流已保留。"
        case .locked: "输入或关联的提示词已锁定，未更改顺序。"
        case .invalidReference(let token): "无法确定「\(token)」对应的素材。请检查引用编号和输入连接。"
        case .invalidPrompt: "无法安全更新提示词引用，已保留原文。"
        }
    }
}

extension WorkflowNode {
    // Electron stores these arrays in parallel. _fileOrder takes precedence over array order.
    var indexedFiles: [(index: Int, file: WorkflowFileAttachment)]? {
        guard let ids = data["_fileIds"]?.arrayValue, !ids.isEmpty,
              let urls = data["content"]?.arrayValue, urls.count == ids.count,
              let kinds = data["_fileKinds"]?.arrayValue, kinds.count == ids.count else { return nil }
        let names = data["_fileNames"]?.arrayValue ?? []
        var priority: [Int: Int] = [:]
        for (rank, value) in (data["_fileOrder"]?.arrayValue ?? []).enumerated() {
            if let id = value.intValue { priority[id] = rank }
        }
        var result: [(Int, WorkflowFileAttachment)] = []
        for index in ids.indices {
            guard let id = ids[index].intValue, let url = urls[index].stringValue,
                  let kind = kinds[index].stringValue else { return nil }
            let name = names.indices.contains(index) ? names[index].stringValue : nil
            result.append((index, WorkflowFileAttachment(
                id: String(id), name: name ?? "文件 \(index + 1)", url: url, mimeType: nil, kind: kind
            )))
        }
        return result.sorted { a, b in
            let left = ids[a.0].intValue.flatMap { priority[$0] } ?? Int.max
            let right = ids[b.0].intValue.flatMap { priority[$0] } ?? Int.max
            return left == right ? a.0 < b.0 : left < right
        }
    }

    func imageFiles() throws -> [WorkflowFileAttachment] {
        let files = attachments
        let modern = data["_fileIds"]?.arrayValue?.isEmpty == false
        let content = data["content"]?.arrayValue ?? []
        if modern {
            guard indexedFiles != nil, data["files"]?.arrayValue?.isEmpty != false else {
                throw ImageEditError.unsupported
            }
        } else {
            guard content.isEmpty, (data["files"]?.arrayValue ?? []).count == files.count,
                  data["files"]?.arrayValue?.allSatisfy({ $0["id"]?.stringValue?.isEmpty == false }) != false
            else { throw ImageEditError.unsupported }
        }
        guard Set(files.map(\.id)).count == files.count,
              files.allSatisfy({ !$0.url.isEmpty && ($0.kind == "image" || $0.mimeType?.hasPrefix("image/") == true) })
        else { throw ImageEditError.unsupported }
        return files
    }

    mutating func reorderImages(from: Int, to: Int) throws {
        let files = try imageFiles()
        guard files.indices.contains(from), files.indices.contains(to) else { throw ImageEditError.unsupported }
        var order = indexedFiles?.map(\.index) ?? Array(files.indices)
        order.insert(order.remove(at: from), at: to)
        let modern = indexedFiles != nil
        let keys = modern ? ["_fileIds", "_fileKinds", "_fileNames", "content"] : ["files"]
        for key in keys where data[key] != nil {
            guard let values = data[key]?.arrayValue else { throw ImageEditError.unsupported }
            if key == "_fileNames" && values.isEmpty { continue }
            guard values.count == files.count else { throw ImageEditError.unsupported }
            data[key] = .array(order.map { values[$0] })
        }
        if modern { data["_fileOrder"] = data["_fileIds"] }
    }

    public var promptField: String {
        let chat = (data["mode"]?.stringValue ?? "chat") == "chat"
        return chat && (data["systemPrompt"] != nil || data["promptRefs"] != nil ||
            data["promptImageRefs"] != nil || data["prompt"] == nil) ? "systemPrompt" : "prompt"
    }
}

extension WorkflowDocument {
    public func referenceImages(for target: WorkflowNode) throws -> [ReferenceImage] {
        guard target.normalizedType == "ai", ["image", "chat"].contains(target.data["mode"]?.stringValue ?? "chat")
        else { throw ImageEditError.unsupported }
        let order = target.data["inputOrder"]
        let priority = order?["image"]?.arrayValue?.compactMap(\.stringValue)
            ?? order?.arrayValue?.compactMap(\.stringValue) ?? []
        let incoming = edges.filter { $0.target == target.id }
        // A panel order can interleave individual files from several edges.
        // Prefer the exact slot over legacy edge-only priorities, as in resolveUpstream.
        var ranked: [(image: ReferenceImage, rank: Int)] = []
        for edge in incoming {
            guard let node = nodes.first(where: { $0.id == edge.source }), node.normalizedType == "io",
                  !edges.contains(where: { $0.target == node.id }),
                  ["input", "in"].contains(edge.targetHandle ?? "input") else { throw ImageEditError.unsupported }
            for file in try node.imageFiles() {
                let image = ReferenceImage(id: "\(edge.id)/f\(file.id)", file: file)
                let rank = priority.firstIndex(of: image.id) ?? priority.firstIndex(of: edge.id) ?? Int.max
                ranked.append((image, rank))
            }
        }
        let images = ranked.sorted { $0.rank < $1.rank }.map(\.image)
        let model = target.data["model"]?.stringValue?.lowercased().filter { !$0.isWhitespace }
        let expanded = target.data["mode"]?.stringValue == "image" &&
            model?.components(separatedBy: "::").last == "seedream-5.5"
        guard images.count <= (expanded ? 10 : 9), Set(images.map(\.id)).count == images.count else {
            throw ImageEditError.unsupported
        }
        return images
    }
}
