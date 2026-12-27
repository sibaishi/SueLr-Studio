import CoreGraphics
import CoreImage
import CoreText
import Darwin
import Foundation
import ImageIO
import UniformTypeIdentifiers

// MARK: - Core Enums & Value Types

public enum ImageStudioTab: String, CaseIterable, Codable, Sendable, Identifiable {
    case draw
    case color
    case inpaint
    case outpaint

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .draw: return "绘制与合成"
        case .color: return "专业调色"
        case .inpaint: return "局部重绘"
        case .outpaint: return "自由扩图"
        }
    }

    public var symbol: String {
        switch self {
        case .draw: return "paintbrush.pointed"
        case .color: return "slider.horizontal.3"
        case .inpaint: return "wand.and.rays"
        case .outpaint: return "arrow.up.left.and.arrow.down.right"
        }
    }
}

public enum ImageStudioTool: String, CaseIterable, Codable, Sendable, Identifiable {
    case pan
    case brush
    case eraser
    case eyedropper
    case text
    case selection
    case magicWand
    case fill
    case gradient
    case shape
    case recognize
    case crop

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .pan: return "抓手 / 平移 (Space)"
        case .brush: return "画笔 (B)"
        case .eraser: return "橡皮擦 (E)"
        case .eyedropper: return "吸管 (I)"
        case .text: return "文字 (T)"
        case .selection: return "选区 (M)"
        case .magicWand: return "魔棒 (W)"
        case .fill: return "油漆桶 (G)"
        case .gradient: return "渐变"
        case .shape: return "图形 (U)"
        case .recognize: return "智能识图绘制"
        case .crop: return "裁剪 (C)"
        }
    }

    public var shortLabel: String {
        switch self {
        case .pan: return "平移"
        case .brush: return "画笔"
        case .eraser: return "橡皮"
        case .eyedropper: return "吸管"
        case .text: return "文字"
        case .selection: return "选区"
        case .magicWand: return "魔棒"
        case .fill: return "填充"
        case .gradient: return "渐变"
        case .shape: return "图形"
        case .recognize: return "识形"
        case .crop: return "裁剪"
        }
    }

    public var symbol: String {
        switch self {
        case .pan: return "hand.raised"
        case .brush: return "paintbrush.pointed"
        case .eraser: return "eraser"
        case .eyedropper: return "eyedropper"
        case .text: return "textformat"
        case .selection: return "rectangle.dashed"
        case .magicWand: return "wand.and.stars"
        case .fill: return "drop.fill"
        case .gradient: return "square.lefthalf.filled"
        case .shape: return "square.on.circle"
        case .recognize: return "scribble.variable"
        case .crop: return "crop"
        }
    }
}

public enum ImageStudioBlendMode: String, CaseIterable, Codable, Sendable, Identifiable {
    case normal = "source-over"
    case multiply
    case screen
    case overlay
    case softLight = "soft-light"
    case hardLight = "hard-light"
    case darken
    case lighten
    case colorDodge = "color-dodge"
    case colorBurn = "color-burn"
    case difference
    case hue
    case saturation
    case color
    case luminosity

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .normal: return "正常"
        case .multiply: return "正片叠底"
        case .screen: return "滤色"
        case .overlay: return "叠加"
        case .softLight: return "柔光"
        case .hardLight: return "强光"
        case .darken: return "变暗"
        case .lighten: return "变亮"
        case .colorDodge: return "颜色减淡"
        case .colorBurn: return "颜色加深"
        case .difference: return "差值"
        case .hue: return "色相"
        case .saturation: return "饱和度"
        case .color: return "颜色"
        case .luminosity: return "明度"
        }
    }

    public var cgBlendMode: CGBlendMode {
        switch self {
        case .normal: return .normal
        case .multiply: return .multiply
        case .screen: return .screen
        case .overlay: return .overlay
        case .softLight: return .softLight
        case .hardLight: return .hardLight
        case .darken: return .darken
        case .lighten: return .lighten
        case .colorDodge: return .colorDodge
        case .colorBurn: return .colorBurn
        case .difference: return .difference
        case .hue: return .hue
        case .saturation: return .saturation
        case .color: return .color
        case .luminosity: return .luminosity
        }
    }
}

public enum ImageStudioShapeKind: String, CaseIterable, Codable, Sendable, Identifiable {
    case line
    case arrow
    case rectangle
    case rounded
    case ellipse
    case polygon

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .line: return "直线"
        case .arrow: return "箭头"
        case .rectangle: return "矩形"
        case .rounded: return "圆角矩形"
        case .ellipse: return "椭圆"
        case .polygon: return "正多边形"
        }
    }

    public var symbol: String {
        switch self {
        case .line: return "line.diagonal"
        case .arrow: return "arrow.up.right"
        case .rectangle: return "rectangle"
        case .rounded: return "app"
        case .ellipse: return "circle"
        case .polygon: return "pentagon"
        }
    }

    public func path(from start: CGPoint, to end: CGPoint, sides: Int = 5, cornerRadius: CGFloat = 14) -> CGPath {
        let rect = CGRect(
            x: min(start.x, end.x),
            y: min(start.y, end.y),
            width: max(1, abs(end.x - start.x)),
            height: max(1, abs(end.y - start.y))
        )

        let path = CGMutablePath()
        switch self {
        case .line:
            path.move(to: start)
            path.addLine(to: end)
        case .arrow:
            path.move(to: start)
            path.addLine(to: end)
            let angle = atan2(end.y - start.y, end.x - start.x)
            let headLen = max(12, min(48, hypot(end.x - start.x, end.y - start.y) * 0.24))
            let a1 = angle + .pi * 0.82
            let a2 = angle - .pi * 0.82
            path.move(to: CGPoint(x: end.x + cos(a1) * headLen, y: end.y + sin(a1) * headLen))
            path.addLine(to: end)
            path.addLine(to: CGPoint(x: end.x + cos(a2) * headLen, y: end.y + sin(a2) * headLen))
        case .rectangle:
            path.addRect(rect)
        case .rounded:
            let cr = min(cornerRadius, rect.width / 2, rect.height / 2)
            path.addRoundedRect(in: rect, cornerWidth: cr, cornerHeight: cr)
        case .ellipse:
            path.addEllipse(in: rect)
        case .polygon:
            let n = max(3, min(12, sides))
            let cx = rect.midX
            let cy = rect.midY
            let rx = rect.width / 2
            let ry = rect.height / 2
            for i in 0..<n {
                let theta = (2.0 * .pi * CGFloat(i)) / CGFloat(n) - .pi / 2
                let pt = CGPoint(x: cx + cos(theta) * rx, y: cy + sin(theta) * ry)
                if i == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
            }
            path.closeSubpath()
        }
        return path
    }
}

public enum ImageStudioSelectionShape: String, CaseIterable, Codable, Sendable, Identifiable {
    case rectangle
    case ellipse
    case lasso

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .rectangle: return "矩形选区"
        case .ellipse: return "椭圆选区"
        case .lasso: return "套索选区"
        }
    }
}

public enum ImageStudioSelectionOp: String, CaseIterable, Codable, Sendable, Identifiable {
    case replace
    case add
    case subtract
    case intersect

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .replace: return "新选区"
        case .add: return "相加"
        case .subtract: return "相减"
        case .intersect: return "相交"
        }
    }
}

public enum ImageStudioCompareMode: String, CaseIterable, Sendable, Identifiable {
    case single
    case split
    case sideBySide

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .single: return "单图"
        case .split: return "分屏对比"
        case .sideBySide: return "并排对比"
        }
    }
}

public enum ImageStudioInpaintTaskMode: String, CaseIterable, Codable, Sendable, Identifiable {
    case inpaint
    case erase

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .inpaint: return "局部重绘"
        case .erase: return "智能消除"
        }
    }
}

public enum ImageStudioAnchor: String, CaseIterable, Sendable {
    case topLeft, topCenter, topRight
    case middleLeft, center, middleRight
    case bottomLeft, bottomCenter, bottomRight

    public var title: String {
        switch self {
        case .topLeft: "左上"
        case .topCenter: "上方居中"
        case .topRight: "右上"
        case .middleLeft: "左侧居中"
        case .center: "居中"
        case .middleRight: "右侧居中"
        case .bottomLeft: "左下"
        case .bottomCenter: "下方居中"
        case .bottomRight: "右下"
        }
    }
}

public struct ImageStudioColor: Codable, Equatable, Sendable {
    public var r: Double // 0...1
    public var g: Double
    public var b: Double
    public var a: Double

    public init(r: Double, g: Double, b: Double, a: Double = 1.0) {
        self.r = max(0, min(1, r))
        self.g = max(0, min(1, g))
        self.b = max(0, min(1, b))
        self.a = max(0, min(1, a))
    }

    public init(hex: String) {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&int)
        if cleaned.count == 6 {
            self.r = Double((int >> 16) & 0xFF) / 255.0
            self.g = Double((int >> 8) & 0xFF) / 255.0
            self.b = Double(int & 0xFF) / 255.0
            self.a = 1.0
        } else if cleaned.count == 8 {
            self.r = Double((int >> 24) & 0xFF) / 255.0
            self.g = Double((int >> 16) & 0xFF) / 255.0
            self.b = Double((int >> 8) & 0xFF) / 255.0
            self.a = Double(int & 0xFF) / 255.0
        } else {
            self.r = 1; self.g = 0.22; self.b = 0.37; self.a = 1
        }
    }

    public var hexString: String {
        String(
            format: "#%02x%02x%02x",
            Int((r * 255.0).rounded()),
            Int((g * 255.0).rounded()),
            Int((b * 255.0).rounded())
        )
    }

    public var cgColor: CGColor {
        CGColor(srgbRed: CGFloat(r), green: CGFloat(g), blue: CGFloat(b), alpha: CGFloat(a))
    }
}

public struct ImageStudioStrokePoint: Equatable, Sendable {
    public var x: CGFloat
    public var y: CGFloat
    public var radius: CGFloat

    public init(x: CGFloat, y: CGFloat, radius: CGFloat) {
        self.x = x
        self.y = y
        self.radius = max(0.5, radius)
    }
}

public struct ImageStudioOutpaintExpand: Codable, Equatable, Sendable {
    public var top: Int
    public var right: Int
    public var bottom: Int
    public var left: Int

    public static let zero = ImageStudioOutpaintExpand(top: 0, right: 0, bottom: 0, left: 0)

    public init(top: Int = 0, right: Int = 0, bottom: Int = 0, left: Int = 0) {
        self.top = max(0, top)
        self.right = max(0, right)
        self.bottom = max(0, bottom)
        self.left = max(0, left)
    }

    public var totalExpand: Int { top + right + bottom + left }

    public func outputDimensions(forWidth width: Int, height: Int) -> (width: Int, height: Int, offsetX: Int, offsetY: Int) {
        let w = max(1, width + left + right)
        let h = max(1, height + top + bottom)
        return (w, h, left, top)
    }

    public static func forRatio(_ ratioText: String, width: Int, height: Int) -> ImageStudioOutpaintExpand {
        let parts = ratioText.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ":")
        guard parts.count == 2,
              let rw = Double(parts[0]), let rh = Double(parts[1]),
              rw > 0, rh > 0, width > 0, height > 0 else {
            return .zero
        }
        let target = rw / rh
        let current = Double(width) / Double(height)
        if abs(target - current) < 0.01 {
            let padX = max(32, Int((Double(width) * 0.12).rounded()))
            let padY = max(32, Int((Double(height) * 0.12).rounded()))
            return ImageStudioOutpaintExpand(top: padY, right: padX, bottom: padY, left: padX)
        }
        if target > current {
            let targetWidth = Int(ceil(Double(height) * target))
            let totalX = max(0, targetWidth - width)
            let left = totalX / 2
            return ImageStudioOutpaintExpand(top: 0, right: totalX - left, bottom: 0, left: left)
        } else {
            let targetHeight = Int(ceil(Double(width) / target))
            let totalY = max(0, targetHeight - height)
            let top = totalY / 2
            return ImageStudioOutpaintExpand(top: top, right: 0, bottom: totalY - top, left: 0)
        }
    }
}

