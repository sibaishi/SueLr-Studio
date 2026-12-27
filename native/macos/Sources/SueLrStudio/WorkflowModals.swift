import AppKit
import StudioCore
import SwiftUI

// MARK: - 1. Liquid Glass Interactive MiniMap Overlay (aligned cleanly at x = 16 bottom-left!)

struct CanvasMiniMapOverlay: View {
    @ObservedObject var model: WorkspaceViewModel

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }

    var body: some View {
        let nodes = model.preview?.document.nodes ?? []
        if model.showMiniMap && !nodes.isEmpty {
            StudioFloatingSurface(isDark: model.isDarkAppearance, cornerRadius: 14) {
                GeometryReader { geo in
                    let world = computeWorldBounds(nodes: nodes)
                    let pad: CGFloat = 10
                    let innerW = max(20, geo.size.width - pad * 2)
                    let innerH = max(20, geo.size.height - pad * 2)
                    let scale = min(innerW / max(1, world.width), innerH / max(1, world.height))
                    let offX = pad + (innerW - world.width * scale) * 0.5 - world.minX * scale
                    let offY = pad + (innerH - world.height * scale) * 0.5 - world.minY * scale

                    ZStack(alignment: .topLeading) {
                        // Mini node blocks
                        ForEach(nodes) { node in
                            let selected = model.selectedNodeIds.contains(node.id)
                            let col = StudioPalette.modalityColor(for: node)
                            let r = CGRect(
                                x: CGFloat(node.position.x) * scale + offX,
                                y: CGFloat(node.position.y) * scale + offY,
                                width: max(5, CGFloat(node.width) * scale),
                                height: max(4, CGFloat(node.height) * scale)
                            )
                            RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                                .fill(col.opacity(node.normalizedType == "group" ? 0.22 : (selected ? 0.96 : 0.68)))
                                .frame(width: r.width, height: r.height)
                                .position(x: r.midX, y: r.midY)
                        }

                        // Live viewport box
                        let vis = model.visibleCanvasRect
                        if vis.width > 10 && vis.height > 10 {
                            let vp = CGRect(
                                x: vis.minX * scale + offX,
                                y: vis.minY * scale + offY,
                                width: vis.width * scale,
                                height: vis.height * scale
                            ).intersection(CGRect(origin: .zero, size: geo.size).insetBy(dx: 4, dy: 4))
                            if !vp.isNull && !vp.isEmpty {
                                RoundedRectangle(cornerRadius: 4, style: .continuous)
                                    .fill(palette.accent.opacity(0.14))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                                            .strokeBorder(palette.accent.opacity(0.85), lineWidth: 1.2)
                                    )
                                    .frame(width: vp.width, height: vp.height)
                                    .position(x: vp.midX, y: vp.midY)
                            }
                        }
                    }
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 0).onChanged { value in
                            let cx = (value.location.x - offX) / max(0.0001, scale)
                            let cy = (value.location.y - offY) / max(0.0001, scale)
                            model.triggerCanvasCommand(.panToCanvasPoint(CGPoint(x: cx, y: cy)))
                        }
                    )
                }
                .frame(width: 158, height: 102)
            }
            .help("小地图：点击或拖动快速定位画布视口")
        }
    }

    private func computeWorldBounds(nodes: [WorkflowNode]) -> CGRect {
        var union = CGRect.null
        for n in nodes {
            let r = CGRect(x: n.position.x, y: n.position.y, width: n.width, height: n.height)
            union = union.union(r)
        }
        guard !union.isNull else { return CGRect(x: 0, y: 0, width: 1000, height: 600) }
        return union.insetBy(dx: -180, dy: -160)
    }
}

// MARK: - 2. Real-Time Miniature Workflow Graph Cover View (for Library & Template Cards)

struct WorkflowMiniCoverView: View {
    let nodes: [WorkflowNode]
    let edges: [WorkflowEdge]
    let isDark: Bool
    var accent: Color = Color(red: 0.486, green: 0.361, blue: 0.965)

