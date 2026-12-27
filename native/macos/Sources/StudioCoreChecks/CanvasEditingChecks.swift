import Foundation
import StudioCore

func checkCanvasTopologyEditingAndUndo() throws {
    // 1. Create blank workflow and build IO -> AI -> IO pipeline
    var draft = WorkflowDraft.blank(name: "空白测试流程")
    try expectEqual(draft.preview.nodeCount, 0, "blank node count")
    try expectEqual(draft.preview.edgeCount, 0, "blank edge count")

    let ioIn = try draft.addNode(type: "io", position: WorkflowPosition(x: 43, y: 88), label: "输入节点", ioKind: .text, snapToGrid: true)
    try expectEqual(ioIn.position, WorkflowPosition(x: 40, y: 80), "snapped to 20px grid")
    let ai = try draft.addNode(type: "ai", position: WorkflowPosition(x: 380, y: 80), label: "AI 节点", aiMode: .image, snapToGrid: true)
    let ioOut = try draft.addNode(type: "io", position: WorkflowPosition(x: 720, y: 80), label: "输出节点", snapToGrid: true)

    let edge1 = try draft.connect(source: ioIn.id, target: ai.id)
    let edge2 = try draft.connect(source: ai.id, target: ioOut.id)
    try expectEqual(draft.preview.edgeCount, 2, "two edges connected")

    // 2. Invalid connections must be rejected atomically
    do {
        _ = try draft.connect(source: ai.id, target: ai.id)
        throw CheckFailure(description: "self loop accepted")
    } catch CanvasEditError.selfLoop {}

    do {
        _ = try draft.connect(source: ioIn.id, target: ai.id)
        throw CheckFailure(description: "duplicate edge accepted")
    } catch CanvasEditError.duplicateEdge {}

    do {
        _ = try draft.connect(source: ioOut.id, target: ioIn.id)
        throw CheckFailure(description: "cycle accepted")
    } catch CanvasEditError.cycleDetected {}

    do {
        _ = try draft.connect(source: ioIn.id, sourceHandle: "bad", target: ioOut.id)
        throw CheckFailure(description: "invalid handle accepted")
    } catch CanvasEditError.invalidPort {}

    // 3. Group selected nodes, verify group connection rejection, lock/unlock, ungroup
    let group = try draft.groupNodes([ioIn.id, ai.id], title: "主流程组")
    try expectEqual(draft.preview.groupCount, 1, "one group created")
    try expectEqual(draft.preview.document.nodes.first(where: { $0.id == ioIn.id })?.parentId, group.id, "ioIn inside group")
    try expectEqual(draft.preview.document.nodes.first(where: { $0.id == ai.id })?.parentId, group.id, "ai inside group")

    do {
        _ = try draft.connect(source: group.id, target: ioOut.id)
        throw CheckFailure(description: "group direct edge accepted")
    } catch CanvasEditError.groupPortUnsupported {}

    // Lock group -> child cannot be moved or deleted; unlock restores editability
    draft.setLocked([group.id], locked: true)
    try expect(!draft.canEdit(ioIn.id), "child locked by group")
    do {
        try draft.removeNodes([ioIn.id])
        throw CheckFailure(description: "locked child removed")
    } catch CanvasEditError.locked {}

    draft.setLocked([group.id], locked: false)
    try expect(draft.canEdit(ioIn.id), "unlocked child editable")
    draft.move(ioIn.id, to: WorkflowPosition(x: -500, y: -500))
    try expectEqual(draft.preview.document.nodes.first(where: { $0.id == ioIn.id })?.position,
                    WorkflowPosition(x: 20, y: 44), "movement cannot hide a child under the group header")
    draft.undo()

    // 4. Copy & paste group (copies group + children + internal edge!)
    let clipboard = draft.copyNodes([group.id])
    try expectEqual(clipboard.nodes.count, 3, "copied group + 2 children")
    try expectEqual(clipboard.edges.count, 1, "copied internal edge")
    let pastedIds = draft.pasteNodes(clipboard, offset: WorkflowPosition(x: 60, y: 260))
    try expectEqual(pastedIds.count, 3, "pasted 3 nodes")
    try expectEqual(draft.preview.nodeCount, 7, "4 original + 3 pasted")
    try expectEqual(draft.preview.edgeCount, 3, "2 original + 1 pasted")

    // 5. Disconnect edge & delete pasted nodes, then Undo/Redo full topology!
    try draft.disconnect(edgeId: edge2.id)
    try expectEqual(draft.preview.edgeCount, 2, "edge2 disconnected")
    try draft.removeNodes(Set(pastedIds))
    try expectEqual(draft.preview.nodeCount, 4, "pasted nodes deleted")

    // Undo deletion -> pasted nodes & edge come back!
    draft.undo()
    try expectEqual(draft.preview.nodeCount, 7, "undo restored pasted nodes")
    // Undo disconnect -> edge2 comes back!
    draft.undo()
    try expectEqual(draft.preview.edgeCount, 3, "undo restored disconnected edge")
    try expect(draft.preview.document.edges.contains(where: { $0.id == edge2.id }), "edge2 present")
    // Redo both -> back to 4 nodes, 1 edge (edge1)
    draft.redo()
    draft.redo()
    try expectEqual(draft.preview.nodeCount, 4, "redo removed pasted nodes")
    try expectEqual(draft.preview.edgeCount, 1, "redo kept only edge1")
    try expectEqual(draft.preview.document.edges.first?.id, edge1.id, "edge1 intact")

    // 6. Ungroup & verify JSON export/reopen
    try draft.ungroup(group.id)
    try expectEqual(draft.preview.groupCount, 0, "ungrouped")
    try expect(draft.preview.document.nodes.first(where: { $0.id == ioIn.id })?.parentId == nil, "parentId cleared")

    let outJSON = FileManager.default.temporaryDirectory.appendingPathComponent("m14-\(UUID().uuidString).json")
    defer { try? FileManager.default.removeItem(at: outJSON) }
    try draft.writeCopy(to: outJSON)
    let reopened = try WorkflowImport.read(outJSON)
    try expectEqual(reopened.preview.nodeCount, 3, "reopened 3 nodes")
    try expectEqual(reopened.preview.edgeCount, 1, "reopened 1 edge")
    try expectEqual(reopened.preview.document.name, "空白测试流程", "reopened workflow name")

    let card = WorkflowStoryCard(id: "card-character", name: "小满", traits: "戴圆眼镜", forbidden: "棒球帽")
    try draft.updateStoryBible(cards: [card], selected: [card.id], for: ai.id)
    let storyPreview = try WorkflowInspector.inspectJSONData(draft.editedJSON().data)
    try expectEqual(storyPreview.document.storyCards, [card], "story settings survive JSON export")
    try expectEqual(storyPreview.document.nodes.first(where: { $0.id == ai.id })?.data["storyBibleContext"],
                    .string(card.contextLine), "selected card context reaches the shared AI executor")
    draft.undo()
    try expect(draft.preview.document.storyCards.isEmpty, "undo restores both graph and project story metadata")

    // 7. True 2-node blank AI creation, wire-drop addNodeAndConnect, resize, disable, group collapse/color, auto-arrange & align
    let blankAI = try draft.addNode(type: "ai", position: WorkflowPosition(x: 40, y: 400))
    try expect(blankAI.explicitAIMode == nil, "fresh blank AI node has no pre-locked mode")
    let (chainedIO, chainedEdge) = try draft.addNodeAndConnect(from: blankAI.id, type: "io", position: WorkflowPosition(x: 420, y: 400))
    try expectEqual(chainedEdge.source, blankAI.id, "wire-drop edge source")
    try expectEqual(chainedEdge.target, chainedIO.id, "wire-drop edge target")
    draft.resizeNode(blankAI.id, width: 345, height: 225, snapToGrid: true)
    try expectEqual(draft.preview.document.nodes.first(where: { $0.id == blankAI.id })?.width, 340, "resized width snapped")
    draft.setDisabled([blankAI.id], disabled: true)
    try expectEqual(draft.preview.document.nodes.first(where: { $0.id == blankAI.id })?.data["disabled"]?.boolValue, true, "node disabled")
    draft.autoArrange(mode: .flow)
    draft.alignNodes([blankAI.id, chainedIO.id], action: .alignTop)
    let y1 = draft.preview.document.nodes.first(where: { $0.id == blankAI.id })?.position.y
    let y2 = draft.preview.document.nodes.first(where: { $0.id == chainedIO.id })?.position.y
    try expectEqual(y1, y2, "alignTop equalized Y")

    // Undo align + arrange + disable + resize + addNodeAndConnect + blankAI cleanly
    draft.undo()
    draft.undo()
    draft.undo()
    try expect(draft.preview.document.nodes.first(where: { $0.id == blankAI.id })?.data["disabled"] == nil, "undo restored enabled state")

    // 8. Group drag-assign, release-from-group, fit-to-content, batch output connect & 10 starter templates
    let emptyGroup = try draft.addNode(type: "group", position: WorkflowPosition(x: 0, y: 360), label: "收纳组")
    draft.assignNodesToGroup([blankAI.id], groupId: emptyGroup.id)
    try expectEqual(draft.preview.document.nodes.first(where: { $0.id == blankAI.id })?.parentId, emptyGroup.id, "assigned into group")
    draft.fitGroupToContent(emptyGroup.id)
    draft.releaseNodesFromGroup([blankAI.id])
    try expect(draft.preview.document.nodes.first(where: { $0.id == blankAI.id })?.parentId == nil, "released from group")

    let batchTarget = try draft.addNode(type: "ai", position: WorkflowPosition(x: 900, y: 200))
    let batchEdges = try draft.connectBatch(sources: [blankAI.id, chainedIO.id], target: batchTarget.id)
    try expectEqual(batchEdges.count, 2, "batch connected 2 sources")
    let (batchCreated, batchNewEdges) = try draft.addNodeAndConnectBatch(from: [blankAI.id, chainedIO.id], type: "io", position: WorkflowPosition(x: 900, y: 460))
    try expectEqual(batchCreated.normalizedType, "io", "batch created IO node")
    try expectEqual(batchNewEdges.count, 2, "batch connected 2 edges to new node")

    try expectEqual(StarterWorkflowCatalog.all.count, 10, "10 official starter workflow templates")
    for tpl in StarterWorkflowCatalog.all {
        let tplDraft = try tpl.makeDraft()
        try expect(tplDraft.preview.nodeCount >= 5, "template \(tpl.name) has nodes")
        try expect(tplDraft.preview.edgeCount >= 4, "template \(tpl.name) has edges")
    }
}
