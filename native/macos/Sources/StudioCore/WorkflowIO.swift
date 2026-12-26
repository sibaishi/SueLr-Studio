import Foundation
import ImageIO

public enum IONodeKind: String, Codable, CaseIterable, Sendable {
    case text
    case image
    case video
    case audio

    public var title: String {
        switch self {
        case .text: "文本"
        case .image: "图片"
        case .video: "视频"
        case .audio: "音频"
        }
    }

    public var isMedia: Bool { self != .text }
}

public struct ImportedMediaInput: Sendable, Equatable {
    public let fileName: String
    public let mimeType: String
    public let kind: IONodeKind
    public let data: Data

    public init(fileName: String, mimeType: String, kind: IONodeKind, data: Data) {
        self.fileName = fileName
        self.mimeType = mimeType
        self.kind = kind
        self.data = data
    }

    public static func fromFileURL(_ url: URL) throws -> ImportedMediaInput {
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard info.isRegularFile == true else {
            throw IOEditError.unsupportedFile(url.lastPathComponent)
        }
        guard let size = info.fileSize, size > 0, size <= ZipArchiveReader.maxArchiveBytes else {
            throw IOEditError.fileTooLarge(url.lastPathComponent)
        }
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        return try fromData(data, fileName: url.lastPathComponent, preferredMimeType: nil)
    }

    public static func fromData(
        _ data: Data,
        fileName: String,
        preferredMimeType: String? = nil
    ) throws -> ImportedMediaInput {
        guard !data.isEmpty, data.count <= ZipArchiveReader.maxArchiveBytes else {
            throw IOEditError.fileTooLarge(fileName)
        }
        let safeName = WorkflowArchiveInspector.safeArchiveName(fileName)
        guard WorkflowArchiveInspector.isAllowedMediaExtension(fileName: safeName),
              let mime = WorkflowArchiveInspector.resolveMimeType(fileName: safeName, rawType: preferredMimeType) else {
            throw IOEditError.unsupportedFile(fileName)
        }
        let kind: IONodeKind
        if mime.hasPrefix("image/") {
            kind = .image
        } else if mime.hasPrefix("video/") {
            kind = .video
        } else if mime.hasPrefix("audio/") {
            kind = .audio
        } else {
            throw IOEditError.unsupportedFile(fileName)
        }
        return ImportedMediaInput(fileName: safeName, mimeType: mime, kind: kind, data: data)
    }

    public static func readPlainText(from url: URL) throws -> String {
        let ext = url.pathExtension.lowercased()
        let allowedTextExtensions: Set<String> = [
            "txt", "md", "markdown", "json", "csv", "tsv", "xml", "html", "css",
            "js", "ts", "tsx", "jsx", "py", "swift", "yaml", "yml", "log",
        ]
        guard allowedTextExtensions.contains(ext) else {
            throw IOEditError.unsupportedFile(url.lastPathComponent)
        }
        let data = try Data(contentsOf: url)
        guard data.count <= 8 * 1024 * 1024, let text = String(data: data, encoding: .utf8) else {
            throw IOEditError.unsupportedFile(url.lastPathComponent)
        }
        return text
    }

    func makeAsset() -> InspectedArchiveAsset {
        let ext = URL(fileURLWithPath: fileName).pathExtension.lowercased()
        let suffix = ext.isEmpty ? "" : ".\(ext)"
        let url = "/api/files/native-\(UUID().uuidString.lowercased())\(suffix)"
        return InspectedArchiveAsset(
            url: url,
            entry: "assets/\(fileName)",
            fileName: fileName,
            mimeType: mimeType,
            data: data
        )
    }
}

public struct ReferencedAttachmentUsage: Sendable, Equatable, Identifiable {
    public var id: String { "\(nodeId):\(field):\(slotId)" }
    public let nodeId: String
    public let nodeLabel: String
    public let field: String
    public let slotId: String
    public let tokens: [String]
}

public enum IOEditError: LocalizedError, Equatable {
    case locked
    case notEditableIO
    case unsupportedFile(String)
    case fileTooLarge(String)
    case kindMismatch(expected: IONodeKind, actual: IONodeKind)
    case kindSwitchWouldClearContent(current: IONodeKind)
    case attachmentReferenced(fileName: String, usages: [ReferencedAttachmentUsage])
    case invalidAttachmentIndex

