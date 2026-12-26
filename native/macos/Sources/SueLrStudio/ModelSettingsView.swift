import SwiftUI
import StudioCore

struct NodeModelPicker: View {
    @ObservedObject var model: WorkspaceViewModel
    let node: WorkflowNode

    var body: some View {
        let options = model.catalog.options(for: node)
        let selected = node.data["model"]?.stringValue ?? ""
        let current = options.first { $0.id == selected }
        let mode = ModelKind(rawValue: node.data["mode"]?.stringValue ?? "chat")
        let category = mode == .midjourney ? "图片" : mode?.title ?? "当前"
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("\(category)模型").font(.headline)
                Spacer()
                Button("管理") { model.showingModelSettings = true }.disabled(model.busy)
            }
            if model.checkingEngine {
                ProgressView("读取项目模型…").controlSize(.small)
            } else {
                Menu {
                    ForEach(options) { option in
                        Button {
                            model.chooseModel(option.id, for: node.id)
                        } label: {
                            if option.id == selected { Label(option.label, systemImage: "checkmark") }
                            else { Text(option.label) }
                        }
                    }
                } label: {
                    Text(current?.label ?? "选择已启用的模型").lineLimit(1).truncationMode(.middle)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .disabled(options.isEmpty || !model.canEdit(node.id))
                .accessibilityLabel("选择当前节点的\(category)模型")
                if let current {
                    StatusPillBadge(
                        text: current.endpointLabel,
                        symbol: "network",
                        tint: StudioPalette(isDark: model.isDarkAppearance).accent
                    )
                }
                if current == nil && !selected.isEmpty {
                    Text("原模型尚未匹配 · \(selected)").font(.caption).foregroundStyle(.orange).textSelection(.enabled)
                }
                if options.isEmpty {
                    Text("请在模型设置中配置密钥，导入并启用\(category)模型。")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .onAppear {
            if model.settingsService == nil && model.catalogError == nil {
                Task { await model.connectEngine() }
            }
        }
    }
}

struct ModelSettingsView: View {
    @ObservedObject var model: WorkspaceViewModel
    @State private var config = ProviderConnection()
    @State private var original: ProviderConnection?
    @State private var key = ""
    @State private var removeKey = false
    @State private var makeActive = false
    @State private var tab = 0
    @State private var search = ""
    @State private var manualID = ""
    @State private var manualKind = ModelKind.chat
    @State private var message: String?
    @State private var error: String?
    @State private var operation: String?
    @State private var confirmDelete = false
    @State private var confirmDiscard = false
    @State private var pending: ProviderConnection?
    @State private var initialized = false
    @State private var advanced = false

    private var connections: [ProviderConnection] { model.catalog.runtime.configs }
    private var activeID: String { model.catalog.runtime.activeConfigId }
    private var busy: Bool { operation != nil || model.checkingEngine }
    private var dirty: Bool {
        initialized && (original != config || !key.isEmpty || removeKey ||
            makeActive != (activeID == config.id && config.enabled) || !manualID.isEmpty)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("模型设置").font(.title2.bold())
                    Text("本地引擎：\(model.engineStatus) · 独立目录：\(MacNativeStorageLayout.nativeAppSupportDirectoryName)")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("完成") { navigate(nil) }.keyboardShortcut(.cancelAction)
            }.padding(18).disabled(busy)
            Divider()
            if model.settingsService == nil || !initialized {
                VStack(spacing: 14) {
                    if let reason = model.catalogError {
                        Text(reason).foregroundStyle(.orange)
                        Button("重新连接") { Task { await model.connectEngine(); initialize() } }
                    } else { ProgressView("正在连接本地引擎…") }
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                HStack(spacing: 0) {
                    sidebar.frame(width: 205)
                    Divider()
                    VStack(alignment: .leading, spacing: 12) {
                        Picker("配置", selection: $tab) {
                            Text("供应商连接").tag(0)
                            Text("发现模型 · \(config.models.count)").tag(1)
                            Text("项目模型 · \(config.projectModels.count)").tag(2)
                        }.labelsHidden().pickerStyle(.segmented).frame(maxWidth: .infinity, alignment: .leading)
                        if tab == 0 { connectionForm }
                        else { modelList }
                        Divider()
                        if let warning = model.catalog.warning { Text(warning).foregroundStyle(.orange).font(.caption) }
                        HStack {
                            if let operation {
                                ProgressView().controlSize(.small)
                                Text(operation)
                            } else if let error {
                                Text(error).foregroundStyle(.red).font(.callout)
                            } else if !manualID.isEmpty {
                                Text("请在「项目模型」添加或清空待添加的 ID。").font(.callout)
                            } else if let message {
                                Text(message).foregroundStyle(.secondary).font(.callout)
                            } else if dirty {
                                Text("有未保存的修改").foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("保存连接") { save() }.keyboardShortcut("s")
                                .buttonStyle(.borderedProminent).disabled(!dirty || !manualID.isEmpty)
                                .accessibilityLabel("保存供应商连接与模型配置")
                        }
                    }.padding(18).frame(maxWidth: .infinity, maxHeight: .infinity)
                }.disabled(busy)
            }
        }
        .frame(width: 840, height: 580)
        .task {
            if model.settingsService == nil { await model.connectEngine() }
            initialize()
        }
        .onChange(of: tab) { _, _ in search = "" }
        .onChange(of: dirty) { _, changed in if changed { message = nil } }
        .onChange(of: model.checkingEngine) { _, loading in if !loading { initialize() } }
        .alert("放弃当前连接的未保存修改？", isPresented: $confirmDiscard) {
            Button("继续编辑", role: .cancel) {}
            Button("放弃修改", role: .destructive) { show(pending) }
        }
        .alert("删除「\(config.displayName)」？", isPresented: $confirmDelete) {
            Button("取消", role: .cancel) {}
            Button("删除连接和密钥", role: .destructive) { deleteConnection() }
        } message: { Text("此连接的项目模型将不再可用。工作流中已选模型的标识会保留。") }
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("供应商").font(.headline).padding(.horizontal, 8)
            ScrollView {
                VStack(spacing: 4) {
                    ForEach(connections) { item in
                        Button { if item.id != config.id { navigate(item) } } label: {
                            HStack {
                                Circle().fill(model.catalog.ready.contains(item.id) ? Color.green : Color.secondary)
                                    .frame(width: 7, height: 7)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(item.displayName).lineLimit(1)
                                    Text(!item.enabled ? "已停用" : item.nativeKeyId == nil ? "未配置密钥" :
                                         "\(item.projectModels.filter(\.configured).count) 个已启用")
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if item.id == activeID { Image(systemName: "star.fill").font(.caption).help("默认连接") }
                            }.padding(9).contentShape(Rectangle())
                                .background(item.id == config.id ? Color.accentColor.opacity(0.16) : .clear,
                                            in: RoundedRectangle(cornerRadius: 7))
                        }.buttonStyle(.plain)
                    }
                }
            }
            Button("添加连接", systemImage: "plus") { navigate(ProviderConnection()) }
            Button("删除当前连接", systemImage: "trash", role: .destructive) { confirmDelete = true }
                .disabled(original == nil)
            Button("重新加载", systemImage: "arrow.clockwise") {
                Task { initialized = false; await model.connectEngine(); initialize() }
            }.disabled(dirty)
        }.padding(12).background(.quaternary.opacity(0.4))
    }

    private func setting(_ name: String, default fallback: String = "") -> Binding<String> {
        Binding(get: { config.providerConfig[name]?.stringValue ?? fallback },
                set: { config.providerConfig[name] = .string($0); invalidateDiscovery() })
    }

    private func invalidateDiscovery() {
        config.models = []
        message = nil
        error = nil
    }

    private var connectionForm: some View {
        Form {
            Section("连接信息") {
                TextField("名称", text: $config.name)
                TextField("服务地址", text: Binding(get: { config.base }, set: { config.base = $0; invalidateDiscovery() }), prompt: Text("https://api.example.com/v1"))
                SecureField("API 密钥", text: Binding(get: { key }, set: { key = $0; invalidateDiscovery() }), prompt: Text(config.nativeKeyId != nil && !removeKey ? "已保存，留空保持不变" : "输入密钥"))
                    .disabled(removeKey)
                if config.nativeKeyId != nil {
                    Toggle("保存时移除已存密钥", isOn: $removeKey).onChange(of: removeKey) { _, remove in
                        if remove { key = ""; invalidateDiscovery() }
                    }
                }
                Toggle("启用连接", isOn: $config.enabled).onChange(of: config.enabled) { _, enabled in
                    if !enabled || activeID == config.id { makeActive = enabled }
                }
                Toggle("设为默认连接", isOn: $makeActive).disabled(!config.enabled || activeID == config.id)
            }
            Section {
                DisclosureGroup("认证与模型列表接口", isExpanded: $advanced) {
                    Picker("认证方式", selection: setting("authType", default: "bearer")) {
                        Text("Bearer Token").tag("bearer")
                        Text("X-API-Key").tag("api-key")
                        Text("自定义请求头").tag("custom")
                    }
                    if config.providerConfig["authType"]?.stringValue == "custom" {
                        TextField("请求头名称", text: setting("customHeaderName"))
                        TextField("认证前缀", text: setting("customPrefix"))
                    }
                    TextField("模型列表路径", text: setting("modelsEndpoint", default: "/v1/models"))
                }
                Button("测试连接并获取模型", systemImage: "network") { discover() }.disabled(removeKey)
            } footer: {
                Text("支持 OpenAI 兼容的模型列表接口。测试仅获取列表，请在发现模型中手动导入。密钥保存在本机钥匙串。")
            }
        }.formStyle(.grouped)
    }

    private var modelList: some View {
        let imported = Set(config.projectModels.map(\.modelId))
        let found = config.models.filter { matches($0.id) }
        return VStack(alignment: .leading, spacing: 10) {
            TextField("搜索模型 ID", text: $search).textFieldStyle(.roundedBorder)
            if tab == 2 {
                HStack {
                    TextField("手动填写模型 ID", text: $manualID)
                    Picker("类型", selection: $manualKind) {
                        ForEach(ModelKind.allCases, id: \.self) { Text($0.title).tag($0) }
                    }.labelsHidden().frame(width: 122)
                    Button("添加并启用") { add(manualID, kind: manualKind, manual: true) }
                        .disabled(manualID.isEmpty)
                }
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    if tab == 1 {
                        if found.isEmpty {
                            Text(!search.isEmpty ? "未找到匹配的模型" : "请先测试连接，或在「项目模型」中手动添加。")
                                .foregroundStyle(.secondary)
                        }
                        ForEach(found) { item in
                            HStack {
                                Text(item.id).lineLimit(2).textSelection(.enabled)
                                Spacer()
                                Text(item.cat.title).foregroundStyle(.secondary)
                                Button(imported.contains(item.id) ? "已导入" : "导入并启用") {
                                    add(item.id, kind: item.cat, manual: false)
                                }.disabled(imported.contains(item.id))
                            }
                            Divider()
                        }
                    } else {
                        if !config.projectModels.contains(where: { matches($0.modelId) }) {
                            Text(search.isEmpty ? "还没有项目模型，可从「发现模型」导入。" : "未找到匹配的模型")
                                .foregroundStyle(.secondary)
                        }
                        ForEach($config.projectModels) { $item in
                            if matches(item.modelId) {
                                let id = item.modelId
                                ProjectModelRow(item: $item) {
                                    config.projectModels.removeAll { $0.modelId == id }
                                    message = "保存后移除此模型，已选该模型的节点会保留原标识。"
                                }
                                Divider()
                            }
                        }
                    }
                }.padding(.vertical, 6)
            }
        }
    }

