import AppKit
import SwiftUI

// MARK: - Appearance & Edge Preferences

enum StudioThemeMode: String, CaseIterable, Identifiable {
    case system
    case dark
    case light

    var id: String { rawValue }

    var title: String {
        switch self {
        case .system: return "跟随系统"
        case .dark: return "深色"
        case .light: return "浅色"
        }
    }

    var symbol: String {
        switch self {
        case .system: return "circle.lefthalf.filled"
        case .dark: return "moon.fill"
        case .light: return "sun.max.fill"
        }
    }

    var next: StudioThemeMode {
        switch self {
        case .dark: return .light
        case .light: return .system
        case .system: return .dark
        }
    }
}

enum StudioEdgeStyle: String, CaseIterable, Identifiable {
    case bezier
    case smoothstep

    var id: String { rawValue }

    var title: String {
        switch self {
        case .bezier: return "贝塞尔曲线"
        case .smoothstep: return "平滑阶梯"
        }
    }
}

enum StudioPanMode: String, CaseIterable, Identifiable {
    case trackpad
    case zoom

    var id: String { rawValue }

    var title: String {
        switch self {
        case .trackpad: return "触控板双指平移"
        case .zoom: return "鼠标滚轮缩放"
        }
    }
}

// MARK: - Layer 1: Native Vibrancy & macOS 26 Liquid Glass Surface Container

struct StudioVisualEffectBackdrop: NSViewRepresentable {
    let material: NSVisualEffectView.Material
    let blendingMode: NSVisualEffectView.BlendingMode
    let isDark: Bool

    init(
        material: NSVisualEffectView.Material = .hudWindow,
        blendingMode: NSVisualEffectView.BlendingMode = .withinWindow,
        isDark: Bool
    ) {
        self.material = material
        self.blendingMode = blendingMode
        self.isDark = isDark
    }

    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = material
        view.blendingMode = blendingMode
        view.state = .active
        view.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
        return view
    }

    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {
        nsView.material = material
        nsView.blendingMode = blendingMode
        nsView.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
    }
}

/// Groups adjacent floating surfaces so macOS 26 Liquid Glass pills smoothly blend & share optical sampling.
struct StudioGlassGroup<Content: View>: View {
    let spacing: CGFloat
    @ViewBuilder let content: () -> Content

    init(spacing: CGFloat = 10, @ViewBuilder content: @escaping () -> Content) {
        self.spacing = spacing
        self.content = content
    }

    var body: some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) {
                content()
            }
        } else {
            content()
        }
        #else
        content()
        #endif
    }
}

/// Canonical floating surface for Layer 1 controls (toolbars, pills, quick-action bar, floating console chrome).
/// - macOS 26+: real Apple Liquid Glass (`glassEffect(.regular, in:)`) with subtle crisp contrast tint
/// - macOS 14-15: `NSVisualEffectView(.hudWindow)` + `0.5pt` top specular edge + soft elevation shadow
struct StudioFloatingSurface<Content: View>: View {
    let isDark: Bool
    let cornerRadius: CGFloat
    let interactive: Bool
    @ViewBuilder let content: () -> Content

    init(
        isDark: Bool,
        cornerRadius: CGFloat = 16,
        interactive: Bool = false,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.isDark = isDark
        self.cornerRadius = cornerRadius
        self.interactive = interactive
        self.content = content
    }

    private var isCapsule: Bool { cornerRadius >= 900 }

