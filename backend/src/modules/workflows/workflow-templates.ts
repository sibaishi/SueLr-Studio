import { CURRENT_WORKFLOW_SCHEMA_VERSION } from './workflow-migrations.ts';

const TEMPLATE_TIMESTAMP = Date.UTC(2026, 11, 20);

function node(id: string, type: 'io' | 'ai', label: string, x: number, y: number, data: Record<string, unknown> = {}) {
  return { id, type, version: 1, position: { x, y }, data: { label, ...data } };
}

function uploadNode(id: string, label: string, x: number, y: number) {
  return node(id, 'io', label, x, y, { requireReferenceImage: true });
}

function edge(source: string, target: string) {
  return { id: `${source}-to-${target}`, source, sourceHandle: 'result', target, targetHandle: 'input' };
}

const imageSettings = { model: '', mode: 'image', resolution: 'auto', n: 1, output_format: 'png' };
const chatSettings = { model: '', mode: 'chat', enableWebSearch: false };
const videoSettings = { model: '', mode: 'video', ratio: '9:16', duration: 5 };
const audioSettings = { model: '', mode: 'audio', voice: 'alloy' };

const dramaStoryboardPrompt = [
  '你是竖屏短剧分镜导演。结合以下两份前期策划，创作一套 6 镜头、总时长约 45 秒的竖屏短剧分镜脚本。',
  '【视觉设定与道具约束】\n@text1',
  '【节奏钩子与情绪曲线】\n@text2',
  '要求：',
  '1. 先输出可读的 Markdown 分镜表，逐镜列出镜头编号、场景、景别与运镜、时长、画面提示词、台词或旁白，严格保持角色服装、面貌与环境光影一致。',
  '2. 在回答末尾附带一个标准 JSON 代码块（使用 ```json ... ``` 包裹），便于画布一键展开分镜节点，结构严格为：',
  '```json',
  '{',
  '  "shots": [',
  '    {',
  '      "title": "镜头 1 标题",',
  '      "scene": "场景与时间",',
  '      "prompt": "可直接用于 AI 生图或生视频的详细画面描述提示词",',
  '      "camera": "景别与运镜",',
  '      "duration": "5s",',
  '      "dialogue": "台词或旁白（无则留空字符串）"',
  '    }',
  '  ]',
  '}',
  '```',
].join('\n\n');

const styleSeriesPrompt = [
  '你是当代视觉艺术策展人与提示词导演。结合参考图的美学基因与新的创作主题，设计 4 幅同系列艺术作品的独立生成提示词。',
  '【参考图美学基因】\n@text1',
  '【新创作主题】\n@text2',
  '要求：',
  '1. 严格沿用参考图的笔触质感、媒介材料、色彩体系与光线语言，但用全新的主体构图演绎新主题，避免抄袭原图构图。',
  '2. 4 幅作品在构图景别、主体姿态或时间氛围上形成递进变化，适合作为同一展览系列并置呈现。',
  '3. 只输出 4 段纯中文画面提示词，每段之间用一个空行分隔；不要写编号、小标题、解释或引号，以便下游批量矩阵节点直接拆分并发生成。',
].join('\n\n');

const imageReviewPrompt = [
  '你是电商视觉质检与修图审核负责人。第一张随附图片是商品原图，第二张随附图片是棚拍精修图。只比较这两张图，并对照用户的改图要求逐项验收。',
  '依次核对：商品轮廓与比例、颜色与材质质感、包装文字与商标标识、布景与光线方向、边缘抠合与桌面接触阴影。',
  '用中文 Markdown 输出「审核结论」「逐项检查」「优先修正建议」。结论从「可交人工上架审核」「需返工」「信息不足」中选择。',
  '检查表每行写出检查项、状态（通过／需修正／无法确认）、可见依据；看不清的文字或细节标记为无法确认，禁止猜测。',
  '给出最多三条可直接执行的返工修正建议，并标明需要人工重点复核的包装文字或商标细节。',
].join('\n');

