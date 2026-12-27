import CryptoKit
import Darwin
import Foundation

public struct RecentProjectEntry: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let filePath: String
    public let isManagedProject: Bool
    public let updatedAt: Int64
    public let nodeCount: Int
    public let outputCount: Int

    public init(
        id: String,
        name: String,
        filePath: String,
        isManagedProject: Bool,
        updatedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        nodeCount: Int,
        outputCount: Int
    ) {
        self.id = id
        self.name = name
        self.filePath = filePath
        self.isManagedProject = isManagedProject
        self.updatedAt = updatedAt
        self.nodeCount = nodeCount
        self.outputCount = outputCount
    }
}

public struct ActiveRunMarker: Codable, Sendable, Equatable {
    public let runId: String
    public let workflowId: String
    public var phase: WorkflowRunPhase
    public let startedAt: Int64
    public var updatedAt: Int64
    public var confirmedTerminal: Bool

    public init(
        runId: String,
        workflowId: String,
        phase: WorkflowRunPhase,
        startedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        updatedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        confirmedTerminal: Bool = false
    ) {
        self.runId = runId
        self.workflowId = workflowId
        self.phase = phase
        self.startedAt = startedAt
        self.updatedAt = updatedAt
        self.confirmedTerminal = confirmedTerminal
    }
}

public struct AutoDraftMetadata: Codable, Sendable, Equatable {
    public let projectId: String?
    public let name: String
    public let sourceFileName: String
    public let savedAt: Int64
    public let archiveFileName: String
    public let isDirty: Bool
    public let activeRun: ActiveRunMarker?
    public let hasUnsavedResults: Bool?
}

public struct LoadedNativeProject: Sendable {
    public let projectId: String
    public let draft: WorkflowDraft
    public let results: WorkflowResultsStore
    public let outputMediaByURL: [String: Data]
    public let sourceFileName: String
    public let projectDirectory: URL
}

public struct RecoveredDraftSnapshot: Sendable {
    public let tabId: UUID?
    public let metadata: AutoDraftMetadata
    public let draft: WorkflowDraft
    public let results: WorkflowResultsStore
    public let outputMediaByURL: [String: Data]
}

private struct StoredOutputFileEntry: Codable, Sendable {
    let url: String
    let fileName: String
}

private struct StoredInputFileEntry: Codable, Sendable {
    let url: String
    let fileName: String
    let originalName: String
    let mimeType: String
}

/// Manages isolated native projects, recent project list, auto-drafts, durable generated outputs, and abnormal-exit recovery.
public struct NativeProjectStore: Sendable {
    public let layout: MacNativeStorageLayout

    public init(layout: MacNativeStorageLayout) {
        self.layout = layout
    }

    public var projectsDirectory: URL {
        layout.rootDirectory.appendingPathComponent("projects", isDirectory: true)
    }

    public var recentProjectsFile: URL {
        layout.rootDirectory.appendingPathComponent("recent-projects.json", isDirectory: false)
    }

    public var autosaveDirectory: URL {
        layout.draftsDirectory.appendingPathComponent("autosave", isDirectory: true)
    }

    public func imageStudioProjectURL(for assetURL: String) -> URL {
        let digest = SHA256.hash(data: Data(assetURL.utf8)).map { String(format: "%02x", $0) }.joined()
        return layout.rootDirectory.appendingPathComponent("image-studio", isDirectory: true)
            .appendingPathComponent(digest).appendingPathExtension("sstudio")
    }

    private func projectDirectory(for id: String) -> URL {
        let safeId = WorkflowArchiveInspector.safeArchiveName(id)
        return projectsDirectory.appendingPathComponent(safeId, isDirectory: true)
    }

