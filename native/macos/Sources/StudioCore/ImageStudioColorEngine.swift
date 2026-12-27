import CoreGraphics
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation

// MARK: - Color Grading Parameter Model (100% Parity with Electron colorGrading.ts)

public enum HSLBandKey: String, CaseIterable, Codable, Sendable, Identifiable {
    case red, orange, yellow, green, aqua, blue, purple, magenta

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .red: return "红"
        case .orange: return "橙"
        case .yellow: return "黄"
        case .green: return "绿"
        case .aqua: return "青"
        case .blue: return "蓝"
        case .purple: return "紫"
        case .magenta: return "洋红"
        }
    }

    public var centerHue: Double {
        switch self {
        case .red: return 0
        case .orange: return 30
        case .yellow: return 60
        case .green: return 120
        case .aqua: return 180
        case .blue: return 240
        case .purple: return 280
        case .magenta: return 320
        }
    }

    public var swatchHex: String {
        switch self {
        case .red: return "#ef4444"
        case .orange: return "#f97316"
        case .yellow: return "#eab308"
        case .green: return "#22c55e"
        case .aqua: return "#06b6d4"
        case .blue: return "#3b82f6"
        case .purple: return "#8b5cf6"
        case .magenta: return "#ec4899"
        }
    }
}

public struct HSLBandAdjustment: Codable, Equatable, Sendable {
    public var hue: Double // -100...100
    public var saturation: Double // -100...100
    public var lightness: Double // -100...100

    public static let zero = HSLBandAdjustment(hue: 0, saturation: 0, lightness: 0)

    public init(hue: Double = 0, saturation: Double = 0, lightness: Double = 0) {
        self.hue = hue
        self.saturation = saturation
        self.lightness = lightness
    }

    public var isIdentity: Bool {
        abs(hue) < 1e-4 && abs(saturation) < 1e-4 && abs(lightness) < 1e-4
    }
}

public struct CurveControlPoint: Codable, Equatable, Sendable, Identifiable {
    public var x: Double // 0...255
    public var y: Double // 0...255

    public var id: String { "\(Int(x.rounded()))_\(Int(y.rounded()))" }

    public init(x: Double, y: Double) {
        self.x = max(0, min(255, x))
        self.y = max(0, min(255, y))
    }
}

public enum CurveChannelKey: String, CaseIterable, Codable, Sendable, Identifiable {
    case rgb, r, g, b

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .rgb: return "RGB"
        case .r: return "红"
        case .g: return "绿"
        case .b: return "蓝"
        }
    }
}

public struct ColorCurvesParams: Codable, Equatable, Sendable {
    public var rgb: [CurveControlPoint]
    public var r: [CurveControlPoint]
    public var g: [CurveControlPoint]
    public var b: [CurveControlPoint]

    public static let identityPoints: [CurveControlPoint] = [
        CurveControlPoint(x: 0, y: 0),
        CurveControlPoint(x: 255, y: 255),
    ]

    public static let identity = ColorCurvesParams(
        rgb: identityPoints,
        r: identityPoints,
        g: identityPoints,
        b: identityPoints
    )

    public subscript(channel: CurveChannelKey) -> [CurveControlPoint] {
        get {
            switch channel {
            case .rgb: return rgb
            case .r: return r
            case .g: return g
            case .b: return b
            }
        }
        set {
            let sorted = newValue.sorted(by: { $0.x < $1.x })
            switch channel {
            case .rgb: rgb = sorted
            case .r: r = sorted
            case .g: g = sorted
            case .b: b = sorted
            }
        }
    }

    public static func isIdentityChannel(_ pts: [CurveControlPoint]) -> Bool {
        guard pts.count == 2 else {
            return pts.allSatisfy { abs($0.x - $0.y) < 0.25 }
        }
        return abs(pts[0].x) < 0.25 && abs(pts[0].y) < 0.25 && abs(pts[1].x - 255) < 0.25 && abs(pts[1].y - 255) < 0.25
    }

    public var isIdentity: Bool {
        Self.isIdentityChannel(rgb) && Self.isIdentityChannel(r) && Self.isIdentityChannel(g) && Self.isIdentityChannel(b)
    }
}

public struct WheelGrade: Codable, Equatable, Sendable {
    public var hue: Double // 0...360
    public var saturation: Double // 0...100
    public var luminance: Double // -50...50

    public static let zero = WheelGrade(hue: 0, saturation: 0, luminance: 0)

    public init(hue: Double = 0, saturation: Double = 0, luminance: Double = 0) {
        self.hue = hue.truncatingRemainder(dividingBy: 360)
        if self.hue < 0 { self.hue += 360 }
        self.saturation = max(0, min(100, saturation))
        self.luminance = max(-50, min(50, luminance))
    }

    public var isIdentity: Bool {
        abs(saturation) < 1e-4 && abs(luminance) < 1e-4
    }
}

public struct ColorWheelsParams: Codable, Equatable, Sendable {
    public var shadows: WheelGrade
    public var midtones: WheelGrade
    public var highlights: WheelGrade

    public static let identity = ColorWheelsParams(shadows: .zero, midtones: .zero, highlights: .zero)

    public var isIdentity: Bool {
        shadows.isIdentity && midtones.isIdentity && highlights.isIdentity
    }
}

public struct ImageStudioColorGradingParams: Codable, Equatable, Sendable {
    public var exposure: Double = 0 // -100...100
    public var contrast: Double = 0 // -100...100
    public var highlights: Double = 0 // -100...100
    public var shadows: Double = 0 // -100...100
    public var whites: Double = 0 // -100...100
    public var blacks: Double = 0 // -100...100
    public var temperature: Double = 0 // -100...100
    public var tint: Double = 0 // -100...100
    public var saturation: Double = 0 // -100...100
    public var vibrance: Double = 0 // -100...100

    public var levelsBlack: Double = 0 // 0...250
    public var levelsGamma: Double = 1.0 // 0.2...3.0
    public var levelsWhite: Double = 255 // 5...255

    public var curves: ColorCurvesParams = .identity
    public var wheels: ColorWheelsParams = .identity
    public var hsl: [HSLBandKey: HSLBandAdjustment] = Dictionary(uniqueKeysWithValues: HSLBandKey.allCases.map { ($0, .zero) })

    public var clarity: Double = 0 // -100...100
    public var dehaze: Double = 0 // -100...100
    public var sharpen: Double = 0 // 0...100
    public var vignetteAmount: Double = 0 // -100...100 (negative darkens corners)
    public var vignetteFeather: Double = 55 // 0...100
    public var grainAmount: Double = 0 // 0...100
    public var grainSize: Double = 35 // 10...100
    public var bloomAmount: Double = 0 // 0...100
    public var blurAmount: Double = 0 // 0...100
    public var dofBlur: Double = 0 // 0...100
    public var dofFocusY: Double = 50 // 0...100
    public var invert: Bool = false

