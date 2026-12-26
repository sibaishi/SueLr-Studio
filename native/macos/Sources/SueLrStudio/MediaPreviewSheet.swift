import AVKit
import AppKit
import StudioCore
import SwiftUI

struct MediaPreviewItem: Identifiable {
    let id = UUID()
    let title: String
    let mimeType: String
    let kind: IONodeKind
    let data: Data?
    let text: String?
}

/// Safe AppKit AVPlayerView bridge — avoids macOS 26 SwiftPM `_AVKit_SwiftUI` `VideoPlayer` metadata SIGABRT crash.
struct NativeAVPlayerView: NSViewRepresentable {
    let player: AVPlayer?

    func makeNSView(context: Context) -> AVPlayerView {
        let view = AVPlayerView()
        view.controlsStyle = .inline
        view.showsFullScreenToggleButton = true
        view.player = player
        return view
    }

    func updateNSView(_ nsView: AVPlayerView, context: Context) {
        if nsView.player !== player {
            nsView.player = player
        }
    }

    static func dismantleNSView(_ nsView: AVPlayerView, coordinator: ()) {
        nsView.player?.pause()
        nsView.player = nil
    }
}

/// Single-asset preview modal with image zoom controls and dark/light surface alignment.
struct MediaPreviewSheet: View {
    let item: MediaPreviewItem
    let onDismiss: () -> Void
    @State private var player: AVPlayer?
    @State private var tempURL: URL?
    @State private var loadingMedia = false
    @State private var mediaError: String?
    @State private var loadTask: Task<Void, Never>?
    @State private var zoomScale: CGFloat = 1.0
    @State private var fitToWindow = true

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title).font(.headline).lineLimit(1)
                    HStack(spacing: 8) {
                        Text(item.kind.title).font(.caption).foregroundStyle(.secondary)
                        Text(item.mimeType).font(.caption.monospaced()).foregroundStyle(.secondary)
                        if let data = item.data {
                            Text(ByteCountFormatter.string(fromByteCount: Int64(data.count), countStyle: .file))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                Spacer()
                if item.kind == .image {
                    imageZoomToolbar
                } else if (item.kind == .video || item.kind == .audio), let tempURL {
                    Button("用系统播放器打开", systemImage: "arrow.up.right.square") {
                        NSWorkspace.shared.open(tempURL)
                    }
                    .controlSize(.small)
                }
                Button("关闭", action: onDismiss)
                    .keyboardShortcut(.cancelAction)
                    .accessibilityLabel("关闭预览窗口")
            }

            Divider()

            contentView
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(18)
        .frame(minWidth: 640, minHeight: 460)
        .onAppear(perform: preparePlayerIfNeeded)
        .onDisappear(perform: cleanupPlayer)
    }

    private var imageZoomToolbar: some View {
        HStack(spacing: 6) {
            Button("适应") {
                fitToWindow = true
                zoomScale = 1.0
            }
            .controlSize(.small)
            .buttonStyle(.bordered)
            .accessibilityLabel("缩放至适应窗口")

            Button("100%") {
                fitToWindow = false
                zoomScale = 1.0
            }
            .controlSize(.small)
            .buttonStyle(.bordered)
            .accessibilityLabel("原始尺寸显示")

            Button {
                fitToWindow = false
                zoomScale = max(0.25, zoomScale / 1.25)
            } label: {
                Image(systemName: "minus.magnifyingglass")
            }
            .controlSize(.small)
            .accessibilityLabel("缩小图片")

            Button {
                fitToWindow = false
                zoomScale = min(4.0, zoomScale * 1.25)
            } label: {
                Image(systemName: "plus.magnifyingglass")
            }
            .controlSize(.small)
            .accessibilityLabel("放大图片")
        }
    }

    @ViewBuilder
    private var contentView: some View {
        switch item.kind {
        case .text:
            MarkdownTextResultView(text: item.text ?? "", isDark: true)
        case .image:
            if let data = item.data, let image = NSImage(data: data) {
                VStack(spacing: 8) {
                    if fitToWindow {
                        Image(nsImage: image)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    } else {
                        ScrollView([.horizontal, .vertical]) {
                            Image(nsImage: image)
                                .resizable()
                                .aspectRatio(contentMode: .fit)
                                .frame(
                                    width: max(60, image.size.width * zoomScale),
                                    height: max(60, image.size.height * zoomScale)
                                )
                                .padding(12)
                        }
                        .background(Color.secondary.opacity(0.06))
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    let rep = image.representations.first
                    if let w = rep?.pixelsWide, let h = rep?.pixelsHigh, w > 0, h > 0 {
                        Text("\(w) × \(h) px · \(fitToWindow ? "适应窗口" : "\(Int((zoomScale * 100).rounded()))%")")
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                    }
                }
            } else {
                ContentUnavailableView("无法预览图片", systemImage: "photo")
            }
        case .video, .audio:
            if let player {
                NativeAVPlayerView(player: player)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            } else if loadingMedia {
                VStack(spacing: 10) {
                    ProgressView()
                    Text("正在准备\(item.kind.title)播放…")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ContentUnavailableView(
                    mediaError ?? "无法加载媒体文件",
                    systemImage: item.kind == .video ? "film" : "waveform"
                )
            }
        }
    }

    private func preparePlayerIfNeeded() {
        guard item.kind == .video || item.kind == .audio else { return }
        guard let data = item.data, !data.isEmpty else {
            mediaError = "媒体文件数据为空"
            return
        }
        loadingMedia = true
        mediaError = nil
        let title = item.title
        let kind = item.kind
        loadTask?.cancel()
        loadTask = Task {
            do {
                let writtenURL = try await Task.detached(priority: .userInitiated) { () -> URL in
                    let ext = URL(fileURLWithPath: title).pathExtension
                    let suffix = ext.isEmpty ? (kind == .video ? "mp4" : "mp3") : ext
                    let url = FileManager.default.temporaryDirectory
                        .appendingPathComponent("suelr-preview-\(UUID().uuidString).\(suffix)")
                    try data.write(to: url, options: .atomic)
                    return url
                }.value
                guard !Task.isCancelled else {
                    try? FileManager.default.removeItem(at: writtenURL)
                    return
                }
                tempURL = writtenURL
                let avPlayer = AVPlayer(url: writtenURL)
                player = avPlayer
                loadingMedia = false
            } catch {
                guard !Task.isCancelled else { return }
                mediaError = "准备播放失败：\(error.localizedDescription)"
                loadingMedia = false
            }
        }
    }

    private func cleanupPlayer() {
        loadTask?.cancel()
        loadTask = nil
        player?.pause()
        player = nil
        if let tempURL {
            try? FileManager.default.removeItem(at: tempURL)
            self.tempURL = nil
        }
    }
}

enum ComparisonDisplayMode: String, CaseIterable {
    case single = "单版本"
    case sideBySide = "并排对比"
    case slider = "滑动对比"
}

/// Multi-version result viewer & side-by-side / slider comparison modal.
struct ResultComparisonSheet: View {
    @ObservedObject var model: WorkspaceViewModel
    let context: ResultComparisonContext
    let onDismiss: () -> Void

    @State private var primaryVersionId: String = ""
    @State private var compareVersionId: String = ""
    @State private var selectedItemIndex: Int = 0
    @State private var displayMode: ComparisonDisplayMode = .single
    @State private var sliderRatio: CGFloat = 0.5
    @State private var imageZoom: CGFloat = 1.0
    @State private var panOffset: CGSize = .zero
    @State private var dragStartPan: CGSize = .zero
    @State private var showParameters: Bool = true

    private var versions: [GenerationResultVersion] {
        model.results.versions(for: context.nodeId)
    }

    private var primaryVersion: GenerationResultVersion? {
        versions.first(where: { $0.id == primaryVersionId }) ?? versions.first
    }

    private var compareVersion: GenerationResultVersion? {
        versions.first(where: { $0.id == compareVersionId }) ?? (versions.count > 1 ? versions[1] : versions.first)
    }

    private var palette: StudioPalette {
        StudioPalette(isDark: model.isDarkAppearance)
    }

    var body: some View {
        VStack(spacing: 0) {
            headerBar
            Divider()
            HStack(spacing: 0) {
                VStack(spacing: 0) {
                    stageBody
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    if versions.count > 1 {
                        Divider()
                        versionFilmstrip
                    }
                }
                if showParameters, let active = primaryVersion {
                    Divider()
                    parameterDrawer(active: active, compare: displayMode != .single ? compareVersion : nil)
                        .frame(width: 260)
                        .background(palette.inspectorBackground)
                }
            }
        }
        .frame(minWidth: 860, minHeight: 580)
        .onAppear {
            primaryVersionId = context.initialVersionId ?? versions.first?.id ?? ""
            compareVersionId = versions.first(where: { $0.id != primaryVersionId })?.id ?? primaryVersionId
            selectedItemIndex = context.initialItemIndex
        }
    }

    private var headerBar: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(context.nodeLabel) · 生成结果预览")
                    .font(.headline)
                if let active = primaryVersion {
                    Text("\(versionTitle(for: active)) · \(active.items.count) 项产物\(active.durationMs.map { " · \(String(format: "%.1f", Double($0) / 1000.0))s" } ?? "")")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            Spacer()

            if versions.count >= 2 {
                Picker("浏览模式", selection: $displayMode) {
                    ForEach(ComparisonDisplayMode.allCases, id: \.self) { mode in
                        Text(mode.rawValue).tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 225)
                .accessibilityLabel("切换单版本、并排对比或滑动对比模式")
            }

            // Zoom & reset controls for image inspection (single / side-by-side / slider)
            HStack(spacing: 4) {
                Button {
                    imageZoom = max(0.5, imageZoom / 1.25)
                    if imageZoom <= 1.0 { panOffset = .zero; dragStartPan = .zero }
                } label: {
                    Image(systemName: "minus.magnifyingglass")
                }
                .controlSize(.small)
                .help("缩小预览")

                Button(imageZoom == 1.0 ? "适应" : "\(Int((imageZoom * 100).rounded()))%") {
                    imageZoom = 1.0
                    panOffset = .zero
                    dragStartPan = .zero
                }
                .controlSize(.small)
                .buttonStyle(.bordered)
                .help("恢复适应窗口")

                Button {
                    imageZoom = min(5.0, imageZoom * 1.25)
                } label: {
                    Image(systemName: "plus.magnifyingglass")
                }
                .controlSize(.small)
                .help("放大预览")
            }

            Button {
                showParameters.toggle()
            } label: {
                Label("参数", systemImage: "info.circle")
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .accessibilityLabel(showParameters ? "隐藏生成参数面板" : "显示生成参数面板")

            if let active = primaryVersion, let item = active.items[safeIndex: selectedItemIndex] ?? active.items.first {
                Button("保存到本地", systemImage: "square.and.arrow.down") {
                    model.saveResultItemToDisk(item, suggestedTitle: "\(context.nodeLabel)-\(selectedItemIndex + 1)")
                }
                .controlSize(.small)

                Button("用作输入", systemImage: "arrow.uturn.right.circle") {
                    model.reuseResultVersionAsInput(version: active, itemIndex: selectedItemIndex)
                    onDismiss()
                }
                .controlSize(.small)
                .disabled(model.busy)
            }

            Button("关闭", action: onDismiss)
                .keyboardShortcut(.cancelAction)
                .controlSize(.small)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    @ViewBuilder
    private var stageBody: some View {
        if displayMode == .slider && versions.count >= 2 {
            sliderComparisonStage
                .padding(14)
        } else if displayMode == .sideBySide && versions.count >= 2 {
            HStack(spacing: 12) {
                comparisonColumn(
                    title: "版本 A",
                    selection: $primaryVersionId,
                    version: primaryVersion
                )
                Divider()
                comparisonColumn(
                    title: "版本 B",
                    selection: $compareVersionId,
                    version: compareVersion
                )
            }
            .padding(14)
        } else if let active = primaryVersion {
            VStack(spacing: 10) {
                if active.items.count > 1 {
                    HStack(spacing: 8) {
                        Text("本次共生成 \(active.items.count) 项：").font(.caption).foregroundStyle(.secondary)
                        ForEach(Array(active.items.enumerated()), id: \.element.id) { idx, _ in
                            Button("第 \(idx + 1) 项") {
                                selectedItemIndex = idx
                            }
                            .buttonStyle(.bordered)
                            .tint(selectedItemIndex == idx ? palette.accent : .secondary)
                            .controlSize(.small)
                        }
                        Spacer()
                    }
                }
                let item = active.items[safeIndex: selectedItemIndex] ?? active.items.first
                if let item {
                    outputItemView(item)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .padding(16)
        } else {
            ContentUnavailableView("暂无可预览的生成结果", systemImage: "photo.on.rectangle")
        }
    }

    private var sliderComparisonStage: some View {
        let itemA = primaryVersion?.items[safeIndex: selectedItemIndex] ?? primaryVersion?.items.first
        let itemB = compareVersion?.items[safeIndex: selectedItemIndex] ?? compareVersion?.items.first
        let imgA = resolveNSImage(for: itemA)
        let imgB = resolveNSImage(for: itemB)

        return VStack(spacing: 10) {
            HStack(spacing: 12) {
                Picker("左侧 A", selection: $primaryVersionId) {
                    ForEach(versions) { ver in Text("A · " + versionTitle(for: ver)).tag(ver.id) }
                }
                .labelsHidden()
                .frame(maxWidth: 190)
                Spacer()
                Text("拖动中线滑动对比").font(.caption).foregroundStyle(.secondary)
                Spacer()
                Picker("右侧 B", selection: $compareVersionId) {
                    ForEach(versions) { ver in Text("B · " + versionTitle(for: ver)).tag(ver.id) }
                }
                .labelsHidden()
                .frame(maxWidth: 190)
            }

            if let imgA, let imgB {
                GeometryReader { geo in
                    let splitX = geo.size.width * sliderRatio
                    ZStack(alignment: .leading) {
                        Image(nsImage: imgB)
                            .resizable()
                            .scaledToFit()
                            .scaleEffect(imageZoom)
                            .offset(panOffset)
                            .frame(width: geo.size.width, height: geo.size.height)

                        Image(nsImage: imgA)
                            .resizable()
                            .scaledToFit()
                            .scaleEffect(imageZoom)
                            .offset(panOffset)
                            .frame(width: geo.size.width, height: geo.size.height)
                            .mask(
                                HStack(spacing: 0) {
                                    Rectangle().frame(width: max(0, splitX))
                                    Spacer(minLength: 0)
                                }
                            )

                        // Interactive divider curtain
                        Rectangle()
                            .fill(Color.white)
                            .frame(width: 2, height: geo.size.height)
                            .shadow(color: .black.opacity(0.6), radius: 3)
                            .position(x: splitX, y: geo.size.height / 2)

                        Circle()
                            .fill(Color.white)
                            .frame(width: 28, height: 28)
                            .overlay(
                                Image(systemName: "arrow.left.and.right")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(.black)
                            )
                            .shadow(color: .black.opacity(0.45), radius: 5)
                            .position(x: splitX, y: geo.size.height / 2)
                    }
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { value in
                                sliderRatio = min(0.98, max(0.02, value.location.x / max(1, geo.size.width)))
                            }
                    )
                }
                .background(palette.cardSurface)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(palette.hairlineBorder, lineWidth: 1)
                )
            } else {
                ContentUnavailableView("滑动对比仅适用于图像版本", systemImage: "slider.horizontal.below.square.and.square.filled")
            }
        }
    }

    private func resolveNSImage(for item: GeneratedOutputItem?) -> NSImage? {
        guard case .image(_, let url) = item else { return nil }
        if let data = model.outputMediaByURL[url], let img = NSImage(data: data) {
            return img
        }
        return model.outputThumbnails[url]
    }

    private func comparisonColumn(
        title: String,
        selection: Binding<String>,
        version: GenerationResultVersion?
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).font(.caption.bold()).foregroundStyle(.secondary)
                Picker(title, selection: selection) {
                    ForEach(versions) { ver in
                        Text(versionTitle(for: ver)).tag(ver.id)
                    }
                }
                .labelsHidden()
                Spacer()
            }
            if let version, let item = version.items[safeIndex: selectedItemIndex] ?? version.items.first {
                outputItemView(item)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(palette.cardSurface)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(palette.hairlineBorder, lineWidth: 1)
                    )
            } else {
                ContentUnavailableView("无内容", systemImage: "doc")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder
    private func outputItemView(_ item: GeneratedOutputItem) -> some View {
        switch item {
        case .text(_, let content):
            MarkdownTextResultView(text: content, isDark: model.isDarkAppearance)
        case .image(_, let url):
            if let data = model.outputMediaByURL[url], let image = NSImage(data: data) {
                VStack(spacing: 6) {
                    Image(nsImage: image)
                        .resizable()
                        .scaledToFit()
                        .scaleEffect(imageZoom)
                        .offset(panOffset)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .clipped()
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture()
                                .onChanged { value in
                                    guard imageZoom > 1.01 else { return }
                                    panOffset = CGSize(
                                        width: dragStartPan.width + value.translation.width,
                                        height: dragStartPan.height + value.translation.height
                                    )
                                }
                                .onEnded { _ in
                                    dragStartPan = panOffset
                                }
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    if let rep = image.representations.first, rep.pixelsWide > 0, rep.pixelsHigh > 0 {
                        Text("\(rep.pixelsWide) × \(rep.pixelsHigh) px\(imageZoom > 1.01 ? " · 拖动画面平移" : "")")
                            .font(.caption2.monospaced())
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(8)
            } else if let thumb = model.outputThumbnails[url] {
                Image(nsImage: thumb)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .padding(8)
            } else {
                ProgressView("正在加载生成图像…")
            }
        case .video(_, let url), .audio(_, let url):
            VStack(spacing: 10) {
                Image(systemName: item.kind == .video ? "film" : "waveform")
                    .font(.largeTitle)
                    .foregroundStyle(.secondary)
                Text(URL(string: url)?.lastPathComponent ?? url)
                    .font(.callout.monospaced())
                Button("打开系统播放器预览") {
                    model.previewResultItem(item, title: context.nodeLabel)
                }
            }
        }
    }

    private var versionFilmstrip: some View {
        HStack(spacing: 10) {
            Button {
                stepVersion(delta: -1)
            } label: {
                Image(systemName: "chevron.left")
            }
            .keyboardShortcut(.leftArrow, modifiers: [])
            .controlSize(.small)
            .help("上一版本 (←)")
            .accessibilityLabel("切换到上一版本")

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(versions) { ver in
                        let selected = ver.id == primaryVersionId
                        Button {
                            primaryVersionId = ver.id
                            selectedItemIndex = 0
                            model.selectResultVersion(ver.id, for: context.nodeId)
                        } label: {
                            HStack(spacing: 6) {
                                if let firstURL = ver.items.first?.mediaURL, let thumb = model.outputThumbnails[firstURL] {
                                    Image(nsImage: thumb)
                                        .resizable()
                                        .scaledToFill()
                                        .frame(width: 28, height: 28)
                                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                }
                                Text(versionTitle(for: ver))
                                    .font(.caption.weight(selected ? .semibold : .regular))
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(selected ? palette.accent.opacity(0.16) : palette.cardSurface)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .stroke(selected ? palette.accent : palette.hairlineBorder, lineWidth: selected ? 1.5 : 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.vertical, 8)
            }

            Button {
                stepVersion(delta: 1)
            } label: {
                Image(systemName: "chevron.right")
            }
            .keyboardShortcut(.rightArrow, modifiers: [])
            .controlSize(.small)
            .help("下一版本 (→)")
            .accessibilityLabel("切换到下一版本")
        }
        .padding(.horizontal, 14)
    }

    private func parameterDrawer(active: GenerationResultVersion, compare: GenerationResultVersion?) -> some View {
        var keySet = Set(active.parameters.keys)
        if let compare {
            keySet.formUnion(compare.parameters.keys)
        }
        let allKeys = Array(keySet).sorted()
        return ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(compare != nil ? "生成参数对比" : "本次生成参数")
                    .font(.headline)

                if allKeys.isEmpty {
                    Text("无记录参数").font(.caption).foregroundStyle(.secondary)
                } else {
                    ForEach(allKeys, id: \.self) { key in
                        let valA = active.parameters[key] ?? "—"
                        let valB = compare?.parameters[key]
                        let isDiff = valB != nil && valA != valB
                        VStack(alignment: .leading, spacing: 3) {
                            HStack {
                                Text(key)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(isDiff ? palette.warning : .secondary)
                                if isDiff {
                                    Text("有差异")
                                        .font(.caption2.bold())
                                        .foregroundStyle(palette.warning)
                                }
                            }
                            if let valB {
                                Text("A：\(valA)").font(.caption).textSelection(.enabled)
                                Text("B：\(valB)").font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                            } else {
                                Text(valA).font(.caption).textSelection(.enabled)
                            }
                        }
                        .padding(8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(isDiff ? palette.warning.opacity(0.10) : palette.cardSurface)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                }
            }
            .padding(14)
        }
    }

    private func stepVersion(delta: Int) {
        guard let idx = versions.firstIndex(where: { $0.id == primaryVersionId }) else { return }
        let next = idx + delta
        guard versions.indices.contains(next) else { return }
        primaryVersionId = versions[next].id
        selectedItemIndex = 0
        model.selectResultVersion(versions[next].id, for: context.nodeId)
    }

    private func versionTitle(for version: GenerationResultVersion) -> String {
        let idx = versions.firstIndex(where: { $0.id == version.id }) ?? 0
        let number = versions.count - idx
        let date = Date(timeIntervalSince1970: TimeInterval(version.createdAt) / 1000.0)
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        return "v\(number) · \(formatter.string(from: date))"
    }
}

private extension Array {
    subscript(safeIndex index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}

/// Native Markdown / Raw text viewer with fenced code block rendering & one-click copy.
struct MarkdownTextResultView: View {
    let text: String
    let isDark: Bool
    @State private var showRaw = false
    @State private var copiedNotice = false

    private enum Block: Identifiable {
        case markdown(id: Int, text: String)
        case code(id: Int, lang: String, code: String)

        var id: Int {
            switch self {
            case .markdown(let id, _), .code(let id, _, _): return id
            }
        }
    }

    private var parsedBlocks: [Block] {
        let lines = text.components(separatedBy: "\n")
        var blocks: [Block] = []
        var buffer: [String] = []
        var inCode = false
        var codeLang = ""
        var nextId = 0

        func flushMarkdown() {
            let body = buffer.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !body.isEmpty {
                blocks.append(.markdown(id: nextId, text: body))
                nextId += 1
            }
            buffer.removeAll()
        }

        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") {
                if inCode {
                    blocks.append(.code(id: nextId, lang: codeLang, code: buffer.joined(separator: "\n")))
                    nextId += 1
                    buffer.removeAll()
                    inCode = false
                    codeLang = ""
                } else {
                    flushMarkdown()
                    inCode = true
                    codeLang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                }
            } else {
                buffer.append(line)
            }
        }
        if inCode {
            blocks.append(.code(id: nextId, lang: codeLang, code: buffer.joined(separator: "\n")))
        } else {
            flushMarkdown()
        }
        return blocks
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Picker("查看模式", selection: $showRaw) {
                    Text("Markdown 预览").tag(false)
                    Text("原文").tag(true)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 180)

                Spacer()

                Text("\(text.count) 字")
                    .font(.caption2)
                    .foregroundStyle(.secondary)

                Button(copiedNotice ? "已复制" : "复制全文", systemImage: copiedNotice ? "checkmark" : "doc.on.doc") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(text, forType: .string)
                    copiedNotice = true
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { copiedNotice = false }
                }
                .controlSize(.small)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)

            Divider()

            ScrollView {
                if showRaw {
                    Text(text)
                        .font(.system(.body, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                        .padding(14)
                } else {
                    VStack(alignment: .leading, spacing: 12) {
                        ForEach(parsedBlocks) { block in
                            switch block {
                            case .markdown(_, let md):
                                markdownParagraphs(md)
                            case .code(_, let lang, let code):
                                codeBlockCard(lang: lang, code: code)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
                }
            }
        }
        .background(Color(nsColor: .textBackgroundColor))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func markdownParagraphs(_ md: String) -> some View {
        let lines = md.components(separatedBy: "\n")
        return VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                if line.hasPrefix("### ") {
                    Text(String(line.dropFirst(4))).font(.headline).padding(.top, 4)
                } else if line.hasPrefix("## ") {
                    Text(String(line.dropFirst(3))).font(.title3.bold()).padding(.top, 6)
                } else if line.hasPrefix("# ") {
                    Text(String(line.dropFirst(2))).font(.title2.bold()).padding(.top, 6)
                } else if let attributed = try? AttributedString(markdown: line, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) {
                    Text(attributed).font(.body).textSelection(.enabled)
                } else {
                    Text(line).font(.body).textSelection(.enabled)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func codeBlockCard(lang: String, code: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(lang.isEmpty ? "code" : lang.uppercased())
                    .font(.caption2.monospaced().weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Button("复制代码", systemImage: "doc.on.doc") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(code, forType: .string)
                }
                .controlSize(.mini)
                .buttonStyle(.borderless)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(Color.secondary.opacity(0.10))

            ScrollView(.horizontal, showsIndicators: true) {
                Text(code)
                    .font(.system(size: 12, design: .monospaced))
                    .textSelection(.enabled)
                    .padding(10)
            }
        }
        .background(Color.secondary.opacity(0.06))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}
