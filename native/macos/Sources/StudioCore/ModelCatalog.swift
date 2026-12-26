import Foundation

public enum ModelSettingsError: LocalizedError {
    case message(String)
    public var errorDescription: String? {
        switch self { case .message(let message): message }
    }
}

public enum ModelKind: String, Codable, CaseIterable, Sendable {
    case chat, image, video, audio, midjourney
    public var title: String {
        switch self {
        case .chat: "对话"
        case .image: "图片"
        case .video: "视频"
        case .audio: "音频"
        case .midjourney: "Midjourney"
        }
    }
    public var category: String { self == .midjourney ? "image" : rawValue }
}

public struct DiscoveredModel: Codable, Identifiable, Sendable, Equatable {
    public let id: String
    public let cat: ModelKind
}

public struct ProjectModel: Codable, Identifiable, Sendable, Equatable {
    public let id: String
    public let modelId: String
    public var enabled: Bool
    public var type: String
    public var endpointMode: String
    public var endpointCategory: String
    public var customEndpoint: String
    public var nativeWebSearch: Bool?
    public let source: String
    public let createdAt: Int64
    public var updatedAt: Int64

    public var kind: ModelKind? { ModelKind(rawValue: type) }
    public var configured: Bool {
        enabled && kind != nil && (endpointMode == "custom" ? !customEndpoint.isEmpty : !endpointCategory.isEmpty)
    }

    public static func inferredEndpointCategory(modelId: String, kind: ModelKind) -> String {
        if kind == .image {
            let lower = modelId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if lower.range(of: #"nano[-_.\s]?banana"#, options: .regularExpression) != nil
                || lower.range(of: #"(?:^|[-_/])gemini.*image"#, options: .regularExpression) != nil {
                return "gemini-generate-content"
            }
        }
        return kind.category
    }

    public init(modelId: String, kind: ModelKind, manual: Bool) {
        self.modelId = modelId
        id = modelId
        enabled = true
        type = kind.rawValue
        endpointMode = "category"
        endpointCategory = Self.inferredEndpointCategory(modelId: modelId, kind: kind)
        customEndpoint = ""
        source = manual ? "manual" : "imported"
        createdAt = Int64(Date().timeIntervalSince1970 * 1000)
        updatedAt = createdAt
    }

    public mutating func changeKind(_ kind: ModelKind) {
        type = kind.rawValue
        endpointMode = "category"
        endpointCategory = Self.inferredEndpointCategory(modelId: modelId, kind: kind)
        customEndpoint = ""
        nativeWebSearch = nil
    }
}

public struct ProviderConnection: Codable, Identifiable, Sendable, Equatable {
    public let id: String
    public var name: String
    public var base: String
    public var enabled: Bool
    public var providerConfig: [String: JSONValue]
    public var models: [DiscoveredModel]
    public var projectModels: [ProjectModel]
    public internal(set) var nativeKeyId: String?

    public init(name: String = "新连接", base: String = "") {
        id = UUID().uuidString.lowercased()
        self.name = name
        self.base = base
        enabled = true
        providerConfig = ["authType": .string("bearer"), "modelsEndpoint": .string("/v1/models")]
        models = []
        projectModels = []
    }

    public var displayName: String {
        if id == "default" && name == "Default" { return "默认连接" }
        return name.isEmpty ? id : name
    }

    public mutating func addModel(_ value: String, kind: ModelKind, manual: Bool) throws {
        let modelId = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !modelId.isEmpty, modelId.utf16.count <= 200, !WorkflowInspector.isLocalAssetURL(modelId),
              modelId.rangeOfCharacter(from: .controlCharacters) == nil else {
            throw ModelSettingsError.message("请填写有效的模型 ID，最多 200 个字符。")
        }
        guard !projectModels.contains(where: { $0.modelId == modelId }) else {
            throw ModelSettingsError.message("这个模型已在项目中，可直接修改类别或启用状态。")
        }
        projectModels.append(ProjectModel(modelId: modelId, kind: kind, manual: manual))
    }

