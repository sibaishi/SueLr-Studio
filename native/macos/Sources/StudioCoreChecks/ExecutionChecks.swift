import Foundation
import StudioCore

func checkExecutionPayloadAndSSEParsing() throws {
    let raw = """
    {"id":"wf_m15","name":"M1.5 执行测试","nodes":[
      {"id":"io_a","type":"io","data":{"label":"文案","ioKind":"text","text":"生成一只橘猫"}},
      {"id":"io_img","type":"io","data":{"label":"参考图","ioKind":"image","_fileIds":[1],"_fileKinds":["image"],"_fileNames":["cat.png"],"content":["/api/files/local-cat.png"]}},
      {"id":"ai_1","type":"ai","data":{"label":"AI生图","mode":"image","model":"conn1::img-pro","prompt":"参考 @image1","ratio":"16:9","n":2}},
      {"id":"io_out","type":"io","data":{"label":"输出"}},
      {"id":"io_unrelated","type":"io","data":{"label":"无关节点","text":"不应包含"}}
    ],"edges":[
      {"id":"e1","source":"io_a","target":"ai_1","sourceHandle":"result","targetHandle":"input"},
      {"id":"e2","source":"io_img","target":"ai_1","sourceHandle":"result","targetHandle":"input"},
      {"id":"e3","source":"ai_1","target":"io_out","sourceHandle":"result","targetHandle":"input"}
    ]}
    """
    let doc = try JSONDecoder().decode(WorkflowDocument.self, from: Data(raw.utf8))

    // 1. Single-node / run-to-node subgraph selection excludes unrelated & downstream nodes
    let (subNodes, subEdges) = ExecutionPayloadBuilder.selectSubgraph(document: doc, targetNodeId: "ai_1")
    try expectEqual(Set(subNodes.map(\.id)), Set(["io_a", "io_img", "ai_1"]), "run-to-node includes upstream only")
    try expectEqual(Set(subEdges.map(\.id)), Set(["e1", "e2"]), "run-to-node edges")
    var disabled = doc
    disabled.nodes[2].data["disabled"] = .bool(true)
    let passthrough = ExecutionPayloadBuilder.selectSubgraph(document: disabled, targetNodeId: "io_out")
    try expectEqual(Set(passthrough.nodes.map(\.id)), ["io_a", "io_img", "io_out"], "disabled AI is skipped")
    try expectEqual(Set(passthrough.edges.map(\.source)), ["io_a", "io_img"], "disabled AI passes primary inputs to downstream IO")
    try expect(passthrough.edges.allSatisfy { $0.target == "io_out" }, "passthrough keeps downstream target")
    let disabledPreview = WorkflowUpstreamResolver.resolveUpstream(for: "io_out", in: disabled, results: .init())
    try expectEqual(disabledPreview.images.map(\.value), ["/api/files/local-cat.png"], "preview follows disabled-node bypass")
    let staleModel = ExecutionPayloadBuilder.preflightValidate(document: doc, targetNodeId: "ai_1", catalog: ModelCatalog())
    try expect(staleModel.contains { $0.nodeId == "ai_1" }, "an empty catalog rejects the stale model")

    // 2. Payload builder remaps asset URLs and synthesizes _rawContent + _rawImageIds for standalone IO nodes
    let payload = ExecutionPayloadBuilder.buildPayload(
        document: doc,
        targetNodeId: "ai_1",
        urlMap: ["/api/files/local-cat.png": "/api/files/uploaded-cat-999.png"]
    )
    try expectEqual(payload["source"], .string("draft"), "draft source")
    let nodes = payload["nodes"]?.arrayValue ?? []
    let ioTextNode = nodes.first { $0["id"]?.stringValue == "io_a" }
    try expectEqual(ioTextNode?["data"]?["_rawContent"], .string("生成一只橘猫"), "standalone text IO _rawContent")
    let ioImgNode = nodes.first { $0["id"]?.stringValue == "io_img" }
    try expectEqual(ioImgNode?["data"]?["_rawContent"], .string("/api/files/uploaded-cat-999.png"), "remapped image IO _rawContent")
    try expectEqual(ioImgNode?["data"]?["_rawImageIds"], .array([.int(1)]), "standalone image IO _rawImageIds")

    // Verify Gemini / Nano Banana image models infer gemini-generate-content endpoint category
    try expectEqual(
        ProjectModel(modelId: "nano-banana-2.1", kind: .image, manual: false).endpointCategory,
        "gemini-generate-content",
        "nano-banana-2.1 infers gemini-generate-content"
    )
    try expectEqual(
        ProjectModel(modelId: "gemini-3.1-flash-image-preview", kind: .image, manual: false).endpointCategory,
        "gemini-generate-content",
        "gemini image preview infers gemini-generate-content"
    )
    try expectEqual(
        ProjectModel(modelId: "seedream-5.5", kind: .image, manual: false).endpointCategory,
        "image",
        "seedream infers standard image endpoint"
    )

    // 3. SSE event parsing covers runId, progress/stream chunks, outputs, failures, and cancellation
    var parser = SSEEventParser()
    let stream = """
    event: workflow_snapshot_built
    data: {"runId":"run_abc_123"}

    event: workflow_run_started
    data: {"totalSteps":3}

    event: workflow_node_started
    data: {"nodeId":"ai_1"}

    event: workflow_node_progress
    data: {"nodeId":"ai_1","message":"正在生成…","chunk":"你好","progress":0.5}

    event: workflow_node_completed
    data: {"nodeId":"ai_1","duration":1234,"outputs":{"result":["/api/outputs/images/out1.png","文字摘要"]}}

    event: workflow_run_completed
    data: {"successCount":3,"failCount":0,"totalDuration":1500}

    """ + "\n"
    let events = parser.feed(stream).compactMap(ExecutionPayloadBuilder.parseSSEEvent)
    try expectEqual(events.count, 6, "parsed 6 SSE events")
    try expectEqual(events[0], .runIdentified(runId: "run_abc_123"), "runId event")
    try expectEqual(events[3], .nodeProgress(nodeId: "ai_1", message: "正在生成…", streamChunk: "你好", progress: 0.5), "progress event")

    if case .nodeCompleted(let nid, let outputs, let dur) = events[4] {
        try expectEqual(nid, "ai_1", "completed nodeId")
        try expectEqual(dur, 1234, "duration")
        let items = ExecutionPayloadBuilder.extractOutputItems(from: outputs)
        try expectEqual(items.count, 2, "extracted 2 output items")
        try expectEqual(items[0].kind, .image, "first item image")
        try expectEqual(items[0].mediaURL, "/api/outputs/images/out1.png", "image URL")
        try expectEqual(items[1].kind, .text, "second item text")
        try expectEqual(items[1].textContent, "文字摘要", "text content")
    } else {
        throw CheckFailure(description: "expected nodeCompleted event")
    }

    // 4. Parameter summary captures model/mode/ratio/count
    let params = ExecutionPayloadBuilder.summarizeParameters(for: doc.nodes[2])
    try expectEqual(params["模式"], "图片", "param mode")
    try expectEqual(params["模型"], "conn1::img-pro", "param model")
    try expectEqual(params["比例"], "16:9", "param ratio")
    try expectEqual(params["数量"], "2", "param count")

    // 5. Preflight validation catches untyped AI node & missing model; DAG fingerprints invalidate downstream on upstream edit
    var preflightDraft = WorkflowDraft.blank(name: "预检与缓存测试")
    let ioNode = try preflightDraft.addNode(type: "io", position: WorkflowPosition(x: 0, y: 0), label: "文字源", ioKind: .text)
    let untypedAI = try preflightDraft.addNode(type: "ai", position: WorkflowPosition(x: 340, y: 0))
    _ = try preflightDraft.connect(source: ioNode.id, target: untypedAI.id)
    let warnings = ExecutionPayloadBuilder.preflightValidate(document: preflightDraft.preview.document, targetNodeId: nil, catalog: ModelCatalog())
    try expectEqual(warnings.count, 1, "untyped AI node flagged by preflight")
    let fpBefore = ExecutionPayloadBuilder.computeNodeFingerprints(document: preflightDraft.preview.document)
    try preflightDraft.updateIOText(ioNode.id, text: "修改了上游文本")
    let fpAfter = ExecutionPayloadBuilder.computeNodeFingerprints(document: preflightDraft.preview.document)
    try expect(fpBefore[ioNode.id] != fpAfter[ioNode.id], "upstream fingerprint changed")
    try expect(fpBefore[untypedAI.id] != fpAfter[untypedAI.id], "downstream fingerprint invalidated automatically")
    preflightDraft.applyGenerationParameters(["比例": "9:16", "数量": "3", "提示词": "复用的提示词"], to: untypedAI.id)
    try expectEqual(preflightDraft.preview.document.nodes.first(where: { $0.id == untypedAI.id })?.data["ratio"]?.stringValue, "9:16", "reused ratio applied")
    try expectEqual(preflightDraft.preview.document.nodes.first(where: { $0.id == untypedAI.id })?.data["n"]?.intValue, 3, "reused count applied")
}

