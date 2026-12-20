// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { LEGACY_BUILTIN_WORKFLOW_TEMPLATES } from '../src/modules/workflows/legacy-workflow-templates.ts';
import { BUILTIN_WORKFLOW_TEMPLATES } from '../src/modules/workflows/workflow-templates.ts';
import { topoSort, validateWorkflow } from '../src/engine/executor-helpers.ts';
import { NODE_EXECUTORS } from '../src/engine/nodes/index.ts';
import { activePromptFields, promptBindings, promptMentions, referenceIds } from '../../src/shared/workflow/prompt-images.ts';
import { createStorageDir as createRuntimeStorageDir } from './helpers/runtime-test.ts';

const createStorageDir = (name) => createRuntimeStorageDir('workflows', name);

test('workflows service supports CRUD through repository layer', async () => {
  const root = createStorageDir('workflows');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);
  const initialCount = service.list().length;

  const created = service.create({
    name: 'Test Workflow',
    nodes: [{ id: 'node-1', type: 'io', data: {} }],
    edges: [],
  });

  assert.ok(created.id.startsWith('wf_'));
  assert.equal(service.list().length, initialCount + 1);
  assert.equal(service.getById(created.id).name, 'Test Workflow');

  const updated = service.update(created.id, {
    name: 'Updated Workflow',
    nodes: created.nodes,
    edges: created.edges,
  });

  assert.equal(updated.name, 'Updated Workflow');

  const duplicated = service.duplicate(created.id);
  assert.equal(service.list().length, initialCount + 2);
  assert.notEqual(duplicated.id, created.id);

  service.delete(created.id);
  assert.equal(service.list().length, initialCount + 1);
});

test('workflows repository seeds starter workflows only for empty storage', async () => {
  const root = createStorageDir('workflow-templates');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);
  const seeded = service.list();

  assert.equal(seeded.length, 10);
  assert.deepEqual(
    seeded.map(({ id, name, nodeCount }) => [id, name, nodeCount]),
    [
      ['starter_text_to_image', '电商主图双版出图', 8],
      ['starter_image_to_image', '商品棚拍精修验收', 6],
      ['starter_ecom_tryon', '模特换装与多视角', 7],
      ['starter_ecom_detail_kit', '详情页抠图与分层', 7],
      ['starter_ai_chat', '短剧分镜脚本拆解', 5],
      ['starter_drama_character_sheet', '短剧主角定妆试镜', 8],
      ['starter_drama_shot_to_video', '短剧首尾帧与配音', 9],
      ['starter_artist_style_transfer', '风格反推系列创作', 6],
      ['starter_artist_relight_study', '电影布光情绪探索', 7],
      ['starter_artist_concept_upscale', '概念原画精修评图', 8],
    ],
  );
  const supportedTypes = new Set(Object.keys(NODE_EXECUTORS));
  for (const { id } of seeded) {
    const workflow = service.getById(id);
    validateWorkflow(workflow.nodes, workflow.edges, supportedTypes);
    assert.equal(topoSort(workflow.nodes, workflow.edges).length, workflow.nodes.length);
    const aiNodes = workflow.nodes.filter((node) => node.type === 'ai');
    assert.ok(aiNodes.length >= 2, `${id} should have at least 2 AI nodes`);
    assert.ok(aiNodes.every((node) => node.data.model === ''), `${id} must not prefill model`);

    // Verify 28px grid alignment and non-overlapping 280x280 node geometry.
    for (let i = 0; i < workflow.nodes.length; i += 1) {
      const a = workflow.nodes[i];
      assert.equal(a.position.x % 28, 0, `${id}:${a.id} x aligned to 28px grid`);
      assert.equal(a.position.y % 28, 0, `${id}:${a.id} y aligned to 28px grid`);
      for (let j = i + 1; j < workflow.nodes.length; j += 1) {
        const b = workflow.nodes[j];
        const overlaps =
          Math.abs(a.position.x - b.position.x) < 280 && Math.abs(a.position.y - b.position.y) < 280;
        assert.equal(overlaps, false, `${id}: ${a.id} overlaps ${b.id}`);
      }
    }

    // Verify prompt references and inputOrder IDs resolve cleanly out of the box.
    const edgeById = new Map(workflow.edges.map((edge) => [edge.id, edge]));
    const nodeById = new Map(workflow.nodes.map((node) => [node.id, node]));
    for (const aiNode of aiNodes) {
      const inputOrder = aiNode.data.inputOrder;
      if (inputOrder && typeof inputOrder === 'object') {
        for (const edgeIds of Object.values(inputOrder)) {
          for (const edgeId of edgeIds) {
            const matched = edgeById.get(edgeId);
            assert.ok(matched && matched.target === aiNode.id, `${id}:${aiNode.id} invalid inputOrder ${edgeId}`);
          }
        }
      }
      const incoming = workflow.edges.filter((edge) => edge.target === aiNode.id);
      const slots = incoming.flatMap((edge) => {
        const src = nodeById.get(edge.source);
        if (!src) return [];
        if (src.type === 'io') {
          return src.data.text ? [{ type: 'text', id: `${edge.id}/text` }] : [];
        }
        const mode = String(src.data.mode || 'chat');
        const type = mode === 'chat' ? 'text' : mode === 'video' ? 'video' : mode === 'audio' ? 'audio' : 'image';
        return [{ type, id: edge.id }];
      });
      const ids = referenceIds(slots);
      for (const field of activePromptFields(aiNode.data)) {
        const mentions = promptMentions(String(aiNode.data[field] || ''), promptBindings(aiNode.data, field), ids);
        for (const mention of mentions) {
          assert.ok(mention.number > 0, `${id}:${aiNode.id} has unresolved mention ${mention.token} in ${field}`);
        }
      }
    }
  }

  const secondRepository = new WorkflowsRepository();
  const secondService = new WorkflowsService(secondRepository);
  assert.equal(secondService.list().length, BUILTIN_WORKFLOW_TEMPLATES.length);
});