    public mutating func normalize() throws {
        name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        base = base.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.utf16.count <= 80 else { throw ModelSettingsError.message("请填写连接名称，最多 80 个字符。") }
        guard let url = URLComponents(string: base), ["https", "http"].contains(url.scheme?.lowercased()),
              url.host?.isEmpty == false, url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              base.utf16.count <= 2000, !base.contains("\\") else {
            throw ModelSettingsError.message("请填写完整的服务地址，地址中请勿包含密钥、账号或查询参数。")
        }
        if providerConfig["authType"]?.stringValue == "custom" {
            if providerConfig["customPrefix"] == nil { providerConfig["customPrefix"] = .string("") }
            guard let header = providerConfig["customHeaderName"]?.stringValue,
                  header.range(of: #"^[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil,
                  providerConfig["customPrefix"]?.stringValue?.rangeOfCharacter(from: .controlCharacters) == nil else {
                throw ModelSettingsError.message("请检查自定义认证请求头和前缀。")
            }
        }
        let paths = providerConfig.compactMap { $0.key.hasSuffix("Endpoint") ? $0.value.stringValue : nil }
            + projectModels.filter { $0.endpointMode == "custom" }.map(\.customEndpoint)
        for path in paths {
            guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\\"),
                  !path.contains("?"), !path.contains("#"), path.rangeOfCharacter(from: .whitespacesAndNewlines) == nil
            else { throw ModelSettingsError.message("接口路径应以单个 / 开头，且不能包含其他主机或查询参数。") }
        }
    }
}

public struct ModelOption: Identifiable, Equatable, Sendable {
    public let id: String
    public let connection: String
    public let modelId: String
    public let kind: ModelKind
    public let endpointLabel: String
    public var label: String { "\(modelId) · \(connection)" }
}

public struct ModelCatalog: Sendable, Equatable {
    public struct Runtime: Codable, Sendable, Equatable {
        public var configs: [ProviderConnection]
        public var activeConfigId: String
    }
    public var runtime: Runtime
    public internal(set) var ready = Set<String>()
    public internal(set) var warning: String?
    public init() { runtime = Runtime(configs: [], activeConfigId: "") }

    private static func endpointDisplayName(for model: ProjectModel) -> String {
        if model.endpointMode == "custom" {
            return model.customEndpoint.isEmpty ? "自定义路径" : model.customEndpoint
        }
        switch model.endpointCategory {
        case "gemini-generate-content": return "Gemini 原生接口"
        case "image": return "图片生成 (/v1/images/generations)"
        case "image-edit": return "图片编辑 (/v1/images/edits)"
        case "chat": return "对话 (/v1/chat/completions)"
        case "video": return "视频 (/v1/video/generations)"
        case "audio": return "音频 (/v1/audio/speech)"
        default: return model.endpointCategory
        }
    }

    public var options: [ModelOption] { availableOptions { _, _ in true } }

    private func availableOptions(matching include: (ProviderConnection, ProjectModel) -> Bool) -> [ModelOption] {
        runtime.configs.filter { $0.enabled && ready.contains($0.id) }.flatMap { config in
            config.projectModels.compactMap { model -> ModelOption? in
                guard let kind = model.kind, model.configured, include(config, model) else { return nil }
                return ModelOption(id: "\(config.id)::\(model.modelId)", connection: config.displayName,
                                   modelId: model.modelId, kind: kind,
                                   endpointLabel: Self.endpointDisplayName(for: model))
            }
        }
    }

    public var studioEditOptions: [ModelOption] {
        // Match the mask-carrying routes in backend platform/ai/image/provider-dispatch.ts.
        availableOptions { config, model in
            guard model.kind == .image else { return false }
            if model.endpointMode == "custom" {
                let path = model.customEndpoint.lowercased()
                if path.contains(":generatecontent") { return true }
                if path.contains("/chat/completions") { return false }
            } else {
                if model.endpointCategory == "gemini-generate-content" { return true }
                guard ["image", "image-edit"].contains(model.endpointCategory) else { return false }
            }
            return !ImageModelCapabilities.isSeedream55(model.modelId)
                && !config.base.lowercased().contains("ark.cn-beijing.volces.com/api/v3")
        }
    }

    public func options(for node: WorkflowNode) -> [ModelOption] {
        let mode = node.data["mode"]?.stringValue ?? "chat"
        guard let kind = ModelKind(rawValue: mode) else { return [] }
        return options.filter { $0.kind.category == kind.category }
    }
}