func checkLiveEngineWorkflowExecutionAndCancel(node: URL, backend: URL) async throws {
    let tempRoot = FileManager.default.temporaryDirectory
        .appendingPathComponent("suelr-m15-exec-\(UUID().uuidString)", isDirectory: true)
    let layout = MacNativeStorageLayout(rootDirectory: tempRoot)
    defer { try? FileManager.default.removeItem(at: tempRoot) }

    let engine = EngineProcess()
    defer { engine.stop() }
    let conn = try await engine.startManaged(nodeExecutableURL: node, backendEntryURL: backend, storageLayout: layout)
    let client = StudioAPIClient(baseURL: conn.baseURL, sessionToken: conn.sessionToken)
    let execService = WorkflowExecutionService(client: client)

    // Build a simple IO -> IO workflow with an embedded PNG asset (executes locally with zero paid API calls!)
    var draft = WorkflowDraft.blank(name: "实测引擎执行")
    let ioIn = try draft.addNode(type: "io", position: WorkflowPosition(x: 40, y: 40), label: "输入图", ioKind: .image)
    let ioOut = try draft.addNode(type: "io", position: WorkflowPosition(x: 380, y: 40), label: "输出节点")
    _ = try draft.connect(source: ioIn.id, target: ioOut.id)

    let png = Data([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
        0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 96, 0, 0, 0, 2, 0, 1, 226, 33, 188, 51, 0, 0, 0, 0, 73, 69, 78, 68, 174,
        66, 96, 130,
    ])
    let imgInput = try ImportedMediaInput.fromData(png, fileName: "exec-test.png", preferredMimeType: "image/png")
    _ = try draft.addAttachments(to: ioIn.id, inputs: [imgInput])

    actor Collector {
        var events: [WorkflowExecutionEvent] = []
        func append(_ e: WorkflowExecutionEvent) { events.append(e) }
        func snapshot() -> [WorkflowExecutionEvent] { events }
    }
    let collector = Collector()
    let outcome = await execService.execute(draft: draft) { event in
        await collector.append(event)
    }

    try expectEqual(outcome.phase, .completed, "workflow execution completed: \(outcome.message ?? "")")
    try expect(outcome.runId != nil, "runId captured")
    try expect(!outcome.needsStatusVerification, "clean completion needs no verification")

    let recorded = await collector.snapshot()
    let completedIds = recorded.compactMap { event -> String? in
        if case .nodeCompleted(let id, _, _) = event { return id }
        return nil
    }
    try expect(completedIds.contains(ioIn.id) && completedIds.contains(ioOut.id), "both IO nodes completed")

    // Verify status endpoint confirms completed run
    if let runId = outcome.runId {
        let status = try await execService.fetchRunStatus(runId: runId)
        try expectEqual(status.status, "completed", "run status verified via API")
        try expectEqual(Set(status.nodeResults.map(\.nodeId)), Set([ioIn.id, ioOut.id]), "status can replay missed node results")
        try expect(status.nodeResults.contains { $0.nodeId == ioOut.id && !$0.outputs.isEmpty }, "status includes downstream output")
    }

    let library = try await client.listLibraryAssets(search: "exec-test", type: "image", category: "", favorites: false, page: 1)
    guard let asset = library["items"]?.arrayValue?.first,
          let assetId = asset["id"]?.stringValue, let assetURL = asset["url"]?.stringValue else {
        throw CheckFailure(description: "uploaded runtime image missing from the asset library")
    }
    let downloaded = try await client.fetchMediaData(relativeAPIPath: assetURL)
    try expectEqual(downloaded, png, "library selection can retrieve the original asset bytes")
    try await client.favoriteLibraryAsset(id: assetId, favorite: true)
    try await client.organizeLibraryAssets(ids: [assetId], patch: ["category": .string("测试"), "appendTags": .array([.string("参考")])])
    let organized = try await client.listLibraryAssets(search: "参考", type: "image", category: "测试", favorites: true, page: 1)
    try expectEqual(organized["items"]?.arrayValue?.first?["id"]?.stringValue, assetId, "category, tag and favorite filters round-trip")
}