    var body: some View {
        GeometryReader { geo in
            ZStack {
                LinearGradient(
                    colors: isDark
                        ? [Color(red: 0.08, green: 0.09, blue: 0.12), Color(red: 0.11, green: 0.12, blue: 0.17)]
                        : [Color(red: 0.94, green: 0.95, blue: 0.98), Color(red: 0.98, green: 0.98, blue: 0.99)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )

                if nodes.isEmpty {
                    Image(systemName: "point.3.connected.trianglepath.dotted")
                        .font(.title2)
                        .foregroundStyle(accent.opacity(0.45))
                } else {
                    Canvas { ctx, size in
                        var bounds = CGRect.null
                        for n in nodes {
                            bounds = bounds.union(CGRect(x: n.position.x, y: n.position.y, width: n.width, height: n.height))
                        }
                        if bounds.isNull { return }
                        bounds = bounds.insetBy(dx: -80, dy: -80)
                        let scale = min((size.width - 20) / max(1, bounds.width), (size.height - 20) / max(1, bounds.height))
                        let offX = (size.width - bounds.width * scale) * 0.5 - bounds.minX * scale
                        let offY = (size.height - bounds.height * scale) * 0.5 - bounds.minY * scale

                        let mapById = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
                        for e in edges {
                            guard let src = mapById[e.source], let dst = mapById[e.target] else { continue }
                            let p1 = CGPoint(x: (src.position.x + src.width) * scale + offX, y: (src.position.y + src.height * 0.5) * scale + offY)
                            let p2 = CGPoint(x: dst.position.x * scale + offX, y: (dst.position.y + dst.height * 0.5) * scale + offY)
                            var path = Path()
                            path.move(to: p1)
                            let dx = max(10, abs(p2.x - p1.x) * 0.45)
                            path.addCurve(to: p2, control1: CGPoint(x: p1.x + dx, y: p1.y), control2: CGPoint(x: p2.x - dx, y: p2.y))
                            ctx.stroke(path, with: .color(Color.secondary.opacity(0.42)), lineWidth: 1.2)
                        }
                        for n in nodes {
                            let r = CGRect(
                                x: n.position.x * scale + offX,
                                y: n.position.y * scale + offY,
                                width: max(8, n.width * scale),
                                height: max(6, n.height * scale)
                            )
                            let col = StudioPalette.modalityColor(for: n)
                            let rr = Path(roundedRect: r, cornerRadius: 3)
                            ctx.fill(rr, with: .color(col.opacity(n.normalizedType == "group" ? 0.16 : 0.78)))
                        }
                    }
                }
            }
        }
    }
}

// MARK: - 3. Export Confirmation Modal (mirrors WorkflowExportModal.tsx)

struct WorkflowExportSheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let onDismiss: () -> Void

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }

    var body: some View {
        let preview = model.preview
        let refs = preview?.orderedAssetReferences ?? []
        let missing = Set(preview?.unresolvedAssetReferences ?? [])

        VStack(spacing: 0) {
            StudioModalHeader(
                eyebrow: "Export Workflow",
                title: "导出工作流",
                description: "确认当前工作流引用的本地素材清单，再选择导出格式。",
                isDark: model.isDarkAppearance,
                onClose: onDismiss
            )
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    StudioInsetCard(isDark: model.isDarkAppearance) {
                        HStack {
                            Image(systemName: missing.isEmpty ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
                                .foregroundStyle(missing.isEmpty ? palette.success : palette.warning)
                            Text(
                                refs.isEmpty
                                    ? "当前工作流未引用外部本地素材，导出 JSON 或 ZIP 均可无损迁移。"
                                    : (missing.isEmpty
                                        ? "共引用 \(refs.count) 个本地素材，均已就绪，可连同素材打包为跨端便携 ZIP。"
                                        : "共有 \(missing.count) 个缺失素材无法打包，可先重新关联或仅导出 JSON。")
                            )
                            .font(.callout)
                        }
                    }

                    if !refs.isEmpty {
                        StudioInsetCard(isDark: model.isDarkAppearance) {
                            Text("素材清单（\(refs.count)）").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            ForEach(refs, id: \.self) { url in
                                let isMissing = missing.contains(url)
                                HStack(spacing: 8) {
                                    Image(systemName: isMissing ? "exclamationmark.circle.fill" : "photo.fill")
                                        .foregroundStyle(isMissing ? palette.warning : palette.accent)
                                        .font(.caption)
                                    Text(URL(string: url)?.lastPathComponent ?? url)
                                        .font(.caption)
                                        .lineLimit(1)
                                    Spacer()
                                    if isMissing {
                                        StudioActionButton(title: "重连…", symbol: "link", isDark: model.isDarkAppearance, variant: .tinted, height: 22) {
                                            model.relinkMissingAsset(url)
                                        }
                                    } else {
                                        Text("已内嵌").font(.caption2).foregroundStyle(palette.success)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }
            Divider()
            HStack(spacing: 8) {
                Spacer()
                StudioActionButton(title: "取消", symbol: nil, isDark: model.isDarkAppearance, variant: .ghost, action: onDismiss)
                StudioActionButton(title: "仅导出 JSON", symbol: "doc.text", isDark: model.isDarkAppearance, variant: .tinted) {
                    onDismiss()
                    DispatchQueue.main.async { model.exportWorkflowJSONOnly() }
                }
                StudioActionButton(
                    title: "连同素材导出 ZIP",
                    symbol: "archivebox",
                    isDark: model.isDarkAppearance,
                    variant: .primary,
                    disabled: !missing.isEmpty
                ) {
                    onDismiss()
                    DispatchQueue.main.async { model.exportPortableZipForElectron() }
                }
            }
            .padding(14)
        }
        .frame(width: 520, height: 380)
    }
}

// MARK: - 4. Post-Import Diagnostic Report Modal (mirrors WorkflowImportReportModal.tsx)

struct WorkflowImportReportSheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let report: WorkflowImportReportContext
    let onDismiss: () -> Void

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }

    var body: some View {
        let hasWarnings = !report.issues.isEmpty || !report.missingAssetURLs.isEmpty
        VStack(spacing: 0) {
            StudioModalHeader(
                eyebrow: "Import Report",
                title: report.fileName,
                description: "已作为独立副本打开。原始文件与 Electron 库均未被改写。",
                isDark: model.isDarkAppearance,
                onClose: onDismiss
            ) {
                StatusPillBadge(
                    text: hasWarnings ? "已导入 · 含提示" : "导入成功",
                    symbol: hasWarnings ? "exclamationmark.triangle.fill" : "checkmark.circle.fill",
                    tint: hasWarnings ? palette.warning : palette.success
                )
            }
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 10) {
                        metricBox(label: "节点数", value: "\(report.nodeCount)")
                        metricBox(label: "连线数", value: "\(report.edgeCount)")
                        metricBox(label: "内嵌素材", value: "\(report.assetCount)")
                    }

                    if !report.missingAssetURLs.isEmpty {
                        StudioInsetCard(isDark: model.isDarkAppearance) {
                            Label("缺失本地素材（\(report.missingAssetURLs.count)）", systemImage: "exclamationmark.triangle.fill")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.warning)
                            ForEach(report.missingAssetURLs, id: \.self) { url in
                                HStack {
                                    Text(url).font(.caption.monospaced()).lineLimit(1).truncationMode(.middle)
                                    Spacer()
                                    StudioActionButton(title: "重新关联…", symbol: "link", isDark: model.isDarkAppearance, variant: .tinted, height: 24) {
                                        model.relinkMissingAsset(url)
                                    }
                                }
                            }
                        }
                    }

                    if !report.issues.isEmpty {
                        StudioInsetCard(isDark: model.isDarkAppearance) {
                            Text("诊断详情（\(report.issues.count)）").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            ForEach(report.issues) { issue in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(issue.location).font(.caption.weight(.semibold))
                                    Text(issue.message).font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }
            Divider()
            HStack {
                Spacer()
                StudioActionButton(title: "进入画布", symbol: "checkmark", isDark: model.isDarkAppearance, variant: .primary, action: onDismiss)
            }
            .padding(14)
        }
        .frame(width: 520, height: 390)
    }

    private func metricBox(label: String, value: String) -> some View {
        StudioInsetCard(isDark: model.isDarkAppearance, padding: 10) {
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.title3.bold().monospacedDigit())
        }
    }
}

// MARK: - 5. First-Run Onboarding Wizard (Strictly Obeys Explicit Model Enablement Contract!)

struct FirstRunOnboardingSheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let onDismiss: () -> Void

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }

    var body: some View {
        VStack(spacing: 0) {
            StudioModalHeader(
                eyebrow: "Welcome to SueLr Studio for Mac",
                title: "开始你的原生工作流创作",
                description: "只需两步即可连通模型供应商并安全启用所需模型（发现的模型不会自动启用）。",
                isDark: model.isDarkAppearance,
                onClose: dismissForever
            )
            Divider()
            VStack(alignment: .leading, spacing: 14) {
                stepCard(
                    number: "1",
                    title: "配置供应商并测试连通性",
                    desc: "在工作室设置的「连接」中填写 Base URL 与 API Key（安全存储在 macOS 钥匙串），测试连接并发现模型列表。",
                    symbol: "key.fill",
                    color: Color(red: 0.545, green: 0.361, blue: 0.965)
                )
                stepCard(
                    number: "2",
                    title: "显式勾选导入项目模型",
                    desc: "前往「模型 → 待导入」勾选需要使用的对话/图像/视频/音频模型，启用后画布上的 AI 节点即可随时选用。",
                    symbol: "checkmark.seal.fill",
                    color: palette.success
                )
                stepCard(
                    number: "3",
                    title: "双端数据完全隔离，放心试用",
                    desc: "Mac 原生版使用独立存储目录「\(MacNativeStorageLayout.nativeAppSupportDirectoryName)」，绝不改写现有 Electron 工作流库，并支持无损 ZIP 互传。",
                    symbol: "lock.shield.fill",
                    color: palette.accent
                )
            }
            .padding(18)
            if model.legacyLibrary.exists {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("发现 Electron 工作流库（\(model.legacyLibrary.workflowFileCount) 个 JSON）")
                            .font(.caption.weight(.semibold))
                        Text(model.legacyLibrary.directoryURL.path)
                            .font(.caption2).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                    }
                    Spacer()
                    Button("导入旧工作流…") {
                        dismissForever()
                        DispatchQueue.main.async { model.importLegacyWorkflow() }
                    }
                    .controlSize(.small)
                    Button("迁移整库…") {
                        dismissForever()
                        DispatchQueue.main.async { model.migrateElectronLibrary() }
                    }
                    .controlSize(.small)
                    .disabled(!model.canChangeStorage)
                }
                .padding(.horizontal, 18)
                .padding(.bottom, 12)
            }
            Divider()
            HStack {
                StudioActionButton(title: "稍后再配置（先逛画布）", symbol: nil, isDark: model.isDarkAppearance, variant: .ghost, action: dismissForever)
                Spacer()
                StudioActionButton(title: "前往工作室设置", symbol: "gearshape.fill", isDark: model.isDarkAppearance, variant: .primary) {
                    dismissForever()
                    DispatchQueue.main.async { model.showingModelSettings = true }
                }
            }
            .padding(14)
        }
        .frame(width: 560)
    }

    private func stepCard(number: String, title: String, desc: String, symbol: String, color: Color) -> some View {
        StudioInsetCard(isDark: model.isDarkAppearance) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(color)
                    .frame(width: 34, height: 34)
                    .background(color.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                VStack(alignment: .leading, spacing: 3) {
                    Text("\(number). \(title)").font(.callout.weight(.semibold))
                    Text(desc).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func dismissForever() {
        UserDefaults.standard.set(true, forKey: "suelr.native.onboardingDismissed")
        onDismiss()
    }
}
