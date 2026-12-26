import Foundation
import StudioCore

func checkAIModeSwitchingAndCapabilities() throws {
    let raw = """
    {"id":"wf_m13","name":"M1.3 AI 参数测试","nodes":[
      {"id":"ai_1","type":"ai","data":{"label":"全能 AI","mode":"image"}}
    ],"edges":[]}
    """
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("m13-\(UUID().uuidString).json")
    let out = FileManager.default.temporaryDirectory.appendingPathComponent("m13-out-\(UUID().uuidString).json")
    defer {
        try? FileManager.default.removeItem(at: file)
        try? FileManager.default.removeItem(at: out)
    }
    try Data(raw.utf8).write(to: file)

    var conn = ProviderConnection(name: "测试连接", base: "https://api.example.com")
    try conn.addModel("nano-banana-3", kind: .image, manual: true)
    try conn.addModel("seedream-5.5", kind: .image, manual: true)
    try conn.addModel("doubao-seedance-2-5-260628", kind: .video, manual: true)
    try conn.addModel("sora-2", kind: .video, manual: true)
    try conn.addModel("gpt-5", kind: .chat, manual: true)
    try conn.addModel("tts-1", kind: .audio, manual: true)

    let nbCaps = ImageModelCapabilities.resolve(for: "\(conn.id)::nano-banana-3")
    try expect(nbCaps.resolutions.contains("8k"), "Nano Banana 3 supports 8k")
    let sdCaps = ImageModelCapabilities.resolve(for: "\(conn.id)::seedream-5.5")
    try expectEqual(sdCaps.resolutions, ["auto", "2k", "4k"], "Seedream 5.5 resolutions")
    try expectEqual(sdCaps.maxReferenceImages, 10, "Seedream 5.5 supports 10 ref images")

    let seedance25 = VideoModelCapabilities.resolve(for: "\(conn.id)::doubao-seedance-2-5-260628")
    try expectEqual(seedance25.durationMax, 30, "Seedance 2.5 max 30s")
    try expect(seedance25.allowAutoDuration && seedance25.firstLastFrame && seedance25.generateAudio, "Seedance 2.5 capabilities")

    let sora = VideoModelCapabilities.resolve(for: "\(conn.id)::sora-2")
    try expectEqual(sora.durations, [4, 8, 12], "Sora durations")
    try expect(!sora.allowAutoDuration && !sora.firstLastFrame && !sora.watermark, "Sora lacks auto/firstLast/watermark")

    var draft = WorkflowDraft(try WorkflowImport.read(file))

    // 1. Configure Image mode with Nano Banana 3 and 8K resolution + batch 4
    try draft.updateAIParameters("ai_1", patch: [
        "model": .string("\(conn.id)::nano-banana-3"),
        "ratio": .string("16:9"),
        "imageResolution": .string("8k"),
        "output_format": .string("webp"),
        "n": .int(4),
    ])
    try expect(draft.preview.document.nodes[0].incompatibleAIParameters().isEmpty, "8k valid for Nano Banana 3")

    // Switch image model to Seedream 5.5 -> must warn about 8k incompatibility!
    try draft.updateAIParameters("ai_1", patch: ["model": .string("\(conn.id)::seedream-5.5")])
    let imageWarnings = draft.preview.document.nodes[0].incompatibleAIParameters()
    try expectEqual(imageWarnings.map(\.key), ["imageResolution"], "Seedream 5.5 flags 8k incompatible")

    try draft.resetIncompatibleAIParameters("ai_1")
    try expectEqual(draft.preview.document.nodes[0].data["imageResolution"], .string("auto"), "reset 8k -> auto")
    try expect(draft.preview.document.nodes[0].incompatibleAIParameters().isEmpty, "no warnings after reset")

    // 2. Switch to Video mode, configure Seedance 2.5 (auto duration -1, 21:9, 4k, firstLastFrame, watermark, generateAudio)
    try draft.switchAIMode("ai_1", to: .video)
    try draft.updateAIParameters("ai_1", patch: [
        "model": .string("\(conn.id)::doubao-seedance-2-5-260628"),
        "duration": .int(-1),
        "ratio": .string("21:9"),
        "videoResolution": .string("4k"),
        "firstLastFrame": .bool(true),
        "watermark": .bool(false),
        "generateAudio": .bool(true),
    ])
    try expect(draft.preview.document.nodes[0].incompatibleAIParameters().isEmpty, "Seedance 2.5 supports all selected params")

    // Switch video model to Sora 2 -> must flag duration, ratio, videoResolution, firstLastFrame, watermark, generateAudio!
    try draft.updateAIParameters("ai_1", patch: ["model": .string("\(conn.id)::sora-2")])
    let videoWarnKeys = Set(draft.preview.document.nodes[0].incompatibleAIParameters().map(\.key))
    try expectEqual(
        videoWarnKeys,
        Set(["duration", "ratio", "videoResolution", "firstLastFrame", "watermark", "generateAudio"]),
        "Sora 2 reports all 6 incompatible params"
    )
    try draft.resetIncompatibleAIParameters("ai_1")
    try expect(draft.preview.document.nodes[0].incompatibleAIParameters().isEmpty, "video incompatibilities cleared")
    try expectEqual(draft.preview.document.nodes[0].data["duration"], .int(4), "duration reset to Sora first valid (4s)")
    try expectEqual(draft.preview.document.nodes[0].data["firstLastFrame"], .bool(false), "firstLastFrame reset to false")

    // 3. Switch to Audio mode, set voice & model; switch to Chat mode, set preset & web search; then switch back to Image & verify model memory!
    try draft.switchAIMode("ai_1", to: .audio)
    try draft.updateAIParameters("ai_1", patch: [
        "model": .string("\(conn.id)::tts-1"),
        "voice": .string("nova"),
    ])
    try draft.switchAIMode("ai_1", to: .chat)
    try draft.updateAIParameters("ai_1", patch: [
        "model": .string("\(conn.id)::gpt-5"),
        "textPreset": .string("storyboard"),
        "enableWebSearch": .bool(true),
    ])

    // Switch back to video -> remembers sora-2! Switch back to image -> remembers seedream-5.5!
    try draft.switchAIMode("ai_1", to: .video)
    try expectEqual(draft.preview.document.nodes[0].aiModelRoute, "\(conn.id)::sora-2", "video model restored from _modeModels")
    try draft.switchAIMode("ai_1", to: .image)
    try expectEqual(draft.preview.document.nodes[0].aiModelRoute, "\(conn.id)::seedream-5.5", "image model restored from _modeModels")

    // 4. Write copy & reopen -> verify all modes' saved models & valid parameters survive!
    try draft.writeCopy(to: out)
    let reopened = try WorkflowImport.read(out)
    let ai = reopened.preview.document.nodes[0]
    try expectEqual(ai.aiPrimaryMode, .image, "reopened mode")
    try expectEqual(ai.aiModelRoute, "\(conn.id)::seedream-5.5", "reopened model")
    try expectEqual(ai.data["n"], .int(4), "reopened batch count")
    try expectEqual(ai.data["voice"], .string("nova"), "reopened audio voice")
    try expectEqual(ai.data["textPreset"], .string("storyboard"), "reopened chat preset")
    try expectEqual(ai.data["enableWebSearch"], .bool(true), "reopened web search")
    try expectEqual(ai.data["_modeModels"]?["video"]?.stringValue, "\(conn.id)::sora-2", "reopened _modeModels.video")
    try expectEqual(ai.data["_modeModels"]?["chat"]?.stringValue, "\(conn.id)::gpt-5", "reopened _modeModels.chat")
    try expectEqual(ai.data["_modeModels"]?["audio"]?.stringValue, "\(conn.id)::tts-1", "reopened _modeModels.audio")
}