private final class TrialMemoryKeys: ProviderKeyStore, @unchecked Sendable {
    private let lock = NSLock()
    private var items: [String: Data] = [:]
    func read(_ reference: String) -> Data? { lock.withLock { items[reference] } }
    func add(_ data: Data, reference: String) { lock.withLock { items[reference] = data } }
    func remove(_ reference: String) { lock.withLock { items[reference] = nil } }
}

func checkM1FullAcceptanceScenario(node: URL, backend: URL) async throws {
    let tempRoot = FileManager.default.temporaryDirectory
        .appendingPathComponent("suelr-m1-accept-\(UUID().uuidString)", isDirectory: true)
    let layout = MacNativeStorageLayout(rootDirectory: tempRoot)
    defer { try? FileManager.default.removeItem(at: tempRoot) }

    // Spawn mock AI provider supporting models, chat (normal + slow for cancel), and image generation
    let mock = Process()
    mock.executableURL = node
    mock.arguments = ["--input-type=module", "--eval", """
        import { createServer } from 'node:http';
        const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        let chatCalls = 0, studioCalls = 0;
        const server = createServer((req, res) => {
          let body = '';
          req.on('data', chunk => { body += chunk; });
          req.on('end', () => {
            if (req.url === '/v1/models') {
              res.writeHead(200, {'Content-Type':'application/json'});
              res.end(JSON.stringify({ data: [{ id: 'mock-image-pro' }, { id: 'mock-chat-slow' }] }));
              return;
            }
            if (req.url?.startsWith('/v1/images/')) {
              if (body.includes('name="image"') && body.includes('name="mask"') &&
                  ['Inpainting', 'Erase', 'Outpainting'].some(task => body.includes(task))) {
                studioCalls += 1;
              }
              res.writeHead(200, {'Content-Type':'application/json'});
              res.end(JSON.stringify({ data: [{ b64_json: pngB64 }] }));
              return;
            }
            if (req.url === '/v1/chat/completions') {
              chatCalls += 1;
              const timer = setTimeout(() => {
                if (!res.writableEnded) {
                  res.writeHead(200, {'Content-Type':'application/json'});
                  res.end(JSON.stringify({ choices: [{ message: { content: 'slow-reply' } }] }));
                }
              }, 8000);
              req.on('close', () => clearTimeout(timer));
              return;
            }
            if (req.url === '/_stats') {
              res.writeHead(200, {'Content-Type':'application/json'});
              res.end(JSON.stringify({ chatCalls, studioCalls }));
              return;
            }
            res.writeHead(404);
            res.end();
          });
        });
        server.listen(0, '127.0.0.1', () => console.log(server.address().port));
        """]
    let outPipe = Pipe()
    mock.standardOutput = outPipe
    try mock.run()
    defer { mock.terminate() }

    guard let port = Int(String(decoding: outPipe.fileHandleForReading.availableData, as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)) else {
        throw CheckFailure(description: "mock provider port")
    }

    let engine = EngineProcess()
    defer { engine.stop() }
    let conn = try await engine.startManaged(nodeExecutableURL: node, backendEntryURL: backend, storageLayout: layout)
    let client = StudioAPIClient(baseURL: conn.baseURL, sessionToken: conn.sessionToken)
    let settingsService = ModelSettingsService(client: client, keys: TrialMemoryKeys())
    let execService = WorkflowExecutionService(client: client)
    let projectStore = NativeProjectStore(layout: layout)

    // 1. Configure provider, discover models, explicitly enable mock-image-pro & mock-chat-slow
    var catalog = try await settingsService.load()
    var provider = ProviderConnection(name: "验收模拟供应商", base: "http://127.0.0.1:\(port)/v1")
    provider.models = try await settingsService.discover(provider, key: "accept-secret-key")
    try provider.addModel("mock-image-pro", kind: .image, manual: false)
    try provider.addModel("mock-chat-slow", kind: .chat, manual: false)
    try provider.addModel("seedream-5.5", kind: .image, manual: true)
    try provider.addModel("chat-image", kind: .image, manual: true)
    provider.projectModels[3].endpointCategory = "chat"
    catalog = try await settingsService.save(provider, key: "accept-secret-key", in: catalog, makeActive: true)

    // 2. Build dual-image workflow -> replace & reorder ref images -> edit prompt -> select model -> run!
    var draft = WorkflowDraft.blank(name: "M1 首个试用版验收")
    let ioRef = try draft.addNode(type: "io", position: WorkflowPosition(x: 40, y: 60), label: "双参考图", ioKind: .image)
    let aiImg = try draft.addNode(type: "ai", position: WorkflowPosition(x: 380, y: 60), label: "图像生成", aiMode: .image)
    let ioOut = try draft.addNode(type: "io", position: WorkflowPosition(x: 720, y: 60), label: "结果输出")
    _ = try draft.connect(source: ioRef.id, target: aiImg.id)
    _ = try draft.connect(source: aiImg.id, target: ioOut.id)

    let png1 = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!
    let png2 = Data([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
        0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 96, 0, 0, 0, 2, 0, 1, 226, 33, 188, 51, 0, 0, 0, 0, 73, 69, 78, 68, 174,
        66, 96, 130,
    ])
    _ = try draft.addAttachments(to: ioRef.id, inputs: [
        try ImportedMediaInput.fromData(png1, fileName: "ref1.png", preferredMimeType: "image/png"),
        try ImportedMediaInput.fromData(png2, fileName: "ref2.png", preferredMimeType: "image/png"),
    ])
    try draft.updatePrompt(aiImg.id, text: "结合 @image1 和 @image2 生成商业海报")
    try draft.reorderAttachments(ioRef.id, from: 0, to: 1)
    try expectEqual(
        draft.preview.document.nodes.first(where: { $0.id == aiImg.id })?.data["prompt"]?.stringValue,
        "结合 @image2 和 @image1 生成商业海报",
        "prompt refs updated after reorder"
    )
    _ = try draft.selectModel("\(provider.id)::mock-image-pro", for: aiImg.id, catalog: catalog)

    actor ResultCollector {
        var results = WorkflowResultsStore()
        var lastRunId: String?
        func record(_ event: WorkflowExecutionEvent, nodes: [WorkflowNode]) {
            switch event {
            case .runIdentified(let id): lastRunId = id
            case .nodeCompleted(let nodeId, let outputs, let dur):
                let items = ExecutionPayloadBuilder.extractOutputItems(from: outputs)
                if !items.isEmpty {
                    let node = nodes.first { $0.id == nodeId }
                    let params = node.map(ExecutionPayloadBuilder.summarizeParameters(for:)) ?? [:]
                    results.record(GenerationResultVersion(
                        runId: lastRunId ?? "run",
                        nodeId: nodeId,
                        nodeLabel: node?.label ?? nodeId,
                        durationMs: dur,
                        items: items,
                        parameters: params,
                        rawOutputs: outputs
                    ))
                }
            default: break
            }
        }
        func snapshot() -> WorkflowResultsStore { results }
    }

    let collector = ResultCollector()
    let nodesSnap = draft.preview.document.nodes
    let outcome = await execService.execute(draft: draft) { event in
        await collector.record(event, nodes: nodesSnap)
    }
    try expectEqual(outcome.phase, .completed, "M1 dual-ref AI generation completed: \(outcome.message ?? "")")

    let recordedResults = await collector.snapshot()
    let aiVersion = recordedResults.activeVersion(for: aiImg.id)
    try expect(aiVersion != nil, "AI node produced a generation result version")
    guard let outURL = aiVersion?.items.first?.mediaURL else {
        throw CheckFailure(description: "AI node result missing media URL")
    }
    let outBytes = try await client.fetchMediaData(relativeAPIPath: outURL)
    try expect(!outBytes.isEmpty, "generated output image downloaded")

    // 3. Save project, reopen project, verify artifact & parameters survive, export ZIP for Electron!
    let saved = try projectStore.saveProject(draft: draft, results: recordedResults, outputMediaByURL: [outURL: outBytes])
    let reopened = try projectStore.openManagedProject(id: saved.id)
    try expectEqual(reopened.outputMediaByURL[outURL], outBytes, "reopened project preserves generated image bytes")
    try expectEqual(reopened.results.activeVersion(for: aiImg.id)?.parameters["模型"], "\(provider.id)::mock-image-pro", "reopened params preserved")

    let electronZip = tempRoot.appendingPathComponent("roundtrip-to-electron.zip")
    try reopened.draft.writeCopy(to: electronZip)
    let checkedZip = try WorkflowImport.read(electronZip)
    try expectEqual(checkedZip.assets.count, 2, "Electron ZIP has both reference images")
    try expectEqual(checkedZip.preview.edgeCount, 2, "Electron ZIP preserves edges")

    try await checkStudioEdits(catalog: catalog, service: execService, directory: tempRoot)

    // 4. Mid-run cancellation check: slow chat node cancelled mid-flight, zero duplicate provider submissions!
    var slowDraft = WorkflowDraft.blank(name: "取消测试")
    let slowAI = try slowDraft.addNode(type: "ai", position: WorkflowPosition(x: 40, y: 40), label: "慢速对话", aiMode: .chat)
    _ = try slowDraft.selectModel("\(provider.id)::mock-chat-slow", for: slowAI.id, catalog: catalog)
    try slowDraft.updatePrompt(slowAI.id, text: "请等待取消")

    actor CancelCoordinator {
        var cancelled = false
        func triggerIfNeeded(runId: String, service: WorkflowExecutionService) async {
            guard !cancelled else { return }
            cancelled = true
            try? await Task.sleep(nanoseconds: 150_000_000)
            _ = try? await service.cancel(runId: runId)
        }
    }
    let cancelCoord = CancelCoordinator()
    let cancelOutcome = await execService.execute(draft: slowDraft) { event in
        if case .runIdentified(let runId) = event {
            Task { await cancelCoord.triggerIfNeeded(runId: runId, service: execService) }
        }
    }
    try expectEqual(cancelOutcome.phase, .cancelled, "slow run cancelled cleanly: \(cancelOutcome.message ?? "")")
    try expect(cancelOutcome.runId != nil, "cancelled runId preserved")

    // Verify provider only received 1 request (never auto-resent!)
    let (statsData, _) = try await URLSession.shared.data(from: URL(string: "http://127.0.0.1:\(port)/_stats")!)
    let stats = try JSONDecoder().decode(JSONValue.self, from: statsData)
    try expectEqual(stats["studioCalls"]?.intValue, 3, "provider received all three studio tasks with base and mask")
    try expectEqual(stats["chatCalls"]?.intValue, 1, "provider received at most 1 call (no auto-retry)")
}