test('workflows repository upgrades an untouched starter (ai or legacy aiV3) without replacing an edited or deleted starter', async () => {
  const root = createStorageDir('workflow-templates-upgrade');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const workflowsDir = path.join(root, 'workflows');
  fs.mkdirSync(workflowsDir, { recursive: true });
  const original = structuredClone(LEGACY_BUILTIN_WORKFLOW_TEMPLATES.find((t) => t.id === 'starter_text_to_image' && t.nodes.some((n) => n.type === 'ai')));
  const legacyV3 = structuredClone(LEGACY_BUILTIN_WORKFLOW_TEMPLATES.find((t) => t.id === 'starter_image_to_image' && t.nodes.some((n) => n.type === 'aiV3')));
  const edited = structuredClone(LEGACY_BUILTIN_WORKFLOW_TEMPLATES.find((t) => t.id === 'starter_ai_chat' && t.nodes.some((n) => n.type === 'ai')));
  edited.nodes[0].data.text = '我保存在旧模板里的文本';
  const originalPath = path.join(workflowsDir, `${original.id}.json`);
  const legacyV3Path = path.join(workflowsDir, `${legacyV3.id}.json`);
  const editedPath = path.join(workflowsDir, `${edited.id}.json`);
  fs.writeFileSync(originalPath, JSON.stringify(original));
  fs.writeFileSync(legacyV3Path, JSON.stringify(legacyV3));
  fs.writeFileSync(editedPath, JSON.stringify(edited));

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const repository = new WorkflowsRepository();
  assert.equal(repository.read(original.id).workflow.name, '电商主图双版出图');
  assert.equal(repository.read(legacyV3.id).workflow.name, '商品棚拍精修验收');
  assert.equal(fs.readFileSync(editedPath, 'utf8'), JSON.stringify(edited));
  assert.deepEqual(
    repository.list().map((workflow) => workflow.id).sort(),
    [edited.id, legacyV3.id, original.id].sort(),
  );

  const upgraded = fs.readFileSync(originalPath, 'utf8');
  new WorkflowsRepository();
  assert.equal(fs.readFileSync(originalPath, 'utf8'), upgraded);
});

