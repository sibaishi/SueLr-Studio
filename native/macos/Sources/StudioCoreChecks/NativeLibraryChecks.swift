import Foundation
import StudioCore

func checkNativeLibraryTransfer() async throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent("suelr-library-\(UUID().uuidString)", isDirectory: true)
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: root) }
    let legacyDefault = root.appendingPathComponent("Electron-default", isDirectory: true)
    let legacy = root.appendingPathComponent("Electron-外置", isDirectory: true)
    let native = MacNativeStorageLayout(rootDirectory: root.appendingPathComponent("Mac-品库", isDirectory: true),
                                       legacyElectronRoot: legacyDefault)
    func write(_ data: Data, to base: URL, path: String) throws {
        let file = base.appendingPathComponent(path)
        try fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: file)
    }

    let png = try ImageStudioCodec.encodePNG(ImageStudioCodec.makeEmptyImage(width: 3, height: 2))
    let mediaURL = "/api/files/%E6%B5%8B%E8%AF%95.png"
    let outputURL = "/api/outputs/group/render.png"
    let fixture = Data("""
    {"id":"import_0","name":"整库迁移","nodes":[
      {"id":"io_1","type":"io","data":{"ioKind":"image","unknown":["\(mediaURL)","\(outputURL)","/api/files/missing.png"]}}
    ],"edges":[],"extension":{"preserve":true}}
    """.utf8)
    for index in 0..<23 {
        let json = Data(String(decoding: fixture, as: UTF8.self)
            .replacingOccurrences(of: "import_0", with: "import_\(index)").utf8)
        try write(json, to: legacy, path: "workflows/import_\(index).json")
    }
    try write(Data("bad json".utf8), to: legacy, path: "workflows/damaged.json")
    try write(png, to: legacy, path: "files/uploads/测试.png")
    try write(png, to: legacy, path: "files/generated/group/render.png")
    let marker = Data("{\"preserved\":true}".utf8)
    for file in ["files/asset-library.json", "assistant/gallery.json", "logs/workflow-history/run.json",
                 "logs/workflow-runs/events.json", "config/settings.json", "runtime/workflows/temp.png"] {
        try write(marker, to: legacy, path: file)
    }
    try write(JSONSerialization.data(withJSONObject: ["storageRootOverride": legacy.path]),
              to: legacyDefault, path: "config/bootstrap.json")
    try expectEqual(native.probeLegacyElectronLibrary().directoryURL.path, legacy.path, "custom Electron root")
    try write(marker, to: native.rootDirectory, path: "config/color-presets.json")
    try write(png, to: native.rootDirectory, path: "image-studio/layers.sstudio")
    let originalStore = NativeProjectStore(layout: native)
    var draft = WorkflowDraft.blank(name: "原生项目")
    _ = try originalStore.saveProject(id: "native", draft: draft, results: .init(), outputMediaByURL: [:])
    draft.renameWorkflow(to: "尚未另存")
    let tabID = UUID()
    try originalStore.saveAutoDraft(projectId: "native", sourceFileName: "原生项目.json", draft: draft,
                                    results: .init(), outputMediaByURL: [:], activeRun: nil, tabId: tabID)
    try write(marker, to: native.rootDirectory, path: "runtime/workflows/temp.png")
    // Reproduce managed snapshots hidden by the old twenty-item limit.
    try fm.copyItem(at: originalStore.projectsDirectory.appendingPathComponent("native"),
                    to: originalStore.projectsDirectory.appendingPathComponent("unindexed"))

    let copiedURL = root.appendingPathComponent("原生库副本")
    let copy = try NativeLibraryTransfer.copyNative(native, to: copiedURL)
    try expect(copy.copiedFiles >= 5, "native copy includes data, drafts, and sidecars")
    let copied = try NativeLibraryTransfer.existingLayout(at: copiedURL, active: native)
    let copiedStore = NativeProjectStore(layout: copied)
    try expectEqual(Set(copiedStore.listRecentProjects().map(\.id)), ["native", "unindexed"], "all managed projects indexed")
    try expect(copiedStore.listRecentProjects().allSatisfy { $0.filePath.hasPrefix(copied.rootDirectory.path + "/") },
               "managed entries use the new root")
    try expectEqual(copiedStore.loadRecoverableDrafts().first?.metadata.name, "尚未另存", "dirty autosave copied")
    try expectEqual(try Data(contentsOf: copied.rootDirectory.appendingPathComponent("image-studio/layers.sstudio")), png,
                    "image studio sidecar copied")
    try expect(!fm.fileExists(atPath: copied.rootDirectory.appendingPathComponent("runtime").path), "ephemeral runtime excluded")
    try expectEqual(try Data(contentsOf: native.rootDirectory.appendingPathComponent("config/color-presets.json")),
                    marker, "original survives relocation")
    do {
        _ = try NativeLibraryTransfer.copyNative(native, to: copiedURL)
        throw CheckFailure(description: "existing destination was accepted")
    } catch NativeLibraryTransfer.TransferError.destinationExists {}
    let legacyAlias = root.appendingPathComponent("legacy-alias")
    try fm.createSymbolicLink(at: legacyAlias, withDestinationURL: legacy)
    do {
        _ = try NativeLibraryTransfer.copyNative(native, to: legacyAlias.appendingPathComponent("nested"))
        throw CheckFailure(description: "overlapping Electron descendant was accepted")
    } catch NativeLibraryTransfer.TransferError.overlappingLibraries {}

    let importedURL = root.appendingPathComponent("迁入库")
    let report = try NativeLibraryTransfer.importElectron(at: legacy, to: importedURL, active: native)
    try expectEqual(report.importedProjects, 23, "whole library includes projects beyond the old recent-list cap")
    try expectEqual(report.issues.count, 24, "diagnose missing media and damaged JSON")
    let imported = try NativeLibraryTransfer.existingLayout(at: importedURL, active: native)
    let importedStore = NativeProjectStore(layout: imported)
    let migrated = try importedStore.openManagedProject(id: "import_0")
    try expectEqual(Set(migrated.draft.liveAssets().map(\.url)), [mediaURL, outputURL], "resolve upload and nested output media")
    try expectEqual(migrated.draft.preview.unresolvedAssetReferences, ["/api/files/missing.png"], "unavailable asset remains relinkable")
    try expectEqual(importedStore.listRecentProjects().count, 23, "show the entire migrated library")
    for file in ["files/asset-library.json", "assistant/gallery.json", "logs/workflow-history/run.json",
                 "logs/workflow-runs/events.json"] {
        try expectEqual(try Data(contentsOf: importedURL.appendingPathComponent(file)), marker, "retain \(file)")
    }
    try expect(!fm.fileExists(atPath: importedURL.appendingPathComponent("config/settings.json").path), "Electron credentials stay isolated")
    try expectEqual(try Data(contentsOf: legacy.appendingPathComponent("workflows/import_0.json")), fixture, "original bytes preserved")
    try expect(fm.fileExists(atPath: importedURL.appendingPathComponent("electron-import-report.json").path), "persist diagnostics")

    let suite = "suelr-test-\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    copied.rememberAsActive(defaults: defaults)
    try expectEqual(MacNativeStorageLayout.activeLayout(defaults: defaults).rootDirectory, copied.rootDirectory, "preference survives reload")
    try fm.moveItem(at: copied.rootDirectory, to: root.appendingPathComponent("disconnected-copy"))
    let disconnected = MacNativeStorageLayout.activeLayout(defaults: defaults)
    try expect(!disconnected.isAvailable, "disconnected custom root does not fall back")
    do {
        _ = try NativeProjectStore(layout: disconnected).saveProject(draft: draft, results: .init(), outputMediaByURL: [:])
        throw CheckFailure(description: "saving rebuilt an unavailable custom root")
    } catch NativeLibraryTransfer.TransferError.sourceUnavailable {}
    try expect(!fm.fileExists(atPath: disconnected.rootDirectory.path), "no phantom root")

    let cancelledURL = root.appendingPathComponent("cancelled")
    let cancelled = Task.detached {
        withUnsafeCurrentTask { $0?.cancel() }
        return try NativeLibraryTransfer.copyNative(native, to: cancelledURL)
    }
    do {
        _ = try await cancelled.value
        throw CheckFailure(description: "cancelled transfer completed")
    } catch is CancellationError {}
    try expect(!fm.fileExists(atPath: cancelledURL.path), "cancel leaves no published copy")
    try expect(try fm.contentsOfDirectory(atPath: root.path).allSatisfy { !$0.hasPrefix(".suelr-library-") },
               "staging directories cleaned up after failure")
}

