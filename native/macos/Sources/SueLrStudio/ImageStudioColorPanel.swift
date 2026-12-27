import AppKit
import StudioCore
import SwiftUI
import UniformTypeIdentifiers

// MARK: - Professional Color Grading Inspector (Color Tab)

struct ImageStudioColorPanel: View {
    @Binding var params: ImageStudioColorGradingParams
    @Binding var showHighlightWarning: Bool
    @Binding var showShadowWarning: Bool
    @Binding var wbPickerActive: Bool
    @Binding var cubeLut: CubeLutState?
    @Binding var refTransfer: ReferenceColorTransfer?
    let histogram: ImageHistogramData
    let customPresets: [ImageStudioColorPreset]
    let isDark: Bool

    let onAutoTone: () -> Void
    let onApplyGrading: (Bool) -> Void
    let onResetAll: () -> Void
    let onSaveCustomPreset: (String) -> Void
    let onDeleteCustomPreset: (String) -> Void
    let onImportCubeLut: (URL) -> Void
    let onImportReferenceImage: (URL) -> Void
    let onParamsChanged: () -> Void

    @State private var activeCurveChannel: CurveChannelKey = .rgb
    @State private var activeHSLBand: HSLBandKey = .red
    @State private var presetNameDraft = ""
    @State private var showingSavePreset = false
    @State private var expandedBasic = true
    @State private var expandedPresets = true
    @State private var expandedCurves = false
    @State private var expandedWheels = false
    @State private var expandedHSL = false
    @State private var expandedEffects = false

    private var palette: StudioPalette { StudioPalette(isDark: isDark) }

    var body: some View {
        VStack(spacing: 0) {
            // Fixed Histogram + Quick Actions header
            VStack(spacing: 8) {
                histogramCard
                HStack(spacing: 6) {
                    StudioActionButton(
                        title: "自动校色",
                        symbol: "wand.and.stars",
                        isDark: isDark,
                        variant: .ghost,
                        height: 24,
                        action: onAutoTone
                    )
                    StudioActionButton(
                        title: wbPickerActive ? "吸管中…" : "白平衡",
                        symbol: "eyedropper",
                        isDark: isDark,
                        variant: wbPickerActive ? .tinted : .ghost,
                        height: 24
                    ) {
                        wbPickerActive.toggle()
                    }
                    Spacer(minLength: 0)
                    StudioActionButton(
                        title: "重置",
                        symbol: "arrow.counterclockwise",
                        isDark: isDark,
                        variant: .ghost,
                        height: 24,
                        disabled: params.isIdentity && cubeLut == nil && refTransfer == nil,
                        action: onResetAll
                    )
                }
            }
            .padding(12)

            Divider()

            ScrollView {
                VStack(spacing: 10) {
                    presetsAndLutSection
                    basicLightAndColorSection
                    curvesSection
                    colorWheelsSection
                    hslSection
                    detailAndEffectsSection
                }
                .padding(12)
            }
            Divider()
            HStack {
                Button("应用到当前层") { onApplyGrading(false) }
                Button("应用到合并画布") { onApplyGrading(true) }.buttonStyle(.borderedProminent)
            }
            .controlSize(.small)
            .disabled(params.isIdentity && cubeLut == nil && refTransfer == nil)
            .padding(10)
        }
        .frame(width: 312)
        .background(
            StudioVisualEffectBackdrop(material: .sidebar, blendingMode: .withinWindow, isDark: isDark)
        )
    }

    // MARK: - Live Histogram + Clipping Warning

