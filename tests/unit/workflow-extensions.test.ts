import { beforeEach, describe, expect, it } from 'vitest';
import { formatRelightSummary, normalizeRelightConfig } from '@/domains/workflow/components/RelightControlWidget';
import {
  collectNodeMedia,
  deriveLinkedAiNode,
  deriveMergedAiNode,
  expandVariationsToCanvas,
  mergeTextNodesToIoNode,
  parseStoryboardShots,
  splitTextItems,
} from '@/domains/workflow/lib/nodeExtensionActions';
import { useWorkflowStore } from '@/domains/workflow/lib/store';

describe('parseStoryboardShots', () => {
  it('parses fenced JSON storyboard blocks embedded in Markdown', () => {
    const raw = [
      '以下是完整的广告分镜方案：',
      '',
      '### 镜头 1：雨夜霓虹街角',
      '镜头说明文字...',
      '',
      '```json',
      JSON.stringify(
        {
          shots: [
            {
              title: '霓虹雨夜开场',
              scene: '赛博东京街头 · 深夜暴雨',
              prompt: '雨夜霓虹反射在湿润柏油路上的广角电影镜头，蓝橙冷暖对比光影',
              camera: '低角度广角缓推',
              duration: '4s',
              dialogue: '雨从未停过。',
            },
            {
              title: '主角回眸特写',
              scene: '天桥阴影下',
              prompt: '身穿机能风衣的少女侧脸特写，霓虹光斑映在眼眸，浅景深胶片质感',
              camera: '中近景跟拍',
              duration: '3s',
              dialogue: '',
            },
          ],
        },
        null,
        2,
      ),
      '```',
    ].join('\n');

    const shots = parseStoryboardShots(raw);
    expect(shots).toHaveLength(2);
    expect(shots[0]).toEqual({
      title: '霓虹雨夜开场',
      scene: '赛博东京街头 · 深夜暴雨',
      prompt: '雨夜霓虹反射在湿润柏油路上的广角电影镜头，蓝橙冷暖对比光影',
      camera: '低角度广角缓推',
      duration: '4s',
      dialogue: '雨从未停过。',
    });
    expect(shots[1].title).toBe('主角回眸特写');
    expect(shots[1].dialogue).toBeUndefined();
  });

  it('parses bare JSON storyboard payload', () => {
    const raw = JSON.stringify({
      shots: [
        { title: '晨光咖啡馆', scene: '临街落地窗', prompt: '清晨金光洒在手冲咖啡壶上的微距特写', duration: '5s' },
        { title: '蒸汽升腾', scene: '木质吧台', prompt: '热气在逆光中缓缓升腾，暖色调胶片风格', camera: '升格慢镜头' },
      ],
    });

    const shots = parseStoryboardShots(raw);
    expect(shots).toHaveLength(2);
    expect(shots[0].scene).toBe('临街落地窗');
    expect(shots[1].camera).toBe('升格慢镜头');
  });

  it('parses Markdown headings for 镜头 / 分镜 / Shot formats', () => {
    const md = [
      '### 镜头 1：雪山日出',
      '- 场景：海拔五千米雪峰',
      '- 运镜：航拍拉远',
      '- 时长：5s',
      '- 画面提示词：日照金山的壮丽雪峰航拍全景，云海翻涌，电影级冷暖光影',
      '',
      '### 分镜 2：登山者剪影',
      '- 场景：山脊线',
      '- 提示词：逆光下孤身登山者在雪脊行走的剪影，长焦压缩感',
      '- 台词：每一步都算数。',
      '',
      '### Shot 3: Summit Flag',
      '- Scene: Peak summit at dawn',
      '- Prompt: Close-up of weathered prayer flags fluttering against golden sky',
      '- Camera: Handheld close-up',
    ].join('\n');

    const shots = parseStoryboardShots(md);
    expect(shots).toHaveLength(3);
    expect(shots[0].title).toBe('雪山日出');
    expect(shots[0].camera).toBe('航拍拉远');
    expect(shots[0].duration).toBe('5s');
    expect(shots[0].prompt).toContain('日照金山');
    expect(shots[1].dialogue).toBe('每一步都算数。');
    expect(shots[2].title).toBe('Summit Flag');
    expect(shots[2].scene).toBe('Peak summit at dawn');
  });

  it('returns empty array for empty or non-storyboard prose', () => {
    expect(parseStoryboardShots('')).toEqual([]);
    expect(parseStoryboardShots('今天天气不错，适合出门散步。')).toEqual([]);
  });
});

