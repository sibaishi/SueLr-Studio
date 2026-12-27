import AppKit
import StudioCore
import SwiftUI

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
                    Text("请在工作室设置中配置密钥，导入并启用\(category)模型。")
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

// MARK: - Full 5-Module Native macOS Studio Settings Center (Overview / Connection / Models / Workspace / Diagnostics)

struct ModelSettingsView: View {
    @ObservedObject var model: WorkspaceViewModel

    enum SettingsModule: String, CaseIterable, Identifiable {
        case overview
        case connection
        case models
        case workspace
        case diagnostics

        var id: String { rawValue }

        var title: String {
            switch self {
            case .overview: return "总览"
            case .connection: return "连接"
            case .models: return "模型"
            case .workspace: return "工作室"
            case .diagnostics: return "诊断"
            }
        }

        var subtitle: String {
            switch self {
            case .overview: return "健康度与常用入口"
            case .connection: return "供应商、鉴权与接口"
            case .models: return "待导入与项目模型"
            case .workspace: return "外观、手势与存储"
            case .diagnostics: return "引擎状态与日志"
            }
        }

        var symbol: String {
            switch self {
            case .overview: return "square.grid.2x2"
            case .connection: return "key.fill"
            case .models: return "cpu"
            case .workspace: return "slider.horizontal.3"
            case .diagnostics: return "stethoscope"
            }
        }

        var accent: Color {
            switch self {
            case .overview: return Color(red: 0.231, green: 0.510, blue: 0.965)
            case .connection: return Color(red: 0.545, green: 0.361, blue: 0.965)
            case .models: return Color(red: 0.063, green: 0.725, blue: 0.506)
            case .workspace: return Color(red: 0.961, green: 0.620, blue: 0.043)
            case .diagnostics: return Color(red: 0.957, green: 0.247, blue: 0.369)
            }
        }
    }

    @State private var activeModule: SettingsModule = .overview
    @State private var config = ProviderConnection()
    @State private var original: ProviderConnection?
    @State private var key = ""
    @State private var removeKey = false
    @State private var makeActive = false
    @State private var modelsSubTab = 1 // 0 = 待导入发现, 1 = 项目模型
    @State private var search = ""
    @State private var kindFilter: String = "all"
    @State private var selectedModelIds: Set<String> = []
    @State private var manualID = ""
    @State private var manualKind = ModelKind.chat
    @State private var logSearch = ""
    @State private var message: String?
    @State private var error: String?
    @State private var operation: String?
    @State private var confirmDelete = false
    @State private var confirmDiscard = false
    @State private var pending: ProviderConnection?
    @State private var initialized = false
    @State private var advanced = false

    private var palette: StudioPalette { StudioPalette(isDark: model.isDarkAppearance) }
    private var connections: [ProviderConnection] { model.catalog.runtime.configs }
    private var activeID: String { model.catalog.runtime.activeConfigId }
    private var busy: Bool { operation != nil || model.checkingEngine }
    private var dirty: Bool {
        initialized && (original != config || !key.isEmpty || removeKey ||
            makeActive != (activeID == config.id && config.enabled) || !manualID.isEmpty)
    }