    private func writeSnapshotDirectory(
        at directory: URL,
        draft: WorkflowDraft,
        results: WorkflowResultsStore,
        outputMediaByURL: [String: Data]
    ) throws -> String {
        try layout.requireAvailable()
        let fm = FileManager.default
        try fm.createDirectory(at: directory, withIntermediateDirectories: true)

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        let archiveFileName = try writeWorkflowSnapshot(draft, in: directory, encoder: encoder)
        let resultsData = try encoder.encode(results)
        try resultsData.write(to: directory.appendingPathComponent("results.json"), options: .atomic)

        // Persist referenced generated output bytes locally so reopening projects always finds outputs
        let outputsDir = directory.appendingPathComponent("outputs", isDirectory: true)
        try fm.createDirectory(at: outputsDir, withIntermediateDirectories: true)
        var manifest: [StoredOutputFileEntry] = []
        let neededURLs = results.allMediaURLs()
        for (idx, url) in neededURLs.enumerated() {
            guard let data = outputMediaByURL[url], !data.isEmpty else { continue }
            let baseName = WorkflowArchiveInspector.safeArchiveName(URL(string: url)?.lastPathComponent ?? "output-\(idx + 1)")
            let storedName = "\(idx + 1)-\(baseName)"
            try data.write(to: outputsDir.appendingPathComponent(storedName), options: .atomic)
            manifest.append(StoredOutputFileEntry(url: url, fileName: storedName))
        }
        try encoder.encode(manifest).write(to: directory.appendingPathComponent("outputs-manifest.json"), options: .atomic)
        return archiveFileName
    }

    private func writeWorkflowSnapshot(_ draft: WorkflowDraft, in directory: URL, encoder: JSONEncoder) throws -> String {
        if draft.prefersArchiveExport && draft.preview.unresolvedAssetReferences.isEmpty {
            do {
                try draft.writeCopy(to: directory.appendingPathComponent("workflow.zip"), allowOverwrite: true)
                return "workflow.zip"
            } catch ZipArchiveError.sizeLimitExceeded {
                // Managed snapshots can keep large inputs as separate files; portable ZIP limits still apply.
            }
        }
        let json = try draft.editedJSON().data
        guard json.count <= ZipArchiveReader.maxArchiveBytes else { throw ZipArchiveError.sizeLimitExceeded }
        try json.write(to: directory.appendingPathComponent("workflow.json"), options: .atomic)
        let assets = draft.liveAssets()
        if !assets.isEmpty {
            let inputs = directory.appendingPathComponent("inputs", isDirectory: true)
            try FileManager.default.createDirectory(at: inputs, withIntermediateDirectories: false)
            var manifest: [StoredInputFileEntry] = []
            for asset in assets {
                let fileName = UUID().uuidString
                try asset.data.write(to: inputs.appendingPathComponent(fileName), options: .atomic)
                manifest.append(.init(url: asset.url, fileName: fileName, originalName: asset.fileName, mimeType: asset.mimeType))
            }
            try encoder.encode(manifest).write(to: directory.appendingPathComponent("inputs-manifest.json"), options: .atomic)
        }
        return "workflow.json"
    }

    private func readSnapshotDirectory(at directory: URL, preferredArchiveName: String? = nil) throws -> (WorkflowDraft, WorkflowResultsStore, [String: Data], String) {
        let fm = FileManager.default
        let names = ["workflow.zip", "workflow.json"]
        let candidates = (preferredArchiveName.flatMap { names.contains($0) ? [$0] : nil } ?? []) + names
        var workflowURL: URL?
        var resolvedName = "workflow.json"
        for name in candidates {
            let candidate = directory.appendingPathComponent(name)
            if fm.fileExists(atPath: candidate.path) {
                workflowURL = candidate
                resolvedName = name
                break
            }
        }
        guard let workflowURL else {
            throw CocoaError(.fileReadNoSuchFile)
        }
        let imported = try WorkflowImport.read(workflowURL)
        var draft = WorkflowDraft(imported)
        let inputManifest = directory.appendingPathComponent("inputs-manifest.json")
        if let data = try? Data(contentsOf: inputManifest),
           let manifest = try? JSONDecoder().decode([StoredInputFileEntry].self, from: data) {
            let unresolved = Set(imported.preview.unresolvedAssetReferences)
            let inputs = directory.appendingPathComponent("inputs", isDirectory: true)
            for item in manifest where unresolved.contains(item.url) && UUID(uuidString: item.fileName) != nil {
                let stored = inputs.appendingPathComponent(item.fileName)
                let info = try? stored.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
                guard info?.isRegularFile == true, info?.isSymbolicLink != true,
                      let size = info?.fileSize, size <= ZipArchiveReader.maxArchiveBytes,
                      let bytes = try? Data(contentsOf: stored, options: .mappedIfSafe),
                      let media = try? ImportedMediaInput.fromData(bytes, fileName: item.originalName,
                                                                   preferredMimeType: item.mimeType) else { continue }
                try draft.relinkMissingAsset(for: item.url, with: media)
            }
        }

        let results: WorkflowResultsStore
        let resultsURL = directory.appendingPathComponent("results.json")
        if let data = try? Data(contentsOf: resultsURL),
           let decoded = try? JSONDecoder().decode(WorkflowResultsStore.self, from: data) {
            results = decoded
        } else {
            results = WorkflowResultsStore()
        }

        var mediaByURL: [String: Data] = [:]
        let manifestURL = directory.appendingPathComponent("outputs-manifest.json")
        let outputsDir = directory.appendingPathComponent("outputs", isDirectory: true)
        if let data = try? Data(contentsOf: manifestURL),
           let manifest = try? JSONDecoder().decode([StoredOutputFileEntry].self, from: data) {
            for item in manifest where !["", ".", ".."].contains(item.fileName)
                && !item.fileName.contains("/") && !item.fileName.contains("\\") && !item.fileName.contains("\0") {
                let fileURL = outputsDir.appendingPathComponent(item.fileName)
                if let bytes = try? Data(contentsOf: fileURL), !bytes.isEmpty {
                    mediaByURL[item.url] = bytes
                }
            }
        }
        return (draft, results, mediaByURL, resolvedName)
    }