test('workflows repository does not seed starter workflows over existing user files', async () => {
  const root = createStorageDir('workflow-templates-existing');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const workflowsDir = path.join(root, 'workflows');
  fs.mkdirSync(workflowsDir, { recursive: true });
  fs.writeFileSync(path.join(workflowsDir, 'custom.json'), JSON.stringify({
    id: 'custom',
    name: 'Custom Workflow',
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    nodes: [{ id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: { content: 'mine' } }],
    edges: [],
    settings: {},
  }));

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);

  assert.deepEqual(service.list().map((workflow) => workflow.id), ['custom']);
});

test('workflows service rejects unsupported node types', async () => {
  const root = createStorageDir('workflow-invalid-node');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);

  assert.throws(() => {
    service.create({
      id: 'wf_invalid',
      name: 'Invalid Workflow',
      nodes: [{ id: 'node-1', type: 'unknownNode', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      settings: {},
    });
  }, /不支持的节点类型/);
});

test('workflow update keeps createdAt stable', async () => {
  const root = createStorageDir('workflow-created-at');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);

  const created = service.create({
    id: 'wf_created_at',
    name: 'CreatedAt Workflow',
    nodes: [{ id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: {} }],
    edges: [],
    settings: {},
  });

  const updated = service.update(created.id, {
    name: 'CreatedAt Workflow Updated',
    nodes: created.nodes,
    edges: created.edges,
    settings: created.settings,
  });

  assert.equal(updated.createdAt, created.createdAt);
});

test('workflow import/export round-trip keeps structure stable', async () => {
  const root = createStorageDir('workflow-roundtrip');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);

  const created = service.create({
    id: 'wf_roundtrip',
    name: 'Round Trip Workflow',
    nodes: [{ id: 'node-1', type: 'io', position: { x: 16, y: 24 }, data: { content: 'hello' } }],
    edges: [],
    settings: {},
  });

  const exported = service.export(created.id);
  const imported = service.import(exported, { generateNewId: true });

  assert.equal(imported.report.result, 'imported_with_warnings');
  assert.equal(imported.workflow.name, created.name);
  assert.equal(imported.workflow.nodes.length, created.nodes.length);
  assert.equal(imported.workflow.nodes[0].type, created.nodes[0].type);
  assert.equal(imported.workflow.nodes[0].data.content, 'hello');
});

test('workflow import supports preserve id conflict and overwrite mode', async () => {
  const root = createStorageDir('workflow-import-conflict');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);

  service.create({
    id: 'wf_conflict',
    name: 'Existing Workflow',
    nodes: [{ id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: { content: 'old' } }],
    edges: [],
    settings: {},
  });

  assert.throws(() => {
    service.import({
      id: 'wf_conflict',
      name: 'Imported Workflow',
      version: 1,
      createdAt: 1,
      updatedAt: 1,
      nodes: [{ id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: { content: 'new' } }],
      edges: [],
      settings: {},
    }, { mode: 'preserve_id' });
  }, /已存在/);

  const overwritten = service.import({
    id: 'wf_conflict',
    name: 'Imported Workflow',
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    nodes: [{ id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: { content: 'new' } }],
    edges: [],
    settings: {},
  }, { mode: 'overwrite' });

  assert.equal(overwritten.workflow.id, 'wf_conflict');
  assert.equal(overwritten.workflow.name, 'Imported Workflow');
  assert.ok(overwritten.report.warnings.some((warning) => warning.includes('已覆盖现有工作流')));
});