    public static let `default` = ImageStudioColorGradingParams()

    public init() {}

    public func hslAdjustment(for band: HSLBandKey) -> HSLBandAdjustment {
        hsl[band] ?? .zero
    }

    public mutating func setHSL(_ adj: HSLBandAdjustment, for band: HSLBandKey) {
        hsl[band] = adj
    }

    public var hasHSLAdjustments: Bool {
        HSLBandKey.allCases.contains { !hslAdjustment(for: $0).isIdentity }
    }

    public var isIdentity: Bool {
        abs(exposure) < 1e-4 && abs(contrast) < 1e-4 && abs(highlights) < 1e-4 && abs(shadows) < 1e-4
            && abs(whites) < 1e-4 && abs(blacks) < 1e-4 && abs(temperature) < 1e-4 && abs(tint) < 1e-4
            && abs(saturation) < 1e-4 && abs(vibrance) < 1e-4
            && abs(levelsBlack) < 1e-4 && abs(levelsGamma - 1.0) < 1e-4 && abs(levelsWhite - 255) < 1e-4
            && curves.isIdentity && wheels.isIdentity && !hasHSLAdjustments
            && abs(clarity) < 1e-4 && abs(dehaze) < 1e-4 && abs(sharpen) < 1e-4
            && abs(vignetteAmount) < 1e-4 && abs(grainAmount) < 1e-4 && abs(bloomAmount) < 1e-4
            && abs(blurAmount) < 1e-4 && abs(dofBlur) < 1e-4 && !invert
    }
}

public struct ImageStudioColorPreset: Codable, Equatable, Sendable, Identifiable {
    public let id: String
    public var name: String
    public var params: ImageStudioColorGradingParams
    public var isBuiltIn: Bool

    public init(id: String = UUID().uuidString, name: String, params: ImageStudioColorGradingParams, isBuiltIn: Bool = false) {
        self.id = id
        self.name = name
        self.params = params
        self.isBuiltIn = isBuiltIn
    }
}

public enum CurvePresetCatalog {
    public static let presets: [(id: String, name: String, points: [CurveControlPoint])] = [
        ("linear", "线性", [CurveControlPoint(x: 0, y: 0), CurveControlPoint(x: 255, y: 255)]),
        ("s-contrast", "S型反差", [
            CurveControlPoint(x: 0, y: 0),
            CurveControlPoint(x: 64, y: 48),
            CurveControlPoint(x: 128, y: 128),
            CurveControlPoint(x: 192, y: 208),
            CurveControlPoint(x: 255, y: 255),
        ]),
        ("film-fade", "胶片褪黑", [
            CurveControlPoint(x: 0, y: 24),
            CurveControlPoint(x: 64, y: 66),
            CurveControlPoint(x: 140, y: 142),
            CurveControlPoint(x: 255, y: 242),
        ]),
        ("soft-air", "空气柔光", [
            CurveControlPoint(x: 0, y: 14),
            CurveControlPoint(x: 80, y: 92),
            CurveControlPoint(x: 175, y: 186),
            CurveControlPoint(x: 255, y: 250),
        ]),
    ]
}

public enum BuiltInColorPresets {
    public static let all: [ImageStudioColorPreset] = {
        func preset(_ id: String, _ name: String, _ configure: (inout ImageStudioColorGradingParams) -> Void) -> ImageStudioColorPreset {
            var p = ImageStudioColorGradingParams()
            configure(&p)
            return ImageStudioColorPreset(id: id, name: name, params: p, isBuiltIn: true)
        }

        return [
            preset("original", "原片") { _ in },
            preset("cinema-teal", "电影冷青") { p in
                p.contrast = 18; p.highlights = -14; p.shadows = 10; p.blacks = -8
                p.temperature = -16; p.tint = -6; p.vibrance = 14
                p.curves.rgb = [
                    CurveControlPoint(x: 0, y: 10), CurveControlPoint(x: 64, y: 56),
                    CurveControlPoint(x: 128, y: 126), CurveControlPoint(x: 192, y: 198), CurveControlPoint(x: 255, y: 248),
                ]
                p.wheels.shadows = WheelGrade(hue: 200, saturation: 18, luminance: -2)
                p.wheels.highlights = WheelGrade(hue: 34, saturation: 14, luminance: 2)
                p.setHSL(HSLBandAdjustment(hue: -4, saturation: 18, lightness: 4), for: .orange)
                p.setHSL(HSLBandAdjustment(hue: -8, saturation: 24, lightness: -6), for: .aqua)
                p.setHSL(HSLBandAdjustment(hue: -14, saturation: 20, lightness: -10), for: .blue)
            },
            preset("film-warm", "胶片暖调") { p in
                p.exposure = 6; p.contrast = 8; p.highlights = -18; p.shadows = 14; p.blacks = 8
                p.temperature = 22; p.tint = 6; p.saturation = -6; p.vibrance = 12
                p.grainAmount = 14; p.bloomAmount = 12
                p.curves.rgb = [
                    CurveControlPoint(x: 0, y: 18), CurveControlPoint(x: 64, y: 66),
                    CurveControlPoint(x: 128, y: 130), CurveControlPoint(x: 192, y: 192), CurveControlPoint(x: 255, y: 244),
                ]
                p.setHSL(HSLBandAdjustment(hue: 6, saturation: 10, lightness: 0), for: .red)
                p.setHSL(HSLBandAdjustment(hue: -6, saturation: 12, lightness: 4), for: .yellow)
                p.setHSL(HSLBandAdjustment(hue: -8, saturation: -18, lightness: 6), for: .blue)
            },
            preset("fuji-clear", "富士清透") { p in
                p.exposure = 8; p.contrast = 10; p.highlights = -10; p.shadows = 16; p.whites = 8
                p.temperature = -6; p.tint = -4; p.vibrance = 18; p.clarity = 8
                p.setHSL(HSLBandAdjustment(hue: 10, saturation: 16, lightness: 4), for: .green)
                p.setHSL(HSLBandAdjustment(hue: -4, saturation: 14, lightness: 6), for: .aqua)
                p.setHSL(HSLBandAdjustment(hue: -6, saturation: 12, lightness: 4), for: .blue)
            },
            preset("bw-contrast", "黑白高反差") { p in
                p.contrast = 36; p.highlights = 12; p.shadows = -16; p.whites = 18; p.blacks = -18
                p.saturation = -100; p.clarity = 22
            },
            preset("cyber-neon", "赛博霓虹") { p in
                p.contrast = 26; p.highlights = 10; p.shadows = 8; p.blacks = -12
                p.temperature = -18; p.tint = 20; p.saturation = 14; p.vibrance = 28; p.bloomAmount = 24
                p.setHSL(HSLBandAdjustment(hue: -6, saturation: 34, lightness: 8), for: .aqua)
                p.setHSL(HSLBandAdjustment(hue: 8, saturation: 28, lightness: -4), for: .blue)
                p.setHSL(HSLBandAdjustment(hue: 10, saturation: 32, lightness: 6), for: .purple)
                p.setHSL(HSLBandAdjustment(hue: -8, saturation: 36, lightness: 8), for: .magenta)
            },
            preset("japanese-soft", "日系柔和") { p in
                p.exposure = 12; p.contrast = -14; p.highlights = -20; p.shadows = 24; p.blacks = 14
                p.temperature = -8; p.tint = -4; p.saturation = -14; p.vibrance = 10; p.bloomAmount = 16
                p.setHSL(HSLBandAdjustment(hue: 8, saturation: -14, lightness: 8), for: .green)
                p.setHSL(HSLBandAdjustment(hue: -10, saturation: -10, lightness: 10), for: .blue)
            },
            preset("vintage-kodak", "复古柯达") { p in
                p.exposure = 4; p.contrast = 14; p.highlights = -16; p.shadows = 10; p.blacks = 10
                p.temperature = 18; p.tint = 8; p.saturation = 6; p.grainAmount = 20; p.vignetteAmount = -18
                p.setHSL(HSLBandAdjustment(hue: 8, saturation: 18, lightness: -2), for: .red)
                p.setHSL(HSLBandAdjustment(hue: 4, saturation: 14, lightness: 2), for: .orange)
                p.setHSL(HSLBandAdjustment(hue: -10, saturation: 18, lightness: 0), for: .yellow)
                p.setHSL(HSLBandAdjustment(hue: -14, saturation: -12, lightness: -6), for: .green)
                p.setHSL(HSLBandAdjustment(hue: -12, saturation: -20, lightness: 4), for: .blue)
            },
        ]
    }()
}

