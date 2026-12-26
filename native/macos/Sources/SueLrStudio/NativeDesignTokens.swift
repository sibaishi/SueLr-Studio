import AppKit
import StudioCore
import SwiftUI

/// Native design tokens mirrored from SueLr Studio's `theme.css`, `geometry.css`, `node-foundations.css`, and `nodeModality.ts`.
struct StudioPalette {
    let isDark: Bool

    // MARK: - AppKit NSColor tokens (Canvas & Nodes)

    var canvasBackgroundNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.043, green: 0.051, blue: 0.071, alpha: 1) // #0B0D12
            : NSColor(srgbRed: 0.961, green: 0.961, blue: 0.969, alpha: 1) // #F5F5F7
    }

    var gridDotNS: NSColor {
        isDark
            ? NSColor(calibratedWhite: 1.0, alpha: 0.12)
            : NSColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.12)
    }

    var nodeCardBgNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.094, green: 0.106, blue: 0.133, alpha: 1) // #181B22
            : NSColor(srgbRed: 0.992, green: 0.996, blue: 0.996, alpha: 1) // #FDFEFE
    }

    var nodeCardSoftNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.125, green: 0.141, blue: 0.176, alpha: 1) // #20242D
            : NSColor(srgbRed: 0.969, green: 0.980, blue: 0.988, alpha: 1) // #F7FAFC
    }

    var nodeBorderNS: NSColor {
        isDark
            ? NSColor(calibratedWhite: 1.0, alpha: 0.12)
            : NSColor(srgbRed: 0.106, green: 0.153, blue: 0.220, alpha: 0.12)
    }

    var nodeBorderStrongNS: NSColor {
        isDark
            ? NSColor(calibratedWhite: 1.0, alpha: 0.22)
            : NSColor(srgbRed: 0.106, green: 0.153, blue: 0.220, alpha: 0.22)
    }

    var nodeInkNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.973, green: 0.980, blue: 0.988, alpha: 0.94)
            : NSColor(srgbRed: 0.063, green: 0.094, blue: 0.153, alpha: 0.92)
    }

    var nodeMutedNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.973, green: 0.980, blue: 0.988, alpha: 0.72)
            : NSColor(srgbRed: 0.063, green: 0.094, blue: 0.153, alpha: 0.68)
    }

    var nodeFaintNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.973, green: 0.980, blue: 0.988, alpha: 0.54)
            : NSColor(srgbRed: 0.063, green: 0.094, blue: 0.153, alpha: 0.54)
    }

    var handleRingNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.055, green: 0.067, blue: 0.090, alpha: 0.95)
            : NSColor.white
    }

    var groupFillNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.125, green: 0.141, blue: 0.176, alpha: 0.42)
            : NSColor(srgbRed: 0.90, green: 0.92, blue: 0.95, alpha: 0.52)
    }

    var groupBorderNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.804, green: 0.835, blue: 0.878, alpha: 0.34)
            : NSColor(srgbRed: 0.325, green: 0.392, blue: 0.494, alpha: 0.32)
    }

    var accentNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.039, green: 0.518, blue: 1.0, alpha: 1) // #0A84FF
            : NSColor(srgbRed: 0.0, green: 0.478, blue: 1.0, alpha: 1)   // #007AFF
    }

    var successNS: NSColor {
        isDark
            ? NSColor(srgbRed: 0.188, green: 0.820, blue: 0.345, alpha: 1) // #30D158
            : NSColor(srgbRed: 0.204, green: 0.780, blue: 0.349, alpha: 1) // #34C759
    }

    var warningNS: NSColor {
        isDark
            ? NSColor(srgbRed: 1.0, green: 0.624, blue: 0.039, alpha: 1) // #FF9F0A
            : NSColor(srgbRed: 1.0, green: 0.584, blue: 0.0, alpha: 1)   // #FF9500
    }

    var dangerNS: NSColor {
        isDark
            ? NSColor(srgbRed: 1.0, green: 0.271, blue: 0.227, alpha: 1) // #FF453A
            : NSColor(srgbRed: 1.0, green: 0.231, blue: 0.188, alpha: 1) // #FF3B30
    }

    // MARK: - SwiftUI Color tokens (Chrome, Floating Pills, Inspector)

    var floatingSurface: Color {
        isDark
            ? Color(red: 0.157, green: 0.157, blue: 0.165) // #28282A matte glass
            : Color.white
    }

    var cardSurface: Color {
        isDark
            ? Color(red: 0.114, green: 0.125, blue: 0.153) // #1D2027
            : Color(red: 0.992, green: 0.996, blue: 0.996) // #FDFEFE
    }

    var inspectorBackground: Color {
        isDark
            ? Color(red: 0.075, green: 0.082, blue: 0.102)
            : Color(red: 0.965, green: 0.969, blue: 0.976)
    }

    var hairlineBorder: Color {
        isDark
            ? Color.white.opacity(0.12)
            : Color(red: 0.106, green: 0.153, blue: 0.220).opacity(0.11)
    }

    var elevationShadow: Color {
        isDark ? Color.black.opacity(0.48) : Color(red: 0.059, green: 0.090, blue: 0.165).opacity(0.12)
    }

    var accent: Color { Color(nsColor: accentNS) }
    var success: Color { Color(nsColor: successNS) }
    var warning: Color { Color(nsColor: warningNS) }
    var danger: Color { Color(nsColor: dangerNS) }

    // MARK: - Modality Colors (nodeModality.ts)

    static func modalityNSColor(for node: WorkflowNode) -> NSColor {
        if node.normalizedType == "group" {
            return groupMarkerNSColor(for: node.data["groupColor"]?.stringValue)
                ?? NSColor(srgbRed: 0.557, green: 0.557, blue: 0.576, alpha: 1) // #8E8E93
        }
        if node.normalizedType == "ai" {
            guard let mode = node.explicitAIMode else {
                return NSColor(srgbRed: 0.486, green: 0.361, blue: 0.965, alpha: 1) // untyped AI violet-indigo
            }
            switch mode {
            case .chat:  return NSColor(srgbRed: 0.231, green: 0.510, blue: 0.965, alpha: 1) // #3B82F6
            case .image: return NSColor(srgbRed: 0.545, green: 0.361, blue: 0.965, alpha: 1) // #8B5CF6
            case .video: return NSColor(srgbRed: 0.961, green: 0.620, blue: 0.043, alpha: 1) // #F59E0B
            case .audio: return NSColor(srgbRed: 0.063, green: 0.725, blue: 0.506, alpha: 1) // #10B981
            }
        }
        if let ioKind = node.ioKind {
            switch ioKind {
            case .text:  return NSColor(srgbRed: 0.231, green: 0.510, blue: 0.965, alpha: 1)
            case .image: return NSColor(srgbRed: 0.545, green: 0.361, blue: 0.965, alpha: 1)
            case .video: return NSColor(srgbRed: 0.961, green: 0.620, blue: 0.043, alpha: 1)
            case .audio: return NSColor(srgbRed: 0.063, green: 0.725, blue: 0.506, alpha: 1)
            }
        }
        return NSColor(srgbRed: 0.369, green: 0.361, blue: 0.902, alpha: 1) // #5E5CE6
    }

    static let groupColorPresets: [(id: String, title: String, color: NSColor)] = [
        ("neutral", "默认", NSColor(srgbRed: 0.557, green: 0.557, blue: 0.576, alpha: 1)),
        ("blue", "海蓝", NSColor(srgbRed: 0.231, green: 0.510, blue: 0.965, alpha: 1)),
        ("purple", "星紫", NSColor(srgbRed: 0.545, green: 0.361, blue: 0.965, alpha: 1)),
        ("amber", "琥珀", NSColor(srgbRed: 0.961, green: 0.620, blue: 0.043, alpha: 1)),
        ("emerald", "翡翠", NSColor(srgbRed: 0.063, green: 0.725, blue: 0.506, alpha: 1)),
        ("rose", "绯红", NSColor(srgbRed: 0.957, green: 0.247, blue: 0.369, alpha: 1)),
    ]

    static func groupMarkerNSColor(for id: String?) -> NSColor? {
        guard let id, id != "neutral" else { return nil }
        return groupColorPresets.first(where: { $0.id == id })?.color
    }

    static func modalityColor(for node: WorkflowNode) -> Color {
        Color(nsColor: modalityNSColor(for: node))
    }

    static func modalityTag(for node: WorkflowNode) -> String {
        if node.normalizedType == "group" { return "节点组" }
        if node.normalizedType == "ai" {
            guard let mode = node.explicitAIMode else { return "AI" }
            switch mode {
            case .chat: return "文本 AI"
            case .image: return node.aiRuntimeMode == "midjourney" ? "MJ 图像" : "图像 AI"
            case .video: return "视频 AI"
            case .audio: return "音频 AI"
            }
        }
        if let ioKind = node.ioKind {
            return "\(ioKind.title) IO"
        }
        return "IO"
    }

    static func modalitySymbol(for node: WorkflowNode) -> String {
        if node.normalizedType == "group" { return "rectangle.3.group" }
        if node.normalizedType == "ai" {
            guard let mode = node.explicitAIMode else { return "sparkles" }
            switch mode {
            case .chat: return "text.bubble"
            case .image: return "sparkles.rectangle.stack"
            case .video: return "film"
            case .audio: return "waveform"
            }
        }
        switch node.ioKind {
        case .text: return "doc.text"
        case .image: return "photo"
        case .video: return "film"
        case .audio: return "waveform"
        case nil: return "square.stack.3d.up"
        }
    }
}

struct FloatingPillSurface<Content: View>: View {
    let isDark: Bool
    var cornerRadius: CGFloat = 999
    @ViewBuilder let content: Content

    var body: some View {
        let palette = StudioPalette(isDark: isDark)
        content
            .background(palette.floatingSurface)
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .stroke(palette.hairlineBorder, lineWidth: 1)
            )
            .shadow(color: palette.elevationShadow, radius: 14, x: 0, y: 6)
    }
}

struct InspectorCard<Content: View>: View {
    let isDark: Bool
    @ViewBuilder let content: Content

    var body: some View {
        let palette = StudioPalette(isDark: isDark)
        VStack(alignment: .leading, spacing: 10) {
            content
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.cardSurface)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(palette.hairlineBorder, lineWidth: 1)
        )
    }
}

struct StatusPillBadge: View {
    let text: String
    let symbol: String
    let tint: Color

    var body: some View {
        Label(text, systemImage: symbol)
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .foregroundStyle(tint)
            .background(tint.opacity(0.14))
            .clipShape(Capsule())
    }
}