private func checkStudioEdits(catalog: ModelCatalog, service: WorkflowExecutionService, directory: URL) async throws {
    let image = ImageStudioCodec.makeEmptyImage(width: 64, height: 48, fill: .init(r: 0, g: 1, b: 0))
    let doc = try ImageStudioDocument.fromImageData(ImageStudioCodec.encodePNG(image), layerName: "原图")
    doc.ensureMaskLayer()
    try doc.applyBrushStroke(points: [.init(x: 25, y: 15, radius: 8)], color: .init(r: 1, g: 0, b: 0), opacity: 1, isEraser: false)
    let painted = try doc.exportInpaintBaseAndMask()
    let expanded = try doc.exportOutpaintBaseAndMask(expand: .init(right: 16))
    var draft = WorkflowDraft.blank()
    try expectEqual(catalog.studioEditOptions.map(\.modelId), ["mock-image-pro"], "exclude paths without mask support")
    guard let route = catalog.studioEditOptions.first?.id else { throw CheckFailure(description: "missing studio model") }
    do {
        _ = try draft.addStudioEdit(task: .erase, basePNG: painted.basePNG, maskPNG: painted.maskPNG, prompt: "",
                                    ratio: nil, modelID: route, catalog: ModelCatalog(), sourceNodeID: nil, snapToGrid: false)
        throw CheckFailure(description: "accepted unavailable model")
    } catch is ModelSettingsError {}
    try expect(!draft.canUndo && draft.assetsByURL.isEmpty, "missing model must not leave partial studio nodes")
    var previousTarget: WorkflowNode?
    for task in WorkflowDraft.StudioEditTask.allCases {
        let base = task == .outpaint ? expanded.paddedPNG : painted.basePNG
        let mask = task == .outpaint ? expanded.maskPNG : painted.maskPNG
        let target = try draft.addStudioEdit(
            task: task, basePNG: base, maskPNG: mask, prompt: task == .inpaint ? "修复" : "", ratio: nil,
            modelID: route, catalog: catalog, sourceNodeID: nil, snapToGrid: false
        )
        let maskURL = target.data["mask"]?.stringValue ?? ""
        try expectEqual(target.data["imageTaskMode"]?.stringValue, task.rawValue, "studio task")
        if let previousTarget {
            try expect(target.position.y >= previousTarget.position.y + previousTarget.height, "studio branches do not overlap")
        }
        let count = draft.preview.nodeCount
        try expect(draft.preview.canExecuteSafely && draft.liveAssets().count == count, "studio assets resolved")
        draft.undo()
        try expect(draft.preview.nodeCount == count - 2 && draft.liveAssets().count == count - 2, "one undo removes whole studio branch")
        draft.redo()
        let archive = directory.appendingPathComponent("\(task.rawValue).zip")
        try draft.writeCopy(to: archive)
        let reopened = WorkflowDraft(try WorkflowImport.read(archive))
        try expect(reopened.preview.canExecuteSafely && reopened.assetsByURL[maskURL]?.data == mask, "reopened mask")
        let outcome = await service.execute(draft: reopened, targetNodeId: target.id) { _ in }
        try expectEqual(outcome.phase, .completed, "studio \(task.rawValue) execution: \(outcome.message ?? "")")
        previousTarget = target
    }
}
