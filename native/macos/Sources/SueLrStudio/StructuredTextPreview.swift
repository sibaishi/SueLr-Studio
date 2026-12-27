import SwiftUI
import WebKit

struct StructuredTextPreview: View {
    let text: String
    let isDark: Bool

    var body: some View {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let root = JSONEntry.parse(trimmed) {
            ScrollView {
                OutlineGroup([root], children: \.children) { entry in
                    Text(entry.label)
                        .font(.system(.callout, design: .monospaced))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(8)
            }
        } else if Self.isMarkup(trimmed) {
            MarkupPreview(markup: trimmed)
        } else if let rows = Self.table(trimmed) {
            ScrollView([.horizontal, .vertical]) {
                Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 0) {
                    ForEach(rows.indices, id: \.self) { index in
                        GridRow(alignment: .top) {
                            ForEach(rows[index].indices, id: \.self) { column in
                                Text(rows[index][column])
                                    .font(index == 0 ? .callout.bold() : .callout)
                                    .textSelection(.enabled)
                                    .frame(minWidth: 40, maxWidth: 260, alignment: .leading)
                                    .padding(.vertical, 5)
                            }
                        }
                        Divider()
                    }
                }
                .padding(8)
            }
        } else {
            MarkdownTextResultView(text: text, isDark: isDark)
        }
    }

    private static func isMarkup(_ input: String) -> Bool {
        let prefix = input.prefix(256).lowercased()
        return ["<!doctype html", "<html", "<body", "<svg", "<?xml"].contains { prefix.hasPrefix($0) }
    }

    private static func table(_ input: String) -> [[String]]? {
        let delimiter: Character = input.prefix(while: { !$0.isNewline }).contains("\t") ? "\t" : ","
        var rows: [[String]] = []
        var row: [String] = []
        var cell = ""
        var quoted = false
        var cursor = input.startIndex
        while cursor < input.endIndex {
            let char = input[cursor]
            input.formIndex(after: &cursor)
            if char == "\"" && (quoted || cell.isEmpty) {
                if quoted && cursor < input.endIndex && input[cursor] == "\"" {
                    cell.append(char)
                    input.formIndex(after: &cursor)
                } else {
                    quoted.toggle()
                }
            } else if !quoted && (char == delimiter || char.isNewline) {
                row.append(cell)
                cell = ""
                if char.isNewline {
                    rows.append(row)
                    row = []
                }
            } else {
                cell.append(char)
            }
        }
        row.append(cell)
        rows.append(row)
        guard !quoted, rows.count > 1, let columns = rows.first?.count, columns > 1,
              rows.allSatisfy({ $0.count == columns }) else { return nil }
        return rows
    }
}

private struct JSONEntry: Identifiable {
    let id: String
    let label: String
    let children: [JSONEntry]?

    static func parse(_ input: String) -> Self? {
        guard (input.hasPrefix("{") || input.hasPrefix("[")),
              let value = try? JSONSerialization.jsonObject(with: Data(input.utf8)) else { return nil }
        return entry(value, name: "JSON", path: "root")
    }

    private static func entry(_ value: Any, name: String, path: String) -> Self {
        if let fields = value as? [String: Any] {
            let entries = fields.keys.sorted().enumerated().compactMap { index, key in
                fields[key].map { entry($0, name: key, path: "\(path)/\(index)") }
            }
            return .init(id: path, label: "\(name) {\(entries.count)}", children: entries)
        }
        if let items = value as? [Any] {
            let entries = items.enumerated().map { index, item in
                entry(item, name: "[\(index)]", path: "\(path)/\(index)")
            }
            return .init(id: path, label: "\(name) [\(entries.count)]", children: entries)
        }
        let encoded = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
        let display = encoded.flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        return .init(id: path, label: "\(name) · \(display)", children: nil)
    }
}

private struct MarkupPreview: NSViewRepresentable {
    let markup: String

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        var loadedMarkup: String?

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
        ) {
            decisionHandler(navigationAction.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        guard context.coordinator.loadedMarkup != markup else { return }
        context.coordinator.loadedMarkup = markup
        view.loadHTMLString("""
        <!doctype html><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
        <style>body {margin: 12px; overflow-wrap: anywhere} svg, img {max-width: 100%}</style>
        \(markup)
        """, baseURL: nil)
    }
}