// MARK: - 3D .cube LUT Parser & GPU Core Image Data Builder

public enum CubeLutError: Error, LocalizedError {
    case emptyFile
    case unsupported1DLut
    case missingSize
    case invalidSize(String)
    case invalidLine(Int, String)
    case invalidDomain
    case entryCountMismatch(expected: Int, actual: Int)

    public var errorDescription: String? {
        switch self {
        case .emptyFile: return ".cube LUT 文件内容为空"
        case .unsupported1DLut: return "暂不支持 1D LUT，请导入标准 3D .cube LUT 文件"
        case .missingSize: return ".cube 文件缺少有效的 LUT_3D_SIZE 声明"
        case .invalidSize(let raw): return ".cube LUT 尺寸无效：\(raw)（仅支持 2 至 65 的 3D LUT）"
        case .invalidLine(let ln, let msg): return ".cube LUT 第 \(ln) 行格式无效：\(msg)"
        case .invalidDomain: return ".cube LUT 的 DOMAIN_MIN / DOMAIN_MAX 范围无效"
        case .entryCountMismatch(let exp, let act): return ".cube LUT 数据条目数量不匹配：预期 \(exp) 组，实际 \(act) 组"
        }
    }
}

public struct CubeLutData: Codable, Sendable, Equatable {
    public let name: String
    public let size: Int
    public let domainMin: [Float] // 3 elements
    public let domainMax: [Float] // 3 elements
    public let table: [Float] // size^3 * 3, R varies fastest per Adobe spec

    public init(name: String, size: Int, domainMin: [Float], domainMax: [Float], table: [Float]) {
        self.name = name
        self.size = size
        self.domainMin = domainMin
        self.domainMax = domainMax
        self.table = table
    }

    /// Builds Core Image `CIColorCubeWithColorSpace` RGBA Float32 cube Data (R fastest, G middle, B slowest).
    public func makeCIColorCubeData() -> Data {
        let count = size * size * size
        var rgba = [Float](repeating: 1.0, count: count * 4)
        for i in 0..<count {
            let src = i * 3
            let dst = i * 4
            rgba[dst] = max(0, min(1, table[src]))
            rgba[dst + 1] = max(0, min(1, table[src + 1]))
            rgba[dst + 2] = max(0, min(1, table[src + 2]))
            rgba[dst + 3] = 1.0
        }
        return rgba.withUnsafeBufferPointer { Data(buffer: $0) }
    }
}

public struct CubeLutState: Codable, Sendable, Equatable {
    public let lut: CubeLutData
    public var strength: Double // 0...1

    public init(lut: CubeLutData, strength: Double = 1.0) {
        self.lut = lut
        self.strength = max(0, min(1, strength))
    }
}

public enum CubeLutParser {
    public static func parse(_ text: String, fallbackName: String = "未命名 LUT") throws -> CubeLutData {
        let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { throw CubeLutError.emptyFile }

        let strippedBOM = text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
        let lines = strippedBOM.components(separatedBy: .newlines)

        var title = fallbackName.replacingOccurrences(of: ".cube", with: "", options: .caseInsensitive)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if title.isEmpty { title = "未命名 LUT" }
        var size = 0
        var has1D = false
        var domainMin: [Float] = [0, 0, 0]
        var domainMax: [Float] = [1, 1, 1]
        var values: [Float] = []

        func parseTriplet(_ tokens: [Substring], lineNumber: Int) throws -> [Float] {
            guard tokens.count >= 3,
                  let r = Float(tokens[0]), let g = Float(tokens[1]), let b = Float(tokens[2]),
                  r.isFinite, g.isFinite, b.isFinite else {
                throw CubeLutError.invalidLine(lineNumber, "需要 3 个有效数值")
            }
            return [r, g, b]
        }

        for (index, rawLine) in lines.enumerated() {
            let noComment = rawLine.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
            let line = noComment.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            let lineNumber = index + 1
            let upper = line.uppercased()

            if upper.hasPrefix("TITLE") {
                let rest = line.dropFirst(5).trimmingCharacters(in: .whitespacesAndNewlines)
                let unquoted = rest.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
                if !unquoted.isEmpty { title = unquoted }
                continue
            }
            if upper.hasPrefix("LUT_1D_SIZE") {
                has1D = true
                continue
            }
            if upper.hasPrefix("LUT_3D_SIZE") {
                let parts = line.split(whereSeparator: \.isWhitespace)
                guard parts.count >= 2, let parsed = Int(parts[1]), (2...65).contains(parsed) else {
                    throw CubeLutError.invalidSize(parts.count >= 2 ? String(parts[1]) : "未知")
                }
                size = parsed
                values.reserveCapacity(size * size * size * 3)
                continue
            }
            if upper.hasPrefix("DOMAIN_MIN") {
                let parts = Array(line.split(whereSeparator: \.isWhitespace).dropFirst())
                domainMin = try parseTriplet(parts, lineNumber: lineNumber)
                continue
            }
            if upper.hasPrefix("DOMAIN_MAX") {
                let parts = Array(line.split(whereSeparator: \.isWhitespace).dropFirst())
                domainMax = try parseTriplet(parts, lineNumber: lineNumber)
                continue
            }
            if upper.hasPrefix("LUT_3D_INPUT_RANGE") || upper.hasPrefix("LUT_1D_INPUT_RANGE") {
                continue
            }

            let parts = line.split(whereSeparator: \.isWhitespace)
            guard parts.count == 3 else {
                throw CubeLutError.invalidLine(lineNumber, String(line.prefix(40)))
            }
            let rgb = try parseTriplet(parts, lineNumber: lineNumber)
            values.append(contentsOf: rgb)
        }

        if size == 0 {
            if has1D { throw CubeLutError.unsupported1DLut }
            throw CubeLutError.missingSize
        }
        for c in 0..<3 {
            if domainMax[c] <= domainMin[c] { throw CubeLutError.invalidDomain }
        }
        let expected = size * size * size
        if values.count != expected * 3 {
            throw CubeLutError.entryCountMismatch(expected: expected, actual: values.count / 3)
        }
        return CubeLutData(name: title, size: size, domainMin: domainMin, domainMax: domainMax, table: values)
    }
}

