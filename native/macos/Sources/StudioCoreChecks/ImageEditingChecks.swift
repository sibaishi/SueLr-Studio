import Foundation
import StudioCore

private func openDraft(_ json: String) throws -> WorkflowDraft {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".json")
    defer { try? FileManager.default.removeItem(at: file) }
    try Data(json.utf8).write(to: file)
    return WorkflowDraft(try WorkflowImport.read(file))
}

private let sharedInput = """
{"id":"d","name":"示例","nodes":[
 {"id":"io","type":"io","data":{"_fileIds":[101,102],"_fileKinds":["image","image"],"_fileNames":["a","b"],
   "content":["/api/files/a.png","/api/files/b.png"],"_fileOrder":[102,101]}},
 {"id":"a","type":"ai","data":{"mode":"image","prompt":"🌅 @image1@image2",
   "promptRefs":[{"offset":3,"id":"e/f102","length":7,"future":true},{"offset":10,"id":"e/f101","length":7}]}},
 {"id":"b","type":"ai","data":{"mode":"chat","systemPrompt":"参考 @image2","systemPromptRefs":[{"offset":3,"id":"f/f101"}]}}
],"edges":[{"id":"e","source":"io","target":"a","targetHandle":"input"},
           {"id":"f","source":"io","target":"b","targetHandle":"input"}]}
"""

func checkSharedImages() throws {
    var draft = try openDraft(sharedInput)
    let original = draft.preview.document
    try expectEqual(original.nodes[0].attachments.map(\.name), ["b", "a"], "read display order")
    try draft.reorderImages("io", from: 1, to: 0)
    let nodes = draft.preview.document.nodes
    try expectEqual(nodes[0].attachments.map(\.name), ["a", "b"], "new order")
    try expectEqual(nodes[1].data["prompt"]?.stringValue, "🌅 @image2@image1", "adjacent references")
    try expectEqual(nodes[1].data["promptRefs"]?.arrayValue?.first?["future"], .bool(true), "ref extension")
    try expectEqual(nodes[2].data["systemPrompt"]?.stringValue, "参考 @image1", "system prompt")
    draft.undo()
    try expectEqual(draft.preview.document, original, "one undo for all nodes")
    try expect(!draft.isModified && !draft.canUndo, "no edits left")
    draft.redo()
    try expectEqual(draft.preview.document.nodes, nodes, "redo")
    try draft.updatePrompt("a", text: "🧩\n参考@image2，重复@image2")
    let refs = draft.preview.document.nodes[1].promptReferences
    try expectEqual(refs.map(\.slotId), ["e/f102","e/f102"], "repeat image")
    try expectEqual(refs.map(\.start), [5,15], "UTF-16 offsets")
    try draft.updatePrompt("a", text: "清空引用")
    try expect(draft.preview.document.nodes[1].promptReferences.isEmpty, "no dangling refs")
    try draft.updatePrompt("b", text: "按 @image2 调整")
    try expectEqual(draft.preview.document.nodes[2].data["systemPromptRefs"]?.arrayValue?.first?["id"],
                    .string("f/f102"), "system prompt edit")
}

func checkImageEditFailures() throws {
    for json in [
        sharedInput.replacingOccurrences(of: "f/f101", with: "f/f404"),
        sharedInput.replacingOccurrences(of: "101,102", with: "101,101"),
        sharedInput.replacingOccurrences(of: #""mode":"chat""#, with: #""locked":true,"mode":"chat""#),
        sharedInput.replacingOccurrences(of: #""a","b""#, with: #""a""#)
    ] {
        var draft = try openDraft(json)
        let original = draft.preview
        do {
            try draft.reorderImages("io", from: 0, to: 1)
            throw CheckFailure(description: "unsafe reorder accepted")
        } catch is ImageEditError {}
        try expect(!draft.canUndo && draft.preview == original, "atomic rejection")
    }
    var draft = try openDraft(sharedInput)
    var stale = try openDraft(sharedInput.replacingOccurrences(of: "e/f102", with: "e/f999"))
    do {
        try stale.updatePrompt("a", text: "保留 🌅 @image1@image2")
        throw CheckFailure(description: "stale ID silently rebound by a text edit")
    } catch is ImageEditError {}
    try expect(!stale.isModified, "dangling reference preserved")
    try stale.updatePrompt("a", text: "删除失效引用")
    try expect(stale.preview.document.nodes[1].promptReferences.isEmpty, "explicit removal")
    for text in ["图像 @image3", "@image0", "/api/files/extra.png"] {
        do {
            try draft.updatePrompt("a", text: text)
            throw CheckFailure(description: "invalid token accepted")
        } catch is ImageEditError {}
    }
    try expect(!draft.isModified, "failed prompt edit leaves original")
}

func checkImageNumberChanges() throws {
    var draft = try openDraft("""
    {"id":"d","name":"十图","nodes":[
        {"id":"first","type":"io","data":{"_fileIds":[1,2],"_fileKinds":["image","image"],"content":["a","b"]}},
        {"id":"second","type":"io","data":{"_fileIds":[3,4,5,6,7,8,9,10],
          "_fileKinds":["image","image","image","image","image","image","image","image"],
          "content":["c","d","e","f","g","h","i","j"]}},
        {"id":"ai","type":"ai","data":{"mode":"image","model":"demo::seedream-5.5","inputOrder":{"image":["b","a"]},
          "prompt":"@image9 和 @image10","promptImageRefs":[{"offset":0,"id":"a/f1"},{"offset":10,"id":"a/f2"}]}}
    ],"edges":[{"id":"a","source":"first","target":"ai"},{"id":"b","source":"second","target":"ai"}]}
    """)
    try draft.reorderImages("first", from: 0, to: 1)
    let node = draft.preview.document.nodes[2]
    try expectEqual(node.data["prompt"], .string("@image10 和 @image9"), "9 to 10")
    try expectEqual(node.promptReferences.map(\.start), [0,11], "adjust following offsets")
    try expectEqual(node.promptReferences.map(\.length), [8,7], "new token widths")
    try expect(node.data["promptRefs"] == nil, "kept original binding key")
}