    var body: some View {
        VStack(spacing: 0) {
            StudioModalHeader(
                eyebrow: "Studio Settings",
                title: "工作室设置",
                description: "管理模型供应商连接、项目模型启用策略、外观与画布交互偏好，以及独立引擎诊断。",
                isDark: model.isDarkAppearance,
                onClose: { navigate(nil) }
            ) {
                StatusPillBadge(
                    text: model.engineStatus,
                    symbol: model.engineStatus.hasPrefix("已连接") ? "checkmark.circle.fill" : "bolt.slash",
                    tint: model.engineStatus.hasPrefix("已连接") ? palette.success : palette.warning
                )
            }

            Divider()

            HStack(spacing: 0) {
                leftModuleSidebar
                    .frame(width: 212)
                Divider()
                VStack(spacing: 0) {
                    if (activeModule == .connection || activeModule == .models) && (model.settingsService == nil || !initialized) {
                        VStack(spacing: 14) {
                            if let reason = model.catalogError {
                                Text(reason).foregroundStyle(palette.warning)
                                StudioActionButton(title: "重新连接引擎", symbol: "arrow.clockwise", isDark: model.isDarkAppearance, variant: .tinted) {
                                    Task { await model.connectEngine(); initialize() }
                                }
                            } else {
                                ProgressView("正在连接本地引擎…")
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else {
                        moduleContent
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }

                    if activeModule == .connection || activeModule == .models {
                        Divider()
                        saveFooterBar
                    }
                }
            }
            .disabled(busy)
        }
        .frame(minWidth: 760, idealWidth: 940, minHeight: 500, idealHeight: 620)
        .task {
            if model.settingsService == nil { await model.connectEngine() }
            initialize()
        }
        .onChange(of: modelsSubTab) { _, _ in
            search = ""
            selectedModelIds = []
        }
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

    // MARK: - Left macOS Vibrancy Navigation Sidebar

    private var leftModuleSidebar: some View {
        ZStack {
            StudioVisualEffectBackdrop(material: .sidebar, blendingMode: .withinWindow, isDark: model.isDarkAppearance)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(SettingsModule.allCases) { mod in
                    let active = activeModule == mod
                    Button {
                        activeModule = mod
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: mod.symbol)
                                .font(.system(size: 13.5, weight: .semibold))
                                .foregroundStyle(active ? mod.accent : .secondary)
                                .frame(width: 28, height: 28)
                                .background(active ? mod.accent.opacity(0.15) : Color.secondary.opacity(0.08))
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            VStack(alignment: .leading, spacing: 1) {
                                HStack {
                                    Text(mod.title)
                                        .font(.callout.weight(active ? .semibold : .medium))
                                        .foregroundStyle(.primary)
                                    Spacer()
                                    Text(statBadge(for: mod))
                                        .font(.caption2.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                                Text(mod.subtitle)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(active ? mod.accent.opacity(0.10) : Color.clear)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .strokeBorder(active ? mod.accent.opacity(0.28) : Color.clear, lineWidth: 0.8)
                        )
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }

                Spacer()

                Divider()
                VStack(alignment: .leading, spacing: 3) {
                    Text("SueLr Studio \(model.appVersionLabel)")
                        .font(.caption.weight(.semibold))
                    Text("独立库：\(MacNativeStorageLayout.nativeAppSupportDirectoryName)")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                .padding(.horizontal, 6)
                .padding(.top, 4)
            }
            .padding(12)
        }
    }

    private func statBadge(for mod: SettingsModule) -> String {
        switch mod {
        case .overview: return "\(connections.count) 配置"
        case .connection: return connections.filter(\.enabled).count > 0 ? "\(connections.filter(\.enabled).count) 启用" : "待配置"
        case .models:
            let total = connections.flatMap(\.projectModels).filter(\.enabled).count
            return "\(total) 项"
        case .workspace: return model.themeMode.title
        case .diagnostics: return "\(model.executionLogs.count) 条"
        }
    }

    @ViewBuilder
    private var moduleContent: some View {
        switch activeModule {
        case .overview:
            overviewModule
        case .connection:
            connectionModule
        case .models:
            modelsModule
        case .workspace:
            workspaceModule
        case .diagnostics:
            diagnosticsModule
        }
    }

    // MARK: - Module 1: Overview

    private var overviewModule: some View {
        let enabledConfigs = connections.filter(\.enabled)
        let allEnabledModels = enabledConfigs.flatMap(\.projectModels).filter(\.enabled)
        let chatCnt = allEnabledModels.filter { $0.type == "chat" }.count
        let imgCnt = allEnabledModels.filter { $0.type == "image" || $0.type == "midjourney" }.count
        let vidCnt = allEnabledModels.filter { $0.type == "video" }.count
        let audCnt = allEnabledModels.filter { $0.type == "audio" }.count

        return ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    statTile(title: "已启用供应商", value: "\(enabledConfigs.count) / \(connections.count)", tint: palette.accent)
                    statTile(title: "对话模型", value: "\(chatCnt)", tint: Color(red: 0.231, green: 0.510, blue: 0.965))
                    statTile(title: "图像模型", value: "\(imgCnt)", tint: Color(red: 0.545, green: 0.361, blue: 0.965))
                    statTile(title: "视频模型", value: "\(vidCnt)", tint: Color(red: 0.961, green: 0.620, blue: 0.043))
                    statTile(title: "音频模型", value: "\(audCnt)", tint: Color(red: 0.063, green: 0.725, blue: 0.506))
                }

                StudioInsetCard(isDark: model.isDarkAppearance) {
                    Text("快捷入口").font(.headline)
                    HStack(spacing: 8) {
                        StudioActionButton(title: "配置供应商连接", symbol: "key.fill", isDark: model.isDarkAppearance, variant: .tinted) {
                            activeModule = .connection
                        }
                        StudioActionButton(title: "导入并启用模型", symbol: "cpu", isDark: model.isDarkAppearance, variant: .tinted, accent: Color(red: 0.063, green: 0.725, blue: 0.506)) {
                            activeModule = .models
                        }
                        StudioActionButton(title: "外观与画布手势", symbol: "slider.horizontal.3", isDark: model.isDarkAppearance, variant: .ghost) {
                            activeModule = .workspace
                        }
                        StudioActionButton(title: "查看诊断日志", symbol: "stethoscope", isDark: model.isDarkAppearance, variant: .ghost) {
                            activeModule = .diagnostics
                        }
                    }
                }

                StudioInsetCard(isDark: model.isDarkAppearance) {
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("本地受管引擎与隔离存储").font(.headline)
                            Text("Mac 原生版运行独立隔离后端，绝不修改 Electron 数据目录，支持便携 ZIP 无损互通。")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        StudioActionButton(title: "打开数据目录", symbol: "folder", isDark: model.isDarkAppearance, variant: .ghost) {
                            model.openNativeDataFolder()
                        }
                        StudioActionButton(title: "重启引擎", symbol: "arrow.clockwise", isDark: model.isDarkAppearance, variant: .tinted) {
                            Task { await model.restartLocalEngine(); initialize() }
                        }
                    }
                }
            }
            .padding(18)
        }
    }

    private func statTile(title: String, value: String, tint: Color) -> some View {
        StudioInsetCard(isDark: model.isDarkAppearance, padding: 12) {
            Text(title).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.title3.bold().monospacedDigit()).foregroundStyle(tint)
        }
    }

    // MARK: - Module 2: Connection

    private var connectionModule: some View {
        HStack(spacing: 0) {
            providerSelectorColumn.frame(width: 196)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    StudioInsetCard(isDark: model.isDarkAppearance) {
                        Text("供应商连接信息").font(.headline)
                        Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 10) {
                            GridRow {
                                Text("名称").font(.caption).foregroundStyle(.secondary).frame(width: 82, alignment: .trailing)
                                TextField("例如：OpenAI / 火山方舟 / 中转站", text: $config.name).textFieldStyle(.roundedBorder)
                            }
                            GridRow {
                                Text("Base URL").font(.caption).foregroundStyle(.secondary).frame(width: 82, alignment: .trailing)
                                TextField("https://api.example.com/v1", text: Binding(get: { config.base }, set: { config.base = $0; invalidateDiscovery() }))
                                    .textFieldStyle(.roundedBorder)
                            }
                            GridRow {
                                Text("API Key").font(.caption).foregroundStyle(.secondary).frame(width: 82, alignment: .trailing)
                                SecureField(config.nativeKeyId != nil && !removeKey ? "已存入本机钥匙串，留空保持不变" : "输入 API 密钥",
                                            text: Binding(get: { key }, set: { key = $0; invalidateDiscovery() }))
                                    .textFieldStyle(.roundedBorder)
                                    .disabled(removeKey)
                            }
                        }
                        if config.nativeKeyId != nil {
                            Toggle("保存时移除已存钥匙串密钥", isOn: $removeKey).font(.caption)
                                .onChange(of: removeKey) { _, remove in
                                    if remove { key = ""; invalidateDiscovery() }
                                }
                        }
                        HStack(spacing: 16) {
                            Toggle("启用此供应商", isOn: $config.enabled).font(.callout)
                                .onChange(of: config.enabled) { _, enabled in
                                    if !enabled || activeID == config.id { makeActive = enabled }
                                }
                            Toggle("设为默认连接", isOn: $makeActive).font(.callout)
                                .disabled(!config.enabled || activeID == config.id)
                        }
                    }

                    StudioInsetCard(isDark: model.isDarkAppearance) {
                        DisclosureGroup("高级鉴权与接口适配（视频端点 / 自定义 Header）", isExpanded: $advanced) {
                            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 8) {
                                GridRow {
                                    Text("认证方式").font(.caption).foregroundStyle(.secondary).frame(width: 82, alignment: .trailing)
                                    Picker("认证方式", selection: setting("authType", default: "bearer")) {
                                        Text("Bearer Token").tag("bearer")
                                        Text("X-API-Key").tag("api-key")
                                        Text("自定义请求头").tag("custom")
                                    }.labelsHidden()
                                }
                                if config.providerConfig["authType"]?.stringValue == "custom" {
                                    GridRow {
                                        Text("请求头名称").font(.caption).foregroundStyle(.secondary).frame(width: 82, alignment: .trailing)
                                        TextField("X-Custom-Key", text: setting("customHeaderName")).textFieldStyle(.roundedBorder)
                                    }
                                    GridRow {
                                        Text("认证前缀").font(.caption).foregroundStyle(.secondary).frame(width: 82, alignment: .trailing)
                                        TextField("Bearer ", text: setting("customPrefix")).textFieldStyle(.roundedBorder)
                                    }
                                }
                                GridRow {
                                    Text("模型列表路径").font(.caption).foregroundStyle(.secondary).frame(width: 82, alignment: .trailing)
                                    TextField("/v1/models", text: setting("modelsEndpoint", default: "/v1/models")).textFieldStyle(.roundedBorder)
                                }
                                GridRow {
                                    Text("视频任务路径").font(.caption).foregroundStyle(.secondary).frame(width: 82, alignment: .trailing)
                                    TextField("/v1/video/generations 或 /contents/generations/tasks", text: setting("videoEndpoint", default: "/v1/video/generations")).textFieldStyle(.roundedBorder)
                                }
                            }
                            .padding(.top, 6)
                        }
                        .font(.callout.weight(.medium))

                        HStack(spacing: 10) {
                            StudioActionButton(title: "测试连接并发现模型", symbol: "network", isDark: model.isDarkAppearance, variant: .tinted, disabled: removeKey) {
                                discover()
                            }
                            Text("测试仅拉取模型列表，不会自动启用模型或产生费用。")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(16)
            }
        }
    }