    var body: some View {
        let palette = StudioPalette(isDark: isDark)

        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            if isCapsule {
                content()
                    .background(
                        Capsule()
                            .fill(isDark ? Color(red: 0.11, green: 0.12, blue: 0.15).opacity(0.42) : Color.white.opacity(0.54))
                    )
                    .glassEffect(interactive ? .regular.interactive() : .regular, in: Capsule())
                    .overlay(
                        Capsule()
                            .strokeBorder(
                                LinearGradient(
                                    colors: [
                                        Color.white.opacity(isDark ? 0.22 : 0.72),
                                        Color.white.opacity(isDark ? 0.05 : 0.16),
                                    ],
                                    startPoint: .top,
                                    endPoint: .bottom
                                ),
                                lineWidth: 0.5
                            )
                            .allowsHitTesting(false)
                    )
                    .shadow(color: palette.elevationShadow, radius: 14, x: 0, y: 6)
            } else {
                let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                content()
                    .background(
                        shape
                            .fill(isDark ? Color(red: 0.11, green: 0.12, blue: 0.15).opacity(0.52) : Color.white.opacity(0.62))
                    )
                    .glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
                    .overlay(
                        shape
                            .strokeBorder(
                                LinearGradient(
                                    colors: [
                                        Color.white.opacity(isDark ? 0.20 : 0.72),
                                        Color.white.opacity(isDark ? 0.05 : 0.14),
                                    ],
                                    startPoint: .top,
                                    endPoint: .bottom
                                ),
                                lineWidth: 0.5
                            )
                            .allowsHitTesting(false)
                    )
                    .shadow(color: palette.elevationShadow, radius: 16, x: 0, y: 8)
            }
        } else {
            legacyVibrancyBody(palette: palette)
        }
        #else
        legacyVibrancyBody(palette: palette)
        #endif
    }

    @ViewBuilder
    private func legacyVibrancyBody(palette: StudioPalette) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        content()
            .background {
                ZStack {
                    StudioVisualEffectBackdrop(material: .hudWindow, blendingMode: .withinWindow, isDark: isDark)
                    (isDark ? Color(red: 0.12, green: 0.13, blue: 0.16).opacity(0.72) : Color.white.opacity(0.80))
                }
                .clipShape(shape)
            }
            .overlay(
                shape
                    .strokeBorder(
                        LinearGradient(
                            colors: [
                                Color.white.opacity(isDark ? 0.18 : 0.80),
                                palette.hairlineBorder,
                            ],
                            startPoint: .top,
                            endPoint: .bottom
                        ),
                        lineWidth: 0.75
                    )
                    .allowsHitTesting(false)
            )
            .shadow(color: palette.elevationShadow, radius: 14, x: 0, y: 6)
    }
}

// MARK: - Layer 3: Unified Native Interactive Controls (Calm Resting + Crisp Hover + 13% Soft Accent)

struct StudioIconButton: View {
    let symbol: String
    let help: String
    let isDark: Bool
    var size: CGFloat = 30
    var iconSize: CGFloat = 13.5
    var active: Bool = false
    var tint: Color? = nil
    var disabled: Bool = false
    let action: () -> Void

    @State private var hovered = false

    private var palette: StudioPalette { StudioPalette(isDark: isDark) }

    private var resolvedTint: Color {
        if disabled { return Color.secondary.opacity(0.36) }
        if active { return tint ?? palette.accent }
        if let tint { return hovered ? tint : tint.opacity(0.88) }
        return hovered ? Color.primary : Color.primary.opacity(0.78)
    }

    private var bgColor: Color {
        guard !disabled else { return .clear }
        if active {
            return (tint ?? palette.accent).opacity(hovered ? 0.20 : 0.13)
        }
        if hovered {
            return isDark ? Color.white.opacity(0.10) : Color.black.opacity(0.065)
        }
        return .clear
    }

    private var borderColor: Color {
        guard !disabled, active else { return .clear }
        return (tint ?? palette.accent).opacity(hovered ? 0.42 : 0.28)
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: iconSize, weight: active ? .semibold : .medium))
                .foregroundStyle(resolvedTint)
                .frame(width: size, height: size)
                .background(bgColor)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(borderColor, lineWidth: 0.8))
                .contentShape(Circle())
        }
        .buttonStyle(StudioPressScaleStyle())
        .disabled(disabled)
        .onHover { isOver in
            withAnimation(.easeOut(duration: 0.12)) {
                hovered = isOver
            }
        }
        .help(help)
        .accessibilityLabel(help)
    }
}

enum StudioActionVariant {
    case primary
    case tinted
    case ghost
    case destructive
}

struct StudioActionButton: View {
    let title: String
    let symbol: String?
    let isDark: Bool
    var variant: StudioActionVariant = .ghost
    var accent: Color? = nil
    var height: CGFloat = 28
    var disabled: Bool = false
    var helpText: String? = nil
    let action: () -> Void

    @State private var hovered = false

    private var palette: StudioPalette { StudioPalette(isDark: isDark) }

    private var resolvedAccent: Color {
        accent ?? palette.accent
    }

    private var foreground: Color {
        if disabled { return Color.secondary.opacity(0.42) }
        switch variant {
        case .primary: return .white
        case .tinted: return resolvedAccent
        case .ghost: return hovered ? Color.primary : Color.primary.opacity(0.78)
        case .destructive: return palette.danger
        }
    }

    private var background: Color {
        if disabled {
            return variant == .primary ? Color.secondary.opacity(0.28) : .clear
        }
        switch variant {
        case .primary:
            return hovered ? resolvedAccent.opacity(0.90) : resolvedAccent
        case .tinted:
            return resolvedAccent.opacity(hovered ? 0.20 : 0.13)
        case .ghost:
            return hovered ? (isDark ? Color.white.opacity(0.10) : Color.black.opacity(0.065)) : .clear
        case .destructive:
            return palette.danger.opacity(hovered ? 0.20 : 0.12)
        }
    }