// MARK: - Reference Color Transfer (Reinhard Lab Statistical Transfer)

public struct ColorTransferStats: Codable, Equatable, Sendable {
    public let meanL: Double
    public let stdL: Double
    public let meanA: Double
    public let stdA: Double
    public let meanB: Double
    public let stdB: Double
    public let pixelCount: Int
}

public struct ReferenceColorTransfer: Codable, Equatable, Sendable {
    public let name: String
    public let stats: ColorTransferStats
    public var strength: Double // 0...1

    public init(name: String, stats: ColorTransferStats, strength: Double = 0.75) {
        self.name = name
        self.stats = stats
        self.strength = max(0, min(1, strength))
    }
}

// MARK: - Histogram & Clipping Telemetry

public struct ImageHistogramData: Equatable, Sendable {
    public let bins: Int
    public let r: [Double] // normalized 0...1
    public let g: [Double]
    public let b: [Double]
    public let luma: [Double]
    public let clippedHighRatio: Double
    public let clippedLowRatio: Double

    public static let empty = ImageHistogramData(
        bins: 64,
        r: Array(repeating: 0, count: 64),
        g: Array(repeating: 0, count: 64),
        b: Array(repeating: 0, count: 64),
        luma: Array(repeating: 0, count: 64),
        clippedHighRatio: 0,
        clippedLowRatio: 0
    )
}

// MARK: - Color Grading Preset Persistence (SueLr-Studio-Mac/config/color-presets.json)

public enum ColorPresetStore {
    public static func fileURL(layout: MacNativeStorageLayout = .defaultLayout()) -> URL {
        layout.configDirectory.appendingPathComponent("color-presets.json", isDirectory: false)
    }

    public static func loadCustomPresets(layout: MacNativeStorageLayout = .defaultLayout()) -> [ImageStudioColorPreset] {
        let url = fileURL(layout: layout)
        guard let data = try? Data(contentsOf: url),
              let decoded = try? JSONDecoder().decode([ImageStudioColorPreset].self, from: data) else {
            return []
        }
        return decoded
    }

    public static func saveCustomPresets(_ presets: [ImageStudioColorPreset], layout: MacNativeStorageLayout = .defaultLayout()) throws {
        try layout.requireAvailable()
        let url = fileURL(layout: layout)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let data = try encoder.encode(presets)
        try data.write(to: url, options: .atomic)
    }
}

// MARK: - Core Image + SIMD Color Grading Engine

public enum ImageStudioColorEngine {
    // MARK: Monotone Cubic Hermite Curve LUT (256-entry)

    public static func buildCurveLUT(points rawPoints: [CurveControlPoint]) -> [UInt8] {
        let sorted = rawPoints.sorted(by: { $0.x < $1.x })
        guard sorted.count >= 2 else {
            return (0..<256).map { UInt8($0) }
        }
        // Deduplicate X values cleanly
        var pts: [CurveControlPoint] = []
        for pt in sorted {
            if let last = pts.last, abs(last.x - pt.x) < 0.5 {
                pts[pts.count - 1] = pt
            } else {
                pts.append(pt)
            }
        }
        guard pts.count >= 2 else { return (0..<256).map { UInt8($0) } }

        let n = pts.count
        var dx = [Double](repeating: 0, count: n - 1)
        var slope = [Double](repeating: 0, count: n - 1)
        for i in 0..<(n - 1) {
            dx[i] = max(1e-4, pts[i + 1].x - pts[i].x)
            slope[i] = (pts[i + 1].y - pts[i].y) / dx[i]
        }

        // Fritsch-Carlson monotone tangents
        var m = [Double](repeating: 0, count: n)
        m[0] = slope[0]
        m[n - 1] = slope[n - 2]
        for i in 1..<(n - 1) {
            if slope[i - 1] * slope[i] <= 0 {
                m[i] = 0
            } else {
                m[i] = (slope[i - 1] + slope[i]) * 0.5
            }
        }
        for i in 0..<(n - 1) {
            if abs(slope[i]) < 1e-6 {
                m[i] = 0
                m[i + 1] = 0
            } else {
                let a = m[i] / slope[i]
                let b = m[i + 1] / slope[i]
                let h = hypot(a, b)
                if h > 3.0 {
                    let tau = 3.0 / h
                    m[i] = tau * a * slope[i]
                    m[i + 1] = tau * b * slope[i]
                }
            }
        }

        var lut = [UInt8](repeating: 0, count: 256)
        var seg = 0
        for xInt in 0..<256 {
            let x = Double(xInt)
            if x <= pts[0].x {
                lut[xInt] = UInt8(max(0, min(255, Int(pts[0].y.rounded()))))
                continue
            }
            if x >= pts[n - 1].x {
                lut[xInt] = UInt8(max(0, min(255, Int(pts[n - 1].y.rounded()))))
                continue
            }
            while seg + 1 < n - 1 && x > pts[seg + 1].x {
                seg += 1
            }
            let h = dx[seg]
            let t = (x - pts[seg].x) / h
            let t2 = t * t
            let t3 = t2 * t
            let h00 = 2 * t3 - 3 * t2 + 1
            let h10 = t3 - 2 * t2 + t
            let h01 = -2 * t3 + 3 * t2
            let h11 = t3 - t2
            let y = h00 * pts[seg].y + h10 * h * m[seg] + h01 * pts[seg + 1].y + h11 * h * m[seg + 1]
            lut[xInt] = UInt8(max(0, min(255, Int(y.rounded()))))
        }
        return lut
    }

    // MARK: Histogram, Auto Tone & White Balance Picker