    // MARK: - Managed Projects & Recent List

    @discardableResult
    public func saveProject(
        id: String? = nil,
        draft: WorkflowDraft,
        results: WorkflowResultsStore,
        outputMediaByURL: [String: Data]
    ) throws -> RecentProjectEntry {
        let projectId = id ?? draft.preview.document.id
        let dir = projectDirectory(for: projectId)
        let staging = dir.deletingLastPathComponent().appendingPathComponent(".project-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: staging) }
        _ = try writeSnapshotDirectory(at: staging, draft: draft, results: results, outputMediaByURL: outputMediaByURL)
        try publishSnapshot(from: staging, to: dir)
        let entry = RecentProjectEntry(
            id: projectId,
            name: draft.preview.document.name,
            filePath: dir.path,
            isManagedProject: true,
            nodeCount: draft.preview.nodeCount,
            outputCount: results.totalOutputCount
        )
        try upsertRecent(entry)
        return entry
    }

    public func openManagedProject(id: String) throws -> LoadedNativeProject {
        let dir = projectDirectory(for: id)
        let (draft, results, media, fileName) = try readSnapshotDirectory(at: dir)
        let entry = RecentProjectEntry(
            id: id,
            name: draft.preview.document.name,
            filePath: dir.path,
            isManagedProject: true,
            nodeCount: draft.preview.nodeCount,
            outputCount: results.totalOutputCount
        )
        try? upsertRecent(entry)
        return LoadedNativeProject(
            projectId: id,
            draft: draft,
            results: results,
            outputMediaByURL: media,
            sourceFileName: "\(draft.preview.document.name).\(URL(fileURLWithPath: fileName).pathExtension)",
            projectDirectory: dir
        )
    }

    public func listRecentProjects() -> [RecentProjectEntry] {
        guard let data = try? Data(contentsOf: recentProjectsFile),
              let entries = try? JSONDecoder().decode([RecentProjectEntry].self, from: data) else {
            return []
        }
        return entries.compactMap { entry in
            let path = entry.isManagedProject ? projectDirectory(for: entry.id).path : entry.filePath
            guard FileManager.default.fileExists(atPath: path) else { return nil }
            if path == entry.filePath { return entry }
            return RecentProjectEntry(id: entry.id, name: entry.name, filePath: path,
                                      isManagedProject: true, updatedAt: entry.updatedAt,
                                      nodeCount: entry.nodeCount, outputCount: entry.outputCount)
        }
    }

    public func recordRecentExternalFile(url: URL, name: String, nodeCount: Int) {
        let entry = RecentProjectEntry(
            id: "ext_\(url.standardizedFileURL.path.hashValue)",
            name: name,
            filePath: url.standardizedFileURL.path,
            isManagedProject: false,
            nodeCount: nodeCount,
            outputCount: 0
        )
        try? upsertRecent(entry)
    }

    private func upsertRecent(_ entry: RecentProjectEntry) throws {
        try layout.requireAvailable()
        try FileManager.default.createDirectory(at: layout.rootDirectory, withIntermediateDirectories: true)
        var list = listRecentProjects()
        list.removeAll { $0.id == entry.id || $0.filePath == entry.filePath }
        list.insert(entry, at: 0)
        let externalIDs = Set(list.lazy.filter { !$0.isManagedProject }.prefix(20).map(\.id))
        list.removeAll { !$0.isManagedProject && !externalIDs.contains($0.id) }
        try writeRecentProjects(list)
    }

    private func writeRecentProjects(_ list: [RecentProjectEntry]) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try encoder.encode(list).write(to: recentProjectsFile, options: .atomic)
    }

