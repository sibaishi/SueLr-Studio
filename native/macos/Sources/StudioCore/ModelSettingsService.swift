import Foundation
import LocalAuthentication
import Security

public protocol ProviderKeyStore: Sendable {
    func read(_ reference: String) throws -> Data?
    func add(_ data: Data, reference: String) throws
    func remove(_ reference: String) throws
}

public struct KeychainProviderKeys: ProviderKeyStore {
    public init() {}

    private func query(_ reference: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: MacNativeStorageLayout.bundleIdentifier + ".providers",
         kSecAttrAccount as String: reference]
    }

    public func read(_ reference: String) throws -> Data? {
        var request = query(reference)
        request[kSecReturnData as String] = true
        let suppressUI = ProcessInfo.processInfo.environment["SUELR_NATIVE_DEV_NO_KEYCHAIN_UI"] == "1"
        if suppressUI {
            let context = LAContext()
            context.interactionNotAllowed = true
            request[kSecUseAuthenticationContext as String] = context
        }
        var result: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        if suppressUI && status == errSecInteractionNotAllowed { return nil }
        guard status == errSecSuccess, let data = result as? Data else {
            throw ModelSettingsError.message("无法读取钥匙串，请检查访问权限。")
        }
        return data
    }

    public func add(_ data: Data, reference: String) throws {
        var item = query(reference)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
            throw ModelSettingsError.message("无法写入钥匙串，设置未保存。")
        }
    }

    public func remove(_ reference: String) throws {
        let status = SecItemDelete(query(reference) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw ModelSettingsError.message("旧密钥未能移除，请检查钥匙串。")
        }
    }
}

private struct Credential: Codable, Sendable {
    let id: String
    let base: String
    let nativeKeyId: String
    let apiKey: String
}

private struct StudioResponse: Codable, Sendable {
    let runtime: ModelCatalog.Runtime
}

private struct Discovery: Decodable, Sendable {
    let models: [String]
    let categorized: [String: [String]]
}

private struct Envelope<Value: Decodable>: Decodable {
    struct Failure: Decodable { let code: String }
    let success: Bool
    let data: Value?
    let error: Failure?
}

extension StudioAPIClient {
    func settingsRequest<T: Decodable>(_ path: String, method: String = "GET", body: Data? = nil) async throws -> T {
        guard sessionToken?.isEmpty == false else { throw StudioAPIError.handshakeMismatch }
        var request = try makeRequest(path: "/api/settings/" + path, method: method, body: body, contentType: "application/json")
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = 24
        let (data, response) = try await session.data(for: request)
        let envelope = try JSONDecoder().decode(Envelope<T>.self, from: data)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              envelope.success, let result = envelope.data else {
            // Provider messages can echo request headers. Never display their raw contents.
            switch envelope.error?.code {
            case "SETTINGS_MODEL_LIST_AUTH_FAILED": throw ModelSettingsError.message("认证失败，请检查密钥和认证方式。")
            case "SETTINGS_MODEL_LIST_NOT_FOUND": throw ModelSettingsError.message("未找到模型列表接口，请检查地址或手动添加模型。")
            case "SETTINGS_MODEL_LIST_INVALID": throw ModelSettingsError.message("模型列表格式无效，可尝试手动添加。")
            case "SETTINGS_CONNECTION_TIMEOUT": throw ModelSettingsError.message("连接超时，请稍后重试。")
            case "SETTINGS_CONNECTION_UNREACHABLE": throw ModelSettingsError.message("无法连接供应商，请检查地址和网络。")
            case "UNAUTHORIZED": throw ModelSettingsError.message("本地引擎会话已失效，请重新连接。")
            default: throw ModelSettingsError.message("请求失败，请检查连接地址、接口路径和引擎状态。")
            }
        }
        return result
    }
}