public struct ImageStudioTransformFrame: Equatable, Sendable {
    public var x: CGFloat
    public var y: CGFloat
    public var width: CGFloat
    public var height: CGFloat
    public var rotationRadians: CGFloat
    public var flipHorizontal: Bool
    public var flipVertical: Bool

    public init(
        x: CGFloat,
        y: CGFloat,
        width: CGFloat,
        height: CGFloat,
        rotationRadians: CGFloat = 0,
        flipHorizontal: Bool = false,
        flipVertical: Bool = false
    ) {
        self.x = x
        self.y = y
        self.width = max(1, width)
        self.height = max(1, height)
        self.rotationRadians = rotationRadians
        self.flipHorizontal = flipHorizontal
        self.flipVertical = flipVertical
    }

    public var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
}

public struct ImageStudioCropRect: Equatable, Sendable {
    public var x: Int
    public var y: Int
    public var width: Int
    public var height: Int

    public init(x: Int, y: Int, width: Int, height: Int) {
        self.x = max(0, x)
        self.y = max(0, y)
        self.width = max(1, width)
        self.height = max(1, height)
    }

    public func clamped(maxWidth: Int, maxHeight: Int) -> ImageStudioCropRect {
        let cx = min(max(0, x), max(0, maxWidth - 1))
        let cy = min(max(0, y), max(0, maxHeight - 1))
        let cw = min(max(1, width), max(1, maxWidth - cx))
        let ch = min(max(1, height), max(1, maxHeight - cy))
        return ImageStudioCropRect(x: cx, y: cy, width: cw, height: ch)
    }
}

// MARK: - Selection Alpha Mask (0 = unselected, 255 = fully selected)

public struct ImageStudioSelectionMask: Equatable, Sendable {
    public let width: Int
    public let height: Int
    public var alpha: [UInt8] // length = width * height, top-left origin

    public init(width: Int, height: Int, alpha: [UInt8]) {
        self.width = width
        self.height = height
        self.alpha = alpha
    }

    public var hasSelection: Bool {
        alpha.contains(where: { $0 > 0 })
    }

    public var boundingBox: CGRect? {
        var minX = width
        var minY = height
        var maxX = -1
        var maxY = -1
        for y in 0..<height {
            let row = y * width
            for x in 0..<width {
                if alpha[row + x] > 0 {
                    if x < minX { minX = x }
                    if x > maxX { maxX = x }
                    if y < minY { minY = y }
                    if y > maxY { maxY = y }
                }
            }
        }
        guard maxX >= minX, maxY >= minY else { return nil }
        return CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
    }

    public func inverted() -> ImageStudioSelectionMask {
        ImageStudioSelectionMask(width: width, height: height, alpha: alpha.map { 255 &- $0 })
    }

    public func combined(with other: ImageStudioSelectionMask, op: ImageStudioSelectionOp) -> ImageStudioSelectionMask {
        guard width == other.width, height == other.height else { return other }
        switch op {
        case .replace:
            return other
        case .add:
            return ImageStudioSelectionMask(width: width, height: height, alpha: zip(alpha, other.alpha).map { max($0, $1) })
        case .subtract:
            return ImageStudioSelectionMask(width: width, height: height, alpha: zip(alpha, other.alpha).map { $0 > $1 ? $0 &- $1 : 0 })
        case .intersect:
            return ImageStudioSelectionMask(width: width, height: height, alpha: zip(alpha, other.alpha).map { min($0, $1) })
        }
    }

    public func feathered(radius: Double) -> ImageStudioSelectionMask {
        guard radius > 0.5, width > 0, height > 0 else { return self }
        let graySpace = CGColorSpaceCreateDeviceGray()
        var mutable = alpha
        guard let ctx = CGContext(
            data: &mutable,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width,
            space: graySpace,
            bitmapInfo: CGImageAlphaInfo.none.rawValue
        ), let maskImg = ctx.makeImage() else { return self }

        let ciInput = CIImage(cgImage: maskImg)
        let blurred = ciInput
            .clampedToExtent()
            .applyingGaussianBlur(sigma: radius)
            .cropped(to: CGRect(x: 0, y: 0, width: width, height: height))
        let ciCtx = ImageStudioCodec.sharedCIContext
        var out = [UInt8](repeating: 0, count: width * height)
        ciCtx.render(
            blurred,
            toBitmap: &out,
            rowBytes: width,
            bounds: CGRect(x: 0, y: 0, width: width, height: height),
            format: .L8,
            colorSpace: graySpace
        )
        return ImageStudioSelectionMask(width: width, height: height, alpha: out)
    }

    public func makeCGMaskImage() -> CGImage? {
        guard width > 0, height > 0 else { return nil }
        let graySpace = CGColorSpaceCreateDeviceGray()
        let data = Data(alpha)
        let provider = data.withUnsafeBytes { raw -> CGDataProvider? in
            CGDataProvider(data: Data(raw) as CFData)
        }
        guard let provider else { return nil }
        return CGImage(
            width: width,
            height: height,
            bitsPerComponent: 8,
            bitsPerPixel: 8,
            bytesPerRow: width,
            space: graySpace,
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent
        )
    }

    public static func fromShape(
        width: Int,
        height: Int,
        shape: ImageStudioSelectionShape,
        rect: CGRect,
        lassoPoints: [CGPoint] = []
    ) -> ImageStudioSelectionMask {
        var bytes = [UInt8](repeating: 0, count: max(1, width * height))
        let graySpace = CGColorSpaceCreateDeviceGray()
        guard width > 0, height > 0,
              let ctx = CGContext(
                  data: &bytes,
                  width: width,
                  height: height,
                  bitsPerComponent: 8,
                  bytesPerRow: width,
                  space: graySpace,
                  bitmapInfo: CGImageAlphaInfo.none.rawValue
              ) else {
            return ImageStudioSelectionMask(width: width, height: height, alpha: bytes)
        }
        // Flip into top-left origin coordinate space so rect/points match image pixels
        ctx.translateBy(x: 0, y: CGFloat(height))
        ctx.scaleBy(x: 1, y: -1)
        ctx.setFillColor(gray: 1.0, alpha: 1.0)
        switch shape {
        case .rectangle:
            ctx.fill(rect)
        case .ellipse:
            ctx.fillEllipse(in: rect)
        case .lasso:
            guard lassoPoints.count >= 3 else { break }
            ctx.beginPath()
            ctx.move(to: lassoPoints[0])
            for pt in lassoPoints.dropFirst() {
                ctx.addLine(to: pt)
            }
            ctx.closePath()
            ctx.fillPath()
        }
        return ImageStudioSelectionMask(width: width, height: height, alpha: bytes)
    }
}

// MARK: - Lossless ImageIO Codec (EXIF Orientation + Alpha + ICC Color Profile)

public enum ImageStudioError: Error, LocalizedError {
    case invalidImageData
    case exceedsSizeLimit(width: Int, height: Int)
    case missingLayer
    case layerLocked
    case emptyLayer
    case emptyMask
    case invalidProjectArchive(String)
    case encodingFailed

    public var errorDescription: String? {
        switch self {
        case .invalidImageData:
            return "无法解码图片数据，请检查文件格式。"
        case .exceedsSizeLimit(let w, let h):
            return "画布尺寸过大（\(w) × \(h) px），单边上限 8192 px。"
        case .missingLayer:
            return "未找到目标图层。"
        case .layerLocked:
            return "当前图层已锁定，请先解锁再编辑。"
        case .emptyLayer:
            return "当前图层在画布内没有可裁切的像素。"
        case .emptyMask:
            return "请先用画笔涂抹需要重绘或消除的区域。"
        case .invalidProjectArchive(let msg):
            return "工程文件无效：\(msg)"
        case .encodingFailed:
            return "无法导出 PNG 图像。"
        }
    }
}

public struct DecodedStudioImage: Sendable {
    public let cgImage: CGImage
    public let width: Int
    public let height: Int
    public let colorProfileName: String
    public let hasAlpha: Bool
    public let sourceEXIFOrientation: Int
}

public enum ImageStudioCodec {
    public static let maxImageSide = 8192
    public static let maxInteractiveCanvasPixels = 34_000_000 // Supports full 8K (7680x4320 = 33.18M px)

    public static func supportsCanvas(width: Int, height: Int) -> Bool {
        width > 0 && height > 0 && width <= maxImageSide && height <= maxImageSide
            && width * height <= maxInteractiveCanvasPixels
    }

    public static let sharedCIContext: CIContext = {
        CIContext(options: [
            .workingColorSpace: CGColorSpace(name: CGColorSpace.extendedLinearSRGB) ?? CGColorSpaceCreateDeviceRGB(),
            .cacheIntermediates: true,
        ])
    }()

    public static func defaultColorSpace() -> CGColorSpace {
        CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    }

    public static func colorSpace(named name: String?) -> CGColorSpace {
        guard let name, !name.isEmpty else { return defaultColorSpace() }
        switch name {
        case "Display P3", "kCGColorSpaceDisplayP3":
            return CGColorSpace(name: CGColorSpace.displayP3) ?? defaultColorSpace()
        case "Adobe RGB (1998)", "kCGColorSpaceAdobeRGB1998":
            return CGColorSpace(name: CGColorSpace.adobeRGB1998) ?? defaultColorSpace()
        default:
            if let named = CGColorSpace(name: name as CFString) {
                return named
            }
            return defaultColorSpace()
        }
    }

    public static func colorSpaceDisplayName(_ space: CGColorSpace?) -> String {
        guard let space, let cfName = space.name as String? else { return "sRGB" }
        if cfName.contains("DisplayP3") { return "Display P3" }
        if cfName.contains("AdobeRGB") { return "Adobe RGB (1998)" }
        if cfName.contains("sRGB") { return "sRGB" }
        return cfName
    }

    /// Decodes image bytes via ImageIO, automatically baking EXIF orientation into canonical upright pixels,
    /// preserving alpha transparency and embedded ICC color profile (e.g. Display P3 / sRGB).
    public static func decodeImage(from data: Data) throws -> DecodedStudioImage {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else {
            throw ImageStudioError.invalidImageData
        }
        let props = (CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]) ?? [:]
        let rawOrientation = (props[kCGImagePropertyOrientation] as? Int) ?? 1
        let width = (props[kCGImagePropertyPixelWidth] as? Int) ?? 0
        let height = (props[kCGImagePropertyPixelHeight] as? Int) ?? 0
        guard width > 0, height > 0 else { throw ImageStudioError.invalidImageData }
        guard supportsCanvas(width: width, height: height) else {
            throw ImageStudioError.exceedsSizeLimit(width: width, height: height)
        }

        guard let rawCG = CGImageSourceCreateImageAtIndex(source, 0, [
            kCGImageSourceShouldCacheImmediately: true,
        ] as CFDictionary) else {
            throw ImageStudioError.invalidImageData
        }

