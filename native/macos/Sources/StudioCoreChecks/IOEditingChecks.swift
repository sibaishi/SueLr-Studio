import Foundation
import ImageIO
import StudioCore

private func makeTestPNG(width: Int, height: Int = 4) throws -> Data {
    let buffer = NSMutableData()
    let context = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    let dest = CGImageDestinationCreateWithData(buffer, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, context.makeImage()!, nil)
    try expect(CGImageDestinationFinalize(dest), "encode test PNG")
    return buffer as Data
}

private func openTempJSONDraft(_ json: String) throws -> (draft: WorkflowDraft, url: URL) {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("m12-\(UUID().uuidString).json")
    try Data(json.utf8).write(to: url)
    return (WorkflowDraft(try WorkflowImport.read(url)), url)
}

func checkIOInputReplaceUndoAndRoundTrip() throws {
    let pngA = try makeTestPNG(width: 4)
    let pngB = try makeTestPNG(width: 6)
    let pngReplaced = try makeTestPNG(width: 12)

    let workflowJSON = """
    {"id":"wf_m12","name":"M1.2 测试","nodes":[
      {"id":"io_img","type":"io","data":{"label":"参考图","ioKind":"image"}},
      {"id":"io_txt","type":"io","data":{"label":"文案输入","ioKind":"text","text":"初始文案"}},
      {"id":"ai_1","type":"ai","data":{"label":"生图节点","mode":"image","prompt":""}}
    ],"edges":[
      {"id":"e_img","source":"io_img","target":"ai_1","sourceHandle":"result","targetHandle":"input"},
      {"id":"e_txt","source":"io_txt","target":"ai_1","sourceHandle":"result","targetHandle":"input"}
    ]}
    """
    let (initialDraft, srcURL) = try openTempJSONDraft(workflowJSON)
    let outZip = FileManager.default.temporaryDirectory.appendingPathComponent("m12-out-\(UUID().uuidString).zip")
    defer {
        try? FileManager.default.removeItem(at: srcURL)
        try? FileManager.default.removeItem(at: outZip)
    }

    var draft = initialDraft

    // 1. Add two images & edit text
    let inputA = try ImportedMediaInput.fromData(pngA, fileName: "ref-a.png", preferredMimeType: "image/png")
    let inputB = try ImportedMediaInput.fromData(pngB, fileName: "ref-b.png", preferredMimeType: "image/png")
    let added = try draft.addAttachments(to: "io_img", inputs: [inputA, inputB])
    try expectEqual(added.count, 2, "two images added")
    try expectEqual(draft.thumbnails[added[0].url]?.width, 4, "thumb A width")
    try expectEqual(draft.thumbnails[added[1].url]?.width, 6, "thumb B width")

    try draft.updateIOText("io_txt", text: "更新后的中文需求文案")
    try expectEqual(draft.preview.document.nodes[1].ioText, "更新后的中文需求文案", "IO text updated")

    // Bind both images in AI prompt
    try draft.updatePrompt("ai_1", text: "主体用 @image1，风格参考 @image2")
    let boundBefore = draft.preview.document.nodes[2].promptReferences.map(\.slotId)
    try expectEqual(boundBefore, ["e_img/f1", "e_img/f2"], "bound slot IDs")

    // 2. Replace image #1 and verify undo restores original image + thumbnail
    let inputReplaced = try ImportedMediaInput.fromData(pngReplaced, fileName: "ref-new.png", preferredMimeType: "image/png")
    let replacedAsset = try draft.replaceAttachment(in: "io_img", at: 0, with: inputReplaced)
    try expectEqual(draft.preview.document.nodes[0].attachments[0].name, "ref-new.png", "replaced filename")
    try expectEqual(draft.preview.document.nodes[0].attachments[0].url, replacedAsset.url, "replaced url")
    try expectEqual(draft.preview.document.nodes[0].attachments[0].id, "1", "replaced keeps stable file ID")
    try expectEqual(draft.thumbnails[replacedAsset.url]?.width, 12, "replaced thumbnail")

    draft.undo()
    try expectEqual(draft.preview.document.nodes[0].attachments[0].name, "ref-a.png", "undo restores original filename")
    try expectEqual(draft.preview.document.nodes[0].attachments[0].url, added[0].url, "undo restores original url")
    try expectEqual(draft.thumbnails[added[0].url]?.width, 4, "undo keeps original thumbnail")

    draft.redo()
    try expectEqual(draft.preview.document.nodes[0].attachments[0].url, replacedAsset.url, "redo restores replacement")

    // 3. Reorder replaced image and export portable ZIP (even though source was JSON!)
    try draft.reorderAttachments("io_img", from: 0, to: 1)
    try expectEqual(draft.preview.document.nodes[2].data["prompt"]?.stringValue, "主体用 @image2，风格参考 @image1", "reordered prompt")
    try expect(draft.prefersArchiveExport, "prefers archive export when assets exist")
    try draft.writeCopy(to: outZip)

    // 4. Reopen exported ZIP and verify order, text, bytes, and references
    let reopened = try WorkflowImport.read(outZip)
    try expectEqual(reopened.assets.count, 2, "only live 2 assets exported")
    try expectEqual(reopened.preview.document.nodes[0].attachments.map(\.name), ["ref-b.png", "ref-new.png"], "reopened order")
    try expectEqual(reopened.preview.document.nodes[1].ioText, "更新后的中文需求文案", "reopened text")
    try expectEqual(reopened.preview.document.nodes[2].data["prompt"]?.stringValue, "主体用 @image2，风格参考 @image1", "reopened prompt")
    try expectEqual(reopened.preview.document.nodes[2].promptReferences.map(\.slotId), ["e_img/f1", "e_img/f2"], "reopened refs")
    let assetNew = reopened.assets.first { $0.fileName == "ref-new.png" }
    try expectEqual(assetNew?.data, pngReplaced, "reopened replacement bytes match")
}