    public var errorDescription: String? {
        switch self {
        case .locked:
            return "节点或关联的下游提示词已锁定，未执行修改。"
        case .notEditableIO:
            return "当前节点不是可编辑的输入 IO 节点（已有上游连接的 IO 节点作为输出/中转节点使用）。"
        case .unsupportedFile(let name):
            return "不支持的文件格式：「\(name)」。"
        case .fileTooLarge(let name):
            return "文件「\(name)」为空或超过 500 MB 限制。"
        case .kindMismatch(let expected, let actual):
            return "当前 IO 节点为「\(expected.title)」类型，无法直接添加「\(actual.title)」文件。请先切换类型或使用其他 IO 节点。"
        case .kindSwitchWouldClearContent(let current):
            return "切换类型将清空当前的「\(current.title)」内容。"
        case .attachmentReferenced(let fileName, let usages):
            let targets = Array(Set(usages.map(\.nodeLabel))).sorted().joined(separator: "、")
            return "素材「\(fileName)」正被「\(targets)」的提示词引用，请确认后再删除。"
        case .invalidAttachmentIndex:
            return "附件索引无效。"
        }
    }
}

public enum ThumbnailGenerator {
    public static func makeThumbnail(for data: Data, mimeType: String, maxPixelSize: Int = 256) -> CGImage? {
        guard mimeType.hasPrefix("image/") else { return nil }
        return autoreleasepool {
            guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
            return CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
            ] as CFDictionary)
        }
    }
}

extension WorkflowNode {
    public var ioText: String {
        data["text"]?.stringValue ?? ""
    }