        let targetSpace = rawCG.colorSpace?.model == .rgb
            ? (rawCG.colorSpace ?? defaultColorSpace())
            : defaultColorSpace()
        let upright = bakeOrientation(rawCG, exifOrientation: rawOrientation, colorSpace: targetSpace)
        let alphaInfo = upright.alphaInfo
        let hasAlpha = alphaInfo != .none && alphaInfo != .noneSkipFirst && alphaInfo != .noneSkipLast
        return DecodedStudioImage(
            cgImage: upright,
            width: upright.width,
            height: upright.height,
            colorProfileName: colorSpaceDisplayName(targetSpace),
            hasAlpha: hasAlpha,
            sourceEXIFOrientation: rawOrientation
        )
    }

    /// Normalizes a CGImage with EXIF orientation (1...8) into canonical top-left upright RGBA8 pixels.
    public static func bakeOrientation(_ image: CGImage, exifOrientation: Int, colorSpace: CGColorSpace) -> CGImage {
        let w = image.width
        let h = image.height
        let swapDims = (5...8).contains(exifOrientation)
        let outW = swapDims ? h : w
        let outH = swapDims ? w : h

        guard let ctx = makeRGBAContext(width: outW, height: outH, colorSpace: colorSpace) else {
            return image
        }

        var transform = CGAffineTransform.identity
        switch exifOrientation {
        case 2: // Flip H
            transform = CGAffineTransform(translationX: CGFloat(outW), y: 0).scaledBy(x: -1, y: 1)
        case 3: // 180°
            transform = CGAffineTransform(translationX: CGFloat(outW), y: CGFloat(outH)).rotated(by: .pi)
        case 4: // Flip V
            transform = CGAffineTransform(translationX: 0, y: CGFloat(outH)).scaledBy(x: 1, y: -1)
        case 5: // Transpose
            transform = CGAffineTransform(translationX: CGFloat(outW), y: CGFloat(outH))
                .rotated(by: .pi / 2)
                .scaledBy(x: -1, y: 1)
        case 6: // 90° CW (EXIF RightTop: raw width becomes height; in CG bottom-left coords rotate -90° around origin then shift up)
            transform = CGAffineTransform(translationX: 0, y: CGFloat(outH)).rotated(by: -.pi / 2)
        case 7: // Transverse
            transform = CGAffineTransform(rotationAngle: .pi / 2).scaledBy(x: 1, y: -1)
        case 8: // 270° CW / 90° CCW (EXIF LeftBottom)
            transform = CGAffineTransform(translationX: CGFloat(outW), y: 0).rotated(by: .pi / 2)
        default:
            break
        }

        ctx.concatenate(transform)
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        return ctx.makeImage() ?? image
    }

    public static func makeRGBAContext(width: Int, height: Int, colorSpace: CGColorSpace? = nil) -> CGContext? {
        guard width > 0, height > 0 else { return nil }
        let space = colorSpace ?? defaultColorSpace()
        return CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )
    }

    public static func makeEmptyImage(width: Int, height: Int, colorSpace: CGColorSpace? = nil, fill: ImageStudioColor? = nil) -> CGImage {
        let ctx = makeRGBAContext(width: max(1, width), height: max(1, height), colorSpace: colorSpace)!
        if let fill {
            ctx.setFillColor(fill.cgColor)
            ctx.fill(CGRect(x: 0, y: 0, width: max(1, width), height: max(1, height)))
        }
        return ctx.makeImage()!
    }

    /// Encodes CGImage losslessly to PNG while preserving alpha transparency and embedded ICC color profile.
    public static func encodePNG(_ image: CGImage) throws -> Data {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
            throw ImageStudioError.encodingFailed
        }
        CGImageDestinationAddImage(dest, image, [
            kCGImagePropertyOrientation: 1,
        ] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else {
            throw ImageStudioError.encodingFailed
        }
        return data as Data
    }

    /// Reads raw unpremultiplied RGBA8 bytes (top-left origin, 4 bytes/pixel) from a CGImage.
    public static func extractRGBABytes(from image: CGImage) -> [UInt8] {
        let w = image.width
        let h = image.height
        guard w > 0, h > 0 else { return [] }
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let space = image.colorSpace?.model == .rgb ? (image.colorSpace ?? defaultColorSpace()) : defaultColorSpace()
        guard let ctx = CGContext(
            data: &bytes,
            width: w,
            height: h,
            bitsPerComponent: 8,
            bytesPerRow: w * 4,
            space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return bytes }
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        // Unpremultiply so RGB values stay exact for pixel operations (eyedropper/fill/grading)
        for i in stride(from: 0, to: bytes.count, by: 4) {
            let a = Int(bytes[i + 3])
            if a > 0 && a < 255 {
                bytes[i] = UInt8(min(255, (Int(bytes[i]) * 255 + a / 2) / a))
                bytes[i + 1] = UInt8(min(255, (Int(bytes[i + 1]) * 255 + a / 2) / a))
                bytes[i + 2] = UInt8(min(255, (Int(bytes[i + 2]) * 255 + a / 2) / a))
            }
        }
        return bytes
    }

    /// Builds a CGImage from unpremultiplied RGBA8 bytes (top-left origin).
    public static func makeImage(fromRGBABytes bytes: [UInt8], width: Int, height: Int, colorSpace: CGColorSpace? = nil) -> CGImage? {
        guard width > 0, height > 0, bytes.count == width * height * 4 else { return nil }
        var premul = bytes
        for i in stride(from: 0, to: premul.count, by: 4) {
            let a = Int(premul[i + 3])
            if a < 255 {
                premul[i] = UInt8((Int(premul[i]) * a + 127) / 255)
                premul[i + 1] = UInt8((Int(premul[i + 1]) * a + 127) / 255)
                premul[i + 2] = UInt8((Int(premul[i + 2]) * a + 127) / 255)
            }
        }
        let space = colorSpace ?? defaultColorSpace()
        guard let ctx = CGContext(
            data: &premul,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        return ctx.makeImage()
    }

    public static func resizeImage(_ image: CGImage, toWidth width: Int, height: Int) -> CGImage {
        let w = max(1, width)
        let h = max(1, height)
        if image.width == w && image.height == h { return image }
        let space = image.colorSpace?.model == .rgb ? (image.colorSpace ?? defaultColorSpace()) : defaultColorSpace()
        guard let ctx = makeRGBAContext(width: w, height: h, colorSpace: space) else { return image }
        ctx.interpolationQuality = .high
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        return ctx.makeImage() ?? image
    }
}

// MARK: - Layer & Document Snapshot Model

public struct ImageStudioLayer: Identifiable, @unchecked Sendable {
    public let id: String
    public var name: String
    public var pixels: CGImage
    public var x: Int
    public var y: Int
    public var visible: Bool
    public var locked: Bool
    public var opacity: Double // 0...1
    public var blendMode: ImageStudioBlendMode
    public var isMaskLayer: Bool

    public init(
        id: String = UUID().uuidString,
        name: String,
        pixels: CGImage,
        x: Int = 0,
        y: Int = 0,
        visible: Bool = true,
        locked: Bool = false,
        opacity: Double = 1.0,
        blendMode: ImageStudioBlendMode = .normal,
        isMaskLayer: Bool = false
    ) {
        self.id = id
        self.name = name
        self.pixels = pixels
        self.x = x
        self.y = y
        self.visible = visible
        self.locked = locked
        self.opacity = max(0, min(1, opacity))
        self.blendMode = blendMode
        self.isMaskLayer = isMaskLayer
    }

    public var width: Int { pixels.width }
    public var height: Int { pixels.height }
}

public struct ImageStudioFinishingState: Equatable, Sendable {
    public var grading: ImageStudioColorGradingParams
    public var lut: CubeLutState?
    public var reference: ReferenceColorTransfer?
    public var outpaint: ImageStudioOutpaintExpand

    public init(grading: ImageStudioColorGradingParams = .default, lut: CubeLutState? = nil,
                reference: ReferenceColorTransfer? = nil, outpaint: ImageStudioOutpaintExpand = .zero) {
        self.grading = grading
        self.lut = lut
        self.reference = reference
        self.outpaint = outpaint
    }
}

public struct ImageStudioSnapshot: @unchecked Sendable {
    public var width: Int
    public var height: Int
    fileprivate var revision = UUID()
    fileprivate var finishing = ImageStudioFinishingState()
    public var layers: [ImageStudioLayer]
    public var activeLayerId: String
    public var isSketch: Bool
    public var colorProfileName: String

    public init(
        width: Int,
        height: Int,
        layers: [ImageStudioLayer],
        activeLayerId: String,
        isSketch: Bool = false,
        colorProfileName: String = "sRGB"
    ) {
        self.width = max(1, width)
        self.height = max(1, height)
        self.layers = layers
        self.activeLayerId = activeLayerId
        self.isSketch = isSketch
        self.colorProfileName = colorProfileName
    }

    public var activeLayer: ImageStudioLayer? {
        layers.first(where: { $0.id == activeLayerId }) ?? layers.last
    }

    public var activeLayerIndex: Int? {
        layers.firstIndex(where: { $0.id == activeLayerId })
    }
}

// MARK: - Shape Recognition Helper (RDP simplification matching Electron nodeCanvasShapes.ts)

public struct RecognizedShapeResult: Equatable, Sendable {
    public let kind: ImageStudioShapeKind
    public let frame: CGRect
    public let startPoint: CGPoint
    public let endPoint: CGPoint
    public let sides: Int
}

public enum ImageStudioShapeRecognizer {
    private static func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat {
        hypot(a.x - b.x, a.y - b.y)
    }

    private static func segmentDistance(_ p: CGPoint, _ a: CGPoint, _ b: CGPoint) -> CGFloat {
        let len = distance(a, b)
        if len < 1e-5 { return distance(p, a) }
        let t = max(0, min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (len * len)))
        return distance(p, CGPoint(x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y)))
    }

    private static func simplify(_ points: [CGPoint], tolerance: CGFloat) -> [CGPoint] {
        guard points.count > 2 else { return points }
        let first = points.first!
        let last = points.last!
        var split = -1
        var maxDist = tolerance
        for i in 1..<(points.count - 1) {
            let d = segmentDistance(points[i], first, last)
            if d > maxDist {
                maxDist = d
                split = i
            }
        }
        if split < 0 { return [first, last] }
        let left = simplify(Array(points[0...split]), tolerance: tolerance)
        let right = simplify(Array(points[split..<points.count]), tolerance: tolerance)
        return Array(left.dropLast()) + right
    }

    public static func recognize(points: [CGPoint]) -> RecognizedShapeResult? {
        guard points.count >= 2 else { return nil }
        let minX = points.map(\.x).min() ?? 0
        let maxX = points.map(\.x).max() ?? 0
        let minY = points.map(\.y).min() ?? 0
        let maxY = points.map(\.y).max() ?? 0
        let w = max(2, maxX - minX)
        let h = max(2, maxY - minY)
        let frame = CGRect(x: minX, y: minY, width: w, height: h)
        let diag = hypot(w, h)
        let first = points.first!
        let last = points.last!

        // Straight line detection
        if diag > 8,
           distance(first, last) > diag * 0.78,
           points.allSatisfy({ segmentDistance($0, first, last) < diag * 0.08 }) {
            return RecognizedShapeResult(kind: .line, frame: frame, startPoint: first, endPoint: last, sides: 0)
        }

        // Closed shape analysis
        let closed = distance(first, last) < max(28, diag * 0.35)
        if closed && points.count >= 6 {
            let cx = frame.midX
            let cy = frame.midY
            let rx = max(1, w / 2)
            let ry = max(1, h / 2)
            let ellipseErr = points.reduce(CGFloat(0)) { acc, pt in
                let nx = (pt.x - cx) / rx
                let ny = (pt.y - cy) / ry
                return acc + abs(hypot(nx, ny) - 1.0)
            } / CGFloat(points.count)

            if ellipseErr < 0.16 {
                return RecognizedShapeResult(kind: .ellipse, frame: frame, startPoint: first, endPoint: last, sides: 0)
            }

            let simplified = simplify(points, tolerance: max(3, diag * 0.065))
            let vertexCount = simplified.count - (distance(simplified.first!, simplified.last!) < diag * 0.2 ? 1 : 0)
            if vertexCount == 3 {
                return RecognizedShapeResult(kind: .polygon, frame: frame, startPoint: first, endPoint: last, sides: 3)
            }
            if vertexCount == 4 {
                return RecognizedShapeResult(kind: .rectangle, frame: frame, startPoint: first, endPoint: last, sides: 4)
            }
            if vertexCount >= 5 && vertexCount <= 8 {
                return RecognizedShapeResult(kind: .polygon, frame: frame, startPoint: first, endPoint: last, sides: vertexCount)
            }
        }

        return RecognizedShapeResult(kind: .rectangle, frame: frame, startPoint: first, endPoint: last, sides: 4)
    }
}

// MARK: - Complete Stateful Multi-Layer Studio Document Engine

public final class ImageStudioDocument: @unchecked Sendable {
    public static let maskLayerName = "蒙版层"