/// Settings metadata uses the shared studio API. Only the authenticated child receives live keys.
public actor ModelSettingsService {
    private let client: StudioAPIClient
    private let keys: any ProviderKeyStore
    private let encoder = JSONEncoder()

    public init(client: StudioAPIClient, keys: any ProviderKeyStore = KeychainProviderKeys()) {
        self.client = client
        self.keys = keys
    }

    private func credential(_ config: ProviderConnection) throws -> Credential? {
        guard let ref = config.nativeKeyId, UUID(uuidString: ref) != nil,
              let data = try keys.read(ref) else { return nil }
        let value = try JSONDecoder().decode(Credential.self, from: data)
        guard value.nativeKeyId == ref, value.id == config.id, value.base == config.base else { return nil }
        return value
    }

    private func checkKey(_ input: String) throws -> String {
        let key = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty, key != "use-stored", key.utf16.count <= 4000,
              key.utf8.allSatisfy({ (32...126).contains($0) }) else {
            throw ModelSettingsError.message("请输入有效的 API 密钥。修改服务地址后需重新输入。")
        }
        return key
    }

    public func discover(_ connection: ProviderConnection, key: String) async throws -> [DiscoveredModel] {
        var config = connection
        try config.normalize()
        let supplied = key.isEmpty ? try credential(config)?.apiKey ?? "" : key
        let secret = try checkKey(supplied)
        let payload: [String: JSONValue] = [
            "configId": .string(config.id), "apiKey": .string(secret), "baseUrl": .string(config.base),
            "providerConfig": .object(config.providerConfig)
        ]
        let result: Discovery = try await client.settingsRequest("test-api", method: "POST", body: encoder.encode(payload))
        var categories: [String: ModelKind] = [:]
        for (type, ids) in result.categorized {
            for id in ids { categories[id] = ModelKind(rawValue: type) }
        }
        var seen = Set<String>()
        return result.models.compactMap { id in
            guard !id.isEmpty, id.utf16.count <= 200, id != secret,
                  (secret.count < 8 || !id.contains(secret)), seen.insert(id).inserted else { return nil }
            return DiscoveredModel(id: id, cat: categories[id] ?? .chat)
        }
    }

    private func restore(_ response: StudioResponse) async throws -> ModelCatalog {
        var catalog = ModelCatalog()
        catalog.runtime = response.runtime
        var credentials: [Credential] = []
        for var config in catalog.runtime.configs where config.enabled && config.nativeKeyId != nil {
            do {
                try config.normalize()
                guard let value = try credential(config) else { throw ModelSettingsError.message("密钥已丢失") }
                credentials.append(value)
            } catch {
                catalog.warning = "部分连接未能读取密钥，请检查钥匙串或重新输入密钥。"
            }
        }
        struct Restored: Decodable { let restored: Int }
        let result: Restored = try await client.settingsRequest("session-keys", method: "POST",
                                                                body: encoder.encode(["credentials": credentials]))
        guard result.restored == credentials.count else { throw StudioAPIError.handshakeMismatch }
        catalog.ready = Set(credentials.map(\.id))
        return catalog
    }

    public func load() async throws -> ModelCatalog {
        let settings: StudioResponse = try await client.settingsRequest("studio")
        return try await restore(settings)
    }

    /// Give a relocated profile its own keychain entries so replacing or deleting a key in
    /// the new library cannot invalidate the saved connection in the original library.
    public func isolateRelocatedKeys(in catalog: ModelCatalog) async throws -> ModelCatalog {
        var runtime = catalog.runtime
        var newReferences: [String] = []
        var missingKey = false
        var changed = false
        do {
            for index in runtime.configs.indices where runtime.configs[index].nativeKeyId != nil {
                var config = runtime.configs[index]
                try config.normalize()
                let source = try? credential(config)
                config.nativeKeyId = nil
                changed = true
                if let source {
                    let reference = UUID().uuidString
                    let copy = Credential(id: source.id, base: source.base, nativeKeyId: reference, apiKey: source.apiKey)
                    try keys.add(encoder.encode(copy), reference: reference)
                    newReferences.append(reference)
                    config.nativeKeyId = reference
                } else {
                    missingKey = true
                }
                runtime.configs[index] = config
            }
        } catch {
            for reference in newReferences { try? keys.remove(reference) }
            throw error
        }
        guard changed else { return catalog }
        let saved: StudioResponse
        do {
            saved = try await client.settingsRequest("studio", method: "PUT", body: encoder.encode(StudioResponse(runtime: runtime)))
        } catch {
            if let current: StudioResponse = try? await client.settingsRequest("studio") {
                let retained = Set(current.runtime.configs.compactMap(\.nativeKeyId))
                for reference in newReferences where !retained.contains(reference) { try? keys.remove(reference) }
            }
            throw error
        }
        var loaded = try await restore(saved)
        if missingKey { loaded.warning = "部分连接需要重新输入密钥。原库中的密钥仍保留。" }
        return loaded
    }

    public func save(_ connection: ProviderConnection, key: String, in catalog: ModelCatalog,
                     makeActive: Bool, removeKey: Bool = false) async throws -> ModelCatalog {
        var config = connection
        try config.normalize()
        var runtime = catalog.runtime
        let existing = runtime.configs.first { $0.id == config.id }
        if runtime.configs.contains(where: { $0.id != config.id && $0.displayName == config.displayName }) {
            throw ModelSettingsError.message("这个连接名称已被使用，请更换名称以便区分供应商。")
        }
        let oldRef = existing?.nativeKeyId
        if let existing {
            let oldModels = Dictionary(existing.projectModels.map { ($0.modelId, $0) }, uniquingKeysWith: { _, last in last })
            for index in config.projectModels.indices {
                let item = config.projectModels[index]
                if let original = oldModels[item.modelId], original != item {
                    config.projectModels[index].updatedAt = Int64(Date().timeIntervalSince1970 * 1000)
                }
            }
            if config.projectModels.isEmpty { config.providerConfig["modelOverrides"] = .object([:]) }
        }
        if removeKey { config.nativeKeyId = nil }
        if !key.isEmpty {
            let ref = UUID().uuidString
            let value = try Credential(id: config.id, base: config.base, nativeKeyId: ref, apiKey: checkKey(key))
            try keys.add(encoder.encode(value), reference: ref)
            config.nativeKeyId = ref
        } else if config.nativeKeyId != nil && existing?.base != config.base {
            throw ModelSettingsError.message("更改服务地址后，请输入新密钥或移除旧密钥。")
        }
        if let index = runtime.configs.firstIndex(where: { $0.id == config.id }) {
            runtime.configs[index] = config
        } else {
            runtime.configs.append(config)
        }
        if makeActive && config.enabled { runtime.activeConfigId = config.id }
        return try await persist(runtime, previous: oldRef, replacement: config.nativeKeyId)
    }

    public func delete(_ id: String, in catalog: ModelCatalog) async throws -> ModelCatalog {
        var runtime = catalog.runtime
        let previous = runtime.configs.first(where: { $0.id == id })?.nativeKeyId
        runtime.configs.removeAll { $0.id == id }
        return try await persist(runtime, previous: previous, replacement: nil)
    }

    private func persist(_ value: ModelCatalog.Runtime, previous: String?, replacement: String?) async throws -> ModelCatalog {
        var runtime = value
        if !runtime.configs.contains(where: { $0.enabled && $0.id == runtime.activeConfigId }) {
            runtime.activeConfigId = runtime.configs.first(where: \.enabled)?.id ?? runtime.configs.first?.id ?? ""
        }
        let saved: StudioResponse
        do {
            saved = try await client.settingsRequest("studio", method: "PUT", body: encoder.encode(StudioResponse(runtime: runtime)))
        } catch {
            // An interrupted response may follow a successful write. Check the live pointer before cleanup.
            if let replacement, replacement != previous,
               let current: StudioResponse = try? await client.settingsRequest("studio"),
               !current.runtime.configs.contains(where: { $0.nativeKeyId == replacement }) {
                try? keys.remove(replacement)
            }
            throw error
        }
        var result: ModelCatalog
        do { result = try await restore(saved) }
        catch {
            result = ModelCatalog()
            result.runtime = saved.runtime
            result.warning = "设置已保存，密钥尚未载入本地引擎。请重新加载设置。"
        }
        if let previous, previous != replacement, !result.runtime.configs.contains(where: { $0.nativeKeyId == previous }) {
            do { try keys.remove(previous) } catch { result.warning = error.localizedDescription }
        }
        return result
    }
}
