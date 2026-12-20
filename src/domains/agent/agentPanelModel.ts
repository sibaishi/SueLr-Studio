import type { CanvasPlan, CanvasPlanTarget } from '@/domains/workflow/lib/agentCanvasPlan';
import { GENERATION_PARAMETER_LABELS, generationParameterText } from '@/domains/workflow/lib/generationReuse';
import { loadJSON } from '@/shared/runtime';
import type { ContentPart, GeneratedMedia, GenerationPlan } from './agentChat';
import type { PreviewSkill } from './skillPreview';

export type ModelOption = { value: string; label: string; configName?: string; group?: string };
export const modelKinds = { chat: '对话模型', image: '图像模型', video: '视频模型' };
export type ModelKind = keyof typeof modelKinds;
export const modelOrder = ['chat', 'image', 'video'] as const;
export const ARC_MODEL_IDS_KEY = 'suelr_arc_model_ids';
export const ARC_SELECTED_SKILLS_KEY = 'suelr_arc_selected_skills';

const PLAN_PARAMETER_LABELS: Record<string, string> = {
  ...GENERATION_PARAMETER_LABELS,
  prompt: '提示词',
  model: '模型',
  mode: '生成类型',
  ratio: '画面比例',
  aspectRatio: '画面比例',
  imageResolution: '分辨率',
  resolution: '分辨率',
  duration: '时长（秒）',
  firstLastFrame: '首尾帧',
  generateAudio: '生成音频',
  watermark: '水印',
  n: '生成数量',
  outputFormat: '输出格式',
  output_format: '输出格式',
  systemPrompt: '系统提示词',
  text: '文本内容',
  label: '节点名称',
};

export function readPersistedModelIds(): Partial<Record<ModelKind, string>> {
  const saved = loadJSON<unknown>(ARC_MODEL_IDS_KEY, {});
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  const record = saved as Record<string, unknown>;
  const result: Partial<Record<ModelKind, string>> = {};
  for (const kind of modelOrder) {
    if (typeof record[kind] === 'string' && record[kind]) result[kind] = record[kind];
  }
  return result;
}

export function readPersistedSelectedSkills(availableSkills: PreviewSkill[]): string[] {
  const saved = loadJSON<unknown>(ARC_SELECTED_SKILLS_KEY, []);
  if (!Array.isArray(saved)) return [];
  const validIds = new Set(availableSkills.map(({ id }) => id));
  return [...new Set(saved.filter((item): item is string => typeof item === 'string' && validIds.has(item)))].slice(
    0,
    12,
  );
}

export function extractSnapshotNodeLabels(summary: unknown): Record<string, string> {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return {};
  const canvas = (summary as Record<string, unknown>).canvas;
  if (!canvas || typeof canvas !== 'object' || Array.isArray(canvas)) return {};
  const nodes = (canvas as Record<string, unknown>).nodes;
  if (!Array.isArray(nodes)) return {};
  const labels: Record<string, string> = {};
  for (const node of nodes) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
    const record = node as Record<string, unknown>;
    if (typeof record.id === 'string' && typeof record.name === 'string' && record.name.trim()) {
      labels[record.id] = record.name.trim();
    }
  }
  return labels;
}

export function formatPlanSetting(key: string, value: unknown): string {
  const label = PLAN_PARAMETER_LABELS[key] ?? key;
  const formatted =
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? generationParameterText(key, value)
      : String(value ?? '');
  return `${label}：${formatted}`;
}

export type DraftMessage = {
  generation?: { plan: GenerationPlan; model: ModelOption; result?: GeneratedMedia };
  plan?: { changes: CanvasPlan; target: CanvasPlanTarget; applied?: boolean; textWriteFixed?: boolean };
  canvas?: {
    label: string;
    runId?: string;
    contentStart?: number;
    documentId?: string;
    workflowId?: string;
    nodeLabels?: Record<string, string>;
  };
  id: string;
  status: 'pending' | 'complete' | 'stopped' | 'failed';
  error?: string;
  text: string;
  attachments: File[];
  models: string[];
  skills: string[];
  content: ContentPart[];
  answer?: string;
};

export type AgentSession = {
  id: string;
  messages: DraftMessage[];
  draft?: string;
  attachments?: File[];
  includeCanvas?: boolean;
};

export type AgentWorkspace = { activeId: string; sessions: AgentSession[] };

export function createSession(): AgentSession {
  return { id: crypto.randomUUID(), messages: [] };
}
