import Foundation

// MARK: - Storyboard & Text Split Parsers (aligned with src/domains/workflow/lib/nodeExtensionActions.ts)

public struct StoryboardShot: Sendable, Equatable {
    public let title: String
    public let scene: String
    public let prompt: String
    public let camera: String?
    public let duration: String?
    public let dialogue: String?

    public init(
        title: String,
        scene: String = "",
        prompt: String,
        camera: String? = nil,
        duration: String? = nil,
        dialogue: String? = nil
    ) {
        self.title = title
        self.scene = scene
        self.prompt = prompt
        self.camera = camera
        self.duration = duration
        self.dialogue = dialogue
    }
}

public enum WorkflowTextParser {
    public static func parseStoryboardShots(_ rawText: String) -> [StoryboardShot] {
        let input = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty else { return [] }

        // 1. JSON candidates (fenced ```json ...``` or bare JSON containing shots)
        for candidate in extractJSONCandidates(from: input) {
            let shots = parseShotsFromJSON(candidate)
            if !shots.isEmpty { return shots }
        }

        // Strip fenced code blocks before heading/numbered parsing
        let markdownText = stripFencedBlocks(input).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !markdownText.isEmpty else { return [] }
        let lines = markdownText.components(separatedBy: .newlines)

        // 2. Explicit "镜头 N" / "分镜 N" / "Shot N" / "Scene N" headings
        if let explicitRegex = try? NSRegularExpression(
            pattern: #"^\s*(?:#{1,6}\s*|\*\*\s*)?(?:(?:镜头|分镜|Shot|Scene)\s*#?\s*\d+)(?:\s*[:：\-—.|、]\s*|\s+)(.*)$"#,
            options: [.caseInsensitive]
        ) {
            var starts: [(lineIndex: Int, title: String)] = []
            for (idx, line) in lines.enumerated() {
                let ns = line as NSString
                let range = NSRange(location: 0, length: ns.length)
                if let match = explicitRegex.firstMatch(in: line, range: range) {
                    let trailing = match.range(at: 1).location != NSNotFound
                        ? stripMarkdown(ns.substring(with: match.range(at: 1)))
                        : ""
                    let fallback = stripMarkdown(line.replacingOccurrences(of: #"^#{1,6}\s*"#, with: "", options: .regularExpression))
                    starts.append((idx, trailing.isEmpty ? fallback : trailing))
                }
            }
            if !starts.isEmpty {
                let shots = buildShots(from: starts, lines: lines)
                if !shots.isEmpty { return shots }
            }
        }

        // 3. Numbered Markdown shot items ("1. 镜头标题\n - 画面提示词：...")
        if let numberedRegex = try? NSRegularExpression(
            pattern: #"^\s*(?:#{1,6}\s*)?\d+[.、)]\s+(?:\*\*)?(.+?)(?:\*\*)?\s*$"#,
            options: []
        ) {
            var starts: [(lineIndex: Int, title: String)] = []
            for (idx, line) in lines.enumerated() {
                let ns = line as NSString
                if let match = numberedRegex.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)),
                   match.range(at: 1).location != NSNotFound {
                    starts.append((idx, stripMarkdown(ns.substring(with: match.range(at: 1)))))
                }
            }
            if starts.count >= 2 {
                let signalRegex = try? NSRegularExpression(
                    pattern: #"(镜头|分镜|景别|运镜|特写|全景|中景|远景|提示词|画面|shot|scene|camera|prompt)"#,
                    options: [.caseInsensitive]
                )
                let hasSignal = signalRegex?.firstMatch(
                    in: markdownText,
                    range: NSRange(location: 0, length: (markdownText as NSString).length)
                ) != nil
                let hasBody = starts.enumerated().contains { idx, item in
                    let nextLine = idx + 1 < starts.count ? starts[idx + 1].lineIndex : lines.count
                    return lines[(item.lineIndex + 1)..<nextLine].contains { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
                }
                if hasSignal || hasBody {
                    let shots = buildShots(from: starts, lines: lines)
                    if !shots.isEmpty { return shots }
                }
            }
        }

        return []
    }

    public static func formatStoryboardCardText(_ shot: StoryboardShot, index: Int) -> String {
        var lines: [String] = []
        if !shot.title.isEmpty { lines.append("【镜头 \(index + 1)】\(shot.title)") }
        if !shot.scene.isEmpty { lines.append("场景：\(shot.scene)") }
        if let cam = shot.camera, !cam.isEmpty { lines.append("运镜：\(cam)") }
        if let dur = shot.duration, !dur.isEmpty { lines.append("时长：\(dur)") }
        if let dlg = shot.dialogue, !dlg.isEmpty { lines.append("台词：\(dlg)") }
        if !shot.prompt.isEmpty && lines.count <= 1 {
            lines.append(shot.prompt)
        }
        let joined = lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return joined.isEmpty ? shot.prompt : joined
    }

    public static func splitTextItems(_ rawText: String, strategy: String = "auto") -> [String] {
        let raw = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return [] }

        switch strategy {
        case "json":
            return splitJSONItems(raw)
        case "numbered":
            return splitNumberedItems(raw)
        case "paragraphs", "blank-line":
            return splitParagraphItems(raw)
        case "lines", "line":
            return splitLineItems(raw)
        default:
            let jsonItems = splitJSONItems(raw)
            if jsonItems.count >= 2 { return jsonItems }
            let numberedItems = splitNumberedItems(raw)
            if numberedItems.count >= 2 { return numberedItems }
            let paragraphItems = splitParagraphItems(raw)
            if paragraphItems.count >= 2 { return paragraphItems }
            return splitLineItems(raw)
        }
    }

