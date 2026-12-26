import Foundation

/// Electron counts UTF-16 code units. NSRegularExpression and NSString use the same offsets.
enum PromptBindings {
    private static let pattern = try! NSRegularExpression(
        pattern: #"@(image|图|text|audio|video)([0-9]+)"#, options: .caseInsensitive
    )

    static func usages(in node: WorkflowNode, slotIDs: Set<String>) -> [ReferencedAttachmentUsage] {
        guard !slotIDs.isEmpty, node.normalizedType == "ai" else { return [] }
        var found: [ReferencedAttachmentUsage] = []
        for field in ["prompt", "systemPrompt"] {
            let key = field == "systemPrompt" ? "systemPromptRefs" :
                (node.data["promptRefs"] == nil && node.data["promptImageRefs"] != nil ? "promptImageRefs" : "promptRefs")
            let text = (node.data[field]?.stringValue ?? "") as NSString
            let raw = node.data[key]?.arrayValue ?? []
            var tokensBySlot: [String: [String]] = [:]
            for item in raw {
                guard let obj = item.objectValue,
                      let slotId = (obj["id"] ?? obj["slotId"])?.stringValue,
                      slotIDs.contains(slotId) else { continue }
                let offset = (obj["offset"] ?? obj["start"])?.intValue ?? -1
                let length = obj["length"]?.intValue ?? 0
                let token: String
                if offset >= 0, length > 0, offset + length <= text.length {
                    token = text.substring(with: NSRange(location: offset, length: length))
                } else {
                    token = "@image"
                }
                tokensBySlot[slotId, default: []].append(token)
            }
            for (slotId, tokens) in tokensBySlot.sorted(by: { $0.key < $1.key }) {
                found.append(ReferencedAttachmentUsage(
                    nodeId: node.id,
                    nodeLabel: node.label,
                    field: field,
                    slotId: slotId,
                    tokens: tokens
                ))
            }
        }
        return found
    }

    static func update(_ node: inout WorkflowNode, field: String, text: String,
                       previous: [ReferenceImage], current: [ReferenceImage], reordering: Bool,
                       removingIDs: Set<String> = []) throws {
        let key = field == "systemPrompt" ? "systemPromptRefs" :
            (node.data["promptRefs"] == nil && node.data["promptImageRefs"] != nil ? "promptImageRefs" : "promptRefs")
        let oldText = node.data[field]?.stringValue ?? ""
        let raw = node.data[key]?.arrayValue ?? []
        guard node.data[key] == nil || node.data[key]?.arrayValue != nil,
              !WorkflowInspector.isLocalAssetURL(oldText), !WorkflowInspector.isLocalAssetURL(text) else {
            throw ImageEditError.invalidPrompt
        }
        let source = text as NSString
        let matches = pattern.matches(in: text, range: NSRange(location: 0, length: source.length))
        // An edit to the surrounding prose must not repair an obsolete ID by silently
        // assigning today's occupant of the same number. Explicitly clearing all tags is safe.
        if !reordering && removingIDs.isEmpty && !raw.isEmpty && !matches.isEmpty {
            var checked = node
            try update(&checked, field: field, text: oldText,
                       previous: previous, current: previous, reordering: true)
            guard checked.data[field]?.stringValue == oldText else { throw ImageEditError.invalidPrompt }
        }
        var byOffset: [Int: Int] = [:]
        var byID: [String: [String: JSONValue]] = [:]
        for (index, ref) in raw.enumerated() {
            guard let offset = (ref["offset"] ?? ref["start"])?.intValue, offset >= 0,
                  byOffset[offset] == nil, let id = (ref["id"] ?? ref["slotId"])?.stringValue, !id.isEmpty
            else { throw ImageEditError.invalidPrompt }
            byOffset[offset] = index
            byID[id] = ref.objectValue
        }
        var used = Set<Int>()
        var refs: [JSONValue] = []
        var output = ""
        var cursor = 0
        var outputLength = 0
        for match in matches {
            let start = match.range.location
            let kind = source.substring(with: match.range(at: 1)).lowercased()
            let image = kind == "image" || kind == "图"
            let token = source.substring(with: match.range)
            // The older Chinese fixture used approximate offsets. Its slot ID takes priority.
            var index = byOffset[start]
            if index == nil, kind == "图", let fallback = byOffset[start - 1], raw[fallback]["slotId"] != nil {
                index = fallback
            }
            var saved = index.flatMap { raw[$0].objectValue }
            var span = match.range
            if reordering, let length = saved?["length"]?.intValue, length > kind.utf16.count + 1,
               length < span.length, (oldText as NSString).length >= start + length,
               (oldText as NSString).substring(with: NSRange(location: start, length: length)) ==
                    source.substring(with: NSRange(location: start, length: length)) {
                span.length = length // digits directly following a chip belong to prose
            }
            if index == nil && kind != "图" {
                let adjacent = cursor == start && cursor > 0
                if !adjacent && start > 0 && isWord(source.character(at: start - 1), leading: true) { continue }
                if NSMaxRange(span) < source.length && isWord(source.character(at: NSMaxRange(span))) { continue }
            }
            let boundID = (saved?["id"] ?? saved?["slotId"])?.stringValue
            let id: String
            let label: String
            if image {
                let digits = source.substring(with: span).dropFirst(kind.count + 1)
                if reordering, let boundID {
                    id = boundID
                } else {
                    guard let number = Int(digits), number > 0, number <= previous.count else {
                        throw ImageEditError.invalidReference(token)
                    }
                    id = previous[number - 1].id
                }
                if removingIDs.contains(id) {
                    if let index { used.insert(index) }
                    output += source.substring(with: NSRange(location: cursor, length: start - cursor))
                    outputLength += start - cursor
                    cursor = NSMaxRange(span)
                    continue
                }
                guard let position = current.firstIndex(where: { $0.id == id }) else {
                    throw ImageEditError.invalidReference(token)
                }
                label = "@\(kind)\(position + 1)"
                if !reordering && boundID != id { saved = byID[id] }
            } else {
                guard reordering else { throw ImageEditError.invalidReference(token) }
                guard let boundID else { continue }
                id = boundID
                label = source.substring(with: span)
            }
            if let index { used.insert(index) }
            output += source.substring(with: NSRange(location: cursor, length: start - cursor))
            outputLength += start - cursor
            var fields = saved ?? [:]
            let legacy = fields["slotId"] != nil || (saved == nil && kind == "图")
            fields[legacy ? "start" : "offset"] = .int(Int64(outputLength))
            fields[legacy ? "slotId" : "id"] = .string(id)
            fields["length"] = .int(Int64(label.utf16.count))
            refs.append(.object(fields))
            outputLength += label.utf16.count
            output += label
            cursor = NSMaxRange(span)
        }
        if reordering && used.count != raw.count { throw ImageEditError.invalidPrompt }
        output += source.substring(from: cursor)
        if output != oldText { node.data[field] = .string(output) }
        if !refs.isEmpty || !raw.isEmpty { node.data[key] = .array(refs) }
    }

    private static func isWord(_ unit: unichar, leading: Bool = false) -> Bool {
        (48...57).contains(unit) || (65...90).contains(unit) || (97...122).contains(unit) ||
            unit == 95 || (leading && [43, 45, 46].contains(unit))
    }
}
