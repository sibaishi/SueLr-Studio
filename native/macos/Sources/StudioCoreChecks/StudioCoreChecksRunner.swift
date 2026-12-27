import Compression
import Foundation
import ImageIO
import StudioCore

struct CheckFailure: Error, CustomStringConvertible {
    let description: String
}

func expect(_ condition: Bool, _ message: String) throws {
    guard condition else {
        throw CheckFailure(description: message)
    }
}

func expectEqual<T: Equatable>(_ actual: T, _ expected: T, _ message: String) throws {
    guard actual == expected else {
        throw CheckFailure(description: "\(message)\n  expected: \(expected)\n  actual:   \(actual)")
    }
}

func expectThrows<E: Error & Equatable>(_ expectedError: E, _ message: String, _ block: () throws -> Void) throws {
    do {
        try block()
    } catch let error as E {
        guard error == expectedError else {
            throw CheckFailure(description: "\(message)\n  expected error: \(expectedError)\n  actual error:   \(error)")
        }
        return
    } catch {
        throw CheckFailure(description: "\(message)\n  expected error: \(expectedError)\n  actual error:   \(error)")
    }
    throw CheckFailure(description: "\(message) (did not throw)")
}

private struct TestZipEntryInput {
    let name: String
    let data: Data
    var useDeflate: Bool = false
    var isUnixSymlink: Bool = false
}

private func buildTestZip(_ entries: [TestZipEntryInput]) -> Data {
    var localData = Data()
    var centralDir = Data()

    func appendUInt16(_ value: UInt16, to target: inout Data) {
        var le = value.littleEndian
        withUnsafeBytes(of: &le) { target.append(contentsOf: $0) }
    }

    func appendUInt32(_ value: UInt32, to target: inout Data) {
        var le = value.littleEndian
        withUnsafeBytes(of: &le) { target.append(contentsOf: $0) }
    }

    func rawDeflate(_ source: Data) -> Data {
        if source.isEmpty { return Data() }
        let capacity = max(source.count * 2, 64)
        var out = Data(count: capacity)
        let encodedCount: Int = source.withUnsafeBytes { srcPtr in
            out.withUnsafeMutableBytes { dstPtr in
                guard let srcBase = srcPtr.bindMemory(to: UInt8.self).baseAddress,
                      let dstBase = dstPtr.bindMemory(to: UInt8.self).baseAddress else {
                    return 0
                }
                return compression_encode_buffer(
                    dstBase,
                    capacity,
                    srcBase,
                    source.count,
                    nil,
                    COMPRESSION_ZLIB
                )
            }
        }
        return out.prefix(encodedCount)
    }

    for entry in entries {
        let nameBytes = Data(entry.name.utf8)
        let payload = entry.useDeflate ? rawDeflate(entry.data) : entry.data
        let method: UInt16 = entry.useDeflate ? 8 : 0
        let localOffset = UInt32(localData.count)

        appendUInt32(0x04034b50, to: &localData)
        appendUInt16(20, to: &localData)
        appendUInt16(0, to: &localData)
        appendUInt16(method, to: &localData)
        appendUInt16(0, to: &localData)
        appendUInt16(0, to: &localData)
        appendUInt32(0, to: &localData)
        appendUInt32(UInt32(payload.count), to: &localData)
        appendUInt32(UInt32(entry.data.count), to: &localData)
        appendUInt16(UInt16(nameBytes.count), to: &localData)
        appendUInt16(0, to: &localData)
        localData.append(nameBytes)
        localData.append(payload)

        appendUInt32(0x02014b50, to: &centralDir)
        appendUInt16(entry.isUnixSymlink ? ((3 << 8) | 20) : 20, to: &centralDir)
        appendUInt16(20, to: &centralDir)
        appendUInt16(0, to: &centralDir)
        appendUInt16(method, to: &centralDir)
        appendUInt16(0, to: &centralDir)
        appendUInt16(0, to: &centralDir)
        appendUInt32(0, to: &centralDir)
        appendUInt32(UInt32(payload.count), to: &centralDir)
        appendUInt32(UInt32(entry.data.count), to: &centralDir)
        appendUInt16(UInt16(nameBytes.count), to: &centralDir)
        appendUInt16(0, to: &centralDir)
        appendUInt16(0, to: &centralDir)
        appendUInt16(0, to: &centralDir)
        appendUInt16(0, to: &centralDir)
        let extAttr: UInt32 = entry.isUnixSymlink ? (0o120777 << 16) : 0
        appendUInt32(extAttr, to: &centralDir)
        appendUInt32(localOffset, to: &centralDir)
        centralDir.append(nameBytes)
    }

    let centralOffset = UInt32(localData.count)
    let centralSize = UInt32(centralDir.count)
    var archive = localData
    archive.append(centralDir)

    appendUInt32(0x06054b50, to: &archive)
    appendUInt16(0, to: &archive)
    appendUInt16(0, to: &archive)
    appendUInt16(UInt16(entries.count), to: &archive)
    appendUInt16(UInt16(entries.count), to: &archive)
    appendUInt32(centralSize, to: &archive)
    appendUInt32(centralOffset, to: &archive)
    appendUInt16(0, to: &archive)

    return archive
}

private let samplePNGBytes = Data([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
    0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 96, 0, 0, 0, 2, 0, 1, 226, 33, 188, 51, 0, 0, 0, 0, 73, 69, 78, 68, 174,
    66, 96, 130,
])