    // MARK: - Private Parsing Helpers

    private static func extractJSONCandidates(from raw: String) -> [JSONValue] {
        var candidates: [JSONValue] = []
        let decoder = JSONDecoder()

        func tryDecode(_ snippet: String) {
            if let data = snippet.data(using: .utf8),
               let parsed = try? decoder.decode(JSONValue.self, from: data) {
                candidates.append(parsed)
            }
        }

        // Fenced code blocks
        if let fenceRegex = try? NSRegularExpression(pattern: #"```(?:json)?\s*([\s\S]*?)```"#, options: [.caseInsensitive]) {
            let ns = raw as NSString
            let matches = fenceRegex.matches(in: raw, range: NSRange(location: 0, length: ns.length))
            for m in matches where m.range(at: 1).location != NSNotFound {
                tryDecode(ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines))
            }
        }

        // Bare JSON or object containing "shots"
        tryDecode(raw)
        if let shotsRange = raw.range(of: "\"shots\""),
           let openBrace = raw[..<shotsRange.lowerBound].lastIndex(of: "{"),
           let closeBrace = raw.lastIndex(of: "}"),
           openBrace < closeBrace {
            tryDecode(String(raw[openBrace...closeBrace]))
        }
        return candidates
    }

    private static func parseShotsFromJSON(_ value: JSONValue) -> [StoryboardShot] {
        let array: [JSONValue]?
        if let arr = value.arrayValue {
            array = arr
        } else if let obj = value.objectValue {
            array = obj["shots"]?.arrayValue ?? obj["storyboard"]?.arrayValue ?? obj["scenes"]?.arrayValue
        } else {
            array = nil
        }
        guard let entries = array else { return [] }

        var shots: [StoryboardShot] = []
        for (idx, entry) in entries.enumerated() {
            if let str = entry.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !str.isEmpty {
                shots.append(StoryboardShot(title: "镜头 \(idx + 1)", prompt: str))
                continue
            }
            guard let rec = entry.objectValue else { continue }
            let prompt = readFirstString(rec, keys: ["prompt", "imagePrompt", "image_prompt", "visualPrompt", "visual", "description", "画面提示词", "生图提示词", "画面"]) ?? ""
            let scene = readFirstString(rec, keys: ["scene", "setting", "location", "场景"]) ?? ""
            let title = readFirstString(rec, keys: ["title", "name", "shotTitle", "shot", "镜头"]) ?? "镜头 \(idx + 1)"
            let camera = readFirstString(rec, keys: ["camera", "shotType", "movement", "运镜", "景别"])
            let duration = readFirstString(rec, keys: ["duration", "seconds", "时长"])
            let dialogue = readFirstString(rec, keys: ["dialogue", "voiceover", "narration", "台词", "旁白"])
            let effectivePrompt = !prompt.isEmpty ? prompt : (!scene.isEmpty ? scene : title)
            guard !effectivePrompt.isEmpty else { continue }
            shots.append(StoryboardShot(
                title: title,
                scene: scene,
                prompt: effectivePrompt,
                camera: camera,
                duration: duration,
                dialogue: dialogue
            ))
        }
        return shots
    }

    private static func readFirstString(_ obj: [String: JSONValue], keys: [String]) -> String? {
        for key in keys {
            if let s = obj[key]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty {
                return s
            }
            if let i = obj[key]?.intValue {
                return String(i)
            }
        }
        return nil
    }

    private static func stripFencedBlocks(_ input: String) -> String {
        input.replacingOccurrences(of: #"```[\s\S]*?```"#, with: "", options: .regularExpression)
    }

    private static func stripMarkdown(_ text: String) -> String {
        text
            .replacingOccurrences(of: #"^\*{1,2}|\*{1,2}$"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"^`+|`+$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func buildShots(from starts: [(lineIndex: Int, title: String)], lines: [String]) -> [StoryboardShot] {
        let fieldRegex = try? NSRegularExpression(
            pattern: #"^(?:\*\*)?(场景与时间|场景|Scene|画面提示词|生图提示词|提示词|画面描述|画面|Prompt|景别与运镜|景别|运镜|Camera|时长|Duration|台词/旁白|台词|旁白|Dialogue)(?:\*\*)?\s*[:：]\s*(.+)$"#,
            options: [.caseInsensitive]
        )
        var result: [StoryboardShot] = []
        for (idx, start) in starts.enumerated() {
            let endLine = idx + 1 < starts.count ? starts[idx + 1].lineIndex : lines.count
            let bodyLines = Array(lines[(start.lineIndex + 1)..<endLine])
            var scene = ""
            var prompt = ""
            var camera: String?
            var duration: String?
            var dialogue: String?
            var freeLines: [String] = []

            for rawLine in bodyLines {
                let line = rawLine.replacingOccurrences(of: #"^\s*[-*•]\s*"#, with: "", options: .regularExpression)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                guard !line.isEmpty else { continue }
                let ns = line as NSString
                if let match = fieldRegex?.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)),
                   match.range(at: 1).location != NSNotFound,
                   match.range(at: 2).location != NSNotFound {
                    let key = ns.substring(with: match.range(at: 1)).lowercased()
                    let val = stripMarkdown(ns.substring(with: match.range(at: 2)))
                    guard !val.isEmpty else { continue }
                    if key.hasPrefix("场景") || key.hasPrefix("scene") { scene = val }
                    else if key.hasPrefix("画面") || key.hasPrefix("提示词") || key.hasPrefix("生图") || key.hasPrefix("prompt") { prompt = val }
                    else if key.hasPrefix("景别") || key.hasPrefix("运镜") || key.hasPrefix("camera") { camera = val }
                    else if key.hasPrefix("时长") || key.hasPrefix("duration") { duration = val }
                    else if key.hasPrefix("台词") || key.hasPrefix("旁白") || key.hasPrefix("dialogue") { dialogue = val }
                } else {
                    freeLines.append(stripMarkdown(line))
                }
            }
            let cleanedTitle = start.title.isEmpty ? "镜头 \(idx + 1)" : start.title
            let effectivePrompt = !prompt.isEmpty ? prompt : (!freeLines.isEmpty ? freeLines.joined(separator: " ") : (!scene.isEmpty ? scene : cleanedTitle))
            guard !effectivePrompt.isEmpty else { continue }
            result.append(StoryboardShot(
                title: cleanedTitle,
                scene: scene,
                prompt: effectivePrompt,
                camera: camera,
                duration: duration,
                dialogue: dialogue
            ))
        }
        return result
    }

    private static func formatJSONItem(_ item: JSONValue) -> String {
        if let s = item.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty { return s }
        if let i = item.intValue { return String(i) }
        if let obj = item.objectValue {
            if let primary = readFirstString(obj, keys: ["prompt", "text", "content", "description", "title"]) {
                return primary
            }
            if let data = try? JSONEncoder().encode(item), let s = String(data: data, encoding: .utf8) {
                return s
            }
        }
        return ""
    }

    private static func splitJSONItems(_ raw: String) -> [String] {
        for candidate in extractJSONCandidates(from: raw) {
            if let arr = candidate.arrayValue {
                let items = arr.map(formatJSONItem).filter { !$0.isEmpty }
                if !items.isEmpty { return items }
            } else if let obj = candidate.objectValue {
                for key in ["items", "prompts", "shots", "list", "lines", "texts"] {
                    if let arr = obj[key]?.arrayValue {
                        let items = arr.map(formatJSONItem).filter { !$0.isEmpty }
                        if !items.isEmpty { return items }
                    }
                }
            }
        }
        return []
    }

    private static func splitNumberedItems(_ raw: String) -> [String] {
        guard let regex = try? NSRegularExpression(
            pattern: #"^\s*(?:\d+[.、)]|第[一二三四五六七八九十\d]+[条项段章])\s+(.*)$"#,
            options: []
        ) else { return [] }
        let lines = raw.components(separatedBy: .newlines)
        var items: [String] = []
        var current: [String] = []
        for line in lines {
            let ns = line as NSString
            if let match = regex.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)),
               match.range(at: 1).location != NSNotFound {
                if !current.isEmpty {
                    items.append(current.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines))
                }
                current = [ns.substring(with: match.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)]
            } else if !current.isEmpty && !line.trimmingCharacters(in: .whitespaces).isEmpty {
                current.append(line.trimmingCharacters(in: .whitespaces))
            }
        }
        if !current.isEmpty {
            items.append(current.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return items.filter { !$0.isEmpty }
    }

    private static func splitParagraphItems(_ raw: String) -> [String] {
        raw.replacingOccurrences(of: "\r\n", with: "\n")
            .components(separatedBy: "\n\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    private static func splitLineItems(_ raw: String) -> [String] {
        raw.components(separatedBy: .newlines)
            .map {
                $0.replacingOccurrences(of: #"^\s*[-*•]\s+"#, with: "", options: .regularExpression)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
            }
            .filter { !$0.isEmpty }
    }
}

// MARK: - Output Subset Selection & Header Metadata Helpers on WorkflowNode

public extension WorkflowNode {
    /// Returns normalized subset indices when only a partial subset of outputs is selected for downstream passing.
    /// Returns `nil` when all outputs pass through (default behavior).
    func selectedOutputIndices(totalCount: Int) -> [Int]? {
        guard totalCount > 1, let raw = data["selectedOutputIndices"]?.arrayValue else { return nil }
        let valid = Array(Set(raw.compactMap(\.intValue).filter { $0 >= 0 && $0 < totalCount })).sorted()
        guard !valid.isEmpty && valid.count < totalCount else { return nil }
        return valid
    }

    /// Compact right-side metadata badge text matching Electron `V2WorkflowNode.tsx`.
    func compactHeaderMetaBadge(hasUpstream: Bool, outputCount: Int) -> String {
        if normalizedType == "ai" {
            guard let runtime = explicitAIMode else { return "待选型" }
            if let subset = selectedOutputIndices(totalCount: outputCount) {
                return "传 \(subset.count)/\(outputCount)"
            }
            if runtime == .image {
                let task = data["imageTaskMode"]?.stringValue ?? "generate"
                let taskBadges: [String: String] = [
                    "inpaint": "重绘",
                    "erase": "消除",
                    "outpaint": "扩图",
                    "upscale": "放大",
                    "remove-bg": "抠图",
                    "relight": "打光",
                    "decompose": "拆层",
                    "multi-view": "视角",
                    "scene-swap": "换景",
                    "face-edit": "人脸",
                ]
                if task != "generate", let badge = taskBadges[task] { return badge }
            }
            if data["batchMode"]?.boolValue == true { return "批量" }
            if let rawModel = data["model"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !rawModel.isEmpty {
                let bare = rawModel.components(separatedBy: "::").last ?? rawModel
                let short = bare.components(separatedBy: "/").last ?? bare
                if !short.isEmpty { return short }
            }
            return runtime.title
        }

        if normalizedType == "io" {
            if hasUpstream { return "上游" }
            let files = attachments
            let hasText = !ioText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            let kinds = Set(files.map { $0.kind.flatMap(IONodeKind.init(rawValue:)) ?? Self.classifyURLKind($0.url) })
            if (hasText && !files.isEmpty) || kinds.count > 1 { return "混合" }
            if hasText {
                let len = ioText.trimmingCharacters(in: .whitespacesAndNewlines).count
                return len >= 1000 ? String(format: "%.1fk 字", Double(len) / 1000.0) : "\(len) 字"
            }
            if !files.isEmpty {
                let kind = kinds.first ?? .image
                let unit = kind == .image ? "张" : (kind == .video ? "段" : "条")
                return "\(files.count) \(unit)"
            }
            return "待输入"
        }

        return ""
    }
}

// MARK: - Wave 0 Atomic Graph Extension Operations on WorkflowDraft

public extension WorkflowDraft {
    /// Updates `selectedOutputIndices` on an AI node (clears the field when selecting all or empty).
    mutating func setSelectedOutputIndices(_ indices: [Int]?, totalCount: Int, for nodeId: String) {
        guard canEdit(nodeId),
              let idx = preview.document.nodes.firstIndex(where: { $0.id == nodeId }) else { return }
        var nodes = preview.document.nodes
        let valid = Array(Set((indices ?? []).filter { $0 >= 0 && $0 < totalCount })).sorted()
        if valid.isEmpty || valid.count >= totalCount {
            nodes[idx].data.removeValue(forKey: "selectedOutputIndices")
        } else {
            nodes[idx].data["selectedOutputIndices"] = .array(valid.map { .int(Int64($0)) })
        }
        commitGraph(nodes: nodes)
    }

    /// Expands parsed storyboard shots into standalone IO shot cards + linked AI image generation nodes in a single undo step.
    @discardableResult
    mutating func expandStoryboard(
        from sourceNodeId: String,
        rawText: String,
        preferredImageModel: String? = nil,
        snapToGrid: Bool = true
    ) -> (createdCount: Int, nodeIds: [String]) {
        let shots = Array(WorkflowTextParser.parseStoryboardShots(rawText).prefix(12))
        guard !shots.isEmpty,
              let sourceNode = preview.document.nodes.first(where: { $0.id == sourceNodeId }) else {
            return (0, [])
        }
        var nodes = preview.document.nodes
        var edges = preview.document.edges
        var createdIds: [String] = []
        let baseX = sourceNode.position.x + sourceNode.width + 120
        let baseY = sourceNode.position.y

        for (index, shot) in shots.enumerated() {
            let rowY = baseY + Double(index) * 260.0
            let ioPos = CanvasTopologyHelper.snap(WorkflowPosition(x: baseX, y: rowY), enabled: snapToGrid)
            let ioId = "io_\(UUID().uuidString.prefix(8).lowercased())"
            let shotLabel = shot.title.hasPrefix("镜头") ? shot.title : "镜头 \(index + 1) · \(shot.title)"
            let cardText = WorkflowTextParser.formatStoryboardCardText(shot, index: index)
            let ioNode = WorkflowNode(
                id: ioId,
                type: "io",
                version: 1,
                position: ioPos,
                data: [
                    "label": .string(shotLabel),
                    "ioKind": .string("text"),
                    "text": .string(cardText),
                ],
                ui: ["width": .int(280), "height": .int(200)]
            )
            nodes.append(ioNode)
            createdIds.append(ioId)

            let aiPos = CanvasTopologyHelper.snap(WorkflowPosition(x: baseX + 400, y: rowY), enabled: snapToGrid)
            let aiId = "ai_\(UUID().uuidString.prefix(8).lowercased())"
            var aiData: [String: JSONValue] = [
                "label": .string("生图 \(index + 1)"),
                "mode": .string("image"),
                "prompt": .string(shot.prompt),
            ]
            if let preferredImageModel, !preferredImageModel.isEmpty {
                aiData["model"] = .string(preferredImageModel)
            } else {
                aiData["model"] = .string("")
            }
            let aiNode = WorkflowNode(
                id: aiId,
                type: "ai",
                version: 1,
                position: aiPos,
                data: aiData,
                ui: ["width": .int(280), "height": .int(220)]
            )
            nodes.append(aiNode)
            createdIds.append(aiId)

            edges.append(WorkflowEdge(
                id: "e_\(ioId)_\(aiId)_\(UUID().uuidString.prefix(6).lowercased())",
                source: ioId,
                target: aiId,
                sourceHandle: "result",
                targetHandle: "input"
            ))
        }

        commitGraph(nodes: nodes, edges: edges)
        return (shots.count, createdIds)
    }

    /// Splits a text block into standalone downstream IO nodes (no incoming edge so each owns its own text).
    @discardableResult
    mutating func splitTextIntoIONodes(
        from sourceNodeId: String,
        rawText: String,
        strategy: String = "auto",
        snapToGrid: Bool = true
    ) -> [String] {
        let items = Array(WorkflowTextParser.splitTextItems(rawText, strategy: strategy).prefix(16))
        guard items.count >= 2,
              let sourceNode = preview.document.nodes.first(where: { $0.id == sourceNodeId }) else {
            return []
        }
        var nodes = preview.document.nodes
        var createdIds: [String] = []
        let baseX = sourceNode.position.x + sourceNode.width + 120
        let baseY = sourceNode.position.y

        for (index, item) in items.enumerated() {
            let pos = CanvasTopologyHelper.snap(WorkflowPosition(x: baseX, y: baseY + Double(index) * 210.0), enabled: snapToGrid)
            let ioId = "io_\(UUID().uuidString.prefix(8).lowercased())"
            nodes.append(WorkflowNode(
                id: ioId,
                type: "io",
                version: 1,
                position: pos,
                data: [
                    "label": .string("拆分片段 \(index + 1)"),
                    "ioKind": .string("text"),
                    "text": .string(item),
                ],
                ui: ["width": .int(280), "height": .int(180)]
            ))
            createdIds.append(ioId)
        }
        commitGraph(nodes: nodes)
        return createdIds
    }

    /// Merges multiple selected text nodes (sorted top-to-bottom) into one standalone IO node.
    @discardableResult
    mutating func mergeTextNodes(
        _ sourceNodeIds: Set<String>,
        textsByNodeId: [String: String],
        snapToGrid: Bool = true
    ) -> String? {
        let sorted = preview.document.nodes
            .filter { sourceNodeIds.contains($0.id) }
            .sorted { $0.position.y != $1.position.y ? $0.position.y < $1.position.y : $0.position.x < $1.position.x }
        let parts = sorted.compactMap { node -> String? in
            let text = (textsByNodeId[node.id] ?? node.ioText).trimmingCharacters(in: .whitespacesAndNewlines)
            return text.isEmpty ? nil : text
        }
        guard parts.count >= 2 else { return nil }
        let merged = parts.joined(separator: "\n\n")
        let maxRight = sorted.map { $0.position.x + $0.width }.max() ?? 300
        let avgY = sorted.map(\.position.y).reduce(0, +) / Double(sorted.count)
        let pos = CanvasTopologyHelper.snap(WorkflowPosition(x: maxRight + 120, y: avgY), enabled: snapToGrid)
        let ioId = "io_\(UUID().uuidString.prefix(8).lowercased())"
        var nodes = preview.document.nodes
        nodes.append(WorkflowNode(
            id: ioId,
            type: "io",
            version: 1,
            position: pos,
            data: [
                "label": .string("合并文本"),
                "ioKind": .string("text"),
                "text": .string(merged),
            ],
            ui: ["width": .int(300), "height": .int(200)]
        ))
        commitGraph(nodes: nodes)
        return ioId
    }

    /// Creates an AI node wired from all selected text nodes (top-to-bottom) with `@text1\n@text2...` references.
    @discardableResult
    mutating func deriveMergedAINode(
        from sourceNodeIds: Set<String>,
        mode: AIPrimaryMode = .chat,
        modelId: String? = nil,
        snapToGrid: Bool = true
    ) -> String? {
        let sorted = preview.document.nodes
            .filter { sourceNodeIds.contains($0.id) && $0.normalizedType != "group" }
            .sorted { $0.position.y != $1.position.y ? $0.position.y < $1.position.y : $0.position.x < $1.position.x }
        guard sorted.count >= 2 else { return nil }
        let maxRight = sorted.map { $0.position.x + $0.width }.max() ?? 300
        let avgY = sorted.map(\.position.y).reduce(0, +) / Double(sorted.count)
        let pos = CanvasTopologyHelper.snap(WorkflowPosition(x: maxRight + 120, y: avgY), enabled: snapToGrid)

        let aiId = "ai_\(UUID().uuidString.prefix(8).lowercased())"
        var nodes = preview.document.nodes
        var edges = preview.document.edges
        var tokens: [String] = []
        for (idx, src) in sorted.enumerated() {
            let edgeId = "e_\(src.id)_\(aiId)_\(UUID().uuidString.prefix(6).lowercased())"
            edges.append(WorkflowEdge(
                id: edgeId,
                source: src.id,
                target: aiId,
                sourceHandle: "result",
                targetHandle: "input"
            ))
            tokens.append("@text\(idx + 1)")
        }
        let promptBody = tokens.joined(separator: "\n")
        var data: [String: JSONValue] = [
            "label": .string("多文本融合"),
            "mode": .string(mode.rawValue),
            "model": .string(modelId ?? ""),
        ]
        if mode == .chat {
            data["systemPrompt"] = .string(promptBody)
        } else {
            data["prompt"] = .string(promptBody)
        }
        nodes.append(WorkflowNode(
            id: aiId,
            type: "ai",
            version: 1,
            position: pos,
            data: data,
            ui: ["width": .int(280), "height": .int(200)]
        ))
        commitGraph(nodes: nodes, edges: edges)
        return aiId
    }

    /// Splits a mixed editable IO node (e.g., text + images, or images + video/audio) into clean single-kind IO nodes.
    @discardableResult
    mutating func splitMixedIONode(_ nodeId: String, snapToGrid: Bool = true) -> [String] {
        guard let source = preview.document.nodes.first(where: { $0.id == nodeId }),
              source.normalizedType == "io",
              !source.hasUpstreamInput(in: preview.document) else { return [] }

        let text = source.ioText.trimmingCharacters(in: .whitespacesAndNewlines)
        let files = source.attachments
        var grouped: [IONodeKind: [WorkflowFileAttachment]] = [:]
        for file in files {
            let kind = file.kind.flatMap(IONodeKind.init(rawValue:)) ?? WorkflowNode.classifyURLKind(file.url)
            grouped[kind, default: []].append(file)
        }
        let totalBuckets = (text.isEmpty ? 0 : 1) + grouped.count
        guard totalBuckets >= 2 else { return [] }

        var nodes = preview.document.nodes
        var createdIds: [String] = []
        let baseX = source.position.x + source.width + 120
        var row = 0

        if !text.isEmpty {
            let pos = CanvasTopologyHelper.snap(WorkflowPosition(x: baseX, y: source.position.y + Double(row) * 210.0), enabled: snapToGrid)
            let id = "io_\(UUID().uuidString.prefix(8).lowercased())"
            nodes.append(WorkflowNode(
                id: id,
                type: "io",
                version: 1,
                position: pos,
                data: [
                    "label": .string("\(source.label) · 文本"),
                    "ioKind": .string("text"),
                    "text": .string(text),
                ],
                ui: ["width": .int(280), "height": .int(180)]
            ))
            createdIds.append(id)
            row += 1
        }

        for kind in [IONodeKind.image, .video, .audio] {
            guard let kindFiles = grouped[kind], !kindFiles.isEmpty else { continue }
            let pos = CanvasTopologyHelper.snap(WorkflowPosition(x: baseX, y: source.position.y + Double(row) * 210.0), enabled: snapToGrid)
            let id = "io_\(UUID().uuidString.prefix(8).lowercased())"
            let rawFiles: [JSONValue] = kindFiles.map { f in
                var obj: [String: JSONValue] = [
                    "id": .string(f.id),
                    "name": .string(f.name),
                    "url": .string(f.url),
                    "kind": .string(kind.rawValue),
                ]
                if let mime = f.mimeType { obj["mimeType"] = .string(mime) }
                return .object(obj)
            }
            nodes.append(WorkflowNode(
                id: id,
                type: "io",
                version: 1,
                position: pos,
                data: [
                    "label": .string("\(source.label) · \(kind.title)"),
                    "ioKind": .string(kind.rawValue),
                    "content": .array(kindFiles.map { .string($0.url) }),
                    "_fileNames": .array(kindFiles.map { .string($0.name) }),
                    "_fileKinds": .array(kindFiles.map { _ in .string(kind.rawValue) }),
                    "files": .array(rawFiles),
                ],
                ui: ["width": .int(280), "height": .int(220)]
            ))
            createdIds.append(id)
            row += 1
        }

        commitGraph(nodes: nodes)
        return createdIds
    }
}