describe('splitTextItems', () => {
  it('splits lines and removes list bullets', () => {
    const text = '- 赛博朋克都市\n* 蒸汽朋克飞艇\n• 未来极简白昼';
    expect(splitTextItems(text, 'lines')).toEqual(['赛博朋克都市', '蒸汽朋克飞艇', '未来极简白昼']);
  });

  it('splits paragraphs by blank lines', () => {
    const text = '第一段画面描述。\n延续第一段。\n\n第二段镜头转场。\n\n第三段收尾定格。';
    expect(splitTextItems(text, 'paragraphs')).toEqual([
      '第一段画面描述。\n延续第一段。',
      '第二段镜头转场。',
      '第三段收尾定格。',
    ]);
  });

  it('splits numbered lists cleanly', () => {
    const text = '1. 晨雾中的竹林\n2. 溪水边的石桥\n3. 山顶古寺钟楼';
    expect(splitTextItems(text, 'numbered')).toEqual(['晨雾中的竹林', '溪水边的石桥', '山顶古寺钟楼']);
  });

  it('splits JSON arrays and fenced JSON blocks', () => {
    const fenced = '```json\n["提示词 A", "提示词 B", "提示词 C"]\n```';
    expect(splitTextItems(fenced, 'json')).toEqual(['提示词 A', '提示词 B', '提示词 C']);

    const wrapped = JSON.stringify({ items: [{ prompt: '构图一' }, { prompt: '构图二' }] });
    expect(splitTextItems(wrapped, 'json')).toEqual(['构图一', '构图二']);
  });

  it('auto-detects JSON, numbered lists, paragraphs, and lines in priority order', () => {
    expect(splitTextItems('["红", "绿", "蓝"]', 'auto')).toEqual(['红', '绿', '蓝']);
    expect(splitTextItems('1. 方案甲\n2. 方案乙', 'auto')).toEqual(['方案甲', '方案乙']);
    expect(splitTextItems('段落一\n\n段落二', 'auto')).toEqual(['段落一', '段落二']);
    expect(splitTextItems('单行一\n单行二', 'auto')).toEqual(['单行一', '单行二']);
  });
});

describe('collectNodeMedia', () => {
  it('collects text and image files from an IO node', () => {
    const ioNode = {
      id: 'io_1',
      type: 'io',
      data: {
        text: '一段角色设定描述',
        content: ['/api/files/hero.png', '/api/files/bg.webp'],
        _fileIds: [101, 102],
        _fileKinds: ['image', 'image'],
        _fileNames: ['hero.png', 'bg.webp'],
      },
    };

    const summary = collectNodeMedia(ioNode, {});
    expect(summary.texts).toEqual(['一段角色设定描述']);
    expect(summary.images).toEqual(['/api/files/hero.png', '/api/files/bg.webp']);
    expect(summary.isDecomposedLayers).toBe(false);
  });

  it('collects decomposed RGBA layers and labels from an AI image node output', () => {
    const aiNode = {
      id: 'ai_decompose',
      type: 'ai',
      data: {
        mode: 'image',
        imageTaskMode: 'decompose',
      },
    };
    const nodeOutputs = {
      ai_decompose: {
        result: ['/api/outputs/layer1.png', '/api/outputs/layer2.png', '/api/outputs/layer3.png'],
        meta: {
          imageTaskMode: 'decompose',
          layerLabels: ['背景层', '主体层', '前景元素层'],
        },
      },
    };

    const summary = collectNodeMedia(aiNode, nodeOutputs);
    expect(summary.images).toHaveLength(3);
    expect(summary.texts).toEqual([]);
    expect(summary.layerLabels).toEqual(['背景层', '主体层', '前景元素层']);
    expect(summary.isDecomposedLayers).toBe(true);
  });

  it('collects response text from an AI chat node output', () => {
    const aiChat = {
      id: 'ai_chat',
      type: 'ai',
      data: { mode: 'chat' },
    };
    const summary = collectNodeMedia(aiChat, {
      ai_chat: { result: '优化后的电影感提示词文本' },
    });

    expect(summary.texts).toEqual(['优化后的电影感提示词文本']);
    expect(summary.images).toEqual([]);
    expect(summary.isDecomposedLayers).toBe(false);
  });

  it('collects audios and videos from IO files, filePath, and AI nodeOutputs', () => {
    const ioMedia = {
      id: 'io_av',
      type: 'io',
      data: {
        content: ['/api/files/podcast.mp3', '/api/files/trailer.mp4'],
        _fileIds: [201, 202],
        _fileKinds: ['audio', 'video'],
        _fileNames: ['podcast.mp3', 'trailer.mp4'],
        filePath: '/api/files/voiceover.wav',
        files: [{ url: '/api/files/clip.webm', kind: 'video' }],
      },
    };
    const ioSummary = collectNodeMedia(ioMedia, {});
    expect(ioSummary.audios).toEqual(['/api/files/podcast.mp3', '/api/files/voiceover.wav']);
    expect(ioSummary.videos).toEqual(['/api/files/trailer.mp4', '/api/files/clip.webm']);

    const aiAudio = { id: 'ai_aud', type: 'ai', data: { mode: 'audio' } };
    const aiVideo = { id: 'ai_vid', type: 'ai', data: { mode: 'video' } };
    const outputs = {
      ai_aud: { result: '/api/outputs/tts.mp3' },
      ai_vid: { result: '/api/outputs/shot.mp4' },
    };
    expect(collectNodeMedia(aiAudio, outputs).audios).toEqual(['/api/outputs/tts.mp3']);
    expect(collectNodeMedia(aiVideo, outputs).videos).toEqual(['/api/outputs/shot.mp4']);
  });

  it('returns empty summary for unsupported or null nodes', () => {
    expect(collectNodeMedia(null, {})).toEqual({
      images: [],
      texts: [],
      audios: [],
      videos: [],
      layerLabels: [],
      isDecomposedLayers: false,
    });
    expect(collectNodeMedia({ id: 'grp_1', type: 'group', data: {} }, {})).toEqual({
      images: [],
      texts: [],
      audios: [],
      videos: [],
      layerLabels: [],
      isDecomposedLayers: false,
    });
  });
});