    public static func computeHistogram(from image: CGImage, bins: Int = 64) -> ImageHistogramData {
        // Downsample very large images for instant <3ms histogram calculation
        let sampleImg: CGImage
        if image.width > 512 || image.height > 512 {
            let scale = min(512.0 / Double(image.width), 512.0 / Double(image.height))
            sampleImg = ImageStudioCodec.resizeImage(image, toWidth: max(1, Int(Double(image.width) * scale)), height: max(1, Int(Double(image.height) * scale)))
        } else {
            sampleImg = image
        }

        let bytes = ImageStudioCodec.extractRGBABytes(from: sampleImg)
        let binCount = max(16, min(256, bins))
        var rCounts = [Int](repeating: 0, count: binCount)
        var gCounts = [Int](repeating: 0, count: binCount)
        var bCounts = [Int](repeating: 0, count: binCount)
        var lCounts = [Int](repeating: 0, count: binCount)
        var totalOpaque = 0
        var clippedHigh = 0
        var clippedLow = 0

        for i in stride(from: 0, to: bytes.count, by: 4) {
            if bytes[i + 3] < 8 { continue }
            totalOpaque += 1
            let r = Int(bytes[i])
            let g = Int(bytes[i + 1])
            let b = Int(bytes[i + 2])
            let luma = Int((0.2126 * Double(r) + 0.7152 * Double(g) + 0.0722 * Double(b)).rounded())
            rCounts[min(binCount - 1, r * binCount / 256)] += 1
            gCounts[min(binCount - 1, g * binCount / 256)] += 1
            bCounts[min(binCount - 1, b * binCount / 256)] += 1
            lCounts[min(binCount - 1, luma * binCount / 256)] += 1
            if r >= 253 || g >= 253 || b >= 253 { clippedHigh += 1 }
            if r <= 2 && g <= 2 && b <= 2 { clippedLow += 1 }
        }

        guard totalOpaque > 0 else { return .empty }
        let peak = Double(max(1, max(rCounts.max() ?? 1, max(gCounts.max() ?? 1, max(bCounts.max() ?? 1, lCounts.max() ?? 1)))))
        return ImageHistogramData(
            bins: binCount,
            r: rCounts.map { Double($0) / peak },
            g: gCounts.map { Double($0) / peak },
            b: bCounts.map { Double($0) / peak },
            luma: lCounts.map { Double($0) / peak },
            clippedHighRatio: Double(clippedHigh) / Double(totalOpaque),
            clippedLowRatio: Double(clippedLow) / Double(totalOpaque)
        )
    }

    public static func computeAutoTone(from image: CGImage) -> ImageStudioColorGradingParams {
        let sample = (image.width > 384 || image.height > 384)
            ? ImageStudioCodec.resizeImage(image, toWidth: min(384, image.width), height: min(384, image.height))
            : image
        let bytes = ImageStudioCodec.extractRGBABytes(from: sample)
        var lumaHist = [Int](repeating: 0, count: 256)
        var sumR = 0.0, sumG = 0.0, sumB = 0.0
        var count = 0
        for i in stride(from: 0, to: bytes.count, by: 4) {
            if bytes[i + 3] < 8 { continue }
            let r = Double(bytes[i]), g = Double(bytes[i + 1]), b = Double(bytes[i + 2])
            let l = Int(max(0, min(255, (0.2126 * r + 0.7152 * g + 0.0722 * b).rounded())))
            lumaHist[l] += 1
            sumR += r; sumG += g; sumB += b
            count += 1
        }
        var params = ImageStudioColorGradingParams()
        guard count > 0 else { return params }

        // Find 1% low and 99% high percentiles
        let lowTarget = Int(Double(count) * 0.01)
        let highTarget = Int(Double(count) * 0.99)
        var accum = 0
        var pLow = 0
        var pHigh = 255
        for v in 0..<256 {
            accum += lumaHist[v]
            if accum >= lowTarget && pLow == 0 { pLow = v }
            if accum >= highTarget { pHigh = v; break }
        }
        let meanLuma = (0.2126 * sumR + 0.7152 * sumG + 0.0722 * sumB) / Double(count)
        let targetMid = 128.0
        params.exposure = max(-45, min(45, ((targetMid - meanLuma) / 2.6).rounded()))
        let span = max(40, pHigh - pLow)
        params.contrast = max(-25, min(35, ((220.0 - Double(span)) * 0.25).rounded()))
        if pHigh > 246 { params.highlights = -16 }
        if pLow < 10 { params.shadows = 16 }

        // Subtle gray-world WB correction
        let meanR = sumR / Double(count)
        let meanG = sumG / Double(count)
        let meanB = sumB / Double(count)
        let wb = computeWhiteBalance(r: meanR, g: meanG, b: meanB)
        params.temperature = max(-30, min(30, (wb.temperature * 0.45).rounded()))
        params.tint = max(-25, min(25, (wb.tint * 0.45).rounded()))
        params.vibrance = 10
        return params
    }

    public static func computeWhiteBalance(r: Double, g: Double, b: Double) -> (temperature: Double, tint: Double) {
        let gray = max(1.0, (r + g + b) / 3.0)
        // Warm sample (high R, low B) needs cooler negative temperature; cool sample needs positive temperature
        let rbDiff = (b - r) / gray
        let gDiff = (gray - g) / gray
        let temp = max(-100, min(100, (rbDiff * 110.0).rounded()))
        let tint = max(-100, min(100, (gDiff * 140.0).rounded()))
        return (temp, tint)
    }

    // MARK: Lab Color Space Conversion & Reference Color Transfer

