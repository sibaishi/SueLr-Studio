import StudioCore
import SwiftUI
import UniformTypeIdentifiers

struct NativeLibraryAsset: Decodable, Identifiable, Sendable {
    static let dragPrefix = "suelr-native-library-asset:"
    let id: String
    let name: String
    let originalName: String
    let type: String
    let mimeType: String
    let url: String
    let thumbnailUrl: String
    let category: String
    let tags: [String]
    let favorite: Bool
    let groupLabel: String?

    var ioKind: IONodeKind? { type == "data" ? .text : IONodeKind(rawValue: type) }
}

private struct NativeLibraryPage: Decodable {
    let items: [NativeLibraryAsset]
    let page: Int
    let pageSize: Int
    let total: Int
    let categories: [String]
}

struct NativeAssetLibraryPanel: View {
    @ObservedObject var model: WorkspaceViewModel
    @AppStorage("nativeAssetLibrarySavedSearches") private var storedSearches = Data()
    @State private var query = Query()
    @State private var page: NativeLibraryPage?
    @State private var selected: [NativeLibraryAsset] = []
    @State private var editingSelection = false
    @State private var category = ""
    @State private var tags = ""
    @State private var revision = 0
    @State private var working = false
    @State private var error: String?
    @State private var showingSaveSearch = false
    @State private var searchName = ""
    @State private var renameTarget: NativeLibraryAsset?
    @State private var showingRename = false
    @State private var newAssetName = ""
    @State private var pendingRemoval: [NativeLibraryAsset] = []
    @State private var showingRemoval = false

    private struct Query: Codable, Hashable {
        var search = ""
        var type = "all"
        var category = ""
        var favorites = false
        var page = 1
        var source: String?
        var sort: String?
        var group: String?
    }

    private struct SavedSearch: Codable, Identifiable {
        var id = UUID()
        let name: String
        let query: Query
    }

    private var savedSearches: [SavedSearch] {
        (try? JSONDecoder().decode([SavedSearch].self, from: storedSearches)) ?? []
    }