    public private(set) var snapshot: ImageStudioSnapshot
    public private(set) var history: [ImageStudioSnapshot]
    public private(set) var historyIndex: Int
    public var selection: ImageStudioSelectionMask?
    public var activeTransform: (layerId: String, source: CGImage, frame: ImageStudioTransformFrame)?
    private var lastCoalescedEdit: (key: String, at: ContinuousClock.Instant)?
    public var finishing: ImageStudioFinishingState { snapshot.finishing }
    public var colorGrading: ImageStudioColorGradingParams {
        get { finishing.grading }
        set { snapshot.finishing.grading = newValue; history[historyIndex] = snapshot }
    }
    public var outpaintExpand: ImageStudioOutpaintExpand {
        get { finishing.outpaint }
        set { snapshot.finishing.outpaint = newValue; history[historyIndex] = snapshot }
    }
    public var cubeLut: CubeLutState? {
        get { finishing.lut }
        set { snapshot.finishing.lut = newValue; history[historyIndex] = snapshot }
    }
    public var refTransfer: ReferenceColorTransfer? {
        get { finishing.reference }
        set { snapshot.finishing.reference = newValue; history[historyIndex] = snapshot }
    }
    public let originalSourceData: Data?
    public let sourceEXIFOrientation: Int

    public var revision: UUID { snapshot.revision }
    public var canUndo: Bool { historyIndex > 0 }
    public var canRedo: Bool { historyIndex + 1 < history.count }
    public var width: Int { snapshot.width }
    public var height: Int { snapshot.height }
    public var colorSpace: CGColorSpace { ImageStudioCodec.colorSpace(named: snapshot.colorProfileName) }

    public init(snapshot: ImageStudioSnapshot, originalSourceData: Data? = nil, sourceEXIFOrientation: Int = 1) {
        self.snapshot = snapshot
        self.history = [snapshot]
        self.historyIndex = 0
        self.originalSourceData = originalSourceData
        self.sourceEXIFOrientation = sourceEXIFOrientation
    }

    /// Creates a blank sketch canvas (default 768x768 white canvas matching Electron).
    public static func blankSketch(width: Int = 768, height: Int = 768) -> ImageStudioDocument {
        let w = min(max(64, width), 2048)
        let h = min(max(64, height), 2048)
        let empty = ImageStudioCodec.makeEmptyImage(width: w, height: h)
        let layer = ImageStudioLayer(name: "草图层 1", pixels: empty)
        let snap = ImageStudioSnapshot(width: w, height: h, layers: [layer], activeLayerId: layer.id, isSketch: true, colorProfileName: "sRGB")
        return ImageStudioDocument(snapshot: snap)
    }

    /// Creates a document from a single image Data, preserving EXIF orientation, alpha, and ICC color profile.
    public static func fromImageData(_ data: Data, layerName: String = "底图") throws -> ImageStudioDocument {
        let decoded = try ImageStudioCodec.decodeImage(from: data)
        let baseLayer = ImageStudioLayer(name: layerName, pixels: decoded.cgImage)
        let paintLayer = ImageStudioLayer(
            name: "图层 1",
            pixels: ImageStudioCodec.makeEmptyImage(width: decoded.width, height: decoded.height, colorSpace: ImageStudioCodec.colorSpace(named: decoded.colorProfileName))
        )
        let snap = ImageStudioSnapshot(
            width: decoded.width,
            height: decoded.height,
            layers: [baseLayer, paintLayer],
            activeLayerId: paintLayer.id,
            isSketch: false,
            colorProfileName: decoded.colorProfileName
        )
        return ImageStudioDocument(snapshot: snap, originalSourceData: data, sourceEXIFOrientation: decoded.sourceEXIFOrientation)
    }

    /// Creates a multi-layer document for "图层融合" from multiple selected image payloads.
    public static func fromMultipleImages(_ items: [(name: String, data: Data)]) throws -> ImageStudioDocument {
        guard !items.isEmpty else { return blankSketch() }
        var decodedItems: [(name: String, img: DecodedStudioImage)] = []
        for item in items {
            let dec = try ImageStudioCodec.decodeImage(from: item.data)
            decodedItems.append((item.name, dec))
        }
        let canvasW = min(ImageStudioCodec.maxImageSide, decodedItems.map(\.img.width).max() ?? 1024)
        let canvasH = min(ImageStudioCodec.maxImageSide, decodedItems.map(\.img.height).max() ?? 1024)
        guard ImageStudioCodec.supportsCanvas(width: canvasW, height: canvasH) else {
            throw ImageStudioError.exceedsSizeLimit(width: canvasW, height: canvasH)
        }
        let profile = decodedItems.first?.img.colorProfileName ?? "sRGB"

        var layers: [ImageStudioLayer] = []
        for (idx, item) in decodedItems.enumerated() {
            let offsetX = (canvasW - item.img.width) / 2
            let offsetY = (canvasH - item.img.height) / 2
            layers.append(ImageStudioLayer(
                name: item.name.isEmpty ? "图层 \(idx + 1)" : item.name,
                pixels: item.img.cgImage,
                x: offsetX,
                y: offsetY
            ))
        }
        let snap = ImageStudioSnapshot(
            width: canvasW,
            height: canvasH,
            layers: layers,
            activeLayerId: layers.last!.id,
            isSketch: false,
            colorProfileName: profile
        )
        return ImageStudioDocument(snapshot: snap, originalSourceData: items.first?.data)
    }

    // MARK: - History Management

    public func commitSnapshot(_ proposed: ImageStudioSnapshot) {
        commitSnapshot(proposed, coalescing: nil)
    }

    private func commitSnapshot(_ proposed: ImageStudioSnapshot, coalescing key: String?) {
        var next = proposed
        next.revision = UUID()
        let now = ContinuousClock.now
        let canCoalesce = key != nil && key == lastCoalescedEdit?.key &&
            lastCoalescedEdit.map { $0.at.duration(to: now) < .milliseconds(350) } == true
        lastCoalescedEdit = key.map { ($0, now) }
        if canCoalesce && historyIndex == history.count - 1 {
            history[historyIndex] = next
            snapshot = next
            return
        }
        if historyIndex + 1 < history.count {
            history.removeSubrange((historyIndex + 1)..<history.count)
        }
        history.append(next)
        // Enforce bounded history (max 24 steps, and cap large 4K/8K stacks to avoid memory spikes)
        let maxSteps = (next.width * next.height > 8_000_000) ? 10 : 24
        if history.count > maxSteps {
            history.removeFirst(history.count - maxSteps)
        }
        historyIndex = history.count - 1
        snapshot = next
    }

    @discardableResult
    public func undo() -> Bool {
        guard canUndo else { return false }
        lastCoalescedEdit = nil
        activeTransform = nil
        historyIndex -= 1
        snapshot = history[historyIndex]
        if let sel = selection, sel.width != snapshot.width || sel.height != snapshot.height {
            selection = nil
        }
        return true
    }

    @discardableResult
    public func redo() -> Bool {
        guard canRedo else { return false }
        lastCoalescedEdit = nil
        activeTransform = nil
        historyIndex += 1
        snapshot = history[historyIndex]
        if let sel = selection, sel.width != snapshot.width || sel.height != snapshot.height {
            selection = nil
        }
        return true
    }

    // MARK: - Compositor (All 15 CGBlendModes + Transform + Optional Mask Tint)

    public func renderComposite(
        includeMaskOverlay: Bool = false,
        excludeMaskLayer: Bool = false,
        applyGrading: Bool = false,
        cubeLut: CubeLutState? = nil,
        refTransfer: ReferenceColorTransfer? = nil
    ) -> CGImage {
        let w = snapshot.width
        let h = snapshot.height
        let space = colorSpace
        guard let ctx = ImageStudioCodec.makeRGBAContext(width: w, height: h, colorSpace: space) else {
            return ImageStudioCodec.makeEmptyImage(width: w, height: h, colorSpace: space)
        }

        if snapshot.isSketch {
            ctx.setFillColor(ImageStudioColor(r: 1, g: 1, b: 1, a: 1).cgColor)
            ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        }

        for layer in snapshot.layers {
            if !layer.visible { continue }
            if excludeMaskLayer && (layer.isMaskLayer || layer.name == Self.maskLayerName) { continue }
            if !includeMaskOverlay && (layer.isMaskLayer || layer.name == Self.maskLayerName) { continue }

            ctx.saveGState()
            ctx.setAlpha(CGFloat(layer.opacity))
            ctx.setBlendMode(layer.blendMode.cgBlendMode)

            if let tf = activeTransform, tf.layerId == layer.id {
                drawTransformedImage(tf.source, frame: tf.frame, in: ctx, canvasHeight: h)
            } else {
                // Convert top-left layer offset (x, y) into CGContext bottom-left coordinates
                let cgY = CGFloat(h - layer.y - layer.height)
                ctx.draw(layer.pixels, in: CGRect(x: CGFloat(layer.x), y: cgY, width: CGFloat(layer.width), height: CGFloat(layer.height)))
            }
            ctx.restoreGState()
        }

        let base = ctx.makeImage() ?? ImageStudioCodec.makeEmptyImage(width: w, height: h, colorSpace: space)
        let effectiveLut = cubeLut ?? self.cubeLut
        let effectiveReference = refTransfer ?? self.refTransfer
        if applyGrading && (!colorGrading.isIdentity || effectiveLut != nil || effectiveReference != nil) {
            return ImageStudioColorEngine.applyGrading(
                to: base,
                params: colorGrading,
                cubeLut: effectiveLut,
                refTransfer: effectiveReference
            )
        }
        return base
    }

    private func drawTransformedImage(_ image: CGImage, frame: ImageStudioTransformFrame, in ctx: CGContext, canvasHeight: Int) {
        let cx = frame.x + frame.width / 2
        let cyTop = frame.y + frame.height / 2
        let cyCG = CGFloat(canvasHeight) - cyTop
        ctx.saveGState()
        ctx.translateBy(x: cx, y: cyCG)
        // Positive rotationRadians rotates clockwise in top-left screen coords => negative in CG bottom-left coords
        ctx.rotate(by: -frame.rotationRadians)
        ctx.scaleBy(x: frame.flipHorizontal ? -1 : 1, y: frame.flipVertical ? -1 : 1)
        ctx.draw(image, in: CGRect(x: -frame.width / 2, y: -frame.height / 2, width: frame.width, height: frame.height))
        ctx.restoreGState()
    }

    // MARK: - Layer Operations

    @discardableResult
    public func addEmptyLayer(name: String? = nil, isMask: Bool = false) -> ImageStudioLayer {
        let nextIndex = snapshot.layers.count + 1
        let layerName = name ?? (isMask ? Self.maskLayerName : "图层 \(nextIndex)")
        let empty = ImageStudioCodec.makeEmptyImage(width: snapshot.width, height: snapshot.height, colorSpace: colorSpace)
        let layer = ImageStudioLayer(name: layerName, pixels: empty, opacity: isMask ? 0.58 : 1.0, isMaskLayer: isMask)
        var next = snapshot
        next.layers.append(layer)
        next.activeLayerId = layer.id
        commitSnapshot(next)
        return layer
    }

    @discardableResult
    public func ensureMaskLayer() -> ImageStudioLayer {
        if let existing = snapshot.layers.first(where: { $0.isMaskLayer || $0.name == Self.maskLayerName }) {
            var next = snapshot
            next.activeLayerId = existing.id
            snapshot = next
            history[historyIndex] = next
            return existing
        }
        let pixels = ImageStudioCodec.makeEmptyImage(width: width, height: height, colorSpace: colorSpace)
        let layer = ImageStudioLayer(name: Self.maskLayerName, pixels: pixels, opacity: 0.58, isMaskLayer: true)
        snapshot.layers.append(layer)
        snapshot.activeLayerId = layer.id
        history[historyIndex] = snapshot
        return layer
    }

    public func clearMaskLayer() {
        guard let idx = snapshot.layers.firstIndex(where: { $0.isMaskLayer || $0.name == Self.maskLayerName }) else { return }
        var next = snapshot
        next.layers[idx].pixels = ImageStudioCodec.makeEmptyImage(width: snapshot.width, height: snapshot.height, colorSpace: colorSpace)
        commitSnapshot(next)
    }

    public func maskOverlay() -> CGImage? {
        snapshot.layers.first(where: { $0.isMaskLayer || $0.name == Self.maskLayerName })
            .map { normalizedFullCanvasPixels(for: $0) }
    }

