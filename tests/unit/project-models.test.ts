import { describe, expect, it } from 'vitest';
import { createImportedProjectModels, createManualProjectModel } from '@/domains/workflow/lib/projectModels';

describe('createImportedProjectModels', () => {
  it('keeps discovered model categories when importing into the project model library', () => {
    const models = createImportedProjectModels(
      [
        { id: 'chat-model', cat: 'chat' },
        { id: 'image-model', cat: 'image' },
        { id: 'video-model', cat: 'video' },
      ],
      [],
    );

    expect(
      models.map((model) => ({
        modelId: model.modelId,
        type: model.type,
        endpointCategory: model.endpointCategory,
        configured: model.configured,
      })),
    ).toEqual([
      { modelId: 'chat-model', type: 'chat', endpointCategory: 'chat', configured: true },
      { modelId: 'image-model', type: 'image', endpointCategory: 'image', configured: true },
      { modelId: 'video-model', type: 'video', endpointCategory: 'video', configured: true },
    ]);
  });

  it('keeps legacy string imports unconfigured until the user chooses a type', () => {
    const models = createImportedProjectModels(['unknown-model'], []);

    expect(models[0]).toMatchObject({
      modelId: 'unknown-model',
      type: '',
      endpointCategory: '',
      configured: false,
    });
  });
});

describe('createManualProjectModel', () => {
  it('creates manually added models enabled and configured with inferred category endpoints', () => {
    let models = createManualProjectModel('  custom-image-model  ', 'image', []);
    models = createManualProjectModel('custom-chat-model', 'chat', models);
    models = createManualProjectModel('custom-video-model', 'video', models);
    models = createManualProjectModel('custom-mj', 'midjourney', models);

    expect(
      models.map((model) => ({
        modelId: model.modelId,
        enabled: model.enabled,
        type: model.type,
        endpointMode: model.endpointMode,
        endpointCategory: model.endpointCategory,
        configured: model.configured,
        source: model.source,
      })),
    ).toEqual([
      {
        modelId: 'custom-chat-model',
        enabled: true,
        type: 'chat',
        endpointMode: 'category',
        endpointCategory: 'chat',
        configured: true,
        source: 'manual',
      },
      {
        modelId: 'custom-image-model',
        enabled: true,
        type: 'image',
        endpointMode: 'category',
        endpointCategory: 'image',
        configured: true,
        source: 'manual',
      },
      {
        modelId: 'custom-mj',
        enabled: true,
        type: 'midjourney',
        endpointMode: 'category',
        endpointCategory: 'image',
        configured: true,
        source: 'manual',
      },
      {
        modelId: 'custom-video-model',
        enabled: true,
        type: 'video',
        endpointMode: 'category',
        endpointCategory: 'video',
        configured: true,
        source: 'manual',
      },
    ]);
  });

  it('ignores blank model IDs or empty types without mutating existing models', () => {
    const existing = createManualProjectModel('seed-model', 'chat', []);

    expect(createManualProjectModel('   ', 'image', existing)).toEqual(existing);
    expect(createManualProjectModel('another-model', '', existing)).toEqual(existing);
  });
});
