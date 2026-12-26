import Foundation

public struct WorkflowArchiveManifestAsset: Sendable, Equatable, Codable {
    public let url: String
    public let entry: String
    public let fileName: String
    public let type: String?
}

public struct InspectedArchiveAsset: Sendable, Equatable, Identifiable {
    public var id: String { url }
    public let url: String
    public let entry: String
    public let fileName: String
    public let mimeType: String
    public let data: Data

    public init(url: String, entry: String, fileName: String, mimeType: String, data: Data) {
        self.url = url
        self.entry = entry
        self.fileName = fileName
        self.mimeType = mimeType
        self.data = data
    }
}

public struct WorkflowArchivePreview: Sendable, Equatable {
    let entries: [String: ZipArchiveEntry]
    public let workflowPreview: WorkflowImportPreview
    public let assets: [InspectedArchiveAsset]

    public var isValidForReadOnlyPreview: Bool {
        workflowPreview.unsupportedNodeIds.isEmpty
    }
}

public enum WorkflowArchiveInspectionError: Error, LocalizedError, Equatable {
    case missingManifest
    case incompleteAssetManifest
    case invalidOrDuplicateAsset(String)

    public var errorDescription: String? {
        switch self {
        case .missingManifest:
            return "工作流包缺少 workflow.json 或 assets.json 清单。"
        case .incompleteAssetManifest:
            return "工作流素材清单不完整或与引用数量不匹配。"
        case .invalidOrDuplicateAsset(let detail):
            return "工作流包包含无效或重复的素材：\(detail)"
        }
    }
}

/// Read-only `.zip` portable workflow bundle inspector aligned with `src/domains/workflow/lib/workflowArchive.ts`.
public enum WorkflowArchiveInspector {
    private static let mimeByExtension: [String: String] = [
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "webp": "image/webp",
        "gif": "image/gif",
        "svg": "image/svg+xml",
        "avif": "image/avif",
        "bmp": "image/bmp",
        "mp4": "video/mp4",
        "webm": "video/webm",
        "mov": "video/quicktime",
        "m4v": "video/x-m4v",
        "mkv": "video/x-matroska",
        "mp3": "audio/mpeg",
        "m4a": "audio/mp4",
        "ogg": "audio/ogg",
        "wav": "audio/wav",
        "aac": "audio/aac",
        "flac": "audio/flac",
    ]

    public static func safeArchiveName(_ rawName: String) -> String {
        let forbidden = CharacterSet(charactersIn: "\\/:*?\"<>|").union(.controlCharacters)
        let replaced = String(rawName.unicodeScalars.map { forbidden.contains($0) ? "-" : Character($0) })
        let withoutLeadingDots = replaced.drop(while: { $0 == "." })
        let trimmed = String(withoutLeadingDots).trimmingCharacters(in: .whitespacesAndNewlines)
        let sliced = String(trimmed.prefix(180))
        return sliced.isEmpty ? "文件" : sliced
    }

    public static func resolveMimeType(fileName: String, rawType: String?) -> String? {
        let normalized = (rawType ?? "")
            .split(separator: ";", maxSplits: 1)
            .first
            .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines).lowercased() } ?? ""
        if normalized.hasPrefix("image/") || normalized.hasPrefix("video/") || normalized.hasPrefix("audio/") {
            return normalized
        }
        let ext = URL(fileURLWithPath: fileName).pathExtension.lowercased()
        return mimeByExtension[ext]
    }

    public static func isAllowedMediaExtension(fileName: String) -> Bool {
        let ext = URL(fileURLWithPath: fileName).pathExtension.lowercased()
        return mimeByExtension[ext] != nil
    }

    /// Inspects a portable `.zip` workflow archive completely in memory with zero network calls and zero disk writes.
    public static func inspectArchiveData(_ archiveData: Data) throws -> WorkflowArchivePreview {
        let entries = try ZipArchiveReader.readEntries(from: archiveData)
        guard let workflowEntry = entries["workflow.json"],
              let manifestEntry = entries["assets.json"] else {
            throw WorkflowArchiveInspectionError.missingManifest
        }

        let manifest: [WorkflowArchiveManifestAsset]
        do {
            manifest = try JSONDecoder().decode([WorkflowArchiveManifestAsset].self, from: manifestEntry.data)
        } catch {
            throw WorkflowArchiveInspectionError.incompleteAssetManifest
        }

        // First inspect workflow JSON to extract exact ordered local references.
        let initialPreview = try WorkflowInspector.inspectJSONData(workflowEntry.data)
        var remainingReferences = Set(initialPreview.orderedAssetReferences)
        guard manifest.count == remainingReferences.count else {
            throw WorkflowArchiveInspectionError.incompleteAssetManifest
        }

        var inspectedAssets: [InspectedArchiveAsset] = []
        inspectedAssets.reserveCapacity(manifest.count)

        for item in manifest {
            try Task.checkCancellation()
            guard remainingReferences.remove(item.url) != nil else {
                throw WorkflowArchiveInspectionError.invalidOrDuplicateAsset(item.url)
            }
            guard item.entry.hasPrefix("assets/"),
                  item.entry.dropFirst("assets/".count).contains("/") == false,
                  item.entry.count > "assets/".count else {
                throw WorkflowArchiveInspectionError.invalidOrDuplicateAsset(item.entry)
            }
            guard safeArchiveName(item.fileName) == item.fileName,
                  isAllowedMediaExtension(fileName: item.fileName),
                  let resolvedMime = resolveMimeType(fileName: item.fileName, rawType: item.type),
                  let assetEntry = entries[item.entry] else {
                throw WorkflowArchiveInspectionError.invalidOrDuplicateAsset(item.fileName)
            }

            inspectedAssets.append(InspectedArchiveAsset(
                url: item.url,
                entry: item.entry,
                fileName: item.fileName,
                mimeType: resolvedMime,
                data: assetEntry.data
            ))
        }

        let resolvedURLs = Set(inspectedAssets.map(\.url))
        let finalPreview = try WorkflowInspector.inspectJSONData(workflowEntry.data, resolvedAssetURLs: resolvedURLs)

        return WorkflowArchivePreview(
            entries: entries,
            workflowPreview: finalPreview,
            assets: inspectedAssets
        )
    }
}