describe('deriveLinkedAiNode advanced image tasks & multi-source wiring', () => {
  beforeEach(() => {
    useWorkflowStore.setState({
      nodes: [
        {
          id: 'src_img_1',
          type: 'io',
          position: { x: 100, y: 100 },
          data: {
            label: '人物图',
            content: ['/api/files/person.png'],
            _fileIds: [1],
            _fileKinds: ['image'],
            _fileNames: ['person.png'],
          },
          selected: true,
        },
        {
          id: 'src_img_2',
          type: 'io',
          position: { x: 100, y: 420 },
          data: {
            label: '服装图',
            content: ['/api/files/outfit.png'],
            _fileIds: [2],
            _fileKinds: ['image'],
            _fileNames: ['outfit.png'],
          },
          selected: true,
        },
      ],
      edges: [],
      selectedNodeId: 'src_img_1',
      availableModels: {
        all: [
          { value: 'cfg::gpt-5', label: 'GPT-5', modelId: 'gpt-5' },
          { value: 'cfg::gpt-image-2', label: 'GPT Image 2', modelId: 'gpt-image-2' },
        ],
        chat: [{ value: 'cfg::gpt-5', label: 'GPT-5', modelId: 'gpt-5' }],
        image: [{ value: 'cfg::gpt-image-2', label: 'GPT Image 2', modelId: 'gpt-image-2' }],
        audio: [],
        video: [],
        midjourney: [],
      },
      projectModels: [],
    });
  });

  it('derives a multi-view AI node with multiViewPreset', () => {
    const newId = deriveLinkedAiNode('src_img_1', {
      label: '生成三视图',
      mode: 'image',
      imageTaskMode: 'multi-view',
      multiViewPreset: 'three-view',
      autoRun: false,
    });

    expect(newId).toBeTruthy();
    const state = useWorkflowStore.getState();
    const created = state.nodes.find((node) => node.id === newId);
    expect(created?.type).toBe('ai');
    expect(created?.data).toMatchObject({
      label: '生成三视图',
      mode: 'image',
      imageTaskMode: 'multi-view',
      multiViewPreset: 'three-view',
    });
    expect(state.edges).toHaveLength(1);
    expect(state.edges[0]).toMatchObject({
      source: 'src_img_1',
      sourceHandle: 'result',
      target: newId,
      targetHandle: 'input',
    });
  });

  it('derives a relight AI node with cloned relightConfig', () => {
    const inputConfig = { azimuth: 45, elevation: 45, colorTemp: 3200, intensity: 75, preset: 'golden-hour' };
    const newId = deriveLinkedAiNode('src_img_1', {
      label: 'AI 重打光',
      mode: 'image',
      imageTaskMode: 'relight',
      relightConfig: inputConfig,
      autoRun: false,
    });

    expect(newId).toBeTruthy();
    const created = useWorkflowStore.getState().nodes.find((node) => node.id === newId);
    expect(created?.data?.imageTaskMode).toBe('relight');
    expect(created?.data?.relightConfig).toEqual(inputConfig);
    expect(created?.data?.relightConfig).not.toBe(inputConfig);
  });

  it('wires both primary and extraSourceNodeIds into input for scene-swap virtual-tryon', () => {
    const newId = deriveLinkedAiNode('src_img_1', {
      label: '虚拟换装',
      mode: 'image',
      imageTaskMode: 'scene-swap',
      sceneSwapMode: 'virtual-tryon',
      extraSourceNodeIds: ['src_img_1', 'src_img_2', 'src_img_2', 'non_existent'],
      autoRun: false,
    });

    expect(newId).toBeTruthy();
    const state = useWorkflowStore.getState();
    const created = state.nodes.find((node) => node.id === newId);
    expect(created?.data).toMatchObject({
      label: '虚拟换装',
      imageTaskMode: 'scene-swap',
      sceneSwapMode: 'virtual-tryon',
    });

    const incoming = state.edges.filter((edge) => edge.target === newId && edge.targetHandle === 'input');
    expect(incoming).toHaveLength(2);
    expect(incoming.map((edge) => edge.source)).toEqual(['src_img_1', 'src_img_2']);
  });

  it('supports face-edit in both expression and dual-image face-swap modes', () => {
    const exprId = deriveLinkedAiNode('src_img_1', {
      label: '表情微调',
      mode: 'image',
      imageTaskMode: 'face-edit',
      faceEditMode: 'expression',
      expressionPreset: 'smile',
      autoRun: false,
    });
    const swapId = deriveLinkedAiNode('src_img_1', {
      label: '人物换脸',
      mode: 'image',
      imageTaskMode: 'face-edit',
      faceEditMode: 'face-swap',
      extraSourceNodeIds: ['src_img_2'],
      autoRun: false,
    });

    const state = useWorkflowStore.getState();
    const exprNode = state.nodes.find((node) => node.id === exprId);
    const swapNode = state.nodes.find((node) => node.id === swapId);

    expect(exprNode?.data).toMatchObject({
      imageTaskMode: 'face-edit',
      faceEditMode: 'expression',
      expressionPreset: 'smile',
    });
    expect(swapNode?.data).toMatchObject({
      imageTaskMode: 'face-edit',
      faceEditMode: 'face-swap',
    });
    const swapIncoming = state.edges.filter((edge) => edge.target === swapId && edge.targetHandle === 'input');
    expect(swapIncoming).toHaveLength(2);
    expect(swapIncoming.map((edge) => edge.source)).toEqual(['src_img_1', 'src_img_2']);
  });

  it('forwards batchMode, batchSeparator, and critic textPreset on deriveLinkedAiNode', () => {
    const batchId = deriveLinkedAiNode('src_img_1', {
      label: '批量生图',
      mode: 'image',
      batchMode: true,
      batchSeparator: 'line',
      autoRun: false,
    });
    const criticId = deriveLinkedAiNode('src_img_1', {
      label: 'AI 审片评审',
      mode: 'chat',
      textPreset: 'critic',
      autoRun: false,
    });

    const state = useWorkflowStore.getState();
    const batchNode = state.nodes.find((node) => node.id === batchId);
    const criticNode = state.nodes.find((node) => node.id === criticId);

    expect(batchNode?.data).toMatchObject({
      label: '批量生图',
      mode: 'image',
      batchMode: true,
      batchSeparator: 'line',
    });
    expect(criticNode?.data).toMatchObject({
      label: 'AI 审片评审',
      mode: 'chat',
      textPreset: 'critic',
    });
  });
});

