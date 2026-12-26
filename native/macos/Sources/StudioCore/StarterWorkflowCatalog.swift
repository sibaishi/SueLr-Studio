import Foundation

public struct StarterWorkflowTemplate: Identifiable, Sendable {
    public let id: String
    public let name: String
    public let role: String
    public let description: String
    public let nodes: [WorkflowNode]
    public let edges: [WorkflowEdge]

    public func makeDraft() throws -> WorkflowDraft {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let doc = WorkflowDocument(
            id: "wf_\(UUID().uuidString.prefix(8).lowercased())",
            name: name,
            version: WorkflowDocument.currentSchemaVersion,
            createdAt: now,
            updatedAt: now,
            nodes: nodes,
            edges: edges,
            settings: [:]
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        let data = try encoder.encode(doc)
        let preview = WorkflowInspector.buildPreview(document: doc, resolvedAssetURLs: [])
        let imported = WorkflowImport(
            sourceJSON: data,
            archiveEntries: nil,
            preview: preview,
            assets: [],
            thumbnails: [:]
        )
        return WorkflowDraft(imported)
    }
}

/// Official 10 starter workflow templates aligned with `backend/src/modules/workflows/workflow-templates.ts`.
public enum StarterWorkflowCatalog {
    private static func io(_ id: String, _ label: String, _ x: Double, _ y: Double, text: String? = nil, kind: IONodeKind? = nil) -> WorkflowNode {
        var data: [String: JSONValue] = ["label": .string(label)]
        if let text { data["text"] = .string(text) }
        if let kind { data["ioKind"] = .string(kind.rawValue) }
        return WorkflowNode(id: id, type: "io", version: 1, position: WorkflowPosition(x: x, y: y), data: data, ui: ["width": .int(280), "height": .int(180)])
    }

    private static func ai(_ id: String, _ label: String, _ x: Double, _ y: Double, mode: AIPrimaryMode, promptField: String = "prompt", prompt: String, extra: [String: JSONValue] = [:]) -> WorkflowNode {
        var data: [String: JSONValue] = [
            "label": .string(label),
            "mode": .string(mode.rawValue),
            "model": .string(""),
            promptField: .string(prompt),
        ]
        for (k, v) in extra { data[k] = v }
        return WorkflowNode(id: id, type: "ai", version: 1, position: WorkflowPosition(x: x, y: y), data: data, ui: ["width": .int(280), "height": .int(180)])
    }

    private static func edge(_ s: String, _ t: String) -> WorkflowEdge {
        WorkflowEdge(id: "\(s)-to-\(t)", source: s, target: t, sourceHandle: "result", targetHandle: "input")
    }