    private static func srgbToLab(r: Double, g: Double, b: Double) -> (L: Double, a: Double, b: Double) {
        func lin(_ c: Double) -> Double {
            c <= 0.04045 ? (c / 12.92) : pow((c + 0.055) / 1.055, 2.4)
        }
        let lr = lin(r), lg = lin(g), lb = lin(b)
        let x = (lr * 0.4124564 + lg * 0.3575761 + lb * 0.1804375) / 0.95047
        let y = (lr * 0.2126729 + lg * 0.7151522 + lb * 0.0721750)
        let z = (lr * 0.0193339 + lg * 0.1191920 + lb * 0.9503041) / 1.08883
        func f(_ t: Double) -> Double {
            t > 0.008856 ? cbrt(t) : (7.787 * t + 16.0 / 116.0)
        }
        let fx = f(x), fy = f(y), fz = f(z)
        return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))
    }

    private static func labToSrgb(L: Double, a: Double, b: Double) -> (r: Double, g: Double, b: Double) {
        let fy = (L + 16.0) / 116.0
        let fx = a / 500.0 + fy
        let fz = fy - b / 200.0
        func finv(_ t: Double) -> Double {
            let t3 = t * t * t
            return t3 > 0.008856 ? t3 : (t - 16.0 / 116.0) / 7.787
        }
        let x = 0.95047 * finv(fx)
        let y = finv(fy)
        let z = 1.08883 * finv(fz)
        let lr = x * 3.2404542 + y * -1.5371385 + z * -0.4985314
        let lg = x * -0.9692660 + y * 1.8760108 + z * 0.0415560
        let lb = x * 0.0556434 + y * -0.2040259 + z * 1.0572252
        func gamma(_ c: Double) -> Double {
            let clamped = max(0, min(1, c))
            return clamped <= 0.0031308 ? (12.92 * clamped) : (1.055 * pow(clamped, 1.0 / 2.4) - 0.055)
        }
        return (gamma(lr), gamma(lg), gamma(lb))
    }

    public static func computeColorTransferStats(from image: CGImage) -> ColorTransferStats {
        let sample = (image.width > 320 || image.height > 320)
            ? ImageStudioCodec.resizeImage(image, toWidth: min(320, image.width), height: min(320, image.height))
            : image
        let bytes = ImageStudioCodec.extractRGBABytes(from: sample)
        var sumL = 0.0, sumA = 0.0, sumB = 0.0
        var sumL2 = 0.0, sumA2 = 0.0, sumB2 = 0.0
        var count = 0

        for i in stride(from: 0, to: bytes.count, by: 4) {
            if bytes[i + 3] < 8 { continue }
            let lab = srgbToLab(r: Double(bytes[i]) / 255.0, g: Double(bytes[i + 1]) / 255.0, b: Double(bytes[i + 2]) / 255.0)
            sumL += lab.L; sumA += lab.a; sumB += lab.b
            sumL2 += lab.L * lab.L; sumA2 += lab.a * lab.a; sumB2 += lab.b * lab.b
            count += 1
        }
        guard count > 0 else {
            return ColorTransferStats(meanL: 50, stdL: 15, meanA: 0, stdA: 10, meanB: 0, stdB: 10, pixelCount: 0)
        }
        let n = Double(count)
        let mL = sumL / n, mA = sumA / n, mB = sumB / n
        let sL = sqrt(max(1.0, sumL2 / n - mL * mL))
        let sA = sqrt(max(1.0, sumA2 / n - mA * mA))
        let sB = sqrt(max(1.0, sumB2 / n - mB * mB))
        return ColorTransferStats(meanL: mL, stdL: sL, meanA: mA, stdA: sA, meanB: mB, stdB: sB, pixelCount: count)
    }

    // MARK: Full Hardware-Accelerated Core Image + Per-Pixel Grading Pipeline

    public static func applyGrading(
        to image: CGImage,
        params: ImageStudioColorGradingParams,
        cubeLut: CubeLutState? = nil,
        refTransfer: ReferenceColorTransfer? = nil,
        showHighlightWarning: Bool = false,
        showShadowWarning: Bool = false
    ) -> CGImage {
        let showClippingWarning = showHighlightWarning || showShadowWarning
        let needsWork = !params.isIdentity || cubeLut != nil || refTransfer != nil || showClippingWarning
        guard needsWork else { return image }

        let targetColorSpace = image.colorSpace?.model == .rgb
            ? (image.colorSpace ?? ImageStudioCodec.defaultColorSpace())
            : ImageStudioCodec.defaultColorSpace()
        let extent = CGRect(x: 0, y: 0, width: image.width, height: image.height)

        // Stage 1: GPU-accelerated Core Image chain (Exposure, Contrast, Highlights/Shadows, WB, Vibrance/Sat, Clarity/Dehaze, Sharpen, Bloom, Blur, DoF, Vignette, Grain, Invert, 3D LUT)
        var ci = CIImage(cgImage: image)

        // Exposure (-100..100 => -2.0..+2.0 EV)
        if abs(params.exposure) > 0.01 {
            let f = CIFilter.exposureAdjust()
            f.inputImage = ci
            f.ev = Float(params.exposure / 50.0)
            if let out = f.outputImage { ci = out }
        }

        // Temperature & Tint
        if abs(params.temperature) > 0.01 || abs(params.tint) > 0.01 {
            let f = CIFilter.temperatureAndTint()
            f.inputImage = ci
            let neutralTemp = Float(6500.0 - params.temperature * 26.0)
            let neutralTint = Float(-params.tint * 0.9)
            f.neutral = CIVector(x: CGFloat(max(2000, min(12000, neutralTemp))), y: CGFloat(neutralTint))
            f.targetNeutral = CIVector(x: 6500, y: 0)
            if let out = f.outputImage { ci = out }
        }

        // Highlights & Shadows
        if abs(params.highlights) > 0.01 || abs(params.shadows) > 0.01 {
            let f = CIFilter.highlightShadowAdjust()
            f.inputImage = ci
            f.highlightAmount = Float(max(0.0, min(1.0, 1.0 + params.highlights / 100.0)))
            f.shadowAmount = Float(max(-1.0, min(1.0, params.shadows / 100.0)))
            if let out = f.outputImage { ci = out }
        }

        // Contrast & Saturation & Dehaze
        let effectiveContrast = 1.0 + (params.contrast + params.dehaze * 0.35) / 100.0
        let effectiveSat = max(0.0, 1.0 + (params.saturation + params.dehaze * 0.15) / 100.0)
        let effectiveBright = (params.whites * 0.0018 + params.blacks * 0.0018 - params.dehaze * 0.0012)
        if abs(effectiveContrast - 1.0) > 0.001 || abs(effectiveSat - 1.0) > 0.001 || abs(effectiveBright) > 0.0005 {
            let f = CIFilter.colorControls()
            f.inputImage = ci
            f.contrast = Float(max(0.15, min(2.5, effectiveContrast)))
            f.saturation = Float(effectiveSat)
            f.brightness = Float(max(-0.5, min(0.5, effectiveBright)))
            if let out = f.outputImage { ci = out }
        }

        // Vibrance
        if abs(params.vibrance) > 0.01 {
            let f = CIFilter.vibrance()
            f.inputImage = ci
            f.amount = Float(params.vibrance / 100.0)
            if let out = f.outputImage { ci = out }
        }

        // Clarity (local midtone unsharp mask)
        if abs(params.clarity) > 0.5 {
            let f = CIFilter.unsharpMask()
            f.inputImage = ci
            f.radius = 18.0
            f.intensity = Float(params.clarity / 90.0)
            if let out = f.outputImage { ci = out.cropped(to: extent) }
        }

        // Sharpen
        if params.sharpen > 0.5 {
            let f = CIFilter.sharpenLuminance()
            f.inputImage = ci
            f.sharpness = Float(params.sharpen / 45.0)
            f.radius = 1.6
            if let out = f.outputImage { ci = out.cropped(to: extent) }
        }

        // Bloom
        if params.bloomAmount > 0.5 {
            let f = CIFilter.bloom()
            f.inputImage = ci
            f.intensity = Float(params.bloomAmount / 100.0)
            f.radius = Float(8.0 + params.bloomAmount * 0.25)
            if let out = f.outputImage { ci = out.cropped(to: extent) }
        }

        // Gaussian Blur
        if params.blurAmount > 0.5 {
            let radius = params.blurAmount * 0.32
            ci = ci.clampedToExtent().applyingGaussianBlur(sigma: radius).cropped(to: extent)
        }

        // Tilt-Shift Depth of Field (horizontal focal band at dofFocusY%)
        if params.dofBlur > 0.5 {
            let blurRadius = params.dofBlur * 0.28
            let blurred = ci.clampedToExtent().applyingGaussianBlur(sigma: blurRadius).cropped(to: extent)
            // Focus Y in Core Image bottom-left coords: (100 - dofFocusY)% of height
            let focusY = extent.height * CGFloat(1.0 - params.dofFocusY / 100.0)
            let bandHalf = extent.height * 0.14
            let topGrad = CIFilter.linearGradient()
            topGrad.point0 = CGPoint(x: 0, y: focusY + bandHalf)
            topGrad.point1 = CGPoint(x: 0, y: min(extent.height, focusY + bandHalf * 2.6))
            topGrad.color0 = CIColor(red: 0, green: 0, blue: 0, alpha: 1)
            topGrad.color1 = CIColor(red: 1, green: 1, blue: 1, alpha: 1)

            let botGrad = CIFilter.linearGradient()
            botGrad.point0 = CGPoint(x: 0, y: focusY - bandHalf)
            botGrad.point1 = CGPoint(x: 0, y: max(0, focusY - bandHalf * 2.6))
            botGrad.color0 = CIColor(red: 0, green: 0, blue: 0, alpha: 1)
            botGrad.color1 = CIColor(red: 1, green: 1, blue: 1, alpha: 1)

            if let tImg = topGrad.outputImage, let bImg = botGrad.outputImage {
                let maxComp = CIFilter.maximumCompositing()
                maxComp.inputImage = tImg
                maxComp.backgroundImage = bImg
                if let mask = maxComp.outputImage?.cropped(to: extent) {
                    let blend = CIFilter.blendWithMask()
                    blend.inputImage = blurred
                    blend.backgroundImage = ci
                    blend.maskImage = mask
                    if let out = blend.outputImage { ci = out.cropped(to: extent) }
                }
            }
        }

        // Vignette
        if abs(params.vignetteAmount) > 0.5 {
            let f = CIFilter.vignette()
            f.inputImage = ci
            f.intensity = Float(-params.vignetteAmount / 45.0)
            f.radius = Float(1.0 + (params.vignetteFeather / 100.0) * 1.4)
            if let out = f.outputImage { ci = out.cropped(to: extent) }
        }

        // Film Grain
        if params.grainAmount > 0.5 {
            if let noise = CIFilter.randomGenerator().outputImage {
                let scale = max(0.3, params.grainSize / 45.0)
                let scaledNoise = noise.transformed(by: CGAffineTransform(scaleX: scale, y: scale)).cropped(to: extent)
                let mono = CIFilter.colorControls()
                mono.inputImage = scaledNoise
                mono.saturation = 0
                mono.contrast = 1.4
                if let grayNoise = mono.outputImage {
                    let overlay = CIFilter.softLightBlendMode()
                    overlay.inputImage = grayNoise
                    overlay.backgroundImage = ci
                    if let noisy = overlay.outputImage?.cropped(to: extent) {
                        let alpha = CGFloat(min(0.65, params.grainAmount / 150.0))
                        let dissolve = CIFilter.dissolveTransition()
                        dissolve.inputImage = ci
                        dissolve.targetImage = noisy
                        dissolve.time = Float(alpha)
                        if let out = dissolve.outputImage { ci = out.cropped(to: extent) }
                    }
                }
            }
        }

        // 3D .cube LUT via GPU CIColorCubeWithColorSpace
        if let lutState = cubeLut, lutState.strength > 0.001 {
            let cubeFilter = CIFilter.colorCubeWithColorSpace()
            cubeFilter.inputImage = ci
            cubeFilter.cubeDimension = Float(lutState.lut.size)
            cubeFilter.cubeData = lutState.lut.makeCIColorCubeData()
            cubeFilter.colorSpace = targetColorSpace
            if let lutOut = cubeFilter.outputImage {
                if lutState.strength >= 0.999 {
                    ci = lutOut.cropped(to: extent)
                } else {
                    let dissolve = CIFilter.dissolveTransition()
                    dissolve.inputImage = ci
                    dissolve.targetImage = lutOut
                    dissolve.time = Float(lutState.strength)
                    if let blended = dissolve.outputImage { ci = blended.cropped(to: extent) }
                }
            }
        }

        // Invert
        if params.invert {
            let f = CIFilter.colorInvert()
            f.inputImage = ci
            if let out = f.outputImage { ci = out.cropped(to: extent) }
        }

        let stage1CG = ImageStudioCodec.sharedCIContext.createCGImage(ci, from: extent, format: .RGBA8, colorSpace: targetColorSpace) ?? image

        // Stage 2: Exact precision pixel pass only when Levels, 4-Channel Curves, 3-Way Wheels, 8-Band HSL, Lab Transfer, or Clipping Warning are active
        let needsLevels = abs(params.levelsBlack) > 0.1 || abs(params.levelsGamma - 1.0) > 0.005 || abs(params.levelsWhite - 255) > 0.1
        let needsCurves = !params.curves.isIdentity
        let needsWheels = !params.wheels.isIdentity
        let needsHSL = params.hasHSLAdjustments
        let needsRef = (refTransfer != nil && (refTransfer?.strength ?? 0) > 0.005)
        let needsPixelPass = needsLevels || needsCurves || needsWheels || needsHSL || needsRef || showClippingWarning

        guard needsPixelPass else { return stage1CG }

        var bytes = ImageStudioCodec.extractRGBABytes(from: stage1CG)
        let rgbLUT = needsCurves ? buildCurveLUT(points: params.curves.rgb) : []
        let rLUT = needsCurves ? buildCurveLUT(points: params.curves.r) : []
        let gLUT = needsCurves ? buildCurveLUT(points: params.curves.g) : []
        let bLUT = needsCurves ? buildCurveLUT(points: params.curves.b) : []

        // Precompute wheel RGB tint vectors
        func wheelTint(_ w: WheelGrade) -> (r: Double, g: Double, b: Double, luma: Double) {
            let rad = w.hue * .pi / 180.0
            let sat = (w.saturation / 100.0) * 0.28
            let tr = cos(rad) * sat
            let tg = cos(rad - 2.0 * .pi / 3.0) * sat
            let tb = cos(rad + 2.0 * .pi / 3.0) * sat
            return (tr, tg, tb, w.luminance / 150.0)
        }
        let shW = wheelTint(params.wheels.shadows)
        let mdW = wheelTint(params.wheels.midtones)
        let hiW = wheelTint(params.wheels.highlights)

        let srcStats = needsRef ? computeColorTransferStats(from: stage1CG) : nil
        let refStrength = refTransfer?.strength ?? 0
        let targetStats = refTransfer?.stats

        let lvlBlack = params.levelsBlack / 255.0
        let lvlSpan = max(1.0 / 255.0, (params.levelsWhite - params.levelsBlack) / 255.0)
        let invGamma = 1.0 / max(0.2, min(3.0, params.levelsGamma))

        let hslBands = HSLBandKey.allCases.map { ($0.centerHue, params.hslAdjustment(for: $0)) }.filter { !$0.1.isIdentity }

        for i in stride(from: 0, to: bytes.count, by: 4) {
            if bytes[i + 3] == 0 { continue }
            var r = Double(bytes[i]) / 255.0
            var g = Double(bytes[i + 1]) / 255.0
            var b = Double(bytes[i + 2]) / 255.0

            // Levels
            if needsLevels {
                r = pow(max(0, min(1, (r - lvlBlack) / lvlSpan)), invGamma)
                g = pow(max(0, min(1, (g - lvlBlack) / lvlSpan)), invGamma)
                b = pow(max(0, min(1, (b - lvlBlack) / lvlSpan)), invGamma)
            }

            // 4-Channel Curves (RGB master then R/G/B)
            if needsCurves {
                let ri = Int(rgbLUT[Int(max(0, min(255, (r * 255).rounded())))])
                let gi = Int(rgbLUT[Int(max(0, min(255, (g * 255).rounded())))])
                let bi = Int(rgbLUT[Int(max(0, min(255, (b * 255).rounded())))])
                r = Double(rLUT[ri]) / 255.0
                g = Double(gLUT[gi]) / 255.0
                b = Double(bLUT[bi]) / 255.0
            }

            // 3-Way Color Wheels (Shadows / Midtones / Highlights smooth weights)
            if needsWheels {
                let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
                let wShadow = max(0, min(1, 1.0 - luma * 1.8))
                let wHigh = max(0, min(1, (luma - 0.45) * 1.8))
                let wMid = max(0, 1.0 - wShadow - wHigh)
                r = max(0, min(1, r + wShadow * (shW.r + shW.luma) + wMid * (mdW.r + mdW.luma) + wHigh * (hiW.r + hiW.luma)))
                g = max(0, min(1, g + wShadow * (shW.g + shW.luma) + wMid * (mdW.g + mdW.luma) + wHigh * (hiW.g + hiW.luma)))
                b = max(0, min(1, b + wShadow * (shW.b + shW.luma) + wMid * (mdW.b + mdW.luma) + wHigh * (hiW.b + hiW.luma)))
            }

            // 8-Band HSL
            if needsHSL {
                let maxC = max(r, max(g, b))
                let minC = min(r, min(g, b))
                let delta = maxC - minC
                if delta > 1e-4 {
                    var h: Double
                    if maxC == r {
                        h = 60.0 * (((g - b) / delta).truncatingRemainder(dividingBy: 6.0))
                    } else if maxC == g {
                        h = 60.0 * (((b - r) / delta) + 2.0)
                    } else {
                        h = 60.0 * (((r - g) / delta) + 4.0)
                    }
                    if h < 0 { h += 360.0 }
                    var l = (maxC + minC) * 0.5
                    var s = delta / (1.0 - abs(2.0 * l - 1.0))

                    var dh = 0.0, ds = 0.0, dl = 0.0
                    for (center, adj) in hslBands {
                        var dist = abs(h - center)
                        if dist > 180 { dist = 360 - dist }
                        if dist < 45 {
                            let w = cos((dist / 45.0) * (.pi / 2.0))
                            dh += adj.hue * 0.35 * w
                            ds += (adj.saturation / 100.0) * w
                            dl += (adj.lightness / 200.0) * w
                        }
                    }
                    if abs(dh) > 1e-4 || abs(ds) > 1e-4 || abs(dl) > 1e-4 {
                        h = (h + dh).truncatingRemainder(dividingBy: 360.0)
                        if h < 0 { h += 360.0 }
                        s = max(0, min(1, s * (1.0 + ds)))
                        l = max(0, min(1, l + dl))

                        let c = (1.0 - abs(2.0 * l - 1.0)) * s
                        let x = c * (1.0 - abs((h / 60.0).truncatingRemainder(dividingBy: 2.0) - 1.0))
                        let m = l - c * 0.5
                        let (r1, g1, b1): (Double, Double, Double)
                        switch h {
                        case 0..<60: (r1, g1, b1) = (c, x, 0)
                        case 60..<120: (r1, g1, b1) = (x, c, 0)
                        case 120..<180: (r1, g1, b1) = (0, c, x)
                        case 180..<240: (r1, g1, b1) = (0, x, c)
                        case 240..<300: (r1, g1, b1) = (x, 0, c)
                        default: (r1, g1, b1) = (c, 0, x)
                        }
                        r = max(0, min(1, r1 + m))
                        g = max(0, min(1, g1 + m))
                        b = max(0, min(1, b1 + m))
                    }
                }
            }

            // Reinhard Lab Reference Color Transfer
            if needsRef, let sStats = srcStats, let tStats = targetStats {
                let lab = srgbToLab(r: r, g: g, b: b)
                let newL = (lab.L - sStats.meanL) * min(2.2, max(0.45, tStats.stdL / sStats.stdL)) + tStats.meanL
                let newA = (lab.a - sStats.meanA) * min(2.2, max(0.45, tStats.stdA / sStats.stdA)) + tStats.meanA
                let newB = (lab.b - sStats.meanB) * min(2.2, max(0.45, tStats.stdB / sStats.stdB)) + tStats.meanB
                let mapped = labToSrgb(L: max(0, min(100, newL)), a: newA, b: newB)
                r = r + (mapped.r - r) * refStrength
                g = g + (mapped.g - g) * refStrength
                b = b + (mapped.b - b) * refStrength
            }

            var outR = UInt8(max(0, min(255, Int((r * 255.0).rounded()))))
            var outG = UInt8(max(0, min(255, Int((g * 255.0).rounded()))))
            var outB = UInt8(max(0, min(255, Int((b * 255.0).rounded()))))

            // Clipping Warning Overlay (Red = blown highlights >= 253, Blue = crushed shadows <= 2)
            if showHighlightWarning && (outR >= 253 || outG >= 253 || outB >= 253) {
                outR = 255; outG = 40; outB = 40
            } else if showShadowWarning && outR <= 2 && outG <= 2 && outB <= 2 {
                outR = 45; outG = 115; outB = 255
            }

            bytes[i] = outR
            bytes[i + 1] = outG
            bytes[i + 2] = outB
        }

        return ImageStudioCodec.makeImage(fromRGBABytes: bytes, width: stage1CG.width, height: stage1CG.height, colorSpace: targetColorSpace) ?? stage1CG
    }
}