describe('expandVariationsToCanvas, mergeTextNodesToIoNode, and deriveMergedAiNode', () => {
  beforeEach(() => {
    useWorkflowStore.setState({
      nodes: [
        {
          id: 'txt_bottom',
          type: 'io',
          position: { x: 120, y: 420 },
          data: { label: '尾声文本', text: '雨停后霓虹渐暗' },
          selected: true,
        },
        {
          id: 'txt_top',
          type: 'io',
          position: { x: 100, y: 80 },
          data: { label: '开场文本', text: '深夜暴雨倾盆而下' },
          selected: true,
        },
        {
          id: 'ai_mid',
          type: 'ai',
          position: { x: 110, y: 240 },
          data: { label: '中段台词', mode: 'chat' },
          selected: true,
        },
      ],
      edges: [],
      nodeOutputs: {
        ai_mid: { result: '主角穿过天桥阴影' },
      },
      selectedNodeId: 'txt_top',
      availableModels: {
        all: [
          { value: 'cfg::gpt-5', label: 'GPT-5', modelId: 'gpt-5' },
          { value: 'cfg::gpt-image-2', label: 'GPT Image 2', modelId: 'gpt-image-2' },
        ],
        chat: [{ value: 'cfg::gpt-5', label: 'GPT-5', modelId: 'gpt-5' }],
        image: [{ value: 'cfg::gpt-image-2', label: 'GPT Image 2', modelId: 'gpt-image-2' }],
        audio: [],
        video: [],
        midjourney: [],
      },
      projectModels: [],
    });
  });

  it('expands prompt variations into N standalone editable IO text nodes with no incoming edges', () => {
    const createdIds = expandVariationsToCanvas('txt_top', [
      { title: '低角度广角', prompt: '低角度广角仰拍暴雨霓虹街道' },
      { title: '', prompt: '暖金黄昏逆光下的湿润街角' },
      { title: '微距特写', prompt: '雨滴在霓虹灯牌表面滑落的微距镜头' },
    ]);

    expect(createdIds).toHaveLength(3);
    const state = useWorkflowStore.getState();
    const createdNodes = createdIds.map((id) => state.nodes.find((node) => node.id === id));

    expect(createdNodes.map((node) => node?.type)).toEqual(['io', 'io', 'io']);
    expect(createdNodes.map((node) => node?.data?.label)).toEqual(['低角度广角', '裂变 2', '微距特写']);
    expect(createdNodes.map((node) => node?.data?.text)).toEqual([
      '低角度广角仰拍暴雨霓虹街道',
      '暖金黄昏逆光下的湿润街角',
      '雨滴在霓虹灯牌表面滑落的微距镜头',
    ]);
    // Stacked vertically to the right with no incoming edges
    const yPositions = createdNodes.map((node) => node?.position.y ?? -1);
    expect(yPositions[0]).toBeLessThan(yPositions[1]);
    expect(yPositions[1]).toBeLessThan(yPositions[2]);
    expect(state.edges.filter((edge) => createdIds.includes(edge.target))).toHaveLength(0);
  });

  it('merges selected text nodes top-to-bottom into a standalone IO node', () => {
    const mergedId = mergeTextNodesToIoNode(['txt_bottom', 'ai_mid', 'txt_top']);
    expect(mergedId).toBeTruthy();

    const state = useWorkflowStore.getState();
    const mergedNode = state.nodes.find((node) => node.id === mergedId);
    expect(mergedNode?.type).toBe('io');
    expect(mergedNode?.data?.label).toBe('合并文本');
    expect(mergedNode?.data?.text).toBe('深夜暴雨倾盆而下\n\n主角穿过天桥阴影\n\n雨停后霓虹渐暗');
    expect(mergedNode?.position.x).toBeGreaterThan(120);
    expect(state.edges.filter((edge) => edge.target === mergedId)).toHaveLength(0);
  });

  it('binds every selected text source in the new AI system prompt', () => {
    const mergedAiId = deriveMergedAiNode(['txt_bottom', 'ai_mid', 'txt_top'], {
      mode: 'chat',
      label: '多文本模板融合',
    });
    expect(mergedAiId).toBeTruthy();

    const state = useWorkflowStore.getState();
    const aiNode = state.nodes.find((node) => node.id === mergedAiId);
    expect(aiNode?.type).toBe('ai');
    expect(aiNode?.data).toMatchObject({
      mode: 'chat',
      label: '多文本模板融合',
      systemPrompt: '@text1\n@text2\n@text3',
      model: 'cfg::gpt-5',
    });

    const incoming = state.edges.filter((edge) => edge.target === mergedAiId && edge.targetHandle === 'input');
    expect(incoming).toHaveLength(3);
    expect(aiNode?.data.systemPromptRefs).toEqual([
      { offset: 0, id: `${incoming[0].id}/text`, length: 6 },
      { offset: 7, id: incoming[1].id, length: 6 },
      { offset: 14, id: `${incoming[2].id}/text`, length: 6 },
    ]);
    expect(incoming.map((edge) => edge.source)).toEqual(['txt_top', 'ai_mid', 'txt_bottom']);
    expect(incoming.every((edge) => edge.sourceHandle === 'result')).toBe(true);
  });
});

describe('RelightControlWidget helpers', () => {
  it('clamps out-of-range relight values and formats human-readable Chinese summary', () => {
    const normalized = normalizeRelightConfig({
      azimuth: -45,
      elevation: 120,
      colorTemp: 1500,
      intensity: 140,
    });
    expect(normalized).toEqual({
      azimuth: 315,
      elevation: 85,
      colorTemp: 2500,
      intensity: 100,
    });

    expect(
      formatRelightSummary({
        azimuth: 45,
        elevation: 45,
        colorTemp: 3200,
        intensity: 75,
      }),
    ).toBe('右前上方 45° · 3200K 暖光 · 强度 75%');
  });
});
