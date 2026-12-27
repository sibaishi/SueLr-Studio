import Darwin
import Foundation

public enum NativeLibraryTransfer {
    public struct Report: Codable, Sendable {
        public var copiedFiles = 0
        public var importedProjects = 0
        public var issues: [String] = []
    }

    public enum TransferError: LocalizedError {
        case overlappingLibraries
        case destinationExists
        case sourceUnavailable
        case invalidElectronLibrary
        case invalidNativeLibrary
        case unsupportedItem(String)

        public var errorDescription: String? {
            switch self {
            case .overlappingLibraries: "原生库、Electron 库和迁移目的地必须位于相互独立的目录。"
            case .destinationExists: "目的目录已存在。请选择新目录名称，或使用「打开已有原生库」。"
            case .sourceUnavailable: "存储目录不可用，请连接原来的磁盘或打开其他原生库。"
            case .invalidElectronLibrary: "该目录没有 Electron 工作流或素材目录。请选择 Electron 设置中显示的存储根目录。"
            case .invalidNativeLibrary: "该目录没有可识别的 SueLr Studio 原生库。"
            case .unsupportedItem(let name): "库中包含无法安全复制的项目：\(name)"
            }
        }
    }

    public static func existingLayout(at url: URL, active: MacNativeStorageLayout,
                                      defaults: MacNativeStorageLayout = .defaultLayout()) throws -> MacNativeStorageLayout {
        let root = canonical(url)
        if root.path == canonical(active.rootDirectory).path {
            guard active.isAvailable else { throw TransferError.sourceUnavailable }
            return active
        }
        try requireSeparate(root, from: [active.rootDirectory, active.legacyElectronRoot,
                                        active.probeLegacyElectronLibrary().directoryURL])
        if root.path == canonical(defaults.rootDirectory).path { return defaults }
        let layout = MacNativeStorageLayout(rootDirectory: root, legacyElectronRoot: active.legacyElectronRoot,
                                            requiresExistingLibrary: true)
        guard layout.isAvailable else { throw TransferError.invalidNativeLibrary }
        return layout
    }

    public static func copyNative(_ source: MacNativeStorageLayout, to destination: URL) throws -> Report {
        guard source.isAvailable else { throw TransferError.sourceUnavailable }
        return try transfer(from: source.rootDirectory, to: destination, active: source, electron: false)
    }

    public static func importElectron(at source: URL, to destination: URL, active: MacNativeStorageLayout) throws -> Report {
        try requireSeparate(source, from: [active.rootDirectory])
        let candidate = MacNativeStorageLayout(rootDirectory: canonical(source), requiresExistingLibrary: true)
        guard !candidate.isAvailable, isDirectory(source),
              ["workflows", "files"].contains(where: { isDirectory(source.appendingPathComponent($0)) }) else {
            throw TransferError.invalidElectronLibrary
        }
        return try transfer(from: source, to: destination, active: active, electron: true)
    }

    private static func canonical(_ url: URL) -> URL {
        let lexical = url.standardizedFileURL
        guard !FileManager.default.fileExists(atPath: lexical.path), lexical.path != "/" else {
            return lexical.resolvingSymlinksInPath().standardizedFileURL
        }
        return canonical(lexical.deletingLastPathComponent()).appendingPathComponent(lexical.lastPathComponent)
    }

    private static func requireSeparate(_ root: URL, from others: [URL]) throws {
        let parts = canonical(root).pathComponents
        for other in others {
            let otherParts = canonical(other).pathComponents
            let sharedCount = min(parts.count, otherParts.count)
            guard !parts.prefix(sharedCount).elementsEqual(otherParts.prefix(sharedCount)) else {
                throw TransferError.overlappingLibraries
            }
        }
    }

