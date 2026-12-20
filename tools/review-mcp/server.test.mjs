import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { WebSocket } from 'ws';
import { once } from 'node:events';

test('stdio only offers review tools and binds one same-origin editor', async (t) => {
  const client = new Client({ name: 'phonia-test', version: '1' });
  const port = '47933';
  const url = 'http://127.0.0.1:' + port;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./server.mjs', import.meta.url))],
    env: { ...process.env, PHONIA_PORT: port }
  });
  await client.connect(transport);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'editor_controls',
    'editor_request_control',
    'label_context',
    'label_preflight',
    'label_propose_batch',
    'label_revise_draft',
    'review_ask',
    'review_evidence',
    'review_item',
    'review_list',
    'review_messages',
    'review_note',
    'review_propose',
    'review_reply',
    'review_scan',
    'review_status'
  ]);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const disconnected = await call('review_status');
  assert.equal(disconnected.structuredContent.connected, false);
  assert.deepEqual(disconnected.structuredContent, JSON.parse(disconnected.content[0].text));
  const addr = url.replace('http', 'ws') + '/_review';
  const bad = new WebSocket(addr, { origin: 'https://unrelated.invalid' });
  await assert.rejects(once(bad, 'open'), /403/);
  const ws = new WebSocket(addr, { origin: url });
  await once(ws, 'open');
  t.after(() => ws.terminate());
  const other = new WebSocket(addr, { origin: url });
  await assert.rejects(once(other, 'open'), /403/);
  const clip = 'b8ecdaf2-bf2b-4d1f-a28d-f91989353c76';
  const requests = [];
  ws.on('message', (data) => {
    const req = JSON.parse(data);
    requests.push(req.method);
    ws.send(JSON.stringify({ id: req.id, result: { clip, connected: true } }));
  });
  assert.equal(JSON.parse((await call('review_status')).content[0].text).clip, clip);
  const invalid = await call('review_propose', {
    clip,
    reason: 'test',
    proposal: { time_sec: 1, kind: 'drop', strength: 7 }
  });
  assert.equal(invalid.isError, true);
  const forged = await call('review_propose', {
    clip,
    reason: 'test',
    proposal: { time_sec: 1, kind: 'drop', status: 'approved' }
  });
  assert.equal(forged.isError, true);
  const draft = { reason: 'pitch drop', proposal: { time_sec: 1, kind: 'drop' } };
  for (const entries of [
    [],
    Array(41).fill(draft),
    [{ ...draft, status: 'approved' }],
    [{ ...draft, proposal: { ...draft.proposal, status: 'approved' } }]
  ]) {
    assert.equal((await call('label_propose_batch', { clip, entries })).isError, true);
  }
  for (const [start_sec, end_sec] of [[0, 31], [1, 0], [1, 1]]) {
    assert.equal((await call('label_context', { clip, start_sec, end_sec })).isError, true);
  }
  const id = '7b632ca0-6158-44e8-a1b9-e6feb91fc4df';
  const revision = { clip, id, expected_revision: 0, ...draft };
  for (const args of [
    { ...revision, expected_revision: -1 },
    { ...revision, status: 'approved' },
    { ...revision, proposal: { ...revision.proposal, approved: true } }
  ]) {
    assert.equal((await call('label_revise_draft', args)).isError, true);
  }
  for (const band of [{ low_hz: 2000, high_hz: 100 }, { low_hz: 2000 }]) {
    assert.equal((await call('label_context', { clip, start_sec: 0.1, end_sec: 1, band })).isError, true);
  }
  const evidenceTool = tools.find((item) => item.name === 'review_evidence');
  assert.equal(evidenceTool.annotations.readOnlyHint, true);
  for (const args of [{ clip }, { clip, message_id: id, start_sec: 0 }]) {
    assert.equal((await call('review_evidence', args)).isError, true);
  }
  assert.deepEqual(requests, ['review_status']);
  assert.equal((await call('label_context', { clip, start_sec: 0.1, end_sec: 1.4 })).isError, undefined);
  assert.equal((await call('label_propose_batch', { clip, entries: [draft] })).isError, undefined);
  assert.equal((await call('label_revise_draft', revision)).isError, undefined);
  assert.equal((await call('review_evidence', { clip, message_id: id })).isError, undefined);
  assert.deepEqual(requests, ['review_status', 'label_context', 'label_propose_batch', 'label_revise_draft', 'review_evidence']);
  const closing = once(ws, 'close');
  ws.close();
  const statusDuringDisconnect = await call('review_status');
  assert.equal(statusDuringDisconnect.isError, undefined);
  assert.equal(typeof statusDuringDisconnect.structuredContent.connected, 'boolean');
  await closing;
  assert.equal((await call('review_status')).structuredContent.connected, false);
  const reopened = new WebSocket(addr, { origin: url });
  await once(reopened, 'open');
  t.after(() => reopened.terminate());
  reopened.on('message', (data) => {
    const req = JSON.parse(data);
    reopened.send(JSON.stringify({ id: req.id, result: { clip, connected: true } }));
  });
  assert.equal((await call('review_status')).structuredContent.connected, true);
});