private func repoRootURL() -> URL {
    let thisFile = URL(fileURLWithPath: #filePath)
    // native/macos/Sources/StudioCoreChecks/StudioCoreChecksRunner.swift -> repo root is 5 levels up
    return thisFile
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
}

private func loadSharedCompatSamples() throws -> JSONValue {
    let sampleURL = repoRootURL().appendingPathComponent("tests/contracts/macos-workflow-compat.samples.json")
    let data = try Data(contentsOf: sampleURL)
    return try JSONDecoder().decode(JSONValue.self, from: data)
}

private func findNodeExecutable() -> URL? {
    let candidates = [
        ProcessInfo.processInfo.environment["NODE_BINARY"],
        ProcessInfo.processInfo.environment["npm_node_execpath"],
        "/opt/homebrew/bin/node",
        "/usr/local/bin/node",
        "/usr/bin/node",
    ].compactMap { $0 }
    for path in candidates where FileManager.default.isExecutableFile(atPath: path) {
        return URL(fileURLWithPath: path)
    }
    return nil
}

@main
struct StudioCoreChecksRunner {
    static func main() async {
        var passed = 0
        var failed = 0

        func run(_ name: String, _ body: () async throws -> Void) async {
            do {
                try await body()
                passed += 1
                print("✔ \(name)")
            } catch {
                failed += 1
                fputs("✖ \(name): \(error)\n", stderr)
            }
        }

        await run("basic JSON workflow inspection & Chinese UTF-8 preservation") {
            let samples = try loadSharedCompatSamples()
            let basicData = try JSONEncoder().encode(samples["basicJsonWorkflow"]!)
            let preview = try WorkflowInspector.inspectJSONData(basicData)
            try expectEqual(preview.document.id, "wf_compat_basic_json", "id mismatch")
            try expectEqual(preview.document.name, "基础对话流程样本", "Chinese name mismatch")
            try expectEqual(preview.nodeCount, 3, "node count mismatch")
            try expectEqual(preview.edgeCount, 2, "edge count mismatch")
            try expect(preview.canExecuteSafely, "basic JSON should be safe")
        }

        await run("duplicate node IDs return an import error without trapping") {
            let sample = try loadSharedCompatSamples()["basicJsonWorkflow"]!
            var document = try JSONDecoder().decode(WorkflowDocument.self, from: JSONEncoder().encode(sample))
            document.nodes.append(document.nodes[0])
            try expectThrows(WorkflowInspectionError.duplicateNodeID(document.nodes[0].id), "duplicate node") {
                _ = try WorkflowInspector.inspectJSONData(JSONEncoder().encode(document))
            }
            _ = WorkflowInspector.projectDirectEdges(document: document)
        }

        await run("reloading the same workflow refreshes thumbnails, cancellation preserves the source") {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".zip")
            defer { try? FileManager.default.removeItem(at: url) }
            let dual = try loadSharedCompatSamples()["dualReferenceWorkflow"]!
            let workflow = try JSONEncoder().encode(dual["workflow"]!)
            let manifest = try JSONEncoder().encode(dual["archiveAssets"]!)
            for width in [4, 9] {
                let buffer = NSMutableData()
                let context = CGContext(data: nil, width: width, height: 4, bitsPerComponent: 8,
                    bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                let dest = CGImageDestinationCreateWithData(buffer, "public.png" as CFString, 1, nil)!
                CGImageDestinationAddImage(dest, context.makeImage()!, nil)
                try expect(CGImageDestinationFinalize(dest), "PNG encoding")
                let data = buildTestZip([
                    TestZipEntryInput(name: "workflow.json", data: workflow),
                    TestZipEntryInput(name: "assets.json", data: manifest),
                    TestZipEntryInput(name: "assets/1-compat-ref-a.png", data: buffer as Data),
                    TestZipEntryInput(name: "assets/2-compat-ref-b.png", data: buffer as Data)
                ])
                try data.write(to: url, options: .atomic)
                let result = try WorkflowImport.read(url)
                try expectEqual(result.thumbnails["/api/files/compat-ref-a.png"]?.width, width, "latest thumbnail")
                let cancelled = Task.detached {
                    try WorkflowImport.read(url) { _ in withUnsafeCurrentTask { $0?.cancel() } }
                }
                do {
                    _ = try await cancelled.value
                    throw CheckFailure(description: "cancelled import completed")
                } catch is CancellationError {}
                try expectEqual(try Data(contentsOf: url), data, "source unchanged")
            }
        }

        await run("draft history, locked groups, unknown fields and exclusive JSON export") {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".json")
            let copy = url.deletingPathExtension().appendingPathExtension("copy.json")
            defer {
                try? FileManager.default.removeItem(at: url)
                try? FileManager.default.removeItem(at: copy)
            }
            let raw = Data("""
            {"id":"doc","name":"原件","nodes":[
                {"id":"g","type":"group","data":{"title":"分组","other":null},"position":{"x":1,"y":2,"z":5}},
                {"id":"a","type":"io","ui":{"parentId":"g"},"data":{"label":"输入"}},
                {"id":"b","type":"group","data":{"locked":true}},
                {"id":"c","type":"io","parentId":"b"},
                {"id":"d","type":"future","extension":[1,null,3]},
                {"id":"e","type":"group","parentId":"e"}
            ],"edges":[],"future":9007199254740993}
            """.utf8)
            try raw.write(to: url)
            var draft = WorkflowDraft(try WorkflowImport.read(url))
            for id in ["b", "c", "d", "e", "missing"] {
                try expect(!draft.canEdit(id), "locked, unknown or cyclic parent")
                draft.move(id, to: WorkflowPosition(x: 8, y: 7))
                draft.rename(id, to: "拒绝")
            }
            draft.rename("a", to: " ")
            draft.rename("a", to: "/api/files/ghost.png")
            draft.move("a", to: WorkflowPosition(x: .nan))
            try expect(!draft.canUndo && !draft.isModified, "invalid changes must be ignored")
            draft.rename("g", to: "  海报  ")
            draft.move("g", to: WorkflowPosition(x: 10, y: 12))
            draft.undo()
            try expectEqual(draft.preview.document.nodes[0].position.x, 1, "undo position")
            draft.undo()
            try expect(!draft.isModified && draft.canRedo, "undo back to initial state")
            draft.redo()
            draft.redo()
            try draft.writeCopy(to: copy)
            draft.markSaved()
            draft.undo()
            try expect(draft.isModified, "undo across saved state")
            draft.redo()
            try expect(!draft.isModified, "redo to saved state")
            draft.undo()
            draft.rename("a", to: "新输入")
            try expect(!draft.canRedo, "new edit truncates redo")
            for existing in [url, copy] {
                do {
                    try draft.writeCopy(to: existing)
                    throw CheckFailure(description: "overwrote an existing file")
                } catch POSIXError.EEXIST {}
            }
            try expectEqual(try Data(contentsOf: url), raw, "original unchanged")
            let saved = try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: copy))
            let group = saved["nodes"]?.arrayValue?.first
            try expectEqual(group?["data"]?["title"], .string("海报"), "group title")
            try expectEqual(group?["data"]?["other"], .null, "explicit null")
            try expectEqual(group?["position"]?["z"], .int(5), "position extension")
            try expectEqual(saved["future"], .int(9007199254740993), "large integer")
            try expect(saved["settings"] == nil, "no synthetic defaults")
            try expectEqual(saved["nodes"]?.arrayValue?[4]["extension"], .array([.int(1), .null, .int(3)]), "unknown node")
        }

        await run("shared images, system prompts, UTF-16 and atomic history") { try checkSharedImages() }
        await run("invalid references and locked downstream nodes reject the whole change") { try checkImageEditFailures() }
        await run("input order and double-digit image bindings") { try checkImageNumberChanges() }
        await run("M1.2 IO text/image replace, undo/redo, and portable ZIP round-trip") { try checkIOInputReplaceUndoAndRoundTrip() }
        await run("M1.2 IO referenced-image delete guard, video/audio reorder, and type switching") { try checkIODeleteReferencedImageAndTypeSwitching() }
        await run("M1.3 AI mode switching, capability checks, incompatibility warnings, and persistence") { try checkAIModeSwitchingAndCapabilities() }
        await run("M1.4 blank canvas, node/edge/group/lock/copy-paste topology editing, and undo/redo") { try checkCanvasTopologyEditingAndUndo() }
        await run("M1.5 execution subgraph builder, _rawContent synthesis, and SSE event parsing") { try checkExecutionPayloadAndSSEParsing() }
        await run("M1.6 generation results history, parameter snapshots, and non-destructive reuse as input") { try checkResultsHistoryAndNonDestructiveReuse() }
        await run("M1.7 managed project persistence, crash/run recovery, asset relink, and cross-client ZIP export") { try checkProjectPersistenceRecoveryRelinkAndCrossClientExport() }

        await run("portable edited copy preserves manifest, media, edges, and prompt slots") {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".zip")
            let copy = url.deletingPathExtension().appendingPathExtension("copy.zip")
            defer {
                try? FileManager.default.removeItem(at: url)
                try? FileManager.default.removeItem(at: copy)
            }
            let dual = try loadSharedCompatSamples()["dualReferenceWorkflow"]!
            let manifest = try JSONEncoder().encode(dual["archiveAssets"]!)
            let raw = buildTestZip([
                TestZipEntryInput(name: "workflow.json", data: try JSONEncoder().encode(dual["workflow"]!)),
                TestZipEntryInput(name: "assets.json", data: manifest),
                TestZipEntryInput(name: "assets/1-compat-ref-a.png", data: samplePNGBytes),
                TestZipEntryInput(name: "assets/2-compat-ref-b.png", data: samplePNGBytes + Data([1])),
            ])
            try raw.write(to: url)
            let source = try WorkflowImport.read(url)
            var draft = WorkflowDraft(source)
            let node = source.preview.document.nodes[0]
            try draft.reorderImages(node.id, from: 0, to: 1)
            let ai = draft.preview.document.nodes[1]
            try expectEqual(ai.data["prompt"]?.stringValue, "结合 @图2 的主体与 @图1 的布光风格生成高清商业海报", "legacy prompt")
            try expectEqual(ai.promptReferences.map(\.start), [3, 12], "correct stale legacy offset")
            try draft.updatePrompt(ai.id, text: "🍎 @图2 和 @图1")
            try expectEqual(draft.preview.document.nodes[1].promptReferences.map(\.slotId),
                            source.preview.document.nodes[1].promptReferences.map(\.slotId), "legacy stable ids")
            draft.rename(node.id, to: "素材副本")
            draft.move(node.id, to: WorkflowPosition(x: 125, y: 300))
            try draft.writeCopy(to: copy)
            let saved = try WorkflowImport.read(copy)
            try expectEqual(saved.assets, source.assets, "assets and order")
            try expectEqual(saved.preview.document, draft.preview.document, "full workflow")
            try expectEqual(saved.preview.document.nodes.first?.label, "素材副本", "new name")
            try expectEqual(try ZipArchiveReader.readEntries(from: Data(contentsOf: copy))["assets.json"]?.data,
                            manifest, "unmodified manifest")
            try expectEqual(try Data(contentsOf: url), raw, "original unchanged")
        }

        await run("dual-reference ZIP read-only inspection (Store + Deflate) preserves attachment order and promptRefs") {
            let samples = try loadSharedCompatSamples()
            let dual = samples["dualReferenceWorkflow"]!
            let workflowData = try JSONEncoder().encode(dual["workflow"]!)
            let manifestData = try JSONEncoder().encode(dual["archiveAssets"]!)

            for useDeflate in [false, true] {
                let zipData = buildTestZip([
                    TestZipEntryInput(name: "workflow.json", data: workflowData, useDeflate: useDeflate),
                    TestZipEntryInput(name: "assets.json", data: manifestData, useDeflate: useDeflate),
                    TestZipEntryInput(name: "assets/1-compat-ref-a.png", data: samplePNGBytes, useDeflate: useDeflate),
                    TestZipEntryInput(name: "assets/2-compat-ref-b.png", data: samplePNGBytes, useDeflate: useDeflate),
                ])
                let archive = try WorkflowArchiveInspector.inspectArchiveData(zipData)
                try expectEqual(archive.workflowPreview.document.id, "wf_compat_dual_ref", "workflow id")
                try expect(archive.workflowPreview.canExecuteSafely, "dual-ref ZIP should be executable")
                try expectEqual(archive.assets.map(\.fileName), ["compat-ref-a.png", "compat-ref-b.png"], "asset order")
                try expectEqual(archive.assets.map(\.url), ["/api/files/compat-ref-a.png", "/api/files/compat-ref-b.png"], "asset urls")
                try expect(archive.assets.allSatisfy { $0.data == samplePNGBytes }, "png bytes match")
                let aiNode = archive.workflowPreview.document.nodes.first { $0.id == "ai_img_merge" }
                try expectEqual(
                    aiNode?.promptReferences.map(\.slotId),
                    ["edge_refs_to_ai/ffile_ref_a", "edge_refs_to_ai/ffile_ref_b"],
                    "promptRefs slot order"
                )
            }
        }

        await run("legacy group-port edges project to direct node-to-node connections") {
            let samples = try loadSharedCompatSamples()
            let legacy = samples["legacyGroupPortsWorkflow"]!
            let workflowData = try JSONEncoder().encode(legacy["workflow"]!)
            let preview = try WorkflowInspector.inspectJSONData(workflowData)
            try expectEqual(preview.groupCount, 1, "group count")
            try expectEqual(preview.projectedDirectEdges, [
                ProjectedDirectEdge(source: "io_outside_in", sourceHandle: "out", target: "ai_inside", targetHandle: "in"),
                ProjectedDirectEdge(source: "ai_inside", sourceHandle: "out", target: "io_outside_out", targetHandle: "in"),
            ], "projected direct edges")
            let runGraph = ExecutionPayloadBuilder.selectSubgraph(document: preview.document, targetNodeId: "io_outside_out")
            try expectEqual(Set(runGraph.nodes.map(\.id)), ["io_outside_in", "ai_inside", "io_outside_out"], "legacy run-to includes group children")
            try expectEqual(runGraph.edges.map { "\($0.source)->\($0.target)" },
                            ["io_outside_in->ai_inside", "ai_inside->io_outside_out"], "legacy group edges reach execution")
            try expect(runGraph.edges.allSatisfy { $0.sourceHandle == "result" && $0.targetHandle == "input" },
                       "legacy handles match the unified connectors used by the engine")
        }

        await run("unknown workflow/settings/metadata/node.data fields survive lossless round-trip") {
            let samples = try loadSharedCompatSamples()
            let rawData = try JSONEncoder().encode(samples["unknownFieldsWorkflow"]!)
            let decoded = try JSONDecoder().decode(WorkflowDocument.self, from: rawData)
            let reencoded = try JSONEncoder().encode(decoded)
            let roundTripped = try JSONDecoder().decode(WorkflowDocument.self, from: reencoded)
            try expectEqual(roundTripped.nodes.first?.data["xFutureNodeBadge"]?.stringValue, "beta-tag", "node unknown badge")
            try expectEqual(roundTripped.nodes.first?.data["xNestedExt"]?["priority"]?.intValue, 2, "node nested unknown")
            try expectEqual(roundTripped.settings["xCustomGridDensity"]?.intValue, 16, "settings unknown")
            try expectEqual(roundTripped.metadata?["originClient"]?.stringValue, "electron-2.1.14", "metadata origin")
            try expectEqual(roundTripped.metadata?["xCustomRevision"]?.intValue, 42, "metadata revision")
        }

        await run("JSON-only workflow flags unresolved local asset references") {
            let samples = try loadSharedCompatSamples()
            let missing = samples["missingAssetsWorkflow"]!
            let workflowData = try JSONEncoder().encode(missing["workflow"]!)
            let preview = try WorkflowInspector.inspectJSONData(workflowData)
            try expectEqual(preview.unresolvedAssetReferences, [
                "/api/files/nonexistent-upload.png",
                "/api/outputs/images/nonexistent-output.png",
            ], "unresolved asset references")
            try expect(!preview.canExecuteSafely, "missing assets must block unsafe execution")
        }

        await run("corrupt ZIP archives reject missing manifest, traversal, symlinks, duplicates, and disallowed extensions") {
            let samples = try loadSharedCompatSamples()
            let dual = samples["dualReferenceWorkflow"]!
            let workflowData = try JSONEncoder().encode(dual["workflow"]!)
            let manifestData = try JSONEncoder().encode(dual["archiveAssets"]!)

            let missingManifest = buildTestZip([TestZipEntryInput(name: "workflow.json", data: workflowData)])
            try expectThrows(WorkflowArchiveInspectionError.missingManifest, "missing manifest") {
                _ = try WorkflowArchiveInspector.inspectArchiveData(missingManifest)
            }

            let traversal = buildTestZip([
                TestZipEntryInput(name: "workflow.json", data: workflowData),
                TestZipEntryInput(name: "assets.json", data: manifestData),
                TestZipEntryInput(name: "assets/../evil.png", data: samplePNGBytes),
            ])
            try expectThrows(ZipArchiveError.illegalPath("assets/../evil.png"), "path traversal") {
                _ = try WorkflowArchiveInspector.inspectArchiveData(traversal)
            }

            let symlink = buildTestZip([
                TestZipEntryInput(name: "workflow.json", data: workflowData),
                TestZipEntryInput(name: "assets.json", data: manifestData),
                TestZipEntryInput(name: "assets/1-compat-ref-a.png", data: Data("/etc/passwd".utf8), isUnixSymlink: true),
            ])
            try expectThrows(ZipArchiveError.symlinkNotAllowed("assets/1-compat-ref-a.png"), "symlink entry") {
                _ = try WorkflowArchiveInspector.inspectArchiveData(symlink)
            }

            let duplicate = buildTestZip([
                TestZipEntryInput(name: "workflow.json", data: workflowData),
                TestZipEntryInput(name: "assets.json", data: manifestData),
                TestZipEntryInput(name: "assets/1-compat-ref-a.png", data: samplePNGBytes),
                TestZipEntryInput(name: "assets/1-compat-ref-a.png", data: samplePNGBytes),
            ])
            try expectThrows(ZipArchiveError.duplicateEntry("assets/1-compat-ref-a.png"), "duplicate entry") {
                _ = try WorkflowArchiveInspector.inspectArchiveData(duplicate)
            }

            let badManifest = Data("""
            [
              {"url":"/api/files/compat-ref-a.png","entry":"assets/1-script.sh","fileName":"script.sh","type":"text/plain"},
              {"url":"/api/files/compat-ref-b.png","entry":"assets/2-compat-ref-b.png","fileName":"compat-ref-b.png","type":"image/png"}
            ]
            """.utf8)
            let badExt = buildTestZip([
                TestZipEntryInput(name: "workflow.json", data: workflowData),
                TestZipEntryInput(name: "assets.json", data: badManifest),
                TestZipEntryInput(name: "assets/1-script.sh", data: Data("#!/bin/sh".utf8)),
                TestZipEntryInput(name: "assets/2-compat-ref-b.png", data: samplePNGBytes),
            ])
            try expectThrows(WorkflowArchiveInspectionError.invalidOrDuplicateAsset("script.sh"), "disallowed extension") {
                _ = try WorkflowArchiveInspector.inspectArchiveData(badExt)
            }
        }

        await run("storage isolation layout separates roots, disables legacy migration, and keeps legacy files read-only") {
            let tempRoot = FileManager.default.temporaryDirectory
                .appendingPathComponent("suelr-mac-isolation-\(UUID().uuidString)", isDirectory: true)
            let macRoot = tempRoot.appendingPathComponent("SueLr-Studio-Mac", isDirectory: true)
            let legacyRoot = tempRoot.appendingPathComponent("SueLr-Studio", isDirectory: true)
            let legacyWorkflows = legacyRoot.appendingPathComponent("workflows", isDirectory: true)

            try FileManager.default.createDirectory(at: legacyWorkflows, withIntermediateDirectories: true)
            let sampleFile = legacyWorkflows.appendingPathComponent("wf_legacy.json")
            let expectedBytes = Data("{\"id\":\"wf_legacy\"}".utf8)
            try expectedBytes.write(to: sampleFile)
            defer { try? FileManager.default.removeItem(at: tempRoot) }

            let layout = MacNativeStorageLayout(rootDirectory: macRoot, legacyElectronRoot: legacyRoot)
            let env = layout.engineEnvironment(sessionToken: "secret-token-xyz", baseEnvironment: [:])

            try expectEqual(env["APP_HOST"], "127.0.0.1", "loopback host")
            try expectEqual(env["APP_PORT"], "0", "ephemeral port")
            try expectEqual(env["APP_CONFIG_DIR"], macRoot.standardizedFileURL.path, "isolated config dir")
            try expectEqual(env["APP_STORAGE_BOOTSTRAP_FILE"], layout.bootstrapFile.path, "isolated bootstrap file")
            try expectEqual(env["APP_DISABLE_LEGACY_STORAGE_MIGRATION"], "1", "disable legacy migration")
            try expectEqual(env["APP_SESSION_TOKEN"], "secret-token-xyz", "session token env")
            try expectEqual(env["APP_ENGINE_READY_STDOUT"], "1", "ready handshake env")
            try expect(layout.rootDirectory != layout.legacyElectronRoot, "roots must differ")

            let probe = layout.probeLegacyElectronLibrary()
            try expect(probe.exists, "legacy library exists")
            try expectEqual(probe.workflowFileCount, 1, "legacy workflow count")
            try expectEqual(try Data(contentsOf: sampleFile), expectedBytes, "legacy file unchanged")
        }

        await run("native storage relocation, full Electron library import, and failed transfer isolation") {
            try await checkNativeLibraryTransfer()
        }
        await run("library drops preserve asset order, target IO and AI, and undo in one step") {
            try checkLibraryCanvasInsertion()
        }
        await run("StudioAPIClient sends token via headers only and SSEEventParser decodes incremental frames") {
            let token = "session-secret-9999"
            let client = StudioAPIClient(baseURL: URL(string: "http://127.0.0.1:41234")!, sessionToken: token)
            let request = try client.makeRequest(path: "/api/files/compat-ref-a.png", method: "GET")

            try expectEqual(request.url?.absoluteString, "http://127.0.0.1:41234/api/files/compat-ref-a.png", "clean url")
            try expect(request.url?.query == nil, "no query params")
            try expectEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer \(token)", "bearer header")
            try expectEqual(request.value(forHTTPHeaderField: "X-Studio-Session-Token"), token, "session header")

            try expectThrows(StudioAPIError.invalidEndpoint("https://example.org/api/files/a"), "external URL rejected") {
                _ = try client.makeRequest(path: "https://example.org/api/files/a")
            }
            var parser = SSEEventParser()
            let first = parser.feed("event: node_start\ndata: {\"nodeId\":\"ai_1\"}\n")
            try expect(first.isEmpty, "partial frame buffered")
            let second = parser.feed("\nevent: done\ndata: {\"ok\":true}\n\n")
            try expectEqual(second, [
                SSEEventFrame(event: "node_start", data: "{\"nodeId\":\"ai_1\"}"),
                SSEEventFrame(event: "done", data: "{\"ok\":true}"),
            ], "decoded SSE frames")
        }

        await run("Swift EngineProcess boots isolated Node backend, verifies handshake + session auth, and cleans up") {
            guard let nodeURL = findNodeExecutable() else {
                throw CheckFailure(description: "Node executable not found")
            }
            let backendEntry = repoRootURL().appendingPathComponent("backend/server.ts")
            let tempRoot = FileManager.default.temporaryDirectory
                .appendingPathComponent("suelr-swift-engine-\(UUID().uuidString)", isDirectory: true)
            let layout = MacNativeStorageLayout(rootDirectory: tempRoot)
            defer { try? FileManager.default.removeItem(at: tempRoot) }

            let engine = EngineProcess()
            defer { engine.stop() }

            let conn = try await engine.startManaged(
                nodeExecutableURL: nodeURL,
                backendEntryURL: backendEntry,
                storageLayout: layout
            )

            try expect(conn.port > 0, "ephemeral port > 0")
            try expect(conn.pid != nil, "managed pid present")
            try expect(!conn.isExternalDebugEngine, "managed engine flag")

            // Verify unauthenticated request is rejected with 401
            let unauthClient = StudioAPIClient(baseURL: conn.baseURL, sessionToken: nil)
            let unauthReq = try unauthClient.makeRequest(path: "/api/status")
            let (_, unauthResp) = try await URLSession.shared.data(for: unauthReq)
            let httpResp = unauthResp as? HTTPURLResponse
            try expectEqual(httpResp?.statusCode, 401, "unauthenticated request must return 401")

            // Verify authenticated status matches handshake processInstanceId
            let authClient = StudioAPIClient(baseURL: conn.baseURL, sessionToken: conn.sessionToken)
            let status = try await authClient.fetchStatus()
            try expectEqual(status.processInstanceId, conn.processInstanceId, "processInstanceId handshake match")
            try expectEqual(status.sessionAuthEnabled, true, "sessionAuthEnabled true")
            try expectEqual(status.storageRootSource, "env", "isolated storageRootSource == env")

            engine.stop()
            try expect(engine.currentConnection == nil, "connection cleared on stop")
        }

        await run("native provider discovery, explicit project models, routing and session recovery") {
            guard let node = findNodeExecutable() else { throw CheckFailure(description: "Node executable not found") }
            try await checkModelSettings(node: node, backend: repoRootURL().appendingPathComponent("backend/server.ts"))
        }
        await run("M1.5 live isolated engine asset upload, SSE workflow execution, and run status verification") {
            guard let node = findNodeExecutable() else { throw CheckFailure(description: "Node executable not found") }
            try await checkLiveEngineWorkflowExecutionAndCancel(node: node, backend: repoRootURL().appendingPathComponent("backend/server.ts"))
        }
        await run("M1 full acceptance: dual-ref edit + AI execution + result persistence + Electron ZIP + mid-run cancel") {
            guard let node = findNodeExecutable() else { throw CheckFailure(description: "Node executable not found") }
            try await checkM1FullAcceptanceScenario(node: node, backend: repoRootURL().appendingPathComponent("backend/server.ts"))
        }
        await run("Wave 0 parity: storyboard expansion, text split/merge, selectedOutputIndices, header badges, mixed IO split") {
            // 1. Storyboard JSON parsing & atomic expansion (standalone IO + linked AI)
            let storyboardJSON = """
            ```json
            {
              "shots": [
                {"title": "雨夜街头", "scene": "霓虹小巷", "prompt": "cyberpunk rain street wide shot", "camera": "推镜", "duration": "3s"},
                {"title": "主角回眸", "scene": "霓虹小巷", "prompt": "close-up protagonist looking back", "camera": "特写", "duration": "2s"}
              ]
            }
            ```
            """
            let shots = WorkflowTextParser.parseStoryboardShots(storyboardJSON)
            try expectEqual(shots.count, 2, "parsed 2 storyboard shots from fenced JSON")
            try expectEqual(shots[0].title, "雨夜街头", "shot 1 title")
            try expectEqual(shots[1].prompt, "close-up protagonist looking back", "shot 2 prompt")

            var draft = WorkflowDraft.blank(name: "Wave0校验")
            let srcTextNode = try draft.addNode(type: "io", position: WorkflowPosition(x: 100, y: 100), label: "分镜脚本", ioKind: .text)
            try draft.updateIOText(srcTextNode.id, text: storyboardJSON)
            let expanded = draft.expandStoryboard(from: srcTextNode.id, rawText: storyboardJSON, preferredImageModel: "cfg::flux")
            try expectEqual(expanded.createdCount, 2, "expanded 2 shots")
            try expectEqual(expanded.nodeIds.count, 4, "created 2 IO + 2 AI nodes")
            // Ensure standalone shot IO cards have NO incoming edges from source!
            let firstShotIOId = expanded.nodeIds[0]
            try expect(draft.preview.document.edges.allSatisfy { $0.target != firstShotIOId }, "standalone shot IO must not have incoming edge")
            // Atomic undo reverses entire expansion
            draft.undo()
            try expectEqual(draft.preview.document.nodes.count, 1, "undo removes all expanded storyboard nodes")

            // 2. Text split & multi-text merge / deriveMergedAINode
            let splitItems = WorkflowTextParser.splitTextItems("1. 第一段提示词\n2. 第二段提示词\n3. 第三段提示词")
            try expectEqual(splitItems.count, 3, "split numbered list into 3 items")
            let splitIds = draft.splitTextIntoIONodes(from: srcTextNode.id, rawText: "第一段\n\n第二段")
            try expectEqual(splitIds.count, 2, "created 2 split IO nodes")
            let mergedId = draft.mergeTextNodes(Set(splitIds), textsByNodeId: [:])
            try expect(mergedId != nil, "merged 2 text nodes into one IO node")
            let mergedAIId = draft.deriveMergedAINode(from: Set(splitIds), mode: .chat, modelId: "cfg::gpt")
            try expect(mergedAIId != nil, "derived merged AI node")
            let mergedAINode = draft.preview.document.nodes.first { $0.id == mergedAIId }
            try expectEqual(mergedAINode?.data["systemPrompt"]?.stringValue, "@text1\n@text2", "auto-populated @text1/@text2 references")

            // 3. selectedOutputIndices + compactHeaderMetaBadge protocol parity
            let imgAI = try draft.addNode(type: "ai", position: WorkflowPosition(x: 400, y: 100), label: "生图节点", aiMode: .image)
            try draft.updateAIParameters(imgAI.id, patch: [
                "imageTaskMode": .string("remove-bg"),
                "background": .string("transparent"),
                "batchSeparator": .string("auto"),
            ])
            let removeBgNode = draft.preview.document.nodes.first { $0.id == imgAI.id }!
            try expectEqual(removeBgNode.compactHeaderMetaBadge(hasUpstream: false, outputCount: 1), "抠图", "remove-bg header badge")
            draft.setSelectedOutputIndices([0, 2], totalCount: 4, for: imgAI.id)
            let subsetNode = draft.preview.document.nodes.first { $0.id == imgAI.id }!
            try expectEqual(subsetNode.selectedOutputIndices(totalCount: 4), [0, 2], "selectedOutputIndices stored cleanly")
            try expectEqual(subsetNode.compactHeaderMetaBadge(hasUpstream: false, outputCount: 4), "传 2/4", "subset header badge")
            draft.setSelectedOutputIndices([0, 1, 2, 3], totalCount: 4, for: imgAI.id)
            let allNode = draft.preview.document.nodes.first { $0.id == imgAI.id }!
            try expect(allNode.selectedOutputIndices(totalCount: 4) == nil, "selecting all clears selectedOutputIndices")
        }

        await run("EngineProcess dev-mode launch target fallback and bundle precedence") {
            let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("suelr-engine-target-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: tmpDir) }

            let fakeNode = tmpDir.appendingPathComponent("dev-node")
            let fakeBackend = tmpDir.appendingPathComponent("server.ts")
            try "#!/bin/sh\nexit 0\n".write(to: fakeNode, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: fakeNode.path)
            try "// backend".write(to: fakeBackend, atomically: true, encoding: .utf8)

            let devTarget = try EngineProcess.resolveLaunchTarget(
                bundle: Bundle(path: tmpDir.path) ?? .main,
                environment: [
                    "SUELR_NATIVE_DEV_NODE": fakeNode.path,
                    "SUELR_NATIVE_DEV_BACKEND": fakeBackend.path,
                ]
            )
            try expectEqual(devTarget.isDevFallback, true, "falls back to explicit dev env vars outside .app")
            try expectEqual(devTarget.nodeExecutableURL.standardizedFileURL, fakeNode.standardizedFileURL, "dev node URL matches")
            try expectEqual(devTarget.backendEntryURL.standardizedFileURL, fakeBackend.standardizedFileURL, "dev backend URL matches")

            // Verify real .app bundle structure always takes precedence over dev env vars
            let fakeApp = tmpDir.appendingPathComponent("Fake.app", isDirectory: true)
            let helpersDir = fakeApp.appendingPathComponent("Contents/Helpers", isDirectory: true)
            let engineDir = fakeApp.appendingPathComponent("Contents/Resources/engine/backend", isDirectory: true)
            try FileManager.default.createDirectory(at: helpersDir, withIntermediateDirectories: true)
            try FileManager.default.createDirectory(at: engineDir, withIntermediateDirectories: true)
            let bundledNode = helpersDir.appendingPathComponent("node")
            let bundledBackend = engineDir.appendingPathComponent("server.ts")
            try "#!/bin/sh\nexit 0\n".write(to: bundledNode, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: bundledNode.path)
            try "// bundled".write(to: bundledBackend, atomically: true, encoding: .utf8)

            let appBundle = Bundle(url: fakeApp)!
            let bundledTarget = try EngineProcess.resolveLaunchTarget(
                bundle: appBundle,
                environment: [
                    "SUELR_NATIVE_DEV_NODE": fakeNode.path,
                    "SUELR_NATIVE_DEV_BACKEND": fakeBackend.path,
                ]
            )
            try expectEqual(bundledTarget.isDevFallback, false, "bundled .app layout takes precedence over dev env vars")
            try expectEqual(bundledTarget.nodeExecutableURL.standardizedFileURL, bundledNode.standardizedFileURL, "bundled node URL selected")
        }

        await run("M2 Image Studio: 4K/8K lossless EXIF orientation, alpha transparency, Display P3 ICC & immutability") {
            try checkM2Lossless4K8KOrientationAlphaAndColorProfile()
        }
        await run("M2 Image Studio: multi-layer 15 blend modes, selection clipping, magic wand, shape recognition & transform") {
            try checkM2LayersToolsSelectionsShapesAndTransform()
        }
        await run("M2 Image Studio: Core Image color grading, curves, wheels, HSL, 3D .cube LUT & Lab transfer") {
            try checkM2ColorGradingCubeLutAndLabTransfer()
        }
        await run("M2 Image Studio: inpaint/outpaint mask pixel alignment & non-destructive .sstudio round-trip") {
            try checkM2InpaintOutpaintMasksAndProjectRoundTrip()
        }
        await run("M2 Image Studio IO save, panel image order, stable references and undo") {
            try checkStudioIOAndPanelReorder()
        }
        await run("Multi-modality IO/AI upstream resolution, mixed prompt editing, reverse wiring & safe drag reorder") {
            var draft = WorkflowDraft.blank(name: "多模态汇聚回归")
            let txtA = try draft.addNode(type: "io", position: WorkflowPosition(x: 40, y: 40), label: "文本A", ioKind: .text)
            try draft.updateIOText(txtA.id, text: "第一段描述")
            let txtB = try draft.addNode(type: "io", position: WorkflowPosition(x: 40, y: 180), label: "文本B", ioKind: .text)
            try draft.updateIOText(txtB.id, text: "第二段描述")

            let imgIO = try draft.addNode(type: "io", position: WorkflowPosition(x: 40, y: 320), label: "双图IO", ioKind: .image)
            let png1 = try ImageStudioCodec.encodePNG(ImageStudioCodec.makeEmptyImage(width: 16, height: 16, fill: ImageStudioColor(r: 1, g: 0, b: 0)))
            let png2 = try ImageStudioCodec.encodePNG(ImageStudioCodec.makeEmptyImage(width: 16, height: 16, fill: ImageStudioColor(r: 0, g: 1, b: 0)))
            try draft.addAttachments(to: imgIO.id, inputs: [
                try ImportedMediaInput.fromData(png1, fileName: "a.png", preferredMimeType: "image/png"),
                try ImportedMediaInput.fromData(png2, fileName: "b.png", preferredMimeType: "image/png"),
            ])

            let vidIO = try draft.addNode(type: "io", position: WorkflowPosition(x: 40, y: 460), label: "视频IO", ioKind: .video)
            try draft.addAttachments(to: vidIO.id, inputs: [
                try ImportedMediaInput.fromData(Data([0, 0, 0, 24, 102, 116, 121, 112]), fileName: "clip.mp4", preferredMimeType: "video/mp4"),
            ])

            let audIO = try draft.addNode(type: "io", position: WorkflowPosition(x: 40, y: 600), label: "音频IO", ioKind: .audio)
            try draft.addAttachments(to: audIO.id, inputs: [
                try ImportedMediaInput.fromData(Data([73, 68, 51, 3, 0]), fileName: "voice.mp3", preferredMimeType: "audio/mpeg"),
            ])

            // 1. Downstream IO receives ALL 4 modalities simultaneously (2 images + 2 texts + 1 video + 1 audio)
            let downIO = try draft.addNode(type: "io", position: WorkflowPosition(x: 420, y: 240), label: "汇聚IO")
            _ = try draft.connect(source: txtA.id, target: downIO.id)
            _ = try draft.connect(source: txtB.id, target: downIO.id)
            _ = try draft.connect(source: imgIO.id, target: downIO.id)
            _ = try draft.connect(source: vidIO.id, target: downIO.id)
            _ = try draft.connect(source: audIO.id, target: downIO.id)

            let downNode = draft.preview.document.nodes.first(where: { $0.id == downIO.id })!
            let downBundle = WorkflowUpstreamResolver.resolveIONodeContent(for: downNode, in: draft.preview.document, results: WorkflowResultsStore())
            try expectEqual(downBundle.images.count, 2, "downstream IO receives both images")
            try expectEqual(downBundle.texts.count, 2, "downstream IO receives both texts (not only one!)")
            try expectEqual(downBundle.videos.count, 1, "downstream IO receives video")
            try expectEqual(downBundle.audios.count, 1, "downstream IO receives audio")
            try expect(downBundle.isMixed, "downstream IO recognized as mixed multi-modality")
            try expectEqual(downBundle.summaryBadge, "2图·2文·1视频·1音频", "downstream IO summary badge includes all modalities")

            // 2. Reordering attachments in imgIO connected to downstream IO succeeds without throwing unsupported!
            let firstBefore = draft.preview.document.nodes.first(where: { $0.id == imgIO.id })!.attachments[0].name
            try draft.reorderAttachments(imgIO.id, from: 0, to: 1)
            let firstAfter = draft.preview.document.nodes.first(where: { $0.id == imgIO.id })!.attachments[0].name
            try expect(firstBefore != firstAfter, "reorderAttachments works even when connected to downstream IO")

            // 3. AI node receiving mixed Image + Text + Video + Audio resolves ALL slots & saves prompt cleanly
            let mixedAI = try draft.addNode(type: "ai", position: WorkflowPosition(x: 420, y: 520), label: "混合AI", aiMode: .video)
            _ = try draft.connect(source: imgIO.id, target: mixedAI.id)
            _ = try draft.connect(source: txtA.id, target: mixedAI.id)
            _ = try draft.connect(source: txtB.id, target: mixedAI.id)
            _ = try draft.connect(source: vidIO.id, target: mixedAI.id)
            _ = try draft.connect(source: audIO.id, target: mixedAI.id)

            let aiBundle = WorkflowUpstreamResolver.resolveUpstream(for: mixedAI.id, in: draft.preview.document, results: WorkflowResultsStore())
            try expectEqual(aiBundle.images.count, 2, "mixed Video AI resolves 2 images")
            try expectEqual(aiBundle.texts.count, 2, "mixed Video AI resolves 2 texts")
            try expectEqual(aiBundle.videos.count, 1, "mixed Video AI resolves 1 video")
            try expectEqual(aiBundle.audios.count, 1, "mixed Video AI resolves 1 audio")
            try expectEqual(aiBundle.texts[0].promptToken, "@text1", "text slot 1 token")
            try expectEqual(aiBundle.texts[1].promptToken, "@text2", "text slot 2 token")

            try draft.updatePrompt(mixedAI.id, text: "结合 @image1 和 @text1 以及 @video1 生成视频")
            let savedPrompt = draft.preview.document.nodes.first(where: { $0.id == mixedAI.id })?.data["prompt"]?.stringValue
            try expectEqual(savedPrompt, "结合 @image1 和 @text1 以及 @video1 生成视频", "mixed-input AI saves prompt cleanly")

            // 4. Per-modality drag reorder updates text slot order cleanly
            let reversedTextIds = aiBundle.texts.reversed().map(\.id)
            try draft.reorderIncomingSlots(for: mixedAI.id, kind: .text, orderedEdgeOrSlotIds: reversedTextIds)
            let reorderedBundle = WorkflowUpstreamResolver.resolveUpstream(for: mixedAI.id, in: draft.preview.document, results: WorkflowResultsStore())
            try expectEqual(reorderedBundle.texts[0].value, "第二段描述", "per-modality inputOrder reorders texts")

            // 5. Reverse wire drag from input port onto blank canvas creates upstream node -> target
            let rev = try draft.addNodeAndConnectToTarget(target: mixedAI.id, type: "io", position: WorkflowPosition(x: 0, y: 0), label: "反向接入IO")
            try expectEqual(rev.edge.source, rev.node.id, "reverse wire connects new node as source")
            try expectEqual(rev.edge.target, mixedAI.id, "reverse wire connects target node as destination")

            // 6. Drag media item out of IO card -> blank canvas (new IO node), AI node (upstream IO + wire), or other IO (transfer)
            let movedOut = try draft.moveAttachmentToNewIONode(from: imgIO.id, attachmentIndex: 1, at: WorkflowPosition(x: 800, y: 200))
            let imgIOAfterMove = draft.preview.document.nodes.first(where: { $0.id == imgIO.id })!
            try expectEqual(imgIOAfterMove.attachments.count, 1, "dragging image #2 out to blank canvas leaves 1 image in source IO")
            try expectEqual(movedOut.attachments.count, 1, "newly created IO node receives dragged image")
            draft.undo()
            try expectEqual(draft.preview.document.nodes.first(where: { $0.id == imgIO.id })?.attachments.count, 2, "undo restores moved-out image atomically")

            let otherImgIO = try draft.addNode(type: "io", position: WorkflowPosition(x: 820, y: 420), label: "目标IO", ioKind: .image)
            try draft.transferAttachment(from: imgIO.id, attachmentIndex: 0, to: otherImgIO.id)
            try expectEqual(draft.preview.document.nodes.first(where: { $0.id == imgIO.id })?.attachments.count, 1, "transfer removes from source IO")
            try expectEqual(draft.preview.document.nodes.first(where: { $0.id == otherImgIO.id })?.attachments.count, 1, "transfer appends to target IO")
            draft.undo()
            try expectEqual(draft.preview.document.nodes.first(where: { $0.id == imgIO.id })?.attachments.count, 2, "undo restores transferred attachment atomically")
        }

        print("\nStudioCoreChecks summary: \(passed) passed, \(failed) failed.")
        if failed > 0 {
            exit(1)
        }
    }
}