    public func removeRecentEntry(id: String) throws {
        try layout.requireAvailable()
        var list = listRecentProjects()
        list.removeAll { $0.id == id }
        try FileManager.default.createDirectory(at: layout.rootDirectory, withIntermediateDirectories: true)
        try writeRecentProjects(list)
    }

    /// The old recent-list limit could hide saved managed projects. Recover their rows during relocation.
    func restoreUnindexedProjects() throws {
        let fm = FileManager.default
        guard fm.fileExists(atPath: projectsDirectory.path) else { return }
        var list = listRecentProjects()
        let indexed = Set(list.filter(\.isManagedProject).map(\.filePath))
        let folders = try fm.contentsOfDirectory(at: projectsDirectory, includingPropertiesForKeys: [.contentModificationDateKey],
                                                options: [.skipsHiddenFiles])
        for folder in folders where !indexed.contains(folder.path) {
            try Task.checkCancellation()
            let candidates = ["workflow.zip", "workflow.json"].map { folder.appendingPathComponent($0) }
            guard let file = candidates.first(where: { fm.fileExists(atPath: $0.path) }),
                  let preview = try? WorkflowImport.read(file).preview else { continue }
            let resultsFile = folder.appendingPathComponent("results.json")
            let results = (try? Data(contentsOf: resultsFile))
                .flatMap { try? JSONDecoder().decode(WorkflowResultsStore.self, from: $0) }
            let modified = try? folder.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
            list.append(RecentProjectEntry(id: folder.lastPathComponent, name: preview.document.name,
                                         filePath: folder.path, isManagedProject: true,
                                         updatedAt: Int64((modified ?? .distantPast).timeIntervalSince1970 * 1000),
                                         nodeCount: preview.nodeCount, outputCount: results?.totalOutputCount ?? 0))
        }
        try writeRecentProjects(list.sorted { $0.updatedAt > $1.updatedAt })
    }

    public func deleteManagedProject(id: String) throws {
        try layout.requireAvailable()
        let dir = projectDirectory(for: id)
        if FileManager.default.fileExists(atPath: dir.path) {
            try FileManager.default.removeItem(at: dir)
        }
        try removeRecentEntry(id: id)
    }

    public func renameManagedProject(id: String, to newName: String) throws {
        let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let loaded = try openManagedProject(id: id)
        var draft = loaded.draft
        draft.renameWorkflow(to: trimmed)
        _ = try saveProject(id: id, draft: draft, results: loaded.results, outputMediaByURL: loaded.outputMediaByURL)
    }

    @discardableResult
    public func duplicateManagedProject(id: String) throws -> RecentProjectEntry {
        let loaded = try openManagedProject(id: id)
        let copyName = "\(loaded.draft.preview.document.name) 副本"
        var draft = loaded.draft
        draft.renameWorkflow(to: copyName)
        let newId = "wf_\(UUID().uuidString.prefix(10).lowercased())"
        return try saveProject(id: newId, draft: draft, results: loaded.results, outputMediaByURL: loaded.outputMediaByURL)
    }

    // MARK: - Auto-Draft & Abnormal Exit Recovery

    private func autoDraftDirectory(tabId: UUID?) -> URL {
        guard let tabId else { return autosaveDirectory }
        return layout.draftsDirectory.appendingPathComponent(tabId.uuidString, isDirectory: true)
    }

