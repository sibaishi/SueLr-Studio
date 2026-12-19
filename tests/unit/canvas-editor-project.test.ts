import { describe, expect, it } from 'vitest';
import {
  CANVAS_PROJECT_VERSION,
  deserializeCanvasProject,
  isValidSerializedCanvasProject,
  loadCanvasProject,
  MAX_CANVAS_PROJECTS,
  normalizeCanvasProjectKey,
  pruneCanvasProjects,
  type SerializedCanvasProject,
  saveCanvasProject,
  serializeCanvasSnapshot,
} from '@/domains/workflow/components/node-canvas/canvasProjectStorage';
import type { CanvasSnapshot } from '@/domains/workflow/components/node-canvas/types';

function makeMockCanvas(width: number, height: number, tag: string): HTMLCanvasElement {
  return {
    width,
    height,
    dataset: { tag },
    toDataURL: () => `data:image/png;base64,${Buffer.from(tag).toString('base64')}`,
  } as unknown as HTMLCanvasElement;
}

describe('canvasProjectStorage', () => {
  it('normalizes local API URLs and preserves blob/data URLs', () => {
    expect(normalizeCanvasProjectKey('/api/files/sketch-1.png')).toBe('/api/files/sketch-1.png');
    expect(normalizeCanvasProjectKey('http://localhost:5173/api/files/sketch-1.png?v=2')).toBe(
      '/api/files/sketch-1.png?v=2',
    );
    expect(normalizeCanvasProjectKey('blob:http://localhost:5173/abc-123')).toBe('blob:http://localhost:5173/abc-123');
    expect(normalizeCanvasProjectKey('   ')).toBe('');
  });

  it('round-trips a multi-layer canvas project with full metadata intact', async () => {
    const snapshot: CanvasSnapshot = {
      width: 1024,
      height: 768,
      activeId: 'layer-paint',
      layers: [
        {
          id: 'layer-base',
          name: '原图',
          pixels: makeMockCanvas(1024, 768, 'base-pixels'),
          x: 0,
          y: 0,
          visible: true,
          locked: true,
          opacity: 1,
          blend: 'source-over',
        },
        {
          id: 'layer-paint',
          name: '阴影标注',
          pixels: makeMockCanvas(420, 310, 'paint-pixels'),
          x: 120,
          y: 80,
          visible: false,
          locked: false,
          opacity: 0.65,
          blend: 'multiply',
        },
        {
          id: 'layer-glow',
          name: '高光层',
          pixels: makeMockCanvas(512, 512, 'glow-pixels'),
          x: -24,
          y: 16,
          visible: true,
          locked: false,
          opacity: 0.85,
          blend: 'screen',
        },
      ],
    };

    const serialized = serializeCanvasSnapshot(snapshot, {
      key: 'http://localhost:5173/api/files/project-demo.png',
      backgroundMode: 'transparent',
      updatedAt: 1_735_000_000_000,
    });

    expect(serialized.version).toBe(CANVAS_PROJECT_VERSION);
    expect(serialized.key).toBe('/api/files/project-demo.png');
    expect(serialized.backgroundMode).toBe('transparent');
    expect(serialized.layers).toHaveLength(3);
    expect(isValidSerializedCanvasProject(serialized)).toBe(true);

    const decodedTags: string[] = [];
    const restored = await deserializeCanvasProject(serialized, async (layer) => {
      decodedTags.push(`${layer.id}:${layer.width}x${layer.height}:${layer.dataUrl}`);
      return makeMockCanvas(layer.width, layer.height, layer.id);
    });

    expect(restored).not.toBeNull();
    expect(restored?.layerCount).toBe(3);
    expect(restored?.backgroundMode).toBe('transparent');
    expect(restored?.snapshot.width).toBe(1024);
    expect(restored?.snapshot.height).toBe(768);
    expect(restored?.snapshot.activeId).toBe('layer-paint');
    expect(
      restored?.snapshot.layers.map((layer) => ({
        id: layer.id,
        name: layer.name,
        x: layer.x,
        y: layer.y,
        visible: layer.visible,
        locked: layer.locked,
        opacity: layer.opacity,
        blend: layer.blend,
      })),
    ).toEqual([
      {
        id: 'layer-base',
        name: '原图',
        x: 0,
        y: 0,
        visible: true,
        locked: true,
        opacity: 1,
        blend: 'source-over',
      },
      {
        id: 'layer-paint',
        name: '阴影标注',
        x: 120,
        y: 80,
        visible: false,
        locked: false,
        opacity: 0.65,
        blend: 'multiply',
      },
      {
        id: 'layer-glow',
        name: '高光层',
        x: -24,
        y: 16,
        visible: true,
        locked: false,
        opacity: 0.85,
        blend: 'screen',
      },
    ]);
    expect(decodedTags).toHaveLength(3);
  });

  it('rejects invalid or corrupted serialized projects', async () => {
    const valid: SerializedCanvasProject = {
      version: 1,
      key: '/api/files/valid.png',
      width: 512,
      height: 512,
      backgroundMode: 'white',
      activeId: 'l1',
      updatedAt: 1000,
      layers: [
        {
          id: 'l1',
          name: '绘制层',
          dataUrl: 'data:image/png;base64,AA==',
          x: 0,
          y: 0,
          width: 512,
          height: 512,
          visible: true,
          locked: false,
          opacity: 1,
          blend: 'source-over',
        },
      ],
    };

    expect(isValidSerializedCanvasProject(valid)).toBe(true);
    expect(isValidSerializedCanvasProject(null)).toBe(false);
    expect(isValidSerializedCanvasProject({ ...valid, version: 2 })).toBe(false);
    expect(isValidSerializedCanvasProject({ ...valid, layers: [] })).toBe(false);
    expect(isValidSerializedCanvasProject({ ...valid, activeId: 'missing' })).toBe(false);
    expect(isValidSerializedCanvasProject({ ...valid, width: 0 })).toBe(false);
    expect(
      isValidSerializedCanvasProject({
        ...valid,
        layers: [{ ...valid.layers[0], blend: 'xor' as GlobalCompositeOperation }],
      }),
    ).toBe(false);
    expect(
      isValidSerializedCanvasProject({
        ...valid,
        layers: [{ ...valid.layers[0], dataUrl: 'javascript:alert(1)' }],
      }),
    ).toBe(false);
    expect(
      isValidSerializedCanvasProject({
        ...valid,
        layers: [{ ...valid.layers[0], opacity: 1.5 }],
      }),
    ).toBe(false);

    const badRestore = await deserializeCanvasProject({ ...valid, version: 99 }, async () =>
      makeMockCanvas(1, 1, 'never'),
    );
    expect(badRestore).toBeNull();
  });

  it('prunes stored projects to the latest 24 entries', () => {
    const total = MAX_CANVAS_PROJECTS + 6;
    const projects: SerializedCanvasProject[] = Array.from({ length: total }, (_, index) => ({
      version: 1,
      key: `/api/files/p-${index}.png`,
      width: 256,
      height: 256,
      backgroundMode: 'transparent',
      activeId: 'l1',
      updatedAt: 1000 + index * 10,
      layers: [
        {
          id: 'l1',
          name: '图层',
          dataUrl: 'data:image/png;base64,AA==',
          x: 0,
          y: 0,
          width: 256,
          height: 256,
          visible: true,
          locked: false,
          opacity: 1,
          blend: 'source-over',
        },
      ],
    }));

    const { kept, evictedKeys } = pruneCanvasProjects(projects);
    expect(kept).toHaveLength(MAX_CANVAS_PROJECTS);
    expect(evictedKeys).toHaveLength(6);
    expect(kept[0].key).toBe(`/api/files/p-${total - 1}.png`);
    expect(evictedKeys).toContain('/api/files/p-0.png');
    expect(evictedKeys).toContain('/api/files/p-5.png');
  });

  it('falls back gracefully when IndexedDB is unavailable', async () => {
    const valid: SerializedCanvasProject = {
      version: 1,
      key: '/api/files/fallback.png',
      width: 256,
      height: 256,
      backgroundMode: 'white',
      activeId: 'l1',
      updatedAt: Date.now(),
      layers: [
        {
          id: 'l1',
          name: '绘制层',
          dataUrl: 'data:image/png;base64,AA==',
          x: 0,
          y: 0,
          width: 256,
          height: 256,
          visible: true,
          locked: false,
          opacity: 1,
          blend: 'source-over',
        },
      ],
    };

    expect(await saveCanvasProject(valid)).toBe(false);
    expect(await loadCanvasProject('/api/files/fallback.png')).toBeNull();
  });
});
