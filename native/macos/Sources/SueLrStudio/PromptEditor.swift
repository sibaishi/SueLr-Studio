import AppKit
import StudioCore
import SwiftUI

extension WorkflowNode {
    func imageToken(_ index: Int) -> String {
        let legacy = data["promptRefs"]?.arrayValue?.first?["slotId"] != nil ||
            data[promptField]?.stringValue?.contains("@图") == true
        return (legacy ? "@图" : "@image") + String(index + 1)
    }
}

struct PromptEditor: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    let references: [ReferenceImage]
    @State private var scroll = NSTextView.scrollableTextView()
    @State private var error: String?

    private var editor: NSTextView? { scroll.documentView as? NSTextView }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(node.promptField == "systemPrompt" ? "编辑系统提示词" : "编辑提示词").font(.title2.bold())
            PromptTextView(scroll: scroll, initialText: node.data[node.promptField]?.stringValue ?? "")
                .frame(height: 164)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(.separator))
            if !references.isEmpty {
                Text("点击参考图，在光标处插入引用").font(.callout).foregroundStyle(.secondary)
                ScrollView(.horizontal) {
                    HStack {
                        ForEach(Array(references.enumerated()), id: \.element.id) { index, ref in
                            let token = node.imageToken(index)
                            Button {
                                guard let editor else { return }
                                editor.window?.makeFirstResponder(editor)
                                let range = editor.selectedRange()
                                let body = editor.string as NSString
                                let left = body.substring(to: range.location).last
                                let right = body.substring(from: NSMaxRange(range)).first
                                func needsSpace(_ char: Character?) -> Bool {
                                    guard let char, char.isASCII else { return false }
                                    return char.isLetter || char.isNumber || char == "_"
                                }
                                let prefix = needsSpace(left) || ".+-".contains(left ?? " ") ? " " : ""
                                let suffix = needsSpace(right) ? " " : ""
                                editor.insertText(prefix + token + suffix, replacementRange: range)
                                error = nil
                            } label: {
                                HStack {
                                    if let image = model.thumbnails[ref.file.url] {
                                        Image(nsImage: image).resizable().scaledToFill()
                                            .frame(width: 32, height: 32).clipShape(RoundedRectangle(cornerRadius: 5))
                                    }
                                    Text(token).monospaced()
                                }.padding(.vertical, 4)
                            }.help(ref.file.name).accessibilityLabel("插入 \(token) · \(ref.file.name)")
                        }
                    }.padding(3)
                }
            }
            if let error { Text(error).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("取消") { model.editingPrompt = false }
                    .keyboardShortcut(.cancelAction)
                    .accessibilityLabel("取消编辑提示词")
                Button("应用") {
                    guard let editor else { return }
                    do {
                        try model.draft?.updatePrompt(node.id, text: editor.string)
                        model.errorMessage = nil
                        model.editingPrompt = false
                    } catch { self.error = error.localizedDescription }
                }
                .keyboardShortcut(.defaultAction)
                .buttonStyle(.borderedProminent)
                .accessibilityLabel("应用提示词修改")
            }
        }.padding(22).frame(width: 540)
    }
}

private struct PromptTextView: NSViewRepresentable {
    let scroll: NSScrollView
    let initialText: String

    func makeNSView(context: Context) -> NSScrollView {
        if let editor = scroll.documentView as? NSTextView {
            editor.isRichText = false
            editor.allowsUndo = true
            editor.isAutomaticQuoteSubstitutionEnabled = false
            editor.isAutomaticDashSubstitutionEnabled = false
            editor.textContainerInset = NSSize(width: 8, height: 10)
            editor.font = .systemFont(ofSize: 14)
            editor.string = initialText
            editor.setAccessibilityLabel("提示词正文")
            editor.setSelectedRange(NSRange(location: initialText.utf16.count, length: 0))
            DispatchQueue.main.async { editor.window?.makeFirstResponder(editor) }
        }
        return scroll
    }

    func updateNSView(_ nsView: NSScrollView, context: Context) {}
}