    private var histogramCard: some View {
        VStack(spacing: 6) {
            HStack {
                Text("直方图")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                if histogram.clippedLowRatio > 0.005 {
                    Text("欠曝 \(Int((histogram.clippedLowRatio * 100).rounded()))%")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(.blue)
                }
                if histogram.clippedHighRatio > 0.005 {
                    Text("过曝 \(Int((histogram.clippedHighRatio * 100).rounded()))%")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(.red)
                }
            }
            HStack(spacing: 12) {
                Toggle("高光警告", isOn: $showHighlightWarning)
                Toggle("暗部警告", isOn: $showShadowWarning)
            }
            .toggleStyle(.checkbox)
            .controlSize(.small)
            .onChange(of: showHighlightWarning) { _, _ in onParamsChanged() }
            .onChange(of: showShadowWarning) { _, _ in onParamsChanged() }

            Canvas { ctx, size in
                let bins = max(1, histogram.bins)
                func drawChannel(_ values: [Double], color: Color) {
                    var path = Path()
                    path.move(to: CGPoint(x: 0, y: size.height))
                    for i in 0..<min(bins, values.count) {
                        let x = size.width * CGFloat(i) / CGFloat(max(1, bins - 1))
                        let y = size.height * (1.0 - CGFloat(min(1, max(0, values[i]))))
                        path.addLine(to: CGPoint(x: x, y: y))
                    }
                    path.addLine(to: CGPoint(x: size.width, y: size.height))
                    path.closeSubpath()
                    ctx.fill(path, with: .color(color))
                }
                drawChannel(histogram.luma, color: Color.white.opacity(isDark ? 0.22 : 0.35))
                drawChannel(histogram.r, color: Color.red.opacity(0.32))
                drawChannel(histogram.g, color: Color.green.opacity(0.30))
                drawChannel(histogram.b, color: Color.blue.opacity(0.34))
            }
            .frame(height: 62)
            .background(Color.black.opacity(isDark ? 0.32 : 0.08))
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .stroke(palette.hairlineBorder, lineWidth: 0.7)
            )
        }
    }

    // MARK: - Presets, .cube 3D LUT & Lab Reference Transfer

    private var presetsAndLutSection: some View {
        collapsibleCard("风格预设 · LUT · 仿色", isExpanded: $expandedPresets) {
            VStack(alignment: .leading, spacing: 10) {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                    ForEach(BuiltInColorPresets.all) { preset in
                        let isActive = params == preset.params
                        Button {
                            params = preset.params
                            onParamsChanged()
                        } label: {
                            Text(preset.name)
                                .font(.caption.weight(isActive ? .semibold : .medium))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 6)
                                .background(isActive ? palette.accent.opacity(0.18) : Color.secondary.opacity(0.08))
                                .foregroundStyle(isActive ? palette.accent : .primary)
                                .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                                        .stroke(isActive ? palette.accent.opacity(0.5) : palette.hairlineBorder, lineWidth: 0.7)
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }

                if !customPresets.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("我的预设")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                        ForEach(customPresets) { preset in
                            HStack(spacing: 6) {
                                Button {
                                    params = preset.params
                                    onParamsChanged()
                                } label: {
                                    Text(preset.name)
                                        .font(.caption)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 5)
                                        .background(Color.secondary.opacity(0.08))
                                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                }
                                .buttonStyle(.plain)
                                Button {
                                    onDeleteCustomPreset(preset.id)
                                } label: {
                                    Image(systemName: "trash")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                if showingSavePreset {
                    HStack(spacing: 6) {
                        TextField("输入预设名称", text: $presetNameDraft)
                            .textFieldStyle(.roundedBorder)
                            .controlSize(.small)
                        Button("保存") {
                            let name = presetNameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !name.isEmpty {
                                onSaveCustomPreset(name)
                                presetNameDraft = ""
                                showingSavePreset = false
                            }
                        }
                        .controlSize(.small)
                    }
                } else {
                    Button {
                        showingSavePreset = true
                    } label: {
                        Label("保存当前参数为预设", systemImage: "plus.circle")
                            .font(.caption)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(palette.accent)
                }

                Divider()

                // 3D .cube LUT
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("3D .cube LUT")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button(cubeLut == nil ? "导入 .cube…" : "更换…") {
                            let panel = NSOpenPanel()
                            panel.title = "导入 3D .cube LUT"
                            panel.allowedContentTypes = [UTType(filenameExtension: "cube") ?? .plainText, .plainText]
                            if panel.runModal() == .OK, let url = panel.url {
                                onImportCubeLut(url)
                            }
                        }
                        .controlSize(.mini)
                        if cubeLut != nil {
                            Button("清除") {
                                cubeLut = nil
                                onParamsChanged()
                            }
                            .controlSize(.mini)
                        }
                    }
                    if let lut = cubeLut {
                        Text("\(lut.lut.name) (\(lut.lut.size)³)")
                            .font(.caption2)
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        gradingSlider("LUT 强度", value: Binding(
                            get: { (cubeLut?.strength ?? 1) * 100 },
                            set: { newVal in
                                if var current = cubeLut {
                                    current.strength = newVal / 100
                                    cubeLut = current
                                    onParamsChanged()
                                }
                            }
                        ), range: 0...100, suffix: "%")
                    }
                }

                Divider()

                // Reference Image Lab Color Transfer
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("参考图仿色（Lab）")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button(refTransfer == nil ? "选参考图…" : "更换…") {
                            let panel = NSOpenPanel()
                            panel.title = "选择色彩参考图"
                            panel.allowedContentTypes = [.image]
                            if panel.runModal() == .OK, let url = panel.url {
                                onImportReferenceImage(url)
                            }
                        }
                        .controlSize(.mini)
                        if refTransfer != nil {
                            Button("清除") {
                                refTransfer = nil
                                onParamsChanged()
                            }
                            .controlSize(.mini)
                        }
                    }
                    if let ref = refTransfer {
                        Text("参考：\(ref.name)")
                            .font(.caption2)
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        gradingSlider("仿色强度", value: Binding(
                            get: { (refTransfer?.strength ?? 0.75) * 100 },
                            set: { newVal in
                                if var current = refTransfer {
                                    current.strength = newVal / 100
                                    refTransfer = current
                                    onParamsChanged()
                                }
                            }
                        ), range: 0...100, suffix: "%")
                    }
                }
            }
        }
    }

    // MARK: - Basic Light, Color & Levels

    private var basicLightAndColorSection: some View {
        collapsibleCard("基础光影与色彩", isExpanded: $expandedBasic) {
            VStack(spacing: 8) {
                gradingSlider("曝光", value: $params.exposure, range: -100...100)
                gradingSlider("对比度", value: $params.contrast, range: -100...100)
                gradingSlider("高光", value: $params.highlights, range: -100...100)
                gradingSlider("阴影", value: $params.shadows, range: -100...100)
                gradingSlider("白色色阶", value: $params.whites, range: -100...100)
                gradingSlider("黑色色阶", value: $params.blacks, range: -100...100)
                Divider()
                gradingSlider("色温", value: $params.temperature, range: -100...100)
                gradingSlider("色调", value: $params.tint, range: -100...100)
                gradingSlider("饱和度", value: $params.saturation, range: -100...100)
                gradingSlider("自然饱和度", value: $params.vibrance, range: -100...100)
                Divider()
                gradingSlider("色阶黑场", value: $params.levelsBlack, range: 0...250)
                gradingSlider("色阶灰场", value: $params.levelsGamma, range: 0.2...3.0, decimals: 2)
                gradingSlider("色阶白场", value: $params.levelsWhite, range: 5...255)
            }
        }
    }

    // MARK: - 4-Channel Interactive Curves

    private var curvesSection: some View {
        collapsibleCard("四通道曲线", isExpanded: $expandedCurves) {
            VStack(spacing: 8) {
                Picker("通道", selection: $activeCurveChannel) {
                    ForEach(CurveChannelKey.allCases) { ch in
                        Text(ch.label).tag(ch)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()

                InteractiveCurveCanvas(
                    points: Binding(
                        get: { params.curves[activeCurveChannel] },
                        set: { newPts in
                            params.curves[activeCurveChannel] = newPts
                            onParamsChanged()
                        }
                    ),
                    channel: activeCurveChannel,
                    isDark: isDark
                )
                .frame(height: 156)

                HStack(spacing: 4) {
                    ForEach(CurvePresetCatalog.presets, id: \.id) { preset in
                        Button(preset.name) {
                            params.curves[activeCurveChannel] = preset.points
                            onParamsChanged()
                        }
                        .controlSize(.mini)
                    }
                }
                Text("点击曲线新增控制点，拖动调节，双击控制点删除。")
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
            }
        }
    }

    // MARK: - 3-Way Color Wheels

    private var colorWheelsSection: some View {
        collapsibleCard("三色轮（阴影 / 中间调 / 高光）", isExpanded: $expandedWheels) {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    ColorWheelControlView(title: "阴影", grade: $params.wheels.shadows, isDark: isDark, onChange: onParamsChanged)
                    ColorWheelControlView(title: "中间调", grade: $params.wheels.midtones, isDark: isDark, onChange: onParamsChanged)
                    ColorWheelControlView(title: "高光", grade: $params.wheels.highlights, isDark: isDark, onChange: onParamsChanged)
                }
                Text("拖动色轮中心点着色，双击重置单个色轮。")
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
            }
        }
    }

    // MARK: - 8-Band HSL

    private var hslSection: some View {
        collapsibleCard("HSL 八色域精调", isExpanded: $expandedHSL) {
            VStack(spacing: 8) {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 4), spacing: 4) {
                    ForEach(HSLBandKey.allCases) { band in
                        let selected = activeHSLBand == band
                        let swatchColor = Color(cgColor: ImageStudioColor(hex: band.swatchHex).cgColor)
                        Button {
                            activeHSLBand = band
                        } label: {
                            HStack(spacing: 4) {
                                Circle().fill(swatchColor).frame(width: 7, height: 7)
                                Text(band.label).font(.caption2.weight(selected ? .semibold : .regular))
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 5)
                            .background(selected ? swatchColor.opacity(0.2) : Color.secondary.opacity(0.08))
                            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 6, style: .continuous)
                                    .stroke(selected ? swatchColor : Color.clear, lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }

                let adjBinding = Binding<HSLBandAdjustment>(
                    get: { params.hslAdjustment(for: activeHSLBand) },
                    set: {
                        params.setHSL($0, for: activeHSLBand)
                        onParamsChanged()
                    }
                )
                gradingSlider("色相", value: Binding(get: { adjBinding.wrappedValue.hue }, set: { var a = adjBinding.wrappedValue; a.hue = $0; adjBinding.wrappedValue = a }), range: -100...100)
                gradingSlider("饱和度", value: Binding(get: { adjBinding.wrappedValue.saturation }, set: { var a = adjBinding.wrappedValue; a.saturation = $0; adjBinding.wrappedValue = a }), range: -100...100)
                gradingSlider("明度", value: Binding(get: { adjBinding.wrappedValue.lightness }, set: { var a = adjBinding.wrappedValue; a.lightness = $0; adjBinding.wrappedValue = a }), range: -100...100)
            }
        }
    }

    // MARK: - Detail & Effects

    private var detailAndEffectsSection: some View {
        collapsibleCard("细节与电影质感", isExpanded: $expandedEffects) {
            VStack(spacing: 8) {
                gradingSlider("清晰度", value: $params.clarity, range: -100...100)
                gradingSlider("去雾", value: $params.dehaze, range: -100...100)
                gradingSlider("锐化", value: $params.sharpen, range: 0...100)
                Divider()
                gradingSlider("暗角强度", value: $params.vignetteAmount, range: -100...100)
                gradingSlider("暗角羽化", value: $params.vignetteFeather, range: 0...100)
                gradingSlider("胶片颗粒", value: $params.grainAmount, range: 0...100)
                gradingSlider("颗粒大小", value: $params.grainSize, range: 10...100)
                gradingSlider("高光辉光", value: $params.bloomAmount, range: 0...100)
                Divider()
                gradingSlider("全局模糊", value: $params.blurAmount, range: 0...100)
                gradingSlider("移轴景深", value: $params.dofBlur, range: 0...100)
                gradingSlider("景深焦平面", value: $params.dofFocusY, range: 0...100, suffix: "%")
                Toggle("反相（负片效果）", isOn: Binding(
                    get: { params.invert },
                    set: { params.invert = $0; onParamsChanged() }
                ))
                .font(.caption)
                .toggleStyle(.switch)
                .controlSize(.small)
            }
        }
    }

    // MARK: - Helpers

    private func collapsibleCard<Content: View>(
        _ title: String,
        isExpanded: Binding<Bool>,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    isExpanded.wrappedValue.toggle()
                }
            } label: {
                HStack {
                    Text(title)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.primary)
                    Spacer()
                    Image(systemName: isExpanded.wrappedValue ? "chevron.down" : "chevron.right")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isExpanded.wrappedValue {
                Divider().opacity(0.6)
                content()
                    .padding(10)
            }
        }
        .background(Color.secondary.opacity(isDark ? 0.08 : 0.05))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(palette.hairlineBorder, lineWidth: 0.7)
        )
    }

    private func gradingSlider(
        _ label: String,
        value: Binding<Double>,
        range: ClosedRange<Double>,
        decimals: Int = 0,
        suffix: String = ""
    ) -> some View {
        VStack(spacing: 2) {
            HStack {
                Text(label)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                Spacer()
                Text(decimals == 0 ? "\(Int(value.wrappedValue.rounded()))\(suffix)" : String(format: "%.\(decimals)f%@", value.wrappedValue, suffix))
                    .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(.primary)
                    .onTapGesture(count: 2) {
                        value.wrappedValue = range.lowerBound <= 0 && range.upperBound >= 0 ? 0 : (range.lowerBound == 0.2 ? 1.0 : range.lowerBound)
                        onParamsChanged()
                    }
            }
            Slider(value: Binding(
                get: { value.wrappedValue },
                set: {
                    value.wrappedValue = $0
                    onParamsChanged()
                }
            ), in: range)
            .controlSize(.mini)
        }
    }
}

