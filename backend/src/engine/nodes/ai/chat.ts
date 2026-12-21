import { runChatCompletion } from '../../../platform/ai/chat-service.ts';
import { findProjectModel } from '../../../platform/ai/project-models.ts';
import { formatWebSearchContext, type WebSearchResult, webSearchClient } from '../../../platform/web/web-search.ts';
import type { resolveRuntimeApiConfig } from '../../helpers/apiConfig.ts';
import { cleanModelText } from '../cleanModelText.ts';
import type { ProgressCallback, RuntimeApiConfig } from '../types.ts';
import { recordGenerationResult } from './generation-record.ts';
import { buildChatContent, type ChatContentPart, parseChatResult } from './helpers.ts';

export const DEFAULT_CHAT_SYSTEM_PROMPT = '你是一个有帮助的 AI 助手。';

export type TextPresetId = 'chat' | 'prompt-engineer' | 'storyboard' | 'copywriter' | 'reverse-prompt' | 'critic';

export const TEXT_PRESET_PROMPTS: Record<TextPresetId, string> = {
  chat: DEFAULT_CHAT_SYSTEM_PROMPT,
  'prompt-engineer':
    '你是一位资深的多模态 AI 提示词工程师。请将用户的简短想法或草稿转化为结构清晰、细节丰富、可直接用于 AI 图像/视频/文本生成的专业提示词，补充主体特征、场景构图、光影色彩、运镜动作与艺术风格，直接输出最终可用提示词。',
  storyboard: [
    '你是一位专业的影视分镜导演与脚本编剧。请根据用户的创意或故事大纲，创作一套可直接投入 AI 生图与生视频制作的结构化分镜脚本。',
    '请按以下两部分清晰输出：',
    '1. 先使用可读的 Markdown 分镜表或分镜列表，逐条说明每个镜头的标题、场景、景别与运镜、时长、画面提示词以及台词/旁白。',
    '2. 在回答末尾附带一个标准 JSON 代码块（使用 ```json ... ``` 包裹），用于画布一键展开分镜节点，结构严格为：',
    '```json',
    '{',
    '  "shots": [',
    '    {',
    '      "title": "镜头 1 标题",',
    '      "scene": "场景与时间",',
    '      "prompt": "可直接用于 AI 生图/生视频的详细画面描述提示词",',
    '      "camera": "景别与运镜（如：特写慢推）",',
    '      "duration": "5s",',
    '      "dialogue": "台词或旁白（无则留空字符串）"',
    '    }',
    '  ]',
    '}',
    '```',
  ].join('\n'),
  copywriter:
    '你是一位资深的品牌与新媒体文案策划专家。请结合用户的产品信息或主题，提炼核心卖点与情绪钩子，创作结构清晰、节奏紧凑、具有传播力和转化力的优质中文文案，并按需提供标题建议与正文字段。',
  'reverse-prompt':
    '你是一位专业的视觉反推与画面解析专家。请仔细分析用户提供的参考图片或画面描述，精准拆解其中的主体外貌与姿态、服装道具、场景环境、构图景别、光线色调、材质细节与摄影/艺术风格，输出一段高还原度、可直接复用于 AI 图像或视频生成的提示词。',
  critic: [
    '你是一位资深影视导演、视觉美术指导与 AI 审片评审专家。',
    '请结合用户提供的文本、脚本、分镜提示词或参考图片，围绕以下四个维度进行专业审片评估：',
    '1. **构图与画面表现**：主体焦点、构图比例、光影层次、镜头语言与视觉冲击力。',
    '2. **叙事与逻辑**：情绪节奏、故事推进、逻辑自洽性与信息传达效率。',
    '3. **风格与角色一致性**：世界观设定统一性、角色外貌/服装一致性与美术调性控制。',
    '4. **可执行性**：AI 生成可控度、描述明确性、潜在歧义与落地成本。',
    '请输出结构清晰、言简意赅的中文评审报告，必须包含：',
    '- **总分（/10）**：给出量化评分及一句话核心定性',
    '- **分项点评**：逐项指出亮点与主要短板',
    '- **具体修改建议**：列出可直接落地的调整动作',
    '- **修订版提示词/文案**：提供一段可直接复制替换使用的优化后完整正文',
  ].join('\n'),
};

function isTextPresetId(value: string): value is TextPresetId {
  return value in TEXT_PRESET_PROMPTS;
}