    // MARK: - Module 3: Models (Discovered vs Enabled + Multi-Select Batch Operations)

    private var modelsModule: some View {
        let imported = Set(config.projectModels.map(\.modelId))
        let importable = config.models.filter { !imported.contains($0.id) && matches($0.id) && matchesKind($0.cat.rawValue) }
        let filteredProject = config.projectModels.filter { matches($0.modelId) && matchesKind($0.type) }

        return HStack(spacing: 0) {
            providerSelectorColumn.frame(width: 196)
            Divider()
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    StudioSegmentedControl(
                        options: [
                            .init(value: 0, label: "待导入（\(config.models.filter { !imported.contains($0.id) }.count)）"),
                            .init(value: 1, label: "项目模型（\(config.projectModels.count)）"),
                        ],
                        selection: $modelsSubTab,
                        isDark: model.isDarkAppearance
                    )
                    .frame(width: 260)

                    TextField("搜索模型 ID…", text: $search)
                        .textFieldStyle(.roundedBorder)
                        .font(.callout)
                }

                // Category filter chips
                HStack(spacing: 6) {
                    ForEach([("all", "全部"), ("chat", "对话"), ("image", "图像"), ("video", "视频"), ("audio", "音频"), ("midjourney", "MJ")], id: \.0) { id, label in
                        StudioActionButton(
                            title: label,
                            symbol: nil,
                            isDark: model.isDarkAppearance,
                            variant: kindFilter == id ? .tinted : .ghost,
                            height: 24
                        ) {
                            kindFilter = id
                        }
                    }
                    Spacer()
                }

                // Batch management bar when items selected
                if !selectedModelIds.isEmpty {
                    StudioInsetCard(isDark: model.isDarkAppearance, padding: 8) {
                        HStack(spacing: 8) {
                            Text("已选 \(selectedModelIds.count) 项").font(.caption.weight(.semibold))
                            Spacer()
                            if modelsSubTab == 0 {
                                StudioActionButton(title: "批量导入并启用", symbol: "plus.circle.fill", isDark: model.isDarkAppearance, variant: .primary, height: 24) {
                                    for item in config.models where selectedModelIds.contains(item.id) {
                                        try? config.addModel(item.id, kind: item.cat, manual: false)
                                    }
                                    selectedModelIds = []
                                    message = "已批量导入，请点击右下角「保存设置」生效。"
                                }
                            } else {
                                StudioActionButton(title: "批量启用", symbol: "checkmark.circle", isDark: model.isDarkAppearance, variant: .tinted, height: 24) {
                                    for idx in config.projectModels.indices where selectedModelIds.contains(config.projectModels[idx].modelId) {
                                        config.projectModels[idx].enabled = true
                                    }
                                    selectedModelIds = []
                                }
                                StudioActionButton(title: "批量停用", symbol: "pause.circle", isDark: model.isDarkAppearance, variant: .ghost, height: 24) {
                                    for idx in config.projectModels.indices where selectedModelIds.contains(config.projectModels[idx].modelId) {
                                        config.projectModels[idx].enabled = false
                                    }
                                    selectedModelIds = []
                                }
                                StudioActionButton(title: "批量移除", symbol: "trash", isDark: model.isDarkAppearance, variant: .destructive, height: 24) {
                                    config.projectModels.removeAll { selectedModelIds.contains($0.modelId) }
                                    selectedModelIds = []
                                }
                            }
                            StudioActionButton(title: "取消选择", symbol: nil, isDark: model.isDarkAppearance, variant: .ghost, height: 24) {
                                selectedModelIds = []
                            }
                        }
                    }
                }

                if modelsSubTab == 1 {
                    HStack(spacing: 8) {
                        TextField("手动填写模型 ID（例如 gpt-4o / flux-pro）", text: $manualID)
                            .textFieldStyle(.roundedBorder)
                        Picker("类型", selection: $manualKind) {
                            ForEach(ModelKind.allCases, id: \.self) { Text($0.title).tag($0) }
                        }.labelsHidden().frame(width: 112)
                        StudioActionButton(title: "添加并启用", symbol: "plus", isDark: model.isDarkAppearance, variant: .tinted, disabled: manualID.trimmingCharacters(in: .whitespaces).isEmpty) {
                            add(manualID, kind: manualKind, manual: true)
                        }
                    }
                }

                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 8) {
                        if modelsSubTab == 0 {
                            if importable.isEmpty {
                                Text(config.models.isEmpty ? "请先在「连接」中测试并发现模型，或在「项目模型」中手动添加。" : "没有更多待导入的匹配模型。")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .padding(.vertical, 16)
                            }
                            ForEach(importable) { item in
                                let picked = selectedModelIds.contains(item.id)
                                HStack(spacing: 8) {
                                    Button {
                                        if picked { selectedModelIds.remove(item.id) } else { selectedModelIds.insert(item.id) }
                                    } label: {
                                        Image(systemName: picked ? "checkmark.square.fill" : "square")
                                            .foregroundStyle(picked ? palette.accent : .secondary)
                                    }.buttonStyle(.plain)
                                    Text(item.id).font(.callout).lineLimit(1).textSelection(.enabled)
                                    Spacer()
                                    StatusPillBadge(text: item.cat.title, symbol: "cpu", tint: .secondary)
                                    StudioActionButton(title: "导入", symbol: "plus", isDark: model.isDarkAppearance, variant: .tinted, height: 24) {
                                        add(item.id, kind: item.cat, manual: false)
                                    }
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(palette.cardSurface)
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            }
                        } else {
                            if filteredProject.isEmpty {
                                Text(search.isEmpty ? "当前供应商暂无项目模型，可切换到「待导入」勾选导入。" : "未找到匹配的模型。")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .padding(.vertical, 16)
                            }
                            ForEach($config.projectModels) { $item in
                                if matches(item.modelId) && matchesKind(item.type) {
                                    let mid = item.modelId
                                    let picked = selectedModelIds.contains(mid)
                                    HStack(alignment: .top, spacing: 8) {
                                        Button {
                                            if picked { selectedModelIds.remove(mid) } else { selectedModelIds.insert(mid) }
                                        } label: {
                                            Image(systemName: picked ? "checkmark.square.fill" : "square")
                                                .foregroundStyle(picked ? palette.accent : .secondary)
                                                .padding(.top, 4)
                                        }.buttonStyle(.plain)
                                        ProjectModelRow(item: $item) {
                                            config.projectModels.removeAll { $0.modelId == mid }
                                            message = "保存后移除此模型。"
                                        }
                                    }
                                    .padding(10)
                                    .background(palette.cardSurface)
                                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
                            }
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            .padding(16)
        }
    }

    // MARK: - Module 4: Workspace Preferences

    private var workspaceModule: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                StudioInsetCard(isDark: model.isDarkAppearance) {
                    Text("外观与画布体验").font(.headline)
                    VStack(alignment: .leading, spacing: 12) {
                        HStack {
                            Text("颜色主题").font(.callout).frame(width: 110, alignment: .leading)
                            StudioSegmentedControl(
                                options: StudioThemeMode.allCases.map { .init(value: $0, label: $0.title) },
                                selection: $model.themeMode,
                                isDark: model.isDarkAppearance
                            )
                            .frame(maxWidth: 280)
                        }
                        HStack {
                            Text("连线风格").font(.callout).frame(width: 110, alignment: .leading)
                            StudioSegmentedControl(
                                options: StudioEdgeStyle.allCases.map { .init(value: $0, label: $0.title) },
                                selection: $model.edgeStyle,
                                isDark: model.isDarkAppearance
                            )
                            .frame(maxWidth: 280)
                        }
                        HStack {
                            Text("滚轮与触控板").font(.callout).frame(width: 110, alignment: .leading)
                            StudioSegmentedControl(
                                options: StudioPanMode.allCases.map { .init(value: $0, label: $0.title) },
                                selection: $model.panMode,
                                isDark: model.isDarkAppearance
                            )
                            .frame(maxWidth: 320)
                        }
                        Toggle("允许独立分支并发执行（推荐开启）", isOn: $model.workflowConcurrency)
                            .font(.callout)
                        Toggle("画布默认显示左下角小地图", isOn: $model.showMiniMap)
                            .font(.callout)
                        Toggle("拖动节点默认吸附网格（20px）", isOn: $model.snapToGrid)
                            .font(.callout)
                    }
                }

                StudioInsetCard(isDark: model.isDarkAppearance) {
                    Text("本地独立存储与引擎管理").font(.headline)
                    Text("当前根目录：\(model.storageLayout.rootDirectory.path)")
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                    if let operation = model.storageOperation {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text(operation).font(.callout)
                        }
                    }
                    if let notice = model.storageNotice { Text(notice).font(.callout).textSelection(.enabled) }
                    if let error = model.storageError ?? model.catalogError {
                        Text(error).font(.callout).foregroundStyle(.red).textSelection(.enabled)
                    }
                    HStack(spacing: 8) {
                        Button("更改存储目录…", action: model.relocateNativeLibrary)
                            .disabled(!model.storageLayout.isAvailable)
                        Button("打开已有原生库…", action: model.selectExistingNativeLibrary)
                        if model.storageLayout.requiresExistingLibrary {
                            Button("切回默认目录", action: model.useDefaultNativeLibrary)
                        }
                    }
                    .disabled(!model.canChangeStorage)
                    Button("迁移 Electron 整库…", action: model.migrateElectronLibrary)
                        .disabled(!model.canChangeStorage)
                    Text("迁移会生成独立副本并切换到新库。迁移 Electron 前，请等原版的运行和上传完成，再退出原版。")
                        .font(.caption).foregroundStyle(.secondary)
                    HStack(spacing: 8) {
                        StudioActionButton(title: "在 Finder 打开数据目录", symbol: "folder", isDark: model.isDarkAppearance, variant: .tinted) {
                            model.openNativeDataFolder()
                        }
                        StudioActionButton(title: "在 Finder 打开日志目录", symbol: "doc.text.magnifyingglass", isDark: model.isDarkAppearance, variant: .ghost) {
                            model.openNativeLogsFolder()
                        }
                        StudioActionButton(title: "重启本地引擎", symbol: "arrow.clockwise", isDark: model.isDarkAppearance, variant: .ghost) {
                            Task { await model.restartLocalEngine() }
                        }
                    }
                    .disabled(model.storageOperation != nil)
                }
            }
            .padding(18)
        }
    }

    // MARK: - Module 5: Diagnostics & Searchable Logs

    private var diagnosticsModule: some View {
        let filteredLogs = model.executionLogs.filter {
            let q = logSearch.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !q.isEmpty else { return true }
            return $0.message.localizedCaseInsensitiveContains(q)
                || ($0.nodeLabel?.localizedCaseInsensitiveContains(q) ?? false)
        }

        return VStack(alignment: .leading, spacing: 12) {
            StudioInsetCard(isDark: model.isDarkAppearance) {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("运行环境与连接诊断").font(.headline)
                        Text("客户端：SueLr Studio for Mac \(model.appVersionLabel) · 引擎：\(model.engineStatus)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    StudioActionButton(title: "重新握手检测", symbol: "bolt.horizontal.circle", isDark: model.isDarkAppearance, variant: .tinted) {
                        Task { await model.connectEngine() }
                    }
                }
            }

            HStack(spacing: 8) {
                TextField("过滤诊断与执行日志…", text: $logSearch).textFieldStyle(.roundedBorder)
                StudioActionButton(title: "复制日志", symbol: "doc.on.doc", isDark: model.isDarkAppearance, variant: .ghost, disabled: filteredLogs.isEmpty) {
                    let dump = filteredLogs.map { "[\($0.level.rawValue)] \($0.nodeLabel ?? "system"): \($0.message)" }.joined(separator: "\n")
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(dump, forType: .string)
                }
                StudioActionButton(title: "清空", symbol: "trash", isDark: model.isDarkAppearance, variant: .destructive, disabled: model.executionLogs.isEmpty) {
                    model.clearExecutionLogs()
                }
            }

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 6) {
                    if filteredLogs.isEmpty {
                        Text("暂无匹配的运行日志。").font(.caption).foregroundStyle(.secondary).padding(.vertical, 24)
                    } else {
                        ForEach(filteredLogs) { entry in
                            HStack(alignment: .top, spacing: 8) {
                                Circle()
                                    .fill(entry.level == .error ? palette.danger : (entry.level == .warning ? palette.warning : (entry.level == .success ? palette.success : .secondary)))
                                    .frame(width: 7, height: 7)
                                    .padding(.top, 5)
                                VStack(alignment: .leading, spacing: 2) {
                                    if let label = entry.nodeLabel {
                                        Text(label).font(.caption2.weight(.semibold)).foregroundStyle(palette.accent)
                                    }
                                    Text(entry.message).font(.caption).textSelection(.enabled)
                                }
                                Spacer()
                            }
                            .padding(8)
                            .background(palette.cardSurface)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                    }
                }
            }
        }
        .padding(18)
    }

    // MARK: - Shared Provider Selector Column & Save Bar

    private var providerSelectorColumn: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("供应商列表").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                StudioIconButton(symbol: "plus", help: "新增供应商连接", isDark: model.isDarkAppearance, size: 24, iconSize: 11) {
                    navigate(ProviderConnection())
                }
            }
            ScrollView {
                VStack(spacing: 4) {
                    ForEach(connections) { item in
                        Button { if item.id != config.id { navigate(item) } } label: {
                            HStack(spacing: 8) {
                                Circle().fill(model.catalog.ready.contains(item.id) ? palette.success : Color.secondary)
                                    .frame(width: 7, height: 7)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.displayName).font(.callout.weight(item.id == config.id ? .semibold : .regular)).lineLimit(1)
                                    Text(!item.enabled ? "已停用" : item.nativeKeyId == nil ? "未配置密钥" :
                                         "\(item.projectModels.filter(\.configured).count) 个已启用")
                                        .font(.caption2).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if item.id == activeID { Image(systemName: "star.fill").font(.caption2).foregroundStyle(palette.warning) }
                            }
                            .padding(8)
                            .background(item.id == config.id ? palette.accent.opacity(0.14) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            Divider()
            HStack(spacing: 6) {
                StudioActionButton(title: "删除", symbol: "trash", isDark: model.isDarkAppearance, variant: .destructive, height: 26, disabled: original == nil) {
                    confirmDelete = true
                }
                Spacer()
                StudioIconButton(symbol: "arrow.clockwise", help: "重新加载", isDark: model.isDarkAppearance, size: 26, iconSize: 11, disabled: dirty) {
                    Task { initialized = false; await model.connectEngine(); initialize() }
                }
            }
        }
        .padding(12)
    }

    private var saveFooterBar: some View {
        HStack(spacing: 10) {
            if let operation {
                ProgressView().controlSize(.small)
                Text(operation).font(.caption)
            } else if let error {
                Text(error).foregroundStyle(palette.danger).font(.caption).lineLimit(3)
                    .help(error)
            } else if !manualID.isEmpty {
                Text("请先点击「添加并启用」或清空输入框。").font(.caption).foregroundStyle(.secondary)
            } else if let message {
                Text(message).foregroundStyle(palette.accent).font(.caption)
            } else if dirty {
                Text("当前供应商有未保存的修改").font(.caption).foregroundStyle(palette.warning)
            }
            Spacer()
            StudioActionButton(
                title: "保存设置",
                symbol: "checkmark",
                isDark: model.isDarkAppearance,
                variant: .primary,
                disabled: !dirty || !manualID.isEmpty
            ) {
                save()
            }
            .keyboardShortcut("s")
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 10)
    }

    // MARK: - Helpers & Service Actions

    private func setting(_ name: String, default fallback: String = "") -> Binding<String> {
        Binding(get: { config.providerConfig[name]?.stringValue ?? fallback },
                set: { config.providerConfig[name] = .string($0); invalidateDiscovery() })
    }

    private func invalidateDiscovery() {
        config.models = []
        message = nil
        error = nil
    }

    private func matches(_ id: String) -> Bool {
        search.isEmpty || id.localizedCaseInsensitiveContains(search)
    }

    private func matchesKind(_ raw: String) -> Bool {
        kindFilter == "all" || raw == kindFilter
    }

    private func add(_ id: String, kind: ModelKind, manual: Bool) {
        do {
            try config.addModel(id, kind: kind, manual: manual)
            if manual { manualID = ""; search = "" }
            error = nil
            message = "已添加，请点击右下角「保存设置」生效。"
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
        selectedModelIds = []
        removeKey = false
        advanced = false
        error = nil
        message = nil
        initialized = true
    }

    private func discover() {
        guard !busy, let service = model.settingsService else { return }
        operation = "正在测试连接并获取模型…"
        error = nil
        Task {
            defer { operation = nil }
            do {
                config.models = try await service.discover(config, key: key)
                activeModule = .models
                modelsSubTab = 0
                search = ""
                message = config.models.isEmpty ? "连接成功，未返回模型列表，可手动添加。" :
                    "连接成功，发现 \(config.models.count) 个模型。请勾选需要导入的模型。"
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
                show(saved.runtime.configs.first { $0.id == config.id })
                message = "设置已保存"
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
                Toggle("", isOn: $item.enabled).labelsHidden().toggleStyle(.switch).controlSize(.small)
                Text(item.modelId).font(.callout.weight(.medium)).lineLimit(1).textSelection(.enabled)
                Spacer()
                Button("移除", systemImage: "trash", role: .destructive, action: remove)
                    .controlSize(.small)
            }
            HStack {
                Picker("类型", selection: Binding(get: { item.type }, set: {
                    if let kind = ModelKind(rawValue: $0) { item.changeKind(kind) }
                })) {
                    if item.kind == nil { Text("请选择").tag("") }
                    ForEach(ModelKind.allCases, id: \.self) { Text($0.title).tag($0.rawValue) }
                }
                .controlSize(.small)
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
                .controlSize(.small)
            }
            if item.endpointMode == "custom" {
                TextField("接口路径", text: $item.customEndpoint, prompt: Text("/v1/chat/completions"))
                    .textFieldStyle(.roundedBorder)
                    .controlSize(.small)
            }
            if item.kind == .chat {
                Toggle("使用模型原生联网", isOn: Binding(get: { item.nativeWebSearch == true }, set: { item.nativeWebSearch = $0 }))
                    .toggleStyle(.checkbox)
                    .help("在支持 Responses API 搜索的渠道启用。执行时还需开启对话节点的「联网」。")
            }
        }
    }
}
