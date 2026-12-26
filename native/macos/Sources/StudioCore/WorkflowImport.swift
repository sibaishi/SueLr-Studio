import Foundation
import ImageIO

/// Each import owns its thumbnails, even when the document and attachment IDs are reused.
public struct WorkflowImport: Sendable {
    let sourceJSON: Data
    let archiveEntries: [String: ZipArchiveEntry]?
    public let preview: WorkflowImportPreview
    public let assets: [InspectedArchiveAsset]
    public let thumbnails: [String: CGImage]

    public static func blank(name: String = "未命名工作流") -> Self {
        let id = "wf_\(UUID().uuidString.prefix(12).lowercased())"
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let doc = WorkflowDocument(
            id: id,
            name: name,
            version: WorkflowDocument.currentSchemaVersion,
            createdAt: now,
            updatedAt: now,
            nodes: [],
            edges: [],
            settings: [:]
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        let json = (try? encoder.encode(doc)) ?? Data("{\"id\":\"\(id)\",\"name\":\"\(name)\",\"version\":1,\"nodes\":[],\"edges\":[],\"settings\":{}}".utf8)
        let preview = WorkflowInspector.buildPreview(document: doc)
        return Self(sourceJSON: json, archiveEntries: nil, preview: preview, assets: [], thumbnails: [:])
    }

    public static func read(_ url: URL, progress: @Sendable (String) -> Void = { _ in }) throws -> Self {
        try Task.checkCancellation()
        let isZip = url.pathExtension.lowercased() == "zip"
        let limit = ZipArchiveReader.maxArchiveBytes + (isZip ? 1024 * 1024 : 0)
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard info.isRegularFile == true else { throw CocoaError(.fileReadUnsupportedScheme) }
        guard let size = info.fileSize, size <= limit else { throw ZipArchiveError.sizeLimitExceeded }
        progress("正在读取工作流…")
        let data = try Data(contentsOf: url, options: isZip ? .mappedIfSafe : .uncached)
        guard data.count <= limit else { throw ZipArchiveError.sizeLimitExceeded }
        try Task.checkCancellation()
        progress(isZip ? "正在解压并核对素材…" : "正在检查节点与连线…")
        let preview: WorkflowImportPreview
        let assets: [InspectedArchiveAsset]
        let entries: [String: ZipArchiveEntry]?
        if isZip {
            let archive = try WorkflowArchiveInspector.inspectArchiveData(data)
            entries = archive.entries
            preview = archive.workflowPreview
            assets = archive.assets
        } else {
            preview = try WorkflowInspector.inspectJSONData(data)
            entries = nil
            assets = []
        }
        var thumbnails: [String: CGImage] = [:]
        let images = assets.filter { $0.mimeType.hasPrefix("image/") }
        for (index, asset) in images.enumerated() {
            try Task.checkCancellation()
            progress("正在生成缩略图（\(index + 1)/\(images.count)）")
            thumbnails[asset.url] = autoreleasepool {
                guard let source = CGImageSourceCreateWithData(asset.data as CFData, nil) else { return nil }
                return CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceShouldCacheImmediately: true,
                    kCGImageSourceThumbnailMaxPixelSize: 256,
                ] as CFDictionary)
            }
        }
        try Task.checkCancellation()
        return Self(
            sourceJSON: entries?["workflow.json"]?.data ?? data, archiveEntries: entries,
            preview: preview, assets: assets, thumbnails: thumbnails
        )
    }
}
