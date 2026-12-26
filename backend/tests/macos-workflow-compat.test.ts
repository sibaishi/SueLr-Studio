import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { exportWorkflowDocument, importWorkflowDocument } from '../src/modules/workflows/workflows.import-export.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const samplesPath = path.resolve(__dirname, '../../tests/contracts/macos-workflow-compat.samples.json');
const samples = JSON.parse(fs.readFileSync(samplesPath, 'utf8'));

test('backend import/export preserves basic JSON workflow structure and Chinese labels', () => {
  const { workflow, report } = importWorkflowDocument(samples.basicJsonWorkflow, { mode: 'preserve_id' });
  const typedWorkflow = workflow as Record<string, unknown>;
  assert.equal(report.result, 'imported');
  assert.equal(typedWorkflow.id, 'wf_compat_basic_json');
  assert.equal(typedWorkflow.name, '基础对话流程样本');

  const exported = exportWorkflowDocument(workflow);
  assert.equal((exported.nodes as unknown[]).length, 3);
  assert.equal((exported.edges as unknown[]).length, 2);
});

test('backend import/export preserves dual-reference attachment order and promptRefs bindings', () => {
  const source = samples.dualReferenceWorkflow.workflow;
  const { workflow } = importWorkflowDocument(source, { mode: 'preserve_id' });
  const exported = exportWorkflowDocument(workflow) as {
    nodes: Array<{ id: string; data: { files?: Array<{ id: string; url: string }>; promptRefs?: unknown[] } }>;
  };

  const ioNode = exported.nodes.find((node) => node.id === 'io_refs');
  assert.ok(ioNode);
  assert.deepEqual(
    ioNode.data.files?.map((file) => [file.id, file.url]),
    [
      ['file_ref_a', '/api/files/compat-ref-a.png'],
      ['file_ref_b', '/api/files/compat-ref-b.png'],
    ],
  );

  const aiNode = exported.nodes.find((node) => node.id === 'ai_img_merge');
  assert.ok(aiNode);
  assert.deepEqual(aiNode.data.promptRefs, source.nodes[1].data.promptRefs);
});

test('backend import/export preserves legacy group hierarchy and unknown extension fields', () => {
  const legacyResult = importWorkflowDocument(samples.legacyGroupPortsWorkflow.workflow, { mode: 'preserve_id' });
  const legacyNodes = (legacyResult.workflow as Record<string, unknown>).nodes as Array<{
    id: string;
    ui?: { parentId?: string };
  }>;
  const childNode = legacyNodes.find((node) => node.id === 'ai_inside');
  assert.equal(childNode?.ui?.parentId, 'group_1');

  const unknownResult = importWorkflowDocument(samples.unknownFieldsWorkflow, { mode: 'preserve_id' });
  const exportedUnknown = exportWorkflowDocument(unknownResult.workflow) as {
    nodes: Array<{ data: Record<string, unknown> }>;
    settings: Record<string, unknown>;
    metadata: Record<string, unknown>;
  };

  assert.equal(exportedUnknown.nodes[0]?.data?.xFutureNodeBadge, 'beta-tag');
  assert.deepEqual(exportedUnknown.nodes[0]?.data?.xNestedExt, { priority: 2, flags: ['keep-me'] });
  assert.equal(exportedUnknown.settings?.xCustomGridDensity, 16);
  assert.deepEqual(exportedUnknown.metadata, { originClient: 'electron-2.1.14', xCustomRevision: 42 });
});