    public func hasMaskPaintPixels() -> Bool {
        guard let mask = maskOverlay() else { return false }
        return Self.containsMaskPaint(ImageStudioCodec.extractRGBABytes(from: mask))
    }

    private static func containsMaskPaint(_ bytes: [UInt8]) -> Bool {
        for i in stride(from: 3, to: bytes.count, by: 4) {
            if bytes[i] > 8 { return true }
        }
        return false
    }

    public func selectLayer(_ id: String) {
        guard snapshot.layers.contains(where: { $0.id == id }) else { return }
        activeTransform = nil
        snapshot.activeLayerId = id
        history[historyIndex] = snapshot
    }

    public func toggleLayerVisibility(_ id: String) {
        guard let idx = snapshot.layers.firstIndex(where: { $0.id == id }) else { return }
        var next = snapshot
        next.layers[idx].visible.toggle()
        commitSnapshot(next)
    }

    public func toggleLayerLock(_ id: String) {
        guard let idx = snapshot.layers.firstIndex(where: { $0.id == id }) else { return }
        var next = snapshot
        next.layers[idx].locked.toggle()
        commitSnapshot(next)
    }

    public func renameLayer(_ id: String, to newName: String) {
        let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let idx = snapshot.layers.firstIndex(where: { $0.id == id }) else { return }
        var next = snapshot
        next.layers[idx].name = trimmed
        commitSnapshot(next)
    }

    public func setLayerOpacity(_ id: String, opacity: Double, commit: Bool = true) {
        guard let idx = snapshot.layers.firstIndex(where: { $0.id == id }) else { return }
        var next = snapshot
        next.layers[idx].opacity = max(0, min(1, opacity))
        guard next.layers[idx].opacity != snapshot.layers[idx].opacity else { return }
        if commit { commitSnapshot(next, coalescing: "opacity:\(id)") } else { snapshot = next }
    }

    public func setLayerBlendMode(_ id: String, blendMode: ImageStudioBlendMode) {
        guard let idx = snapshot.layers.firstIndex(where: { $0.id == id }) else { return }
        var next = snapshot
        next.layers[idx].blendMode = blendMode
        commitSnapshot(next)
    }

    public func duplicateLayer(_ id: String) {
        guard let idx = snapshot.layers.firstIndex(where: { $0.id == id }) else { return }
        let src = snapshot.layers[idx]
        let copy = ImageStudioLayer(
            name: "\(src.name) 副本",
            pixels: src.pixels,
            x: src.x,
            y: src.y,
            visible: src.visible,
            locked: false,
            opacity: src.opacity,
            blendMode: src.blendMode,
            isMaskLayer: false
        )
        var next = snapshot
        next.layers.insert(copy, at: idx + 1)
        next.activeLayerId = copy.id
        commitSnapshot(next)
    }

    public func deleteLayer(_ id: String) {
        guard snapshot.layers.count > 1, let idx = snapshot.layers.firstIndex(where: { $0.id == id }) else { return }
        var next = snapshot
        next.layers.remove(at: idx)
        if next.activeLayerId == id {
            next.activeLayerId = next.layers[min(idx, next.layers.count - 1)].id
        }
        commitSnapshot(next)
    }

    public func moveLayer(_ id: String, byDelta delta: Int) {
        guard let idx = snapshot.layers.firstIndex(where: { $0.id == id }) else { return }
        let target = idx + delta
        guard target != idx, target >= 0 && target < snapshot.layers.count else { return }
        var next = snapshot
        let item = next.layers.remove(at: idx)
        next.layers.insert(item, at: target)
        commitSnapshot(next)
    }

    public func moveLayer(_ id: String, toPositionOf targetId: String) {
        guard let source = snapshot.layers.firstIndex(where: { $0.id == id }),
              let target = snapshot.layers.firstIndex(where: { $0.id == targetId }) else { return }
        moveLayer(id, byDelta: target - source)
    }

    public func updateFinishing(_ finishing: ImageStudioFinishingState) {
        guard self.finishing != finishing else { return }
        var next = snapshot
        let key = self.finishing.outpaint == finishing.outpaint ? "grading" : "outpaint"
        next.finishing = finishing
        commitSnapshot(next, coalescing: key)
    }

    public func applyGrading(toMergedCanvas: Bool) throws {
        let settings = finishing
        guard !settings.grading.isIdentity || settings.lut != nil || settings.reference != nil else { return }
        var next = snapshot
        if toMergedCanvas {
            let pixels = renderComposite(applyGrading: true, cubeLut: settings.lut, refTransfer: settings.reference)
            let layer = ImageStudioLayer(name: "合并调色", pixels: pixels)
            next.layers = [layer] + next.layers.filter(\.isMaskLayer)
            next.activeLayerId = layer.id
        } else {
            let idx = try ensureEditableActiveLayerIndex()
            guard !next.layers[idx].isMaskLayer else { throw ImageStudioError.missingLayer }
            next.layers[idx].pixels = ImageStudioColorEngine.applyGrading(to: next.layers[idx].pixels,
                params: settings.grading, cubeLut: settings.lut, refTransfer: settings.reference)
        }
        next.finishing = ImageStudioFinishingState(outpaint: settings.outpaint)
        commitSnapshot(next)
    }

    public func transformCanvas(exifOrientation: Int) {
        guard [2, 4, 6, 8].contains(exifOrientation) else { return }
        let w = width
        let h = height
        var next = snapshot
        if exifOrientation == 6 || exifOrientation == 8 {
            next.width = h
            next.height = w
            next.finishing.outpaint = .zero
        }
        next.layers = next.layers.map { layer in
            var transformed = layer
            switch exifOrientation {
            case 2: transformed.x = w - layer.x - layer.width
            case 4: transformed.y = h - layer.y - layer.height
            case 6:
                transformed.x = h - layer.y - layer.height
                transformed.y = layer.x
            case 8:
                transformed.x = layer.y
                transformed.y = w - layer.x - layer.width
            default: break
            }
            transformed.pixels = ImageStudioCodec.bakeOrientation(layer.pixels, exifOrientation: exifOrientation,
                                                                   colorSpace: colorSpace)
            return transformed
        }
        activeTransform = nil
        selection = nil
        commitSnapshot(next)
    }

    public func mergeActiveLayerDown() {
        guard let idx = snapshot.activeLayerIndex, idx > 0 else { return }
        let lower = snapshot.layers[idx - 1]
        let upper = snapshot.layers[idx]
        let minX = min(lower.x, upper.x)
        let minY = min(lower.y, upper.y)
        let maxX = max(lower.x + lower.width, upper.x + upper.width)
        let maxY = max(lower.y + lower.height, upper.y + upper.height)
        let bw = max(1, maxX - minX)
        let bh = max(1, maxY - minY)
        guard ImageStudioCodec.supportsCanvas(width: bw, height: bh),
              let ctx = ImageStudioCodec.makeRGBAContext(width: bw, height: bh, colorSpace: colorSpace) else { return }

        if lower.visible && lower.opacity > 0 {
            ctx.saveGState()
            ctx.setAlpha(CGFloat(lower.opacity))
            ctx.setBlendMode(.normal)
            let cgY = CGFloat(bh - (lower.y - minY) - lower.height)
            ctx.draw(lower.pixels, in: CGRect(x: CGFloat(lower.x - minX), y: cgY, width: CGFloat(lower.width), height: CGFloat(lower.height)))
            ctx.restoreGState()
        }
        if upper.visible && upper.opacity > 0 {
            ctx.saveGState()
            ctx.setAlpha(CGFloat(upper.opacity))
            ctx.setBlendMode(upper.blendMode.cgBlendMode)
            let cgY = CGFloat(bh - (upper.y - minY) - upper.height)
            ctx.draw(upper.pixels, in: CGRect(x: CGFloat(upper.x - minX), y: cgY, width: CGFloat(upper.width), height: CGFloat(upper.height)))
            ctx.restoreGState()
        }
        guard let mergedPixels = ctx.makeImage() else { return }
        var merged = lower
        merged.pixels = mergedPixels
        merged.x = minX
        merged.y = minY
        merged.opacity = 1.0
        merged.visible = lower.visible || upper.visible
        merged.locked = false

        var next = snapshot
        next.layers.replaceSubrange((idx - 1)...idx, with: [merged])
        next.activeLayerId = merged.id
        commitSnapshot(next)
    }

    public func flattenAllLayers() {
        let flat = renderComposite(includeMaskOverlay: false, excludeMaskLayer: true, applyGrading: false)
        let layer = ImageStudioLayer(name: "合并图层", pixels: flat)
        var next = snapshot
        next.layers = [layer]
        next.activeLayerId = layer.id
        commitSnapshot(next)
    }

    public func importImageAsLayer(_ data: Data, name: String) throws {
        let decoded = try ImageStudioCodec.decodeImage(from: data)
        var img = decoded.cgImage
        if decoded.width > snapshot.width || decoded.height > snapshot.height {
            let scale = min(Double(snapshot.width) / Double(decoded.width), Double(snapshot.height) / Double(decoded.height))
            img = ImageStudioCodec.resizeImage(img, toWidth: max(1, Int(Double(decoded.width) * scale)), height: max(1, Int(Double(decoded.height) * scale)))
        }
        let ox = (snapshot.width - img.width) / 2
        let oy = (snapshot.height - img.height) / 2
        let layer = ImageStudioLayer(name: name.isEmpty ? "导入图层" : name, pixels: img, x: ox, y: oy)
        var next = snapshot
        next.layers.append(layer)
        next.activeLayerId = layer.id
        commitSnapshot(next)
    }

    // MARK: - Drawing Operations (Brush, Eraser, Shapes, Text, Fill, Gradient, Eyedropper)

    private func ensureEditableActiveLayerIndex() throws -> Int {
        guard let idx = snapshot.activeLayerIndex else { throw ImageStudioError.missingLayer }
        if snapshot.layers[idx].locked { throw ImageStudioError.layerLocked }
        return idx
    }

    /// Normalizes a layer's pixel buffer to full canvas dimensions (0, 0, width, height) so strokes & fills align cleanly.
    private func normalizedFullCanvasPixels(for layer: ImageStudioLayer) -> CGImage {
        if layer.x == 0 && layer.y == 0 && layer.width == snapshot.width && layer.height == snapshot.height {
            return layer.pixels
        }
        guard let ctx = ImageStudioCodec.makeRGBAContext(width: snapshot.width, height: snapshot.height, colorSpace: colorSpace) else {
            return layer.pixels
        }
        let cgY = CGFloat(snapshot.height - layer.y - layer.height)
        ctx.draw(layer.pixels, in: CGRect(x: CGFloat(layer.x), y: cgY, width: CGFloat(layer.width), height: CGFloat(layer.height)))
        return ctx.makeImage() ?? layer.pixels
    }

    /// Renders a smooth pressure-variable brush or eraser stroke onto the active layer (respecting active selection mask).
    public func applyBrushStroke(
        points: [ImageStudioStrokePoint],
        color: ImageStudioColor,
        opacity: Double,
        isEraser: Bool
    ) throws {
        guard !points.isEmpty else { return }
        let idx = try ensureEditableActiveLayerIndex()
        let layer = snapshot.layers[idx]
        let baseImg = normalizedFullCanvasPixels(for: layer)
        let w = snapshot.width
        let h = snapshot.height

        guard let strokeCtx = ImageStudioCodec.makeRGBAContext(width: w, height: h, colorSpace: colorSpace) else { return }
        // Draw stroke in top-left origin space
        strokeCtx.translateBy(x: 0, y: CGFloat(h))
        strokeCtx.scaleBy(x: 1, y: -1)
        let solidColor = ImageStudioColor(r: color.r, g: color.g, b: color.b, a: 1.0).cgColor
        strokeCtx.setFillColor(solidColor)
        strokeCtx.setStrokeColor(solidColor)
        strokeCtx.setLineCap(.round)
        strokeCtx.setLineJoin(.round)

        if points.count == 1 {
            let p = points[0]
            strokeCtx.fillEllipse(in: CGRect(x: p.x - p.radius, y: p.y - p.radius, width: p.radius * 2, height: p.radius * 2))
        } else {
            var prev = points[0]
            strokeCtx.fillEllipse(in: CGRect(x: prev.x - prev.radius, y: prev.y - prev.radius, width: prev.radius * 2, height: prev.radius * 2))
            for i in 1..<points.count {
                let curr = points[i]
                let dist = hypot(curr.x - prev.x, curr.y - prev.y)
                let step = max(1.0, min(prev.radius, curr.radius) * 0.35)
                let count = max(1, Int(ceil(dist / step)))
                for s in 1...count {
                    let t = CGFloat(s) / CGFloat(count)
                    let x = prev.x + (curr.x - prev.x) * t
                    let y = prev.y + (curr.y - prev.y) * t
                    let r = prev.radius + (curr.radius - prev.radius) * t
                    strokeCtx.fillEllipse(in: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2))
                }
                prev = curr
            }
        }