func checkIODeleteReferencedImageAndTypeSwitching() throws {
    let pngA = try makeTestPNG(width: 4)
    let pngB = try makeTestPNG(width: 6)
    let workflowJSON = """
    {"id":"wf_m12_ref","name":"引用删除与类型切换","nodes":[
      {"id":"io_1","type":"io","data":{"label":"图库"}},
      {"id":"ai_1","type":"ai","data":{"label":"主生图","mode":"image","prompt":""}}
    ],"edges":[
      {"id":"e1","source":"io_1","target":"ai_1","sourceHandle":"result","targetHandle":"input"}
    ]}
    """
    let (initialDraft, srcURL) = try openTempJSONDraft(workflowJSON)
    defer { try? FileManager.default.removeItem(at: srcURL) }
    var draft = initialDraft

    let a = try ImportedMediaInput.fromData(pngA, fileName: "a.png")
    let b = try ImportedMediaInput.fromData(pngB, fileName: "b.png")
    try draft.addAttachments(to: "io_1", inputs: [a, b])
    try draft.updatePrompt("ai_1", text: "融合 @image1 和 @image2")

    // Deleting referenced image without force must throw structured IOEditError.attachmentReferenced
    let usages = draft.downstreamReferences(for: "io_1", attachmentIndex: 0)
    try expectEqual(usages.count, 1, "one downstream usage")
    try expectEqual(usages[0].nodeLabel, "主生图", "usage node label")
    try expectEqual(usages[0].tokens, ["@image1"], "usage token")

    do {
        try draft.removeAttachment(in: "io_1", at: 0, force: false)
        throw CheckFailure(description: "deleting referenced image without force must throw")
    } catch IOEditError.attachmentReferenced(let fileName, let errUsages) {
        try expectEqual(fileName, "a.png", "referenced filename")
        try expectEqual(errUsages.count, 1, "referenced usage count")
    }

    // Confirmed delete removes @image1 and renumbers @image2 -> @image1 atomically
    try draft.removeAttachment(in: "io_1", at: 0, force: true)
    try expectEqual(draft.preview.document.nodes[0].attachments.map(\.name), ["b.png"], "only b.png remains")
    try expectEqual(draft.preview.document.nodes[1].data["prompt"]?.stringValue, "融合  和 @image1", "prompt updated and renumbered")
    try expectEqual(draft.preview.document.nodes[1].promptReferences.map(\.slotId), ["e1/f2"], "surviving ref")

    // Undo restores both deleted image AND original prompt!
    draft.undo()
    try expectEqual(draft.preview.document.nodes[0].attachments.map(\.name), ["a.png", "b.png"], "undo restored deleted image")
    try expectEqual(draft.preview.document.nodes[1].data["prompt"]?.stringValue, "融合 @image1 和 @image2", "undo restored prompt")

    // Switching kind with referenced media requires forceClear
    do {
        try draft.setIOKind("io_1", to: .video, forceClear: false)
        throw CheckFailure(description: "kind switch with referenced media must throw")
    } catch IOEditError.attachmentReferenced {}

    // Force switch to video, add 2 video files, reorder them
    try draft.setIOKind("io_1", to: .video, forceClear: true)
    try expectEqual(draft.preview.document.nodes[0].ioKind, .video, "switched to video")
    try expect(draft.preview.document.nodes[0].attachments.isEmpty, "cleared images on switch")
    try expect(draft.preview.document.nodes[1].promptReferences.isEmpty, "cleared downstream refs on switch")

    let v1 = try ImportedMediaInput.fromData(Data([0, 0, 0, 24, 102, 116, 121, 112]), fileName: "clip1.mp4")
    let v2 = try ImportedMediaInput.fromData(Data([0, 0, 0, 24, 102, 116, 121, 112, 1]), fileName: "clip2.mp4")
    try draft.addAttachments(to: "io_1", inputs: [v1, v2])
    try draft.reorderAttachments("io_1", from: 0, to: 1)
    try expectEqual(draft.preview.document.nodes[0].attachments.map(\.name), ["clip2.mp4", "clip1.mp4"], "reordered videos")

    // Switch to audio requires confirmation when content exists
    do {
        try draft.setIOKind("io_1", to: .audio, forceClear: false)
        throw CheckFailure(description: "kind switch with video content must throw")
    } catch IOEditError.kindSwitchWouldClearContent(let current) {
        try expectEqual(current, .video, "current kind reported")
    }
    try draft.setIOKind("io_1", to: .audio, forceClear: true)
    let aud = try ImportedMediaInput.fromData(Data("ID3demo".utf8), fileName: "voice.mp3")
    try draft.addAttachments(to: "io_1", inputs: [aud])
    try expectEqual(draft.preview.document.nodes[0].ioKind, .audio, "audio ioKind")
    try expectEqual(draft.preview.document.nodes[0].attachments.map(\.name), ["voice.mp3"], "audio attachment")
}