    private func matches(_ id: String) -> Bool {
        search.isEmpty || id.localizedCaseInsensitiveContains(search)
    }

    private func add(_ id: String, kind: ModelKind, manual: Bool) {
        do {
            try config.addModel(id, kind: kind, manual: manual)
            if manual { manualID = ""; search = "" }
            error = nil
            message = "已添加，可在「项目模型」修改类别和接口。保存后生效。"
        } catch { self.error = error.localizedDescription }
    }

    private func initialize() {
        guard !initialized, model.settingsService != nil else { return }
        show(connections.first { $0.id == activeID } ?? connections.first ?? ProviderConnection())
    }

    private func navigate(_ item: ProviderConnection?) {
        if dirty { pending = item; confirmDiscard = true }
        else { show(item) }
    }

    private func show(_ item: ProviderConnection?) {
        guard let item else { model.showingModelSettings = false; return }
        config = item
        original = connections.first { $0.id == item.id }
        makeActive = item.id == activeID && item.enabled
        key = ""
        manualID = ""
        search = ""
        removeKey = false
        advanced = false
        error = nil
        message = nil
        tab = 0
        initialized = true
    }

    private func discover() {
        guard !busy, let service = model.settingsService else { return }
        operation = "正在获取模型…"
        error = nil
        Task {
            defer { operation = nil }
            do {
                config.models = try await service.discover(config, key: key)
                tab = 1
                search = ""
                message = config.models.isEmpty ? "连接成功，未返回可用模型，可手动添加。" :
                    "连接成功，发现 \(config.models.count) 个模型。请选择要导入的模型。"
            } catch { self.error = error.localizedDescription }
        }
    }

