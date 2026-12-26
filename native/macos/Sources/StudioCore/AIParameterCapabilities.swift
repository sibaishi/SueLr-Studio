import Foundation

public enum AIPrimaryMode: String, Codable, CaseIterable, Sendable {
    case chat
    case image
    case video
    case audio

    public var title: String {
        switch self {
        case .chat: "对话"
        case .image: "图片"
        case .video: "视频"
        case .audio: "音频"
        }
    }
}

public struct ImageModelCapabilities: Sendable, Equatable {
    public let resolutions: [String]
    public let isSeedream55: Bool
    public let maxReferenceImages: Int

    public static let ratios: [String] = ["auto", "1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3"]
    public static let formats: [String] = ["png", "jpeg", "webp"]
    public static let midjourneyModes: [String] = ["fast", "relax", "turbo"]
    public static let midjourneyRatios: [String] = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"]

    public static func normalizeModelId(_ modelId: String?) -> String {
        (modelId ?? "").lowercased().filter { !$0.isWhitespace }
    }

    public static func isSeedream55(_ modelId: String?) -> Bool {
        normalizeModelId(modelId).components(separatedBy: "::").last == "seedream-5.5"
    }

    public static func supports8k(_ modelId: String?) -> Bool {
        let id = normalizeModelId(modelId)
        return id.range(of: #"(?:^|[^a-z])nano[-_.]?banana[-_.]?3"#, options: .regularExpression) != nil
            || id.range(of: #"gemini[-_.]?nano[-_.]?banana[-_.]?3"#, options: .regularExpression) != nil
    }

    public static func resolve(for modelId: String?) -> ImageModelCapabilities {
        if isSeedream55(modelId) {
            return ImageModelCapabilities(resolutions: ["auto", "2k", "4k"], isSeedream55: true, maxReferenceImages: 10)
        }
        let base = ["auto", "512px", "1k", "2k", "4k"]
        return ImageModelCapabilities(
            resolutions: supports8k(modelId) ? base + ["8k"] : base,
            isSeedream55: false,
            maxReferenceImages: 9
        )
    }
}

public struct VideoModelCapabilities: Sendable, Equatable {
    public let durations: [Int]?
    public let durationMax: Int
    public let allowAutoDuration: Bool
    public let ratios: [String]
    public let resolutions: [String]
    public let firstLastFrame: Bool
    public let maxReferenceImages: Int
    public let maxReferenceVideos: Int
    public let watermark: Bool
    public let generateAudio: Bool

    public var durationValues: [Int] {
        if let durations { return durations }
        return Array(4...max(4, durationMax))
    }

    public func supportsDuration(_ duration: Int) -> Bool {
        if duration == -1 { return allowAutoDuration }
        return durationValues.contains(duration)
    }

    private static let arkRatios = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]
    private static let genericRatios = ["16:9", "9:16", "1:1", "4:3", "3:4"]

    private static func seedance(
        durationMax: Int = 15,
        resolutions: [String] = ["auto", "480p", "720p", "1080p", "4k"],
        maxReferenceImages: Int = 9,
        maxReferenceVideos: Int = 3
    ) -> VideoModelCapabilities {
        VideoModelCapabilities(
            durations: nil,
            durationMax: durationMax,
            allowAutoDuration: true,
            ratios: ["auto"] + arkRatios,
            resolutions: resolutions,
            firstLastFrame: true,
            maxReferenceImages: maxReferenceImages,
            maxReferenceVideos: maxReferenceVideos,
            watermark: true,
            generateAudio: true
        )
    }

    public static func resolve(for modelId: String?) -> VideoModelCapabilities {
        let id = ImageModelCapabilities.normalizeModelId(modelId)
        guard !id.isEmpty else { return generic }

        if id.contains("seedance") || id.contains("doubao-video") {
            if let match = id.range(of: #"seedance[\s._-]*([12])(?:[\s._-]+([05]))?"#, options: .regularExpression) {
                let slice = String(id[match])
                if slice.contains("1") {
                    let lite = id.contains("lite")
                    let proFast = id.contains("pro-fast") || id.contains("profast")
                    return VideoModelCapabilities(
                        durations: [5, 10],
                        durationMax: 10,
                        allowAutoDuration: false,
                        ratios: ["auto"] + arkRatios,
                        resolutions: lite ? ["auto", "480p", "720p"] : proFast ? ["auto", "720p"] : ["auto", "720p", "1080p"],
                        firstLastFrame: false,
                        maxReferenceImages: 1,
                        maxReferenceVideos: 0,
                        watermark: true,
                        generateAudio: false
                    )
                }
                if slice.hasSuffix("5") {
                    if id.contains("flash") {
                        return seedance(durationMax: 30, resolutions: ["auto", "480p", "720p"], maxReferenceImages: 10, maxReferenceVideos: 5)
                    }
                    return seedance(durationMax: 30, resolutions: ["auto", "480p", "720p", "1080p", "4k"], maxReferenceImages: 30, maxReferenceVideos: 10)
                }
                if id.contains("fast") || id.contains("mini") {
                    return seedance(resolutions: ["auto", "480p", "720p"])
                }
                return seedance()
            }
            return seedance()
        }

        if id.contains("kling") {
            let isNextGen = id.range(of: #"kling[-._]?(?:v?2[-._]?6|v?3|o1|omni)"#, options: .regularExpression) != nil
            return VideoModelCapabilities(
                durations: isNextGen ? nil : [5, 10],
                durationMax: isNextGen ? 15 : 10,
                allowAutoDuration: false,
                ratios: ["auto", "16:9", "9:16", "1:1"],
                resolutions: ["auto", "720p", "1080p"],
                firstLastFrame: true,
                maxReferenceImages: isNextGen ? 7 : 4,
                maxReferenceVideos: isNextGen ? 1 : 0,
                watermark: false,
                generateAudio: isNextGen
            )
        }

        if id.contains("happywan") || id.contains("wanx") || id.range(of: #"(?:^|[-_/])wan(?:x)?[-._]?2"#, options: .regularExpression) != nil {
            let isNewWan = id.range(of: #"happywan|wan(?:x)?[-._]?2[-._]?[56]"#, options: .regularExpression) != nil
            return VideoModelCapabilities(
                durations: isNewWan ? [5, 10, 15] : [5, 10],
                durationMax: isNewWan ? 15 : 10,
                allowAutoDuration: false,
                ratios: ["auto"] + genericRatios,
                resolutions: ["auto", "480p", "720p", "1080p"],
                firstLastFrame: true,
                maxReferenceImages: isNewWan ? 4 : 2,
                maxReferenceVideos: isNewWan ? 2 : 0,
                watermark: true,
                generateAudio: isNewWan
            )
        }

        if id.contains("sora") {
            return VideoModelCapabilities(
                durations: [4, 8, 12],
                durationMax: 12,
                allowAutoDuration: false,
                ratios: ["auto", "16:9", "9:16", "1:1"],
                resolutions: ["auto", "720p", "1080p"],
                firstLastFrame: false,
                maxReferenceImages: 1,
                maxReferenceVideos: 0,
                watermark: false,
                generateAudio: false
            )
        }

        if id.hasPrefix("veo") || id.range(of: #"(?:^|[-_/])veo(?:[-._]?\d|$)"#, options: .regularExpression) != nil {
            let isVeo3 = id.range(of: #"veo[-._]?3"#, options: .regularExpression) != nil
            return VideoModelCapabilities(
                durations: isVeo3 ? [4, 6, 8] : [5, 8],
                durationMax: 8,
                allowAutoDuration: false,
                ratios: ["auto", "16:9", "9:16"],
                resolutions: ["auto", "720p", "1080p"],
                firstLastFrame: true,
                maxReferenceImages: 3,
                maxReferenceVideos: 0,
                watermark: false,
                generateAudio: isVeo3
            )
        }

        if id.contains("vidu") {
            return VideoModelCapabilities(
                durations: [4, 5, 8],
                durationMax: 8,
                allowAutoDuration: false,
                ratios: ["auto", "16:9", "9:16", "1:1"],
                resolutions: ["auto", "720p", "1080p"],
                firstLastFrame: true,
                maxReferenceImages: 7,
                maxReferenceVideos: 0,
                watermark: false,
                generateAudio: true
            )
        }

        if id.contains("runway") || id.range(of: #"(?:^|[-_/])gen[-_]?[34]"#, options: .regularExpression) != nil {
            return VideoModelCapabilities(
                durations: [5, 10],
                durationMax: 10,
                allowAutoDuration: false,
                ratios: ["auto"] + arkRatios,
                resolutions: ["auto", "720p", "1080p"],
                firstLastFrame: true,
                maxReferenceImages: 3,
                maxReferenceVideos: 1,
                watermark: false,
                generateAudio: false
            )
        }

        if id.contains("hailuo") || id.contains("minimax") || id.range(of: #"(?:^|[-_/])(?:video|t2v|i2v|s2v)-01"#, options: .regularExpression) != nil {
            return VideoModelCapabilities(
                durations: [6, 10],
                durationMax: 10,
                allowAutoDuration: false,
                ratios: ["auto", "16:9", "9:16", "1:1"],
                resolutions: ["auto", "720p", "1080p"],
                firstLastFrame: true,
                maxReferenceImages: 2,
                maxReferenceVideos: 0,
                watermark: false,
                generateAudio: false
            )
        }

        if id.contains("luma") || id.contains("dream-machine") || id.contains("ray-2") || id.contains("ray2") {
            return VideoModelCapabilities(
                durations: [5, 9],
                durationMax: 9,
                allowAutoDuration: false,
                ratios: ["auto"] + arkRatios,
                resolutions: ["auto", "720p", "1080p"],
                firstLastFrame: true,
                maxReferenceImages: 2,
                maxReferenceVideos: 0,
                watermark: false,
                generateAudio: false
            )
        }

        return generic
    }

    public static let generic = VideoModelCapabilities(
        durations: nil,
        durationMax: 15,
        allowAutoDuration: false,
        ratios: ["auto"] + genericRatios,
        resolutions: [],
        firstLastFrame: false,
        maxReferenceImages: 4,
        maxReferenceVideos: 2,
        watermark: false,
        generateAudio: false
    )
}

public struct AIParameterIncompatibility: Sendable, Equatable, Identifiable {
    public var id: String { "\(key):\(currentValue)" }
    public let key: String
    public let currentValue: String
    public let message: String

    public init(key: String, currentValue: String, message: String) {
        self.key = key
        self.currentValue = currentValue
        self.message = message
    }
}

public enum AITextPreset: String, CaseIterable, Sendable {
    case chat
    case promptEngineer = "prompt-engineer"
    case storyboard
    case copywriter
    case reversePrompt = "reverse-prompt"
    case critic

    public var title: String {
        switch self {
        case .chat: "自由对话"
        case .promptEngineer: "提示词工程"
        case .storyboard: "一键分镜脚本"
        case .copywriter: "爆款文案改写"
        case .reversePrompt: "视觉反推"
        case .critic: "AI 审片评审"
        }
    }
}

extension WorkflowNode {
    public var aiRuntimeMode: String {
        data["mode"]?.stringValue ?? "chat"
    }

    /// Returns nil when an AI node was newly added without selecting a modality yet.
    public var explicitAIMode: AIPrimaryMode? {
        guard normalizedType == "ai" else { return nil }
        guard let raw = data["mode"]?.stringValue?.lowercased(), !raw.isEmpty else { return nil }
        if raw == "midjourney" { return .image }
        return AIPrimaryMode(rawValue: raw)
    }

    public var aiPrimaryMode: AIPrimaryMode {
        let mode = aiRuntimeMode
        if mode == "midjourney" { return .image }
        return AIPrimaryMode(rawValue: mode) ?? .chat
    }

    public var aiModelRoute: String {
        data["model"]?.stringValue ?? ""
    }

    public var imageCapabilities: ImageModelCapabilities {
        ImageModelCapabilities.resolve(for: aiModelRoute)
    }

    public var videoCapabilities: VideoModelCapabilities {
        VideoModelCapabilities.resolve(for: aiModelRoute)
    }

    public func incompatibleAIParameters() -> [AIParameterIncompatibility] {
        guard normalizedType == "ai" else { return [] }
        let mode = aiRuntimeMode
        var warnings: [AIParameterIncompatibility] = []

        if mode == "image" {
            let caps = imageCapabilities
            if let res = data["imageResolution"]?.stringValue, !res.isEmpty, !caps.resolutions.contains(res) {
                warnings.append(AIParameterIncompatibility(
                    key: "imageResolution",
                    currentValue: res,
                    message: "当前图片模型不支持输出档位「\(res)」（支持：\(caps.resolutions.joined(separator: " / "))）"
                ))
            }
            if let count = data["n"]?.intValue, (count < 1 || count > 8) {
                warnings.append(AIParameterIncompatibility(
                    key: "n",
                    currentValue: String(count),
                    message: "生成数量「\(count)」超出 1–8 张范围"
                ))
            }
        } else if mode == "video" {
            let caps = videoCapabilities
            if let duration = data["duration"]?.intValue, !caps.supportsDuration(duration) {
                let desc = duration == -1 ? "自动时长" : "\(duration) 秒"
                let supported = caps.durationValues.map { "\($0)s" }.joined(separator: "/")
                warnings.append(AIParameterIncompatibility(
                    key: "duration",
                    currentValue: String(duration),
                    message: "当前视频模型不支持时长「\(desc)」（支持：\(supported)\(caps.allowAutoDuration ? " / 自动" : "")）"
                ))
            }
            if let ratio = data["ratio"]?.stringValue, !ratio.isEmpty, !caps.ratios.contains(ratio) {
                warnings.append(AIParameterIncompatibility(
                    key: "ratio",
                    currentValue: ratio,
                    message: "当前视频模型不支持画面比例「\(ratio)」（支持：\(caps.ratios.joined(separator: " / "))）"
                ))
            }
            if let res = data["videoResolution"]?.stringValue, !res.isEmpty {
                if caps.resolutions.isEmpty {
                    warnings.append(AIParameterIncompatibility(
                        key: "videoResolution",
                        currentValue: res,
                        message: "当前视频模型不支持自定义分辨率「\(res)」"
                    ))
                } else if !caps.resolutions.contains(res) {
                    warnings.append(AIParameterIncompatibility(
                        key: "videoResolution",
                        currentValue: res,
                        message: "当前视频模型不支持视频分辨率「\(res)」（支持：\(caps.resolutions.joined(separator: " / "))）"
                    ))
                }
            }
            if data["firstLastFrame"]?.boolValue == true && !caps.firstLastFrame {
                warnings.append(AIParameterIncompatibility(
                    key: "firstLastFrame",
                    currentValue: "true",
                    message: "当前视频模型不支持首尾帧模式"
                ))
            }
            if data["watermark"] != nil && !caps.watermark {
                warnings.append(AIParameterIncompatibility(
                    key: "watermark",
                    currentValue: String(data["watermark"]?.boolValue ?? false),
                    message: "当前视频模型不支持水印开关"
                ))
            }
            if data["generateAudio"] != nil && !caps.generateAudio {
                warnings.append(AIParameterIncompatibility(
                    key: "generateAudio",
                    currentValue: String(data["generateAudio"]?.boolValue ?? false),
                    message: "当前视频模型不支持生成原生音频开关"
                ))
            }
        }

        return warnings
    }
}