    public var ioKind: IONodeKind? {
        if let raw = data["ioKind"]?.stringValue, let kind = IONodeKind(rawValue: raw) {
            return kind
        }
        let files = attachments
        if !files.isEmpty {
            let kinds = Set(files.compactMap { file -> IONodeKind? in
                if let rawKind = file.kind, let k = IONodeKind(rawValue: rawKind) { return k }
                if let mime = file.mimeType {
                    if mime.hasPrefix("image/") { return .image }
                    if mime.hasPrefix("video/") { return .video }
                    if mime.hasPrefix("audio/") { return .audio }
                }
                return Self.classifyURLKind(file.url)
            })
            if kinds.count == 1, let single = kinds.first {
                return single
            }
            if kinds.contains(.image) { return .image }
            if kinds.contains(.video) { return .video }
            if kinds.contains(.audio) { return .audio }
        }
        if !ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return .text
        }
        return nil
    }

    public static func classifyURLKind(_ url: String) -> IONodeKind {
        let lower = url.lowercased()
        let ext = URL(fileURLWithPath: lower).pathExtension
        if ["mp4", "webm", "mov", "m4v", "mkv"].contains(ext) || lower.hasPrefix("data:video/") { return .video }
        if ["mp3", "m4a", "ogg", "wav", "aac", "flac"].contains(ext) || lower.hasPrefix("data:audio/") { return .audio }
        if ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp", "heic"].contains(ext) || lower.hasPrefix("data:image/") {
            return .image
        }
        return .text
    }

    public func hasUpstreamInput(in document: WorkflowDocument) -> Bool {
        if document.edges.contains(where: { $0.target == id }) { return true }
        return WorkflowInspector.projectDirectEdges(document: document).contains(where: { $0.target == id })
    }

    var isLegacyFilesStorage: Bool {
        data["_fileIds"]?.arrayValue?.isEmpty != false && data["files"]?.arrayValue?.isEmpty == false
    }

    func nextNumericFileId() -> Int64 {
        let existing = (data["_fileIds"]?.arrayValue ?? []).compactMap(\.intValue)
        return Int64((existing.max() ?? 0) + 1)
    }

    mutating func appendAttachment(asset: InspectedArchiveAsset, kind: IONodeKind) throws {
        if isLegacyFilesStorage {
            var list = data["files"]?.arrayValue ?? []
            let newId = "file_\(UUID().uuidString.prefix(8))"
            list.append(.object([
                "id": .string(newId),
                "name": .string(asset.fileName),
                "url": .string(asset.url),
                "mimeType": .string(asset.mimeType),
                "kind": .string(kind.rawValue),
            ]))
            data["files"] = .array(list)
            data["ioKind"] = .string(kind.rawValue)
            return
        }

        // Normalize to Electron modern parallel arrays
        var ids = data["_fileIds"]?.arrayValue ?? []
        var kinds = data["_fileKinds"]?.arrayValue ?? []
        var names = data["_fileNames"]?.arrayValue ?? []
        var urls = data["content"]?.arrayValue ?? []
        var order = data["_fileOrder"]?.arrayValue ?? ids

        // If node previously had content without _fileIds, synthesize consistent IDs
        let baseCount = max(ids.count, urls.count)
        if baseCount > 0 && (ids.count != baseCount || urls.count != baseCount || kinds.count != baseCount) {
            var nextId: Int = (ids.compactMap(\.intValue).max() ?? 0) + 1
            var fixedIds: [JSONValue] = []
            var fixedUrls: [JSONValue] = []
            var fixedKinds: [JSONValue] = []
            var fixedNames: [JSONValue] = []
            for i in 0..<baseCount {
                let fid: Int
                if i < ids.count, let existing = ids[i].intValue {
                    fid = existing
                } else {
                    fid = nextId
                    nextId += 1
                }
                let url = i < urls.count ? (urls[i].stringValue ?? "") : ""
                let k = i < kinds.count ? (kinds[i].stringValue ?? kind.rawValue) : kind.rawValue
                let n = i < names.count ? (names[i].stringValue ?? "文件 \(i + 1)") : "文件 \(i + 1)"
                fixedIds.append(.int(Int64(fid)))
                fixedUrls.append(.string(url))
                fixedKinds.append(.string(k))
                fixedNames.append(.string(n))
            }
            ids = fixedIds
            urls = fixedUrls
            kinds = fixedKinds
            names = fixedNames
            order = fixedIds
        } else if names.count < ids.count {
            while names.count < ids.count {
                names.append(.string("文件 \(names.count + 1)"))
            }
        }

        let newId = (ids.compactMap(\.intValue).max() ?? 0) + 1
        ids.append(.int(Int64(newId)))
        kinds.append(.string(kind.rawValue))
        names.append(.string(asset.fileName))
        urls.append(.string(asset.url))
        let existingOrder = Set(order.compactMap(\.intValue))
        for idVal in ids {
            if let num = idVal.intValue, !existingOrder.contains(num), num != newId {
                order.append(.int(Int64(num)))
            }
        }
        order.append(.int(Int64(newId)))

        data["_fileIds"] = .array(ids)
        data["_fileKinds"] = .array(kinds)
        data["_fileNames"] = .array(names)
        data["content"] = .array(urls)
        data["_fileOrder"] = .array(order)
        data["ioKind"] = .string(kind.rawValue)
    }

    mutating func replaceAttachment(at displayIndex: Int, asset: InspectedArchiveAsset, kind: IONodeKind) throws {
        if let indexed = indexedFiles {
            guard indexed.indices.contains(displayIndex) else { throw IOEditError.invalidAttachmentIndex }
            let rawIndex = indexed[displayIndex].index
            guard var urls = data["content"]?.arrayValue,
                  var kinds = data["_fileKinds"]?.arrayValue,
                  urls.indices.contains(rawIndex), kinds.indices.contains(rawIndex) else {
                throw IOEditError.invalidAttachmentIndex
            }
            var names = data["_fileNames"]?.arrayValue ?? Array(repeating: .string(""), count: urls.count)
            while names.count < urls.count {
                names.append(.string("文件 \(names.count + 1)"))
            }
            urls[rawIndex] = .string(asset.url)
            kinds[rawIndex] = .string(kind.rawValue)
            names[rawIndex] = .string(asset.fileName)
            data["content"] = .array(urls)
            data["_fileKinds"] = .array(kinds)
            data["_fileNames"] = .array(names)
            data["ioKind"] = .string(kind.rawValue)
            return
        }

        if var list = data["files"]?.arrayValue, list.indices.contains(displayIndex),
           var obj = list[displayIndex].objectValue {
            // Preserve existing id so downstream prompt references stay bound to this slot!
            obj["name"] = .string(asset.fileName)
            obj["url"] = .string(asset.url)
            obj["mimeType"] = .string(asset.mimeType)
            obj["kind"] = .string(kind.rawValue)
            list[displayIndex] = .object(obj)
            data["files"] = .array(list)
            data["ioKind"] = .string(kind.rawValue)
            return
        }

        throw IOEditError.invalidAttachmentIndex
    }

    @discardableResult
    mutating func removeAttachment(at displayIndex: Int) throws -> WorkflowFileAttachment {
        if let indexed = indexedFiles {
            guard indexed.indices.contains(displayIndex) else { throw IOEditError.invalidAttachmentIndex }
            let removed = indexed[displayIndex]
            let rawIndex = removed.index
            guard var ids = data["_fileIds"]?.arrayValue,
                  var urls = data["content"]?.arrayValue,
                  var kinds = data["_fileKinds"]?.arrayValue,
                  ids.indices.contains(rawIndex) else {
                throw IOEditError.invalidAttachmentIndex
            }
            let removedId = ids[rawIndex].intValue
            ids.remove(at: rawIndex)
            urls.remove(at: rawIndex)
            kinds.remove(at: rawIndex)
            var names = data["_fileNames"]?.arrayValue ?? []
            if names.indices.contains(rawIndex) {
                names.remove(at: rawIndex)
            }
            var order = data["_fileOrder"]?.arrayValue ?? []
            if let removedId {
                order.removeAll { $0.intValue == removedId }
            }
            data["_fileIds"] = .array(ids)
            data["content"] = .array(urls)
            data["_fileKinds"] = .array(kinds)
            if data["_fileNames"] != nil { data["_fileNames"] = .array(names) }
            if data["_fileOrder"] != nil { data["_fileOrder"] = .array(order) }
            if ids.isEmpty && ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                data.removeValue(forKey: "ioKind")
            }
            return removed.file
        }

        if var list = data["files"]?.arrayValue, list.indices.contains(displayIndex) {
            let file = attachments[displayIndex]
            list.remove(at: displayIndex)
            data["files"] = .array(list)
            if list.isEmpty && ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                data.removeValue(forKey: "ioKind")
            }
            return file
        }

        throw IOEditError.invalidAttachmentIndex
    }

    mutating func reorderAttachments(from: Int, to: Int) throws {
        let files = attachments
        guard files.indices.contains(from), files.indices.contains(to) else {
            throw IOEditError.invalidAttachmentIndex
        }
        guard from != to else { return }
        if let indexed = indexedFiles {
            var order = indexed.map(\.index)
            order.insert(order.remove(at: from), at: to)
            for key in ["_fileIds", "_fileKinds", "_fileNames", "content"] where data[key] != nil {
                guard let values = data[key]?.arrayValue else { throw ImageEditError.unsupported }
                if key == "_fileNames" && values.isEmpty { continue }
                guard values.count == files.count else { throw ImageEditError.unsupported }
                data[key] = .array(order.map { values[$0] })
            }
            data["_fileOrder"] = data["_fileIds"]
            return
        }
        if var list = data["files"]?.arrayValue, list.count == files.count {
            list.insert(list.remove(at: from), at: to)
            data["files"] = .array(list)
            return
        }
        throw ImageEditError.unsupported
    }

    mutating func clearIOContent(keepKind: IONodeKind) {
        data["ioKind"] = .string(keepKind.rawValue)
        if keepKind == .text {
            data.removeValue(forKey: "content")
            data.removeValue(forKey: "_fileIds")
            data.removeValue(forKey: "_fileKinds")
            data.removeValue(forKey: "_fileNames")
            data.removeValue(forKey: "_fileOrder")
            data.removeValue(forKey: "files")
        } else {
            data.removeValue(forKey: "text")
            if data["_fileIds"] != nil { data["_fileIds"] = .array([]) }
            if data["_fileKinds"] != nil { data["_fileKinds"] = .array([]) }
            if data["_fileNames"] != nil { data["_fileNames"] = .array([]) }
            if data["content"] != nil { data["content"] = .array([]) }
            if data["_fileOrder"] != nil { data["_fileOrder"] = .array([]) }
            if data["files"] != nil { data["files"] = .array([]) }
        }
    }
}