    public func saveAutoDraft(
        projectId: String?,
        sourceFileName: String,
        draft: WorkflowDraft,
        results: WorkflowResultsStore,
        outputMediaByURL: [String: Data],
        activeRun: ActiveRunMarker?,
        tabId: UUID? = nil,
        hasUnsavedResults: Bool = false
    ) throws {
        let destination = autoDraftDirectory(tabId: tabId)
        let staging = destination
            .deletingLastPathComponent()
            .appendingPathComponent(".draft-\(UUID().uuidString)", isDirectory: true)
        let fm = FileManager.default
        defer { try? fm.removeItem(at: staging) }
        let archiveFileName = try writeSnapshotDirectory(
            at: staging,
            draft: draft,
            results: results,
            outputMediaByURL: outputMediaByURL
        )
        let metadata = AutoDraftMetadata(
            projectId: projectId,
            name: draft.preview.document.name,
            sourceFileName: sourceFileName,
            savedAt: Int64(Date().timeIntervalSince1970 * 1000),
            archiveFileName: archiveFileName,
            isDirty: draft.isModified,
            activeRun: activeRun,
            hasUnsavedResults: hasUnsavedResults
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try encoder.encode(metadata).write(to: staging.appendingPathComponent("meta.json"), options: .atomic)
        try publishSnapshot(from: staging, to: destination)
    }

    private func publishSnapshot(from staging: URL, to destination: URL) throws {
        let result = FileManager.default.fileExists(atPath: destination.path)
            ? renamex_np(staging.path, destination.path, UInt32(RENAME_SWAP))
            : renamex_np(staging.path, destination.path, UInt32(RENAME_EXCL))
        guard result == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
    }

    public func updateActiveRunMarker(_ marker: ActiveRunMarker?) throws {
        let metaURL = autosaveDirectory.appendingPathComponent("meta.json")
        guard let data = try? Data(contentsOf: metaURL),
              let existing = try? JSONDecoder().decode(AutoDraftMetadata.self, from: data) else {
            return
        }
        let updated = AutoDraftMetadata(
            projectId: existing.projectId,
            name: existing.name,
            sourceFileName: existing.sourceFileName,
            savedAt: Int64(Date().timeIntervalSince1970 * 1000),
            archiveFileName: existing.archiveFileName,
            isDirty: existing.isDirty,
            activeRun: marker,
            hasUnsavedResults: existing.hasUnsavedResults
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try encoder.encode(updated).write(to: metaURL, options: .atomic)
    }

    public func clearAutoDraft(tabId: UUID? = nil) {
        guard layout.isAvailable else { return }
        try? FileManager.default.removeItem(at: autoDraftDirectory(tabId: tabId))
    }

    public func loadRecoverableDrafts() -> [RecoveredDraftSnapshot] {
        let folders = (try? FileManager.default.contentsOfDirectory(
            at: layout.draftsDirectory, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]
        )) ?? []
        return folders.compactMap { folder in
            if folder.lastPathComponent == "autosave" { return loadRecoverableDraft() }
            guard let tabId = UUID(uuidString: folder.lastPathComponent) else { return nil }
            return loadRecoverableDraft(tabId: tabId)
        }.filter {
            $0.metadata.isDirty || $0.metadata.hasUnsavedResults == true || $0.metadata.activeRun?.confirmedTerminal == false
        }.sorted { $0.metadata.savedAt > $1.metadata.savedAt }
    }

    public func loadRecoverableDraft(tabId: UUID? = nil) -> RecoveredDraftSnapshot? {
        let directory = autoDraftDirectory(tabId: tabId)
        let metaURL = directory.appendingPathComponent("meta.json")
        guard let data = try? Data(contentsOf: metaURL),
              let meta = try? JSONDecoder().decode(AutoDraftMetadata.self, from: data) else {
            return nil
        }
        guard let (draft, results, media, _) = try? readSnapshotDirectory(at: directory, preferredArchiveName: meta.archiveFileName) else {
            return nil
        }
        return RecoveredDraftSnapshot(tabId: tabId, metadata: meta, draft: draft, results: results, outputMediaByURL: media)
    }
}
