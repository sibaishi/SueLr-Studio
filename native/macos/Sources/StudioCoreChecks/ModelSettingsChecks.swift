import Foundation
import StudioCore

// Never touch the developer's login keychain in CI.
private final class MemoryKeys: ProviderKeyStore, @unchecked Sendable {
    private let lock = NSLock()
    private var items: [String: Data] = [:]
    func read(_ reference: String) -> Data? { lock.withLock { items[reference] } }
    func add(_ data: Data, reference: String) { lock.withLock { items[reference] = data } }
    func remove(_ reference: String) { lock.withLock { items[reference] = nil } }
}

private func post(_ client: StudioAPIClient, _ path: String, _ payload: [String: JSONValue]) async throws -> Int {
    let request = try client.makeRequest(path: "/api/settings/" + path, method: "POST",
                                         body: JSONEncoder().encode(payload), contentType: "application/json")
    let (_, response) = try await URLSession.shared.data(for: request)
    return (response as? HTTPURLResponse)?.statusCode ?? 0
}

func checkModelSettings(node: URL, backend: URL) async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let layout = MacNativeStorageLayout(rootDirectory: root)
    defer { try? FileManager.default.removeItem(at: root) }
    let mock = Process()
    mock.executableURL = node
    mock.arguments = ["--input-type=module", "--eval", """
        import { createServer } from 'node:http';
        const server = createServer((req, res) => {
          const ok = (req.url === '/v1/models' && req.headers.authorization === 'Bearer native-test-only') ||
                     (req.url === '/v1/other' && req.headers['x-api-key'] === 'native-test-only') ||
                     (req.url === '/v1/custom' && req.headers['x-token'] === 'Token native-test-only');
          res.writeHead(ok ? 200 : 401, {'Content-Type':'application/json'});
          res.end(JSON.stringify(ok ? {data: ['demo-chat','demo-image','demo-video','tts-demo'].map(id => ({id}))}
                                    : {error:{message: req.headers.authorization}}));
        });
        server.listen(0, '127.0.0.1', () => console.log(server.address().port));
        """]
    let output = Pipe()
    mock.standardOutput = output
    try mock.run()
    defer { mock.terminate() }
    guard let port = Int(String(decoding: output.fileHandleForReading.availableData, as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)) else { throw CheckFailure(description: "mock port") }
    let engine = EngineProcess()
    defer { engine.stop() }
    func start() async throws -> StudioAPIClient {
        let conn = try await engine.startManaged(nodeExecutableURL: node, backendEntryURL: backend, storageLayout: layout)
        return StudioAPIClient(baseURL: conn.baseURL, sessionToken: conn.sessionToken)
    }

    let first = try await start()
    let keys = MemoryKeys()
    let service = ModelSettingsService(client: first, keys: keys)
    var catalog = try await service.load()
    let secret = "native-test-only"
    var config = ProviderConnection(name: "本地供应商", base: "http://127.0.0.1:\(port)/v1")
    do {
        _ = try await service.discover(config, key: "invalid-test-key")
        throw CheckFailure(description: "invalid key accepted")
    } catch let error as ModelSettingsError {
        try expect(!error.localizedDescription.contains("invalid-test-key"), "provider error reflected the key")
    }
    config.models = try await service.discover(config, key: secret)
    try expectEqual(Set(config.models.map(\.cat)), [.chat, .audio, .video, .image], "discovery categories")
    catalog = try await service.save(config, key: secret, in: catalog, makeActive: true)
    try expect(catalog.options.isEmpty, "discovery must not enable a model")
    guard let saved = catalog.runtime.configs.first(where: { $0.id == config.id }), let ref = saved.nativeKeyId else {
        throw CheckFailure(description: "missing connection or key reference")
    }
    try expectEqual(saved.models, config.models, "discovery list round-trip")
    config = saved
    config.base += "/different"
    do {
        _ = try await service.save(config, key: "", in: catalog, makeActive: true)
        throw CheckFailure(description: "rebound a key to a new address")
    } catch is ModelSettingsError {}
    config = saved
    try config.addModel("demo-image", kind: .image, manual: false)
    try config.addModel("自填模型", kind: .chat, manual: true)
    config.projectModels[1].enabled = false
    catalog = try await service.save(config, key: "", in: catalog, makeActive: true)
    try expectEqual(catalog.options.count, 1, "disabled project model")
    var other = ProviderConnection(name: "第二个供应商", base: config.base)
    other.providerConfig = ["authType": .string("api-key"), "modelsEndpoint": .string("/v1/other")]
    try expectEqual(try await service.discover(other, key: secret).count, 4, "X-API-Key")
    other.providerConfig = ["authType": .string("custom"), "modelsEndpoint": .string("/v1/custom"),
                            "customHeaderName": .string("X-Token"), "customPrefix": .string("Token ")]
    try expectEqual(try await service.discover(other, key: secret).count, 4, "custom header")
    try other.addModel("demo-image", kind: .image, manual: true)
    try other.addModel("extra", kind: .chat, manual: true)
    catalog = try await service.save(other, key: secret, in: catalog, makeActive: false)
    try expectEqual(catalog.runtime.activeConfigId, config.id, "default provider")
    let file = root.appendingPathComponent("input.json")
    let copy = root.appendingPathComponent("output.json")
    try Data("""
        {"id":"test","name":"模型测试","nodes":[{"id":"a","type":"ai","data":{"mode":"image","model":"old","_modeModels":{"chat":"keep"}}}],"edges":[]}
        """.utf8).write(to: file)
    var draft = WorkflowDraft(try WorkflowImport.read(file))
    let route = config.id + "::demo-image"
    let options = catalog.options(for: draft.preview.document.nodes[0])
    try expectEqual(Set(options.map(\.id)), [route, other.id + "::demo-image"], "provider-scoped image routes")
    try draft.selectModel(route, for: "a", catalog: catalog)
    draft.undo()
    try expect(!draft.isModified, "model change undo")
    draft.redo()
    try draft.writeCopy(to: copy)
    let data = try WorkflowImport.read(copy).preview.document.nodes[0].data
    try expectEqual(data["model"], .string(route), "saved route")
    try expectEqual(data["_modeModels"]?["chat"], .string("keep"), "preserve other modes")
    try expectEqual(data["_modeModels"]?["image"], .string(route), "remember image route")
    let settingsFile = layout.configDirectory.appendingPathComponent("settings.json")
    for url in [settingsFile, copy] {
        try expect(!String(decoding: try Data(contentsOf: url), as: UTF8.self).contains(secret), "plaintext key on disk")
    }
    engine.stop()
    let client = try await start()
    let body = ["configId": JSONValue.string(config.id)]
    try expect(try await post(client, "test-api", body) != 200, "engine leaked key across restarts")
    let missing = try await ModelSettingsService(client: client, keys: MemoryKeys()).load()
    try expect(missing.options.isEmpty && missing.warning != nil, "missing key must hide models and warn")
    let restored = ModelSettingsService(client: client, keys: keys)
    catalog = try await restored.load()
    try expectEqual(catalog.options.count, 3, "restore active models")
    let noAuth = StudioAPIClient(baseURL: client.baseURL, sessionToken: nil)
    try expectEqual(try await post(noAuth, "session-keys", ["credentials": .array([])]), 401, "session auth")
    let invalid: JSONValue = .object(["id": .string(config.id), "base": .string(config.base + "/changed"),
                                      "nativeKeyId": .string(ref), "apiKey": .string(secret)])
    try expectEqual(try await post(client, "session-keys", ["credentials": .array([invalid])]), 400, "wrong base")
    try expectEqual(try await post(client, "test-api", body), 200, "engine authenticated with restored key")
    var rebound = body
    rebound["baseUrl"] = .string(config.base + "/changed")
    try expectEqual(try await post(client, "test-api", rebound), 400, "retargeting cannot use stored key")

    let relocatedURL = root.deletingLastPathComponent().appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: relocatedURL) }
    _ = try NativeLibraryTransfer.copyNative(layout, to: relocatedURL)
    let relocatedLayout = try NativeLibraryTransfer.existingLayout(at: relocatedURL, active: layout)
    let relocatedEngine = EngineProcess()
    defer { relocatedEngine.stop() }
    let relocatedConnection = try await relocatedEngine.startManaged(nodeExecutableURL: node, backendEntryURL: backend,
                                                                     storageLayout: relocatedLayout)
    let relocatedClient = StudioAPIClient(baseURL: relocatedConnection.baseURL, sessionToken: relocatedConnection.sessionToken)
    let relocatedService = ModelSettingsService(client: relocatedClient, keys: keys)
    let relocatedCatalog = try await relocatedService.isolateRelocatedKeys(in: relocatedService.load())
    let relocatedKey = relocatedCatalog.runtime.configs.first { $0.id == config.id }?.nativeKeyId
    try expect(relocatedKey != nil && relocatedKey != ref, "copy gets its own credential references")
    try expectEqual(try await post(relocatedClient, "test-api", body), 200, "copy restores isolated credentials")
    _ = try await relocatedService.delete(config.id, in: relocatedCatalog)
    try expect(keys.read(ref) != nil, "deleting a connection from the copy preserves the original key")
    try expectEqual(try await post(client, "test-api", body), 200, "original connection remains usable")

    config.enabled = false
    catalog = try await restored.save(config, key: "", in: catalog, makeActive: false)
    try expect(!catalog.ready.contains(config.id) && keys.read(ref) != nil, "disable without deleting key")
    catalog = try await restored.delete(config.id, in: catalog)
    try expect(keys.read(ref) == nil, "remove key on delete")
    guard let last = catalog.runtime.configs.first(where: { $0.id == other.id }) else {
        throw CheckFailure(description: "lost the second provider")
    }
    catalog = try await restored.save(last, key: "rotated-test-only", in: catalog, makeActive: true)
    guard let changed = catalog.runtime.configs.first(where: { $0.id == last.id }),
          let oldRef = last.nativeKeyId, let newRef = changed.nativeKeyId else {
        throw CheckFailure(description: "missing key reference after rotation")
    }
    try expect(keys.read(oldRef) == nil && keys.read(newRef) != nil, "rotate keychain item")
    catalog = try await restored.save(changed, key: "", in: catalog, makeActive: true, removeKey: true)
    try expect(keys.read(newRef) == nil, "removed key still stored")
    try expect(catalog.options.isEmpty, "removing key must hide models")
}
