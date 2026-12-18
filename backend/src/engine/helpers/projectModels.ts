export type {
  EndpointCategory,
  EndpointMode,
  ProjectModel,
  ProjectModelType,
} from '../../platform/ai/project-models.ts';
export {
  categorizeLegacyModel,
  createProjectModelFromLegacy,
  DEFAULT_ENDPOINTS,
  findProjectModel,
  groupConfiguredProjectModels,
  inferEndpointCategory,
  migrateProjectModels,
  normalizeProjectModel,
  normalizeProjectModels,
  resolveProjectModelRuntime,
} from '../../platform/ai/project-models.ts';