    private static func isDirectory(_ url: URL) -> Bool {
        var directory: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &directory) && directory.boolValue
    }

    private static func transfer(from sourceURL: URL, to destinationURL: URL,
                                 active: MacNativeStorageLayout, electron: Bool) throws -> Report {
        let fm = FileManager.default
        let source = canonical(sourceURL)
        let destination = canonical(destinationURL)
        try requireSeparate(destination, from: [source, active.rootDirectory, active.legacyElectronRoot,
                                               active.probeLegacyElectronLibrary().directoryURL])
        guard !fm.fileExists(atPath: destination.path) else { throw TransferError.destinationExists }
        guard isDirectory(source) || (!electron && !fm.fileExists(atPath: source.path)) else {
            throw TransferError.sourceUnavailable
        }
        let parent = destination.deletingLastPathComponent()
        guard isDirectory(parent) else { throw TransferError.sourceUnavailable }
        let stage = parent.appendingPathComponent(".suelr-library-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: stage, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: stage) }

        var report = Report()
        if electron {
            for path in ["workflows", "files", "assistant", "logs"] {
                let item = source.appendingPathComponent(path)
                if fm.fileExists(atPath: item.path) {
                    try copy(item, to: stage.appendingPathComponent(path), report: &report)
                }
            }
            try importProjects(in: stage, report: &report)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            try encoder.encode(report).write(to: stage.appendingPathComponent("electron-import-report.json"), options: .atomic)
        } else if isDirectory(source) {
            for item in try contents(of: source) where item.lastPathComponent != "runtime"
                && item.lastPathComponent != MacNativeStorageLayout.nativeLibraryMarker {
                try copy(item, to: stage.appendingPathComponent(item.lastPathComponent), report: &report)
            }
            try NativeProjectStore(layout: MacNativeStorageLayout(rootDirectory: stage)).restoreUnindexedProjects()
        }
        try Data("SueLr Studio · 原生工作库\n".utf8).write(
            to: stage.appendingPathComponent(MacNativeStorageLayout.nativeLibraryMarker), options: .atomic)
        try Task.checkCancellation()
        guard renamex_np(stage.path, destination.path, UInt32(RENAME_EXCL)) == 0 else {
            if errno == EEXIST { throw TransferError.destinationExists }
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
        return report
    }

    private static func contents(of folder: URL) throws -> [URL] {
        try FileManager.default.contentsOfDirectory(at: folder,
            includingPropertiesForKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey])
    }

    private static func copy(_ source: URL, to destination: URL, report: inout Report) throws {
        try Task.checkCancellation()
        let info = try source.resourceValues(forKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey])
        guard info.isSymbolicLink != true else { throw TransferError.unsupportedItem(source.lastPathComponent) }
        let fm = FileManager.default
        if info.isDirectory == true {
            try fm.createDirectory(at: destination, withIntermediateDirectories: false)
            for child in try contents(of: source) {
                try copy(child, to: destination.appendingPathComponent(child.lastPathComponent), report: &report)
            }
        } else if info.isRegularFile == true {
            try fm.copyItem(at: source, to: destination)
            report.copiedFiles += 1
        } else {
            throw TransferError.unsupportedItem(source.lastPathComponent)
        }
    }

    private static func importProjects(in stage: URL, report: inout Report) throws {
        let folder = stage.appendingPathComponent("workflows", isDirectory: true)
        guard isDirectory(folder) else { return }
        let store = NativeProjectStore(layout: MacNativeStorageLayout(rootDirectory: stage))
        var usedIDs = Set<String>()
        for item in try contents(of: folder).sorted(by: { $0.lastPathComponent < $1.lastPathComponent })
            where ["json", "zip"].contains(item.pathExtension.lowercased()) {
            try Task.checkCancellation()
            let input: WorkflowImport
            do {
                input = try WorkflowImport.read(item)
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                report.issues.append("\(item.lastPathComponent)：\(error.localizedDescription)")
                continue
            }
            var draft = WorkflowDraft(input)
            for reference in input.preview.unresolvedAssetReferences {
                try Task.checkCancellation()
                if let media = storedMedia(reference, in: stage) {
                    try draft.relinkMissingAsset(for: reference, with: media)
                } else {
                    report.issues.append("\(item.lastPathComponent)：缺少或无法嵌入素材 \(reference)")
                }
            }
            let originalID = WorkflowArchiveInspector.safeArchiveName(draft.preview.document.id)
            let projectID = usedIDs.insert(originalID).inserted ? originalID : "import_\(UUID().uuidString.lowercased())"
            do {
                _ = try store.saveProject(id: projectID, draft: draft, results: WorkflowResultsStore(), outputMediaByURL: [:])
                report.importedProjects += 1
            } catch ZipArchiveError.sizeLimitExceeded {
                // The original workflow and all its original media remain in the staged library.
                report.issues.append("\(item.lastPathComponent)：素材超出便携包容量，已保留原工作流和素材。")
            }
        }
    }

    private static func storedMedia(_ reference: String, in stage: URL) -> ImportedMediaInput? {
        guard WorkflowInspector.isLocalAssetURL(reference), !reference.contains("\0") else { return nil }
        let directory: String
        if reference.hasPrefix("/api/files/") {
            directory = "files/uploads"
        } else if reference.hasPrefix("/api/outputs/") {
            directory = "files/generated"
        } else {
            return nil
        }
        var url = stage.appendingPathComponent(directory)
        for segment in reference.split(separator: "/").dropFirst(2) {
            guard let decoded = segment.removingPercentEncoding, !decoded.contains("\0") else { return nil }
            url.appendPathComponent(decoded)
        }
        return try? ImportedMediaInput.fromFileURL(url)
    }
}
