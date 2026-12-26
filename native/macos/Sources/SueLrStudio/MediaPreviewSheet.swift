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

struct MediaPreviewSheet: View {
    let item: MediaPreviewItem
    let onDismiss: () -> Void
    @State private var player: AVPlayer?
    @State private var tempURL: URL?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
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
                Button("关闭", action: onDismiss).keyboardShortcut(.cancelAction)
            }

            Divider()

            contentView
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(18)
        .frame(minWidth: 560, minHeight: 420)
        .onAppear(perform: preparePlayerIfNeeded)
        .onDisappear(perform: cleanupPlayer)
    }

    @ViewBuilder
    private var contentView: some View {
        switch item.kind {
        case .text:
            ScrollView {
                Text(item.text ?? "")
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                    .padding(10)
            }
            .background(Color(nsColor: .textBackgroundColor))
            .clipShape(RoundedRectangle(cornerRadius: 8))
        case .image:
            if let data = item.data, let image = NSImage(data: data) {
                VStack(spacing: 8) {
                    Image(nsImage: image)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                    let rep = image.representations.first
                    if let w = rep?.pixelsWide, let h = rep?.pixelsHigh, w > 0, h > 0 {
                        Text("\(w) × \(h) px").font(.caption.monospaced()).foregroundStyle(.secondary)
                    }
                }
            } else {
                ContentUnavailableView("无法预览图片", systemImage: "photo")
            }
        case .video, .audio:
            if let player {
                VideoPlayer(player: player)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
            } else {
                ContentUnavailableView("无法加载媒体文件", systemImage: item.kind == .video ? "film" : "waveform")
            }
        }
    }

    private func preparePlayerIfNeeded() {
        guard item.kind == .video || item.kind == .audio, let data = item.data else { return }
        let ext = URL(fileURLWithPath: item.title).pathExtension
        let suffix = ext.isEmpty ? (item.kind == .video ? "mp4" : "mp3") : ext
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("suelr-preview-\(UUID().uuidString).\(suffix)")
        do {
            try data.write(to: url, options: .atomic)
            tempURL = url
            player = AVPlayer(url: url)
        } catch {
            player = nil
        }
    }

    private func cleanupPlayer() {
        player?.pause()
        player = nil
        if let tempURL {
            try? FileManager.default.removeItem(at: tempURL)
            self.tempURL = nil
        }
    }
}
