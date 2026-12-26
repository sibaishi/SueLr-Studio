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
    public let metadata: AutoDraftMetadata
    public let draft: WorkflowDraft
    public let results: WorkflowResultsStore
    public let outputMediaByURL: [String: Data]
}

private struct StoredOutputFileEntry: Codable, Sendable {
    let url: String
    let fileName: String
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
        let fm = FileManager.default
        try fm.createDirectory(at: directory, withIntermediateDirectories: true)

        let archiveFileName = draft.prefersArchiveExport ? "workflow.zip" : "workflow.json"
        let staleOther = draft.prefersArchiveExport ? "workflow.json" : "workflow.zip"
        try? fm.removeItem(at: directory.appendingPathComponent(staleOther))
        let workflowFile = directory.appendingPathComponent(archiveFileName)
        try draft.writeCopy(to: workflowFile, allowOverwrite: true)

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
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

    private func readSnapshotDirectory(at directory: URL, preferredArchiveName: String? = nil) throws -> (WorkflowDraft, WorkflowResultsStore, [String: Data], String) {
        let fm = FileManager.default
        let candidates = [preferredArchiveName, "workflow.zip", "workflow.json"].compactMap { $0 }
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
        let draft = WorkflowDraft(imported)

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
            for item in manifest {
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
        _ = try writeSnapshotDirectory(at: dir, draft: draft, results: results, outputMediaByURL: outputMediaByURL)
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
        return entries.filter { FileManager.default.fileExists(atPath: $0.filePath) }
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
        try FileManager.default.createDirectory(at: layout.rootDirectory, withIntermediateDirectories: true)
        var list = listRecentProjects()
        list.removeAll { $0.id == entry.id || $0.filePath == entry.filePath }
        list.insert(entry, at: 0)
        if list.count > 20 { list = Array(list.prefix(20)) }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try encoder.encode(list).write(to: recentProjectsFile, options: .atomic)
    }

    public func removeRecentEntry(id: String) throws {
        var list = listRecentProjects()
        list.removeAll { $0.id == id }
        try FileManager.default.createDirectory(at: layout.rootDirectory, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try encoder.encode(list).write(to: recentProjectsFile, options: .atomic)
    }

    public func deleteManagedProject(id: String) throws {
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

    public func saveAutoDraft(
        projectId: String?,
        sourceFileName: String,
        draft: WorkflowDraft,
        results: WorkflowResultsStore,
        outputMediaByURL: [String: Data],
        activeRun: ActiveRunMarker?
    ) throws {
        let archiveFileName = try writeSnapshotDirectory(
            at: autosaveDirectory,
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
            activeRun: activeRun
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try encoder.encode(metadata).write(to: autosaveDirectory.appendingPathComponent("meta.json"), options: .atomic)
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
            activeRun: marker
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try encoder.encode(updated).write(to: metaURL, options: .atomic)
    }

    public func clearAutoDraft() {
        try? FileManager.default.removeItem(at: autosaveDirectory)
    }

    public func loadRecoverableDraft() -> RecoveredDraftSnapshot? {
        let metaURL = autosaveDirectory.appendingPathComponent("meta.json")
        guard let data = try? Data(contentsOf: metaURL),
              let meta = try? JSONDecoder().decode(AutoDraftMetadata.self, from: data) else {
            return nil
        }
        guard let (draft, results, media, _) = try? readSnapshotDirectory(at: autosaveDirectory, preferredArchiveName: meta.archiveFileName) else {
            return nil
        }
        return RecoveredDraftSnapshot(metadata: meta, draft: draft, results: results, outputMediaByURL: media)
    }
}