export const BUILTIN_WORKFLOW_TEMPLATES = [
  // ── 电商设计师（4 个） ──────────────────────────────────────────
  {
    id: 'starter_text_to_image',
    name: '电商主图双版出图',
    description: '电商设计师：从商品简报提炼统一视觉方向，并行生成 1:1 店铺主图、9:16 社媒封面和卖点标题文案。',
    nodes: [
      node('brief', 'io', '商品与投放简报', 0, 392, {
        text: [
          '示例商品：雾白陶瓷手冲马克杯。圆柱形杯身、微弧细柄、细腻哑光釉面，配浅橡木杯垫。',
          '投放位置：电商 1:1 活动主图、小红书/抖音 9:16 种草封面及详情页首屏卖点文案。',
          '目标受众：偏爱极简侘寂风家居的都市通勤人群。',
          '核心卖点：温润哑光手感、不烫手防滑杯柄、百搭桌面美学。氛围：晨间柔和窗光，浅米灰台面。',
          '限制：画面只出现一只杯子与杯垫，不生成任何文字、Logo 或水印，预留后期排版安全区。',
        ].join('\n'),
      }),
      node('art-direction', 'ai', '提炼共用视觉方向', 420, 196, {
        ...chatSettings,
        textPreset: 'prompt-engineer',
        systemPrompt: [
          '你是电商商业摄影美术指导。把输入简报转化为适用于方图与竖图的共用中文摄影视觉指令。',
          '用一段约 150 字的描述锁定商品造型、材质肌理、配色、道具克制规则、台面材质与主光方向。保留禁用元素，不编造未提供的参数或品牌。',
          '只输出可直接用于生图的画面描述，不指定画幅比例与文字排版位置。',
        ].join('\n'),
      }),
      node('copywriting', 'ai', '生成卖点与标题文案', 420, 784, {
        ...chatSettings,
        textPreset: 'copywriter',
        systemPrompt: [
          '你是电商资深转化文案策划。根据商品简报输出可直接交给设计师排版使用的中文文案包：',
          '1. 3 组主图短标题（每组主标题 <= 10 字，副标题 <= 16 字）；',
          '2. 3 条核心卖点利益点（对应视觉化表达建议）；',
          '3. 1 段社媒种草封面首句钩子。禁止虚构未经提供的材质认证或销量数据。',
        ].join('\n'),
      }),
      node('square-art', 'ai', '生成店铺 1:1 主图', 840, 0, {
        ...imageSettings,
        ratio: '1:1',
        prompt:
          '电商店铺 1:1 主图。商品居中微偏下，完整露出主体与杯垫，主体占画面约六成，四周预留后期排版安全边距。缩略图下轮廓清晰，商业静物棚拍质感，不添加文字。',
      }),
      node('vertical-art', 'ai', '生成社媒 9:16 封面', 840, 392, {
        ...imageSettings,
        ratio: '9:16',
        prompt:
          '竖屏 9:16 种草封面。商品置于画面中下部，完整露出主体与投影，上方约四分之一留作简洁标题区，底部留出界面遮挡余量。延续同一商业摄影光影，不添加文字。',
      }),
      node('copy-output', 'io', '卖点标题文案', 840, 784),
      node('square-output', 'io', '店铺 1:1 主图', 1260, 0),
      node('vertical-output', 'io', '社媒 9:16 封面', 1260, 392),
    ],
    edges: [
      edge('brief', 'art-direction'),
      edge('brief', 'copywriting'),
      edge('art-direction', 'square-art'),
      edge('art-direction', 'vertical-art'),
      edge('copywriting', 'copy-output'),
      edge('square-art', 'square-output'),
      edge('vertical-art', 'vertical-output'),
    ],
  },
  {
    id: 'starter_image_to_image',
    name: '商品棚拍精修验收',
    description: '电商设计师：上传商品原图一键置入商业棚拍布景，并对照原图逐项质检商品轮廓、材质与标识还原度。',
    nodes: [
      uploadNode('reference', '上传商品原图', 0, 0),
      node('edit-brief', 'io', '棚拍与保留要求', 0, 392, {
        text: [
          '示例布景：极简浅灰微水泥商业摄影台面，左上方柔光箱主光搭配微弱轮廓补光，保留真实自然的桌面接触阴影。',
          '必须保留：商品几何外形、透视视角、比例、真实材质与颜色，以及所有可见包装文字和品牌标识。',
          '交付标准：输出一张适合详情页的高级商业棚拍图，避免过曝、边缘发虚或凭空新增无关道具与文字。',
        ].join('\n'),
      }),
      node('retouch', 'ai', '商业棚拍精修', 420, 560, {
        ...imageSettings,
        imageTaskMode: 'scene-swap',
        sceneSwapMode: 'ecommerce-studio',
        ratio: 'auto',
        prompt:
          '严格锁定原图商品本体与可见包装标识，按上游布景与光影要求完成干净的高级商业棚拍合成，不新增无关文字或道具。',
      }),
      node('review', 'ai', '对照原图质检验收', 840, 168, {
        ...chatSettings,
        textPreset: 'critic',
        systemPrompt: imageReviewPrompt,
        inputOrder: { image: ['reference-to-review', 'retouch-to-review'] },
      }),
      node('edited-image', 'io', '棚拍精修图', 840, 560),
      node('review-report', 'io', '上架验收报告', 1260, 168),
    ],
    edges: [
      edge('reference', 'retouch'),
      edge('edit-brief', 'retouch'),
      edge('reference', 'review'),
      edge('edit-brief', 'review'),
      edge('retouch', 'review'),
      edge('retouch', 'edited-image'),
      edge('review', 'review-report'),
    ],
  },
  {
    id: 'starter_ecom_tryon',
    name: '模特换装与多视角',
    description: '电商设计师：上传模特图与服装单品图生成自然上身效果图，并自动衍生正/侧/背四视角穿搭展示图。',
    nodes: [
      uploadNode('model-photo', '上传模特原图', 0, 0),
      uploadNode('garment-photo', '上传服装单品图', 0, 364),
      node('styling-note', 'io', '穿搭与棚拍要求', 0, 728, {
        text: [
          '穿搭要求：保持模特五官身份、发型、身材比例与自然站姿不变，精准还原服装的面料纹理、剪裁版型、领口袖口细节与自然垂坠褶皱。',
          '拍摄质感：干净中性服装棚拍背景，柔和均匀漫射布光，色彩真实不偏色，适合电商服装详情页展示。',
        ].join('\n'),
      }),
      node('tryon', 'ai', '模特虚拟换装', 420, 364, {
        ...imageSettings,
        imageTaskMode: 'scene-swap',
        sceneSwapMode: 'virtual-tryon',
        ratio: '3:4',
        inputOrder: { image: ['model-photo-to-tryon', 'garment-photo-to-tryon'] },
        prompt: '高保真还原第二张参考图服装的版型、面料与图案细节，自然贴合第一张参考图模特身形与光影。',
      }),
      node('tryon-output', 'io', '模特上身主图', 840, 168),
      node('turnaround', 'ai', '生成四视角穿搭图', 840, 560, {
        ...imageSettings,
        imageTaskMode: 'multi-view',
        multiViewPreset: 'turnaround',
        ratio: '16:9',
        prompt:
          '基于上身效果图输出正面、左前四分之三侧、正侧面与背面四视角全身穿搭设定图，服装版型与模特外貌完全一致。',
      }),
      node('turnaround-output', 'io', '四视角穿搭展示', 1260, 560),
    ],
    edges: [
      edge('model-photo', 'tryon'),
      edge('garment-photo', 'tryon'),
      edge('styling-note', 'tryon'),
      edge('tryon', 'tryon-output'),
      edge('tryon', 'turnaround'),
      edge('turnaround', 'turnaround-output'),
    ],
  },
  {
    id: 'starter_ecom_detail_kit',
    name: '详情页抠图与分层',
    description: '电商设计师：上传一张商品图，并行输出透明底免抠主体、3 层可编辑 RGBA 分层素材与 2x 忠实超清大图。',
    nodes: [
      uploadNode('product-image', '上传商品原图', 0, 364),
      node('cutout', 'ai', '智能透明底抠图', 420, 0, {
        ...imageSettings,
        imageTaskMode: 'remove-bg',
        ratio: 'auto',
        prompt: '精准抠出商品主体，边缘干净锐利，保留半透明材质或细小轮廓，彻底去除背景并输出透明 PNG。',
      }),
      node('decompose', 'ai', '拆分 3 层 RGBA 素材', 420, 364, {
        ...imageSettings,
        imageTaskMode: 'decompose',
        layerCount: 3,
        ratio: 'auto',
        prompt: '拆分为干净补全的背景层、透明商品主体层与前景光效/装饰层，便于详情页与海报二次排版。',
      }),
      node('upscale', 'ai', '2x 忠实高清放大', 420, 728, {
        ...imageSettings,
        imageTaskMode: 'upscale',
        upscaleMode: 'faithful',
        upscaleScale: '2x',
        ratio: 'auto',
        prompt: '忠实保留商品结构、色彩与包装文字清晰度，显著提升材质纹理与边缘锐度，不新增或篡改元素。',
      }),
      node('cutout-output', 'io', '透明底免抠商品图', 840, 0),
      node('layers-output', 'io', '可编辑分层素材', 840, 364),
      node('upscale-output', 'io', '2x 详情页超清大图', 840, 728),
    ],
    edges: [
      edge('product-image', 'cutout'),
      edge('product-image', 'decompose'),
      edge('product-image', 'upscale'),
      edge('cutout', 'cutout-output'),
      edge('decompose', 'layers-output'),
      edge('upscale', 'upscale-output'),
    ],
  },

  // ── 短剧导演（3 个） ────────────────────────────────────────────
  {
    id: 'starter_ai_chat',
    name: '短剧分镜脚本拆解',
    description: '短剧导演：仅需对话模型即可运行。把单集剧情拆成视觉设定与节奏钩子，汇合成可一键展开的标准分镜脚本。',
    nodes: [
      node('story-premise', 'io', '短剧单集剧情梗概', 0, 196, {
        text: [
          '示例剧目：《凌晨三点的拍卖行》（9:16 竖屏都市悬疑短剧 · 第 1 集开场 45 秒）。',
          '主角：沈知微（28 岁，冷峻克制的古董修复师，身穿深炭灰高领针织与驼色长风衣，耳戴一枚缺角银耳钉）。',
          '对手：周砚礼（34 岁，拍卖行少东家，黑色丝绒西装，手腕戴古董金表）。',
          '剧情：暴雨夜闭馆后的拍卖展厅，沈知微举着手电检查明天压轴拍品“青釉莲花碗”，突然发现碗底刻着失踪三年的父亲独有暗记。灯光骤亮，周砚礼鼓掌走来，微笑着说：“沈小姐，你终于认出令尊最后一件作品了——可惜，明天它会以赝品的名义被当众敲碎。”',
          '导演诉求：前 3 秒必须用强视觉悬念留人，结尾停在强冲突反转表情特写，方便接第 2 集。',
        ].join('\n'),
      }),
      node('bible-extract', 'ai', '拆解角色与场景设定', 420, 0, {
        ...chatSettings,
        systemPrompt: [
          '你是短剧美术与服装指导。从剧情梗概中提炼严格可复用的视觉设定表：',
          '1. 角色外貌锚点（年龄感、发型、服装材质颜色、标志性配饰）；',
          '2. 主场景空间特征、天气、主光/辅光色温与阴影基调；',
          '3. 核心叙事道具特写细节。输出简洁 Markdown，禁止添加剧情中未出现的人物。',
        ].join('\n'),
      }),
      node('pacing-notes', 'ai', '设计爽点钩子与节奏', 420, 392, {
        ...chatSettings,
        systemPrompt: [
          '你是爆款竖屏短剧执行导演。围绕 45 秒强留存节奏给出分镜策划：',
          '1. 黄金前 3 秒视觉钩子与声音切入点；',
          '2. 6 个镜头的情绪阶梯（悬疑→发现→骤亮惊变→压迫对峙→台词爆点→结尾卡点）；',
          '3. 景别切换规律（特写/中景/反打/推镜）与精炼台词潜台词。输出简洁 Markdown。',
        ].join('\n'),
      }),
      node('storyboard', 'ai', '汇编标准分镜脚本', 840, 196, {
        ...chatSettings,
        textPreset: 'storyboard',
        systemPrompt: dramaStoryboardPrompt,
        systemPromptRefs: [
          { offset: dramaStoryboardPrompt.indexOf('@text1'), id: 'bible-extract-to-storyboard' },
          { offset: dramaStoryboardPrompt.indexOf('@text2'), id: 'pacing-notes-to-storyboard' },
        ],
      }),
      node('storyboard-output', 'io', '标准分镜脚本', 1260, 196),
    ],
    edges: [
      edge('story-premise', 'bible-extract'),
      edge('story-premise', 'pacing-notes'),
      edge('bible-extract', 'storyboard'),
      edge('pacing-notes', 'storyboard'),
      edge('storyboard', 'storyboard-output'),
    ],
  },
  {
    id: 'starter_drama_character_sheet',
    name: '短剧主角定妆试镜',
    description:
      '短剧导演：从角色小传生成电影级主角定妆照，并行产出角色三视图设定与 2×2 多机位电影试镜图，开机前锁定人物一致性。',
    nodes: [
      node('character-bio', 'io', '角色小传与造型设定', 0, 364, {
        text: [
          '角色名：沈知微（28 岁，现代悬疑短剧女主角，古董陶瓷修复师）。',
          '五官气质：东亚女性，清冷克制、眉眼锋利带一丝倔强，低挽黑色长发，几缕碎发垂在耳侧，左耳戴一枚极简银色小耳环。',
          '服装造型：深炭灰细坑条高领针织衫，外搭剪裁利落的驼色羊绒中长风衣，衣领微立，双手修长干净。',
          '影像基调：电影 35mm 胶片质感，低调青灰与暖琥珀色对比光影，真实皮肤纹理，无过度美颜网红感。',
        ].join('\n'),
      }),
      node('casting-prompt', 'ai', '提炼定妆摄影提示词', 420, 364, {
        ...chatSettings,
        textPreset: 'prompt-engineer',
        systemPrompt: [
          '你是影视选角摄影指导。把角色小传改写为一段约 140 字的电影级定妆照中文提示词。',
          '清晰固定人物五官辨识度、发型、服装版型与颜色、自然棚拍戏剧布光、85mm 电影镜头景深与真实皮肤质感。',
          '使用干净中性暗灰棚拍背景，便于下游稳定生成三视图与多机位试镜。只输出最终提示词。',
        ].join('\n'),
      }),
      node('hero-portrait', 'ai', '生成主角定妆照', 840, 364, {
        ...imageSettings,
        ratio: '3:4',
        prompt: '半身至七分身电影定妆肖像，人物直视或微侧镜头，五官与服装细节清晰，干净电影棚拍布光，无文字水印。',
      }),
      node('hero-output', 'io', '主角核心定妆照', 1260, 0),
      node('three-view', 'ai', '生成角色三视图设定', 1260, 364, {
        ...imageSettings,
        imageTaskMode: 'multi-view',
        multiViewPreset: 'three-view',
        ratio: '16:9',
        prompt:
          '严格保持主角五官、发型、身高比例、风衣与高领针织服装完全一致，纯中性灰棚拍背景，全身正/侧/背正交三视图。',
      }),
      node('camera-sheet', 'ai', '生成 2×2 多机位试镜', 1260, 728, {
        ...imageSettings,
        imageTaskMode: 'multi-view',
        multiViewPreset: 'multi-angle',
        ratio: '16:9',
        prompt:
          '保持同一主角身份、发型与服装不变，在暴雨夜美术馆走廊光影下呈现全景、中景、情绪特写与低机位仰拍四格电影镜头试镜。',
      }),
      node('three-view-output', 'io', '角色三视图设定', 1680, 364),
      node('camera-sheet-output', 'io', '2×2 多机位试镜图', 1680, 728),
    ],
    edges: [
      edge('character-bio', 'casting-prompt'),
      edge('casting-prompt', 'hero-portrait'),
      edge('hero-portrait', 'hero-output'),
      edge('hero-portrait', 'three-view'),
      edge('hero-portrait', 'camera-sheet'),
      edge('three-view', 'three-view-output'),
      edge('camera-sheet', 'camera-sheet-output'),
    ],
  },
  {
    id: 'starter_drama_shot_to_video',
    name: '短剧首尾帧与配音',
    description: '短剧导演：从单镜剧情生成首帧与尾帧关键图，通过首尾帧视频模式合成动态镜头，并同步生成台词配音试听。',
    nodes: [
      node('shot-brief', 'io', '单镜剧情、运镜与台词', 0, 364, {
        text: [
          '镜头设定：9:16 竖屏都市悬疑短剧高潮镜头（5 秒）。',
          '首帧画面：昏暗暴雨夜的博物馆玻璃展柜前，身穿驼色风衣的女修复师沈知微低头手电照向青釉古碗，冷蓝雨光透过落地窗映在她紧锁的眉眼上。',
          '动作与运镜：镜头缓慢向前推进，展厅头顶暖金色射灯骤然亮起，她猛地抬头望向镜头外，眼神从震惊瞬间转为冷冽戒备。',
          '尾帧画面：暖金色顶光笼罩她的脸部与风衣肩线，她抬眼直视前方、下颌微扬、嘴唇紧抿，背景玻璃映出隐约人影。',
          '台词/旁白：这只碗的落款，三年前就该随我父亲一起消失了。',
        ].join('\n'),
      }),
      node('frame-director', 'ai', '拆解首尾帧与运镜方案', 420, 168, {
        ...chatSettings,
        systemPrompt: [
          '你是短剧摄影与动效导演。把单镜需求整理为严格统一人物与环境的执行方案，包含三段简明内容：',
          '【首帧画面】固定人物外貌、驼色风衣、展柜道具与冷蓝暗调布光；',
          '【尾帧画面】保持完全相同的人物与场景机位，仅推进到灯光骤亮后的抬头戒备神情；',
          '【运镜与动作】描述 5 秒内的推镜速度、光线切换与微表情过渡。语言精炼直接。',
        ].join('\n'),
      }),
      node('dialogue-polish', 'ai', '提取纯净配音台词', 420, 728, {
        ...chatSettings,
        systemPrompt:
          '从上游单镜说明中仅提取需要语音合成的中文台词或旁白正文。只输出可直接朗读的一段纯文本，不要带角色名、括号、引号或情绪说明。',
      }),
      node('start-frame', 'ai', '生成镜头首帧', 840, 0, {
        ...imageSettings,
        ratio: '9:16',
        prompt: '严格依据上游方案中的【首帧画面】生成 9:16 竖屏电影静帧，质感真实克制，不出现字幕或水印。',
      }),
      node('voiceover', 'ai', '合成台词配音试听', 840, 728, {
        ...audioSettings,
      }),
      node('end-frame', 'ai', '生成连贯尾帧', 1260, 336, {
        ...imageSettings,
        ratio: '9:16',
        prompt:
          '以参考图为首帧基准，严格锁定同一人物五官、发型、驼色风衣与展柜环境，按上游【尾帧画面】推进至灯光亮起、抬头直视前方的情绪定格，不出现字幕。',
      }),
      node('audio-output', 'io', '台词配音音频', 1260, 728),
      node('video-shot', 'ai', '首尾帧生成动态镜头', 1680, 168, {
        ...videoSettings,
        firstLastFrame: true,
        inputOrder: { image: ['start-frame-to-video-shot', 'end-frame-to-video-shot'] },
        prompt: '依据上游【运镜与动作】，保持人物身份与环境连续稳定，从首帧丝滑推进并切换光影至尾帧情绪定格。',
      }),
      node('video-output', 'io', '动态镜头成片', 2100, 168),
    ],
    edges: [
      edge('shot-brief', 'frame-director'),
      edge('shot-brief', 'dialogue-polish'),
      edge('frame-director', 'start-frame'),
      edge('frame-director', 'end-frame'),
      edge('start-frame', 'end-frame'),
      edge('frame-director', 'video-shot'),
      edge('start-frame', 'video-shot'),
      edge('end-frame', 'video-shot'),
      edge('video-shot', 'video-output'),
      edge('dialogue-polish', 'voiceover'),
      edge('voiceover', 'audio-output'),
    ],
  },

  // ── 艺术家（3 个） ──────────────────────────────────────────────
  {
    id: 'starter_artist_style_transfer',
    name: '风格反推系列创作',
    description:
      '艺术家：上传一张风格参考图反推笔触、材质与色彩基因，结合新创作主题通过批量矩阵一次并发生成 4 幅同系列作品。',
    nodes: [
      uploadNode('style-ref', '上传风格参考图', 0, 0),
      node('new-theme', 'io', '新系列创作主题', 0, 392, {
        text: [
          '系列主题：《潮汐图书馆》（4 幅当代艺术插画系列）。',
          '构想方向：被海水缓缓淹没的古老圆形阅览室、漂浮在雾气中的纸页灯塔、栖息在书架顶端的白鹭与退潮后的贝壳长廊。',
          '创作要求：保留参考图独特的媒介肌理与配色情绪，每幅有独立焦点与空间层次，无文字水印。',
        ].join('\n'),
      }),
      node('style-dna', 'ai', '反推美学基因', 420, 0, {
        ...chatSettings,
        textPreset: 'reverse-prompt',
        systemPrompt: [
          '你是视觉艺术风格解析专家。深度剖析输入参考图的美学基因，拆解：',
          '1. 媒介与笔触特征（如厚涂油画、坦培拉、版画套色、水彩晕染、胶片颗粒等）；',
          '2. 色彩系统（主色、互补点缀、明度与饱和度区间）；',
          '3. 光影结构、留白节奏与材质肌理。',
          '只提炼可迁移的“风格与工艺语言”，剥离原图具体人物或物体，输出清晰中文要点。',
        ].join('\n'),
      }),
      node('series-prompts', 'ai', '扩写 4 幅系列提示词', 840, 196, {
        ...chatSettings,
        systemPrompt: styleSeriesPrompt,
        systemPromptRefs: [
          { offset: styleSeriesPrompt.indexOf('@text1'), id: 'style-dna-to-series-prompts' },
          { offset: styleSeriesPrompt.indexOf('@text2'), id: 'new-theme-to-series-prompts/text' },
        ],
      }),
      node('batch-art', 'ai', '批量矩阵并发出图', 1260, 196, {
        ...imageSettings,
        ratio: '3:4',
        batchMode: true,
        batchSeparator: 'blank-line',
        prompt: '',
      }),
      node('series-output', 'io', '艺术系列作品集', 1680, 196),
    ],
    edges: [
      edge('style-ref', 'style-dna'),
      edge('style-dna', 'series-prompts'),
      edge('new-theme', 'series-prompts'),
      edge('series-prompts', 'batch-art'),
      edge('batch-art', 'series-output'),
    ],
  },
  {
    id: 'starter_artist_relight_study',
    name: '电影布光情绪探索',
    description:
      '艺术家：上传一张原画、素模或摄影底图，同构图并行探索伦勃朗戏剧光、黄金时刻逆光与双色赛博霓虹三种光影情绪方案。',
    nodes: [
      uploadNode('artwork', '上传原画或摄影底图', 0, 364),
      node('relight-rembrandt', 'ai', '伦勃朗戏剧光方案', 420, 0, {
        ...imageSettings,
        imageTaskMode: 'relight',
        relightConfig: { preset: 'rembrandt', azimuth: 315, elevation: 40, colorTemp: 4200, intensity: 75 },
        ratio: 'auto',
        prompt: '保持原画构图、主体形态与笔触结构不变，重塑古典戏剧明暗对比与深邃阴影层次。',
      }),
      node('relight-golden', 'ai', '黄金时刻暖逆光方案', 420, 364, {
        ...imageSettings,
        imageTaskMode: 'relight',
        relightConfig: { preset: 'golden-hour', azimuth: 210, elevation: 15, colorTemp: 3200, intensity: 70 },
        ratio: 'auto',
        prompt: '保持原画构图与主体结构不变，加入低角度琥珀金落日斜射光、温暖轮廓晕光与拉长投影。',
      }),
      node('relight-neon', 'ai', '双色霓虹夜色方案', 420, 728, {
        ...imageSettings,
        imageTaskMode: 'relight',
        relightConfig: { preset: 'neon-dual', azimuth: 120, elevation: 20, colorTemp: 7500, intensity: 85 },
        ratio: 'auto',
        prompt: '保持原画构图与主体结构不变，重塑青蓝与洋红双侧逆向霓虹补光与高对比冷暖反光氛围。',
      }),
      node('rembrandt-output', 'io', '伦勃朗光情绪板', 840, 0),
      node('golden-output', 'io', '黄金时刻情绪板', 840, 364),
      node('neon-output', 'io', '双色霓虹情绪板', 840, 728),
    ],
    edges: [
      edge('artwork', 'relight-rembrandt'),
      edge('artwork', 'relight-golden'),
      edge('artwork', 'relight-neon'),
      edge('relight-rembrandt', 'rembrandt-output'),
      edge('relight-golden', 'golden-output'),
      edge('relight-neon', 'neon-output'),
    ],
  },
  {
    id: 'starter_artist_concept_upscale',
    name: '概念原画精修评图',
    description: '艺术家：从世界观构思生成 16:9 概念原画初稿，并行完成 2x 创意细节放大与美术指导构图/光影评图迭代。',
    nodes: [
      node('concept-note', 'io', '世界观与画面构思', 0, 364, {
        text: [
          '概念主题：云海崖壁上的古老天文铜仪寺庙（东方科幻 × 巨物建筑美学）。',
          '构图与尺度：远景广角仰拍，前景悬索石阶上站着一名披风旅人作为比例参照，中景是风化青岩与巨大锈蚀黄铜浑天仪环，背景云海翻涌、日光刺破云层。',
          '艺术气质：厚重绘画笔触结合真实大气透视与体积光，克制的青灰、赭石与暗金配色，拒绝塑料感与过度饱和。',
        ].join('\n'),
      }),
      node('prompt-craft', 'ai', '深化概念原画提示词', 420, 168, {
        ...chatSettings,
        textPreset: 'prompt-engineer',
        systemPrompt: [
          '你是电影级概念美术主美。把创作者的世界观构思深化为一段约 160 字的 16:9 概念场景原画提示词。',
          '强化前景/中景/远景三层空间纵深、巨物尺度对比、建筑材质风化细节、空气透视体积光与绘画笔触质感。只输出最终可用提示词。',
        ].join('\n'),
      }),
      node('concept-render', 'ai', '生成 16:9 概念初稿', 840, 168, {
        ...imageSettings,
        ratio: '16:9',
        prompt: '16:9 电影概念艺术场景原画，宏大尺度感与克制高级色彩，层次分明，无任何文字或水印。',
      }),
      node('concept-output', 'io', '概念原画初稿', 1260, 0),
      node('creative-upscale', 'ai', '2x 创意细节精修放大', 1260, 364, {
        ...imageSettings,
        imageTaskMode: 'upscale',
        upscaleMode: 'creative',
        upscaleScale: '2x',
        ratio: 'auto',
        prompt: '保持原画构图、巨物比例与整体氛围不变，丰富岩石肌理、黄铜锈蚀微细节、云雾层次与绘画笔触表现力。',
      }),
      node('art-critique', 'ai', '主美评图与迭代建议', 1260, 728, {
        ...chatSettings,
        textPreset: 'critic',
        systemPrompt: [
          '你是资深概念美术总监。结合原始构思与生成的概念原画初稿进行专业评审：',
          '1. 总分（/10）与一句话核心判断；',
          '2. 分项点评：构图引导与视觉焦点、尺度比例感、光影层次与空气透视、色彩克制度；',
          '3. 3 条可立即落地的修改方向；',
          '4. 修订版概念原画提示词（可直接复制回画布进行下一轮迭代）。',
        ].join('\n'),
      }),
      node('upscale-output', 'io', '2x 精修概念成图', 1680, 364),
      node('critique-output', 'io', '美术评审与修订提示词', 1680, 728),
    ],
    edges: [
      edge('concept-note', 'prompt-craft'),
      edge('prompt-craft', 'concept-render'),
      edge('concept-render', 'concept-output'),
      edge('concept-render', 'creative-upscale'),
      edge('concept-render', 'art-critique'),
      edge('concept-note', 'art-critique'),
      edge('creative-upscale', 'upscale-output'),
      edge('art-critique', 'critique-output'),
    ],
  },
].map((template, index, templates) => ({
  ...template,
  version: CURRENT_WORKFLOW_SCHEMA_VERSION,
  createdAt: TEMPLATE_TIMESTAMP,
  updatedAt: TEMPLATE_TIMESTAMP + templates.length - index,
  settings: {},
  metadata: { builtinTemplate: true },
}));