    var body: some View {
        let palette = StudioPalette(isDark: model.isDarkAppearance)
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("素材库").font(.headline)
                Spacer()
                Button("导入媒体…", systemImage: "square.and.arrow.down", action: importMedia)
                    .disabled(working)
                Button("刷新", systemImage: "arrow.clockwise") { revision += 1 }
                    .disabled(working)
                Button("关闭素材库", systemImage: "xmark", action: close)
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .padding(12)
            VStack(spacing: 8) {
                TextField("搜索名称、分类或标签", text: $query.search)
                    .textFieldStyle(.roundedBorder)
                HStack(spacing: 6) {
                    Picker("类型", selection: $query.type) {
                        Text("全部类型").tag("all")
                        ForEach(IONodeKind.allCases, id: \.rawValue) { Text($0.title).tag($0.rawValue) }
                        Text("数据").tag("data")
                        Text("文件").tag("file")
                    }
                    .labelsHidden()
                    Picker("分类", selection: $query.category) {
                        Text("全部分类").tag("")
                        ForEach(categories, id: \.self) { Text($0).tag($0) }
                    }
                    .labelsHidden()
                    Toggle("收藏", isOn: $query.favorites).toggleStyle(.checkbox).fixedSize()
                    savedSearchMenu.labelStyle(.iconOnly)
                }
                .controlSize(.small)
            }
            .padding([.horizontal, .bottom], 12)
            Divider()
            ScrollView {
                if let page, !page.items.isEmpty {
                    let groups = Dictionary(grouping: page.items) { $0.groupLabel ?? "" }
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(groupLabels(page.items), id: \.self) { label in
                            if !label.isEmpty {
                                Text(label).font(.caption.bold()).foregroundStyle(.secondary)
                            }
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 10)], spacing: 10) {
                                ForEach(groups[label] ?? []) { asset in assetTile(asset) }
                            }
                        }
                    }
                    .padding(12)
                } else if error == nil {
                    if page == nil {
                        ProgressView("正在读取素材…").padding(30)
                    } else {
                        ContentUnavailableView("没有匹配的素材", systemImage: "photo.on.rectangle").padding(18)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            footer
        }
        .foregroundStyle(palette.foreground)
        .background(palette.inspectorBackground, in: RoundedRectangle(cornerRadius: 14))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(palette.foreground.opacity(0.14)).allowsHitTesting(false) }
        .shadow(color: .black.opacity(0.2), radius: 12, y: 5)
        .task(id: query) { await load() }
        .onChange(of: revision) { _, _ in Task { await load() } }
        .onChange(of: query.search) { _, _ in query.page = 1 }
        .onChange(of: query.type) { _, _ in query.page = 1 }
        .onChange(of: query.category) { _, _ in query.page = 1 }
        .onChange(of: query.favorites) { _, _ in query.page = 1 }
        .onExitCommand(perform: close)
        .alert("保存常用搜索", isPresented: $showingSaveSearch) {
            TextField("搜索名称", text: $searchName)
            Button("取消", role: .cancel) {}
            Button("保存", action: saveSearch)
        }
        .alert("重命名素材", isPresented: $showingRename) {
            TextField("素材名称", text: $newAssetName)
            Button("取消", role: .cancel) { renameTarget = nil }
            Button("保存", action: renameAsset)
        }
        .confirmationDialog("从素材库移除 \(pendingRemoval.count) 项？", isPresented: $showingRemoval) {
            Button("从素材库移除", role: .destructive, action: removeAssets)
            Button("取消", role: .cancel) { pendingRemoval = [] }
        } message: {
            Text("移除仅隐藏素材库中的条目，工作流引用和源文件会保留。")
        }
    }

    private var categories: [String] {
        var categories = page?.categories ?? []
        if !query.category.isEmpty, !categories.contains(query.category) { categories.append(query.category) }
        return categories
    }

    private var savedSearchMenu: some View {
        let searches = savedSearches
        return Menu("筛选、排序和常用搜索", systemImage: "line.3.horizontal.decrease.circle") {
            filterMenu("来源", options: [("全部", "all"), ("已上传", "uploaded"), ("已生成", "generated")],
                       selection: query.source ?? "all") { query.source = $0 }
            filterMenu("排序", options: [("最新", "newest"), ("最早", "oldest"), ("名称", "name"), ("大小", "size")],
                       selection: query.sort ?? "newest") { query.sort = $0 }
            filterMenu("分组", options: [("无", "none"), ("类型", "type"), ("来源", "source"),
                                       ("分类", "category"), ("日期", "date")],
                       selection: query.group ?? "none") { query.group = $0 }
            Divider()
            ForEach(searches) { item in
                Button(item.name) { query = item.query }
            }
            if !searches.isEmpty { Divider() }
            Button("保存当前搜索…", systemImage: "bookmark") {
                searchName = query.search
                showingSaveSearch = true
            }
            if !searches.isEmpty {
                Menu("移除常用搜索") {
                    ForEach(searches) { item in
                        Button(item.name, role: .destructive) { persistSearches(searches.filter { $0.id != item.id }) }
                    }
                }
            }
        }
        .fixedSize()
    }

    private func filterMenu(_ title: String, options: [(String, String)], selection: String,
                            update: @escaping (String) -> Void) -> some View {
        Menu(title) {
            ForEach(options, id: \.1) { label, value in
                Button {
                    update(value)
                    query.page = 1
                } label: {
                    if selection == value { Label(label, systemImage: "checkmark") }
                    else { Text(label) }
                }
            }
        }
    }

    private func groupLabels(_ assets: [NativeLibraryAsset]) -> [String] {
        var seen = Set<String>()
        return assets.map { $0.groupLabel ?? "" }.filter { seen.insert($0).inserted }
    }

    private func saveSearch() {
        let name = String(searchName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        let searches = savedSearches
        guard !name.isEmpty else { error = "请输入常用搜索的名称。"; return }
        guard !searches.contains(where: { $0.name == name }) else { error = "已有同名常用搜索。"; return }
        var filters = query
        filters.search = String(filters.search.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        filters.page = 1
        persistSearches(searches + [.init(name: name, query: filters)])
    }

    private func persistSearches(_ searches: [SavedSearch]) {
        do {
            storedSearches = try JSONEncoder().encode(searches)
            error = nil
        } catch {
            self.error = "无法写入本地常用搜索。"
        }
    }

    private func assetTile(_ asset: NativeLibraryAsset) -> some View {
        let order = selected.firstIndex { $0.id == asset.id }
        return VStack(alignment: .leading, spacing: 6) {
            Button {
                if let order { selected.remove(at: order) }
                else if selected.count < 48 { selected.append(asset) }
            } label: {
                LibraryThumbnail(client: model.apiClient, asset: asset)
                    .frame(maxWidth: .infinity)
                    .frame(height: 88)
                    .background(.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 7))
                    .overlay(alignment: .topLeading) {
                        if let order {
                            Text("\(order + 1)")
                                .font(.caption.bold().monospacedDigit())
                                .foregroundStyle(.white)
                                .padding(6)
                                .background(.tint, in: Circle())
                                .padding(4)
                        }
                    }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(asset.name)
            .help("拖到画布，或点击加入多选")
            .onDrag {
                guard !working else { return NSItemProvider() }
                return model.beginLibraryDrag(order == nil ? [asset] : selected)
            }
            HStack {
                Text(asset.name).font(.caption.weight(.semibold)).lineLimit(1).help(asset.name)
                Spacer(minLength: 0)
                Button {
                    perform {
                        try await engineClient().favoriteLibraryAsset(id: asset.id, favorite: !asset.favorite)
                        await load()
                    }
                } label: {
                    Image(systemName: asset.favorite ? "star.fill" : "star")
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(asset.favorite ? "取消收藏 \(asset.name)" : "收藏 \(asset.name)")
            }
            Text(([asset.category] + asset.tags).filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.caption2).lineLimit(1).foregroundStyle(.secondary)
        }
        .padding(8)
        .background(.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 9))
        .contextMenu {
            Button("重命名…") {
                renameTarget = asset
                newAssetName = asset.name
                showingRename = true
            }
            Button("从素材库移除…", role: .destructive) { requestRemoval([asset]) }
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let error {
                Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled)
            }
            if editingSelection {
                VStack {
                    HStack {
                        TextField("分类", text: $category)
                        Button("设置分类") { organize(["category": .string(String(category.prefix(60)))]) }
                    }
                    Button("移除所选素材…", role: .destructive) { requestRemoval(selected) }
                    HStack {
                        TextField("追加标签（逗号分隔）", text: $tags)
                        Button("追加标签") {
                            let values = tags.split(whereSeparator: { "，,".contains($0) })
                                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                                .filter { !$0.isEmpty }
                            guard !values.isEmpty else { return }
                            organize(["appendTags": .array(values.prefix(20).map { .string(String($0.prefix(40))) })])
                        }
                    }
                }
                .disabled(working || selected.isEmpty)
            }
            HStack {
                if let page {
                    Button("上一页", systemImage: "chevron.left") { query.page = page.page - 1 }
                        .disabled(page.page <= 1)
                    Text("\(page.page) / \(max(1, (page.total + page.pageSize - 1) / page.pageSize))")
                        .font(.caption.monospacedDigit())
                    Button("下一页", systemImage: "chevron.right") { query.page = page.page + 1 }
                        .disabled(page.page * page.pageSize >= page.total)
                }
                Spacer(minLength: 4)
                Button("清空（\(selected.count)）") { selected = [] }
                    .disabled(working || selected.isEmpty)
                Button("整理") { editingSelection.toggle() }.disabled(working || selected.isEmpty)
            }
            .controlSize(.small)
            HStack {
                Spacer(minLength: 0)
                if let destination = model.assetLibraryTarget {
                    Button("追加到当前 IO") { insert(into: destination.id) }
                        .disabled(!canInsert || Set(selected.compactMap(\.ioKind)).count != 1)
                }
                Button("添加为新节点") { insert(into: nil) }
                    .buttonStyle(.borderedProminent)
                    .disabled(!canInsert)
            }
            .controlSize(.small)
        }
        .padding(12)
    }

    private var canInsert: Bool {
        !working && model.canSave && !selected.isEmpty && selected.allSatisfy { $0.ioKind != nil }
    }

    private func close() { model.showingAssetLibrary = false }

    private func load() async {
        let requested = query
        do {
            if model.apiClient == nil { await model.connectEngine() }
            try Task.checkCancellation()
            let payload = try await engineClient().listLibraryAssets(search: requested.search, type: requested.type,
                category: requested.category, favorites: requested.favorites, page: requested.page,
                source: requested.source ?? "all", sort: requested.sort ?? "newest", group: requested.group ?? "none")
            let loaded = try JSONDecoder().decode(NativeLibraryPage.self, from: JSONEncoder().encode(payload))
            guard query == requested, !Task.isCancelled else { return }
            page = loaded
            error = nil
        } catch {
            guard query == requested, !Task.isCancelled else { return }
            self.error = error.localizedDescription
        }
    }

    private func engineClient() throws -> StudioAPIClient {
        guard let client = model.apiClient else { throw ModelSettingsError.message("无法连接本地引擎。") }
        return client
    }

    private func perform(_ action: @escaping () async throws -> Void) {
        guard !working else { return }
        working = true
        error = nil
        Task {
            defer { working = false }
            do { try await action() }
            catch { self.error = error.localizedDescription }
        }
    }

    private func insert(into targetId: String?) {
        let selection = selected
        perform {
            try await model.insertLibraryAssets(selection, into: targetId)
            close()
        }
    }

    private func organize(_ patch: [String: JSONValue]) {
        let ids = selected.map(\.id)
        perform {
            try await engineClient().organizeLibraryAssets(ids: ids, patch: patch)
            await load()
        }
    }

    private func renameAsset() {
        let name = String(newAssetName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        guard let asset = renameTarget, !name.isEmpty else { return }
        renameTarget = nil
        perform {
            try await engineClient().renameLibraryAsset(id: asset.id, name: name)
            await load()
        }
    }

    private func requestRemoval(_ assets: [NativeLibraryAsset]) {
        guard !working, !assets.isEmpty else { return }
        pendingRemoval = assets
        showingRemoval = true
    }

    private func removeAssets() {
        let ids = Set(pendingRemoval.map(\.id))
        pendingRemoval = []
        perform {
            try await engineClient().removeLibraryAssets(ids: ids.sorted())
            selected.removeAll { ids.contains($0.id) }
            await load()
        }
    }

    private func importMedia() {
        let panel = NSOpenPanel()
        panel.title = "导入图片、视频或音频到素材库"
        panel.allowedContentTypes = [.image, .movie, .audio]
        panel.allowsMultipleSelection = true
        guard panel.runModal() == .OK else { return }
        perform {
            try await model.importLibraryAssets(panel.urls)
            revision += 1
        }
    }
}

private struct LibraryThumbnail: View {
    let client: StudioAPIClient?
    let asset: NativeLibraryAsset
    @State private var image: NSImage?

    var body: some View {
        Group {
            if let image {
                Image(nsImage: image).resizable().scaledToFit()
            } else {
                Image(systemName: symbol).font(.title2).foregroundStyle(.secondary)
            }
        }
        .task(id: asset.thumbnailUrl) {
            guard asset.type == "image", let client, !asset.thumbnailUrl.isEmpty,
                  let data = try? await client.fetchMediaData(relativeAPIPath: asset.thumbnailUrl),
                  !Task.isCancelled else { return }
            image = NSImage(data: data)
        }
    }

    private var symbol: String {
        switch asset.type {
        case "image": "photo"
        case "video": "film"
        case "audio": "waveform"
        default: "doc"
        }
    }
}