// MARK: - Interactive 4-Channel Curve Canvas

private struct InteractiveCurveCanvas: View {
    @Binding var points: [CurveControlPoint]
    let channel: CurveChannelKey
    let isDark: Bool

    @State private var draggingIndex: Int?

    private var strokeColor: Color {
        switch channel {
        case .rgb: return isDark ? .white : .primary
        case .r: return .red
        case .g: return .green
        case .b: return .blue
        }
    }

    var body: some View {
        GeometryReader { geo in
            let w = max(1, geo.size.width)
            let h = max(1, geo.size.height)
            ZStack {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Color.black.opacity(isDark ? 0.36 : 0.08))

                Canvas { ctx, size in
                    // 4x4 grid + identity diagonal
                    var grid = Path()
                    for i in 1...3 {
                        let gx = size.width * CGFloat(i) / 4
                        let gy = size.height * CGFloat(i) / 4
                        grid.move(to: CGPoint(x: gx, y: 0)); grid.addLine(to: CGPoint(x: gx, y: size.height))
                        grid.move(to: CGPoint(x: 0, y: gy)); grid.addLine(to: CGPoint(x: size.width, y: gy))
                    }
                    ctx.stroke(grid, with: .color(.secondary.opacity(0.22)), lineWidth: 0.6)

                    var diag = Path()
                    diag.move(to: CGPoint(x: 0, y: size.height))
                    diag.addLine(to: CGPoint(x: size.width, y: 0))
                    ctx.stroke(diag, with: .color(.secondary.opacity(0.32)), style: StrokeStyle(lineWidth: 0.8, dash: [4, 4]))

                    // Sampled monotone cubic curve from Engine LUT
                    let lut = ImageStudioColorEngine.buildCurveLUT(points: points)
                    var curve = Path()
                    for x in 0..<256 {
                        let px = size.width * CGFloat(x) / 255.0
                        let py = size.height * (1.0 - CGFloat(lut[x]) / 255.0)
                        if x == 0 { curve.move(to: CGPoint(x: px, y: py)) }
                        else { curve.addLine(to: CGPoint(x: px, y: py)) }
                    }
                    ctx.stroke(curve, with: .color(strokeColor), lineWidth: 1.8)

                    // Control points
                    for (idx, pt) in points.enumerated() {
                        let px = size.width * CGFloat(pt.x / 255.0)
                        let py = size.height * (1.0 - CGFloat(pt.y / 255.0))
                        let r: CGFloat = draggingIndex == idx ? 6 : 4.5
                        let circle = Path(ellipseIn: CGRect(x: px - r, y: py - r, width: r * 2, height: r * 2))
                        ctx.fill(circle, with: .color(strokeColor))
                        ctx.stroke(circle, with: .color(.black.opacity(0.5)), lineWidth: 1)
                    }
                }
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        let loc = value.location
                        let cx = max(0, min(255, Double(loc.x / w) * 255.0))
                        let cy = max(0, min(255, (1.0 - Double(loc.y / h)) * 255.0))

                        if draggingIndex == nil {
                            // Find nearby control point or insert a new one
                            if let hit = points.enumerated().first(where: {
                                let px = w * CGFloat($0.element.x / 255.0)
                                let py = h * (1.0 - CGFloat($0.element.y / 255.0))
                                return hypot(loc.x - px, loc.y - py) <= 14
                            })?.offset {
                                draggingIndex = hit
                            } else {
                                var next = points
                                next.append(CurveControlPoint(x: cx, y: cy))
                                next.sort(by: { $0.x < $1.x })
                                points = next
                                draggingIndex = next.firstIndex(where: { abs($0.x - cx) < 0.01 && abs($0.y - cy) < 0.01 })
                            }
                        }

                        if let idx = draggingIndex, idx < points.count {
                            var next = points
                            let minX = idx == 0 ? 0.0 : (next[idx - 1].x + 2.0)
                            let maxX = idx == next.count - 1 ? 255.0 : (next[idx + 1].x - 2.0)
                            let clampedX = (idx == 0 || idx == next.count - 1) ? next[idx].x : max(minX, min(maxX, cx))
                            next[idx] = CurveControlPoint(x: clampedX, y: cy)
                            points = next
                        }
                    }
                    .onEnded { _ in
                        draggingIndex = nil
                    }
            )
            .simultaneousGesture(
                TapGesture(count: 2).onEnded {
                    if points.count > 2 {
                        // Reset middle points on double click
                        points = ColorCurvesParams.identityPoints
                    }
                }
            )
        }
    }
}

