import type { Edge, Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { alignSelectedNodesList, autoArrangeNodes } from '@/domains/workflow/lib/canvasLayout';

function makeNode(
  id: string,
  position: { x: number; y: number },
  overrides: Partial<Node> = {},
): Node {
  return {
    id,
    type: 'io',
    position,
    data: {},
    ...overrides,
  };
}

function makeEdge(source: string, target: string): Edge {
  return {
    id: `e_${source}_${target}`,
    source,
    sourceHandle: 'result',
    target,
    targetHandle: 'input',
  };
}

describe('canvasLayout', () => {
  it('arranges the whole canvas when only a single regular node is selected', () => {
    const nodes = [
      makeNode('a', { x: 600, y: 200 }, { selected: true }),
      makeNode('b', { x: 100, y: 200 }, { type: 'ai' }),
    ];
    const edges = [makeEdge('a', 'b')];

    const arranged = autoArrangeNodes(nodes, edges, { selectedNodeIds: ['a'] });
    const a = arranged.find((n) => n.id === 'a');
    const b = arranged.find((n) => n.id === 'b');

    expect(a?.position.x).toBeLessThan(b?.position.x ?? 0);
  });

  it('pulls auxiliary feeder inputs adjacent to their downstream consumer column', () => {
    const nodes = [
      makeNode('src', { x: 0, y: 0 }),
      makeNode('step1', { x: 100, y: 0 }, { type: 'ai' }),
      makeNode('step2', { x: 200, y: 0 }, { type: 'ai' }),
      makeNode('step3', { x: 300, y: 0 }, { type: 'ai' }),
      makeNode('auxRef', { x: 0, y: 400 }),
    ];
    const edges = [
      makeEdge('src', 'step1'),
      makeEdge('step1', 'step2'),
      makeEdge('step2', 'step3'),
      makeEdge('auxRef', 'step3'),
    ];

    const arranged = autoArrangeNodes(nodes, edges);
    const byId = new Map(arranged.map((n) => [n.id, n]));

    expect(byId.get('auxRef')?.position.x).toBe(byId.get('step2')?.position.x);
    expect(byId.get('auxRef')?.position.x).toBeGreaterThan(byId.get('src')?.position.x ?? 0);
    expect(byId.get('auxRef')?.position.x).toBeLessThan(byId.get('step3')?.position.x ?? 0);
  });

  it('vertically centers fan-in consumer and fan-out producer relative to connected peers', () => {
    const fanInNodes = [
      makeNode('in1', { x: 0, y: 0 }),
      makeNode('in2', { x: 0, y: 300 }),
      makeNode('in3', { x: 0, y: 600 }),
      makeNode('merge', { x: 400, y: 0 }, { type: 'ai' }),
    ];
    const fanInEdges = [makeEdge('in1', 'merge'), makeEdge('in2', 'merge'), makeEdge('in3', 'merge')];

    const fanInArranged = autoArrangeNodes(fanInNodes, fanInEdges);
    const in1 = fanInArranged.find((n) => n.id === 'in1');
    const in2 = fanInArranged.find((n) => n.id === 'in2');
    const in3 = fanInArranged.find((n) => n.id === 'in3');
    const merge = fanInArranged.find((n) => n.id === 'merge');

    expect(merge?.position.y).toBeGreaterThan(in1?.position.y ?? 0);
    expect(merge?.position.y).toBeLessThan(in3?.position.y ?? 0);
    expect(Math.abs((merge?.position.y ?? 0) - (in2?.position.y ?? 0))).toBeLessThanOrEqual(28);

    const fanOutNodes = [
      makeNode('root', { x: 0, y: 0 }, { type: 'ai' }),
      makeNode('out1', { x: 400, y: 0 }),
      makeNode('out2', { x: 400, y: 300 }),
      makeNode('out3', { x: 400, y: 600 }),
    ];
    const fanOutEdges = [makeEdge('root', 'out1'), makeEdge('root', 'out2'), makeEdge('root', 'out3')];

    const fanOutArranged = autoArrangeNodes(fanOutNodes, fanOutEdges);
    const root = fanOutArranged.find((n) => n.id === 'root');
    const out2 = fanOutArranged.find((n) => n.id === 'out2');

    expect(Math.abs((root?.position.y ?? 0) - (out2?.position.y ?? 0))).toBeLessThanOrEqual(28);
  });

  it('gathers isolated nodes into a compact horizontal grid below connected chains grouped by modality', () => {
    const nodes = [
      makeNode('chainA', { x: 56, y: 56 }),
      makeNode('chainB', { x: 448, y: 56 }, { type: 'ai' }),
      makeNode('isoAi', { x: 900, y: 800 }, { type: 'ai', data: { mode: 'image' } }),
      makeNode('isoText', { x: 100, y: 900 }, { type: 'io', data: { text: 'hello' } }),
      makeNode('isoImage', { x: 500, y: 950 }, { type: 'io', data: { ioKind: 'image', _fileIds: ['f1'], _fileKinds: ['image'] } }),
    ];
    const edges = [makeEdge('chainA', 'chainB')];

    const arranged = autoArrangeNodes(nodes, edges, { mode: 'flow', gatherIsolated: true });
    const byId = new Map(arranged.map((n) => [n.id, n]));

    const chainY = byId.get('chainA')?.position.y ?? 0;
    const isoText = byId.get('isoText');
    const isoImage = byId.get('isoImage');
    const isoAi = byId.get('isoAi');

    // All 3 isolated nodes share the same row below the connected chain.
    expect(isoText?.position.y).toBeGreaterThan(chainY + 280);
    expect(isoText?.position.y).toBe(isoImage?.position.y);
    expect(isoImage?.position.y).toBe(isoAi?.position.y);
    // Ordered by modality bucket: IO text -> IO image -> AI.
    expect(isoText?.position.x).toBeLessThan(isoImage?.position.x ?? 0);
    expect(isoImage?.position.x).toBeLessThan(isoAi?.position.x ?? 0);
  });

  it('supports compact flow and 4-column grid modes', () => {
    const nodes = [
      makeNode('a', { x: 0, y: 0 }),
      makeNode('b', { x: 400, y: 0 }, { type: 'ai' }),
      makeNode('c', { x: 800, y: 0 }),
      makeNode('d', { x: 1200, y: 0 }),
      makeNode('e', { x: 1600, y: 0 }),
    ];
    const edges = [makeEdge('a', 'b')];

    const flowArranged = autoArrangeNodes(nodes, edges, { mode: 'flow' });
    const compactArranged = autoArrangeNodes(nodes, edges, { mode: 'compact' });
    const flowGap = (flowArranged[1].position.x - flowArranged[0].position.x);
    const compactGap = (compactArranged[1].position.x - compactArranged[0].position.x);
    expect(compactGap).toBeLessThan(flowGap);

    const gridArranged = autoArrangeNodes(nodes, edges, { mode: 'grid' });
    const row0Ys = new Set(gridArranged.slice(0, 4).map((n) => n.position.y));
    expect(row0Ys.size).toBe(1);
    expect(gridArranged[4].position.y).toBeGreaterThan(gridArranged[0].position.y);
  });

  it('respects React Flow measured heights to avoid vertical overlap', () => {
    const nodes = [
      makeNode('tall', { x: 56, y: 56 }, { measured: { width: 280, height: 500 } }),
      makeNode('below', { x: 56, y: 200 }, { measured: { width: 280, height: 280 } }),
      makeNode('target', { x: 448, y: 100 }, { type: 'ai' }),
    ];
    const edges = [makeEdge('tall', 'target'), makeEdge('below', 'target')];

    const arranged = autoArrangeNodes(nodes, edges, { mode: 'flow' });
    const tall = arranged.find((n) => n.id === 'tall');
    const below = arranged.find((n) => n.id === 'below');

    expect((below?.position.y ?? 0) - (tall?.position.y ?? 0)).toBeGreaterThanOrEqual(500 + 56);
  });

  it('aligns and distributes multi-selected nodes while keeping locked nodes fixed', () => {
    const nodes = [
      makeNode('n1', { x: 56, y: 112 }, { selected: true }),
      makeNode('n2', { x: 448, y: 280 }, { selected: true }),
      makeNode('n3', { x: 952, y: 56 }, { selected: true }),
      makeNode('locked', { x: 200, y: 400 }, { selected: true, data: { locked: true } }),
    ];

    const topAligned = alignSelectedNodesList(nodes, 'align-top');
    expect(topAligned.find((n) => n.id === 'n1')?.position.y).toBe(56);
    expect(topAligned.find((n) => n.id === 'n2')?.position.y).toBe(56);
    expect(topAligned.find((n) => n.id === 'n3')?.position.y).toBe(56);
    expect(topAligned.find((n) => n.id === 'locked')?.position).toEqual({ x: 200, y: 400 });

    const distributedX = alignSelectedNodesList(nodes, 'distribute-x');
    const x1 = distributedX.find((n) => n.id === 'n1')?.position.x ?? 0;
    const x2 = distributedX.find((n) => n.id === 'n2')?.position.x ?? 0;
    const x3 = distributedX.find((n) => n.id === 'n3')?.position.x ?? 0;
    expect(Math.abs((x2 - x1) - (x3 - x2))).toBeLessThanOrEqual(28);
  });

  it('keeps disabled nodes in their visual flow topology instead of ejecting them as isolated nodes', () => {
    const nodes = [
      makeNode('a', { x: 500, y: 200 }),
      makeNode('b', { x: 100, y: 600 }, { type: 'ai', data: { disabled: true } }),
      makeNode('c', { x: 50, y: 100 }, { type: 'ai' }),
    ];
    const edges = [makeEdge('a', 'b'), makeEdge('b', 'c')];

    const arranged = autoArrangeNodes(nodes, edges, { mode: 'flow', gatherIsolated: true });
    const a = arranged.find((n) => n.id === 'a');
    const b = arranged.find((n) => n.id === 'b');
    const c = arranged.find((n) => n.id === 'c');

    expect(a?.position.x).toBeLessThan(b?.position.x ?? 0);
    expect(b?.position.x).toBeLessThan(c?.position.x ?? 0);
    expect(b?.position.y).toBe(a?.position.y);
    expect(c?.position.y).toBe(a?.position.y);
  });
});