        guard let strokeImg = strokeCtx.makeImage() else { return }
        guard let outCtx = ImageStudioCodec.makeRGBAContext(width: w, height: h, colorSpace: colorSpace) else { return }
        outCtx.draw(baseImg, in: CGRect(x: 0, y: 0, width: w, height: h))

        if !layer.isMaskLayer, let sel = selection, sel.hasSelection, let maskImg = sel.makeCGMaskImage() {
            outCtx.clip(to: CGRect(x: 0, y: 0, width: w, height: h), mask: maskImg)
        }
        outCtx.setAlpha(CGFloat(max(0.01, min(1.0, opacity))))
        outCtx.setBlendMode(isEraser ? .destinationOut : .normal)
        outCtx.draw(strokeImg, in: CGRect(x: 0, y: 0, width: w, height: h))

        guard let resultImg = outCtx.makeImage() else { return }
        var next = snapshot
        next.layers[idx].pixels = resultImg
        next.layers[idx].x = 0
        next.layers[idx].y = 0
        commitSnapshot(next)
    }

    public func applyShape(
        kind: ImageStudioShapeKind,
        start: CGPoint,
        end: CGPoint,
        strokeColor: ImageStudioColor,
        strokeWidth: CGFloat,
        filled: Bool,
        fillColor: ImageStudioColor,
        sides: Int = 5,
        cornerRadius: CGFloat = 14
    ) throws {
        let idx = try ensureEditableActiveLayerIndex()
        let baseImg = normalizedFullCanvasPixels(for: snapshot.layers[idx])
        let w = snapshot.width
        let h = snapshot.height
        guard let outCtx = ImageStudioCodec.makeRGBAContext(width: w, height: h, colorSpace: colorSpace) else { return }
        outCtx.draw(baseImg, in: CGRect(x: 0, y: 0, width: w, height: h))
        if let sel = selection, sel.hasSelection, let maskImg = sel.makeCGMaskImage() {
            outCtx.clip(to: CGRect(x: 0, y: 0, width: w, height: h), mask: maskImg)
        }

        outCtx.translateBy(x: 0, y: CGFloat(h))
        outCtx.scaleBy(x: 1, y: -1)
        outCtx.setStrokeColor(strokeColor.cgColor)
        outCtx.setFillColor(fillColor.cgColor)
        outCtx.setLineWidth(max(1, strokeWidth))
        outCtx.setLineCap(.round)
        outCtx.setLineJoin(.round)

        outCtx.addPath(kind.path(from: start, to: end, sides: sides, cornerRadius: cornerRadius))
        if filled && kind != .line && kind != .arrow {
            outCtx.drawPath(using: .fillStroke)
        } else {
            outCtx.strokePath()
        }

        guard let resultImg = outCtx.makeImage() else { return }
        var next = snapshot
        next.layers[idx].pixels = resultImg
        next.layers[idx].x = 0
        next.layers[idx].y = 0
        commitSnapshot(next)
    }

    public func applyText(
        _ text: String,
        at point: CGPoint,
        fontSize: CGFloat,
        color: ImageStudioColor,
        bold: Bool = false
    ) throws {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let idx = try ensureEditableActiveLayerIndex()
        let baseImg = normalizedFullCanvasPixels(for: snapshot.layers[idx])
        let w = snapshot.width
        let h = snapshot.height
        guard let outCtx = ImageStudioCodec.makeRGBAContext(width: w, height: h, colorSpace: colorSpace) else { return }
        outCtx.draw(baseImg, in: CGRect(x: 0, y: 0, width: w, height: h))
        if let sel = selection, sel.hasSelection, let maskImg = sel.makeCGMaskImage() {
            outCtx.clip(to: CGRect(x: 0, y: 0, width: w, height: h), mask: maskImg)
        }

        let fontName = (bold ? "PingFangSC-Semibold" : "PingFangSC-Regular") as CFString
        let ctFont = CTFontCreateWithName(fontName, max(10, fontSize), nil)
        let lines = trimmed.components(separatedBy: .newlines)
        let lineHeight = max(14, fontSize * 1.28)
        for (i, lineStr) in lines.enumerated() {
            let attr = CFAttributedStringCreate(nil, lineStr as CFString, [
                kCTFontAttributeName: ctFont,
                kCTForegroundColorAttributeName: color.cgColor,
            ] as CFDictionary)!
            let ctLine = CTLineCreateWithAttributedString(attr)
            let baselineY = CGFloat(h) - (point.y + fontSize + CGFloat(i) * lineHeight)
            outCtx.textPosition = CGPoint(x: point.x, y: baselineY)
            CTLineDraw(ctLine, outCtx)
        }

        guard let resultImg = outCtx.makeImage() else { return }
        var next = snapshot
        next.layers[idx].pixels = resultImg
        next.layers[idx].x = 0
        next.layers[idx].y = 0
        commitSnapshot(next)
    }

    /// Contiguous flood fill (bucket) on active layer with tolerance (0...100), respecting active selection.
    public func applyFloodFill(at point: CGPoint, color: ImageStudioColor, tolerance: Int = 28) throws {
        let idx = try ensureEditableActiveLayerIndex()
        let baseImg = normalizedFullCanvasPixels(for: snapshot.layers[idx])
        let w = snapshot.width
        let h = snapshot.height
        let sx = Int(point.x.rounded())
        let sy = Int(point.y.rounded())
        guard sx >= 0, sx < w, sy >= 0, sy < h else { return }

        var bytes = ImageStudioCodec.extractRGBABytes(from: baseImg)
        let seedOff = (sy * w + sx) * 4
        let sr = Int(bytes[seedOff])
        let sg = Int(bytes[seedOff + 1])
        let sb = Int(bytes[seedOff + 2])
        let sa = Int(bytes[seedOff + 3])

        let fillR = UInt8(max(0, min(255, Int((color.r * 255).rounded()))))
        let fillG = UInt8(max(0, min(255, Int((color.g * 255).rounded()))))
        let fillB = UInt8(max(0, min(255, Int((color.b * 255).rounded()))))
        let fillA = UInt8(max(0, min(255, Int((color.a * 255).rounded()))))

        let tol = max(0, min(255, tolerance * 255 / 100))
        let selAlpha = selection?.alpha
        let hasSel = selection?.hasSelection == true

        var visited = [Bool](repeating: false, count: w * h)
        var queue = [Int]()
        queue.reserveCapacity(4096)
        let startIdx = sy * w + sx
        if hasSel, let saArr = selAlpha, saArr[startIdx] == 0 { return }
        visited[startIdx] = true
        queue.append(startIdx)
        var head = 0

        while head < queue.count {
            let curr = queue[head]
            head += 1
            let cx = curr % w
            let cy = curr / w
            let off = curr * 4

            if hasSel, let saArr = selAlpha {
                let m = Double(saArr[curr]) / 255.0
                bytes[off] = UInt8(Double(bytes[off]) * (1 - m) + Double(fillR) * m)
                bytes[off + 1] = UInt8(Double(bytes[off + 1]) * (1 - m) + Double(fillG) * m)
                bytes[off + 2] = UInt8(Double(bytes[off + 2]) * (1 - m) + Double(fillB) * m)
                bytes[off + 3] = UInt8(Double(bytes[off + 3]) * (1 - m) + Double(fillA) * m)
            } else {
                bytes[off] = fillR
                bytes[off + 1] = fillG
                bytes[off + 2] = fillB
                bytes[off + 3] = fillA
            }

            let neighbors = [
                cx > 0 ? curr - 1 : -1,
                cx + 1 < w ? curr + 1 : -1,
                cy > 0 ? curr - w : -1,
                cy + 1 < h ? curr + w : -1,
            ]
            for n in neighbors where n >= 0 && !visited[n] {
                if hasSel, let saArr = selAlpha, saArr[n] == 0 { continue }
                let no = n * 4
                let dr = abs(Int(bytes[no]) - sr)
                let dg = abs(Int(bytes[no + 1]) - sg)
                let db = abs(Int(bytes[no + 2]) - sb)
                let da = abs(Int(bytes[no + 3]) - sa)
                if max(max(dr, dg), max(db, da)) <= tol {
                    visited[n] = true
                    queue.append(n)
                }
            }
        }

        guard let resultImg = ImageStudioCodec.makeImage(fromRGBABytes: bytes, width: w, height: h, colorSpace: colorSpace) else { return }
        var next = snapshot
        next.layers[idx].pixels = resultImg
        next.layers[idx].x = 0
        next.layers[idx].y = 0
        commitSnapshot(next)
    }

    public func applyLinearGradient(start: CGPoint, end: CGPoint, startColor: ImageStudioColor, endColor: ImageStudioColor) throws {
        let idx = try ensureEditableActiveLayerIndex()
        let baseImg = normalizedFullCanvasPixels(for: snapshot.layers[idx])
        let w = snapshot.width
        let h = snapshot.height
        guard let outCtx = ImageStudioCodec.makeRGBAContext(width: w, height: h, colorSpace: colorSpace) else { return }
        outCtx.draw(baseImg, in: CGRect(x: 0, y: 0, width: w, height: h))
        if let sel = selection, sel.hasSelection, let maskImg = sel.makeCGMaskImage() {
            outCtx.clip(to: CGRect(x: 0, y: 0, width: w, height: h), mask: maskImg)
        }
        guard let gradient = CGGradient(
            colorsSpace: colorSpace,
            colors: [startColor.cgColor, endColor.cgColor] as CFArray,
            locations: [0, 1]
        ) else { return }
        let cgStart = CGPoint(x: start.x, y: CGFloat(h) - start.y)
        let cgEnd = CGPoint(x: end.x, y: CGFloat(h) - end.y)
        outCtx.drawLinearGradient(gradient, start: cgStart, end: cgEnd, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])

        guard let resultImg = outCtx.makeImage() else { return }
        var next = snapshot
        next.layers[idx].pixels = resultImg
        next.layers[idx].x = 0
        next.layers[idx].y = 0
        commitSnapshot(next)
    }

    public func sampleColor(at point: CGPoint, applyGrading: Bool = false) -> ImageStudioColor? {
        let composite = renderComposite(includeMaskOverlay: false, excludeMaskLayer: true, applyGrading: applyGrading)
        let sx = Int(point.x.rounded())
        let sy = Int(point.y.rounded())
        guard sx >= 0, sx < composite.width, sy >= 0, sy < composite.height else { return nil }
        let bytes = ImageStudioCodec.extractRGBABytes(from: composite)
        let off = (sy * composite.width + sx) * 4
        guard off + 3 < bytes.count else { return nil }
        return ImageStudioColor(
            r: Double(bytes[off]) / 255.0,
            g: Double(bytes[off + 1]) / 255.0,
            b: Double(bytes[off + 2]) / 255.0,
            a: Double(bytes[off + 3]) / 255.0
        )
    }

    // MARK: - Selection Operations (Marquee, Lasso, Magic Wand, Boolean, Feather, Delete)

    public func updateSelection(
        shape: ImageStudioSelectionShape,
        rect: CGRect,
        lassoPoints: [CGPoint] = [],
        op: ImageStudioSelectionOp = .replace,
        featherRadius: Double = 0
    ) {
        var nextMask = ImageStudioSelectionMask.fromShape(width: snapshot.width, height: snapshot.height, shape: shape, rect: rect, lassoPoints: lassoPoints)
        if featherRadius > 0.5 {
            nextMask = nextMask.feathered(radius: featherRadius)
        }
        if let existing = selection, op != .replace {
            selection = existing.combined(with: nextMask, op: op)
        } else {
            selection = nextMask.hasSelection ? nextMask : nil
        }
    }

    public func applyMagicWand(
        at point: CGPoint,
        tolerance: Int = 28,
        contiguous: Bool = true,
        op: ImageStudioSelectionOp = .replace,
        featherRadius: Double = 0
    ) {
        let composite = renderComposite(includeMaskOverlay: false, excludeMaskLayer: true)
        let w = composite.width
        let h = composite.height
        let sx = Int(point.x.rounded())
        let sy = Int(point.y.rounded())
        guard sx >= 0, sx < w, sy >= 0, sy < h else { return }

        let bytes = ImageStudioCodec.extractRGBABytes(from: composite)
        let seedOff = (sy * w + sx) * 4
        let sr = Int(bytes[seedOff])
        let sg = Int(bytes[seedOff + 1])
        let sb = Int(bytes[seedOff + 2])
        let sa = Int(bytes[seedOff + 3])
        let tol = max(0, min(255, tolerance * 255 / 100))

        var maskAlpha = [UInt8](repeating: 0, count: w * h)
        if contiguous {
            var visited = [Bool](repeating: false, count: w * h)
            var queue = [sy * w + sx]
            visited[sy * w + sx] = true
            var head = 0
            while head < queue.count {
                let curr = queue[head]
                head += 1
                maskAlpha[curr] = 255
                let cx = curr % w
                let cy = curr / w
                let neighbors = [
                    cx > 0 ? curr - 1 : -1,
                    cx + 1 < w ? curr + 1 : -1,
                    cy > 0 ? curr - w : -1,
                    cy + 1 < h ? curr + w : -1,
                ]
                for n in neighbors where n >= 0 && !visited[n] {
                    let no = n * 4
                    let diff = max(
                        max(abs(Int(bytes[no]) - sr), abs(Int(bytes[no + 1]) - sg)),
                        max(abs(Int(bytes[no + 2]) - sb), abs(Int(bytes[no + 3]) - sa))
                    )
                    if diff <= tol {
                        visited[n] = true
                        queue.append(n)
                    }
                }
            }
        } else {
            for idx in 0..<(w * h) {
                let off = idx * 4
                let diff = max(
                    max(abs(Int(bytes[off]) - sr), abs(Int(bytes[off + 1]) - sg)),
                    max(abs(Int(bytes[off + 2]) - sb), abs(Int(bytes[off + 3]) - sa))
                )
                if diff <= tol { maskAlpha[idx] = 255 }
            }
        }

        var nextMask = ImageStudioSelectionMask(width: w, height: h, alpha: maskAlpha)
        if featherRadius > 0.5 {
            nextMask = nextMask.feathered(radius: featherRadius)
        }
        if let existing = selection, op != .replace {
            selection = existing.combined(with: nextMask, op: op)
        } else {
            selection = nextMask.hasSelection ? nextMask : nil
        }
    }

    public func invertSelection() {
        guard let sel = selection, sel.hasSelection else { return }
        selection = sel.inverted()
    }

    public func clearSelection() {
        selection = nil
    }

    public func deleteSelectionPixels() throws {
        guard let sel = selection, sel.hasSelection else { return }
        let idx = try ensureEditableActiveLayerIndex()
        let baseImg = normalizedFullCanvasPixels(for: snapshot.layers[idx])
        var bytes = ImageStudioCodec.extractRGBABytes(from: baseImg)
        for p in 0..<(snapshot.width * snapshot.height) {
            let m = Int(sel.alpha[p])
            if m > 0 {
                let off = p * 4
                let remaining = (Int(bytes[off + 3]) * (255 - m) + 127) / 255
                bytes[off + 3] = UInt8(max(0, min(255, remaining)))
            }
        }
        guard let resultImg = ImageStudioCodec.makeImage(fromRGBABytes: bytes, width: snapshot.width, height: snapshot.height, colorSpace: colorSpace) else { return }
        var next = snapshot
        next.layers[idx].pixels = resultImg
        next.layers[idx].x = 0
        next.layers[idx].y = 0
        commitSnapshot(next)
    }

    // MARK: - Free Transform (⌘T)

    public func beginFreeTransform() throws {
        let idx = try ensureEditableActiveLayerIndex()
        let layer = snapshot.layers[idx]
        let frame = ImageStudioTransformFrame(
            x: CGFloat(layer.x),
            y: CGFloat(layer.y),
            width: CGFloat(layer.width),
            height: CGFloat(layer.height)
        )
        activeTransform = (layerId: layer.id, source: layer.pixels, frame: frame)
    }

    public func updateFreeTransform(_ frame: ImageStudioTransformFrame) {
        guard let current = activeTransform else { return }
        activeTransform = (layerId: current.layerId, source: current.source, frame: frame)
    }

    public func cancelFreeTransform() {
        activeTransform = nil
    }

    public func commitFreeTransform() {
        guard let tf = activeTransform,
              let idx = snapshot.layers.firstIndex(where: { $0.id == tf.layerId }) else {
            activeTransform = nil
            return
        }
        let w = snapshot.width
        let h = snapshot.height
        guard let ctx = ImageStudioCodec.makeRGBAContext(width: w, height: h, colorSpace: colorSpace) else {
            activeTransform = nil
            return
        }
        ctx.interpolationQuality = .high
        drawTransformedImage(tf.source, frame: tf.frame, in: ctx, canvasHeight: h)
        activeTransform = nil
        guard let baked = ctx.makeImage() else { return }
        var next = snapshot
        next.layers[idx].pixels = baked
        next.layers[idx].x = 0
        next.layers[idx].y = 0
        commitSnapshot(next)
    }

    // MARK: - Crop & Canvas/Image/Layer Resize

    public func applyCrop(_ cropRect: ImageStudioCropRect) {
        let clamped = cropRect.clamped(maxWidth: snapshot.width, maxHeight: snapshot.height)
        var next = snapshot
        next.width = clamped.width
        next.height = clamped.height
        next.layers = snapshot.layers.map { layer in
            var copy = layer
            guard let ctx = ImageStudioCodec.makeRGBAContext(width: clamped.width, height: clamped.height, colorSpace: colorSpace) else {
                copy.x -= clamped.x
                copy.y -= clamped.y
                return copy
            }
            let relX = layer.x - clamped.x
            let relY = layer.y - clamped.y
            let cgY = CGFloat(clamped.height - relY - layer.height)
            ctx.draw(layer.pixels, in: CGRect(x: CGFloat(relX), y: cgY, width: CGFloat(layer.width), height: CGFloat(layer.height)))
            if let croppedImg = ctx.makeImage() {
                copy.pixels = croppedImg
                copy.x = 0
                copy.y = 0
            }
            return copy
        }
        selection = nil
        activeTransform = nil
        commitSnapshot(next)
    }

    public func resizeCanvas(width newW: Int, height newH: Int, anchor: ImageStudioAnchor = .center) throws {
        let w = max(16, newW)
        let h = max(16, newH)
        if !ImageStudioCodec.supportsCanvas(width: w, height: h) {
            throw ImageStudioError.exceedsSizeLimit(width: w, height: h)
        }
        let dx: Int
        let dy: Int
        switch anchor {
        case .topLeft, .middleLeft, .bottomLeft: dx = 0
        case .topCenter, .center, .bottomCenter: dx = (w - snapshot.width) / 2
        case .topRight, .middleRight, .bottomRight: dx = w - snapshot.width
        }
        switch anchor {
        case .topLeft, .topCenter, .topRight: dy = 0
        case .middleLeft, .center, .middleRight: dy = (h - snapshot.height) / 2
        case .bottomLeft, .bottomCenter, .bottomRight: dy = h - snapshot.height
        }

        var next = snapshot
        next.width = w
        next.height = h
        next.layers = snapshot.layers.map { layer in
            var copy = layer
            copy.x += dx
            copy.y += dy
            return copy
        }
        selection = nil
        commitSnapshot(next)
    }

    public func resizeImage(width newW: Int, height newH: Int) throws {
        let w = max(16, newW)
        let h = max(16, newH)
        if !ImageStudioCodec.supportsCanvas(width: w, height: h) {
            throw ImageStudioError.exceedsSizeLimit(width: w, height: h)
        }
        let sx = Double(w) / Double(max(1, snapshot.width))
        let sy = Double(h) / Double(max(1, snapshot.height))
        var next = snapshot
        next.width = w
        next.height = h
        next.layers = try snapshot.layers.map { layer in
            var copy = layer
            let lw = max(1, Int((Double(layer.width) * sx).rounded()))
            let lh = max(1, Int((Double(layer.height) * sy).rounded()))
            guard ImageStudioCodec.supportsCanvas(width: lw, height: lh) else {
                throw ImageStudioError.exceedsSizeLimit(width: lw, height: lh)
            }
            copy.pixels = ImageStudioCodec.resizeImage(layer.pixels, toWidth: lw, height: lh)
            copy.x = Int((Double(layer.x) * sx).rounded())
            copy.y = Int((Double(layer.y) * sy).rounded())
            return copy
        }
        selection = nil
        commitSnapshot(next)
    }

    public func resizeActiveLayer(width newW: Int, height newH: Int) throws {
        let idx = try ensureEditableActiveLayerIndex()
        let w = max(1, newW)
        let h = max(1, newH)
        guard ImageStudioCodec.supportsCanvas(width: w, height: h) else {
            throw ImageStudioError.exceedsSizeLimit(width: w, height: h)
        }
        var next = snapshot
        next.layers[idx].pixels = ImageStudioCodec.resizeImage(next.layers[idx].pixels, toWidth: w, height: h)
        commitSnapshot(next)
    }

    // MARK: - Inpaint / Erase / Outpaint Export Pipelines

    /// Produces exact base image PNG (without mask overlay) and binary B&W mask PNG
    /// (`#ffffff` = painted region to edit/erase, `#000000` = preserved region).
    public func exportInpaintBaseAndMask(
        cubeLut: CubeLutState? = nil,
        refTransfer: ReferenceColorTransfer? = nil
    ) throws -> (basePNG: Data, maskPNG: Data, width: Int, height: Int) {
        guard let mask = maskOverlay() else { throw ImageStudioError.emptyMask }
        let maskBytes = ImageStudioCodec.extractRGBABytes(from: mask)
        guard Self.containsMaskPaint(maskBytes) else { throw ImageStudioError.emptyMask }
        let baseImg = renderComposite(
            includeMaskOverlay: false,
            excludeMaskLayer: true,
            applyGrading: true,
            cubeLut: cubeLut,
            refTransfer: refTransfer
        )
        let w = snapshot.width
        let h = snapshot.height
        var bwBytes = [UInt8](repeating: 255, count: w * h * 4)
        for p in 0..<(w * h) {
            let off = p * 4
            let painted = maskBytes[off + 3] > 8
            let val: UInt8 = painted ? 255 : 0
            bwBytes[off] = val
            bwBytes[off + 1] = val
            bwBytes[off + 2] = val
            bwBytes[off + 3] = 255
        }
        guard let bwCG = ImageStudioCodec.makeImage(fromRGBABytes: bwBytes, width: w, height: h, colorSpace: ImageStudioCodec.defaultColorSpace()) else {
            throw ImageStudioError.encodingFailed
        }
        return (
            basePNG: try ImageStudioCodec.encodePNG(baseImg),
            maskPNG: try ImageStudioCodec.encodePNG(bwCG),
            width: w,
            height: h
        )
    }

    /// Produces padded outpaint canvas PNG + exact B&W mask PNG
    /// (`#ffffff` = expanded margin region to generate, `#000000` = original preserved image rectangle).
    public func exportOutpaintBaseAndMask(
        expand: ImageStudioOutpaintExpand? = nil,
        cubeLut: CubeLutState? = nil,
        refTransfer: ReferenceColorTransfer? = nil
    ) throws -> (paddedPNG: Data, maskPNG: Data, width: Int, height: Int) {
        let exp = expand ?? outpaintExpand
        let dims = exp.outputDimensions(forWidth: snapshot.width, height: snapshot.height)
        if !ImageStudioCodec.supportsCanvas(width: dims.width, height: dims.height) {
            throw ImageStudioError.exceedsSizeLimit(width: dims.width, height: dims.height)
        }
        let baseImg = renderComposite(
            includeMaskOverlay: false,
            excludeMaskLayer: true,
            applyGrading: true,
            cubeLut: cubeLut,
            refTransfer: refTransfer
        )

        guard let paddedCtx = ImageStudioCodec.makeRGBAContext(width: dims.width, height: dims.height, colorSpace: colorSpace),
              let maskCtx = ImageStudioCodec.makeRGBAContext(width: dims.width, height: dims.height, colorSpace: ImageStudioCodec.defaultColorSpace()) else {
            throw ImageStudioError.encodingFailed
        }

        // Draw original image into padded canvas at top-left (offsetX, offsetY) => CG bottom-left y = dims.height - offsetY - snapshot.height
        let cgY = CGFloat(dims.height - dims.offsetY - snapshot.height)
        let preservedRect = CGRect(x: CGFloat(dims.offsetX), y: cgY, width: CGFloat(snapshot.width), height: CGFloat(snapshot.height))
        paddedCtx.draw(baseImg, in: preservedRect)

        // White = outpaint region, Black = preserved original rectangle
        maskCtx.setFillColor(ImageStudioColor(r: 1, g: 1, b: 1, a: 1).cgColor)
        maskCtx.fill(CGRect(x: 0, y: 0, width: dims.width, height: dims.height))
        maskCtx.setFillColor(ImageStudioColor(r: 0, g: 0, b: 0, a: 1).cgColor)
        maskCtx.fill(preservedRect)

        guard let paddedCG = paddedCtx.makeImage(), let maskCG = maskCtx.makeImage() else {
            throw ImageStudioError.encodingFailed
        }
        return (
            paddedPNG: try ImageStudioCodec.encodePNG(paddedCG),
            maskPNG: try ImageStudioCodec.encodePNG(maskCG),
            width: dims.width,
            height: dims.height
        )
    }

    public func exportFlattenedPNG(
        cubeLut: CubeLutState? = nil,
        refTransfer: ReferenceColorTransfer? = nil
    ) throws -> Data {
        let img = renderComposite(
            includeMaskOverlay: false,
            excludeMaskLayer: true,
            applyGrading: true,
            cubeLut: cubeLut,
            refTransfer: refTransfer
        )
        return try ImageStudioCodec.encodePNG(img)
    }

    public func exportActiveLayerPNG() throws -> Data {
        guard let layer = snapshot.activeLayer else { throw ImageStudioError.missingLayer }
        return try ImageStudioCodec.encodePNG(layer.pixels)
    }

    public func exportPlacedLayerPNG(trimmed: Bool) throws -> Data {
        guard let layer = snapshot.activeLayer, !layer.isMaskLayer else { throw ImageStudioError.missingLayer }
        var outputBounds = CGRect(x: 0, y: 0, width: snapshot.width, height: snapshot.height)
        if trimmed {
            let bytes = ImageStudioCodec.extractRGBABytes(from: layer.pixels)
            let xRange = max(0, -layer.x)..<max(max(0, -layer.x), min(layer.width, snapshot.width - layer.x))
            let yRange = max(0, -layer.y)..<max(max(0, -layer.y), min(layer.height, snapshot.height - layer.y))
            var minX = layer.width, minY = layer.height, maxX = -1, maxY = -1
            for y in yRange {
                for x in xRange where bytes[(y * layer.width + x) * 4 + 3] != 0 {
                    minX = min(minX, x)
                    minY = min(minY, y)
                    maxX = max(maxX, x)
                    maxY = max(maxY, y)
                }
            }
            guard maxX >= minX, maxY >= minY, layer.opacity > 0 else {
                throw ImageStudioError.emptyLayer
            }
            outputBounds = CGRect(x: layer.x + minX, y: layer.y + minY, width: maxX - minX + 1, height: maxY - minY + 1)
        }
        guard let ctx = ImageStudioCodec.makeRGBAContext(width: Int(outputBounds.width), height: Int(outputBounds.height), colorSpace: colorSpace) else {
            throw ImageStudioError.encodingFailed
        }
        ctx.setAlpha(CGFloat(layer.opacity))
        ctx.draw(layer.pixels, in: CGRect(x: CGFloat(layer.x) - outputBounds.minX,
                                         y: outputBounds.maxY - CGFloat(layer.y + layer.height),
                                         width: CGFloat(layer.width), height: CGFloat(layer.height)))
        guard let image = ctx.makeImage() else { throw ImageStudioError.encodingFailed }
        return try ImageStudioCodec.encodePNG(image)
    }
}