    public static let all: [StarterWorkflowTemplate] = [
        // 1. 电商主图双版出图
        StarterWorkflowTemplate(
            id: "starter_text_to_image",
            name: "电商主图双版出图",
            role: "电商设计师",
            description: "从商品简报提炼统一视觉方向，并行生成 1:1 店铺主图、9:16 社媒封面和卖点标题文案。",
            nodes: [
                io("brief", "商品与投放简报", 40, 260, text: "示例商品：雾白陶瓷手冲马克杯。圆柱形杯身、微弧细柄、细腻哑光釉面，配浅橡木杯垫。\n氛围：晨间柔和窗光，浅米灰台面，不添加任何文字与水印。", kind: .text),
                ai("art-dir", "提炼共用视觉方向", 400, 140, mode: .chat, promptField: "systemPrompt", prompt: "你是电商商业摄影美术指导。把输入简报转化为一段约 150 字的中文商业摄影视觉指令，锁定商品造型、材质、配色与主光方向。"),
                ai("copy", "生成卖点与标题文案", 400, 400, mode: .chat, promptField: "systemPrompt", prompt: "你是电商转化文案策划。根据商品简报输出 3 组主图短标题、3 条核心卖点及 1 段社媒种草首句。"),
                ai("sq", "生成店铺 1:1 主图", 760, 40, mode: .image, prompt: "电商店铺 1:1 主图。商品居中微偏下，商业静物棚拍质感，四周留出排版安全边距，不添加文字。", extra: ["ratio": .string("1:1")]),
                ai("vert", "生成社媒 9:16 封面", 760, 260, mode: .image, prompt: "竖屏 9:16 种草封面。商品置于中下部，上方留白作标题区，延续同一商业摄影光影，不添加文字。", extra: ["ratio": .string("9:16")]),
                io("out-copy", "卖点标题文案", 760, 480),
                io("out-sq", "店铺 1:1 主图", 1120, 40),
                io("out-vert", "社媒 9:16 封面", 1120, 260),
            ],
            edges: [edge("brief", "art-dir"), edge("brief", "copy"), edge("art-dir", "sq"), edge("art-dir", "vert"), edge("copy", "out-copy"), edge("sq", "out-sq"), edge("vert", "out-vert")]
        ),

        // 2. 商品棚拍精修验收
        StarterWorkflowTemplate(
            id: "starter_image_to_image",
            name: "商品棚拍精修验收",
            role: "电商设计师",
            description: "上传商品原图一键置入商业棚拍布景，并对照原图逐项质检商品轮廓、材质与标识还原度。",
            nodes: [
                io("product", "商品原图（请上传）", 40, 140, kind: .image),
                io("req", "棚拍与保留要求", 40, 380, text: "布景：浅暖灰微水泥台面，右侧柔和漫射主光，自然接触阴影。\n严格保留原商品外形、包装文字与商标不变。", kind: .text),
                ai("retouch", "商业棚拍精修", 420, 140, mode: .image, prompt: "以 @image1 为商品主体进行商业棚拍精修，保持外形、颜色、包装与文字完全一致，提升材质高光与桌面自然投影。", extra: ["ratio": .string("1:1")]),
                ai("review", "对照原图质检验收", 800, 260, mode: .chat, promptField: "systemPrompt", prompt: "你是电商视觉质检负责人。对照商品原图与棚拍精修图，用 Markdown 输出审核结论、逐项检查表和最多三条返工建议。"),
                io("out-img", "棚拍精修成图", 800, 40),
                io("out-rpt", "上架验收报告", 1160, 260),
            ],
            edges: [edge("product", "retouch"), edge("req", "retouch"), edge("retouch", "out-img"), edge("product", "review"), edge("retouch", "review"), edge("review", "out-rpt")]
        ),

        // 3. 模特换装与多视角
        StarterWorkflowTemplate(
            id: "starter_ecom_tryon",
            name: "模特换装与多视角",
            role: "电商设计师",
            description: "上传模特图与服装单品图生成自然上身效果图，并自动衍生正/侧/背四视角穿搭展示图。",
            nodes: [
                io("model-img", "模特原图（请上传）", 40, 80, kind: .image),
                io("cloth-img", "服装单品图（请上传）", 40, 320, kind: .image),
                ai("tryon", "虚拟换装上身主图", 420, 200, mode: .image, prompt: "让 @image1 中的模特自然换穿 @image2 中的服装单品，保留模特面容、发型与身形，衣料垂感与光影真实贴合。", extra: ["ratio": .string("3:4")]),
                ai("views", "正/侧/背多视角展示", 800, 200, mode: .image, prompt: "基于 @image1 的换装穿搭造型，生成同一模特同一服装的 2x2 多视角全身穿搭设定图（正面、左侧、右侧、背面），棚拍纯色浅灰背景。", extra: ["ratio": .string("1:1")]),
                io("out-tryon", "上身主图", 800, 20),
                io("out-views", "四视角穿搭图", 1160, 200),
            ],
            edges: [edge("model-img", "tryon"), edge("cloth-img", "tryon"), edge("tryon", "out-tryon"), edge("tryon", "views"), edge("views", "out-views")]
        ),

        // 4. 详情页抠图与分层
        StarterWorkflowTemplate(
            id: "starter_ecom_detail_kit",
            name: "详情页抠图与分层",
            role: "电商设计师",
            description: "上传一张商品图，并行输出透明底免抠主体、3 层可编辑 RGBA 分层素材与 2x 忠实超清大图。",
            nodes: [
                io("src", "商品原图（请上传）", 40, 220, kind: .image),
                ai("cutout", "透明底免抠商品图", 420, 40, mode: .image, prompt: "精准抠出 @image1 商品主体，边缘干净无白边，保留透明底。", extra: ["imageTaskMode": .string("cutout"), "transparentBackground": .bool(true)]),
                ai("layers", "3 层 RGBA 分层拆分", 420, 240, mode: .image, prompt: "将 @image1 拆分为背景、商品主体与前景装饰 3 层独立透明素材。", extra: ["imageTaskMode": .string("decompose"), "decomposeLayerCount": .int(3)]),
                ai("upscale", "2x 忠实超清放大", 420, 440, mode: .image, prompt: "忠实提升 @image1 清晰度与材质锐度，不改变商品轮廓与文字。", extra: ["imageTaskMode": .string("upscale"), "upscaleScale": .int(2)]),
                io("out-cut", "透明免抠图", 800, 40),
                io("out-lay", "分层素材", 800, 240),
                io("out-up", "2x 超清大图", 800, 440),
            ],
            edges: [edge("src", "cutout"), edge("src", "layers"), edge("src", "upscale"), edge("cutout", "out-cut"), edge("layers", "out-lay"), edge("upscale", "out-up")]
        ),

        // 5. 短剧分镜脚本拆解
        StarterWorkflowTemplate(
            id: "starter_ai_chat",
            name: "短剧分镜脚本拆解",
            role: "短剧导演",
            description: "仅需对话模型即可运行。把单集剧情拆成视觉设定与节奏钩子，汇合成 6 镜竖屏标准分镜脚本。",
            nodes: [
                io("synopsis", "单集剧情梗概", 40, 220, text: "【剧名】雨夜鉴宝局\n【梗概】落魄修复师林默在拍卖行被豪门千金当众羞辱，却一眼识破镇馆青花瓷的暗纹玄机，三分钟内反转全场。", kind: .text),
                ai("visual", "拆解角色与场景设定", 400, 100, mode: .chat, promptField: "systemPrompt", prompt: "你是短剧美术指导。根据剧情梗概输出固定角色外观服装锚点、核心道具细节与雨夜拍卖行光影规范。"),
                ai("rhythm", "拆解爽点与节奏曲线", 400, 340, mode: .chat, promptField: "systemPrompt", prompt: "你是爆款竖屏短剧编剧。把剧情拆为 6 个高张力节拍（前 3 秒钩子、压迫冲突、反杀高潮与留钩结尾）。"),
                ai("shots", "汇编 6 镜标准分镜脚本", 780, 220, mode: .chat, promptField: "systemPrompt", prompt: "你是竖屏短剧分镜导演。结合上游视觉设定与节奏曲线，输出 6 镜 Markdown 分镜表并在末尾附带标准 shots JSON 代码块。", extra: ["textPreset": .string("storyboard")]),
                io("out-shots", "竖屏分镜脚本", 1140, 220),
            ],
            edges: [edge("synopsis", "visual"), edge("synopsis", "rhythm"), edge("visual", "shots"), edge("rhythm", "shots"), edge("shots", "out-shots")]
        ),

        // 6. 短剧主角定妆试镜
        StarterWorkflowTemplate(
            id: "starter_drama_character_sheet",
            name: "短剧主角定妆试镜",
            role: "短剧导演",
            description: "输入角色小传，生成电影级主角定妆照，并行产出角色三视图设定与 2×2 多机位电影试镜图。",
            nodes: [
                io("bio", "角色小传", 40, 200, text: "主角：沈清辞，26岁，冷静敏锐的文物修复师。黑发低马尾，深墨绿新中式立领风衣，眼神克制笃定，左腕佩戴旧银表。", kind: .text),
                ai("prompt", "提炼电影定妆提示词", 400, 200, mode: .chat, promptField: "systemPrompt", prompt: "把角色小传改写为电影定妆照生图提示词，明确面容特征、服化道质感、柔焦人像光效与胶片色彩。"),
                ai("hero", "生成主角定妆照", 760, 200, mode: .image, prompt: "电影级主角中近景定妆照，35mm 胶片质感，皮肤纹理真实，光影层次高级。", extra: ["ratio": .string("3:4")]),
                ai("sheet", "角色三视图设定", 1120, 80, mode: .image, prompt: "严格保持 @image1 主角面容、发型与服装完全一致，生成正面、侧面、背面全身三视图设定，浅灰纯底。", extra: ["ratio": .string("16:9")]),
                ai("audition", "2×2 多机位试镜图", 1120, 320, mode: .image, prompt: "严格保持 @image1 角色一致，生成 2x2 四宫格电影剧照（特写凝视、雨夜回眸、低头端详、逆光剪影）。", extra: ["ratio": .string("1:1")]),
                io("out-sheet", "三视图设定", 1480, 80),
                io("out-aud", "四机位试镜图", 1480, 320),
            ],
            edges: [edge("bio", "prompt"), edge("prompt", "hero"), edge("hero", "sheet"), edge("hero", "audition"), edge("sheet", "out-sheet"), edge("audition", "out-aud")]
        ),

        // 7. 短剧首尾帧与配音
        StarterWorkflowTemplate(
            id: "starter_drama_shot_to_video",
            name: "短剧首尾帧与配音",
            role: "短剧导演",
            description: "从单镜剧情生成首帧与尾帧关键图，通过首尾帧视频模式合成动态镜头，并同步生成台词配音试听。",
            nodes: [
                io("shot-brief", "单镜剧情与运镜", 40, 120, text: "镜头：雨夜霓虹街角，主角撑黑伞缓缓抬头看向远处亮起的灯牌，镜头从伞沿推进至眼神特写，电影青橙色调。", kind: .text),
                io("dialogue", "镜头台词文本", 40, 380, text: "这局棋，从你亮出底牌的那一刻就已经结束了。", kind: .text),
                ai("first", "生成首帧关键图", 420, 40, mode: .image, prompt: "9:16 电影镜头首帧：雨夜街角撑黑伞的侧身背影，霓虹反光洒在湿润地面。", extra: ["ratio": .string("9:16")]),
                ai("last", "生成连贯尾帧图", 420, 240, mode: .image, prompt: "延续 @image1 的人物、服装与雨夜光影，生成推进后的眼神特写尾帧，神情冷静笃定。", extra: ["ratio": .string("9:16")]),
                ai("video", "首尾帧合成动态镜头", 800, 140, mode: .video, prompt: "从首帧平滑推进至尾帧，雨丝细密飘落，黑伞轻抬，镜头沉稳推进。", extra: ["ratio": .string("9:16"), "duration": .int(5), "firstLastFrame": .bool(true)]),
                ai("voice", "台词配音试听", 420, 440, mode: .audio, prompt: "用沉稳克制的电影独白语气朗读上游台词。", extra: ["voice": .string("alloy")]),
                io("out-vid", "动态成片镜头", 1160, 140),
                io("out-aud", "台词配音", 800, 440),
            ],
            edges: [edge("shot-brief", "first"), edge("first", "last"), edge("shot-brief", "last"), edge("first", "video"), edge("last", "video"), edge("dialogue", "voice"), edge("video", "out-vid"), edge("voice", "out-aud")]
        ),

        // 8. 风格反推系列创作
        StarterWorkflowTemplate(
            id: "starter_artist_style_transfer",
            name: "风格反推系列创作",
            role: "艺术家",
            description: "上传风格参考图并填写新创作主题，先反推笔触与色彩基因，再扩写 4 幅系列提示词并发出图。",
            nodes: [
                io("style-ref", "风格参考图（请上传）", 40, 80, kind: .image),
                io("theme", "新创作主题", 40, 320, text: "主题：漂浮在云海之上的古代天文观测塔与风帆飞艇，表现四季晨昏流转。", kind: .text),
                ai("reverse", "反推笔触与色彩基因", 420, 80, mode: .chat, promptField: "systemPrompt", prompt: "你是艺术史与视觉风格分析师。提炼参考图的媒介材料、笔触肌理、主辅色相与光线结构，禁止照抄原图主体。", extra: ["textPreset": .string("reverse-prompt")]),
                ai("series", "扩写 4 幅系列提示词", 780, 200, mode: .chat, promptField: "systemPrompt", prompt: "结合风格基因与新主题，输出 4 段独立中文画面提示词，每段之间用一个空行分隔，不写编号和解释。"),
                ai("matrix", "批量并发出图", 1140, 200, mode: .image, prompt: "按上游拆分的系列提示词逐幅生成艺术作品，保持画廊级质感。", extra: ["ratio": .string("4:3"), "batchMode": .bool(true), "batchSeparator": .string("\\n\\n")]),
                io("out-series", "系列作品输出", 1500, 200),
            ],
            edges: [edge("style-ref", "reverse"), edge("reverse", "series"), edge("theme", "series"), edge("series", "matrix"), edge("matrix", "out-series")]
        ),

        // 9. 电影布光情绪探索
        StarterWorkflowTemplate(
            id: "starter_artist_relight_study",
            name: "电影布光情绪探索",
            role: "艺术家",
            description: "上传原画或摄影底图，同构图并行生成伦勃朗戏剧光、黄金时刻暖逆光与双色霓虹三种光影方案。",
            nodes: [
                io("base", "构图底图（请上传）", 40, 220, kind: .image),
                ai("rembrandt", "伦勃朗戏剧光", 440, 40, mode: .image, prompt: "保持 @image1 构图与主体不变，重打高反差伦勃朗侧顶暖光，暗部沉稳富有油画戏剧感。", extra: ["imageTaskMode": .string("relight")]),
                ai("golden", "黄金时刻暖逆光", 440, 240, mode: .image, prompt: "保持 @image1 构图与主体不变，重打日落黄金时刻低角度暖金逆光，轮廓泛起柔和空气光晕。", extra: ["imageTaskMode": .string("relight")]),
                ai("neon", "赛博双色霓虹光", 440, 440, mode: .image, prompt: "保持 @image1 构图与主体不变，重打青蓝与洋红双色冷暖霓虹边缘光，电影夜色氛围。", extra: ["imageTaskMode": .string("relight")]),
                io("out-1", "方案 A · 伦勃朗", 820, 40),
                io("out-2", "方案 B · 黄金逆光", 820, 240),
                io("out-3", "方案 C · 双色霓虹", 820, 440),
            ],
            edges: [edge("base", "rembrandt"), edge("base", "golden"), edge("base", "neon"), edge("rembrandt", "out-1"), edge("golden", "out-2"), edge("neon", "out-3")]
        ),

        // 10. 概念原画精修评图
        StarterWorkflowTemplate(
            id: "starter_artist_concept_upscale",
            name: "概念原画精修评图",
            role: "艺术家",
            description: "从世界观构思生成 16:9 概念原画初稿，并行完成 2x 创意细节放大与美术指导构图/光影评图迭代。",
            nodes: [
                io("world", "世界观与场景构思", 40, 200, text: "场景：沉没在发光水晶溶洞中的远古钟楼遗迹，前景有涉水探索的旅人剪影，宏大史诗构图。", kind: .text),
                ai("draft", "16:9 概念原画初稿", 420, 200, mode: .image, prompt: "电影级 16:9 概念原画，宏大纵深透视，前景/中景/远景空气透视清晰，光影对比鲜明。", extra: ["ratio": .string("16:9")]),
                ai("detail", "2x 创意细节精修放大", 800, 80, mode: .image, prompt: "基于 @image1 放大并丰富建筑雕花、水晶折射与水面微光细节，保持整体视觉焦点清晰。", extra: ["imageTaskMode": .string("upscale"), "upscaleScale": .int(2)]),
                ai("critic", "主美构图光影评图", 800, 320, mode: .chat, promptField: "systemPrompt", prompt: "你是游戏/电影概念美术总监。评审上游原画的构图重心、黑白灰层级与视觉引导，并给出可直接使用的下一轮修订提示词。", extra: ["textPreset": .string("critic")]),
                io("out-hd", "2x 精修成图", 1160, 80),
                io("out-crit", "评图与修订建议", 1160, 320),
            ],
            edges: [edge("world", "draft"), edge("draft", "detail"), edge("draft", "critic"), edge("detail", "out-hd"), edge("critic", "out-crit")]
        ),
    ]
}