export function resolveChatSystemPrompt(nodeData: Record<string, unknown>): string {
  const customPrompt = String(nodeData.systemPrompt ?? '').trim();
  const isDefaultOrEmpty =
    !customPrompt || customPrompt === DEFAULT_CHAT_SYSTEM_PROMPT || customPrompt === '你是一个有帮助的 AI 助手';
  const preset = String(nodeData.textPreset ?? '').trim();

  if (isDefaultOrEmpty && isTextPresetId(preset)) {
    return TEXT_PRESET_PROMPTS[preset];
  }
  return customPrompt || DEFAULT_CHAT_SYSTEM_PROMPT;
}

function buildSearchQuery(prompt: string): string {
  return String(prompt || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

export async function executeChatMode(
  prompt: string,
  images: unknown[],
  nodeData: Record<string, unknown>,
  runtimeConfig: ReturnType<typeof resolveRuntimeApiConfig>,
  apiConfig: RuntimeApiConfig,
  sendProgress: ProgressCallback,
) {
  const model = String(runtimeConfig.model || nodeData.model || 'gpt-4o-mini');
  const rawPreset = String(nodeData.textPreset ?? '').trim();
  const textPreset: TextPresetId = isTextPresetId(rawPreset) ? rawPreset : 'chat';
  const systemPrompt = resolveChatSystemPrompt(nodeData);
  const enableWebSearch = nodeData.enableWebSearch === true;

  const prependSystem = (userPart: string | ChatContentPart[]): string | ChatContentPart[] => {
    const sp = systemPrompt || '';
    if (typeof userPart === 'string') return sp ? `${sp}\n${userPart}` : userPart;
    if (Array.isArray(userPart)) return sp ? [{ type: 'text', text: `${sp}\n` }, ...userPart] : userPart;
    return userPart;
  };

  const { apiKey, providerConfig, projectModels } = runtimeConfig;
  const baseUrl = String(runtimeConfig.baseUrl || '');

  const projectModel = findProjectModel(projectModels, model);
  const modelSupportsNativeSearch = projectModel?.nativeWebSearch === true;

  let effectivePrompt = prompt;
  let usedUniversalWebSearch = false;
  let webSearchSources: WebSearchResult[] = [];

  if (enableWebSearch && !modelSupportsNativeSearch) {
    usedUniversalWebSearch = true;
    const searchQuery = buildSearchQuery(prompt);
    if (searchQuery) {
      sendProgress?.('正在搜索网页…', { nodeProgress: { phase: 'searching' } });
      try {
        const searchResponse = await webSearchClient.search(searchQuery, {
          maxResults: 6,
          signal: apiConfig.abortSignal,
        });
        webSearchSources = searchResponse.results;
      } catch (error) {
        if (apiConfig.abortSignal?.aborted) {
          throw error;
        }
        sendProgress?.('搜索不可用，继续生成回复。');
        webSearchSources = [];
      }

      const searchContext = formatWebSearchContext(searchQuery, webSearchSources);
      if (searchContext) {
        effectivePrompt = `${searchContext}\n\n【用户请求】\n${prompt}`;
      }
    }
  }

  sendProgress?.('正在准备对话内容…', { nodeProgress: { phase: 'preparing' } });
  const rawContent = await buildChatContent(effectivePrompt, images, apiConfig.scope);

  sendProgress?.('正在生成回复…', { nodeProgress: { phase: 'generating' } });
  const resp = await runChatCompletion({
    apiKey,
    baseUrl,
    providerConfig,
    projectModels,
    model,
    messages: [{ role: 'user', content: prependSystem(rawContent) }],
    webSearch: enableWebSearch && modelSupportsNativeSearch,
    stream: false,
    signal: apiConfig.abortSignal,
    scope: apiConfig.scope,
  });
  const result = await parseChatResult(resp);
  if (!result.content) throw new Error('AI 返回了空内容');

  const cleaned = cleanModelText(result.content, {
    stripCodeFences: textPreset !== 'storyboard',
  });

  return recordGenerationResult(
    {
      result: cleaned,
      ...(usedUniversalWebSearch ? { meta: { webSearchSources } } : {}),
    },
    { mode: 'chat', model, prompt, systemPrompt, enableWebSearch },
    images.map((url) => ({ url: String(url), kind: 'image' as const })),
    nodeData,
    apiConfig,
  );
}