// MARK: - Non-Destructive .sstudio Project Persistence (ZIP Archive with Layers + Grading)

public struct ImageStudioProjectManifest: Codable, Sendable {
    public struct LayerRecord: Codable, Sendable {
        public let id: String
        public let name: String
        public let file: String
        public let x: Int
        public let y: Int
        public let visible: Bool
        public let locked: Bool
        public let opacity: Double
        public let blendMode: ImageStudioBlendMode
        public let isMaskLayer: Bool
    }

    public let formatVersion: Int
    public let width: Int
    public let height: Int
    public let isSketch: Bool
    public let colorProfileName: String
    public let activeLayerId: String
    public let layers: [LayerRecord]
    public let colorGrading: ImageStudioColorGradingParams
    public let outpaintExpand: ImageStudioOutpaintExpand
    public let cubeLut: CubeLutState?
    public let refTransfer: ReferenceColorTransfer?
    public let selectionFile: String?
}

public enum ImageStudioProjectCodec {
    public static let currentFormatVersion = 2

    public static func saveProject(_ document: ImageStudioDocument, to url: URL) throws {
        var entries: [String: ZipArchiveEntry] = [:]
        var records: [ImageStudioProjectManifest.LayerRecord] = []

        for (index, layer) in document.snapshot.layers.enumerated() {
            let fileName = "layers/layer_\(index)_\(layer.id).png"
            let png = try ImageStudioCodec.encodePNG(layer.pixels)
            entries[fileName] = ZipArchiveEntry(name: fileName, uncompressedSize: UInt32(png.count), data: png)
            records.append(ImageStudioProjectManifest.LayerRecord(
                id: layer.id,
                name: layer.name,
                file: fileName,
                x: layer.x,
                y: layer.y,
                visible: layer.visible,
                locked: layer.locked,
                opacity: layer.opacity,
                blendMode: layer.blendMode,
                isMaskLayer: layer.isMaskLayer
            ))
        }

        let selectionFile = document.selection.map { _ in "selection.alpha" }
        if let selectionFile, let selection = document.selection {
            let alpha = Data(selection.alpha)
            entries[selectionFile] = ZipArchiveEntry(name: selectionFile, uncompressedSize: UInt32(alpha.count), data: alpha)
        }
        let manifest = ImageStudioProjectManifest(
            formatVersion: currentFormatVersion,
            width: document.snapshot.width,
            height: document.snapshot.height,
            isSketch: document.snapshot.isSketch,
            colorProfileName: document.snapshot.colorProfileName,
            activeLayerId: document.snapshot.activeLayerId,
            layers: records,
            colorGrading: document.colorGrading,
            outpaintExpand: document.outpaintExpand,
            cubeLut: document.cubeLut,
            refTransfer: document.refTransfer,
            selectionFile: selectionFile
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let manifestData = try encoder.encode(manifest)
        entries["project.json"] = ZipArchiveEntry(name: "project.json", uncompressedSize: UInt32(manifestData.count), data: manifestData)

        let dir = url.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let tempURL = dir.appendingPathComponent(".tmp-\(UUID().uuidString).sstudio")
        FileManager.default.createFile(atPath: tempURL.path, contents: nil)
        do {
            let fh = try FileHandle(forWritingTo: tempURL)
            defer { try? fh.close() }
            try ZipCopyWriter.write(entries, workflow: Data(), to: fh)
            try fh.close()
            guard rename(tempURL.path, url.path) == 0 else {
                throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
            }
        } catch {
            try? FileManager.default.removeItem(at: tempURL)
            throw error
        }
    }

    public static func loadProject(from url: URL) throws -> ImageStudioDocument {
        let data = try Data(contentsOf: url)
        let entries = try ZipArchiveReader.readEntries(from: data)
        guard let manifestEntry = entries["project.json"] else {
            throw ImageStudioError.invalidProjectArchive("缺少 project.json 清单，可能是不兼容的旧版图层工程。")
        }
        let manifest: ImageStudioProjectManifest
        do {
            manifest = try JSONDecoder().decode(ImageStudioProjectManifest.self, from: manifestEntry.data)
        } catch {
            throw ImageStudioError.invalidProjectArchive("工程清单格式不兼容：\(error.localizedDescription)")
        }
        guard manifest.formatVersion <= currentFormatVersion else {
            throw ImageStudioError.invalidProjectArchive("工程版本 v\(manifest.formatVersion) 高于当前客户端支持版本。")
        }
        guard ImageStudioCodec.supportsCanvas(width: manifest.width, height: manifest.height) else {
            throw ImageStudioError.exceedsSizeLimit(width: manifest.width, height: manifest.height)
        }
        if let lut = manifest.cubeLut?.lut,
           !(2...65).contains(lut.size) || lut.domainMin.count != 3 || lut.domainMax.count != 3 ||
            lut.table.count != lut.size * lut.size * lut.size * 3 {
            throw ImageStudioError.invalidProjectArchive("工程中的 LUT 数据无效。")
        }
        let edges = manifest.outpaintExpand
        guard [edges.top, edges.right, edges.bottom, edges.left].allSatisfy({ (0...ImageStudioCodec.maxImageSide).contains($0) }) else {
            throw ImageStudioError.invalidProjectArchive("工程中的扩图边距无效。")
        }
        guard !manifest.layers.isEmpty else {
            throw ImageStudioError.invalidProjectArchive("工程中没有任何图层。")
        }

        var layers: [ImageStudioLayer] = []
        for rec in manifest.layers {
            let positionLimit = ImageStudioCodec.maxImageSide * 64
            guard (-positionLimit...positionLimit).contains(rec.x), (-positionLimit...positionLimit).contains(rec.y),
                  (0...1).contains(rec.opacity) else {
                throw ImageStudioError.invalidProjectArchive("图层位置或透明度无效：\(rec.name)")
            }
            guard let entry = entries[rec.file] else {
                throw ImageStudioError.invalidProjectArchive("缺失图层数据：\(rec.name)")
            }
            let decoded = try ImageStudioCodec.decodeImage(from: entry.data)
            layers.append(ImageStudioLayer(
                id: rec.id,
                name: rec.name,
                pixels: decoded.cgImage,
                x: rec.x,
                y: rec.y,
                visible: rec.visible,
                locked: rec.locked,
                opacity: rec.opacity,
                blendMode: rec.blendMode,
                isMaskLayer: rec.isMaskLayer
            ))
        }

        let snap = ImageStudioSnapshot(
            width: manifest.width,
            height: manifest.height,
            layers: layers,
            activeLayerId: layers.contains(where: { $0.id == manifest.activeLayerId }) ? manifest.activeLayerId : layers.last!.id,
            isSketch: manifest.isSketch,
            colorProfileName: manifest.colorProfileName
        )
        let doc = ImageStudioDocument(snapshot: snap)
        doc.colorGrading = manifest.colorGrading
        doc.outpaintExpand = manifest.outpaintExpand
        doc.cubeLut = manifest.cubeLut
        doc.refTransfer = manifest.refTransfer
        if let file = manifest.selectionFile {
            guard let alpha = entries[file]?.data, alpha.count == manifest.width * manifest.height else {
                throw ImageStudioError.invalidProjectArchive("工程中的选区数据无效。")
            }
            doc.selection = ImageStudioSelectionMask(width: manifest.width, height: manifest.height, alpha: Array(alpha))
        }
        return doc
    }
}