func checkLibraryCanvasInsertion() throws {
    let png = try ImageStudioCodec.encodePNG(ImageStudioCodec.makeEmptyImage(width: 2, height: 2))
    let first = WorkflowLibraryInput.media(try .fromData(png, fileName: "第一张.png"))
    let second = WorkflowLibraryInput.media(try .fromData(png, fileName: "第二张.png"))
    var draft = WorkflowDraft.blank()
    let point = WorkflowPosition(x: 113, y: 206)
    let created = try draft.insertLibraryInputs([first, second], at: point, targetID: nil, snapToGrid: false)
    let io = draft.preview.document.nodes[0]
    try expectEqual(created, Set([io.id]), "blank drop selects the created IO")
    try expectEqual(io.position, point, "new node uses the pointer coordinate")
    try expectEqual(io.attachments.map(\.name), ["第一张.png", "第二张.png"], "keep the selection order")
    draft.undo()
    try expect(draft.preview.document.nodes.isEmpty, "one undo removes the whole drop")
    draft.redo()
    _ = try draft.insertLibraryInputs([first], at: point, targetID: io.id)
    try expectEqual(draft.preview.document.nodes[0].attachments.count, 3, "append to compatible IO")
    _ = try draft.insertLibraryInputs([.text("旁路文本")], at: point, targetID: io.id)
    try expectEqual(draft.preview.document.nodes.last?.ioText, "旁路文本", "modality mismatch creates a sibling IO")
    let ai = try draft.addNode(type: "ai", position: .init(x: 640, y: 200))
    let sources = try draft.insertLibraryInputs([first, .text("参考提示")], at: point, targetID: ai.id)
    try expectEqual(sources.count, 2, "mixed drop creates one IO per modality")
    try expectEqual(Set(draft.preview.document.edges.filter { $0.target == ai.id }.map(\.source)), sources, "connect IO inputs to AI")
    draft.undo()
    try expect(draft.preview.document.edges.isEmpty, "one undo removes all AI reference lines")
    draft.setLocked([ai.id], locked: true)
    try expectThrows(IOEditError.locked, "locked AI does not accept drop") {
        _ = try draft.insertLibraryInputs([first], at: point, targetID: ai.id)
    }
}
