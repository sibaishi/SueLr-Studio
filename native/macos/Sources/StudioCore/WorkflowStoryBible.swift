import Foundation

public struct WorkflowStoryCard: Codable, Equatable, Identifiable, Sendable {
    public enum Kind: String, Codable, CaseIterable, Sendable {
        case character, world, brand

        public var title: String {
            switch self {
            case .character: "角色"
            case .world: "世界观"
            case .brand: "品牌"
            }
        }
    }

    public var id: String
    public var kind: Kind
    public var name: String
    public var traits: String
    public var forbidden: String

    public init(id: String = UUID().uuidString, kind: Kind = .character, name: String = "",
                traits: String = "", forbidden: String = "") {
        self.id = id
        self.kind = kind
        self.name = name
        self.traits = traits
        self.forbidden = forbidden
    }

    public var valid: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            !traits.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    public var contextLine: String {
        let core = "【\(kind.title)】\(name.trimmingCharacters(in: .whitespacesAndNewlines))：\(traits.trimmingCharacters(in: .whitespacesAndNewlines))"
        let excluded = forbidden.trimmingCharacters(in: .whitespacesAndNewlines)
        return excluded.isEmpty ? core : "\(core)；禁用：\(excluded)"
    }
}

extension WorkflowDocument {
    public var storyCards: [WorkflowStoryCard] {
        guard let value = metadata?["storyBibleCards"], let data = try? JSONEncoder().encode(value) else { return [] }
        return (try? JSONDecoder().decode([WorkflowStoryCard].self, from: data)) ?? []
    }
}

extension WorkflowNode {
    public var storyCardIds: Set<String> {
        Set((data["storyBibleIds"]?.arrayValue ?? []).compactMap(\.stringValue))
    }
}
