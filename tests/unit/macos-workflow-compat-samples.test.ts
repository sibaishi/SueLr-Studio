import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Edge, Node } from '@xyflow/react';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, test, vi } from 'vitest';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
import { parseWorkflowImport } from '@/domains/workflow/lib/importExport';
import { getWorkflowAssetReferences, inspectWorkflowArchiveBytes } from '@/domains/workflow/lib/workflowArchive';

const samplePath = resolve(process.cwd(), 'tests/contracts/macos-workflow-compat.samples.json');
const samples = JSON.parse(readFileSync(samplePath, 'utf8'));

// Valid 1x1 transparent PNG bytes
const SAMPLE_PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
  0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 96, 0, 0, 0, 2, 0, 1, 226, 33, 188, 51, 0, 0, 0, 0, 73, 69, 78, 68, 174,
  66, 96, 130,
]);

describe('macOS native 2.1.14 workflow compatibility samples', () => {
  test('parses plain JSON workflow without losing Chinese text, nodes, or edges', () => {
    const parsed = parseWorkflowImport(JSON.stringify(samples.basicJsonWorkflow));
    expect(parsed.id).toBe('wf_compat_basic_json');
    expect(parsed.name).toBe('基础对话流程样本');
    expect(Array.isArray(parsed.nodes)).toBe(true);
    expect((parsed.nodes as unknown[]).length).toBe(3);
    expect((parsed.edges as unknown[]).length).toBe(2);
    expect(getWorkflowAssetReferences(parsed)).toEqual([]);
  });

  test('inspects dual-reference-image ZIP bundle read-only with zero network calls and exact asset order', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('read-only archive inspection must never perform network requests');
    });

    try {
      const { workflow, expectedAssetReferences, archiveAssets } = samples.dualReferenceWorkflow;
      expect(getWorkflowAssetReferences(workflow)).toEqual(expectedAssetReferences);

      const entries: Record<string, Uint8Array> = {
        'workflow.json': strToU8(JSON.stringify(workflow)),
        'assets.json': strToU8(JSON.stringify(archiveAssets)),
        'assets/1-compat-ref-a.png': SAMPLE_PNG_BYTES,
        'assets/2-compat-ref-b.png': SAMPLE_PNG_BYTES,
      };
      const zipBytes = zipSync(entries, { level: 0 });
      const inspected = inspectWorkflowArchiveBytes(zipBytes);

      expect(inspected.workflow.id).toBe('wf_compat_dual_ref');
      expect(inspected.references).toEqual(expectedAssetReferences);
      expect(inspected.assets.map((asset) => asset.fileName)).toEqual(['compat-ref-a.png', 'compat-ref-b.png']);
      expect(inspected.assets.map((asset) => asset.url)).toEqual(expectedAssetReferences);
      expect(inspected.assets.every((asset) => asset.bytes.byteLength === SAMPLE_PNG_BYTES.byteLength)).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('projects legacy group-port edges into direct node-to-node connections', () => {
    const { workflow, expectedDirectEdges } = samples.legacyGroupPortsWorkflow;
    const nodes: Node[] = workflow.nodes.map((node: Record<string, unknown>) => ({
      id: String(node.id),
      type: String(node.type),
      position: node.position as { x: number; y: number },
      data: (node.data || {}) as Record<string, unknown>,
      ...((node.ui as Record<string, unknown> | undefined)?.parentId
        ? { parentId: String((node.ui as Record<string, unknown>).parentId) }
        : {}),
    }));
    const edges: Edge[] = workflow.edges;

    const projected = resolveWorkflowConnections(nodes, edges);
    expect(
      projected.map((edge) => ({
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: edge.target,
        targetHandle: edge.targetHandle,
      })),
    ).toEqual(expectedDirectEdges);
  });

  test('detects unresolved local media references in JSON-only workflow sample', () => {
    const { workflow, expectedMissingReferences } = samples.missingAssetsWorkflow;
    expect(getWorkflowAssetReferences(workflow)).toEqual(expectedMissingReferences);
  });

  test('rejects corrupt archive manifests, path traversal entries, and unsupported media types', () => {
    const { workflow, archiveAssets } = samples.dualReferenceWorkflow;

    // 1. Missing assets.json manifest
    const missingManifestZip = zipSync({ 'workflow.json': strToU8(JSON.stringify(workflow)) }, { level: 0 });
    expect(() => inspectWorkflowArchiveBytes(missingManifestZip)).toThrow('工作流包缺少清单');

    // 2. Path traversal entry in ZIP
    const traversalZip = zipSync(
      {
        'workflow.json': strToU8(JSON.stringify(workflow)),
        'assets.json': strToU8(JSON.stringify(archiveAssets)),
        'assets/../evil.png': SAMPLE_PNG_BYTES,
      },
      { level: 0 },
    );
    expect(() => inspectWorkflowArchiveBytes(traversalZip)).toThrow('非法路径');

    // 3. Manifest count mismatch (missing second reference)
    const mismatchZip = zipSync(
      {
        'workflow.json': strToU8(JSON.stringify(workflow)),
        'assets.json': strToU8(JSON.stringify([archiveAssets[0]])),
        'assets/1-compat-ref-a.png': SAMPLE_PNG_BYTES,
      },
      { level: 0 },
    );
    expect(() => inspectWorkflowArchiveBytes(mismatchZip)).toThrow('工作流素材清单不完整');

    // 4. Disallowed file extension in archive manifest
    const badExtManifest = [
      { ...archiveAssets[0], entry: 'assets/1-script.sh', fileName: 'script.sh', type: 'text/plain' },
      archiveAssets[1],
    ];
    const badExtZip = zipSync(
      {
        'workflow.json': strToU8(JSON.stringify(workflow)),
        'assets.json': strToU8(JSON.stringify(badExtManifest)),
        'assets/1-script.sh': strToU8('#!/bin/sh\necho hi'),
        'assets/2-compat-ref-b.png': SAMPLE_PNG_BYTES,
      },
      { level: 0 },
    );
    expect(() => inspectWorkflowArchiveBytes(badExtZip)).toThrow('无效或重复的素材');
  });
});
