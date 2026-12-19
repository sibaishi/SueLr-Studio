export type ProjectModelType = 'chat' | 'image' | 'video' | 'audio' | 'midjourney' | '';
export type ProjectModelEndpointMode = 'category' | 'custom';
export type ProjectModelEndpointCategory =
  'chat' | 'image' | 'image-edit' | 'gemini-generate-content' | 'video' | 'audio' | '';

export type ProjectModel = {
  id: string;
  modelId: string;
  enabled: boolean;
  type: ProjectModelType;
  endpointMode: ProjectModelEndpointMode;
  endpointCategory: ProjectModelEndpointCategory;
  customEndpoint: string;
  nativeWebSearch?: boolean;
  source: 'imported' | 'manual';
  configured: boolean;
  createdAt: number;
  updatedAt: number;
};

export type CategorizedModels = {
  all: ModelOption[];
  chat: ModelOption[];
  image: ModelOption[];
  video: ModelOption[];
  audio: ModelOption[];
  midjourney: ModelOption[];
};

export type ModelOption = {
  label: string;
  value: string;
  group?: string;
  modelId: string;
  configId?: string;
  configName?: string;
};

function cleanText(value: unknown) {
  return String(value || '').trim();
}

export function inferEndpointCategory(type: ProjectModelType): ProjectModelEndpointCategory {
  if (type === 'chat') return 'chat';
  if (type === 'image') return 'image';
  if (type === 'video') return 'video';
  if (type === 'audio') return 'audio';
  if (type === 'midjourney') return 'image';
  return '';
}

function cleanTimestamp(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : Date.now();
}

export function normalizeProjectModel(value: unknown): ProjectModel | null {
  if (!value || typeof value !== 'object') return null;

  const record = value as Partial<ProjectModel>;
  const id = cleanText(record.id || record.modelId);
  const modelId = cleanText(record.modelId || record.id);
  if (!id || !modelId) return null;

  const type: ProjectModelType =
    record.type === 'chat' ||
    record.type === 'image' ||
    record.type === 'video' ||
    record.type === 'audio' ||
    record.type === 'midjourney'
      ? record.type
      : '';
  const endpointMode: ProjectModelEndpointMode = record.endpointMode === 'custom' ? 'custom' : 'category';
  const endpointCategory: ProjectModelEndpointCategory =
    record.endpointCategory === 'chat' ||
    record.endpointCategory === 'image' ||
    record.endpointCategory === 'image-edit' ||
    record.endpointCategory === 'gemini-generate-content' ||
    record.endpointCategory === 'video' ||
    record.endpointCategory === 'audio'
      ? record.endpointCategory
      : inferEndpointCategory(type);
  const customEndpoint = cleanText(record.customEndpoint);
  const enabled = record.enabled !== false;
  const configured = Boolean(
    enabled &&
      type &&
      ((endpointMode === 'category' && endpointCategory) || (endpointMode === 'custom' && customEndpoint)),
  );

  return {
    id,
    modelId,
    enabled,
    type,
    endpointMode,
    endpointCategory: endpointMode === 'category' ? endpointCategory : '',
    ...(type === 'chat' && record.nativeWebSearch === true ? { nativeWebSearch: true } : {}),
    customEndpoint: endpointMode === 'custom' ? customEndpoint : '',
    source: record.source === 'manual' ? 'manual' : 'imported',
    configured,
    createdAt: cleanTimestamp(record.createdAt),
    updatedAt: cleanTimestamp(record.updatedAt),
  };
}

export function normalizeProjectModels(value: unknown): ProjectModel[] {
  if (!Array.isArray(value)) return [];
  const deduped = new Map<string, ProjectModel>();
  for (const item of value) {
    const normalized = normalizeProjectModel(item);
    if (!normalized) continue;
    deduped.set(normalized.modelId, normalized);
  }
  return Array.from(deduped.values()).sort((left, right) => left.modelId.localeCompare(right.modelId));
}

export function groupConfiguredProjectModels(projectModels: ProjectModel[]): CategorizedModels {
  const groups: CategorizedModels = { all: [], chat: [], image: [], video: [], audio: [], midjourney: [] };
  for (const model of projectModels) {
    if (!model.configured) continue;
    const option = { label: model.modelId, value: model.modelId, modelId: model.modelId };
    groups.all.push(option);
    if (model.type === 'chat') groups.chat.push(option);
    if (model.type === 'image') groups.image.push(option);
    if (model.type === 'midjourney') groups.midjourney.push(option);
    if (model.type === 'video') groups.video.push(option);
    if (model.type === 'audio') groups.audio.push(option);
  }
  return groups;
}

type ImportableModel = string | { id?: string; modelId?: string; cat?: ProjectModelType; type?: ProjectModelType };

function getImportModelId(value: ImportableModel) {
  return typeof value === 'string' ? cleanText(value) : cleanText(value.modelId || value.id);
}

function getImportModelType(value: ImportableModel): ProjectModelType {
  if (typeof value === 'string') return '';
  return value.cat === 'chat' ||
    value.cat === 'image' ||
    value.cat === 'video' ||
    value.cat === 'audio' ||
    value.cat === 'midjourney'
    ? value.cat
    : value.type === 'chat' ||
        value.type === 'image' ||
        value.type === 'video' ||
        value.type === 'audio' ||
        value.type === 'midjourney'
      ? value.type
      : '';
}

export function createManualProjectModel(
  modelId: string,
  type: ProjectModelType,
  existing: ProjectModel[],
): ProjectModel[] {
  const trimmedId = cleanText(modelId);
  if (!trimmedId || !type) return [...existing];
  const now = Date.now();
  const byId = new Map(existing.map((model) => [model.modelId, model]));
  const endpointCategory = inferEndpointCategory(type);
  byId.set(trimmedId, {
    id: trimmedId,
    modelId: trimmedId,
    enabled: true,
    type,
    endpointMode: 'category',
    endpointCategory,
    customEndpoint: '',
    source: 'manual',
    configured: Boolean(endpointCategory),
    createdAt: now,
    updatedAt: now,
  });
  return Array.from(byId.values()).sort((left, right) => left.modelId.localeCompare(right.modelId));
}

export function createImportedProjectModels(models: ImportableModel[], existing: ProjectModel[]) {
  const now = Date.now();
  const byId = new Map(existing.map((model) => [model.modelId, model]));

  for (const model of models) {
    const modelId = getImportModelId(model);
    if (!modelId || byId.has(modelId)) continue;
    const type = getImportModelType(model);
    byId.set(modelId, {
      id: modelId,
      modelId,
      enabled: true,
      type,
      endpointMode: 'category',
      endpointCategory: inferEndpointCategory(type),
      customEndpoint: '',
      source: 'imported',
      configured: Boolean(type),
      createdAt: now,
      updatedAt: now,
    });
  }

  return Array.from(byId.values()).sort((left, right) => left.modelId.localeCompare(right.modelId));
}