test('workflow import migrates historical version and reports applied migration', async () => {
  const root = createStorageDir('workflow-import-migration');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);

  const legacyWorkflow = {
    id: 'wf_legacy',
    name: 'Legacy Workflow',
    version: 0,
    createdAt: 1,
    updatedAt: 1,
    nodes: [
      { id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: { content: 'legacy' } },
      { id: 'node-ai', type: 'aiV3', position: { x: 20, y: 0 }, data: { label: '我的 AI', mode: 'image' } },
    ],
    edges: [{ id: 'edge-1', source: 'node-1', target: 'node-ai', sourceHandle: 'result', targetHandle: 'input' }],
    settings: {},
  };
  repository.save('wf_legacy_on_disk', { ...legacyWorkflow, id: 'wf_legacy_on_disk' });
  const opened = service.getById('wf_legacy_on_disk');
  assert.equal(opened.nodes[1].type, 'ai');
  assert.equal(JSON.parse(fs.readFileSync(repository.getFilePath('wf_legacy_on_disk'), 'utf8')).nodes[1].type, 'aiV3');

  const { createExecutionSnapshot } = await import('../src/modules/execution/execution-snapshot.ts');
  const snapshot = createExecutionSnapshot({ draftWorkflow: legacyWorkflow });
  assert.equal(snapshot.nodes[1].type, 'ai');

  const imported = service.import(legacyWorkflow, { mode: 'preserve_id' });
  assert.equal(imported.workflow.nodes[1].type, 'ai');
  assert.equal(imported.workflow.nodes[1].data.label, '我的 AI');
  assert.deepEqual(imported.workflow.edges, legacyWorkflow.edges);
  assert.equal(JSON.parse(fs.readFileSync(repository.getFilePath(legacyWorkflow.id), 'utf8')).nodes[1].type, 'ai');

  assert.equal(imported.workflow.version, 1);
  assert.deepEqual(imported.report.appliedMigrations, []);
  assert.equal(imported.report.sourceVersion, 1);
  assert.equal(imported.report.targetVersion, 1);
  assert.equal(imported.report.result, 'imported');
});

test('workflow import rejects future version and unknown node type with structured errors', async () => {
  const root = createStorageDir('workflow-import-validation');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const { WorkflowsRepository } = await import(`../src/modules/workflows/workflows.repository.ts?test=${Date.now()}`);
  const { WorkflowsService } = await import(`../src/modules/workflows/workflows.service.ts?test=${Date.now()}`);

  const repository = new WorkflowsRepository();
  const service = new WorkflowsService(repository);

  assert.throws(() => {
    service.import({
      id: 'wf_future',
      name: 'Future Workflow',
      version: 99,
      createdAt: 1,
      updatedAt: 1,
      nodes: [{ id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      settings: {},
    }, { mode: 'preserve_id' });
  }, /暂不支持导入版本 99 的工作流/);

  assert.throws(() => {
    service.import({
      id: 'wf_unknown_node',
      name: 'Unknown Node Workflow',
      version: 1,
      createdAt: 1,
      updatedAt: 1,
      nodes: [{ id: 'node-1', type: 'unknownNode', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      settings: {},
    }, { mode: 'preserve_id' });
  }, /不支持的节点类型: unknownNode/);
});

test('workflow library preserves unreadable documents and lists healthy workflows', async () => {
  const { workflowsRepository } = await import('../src/modules/workflows/workflows.repository.ts');
  const { WorkflowsService } = await import('../src/modules/workflows/workflows.service.ts');
  const service = new WorkflowsService(workflowsRepository);
  const created = service.create({
    id: 'wf_recovery_test',
    name: 'Recovery Test',
    nodes: [],
    edges: [],
  });
  const corruptPath = workflowsRepository.getFilePath('wf_corrupt');
  const invalidPath = workflowsRepository.getFilePath('wf_invalid');
  const initialCount = service.list().length;
  fs.writeFileSync(corruptPath, '{"incomplete":');
  fs.writeFileSync(invalidPath, 'null');

  try {
    const entries = service.list();
    assert.ok(entries.some((workflow) => workflow.id === created.id));
    assert.equal(entries.length, initialCount);
    assert.equal(fs.readFileSync(corruptPath, 'utf8'), '{"incomplete":');
    assert.equal(fs.readFileSync(invalidPath, 'utf8'), 'null');
  } finally {
    fs.rmSync(corruptPath, { force: true });
    fs.rmSync(invalidPath, { force: true });
    service.delete(created.id);
  }
});
