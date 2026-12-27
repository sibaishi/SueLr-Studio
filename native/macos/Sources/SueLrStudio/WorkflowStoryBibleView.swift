import StudioCore
import SwiftUI

struct WorkflowStoryBibleView: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode
    let dismiss: () -> Void
    @State private var cards: [WorkflowStoryCard] = []
    @State private var selected = Set<String>()
    @State private var activeId: String?
    @State private var pendingDeletion: String?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("故事圣经").font(.headline)
            Text("为「\(node.label)」绑定角色、世界观或品牌设定。")
                .font(.caption).foregroundStyle(.secondary)
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 6) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 5) {
                            ForEach(cards) { card in
                                HStack {
                                    Toggle("绑定 \(card.name)", isOn: Binding(
                                        get: { selected.contains(card.id) },
                                        set: { bound in
                                            if bound { selected.insert(card.id) }
                                            else { selected.remove(card.id) }
                                        }
                                    ))
                                    .labelsHidden().toggleStyle(.checkbox)
                                    Button {
                                        activeId = card.id
                                    } label: {
                                        Text(card.name.isEmpty ? "未命名设定" : card.name)
                                            .lineLimit(1)
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                            .padding(4)
                                            .background(activeId == card.id ? Color.accentColor.opacity(0.16) : .clear,
                                                        in: RoundedRectangle(cornerRadius: 4))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    Button("新建设定", systemImage: "plus") {
                        let card = WorkflowStoryCard()
                        cards.append(card)
                        selected.insert(card.id)
                        activeId = card.id
                    }
                }
                .frame(width: 160)
                Divider()
                if let index = cards.firstIndex(where: { $0.id == activeId }) {
                    VStack(alignment: .leading, spacing: 8) {
                        Picker("分类", selection: $cards[index].kind) {
                            ForEach(WorkflowStoryCard.Kind.allCases, id: \.rawValue) { Text($0.title).tag($0) }
                        }
                        TextField("设定名称", text: $cards[index].name)
                        TextField("外貌、场景、色调或镜头规范", text: $cards[index].traits, axis: .vertical)
                            .lineLimit(3...6)
                        TextField("禁用要求（可选）", text: $cards[index].forbidden)
                        Button("删除设定", systemImage: "trash", role: .destructive) {
                            pendingDeletion = cards[index].id
                        }
                        Spacer(minLength: 0)
                    }
                } else {
                    ContentUnavailableView("选择或新建设定卡", systemImage: "book.closed")
                }
            }
            .frame(height: 220)
            if let error { Text(error).font(.caption).foregroundStyle(.red) }
            HStack {
                Spacer()
                Button("取消", action: dismiss)
                Button("保存并应用") {
                    do {
                        try model.applyStoryBible(cards: cards, selected: selected, nodeId: node.id)
                        dismiss()
                    } catch {
                        self.error = error.localizedDescription
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(!cards.allSatisfy(\.valid))
            }
        }
        .padding(14)
        .frame(width: 535)
        .onAppear {
            cards = model.preview?.document.storyCards ?? []
            selected = node.storyCardIds
            activeId = cards.first { selected.contains($0.id) }?.id ?? cards.first?.id
        }
        .confirmationDialog("删除这张设定卡并解除项目内的绑定？", isPresented: Binding(
            get: { pendingDeletion != nil }, set: { if !$0 { pendingDeletion = nil } }
        ), titleVisibility: .visible) {
            Button("删除设定", role: .destructive) {
                guard let id = pendingDeletion else { return }
                cards.removeAll { $0.id == id }
                selected.remove(id)
                activeId = cards.first?.id
                pendingDeletion = nil
            }
        }
    }
}
