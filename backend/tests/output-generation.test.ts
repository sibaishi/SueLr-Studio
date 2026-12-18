import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execute as executeAi } from '../src/engine/nodes/ai/index.ts';
import { execute as executeIo } from '../src/engine/nodes/io.ts';
import { recordGenerationResult } from '../src/engine/nodes/ai/generation-record.ts';
import { FilesRepository } from '../src/modules/files/files.repository.ts';
import { generationValueKey, readOutputGeneration, writeOutputGeneration, type GenerationRecords } from '../src/platform/media/output-generation.ts';
import { localUrlToFilePath } from '../src/platform/media/media-resolver.ts';
import { getProviderAdapter } from '../src/platform/providers/index.ts';
import { getScopedStoragePaths } from '../src/platform/storage/index.ts';
import type { GenerationRecord } from '../../src/shared/types/generation.ts';

test('generation snapshots survive AI → IO → output listing without credentials or current-node drift', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suelr-generation-'));
  const oldRoot = process.env.APP_CONFIG_DIR;
  process.env.APP_CONFIG_DIR = root;
  t.after(() => {
    if (oldRoot === undefined) delete process.env.APP_CONFIG_DIR;
    else process.env.APP_CONFIG_DIR = oldRoot;
    fs.rmSync(root, { recursive: true, force: true });
  });
  t.mock.method(getProviderAdapter(), 'jsonRequest', async () => new Response(Buffer.from('ID3test'), {headers: {'content-type': 'audio/mpeg'}}));
  const generationRecords: GenerationRecords = new Map();
  const config = {runId: 'run-1', generationWorkflowId: 'workflow-1', generationRecords,
    configs: [{id: 'speech', apiKey: 'never-persist-this-key', baseUrl: 'https://speech.example/v1', projectModels: [{modelId: 'test-tts', type: 'audio'}]}]};
  const data = {model: 'speech::test-tts', mode: 'audio', prompt: '再见', voice: 'nova'};
  const generated = await executeAi({id: 'ai-1', data}, {input: '你好'}, config, undefined);
  data.prompt = '后来修改的提示词';
  const output = await executeIo({data: {}}, {input: generated.result, _inputTypes: ['ai']}, config, undefined);
  assert.match(String(output.result), /^\/api\/outputs\/audio\//);
  const repository = new FilesRepository();
  const files = await repository.listGeneratedOutputs();
  assert.equal(files.length, 1);
  const record = files[0].generation;
  assert.ok(record);
  assert.equal(record.prompt, '你好\n再见');
  assert.equal(record.nodeId, 'ai-1');
  assert.equal(record.workflowId, 'workflow-1');
  assert.equal(record.parameters.model, 'speech::test-tts');
  assert.equal(record.parameters.voice, 'nova');
  assert.equal(record.parameters.mode, 'audio');
  assert.ok(!JSON.stringify(record).includes('never-persist-this-key'));
  generationRecords.clear();
  assert.deepEqual((await new FilesRepository().listGeneratedOutputs())[0].generation, record);
  assert.equal(await readOutputGeneration('../escape'), null);
  await writeOutputGeneration(String(files[0].relativePath), {} as never);
  assert.equal((await repository.listGeneratedOutputs())[0].generation, null);
  repository.clearGeneratedOutputs();
  assert.equal(await readOutputGeneration(String(files[0].relativePath)), null);
});

test('generation records replace inline references with byte-identical local files', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suelr-generation-media-'));
  const oldRoot = process.env.APP_CONFIG_DIR;
  process.env.APP_CONFIG_DIR = root;
  t.after(() => {
    if (oldRoot === undefined) delete process.env.APP_CONFIG_DIR;
    else process.env.APP_CONFIG_DIR = oldRoot;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const { uploadsDir, logsDir } = getScopedStoragePaths();
  const existing = Buffer.alloc(1024 * 1024, 1);
  const missing = Buffer.alloc(existing.length, 2);
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, '原始参考.png'), existing);
  const record: GenerationRecord = {
    version: 1,
    runId: 'run-1',
    workflowId: 'workflow-1',
    nodeId: 'ai-1',
    createdAt: 1,
    prompt: '参考图测试',
    references: [
      { url: `data:image/png;base64,${existing.toString('base64')}`, kind: 'image' },
      { url: `data:image/png;base64,${missing.toString('base64')}`, kind: 'image', role: 'mask' },
    ],
    parameters: {},
  };
  const relativePath = 'image/old.png';
  const legacyFile = path.join(logsDir, 'output-generation', `${generationValueKey(relativePath)}.json`);
  fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
  fs.writeFileSync(legacyFile, JSON.stringify(record));

  const [migrated, sameRecord] = await Promise.all([readOutputGeneration(relativePath), readOutputGeneration(relativePath)]);
  assert.ok(migrated);
  assert.deepEqual(sameRecord, migrated);
  assert.equal(migrated.references[0].url, `/api/files/${encodeURIComponent('原始参考.png')}`);
  assert.match(migrated.references[1].url, /^\/api\/files\/workflow-media-[0-9a-f]{64}\.png$/);
  assert.equal(migrated.references[1].role, 'mask');
  for (const [index, bytes] of [existing, missing].entries()) {
    const file = localUrlToFilePath(migrated.references[index].url);
    assert.ok(file);
    assert.deepEqual(fs.readFileSync(file), bytes);
  }
  assert.ok(fs.statSync(legacyFile).size < 1024);
  assert.deepEqual(JSON.parse(fs.readFileSync(legacyFile, 'utf8')), migrated);

  await writeOutputGeneration('image/new.png', record);
  assert.deepEqual(await readOutputGeneration('image/new.png'), migrated);
  assert.equal(fs.readdirSync(uploadsDir).length, 2);
});

test('different nodes producing identical content never get a misleading generation owner', () => {
  const generationRecords: GenerationRecords = new Map();
  const config = {generationRecords, generationNodeId: 'first'};
  const output = {result: ['same-content', 'other-content']};
  assert.equal(recordGenerationResult(output, {prompt: '第一次', mode: 'image', apiKey: 'secret'}, [], {model: 'enabled-model'}, config), output);
  assert.equal(generationRecords.get(generationValueKey('same-content'))?.prompt, '第一次');
  recordGenerationResult({result: 'same-content'}, {prompt: '第二次'}, [], {}, {...config, generationNodeId: 'second'});
  assert.equal(generationRecords.get(generationValueKey('same-content')), null);
  assert.equal(generationRecords.get(generationValueKey('other-content'))?.prompt, '第一次');
});