    private var border: Color {
        guard !disabled else { return .clear }
        switch variant {
        case .tinted:
            return resolvedAccent.opacity(hovered ? 0.44 : 0.28)
        case .destructive:
            return palette.danger.opacity(hovered ? 0.40 : 0.24)
        case .primary, .ghost:
            return .clear
        }
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let symbol {
                    Image(systemName: symbol)
                        .font(.system(size: 11.5, weight: variant == .primary || variant == .tinted ? .semibold : .medium))
                }
                if !title.isEmpty {
                    Text(title)
                        .font(.system(size: 12, weight: variant == .primary || variant == .tinted ? .semibold : .medium))
                        .lineLimit(1)
                }
            }
            .foregroundStyle(foreground)
            .padding(.horizontal, title.isEmpty ? 8 : 10)
            .frame(height: height)
            .background(background)
            .clipShape(Capsule())
            .overlay(Capsule().strokeBorder(border, lineWidth: 0.8))
            .contentShape(Capsule())
        }
        .buttonStyle(StudioPressScaleStyle())
        .disabled(disabled)
        .onHover { over in
            withAnimation(.easeOut(duration: 0.12)) {
                hovered = over
            }
        }
        .help(helpText ?? title)
        .accessibilityLabel(helpText ?? title)
    }
}

struct StudioPressScaleStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.965 : 1.0)
            .animation(.easeOut(duration: 0.10), value: configuration.isPressed)
    }
}

struct StudioSegmentedControl<Value: Hashable>: View {
    struct Option: Identifiable {
        let value: Value
        let label: String
        var id: Value { value }
    }

    let options: [Option]
    @Binding var selection: Value
    let isDark: Bool
    @Namespace private var pillNamespace

    var body: some View {
        let palette = StudioPalette(isDark: isDark)
        HStack(spacing: 2) {
            ForEach(options) { opt in
                let selected = opt.value == selection
                Button {
                    withAnimation(.spring(response: 0.24, dampingFraction: 0.84)) {
                        selection = opt.value
                    }
                } label: {
                    Text(opt.label)
                        .font(.system(size: 11.5, weight: selected ? .semibold : .medium))
                        .foregroundStyle(selected ? palette.foreground : palette.mutedForeground)
                        .padding(.horizontal, 10)
                        .frame(maxWidth: .infinity)
                        .frame(height: 24)
                        .background {
                            if selected {
                                Capsule()
                                    .fill(isDark ? Color.white.opacity(0.14) : Color.white)
                                    .shadow(color: Color.black.opacity(isDark ? 0.28 : 0.08), radius: 3, x: 0, y: 1)
                                    .matchedGeometryEffect(id: "seg-thumb", in: pillNamespace)
                            }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(isDark ? Color.white.opacity(0.06) : Color.black.opacity(0.055))
        .clipShape(Capsule())
    }
}

// MARK: - Layer 2: Unified Modal & Inset Panel Primitives

struct StudioInsetCard<Content: View>: View {
    let isDark: Bool
    var padding: CGFloat = 12
    @ViewBuilder let content: () -> Content

    var body: some View {
        let palette = StudioPalette(isDark: isDark)
        VStack(alignment: .leading, spacing: 8) {
            content()
        }
        .padding(padding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.cardSurface)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(palette.hairlineBorder, lineWidth: 0.8)
        )
    }
}

struct StudioModalHeader<Trailing: View>: View {
    let eyebrow: String?
    let title: String
    let description: String?
    let isDark: Bool
    let onClose: () -> Void
    @ViewBuilder let trailing: () -> Trailing

    init(
        eyebrow: String? = nil,
        title: String,
        description: String? = nil,
        isDark: Bool,
        onClose: @escaping () -> Void,
        @ViewBuilder trailing: @escaping () -> Trailing = { EmptyView() }
    ) {
        self.eyebrow = eyebrow
        self.title = title
        self.description = description
        self.isDark = isDark
        self.onClose = onClose
        self.trailing = trailing
    }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                if let eyebrow, !eyebrow.isEmpty {
                    Text(eyebrow.uppercased())
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.6)
                        .foregroundStyle(.secondary)
                }
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                if let description, !description.isEmpty {
                    Text(description)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            trailing()
            StudioIconButton(symbol: "xmark", help: "关闭", isDark: isDark, size: 28, iconSize: 12, action: onClose)
                .keyboardShortcut(.cancelAction)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
    }
}