    private func save() {
        guard !busy, let service = model.settingsService else { return }
        operation = "正在保存设置…"
        error = nil
        Task {
            defer { operation = nil }
            do {
                let saved = try await service.save(config, key: key, in: model.catalog,
                                                   makeActive: makeActive, removeKey: removeKey)
                model.applyCatalog(saved)
                let previousTab = tab
                show(saved.runtime.configs.first { $0.id == config.id })
                tab = previousTab
                message = "已保存"
            } catch { self.error = error.localizedDescription }
        }
    }

    private func deleteConnection() {
        guard !busy, let service = model.settingsService else { return }
        operation = "正在删除连接…"
        Task {
            defer { operation = nil }
            do {
                model.applyCatalog(try await service.delete(config.id, in: model.catalog))
                initialized = false
                initialize()
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct ProjectModelRow: View {
    @Binding var item: ProjectModel
    let remove: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Toggle("启用", isOn: $item.enabled)
                Text(item.modelId).lineLimit(2).textSelection(.enabled)
                Spacer()
                Button("移除", systemImage: "trash", role: .destructive, action: remove)
            }
            HStack {
                Picker("类型", selection: Binding(get: { item.type }, set: {
                    if let kind = ModelKind(rawValue: $0) { item.changeKind(kind) }
                })) {
                    if item.kind == nil { Text("请选择").tag("") }
                    ForEach(ModelKind.allCases, id: \.self) { Text($0.title).tag($0.rawValue) }
                }
                Picker("接口", selection: Binding(get: {
                    item.endpointMode == "custom" ? "custom" : item.endpointCategory
                }, set: {
                    item.endpointMode = $0 == "custom" ? "custom" : "category"
                    if $0 != "custom" { item.endpointCategory = $0 }
                })) {
                    if item.endpointCategory.isEmpty { Text("请选择").tag("") }
                    Text("对话").tag("chat")
                    Text("图片生成").tag("image")
                    Text("图片编辑").tag("image-edit")
                    Text("Gemini 内容生成").tag("gemini-generate-content")
                    Text("视频").tag("video")
                    Text("音频").tag("audio")
                    Text("自定义路径").tag("custom")
                }
            }
            if item.endpointMode == "custom" {
                TextField("接口路径", text: $item.customEndpoint, prompt: Text("/v1/chat/completions"))
            }
        }
    }
}
