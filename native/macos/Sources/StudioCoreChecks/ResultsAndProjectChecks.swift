import Foundation
import ImageIO
import StudioCore

private func makeResultPNG(width: Int) throws -> Data {
    let buffer = NSMutableData()
    let context = CGContext(
        data: nil,
        width: width,
        height: 4,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    let dest = CGImageDestinationCreateWithData(buffer, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, context.makeImage()!, nil)
    try expect(CGImageDestinationFinalize(dest), "encode result PNG")
    return buffer as Data
}

func checkResultsHistoryAndNonDestructiveReuse() throws {
    let pngV1 = try makeResultPNG(width: 8)
    let pngV2 = try makeResultPNG(width: 16)

    var draft = WorkflowDraft.blank(name: "M1.6 结果历史测试")
    let ai = try draft.addNode(type: "ai", position: WorkflowPosition(x: 100, y: 100), label: "生图节点", aiMode: .image)

    var results = WorkflowResultsStore()
    let v1 = GenerationResultVersion(
        id: "ver_1",
        runId: "run_1",
        nodeId: ai.id,
        nodeLabel: ai.label,
        durationMs: 900,
        items: [.image(id: "i1", url: "/api/outputs/images/v1.png")],
        parameters: ["模式": "图片", "模型": "demo::img-v1", "比例": "1:1"],
        rawOutputs: ["result": .string("/api/outputs/images/v1.png")]
    )
    let v2 = GenerationResultVersion(
        id: "ver_2",
        runId: "run_2",
        nodeId: ai.id,
        nodeLabel: ai.label,
        durationMs: 1100,
        items: [.image(id: "i2", url: "/api/outputs/images/v2.png")],
        parameters: ["模式": "图片", "模型": "demo::img-v2", "比例": "16:9"],
        rawOutputs: ["result": .string("/api/outputs/images/v2.png")]
    )
    results.record(v1)
    results.record(v2)

    try expectEqual(results.versions(for: ai.id).count, 2, "two versions stored")
    try expectEqual(results.activeVersion(for: ai.id)?.id, "ver_2", "latest version active by default")

    // Select older historical version v1 and reuse it as IO input
    results.selectVersion("ver_1", for: ai.id)
    try expectEqual(results.activeVersion(for: ai.id)?.id, "ver_1", "switched to v1")

    let mediaBytes: [String: Data] = [
        "/api/outputs/images/v1.png": pngV1,
        "/api/outputs/images/v2.png": pngV2,
    ]
    let (newIOId, created) = try WorkflowResultsStore.reuseAsInput(
        version: v1,
        itemIndex: 0,
        mediaBytes: mediaBytes,
        into: &draft
    )
    try expect(created, "created new IO node from historical output")
    let reusedNode = draft.preview.document.nodes.first { $0.id == newIOId }
    try expectEqual(reusedNode?.attachments.count, 1, "reused IO has 1 attachment")
    let reusedURL = reusedNode?.attachments.first?.url ?? ""
    try expectEqual(draft.assetsByURL[reusedURL]?.data, pngV1, "reused IO bytes match v1")

    // Original v1 and v2 versions remain intact and inspectable with their parameters!
    try expectEqual(results.versions(for: ai.id).count, 2, "both original versions still intact")
    try expectEqual(results.versions(for: ai.id).first(where: { $0.id == "ver_1" })?.parameters["模型"], "demo::img-v1", "v1 params preserved")
    try expectEqual(results.versions(for: ai.id).first(where: { $0.id == "ver_2" })?.parameters["比例"], "16:9", "v2 params preserved")
}

func checkProjectPersistenceRecoveryRelinkAndCrossClientExport() throws {
    let tempRoot = FileManager.default.temporaryDirectory
        .appendingPathComponent("suelr-m17-\(UUID().uuidString)", isDirectory: true)
    let layout = MacNativeStorageLayout(rootDirectory: tempRoot)
    let store = NativeProjectStore(layout: layout)
    defer { try? FileManager.default.removeItem(at: tempRoot) }

    let pngA = try makeResultPNG(width: 5)
    let pngB = try makeResultPNG(width: 10)
    let pngOut = try makeResultPNG(width: 20)

    // 1. Start from a JSON with missing asset & unknown fields (simulating cross-client import)
    let rawJSON = """
    {"id":"wf_m17_roundtrip","name":"M1.7 恢复与跨端测试","nodes":[
      {"id":"io_1","type":"io","position":{"x":20,"y":40},"data":{"label":"参考图","ioKind":"image","_fileIds":[1,2],"_fileKinds":["image","image"],"_fileNames":["missing-a.png","missing-b.png"],"content":["/api/files/missing-a.png","/api/files/missing-b.png"],"xCustomFlag":"keep-me"}},
      {"id":"ai_1","type":"ai","position":{"x":360,"y":40},"data":{"label":"主生成","mode":"image","prompt":"结合 @image1 和 @image2","promptRefs":[{"offset":3,"id":"e1/f1","length":7},{"offset":13,"id":"e1/f2","length":7}]}}
    ],"edges":[
      {"id":"e1","source":"io_1","target":"ai_1","sourceHandle":"result","targetHandle":"input","xEdgeMeta":99}
    ],"xRootUnknown":"electron-compat"}
    """
    let srcFile = tempRoot.appendingPathComponent("source.json")
    try FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
    try Data(rawJSON.utf8).write(to: srcFile)

    var draft = WorkflowDraft(try WorkflowImport.read(srcFile))
    try expectEqual(draft.preview.unresolvedAssetReferences.count, 2, "2 missing assets initially")
    try expect(!draft.preview.canExecuteSafely, "blocked before relinking")

    // 2. Relink both missing assets -> preview immediately becomes safe & executable!
    try draft.relinkMissingAsset(for: "/api/files/missing-a.png", with: try ImportedMediaInput.fromData(pngA, fileName: "missing-a.png"))
    try draft.relinkMissingAsset(for: "/api/files/missing-b.png", with: try ImportedMediaInput.fromData(pngB, fileName: "missing-b.png"))
    try expect(draft.preview.unresolvedAssetReferences.isEmpty, "all assets relinked")
    try expect(draft.preview.canExecuteSafely, "safe after relinking")

    // 3. Record generated result + save managed project + check recent list + reopen project
    var results = WorkflowResultsStore()
    results.record(GenerationResultVersion(
        id: "ver_out_1",
        runId: "run_saved_1",
        nodeId: "ai_1",
        nodeLabel: "主生成",
        items: [.image(id: "out_img", url: "/api/outputs/images/saved-out.png")],
        parameters: ["模式": "图片", "模型": "demo::pro"],
        rawOutputs: ["result": .string("/api/outputs/images/saved-out.png")]
    ))
    let outputMedia = ["/api/outputs/images/saved-out.png": pngOut]

    let savedEntry = try store.saveProject(draft: draft, results: results, outputMediaByURL: outputMedia)
    try expectEqual(savedEntry.outputCount, 1, "recent entry records output count")
    let recents = store.listRecentProjects()
    try expectEqual(recents.first?.id, "wf_m17_roundtrip", "recent projects lists saved project")

    let reopened = try store.openManagedProject(id: savedEntry.id)
    try expectEqual(reopened.draft.preview.nodeCount, 2, "reopened project node count")
    try expectEqual(reopened.results.activeVersion(for: "ai_1")?.id, "ver_out_1", "reopened project preserves result history")
    try expectEqual(reopened.outputMediaByURL["/api/outputs/images/saved-out.png"], pngOut, "reopened project preserves output file bytes")

    // 4. Simulate abnormal exit mid-run -> auto-draft + activeRunMarker must be recoverable!
    try draft.updatePrompt("ai_1", text: "草稿更新 @image1 与 @image2")
    let activeRun = ActiveRunMarker(runId: "run_interrupted_777", workflowId: draft.preview.document.id, phase: .running)
    try store.saveAutoDraft(
        projectId: savedEntry.id,
        sourceFileName: "M1.7.zip",
        draft: draft,
        results: results,
        outputMediaByURL: outputMedia,
        activeRun: activeRun
    )
    let recovered = store.loadRecoverableDraft()
    try expect(recovered != nil, "recoverable draft found after simulated crash")
    try expectEqual(recovered?.metadata.activeRun?.runId, "run_interrupted_777", "interrupted runId preserved for verification")
    try expectEqual(recovered?.draft.preview.document.nodes[1].data["prompt"]?.stringValue, "草稿更新 @image1 与 @image2", "recovered unsaved prompt edit")
    try expectEqual(recovered?.outputMediaByURL["/api/outputs/images/saved-out.png"], pngOut, "recovered output bytes")

    let tabA = UUID()
    let tabB = UUID()
    try store.saveAutoDraft(projectId: savedEntry.id, sourceFileName: "A.zip", draft: draft,
                            results: results, outputMediaByURL: outputMedia, activeRun: activeRun, tabId: tabA)
    try store.saveAutoDraft(projectId: savedEntry.id, sourceFileName: "B.zip", draft: reopened.draft,
                            results: results, outputMediaByURL: outputMedia, activeRun: nil, tabId: tabB,
                            hasUnsavedResults: true)
    draft.renameDocument(to: "更新标签 A")
    try store.saveAutoDraft(projectId: savedEntry.id, sourceFileName: "A.zip", draft: draft,
                            results: results, outputMediaByURL: outputMedia, activeRun: activeRun, tabId: tabA)
    let tabs = store.loadRecoverableDrafts()
    try expectEqual(tabs.first { $0.tabId == tabA }?.metadata.name, "更新标签 A", "replacement autosave is scoped to A")
    try expectEqual(tabs.first { $0.tabId == tabB }?.results.activeVersion(for: "ai_1")?.id,
                    "ver_out_1", "results-only recovery survives separately in B")

    // 5. Cross-client ZIP export preserves assets, edges, promptRefs, and unknown fields!
    let exportZip = tempRoot.appendingPathComponent("for-electron.zip")
    try draft.writeCopy(to: exportZip)
    let archiveCheck = try WorkflowImport.read(exportZip)
    try expectEqual(archiveCheck.assets.count, 2, "2 assets exported to Electron ZIP")
    try expectEqual(archiveCheck.preview.edgeCount, 1, "edge preserved")
    try expectEqual(archiveCheck.preview.document.extraFields["xRootUnknown"], .string("electron-compat"), "root unknown field preserved")
    try expectEqual(archiveCheck.preview.document.nodes[0].data["xCustomFlag"], .string("keep-me"), "node unknown field preserved")
    try expectEqual(archiveCheck.preview.document.edges[0].extraFields["xEdgeMeta"], .int(99), "edge unknown field preserved")
    try expectEqual(archiveCheck.preview.document.nodes[1].promptReferences.map(\.slotId), ["e1/f1", "e1/f2"], "promptRefs preserved")
}