// MARK: - Interactive 2D Hue-Saturation Color Wheel

private struct ColorWheelControlView: View {
    let title: String
    @Binding var grade: WheelGrade
    let isDark: Bool
    let onChange: () -> Void

    var body: some View {
        VStack(spacing: 4) {
            Text(title)
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(.secondary)

            GeometryReader { geo in
                let side = min(geo.size.width, geo.size.height)
                let radius = max(12, side / 2 - 4)
                let center = CGPoint(x: geo.size.width / 2, y: geo.size.height / 2)
                let rad = grade.hue * .pi / 180.0
                let dist = CGFloat(grade.saturation / 100.0) * radius
                let knob = CGPoint(x: center.x + cos(rad) * dist, y: center.y + sin(rad) * dist)

                ZStack {
                    Circle()
                        .fill(
                            AngularGradient(
                                colors: [.red, .yellow, .green, .cyan, .blue, .purple, .red],
                                center: .center
                            )
                        )
                        .opacity(0.42)
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [Color(white: isDark ? 0.16 : 0.92), Color.clear],
                                center: .center,
                                startRadius: 0,
                                endRadius: radius
                            )
                        )
                    Circle()
                        .stroke(Color.secondary.opacity(0.35), lineWidth: 1)

                    Circle()
                        .fill(Color.white)
                        .frame(width: 9, height: 9)
                        .shadow(radius: 2)
                        .position(knob)
                }
                .contentShape(Circle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { value in
                            let dx = value.location.x - center.x
                            let dy = value.location.y - center.y
                            let d = min(radius, hypot(dx, dy))
                            var deg = atan2(dy, dx) * 180.0 / .pi
                            if deg < 0 { deg += 360 }
                            grade.hue = deg
                            grade.saturation = Double(d / radius) * 100.0
                            onChange()
                        }
                )
                .onTapGesture(count: 2) {
                    grade = .zero
                    onChange()
                }
            }
            .frame(height: 76)

            Slider(value: Binding(
                get: { grade.luminance },
                set: { grade.luminance = $0; onChange() }
            ), in: -50...50)
            .controlSize(.mini)
        }
    }
}
