import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium, expect as base } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const here = (s) => fileURLToPath(new URL(s, import.meta.url));
const expect = base.configure({ timeout: 20000 });
const client = new Client({ name: 'review-integration', version: '1' });
const port = '47934';
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [here('./server.mjs')],
  env: { ...process.env, PHONIA_PORT: port }
});
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) throw Error(r.content[0].text);
  return JSON.parse(r.content[0].text);
};
await client.connect(transport);
let browser, page;
try {
  browser = await chromium.launch({
    channel: process.env.PHONIA_BROWSER || undefined,
    executablePath: process.env.PHONIA_BROWSER_EXECUTABLE || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.stack || e.message);
  });
  const tid = (id) => page.getByTestId(id);
  const btn = (id) => tid('review-' + id);
  const click = async (id) => btn(id).click();
  const shot = async (name, full = false) => {
    if (process.env.PHONIA_SCREENSHOTS) {
      await page.waitForTimeout(150);
      const opts = { path: here('../../target/review-' + name + '.png') };
      if (full) await page.screenshot(opts);
      else await btn('desk').screenshot(opts);
    }
  };
  const download = async (id) => {
    const [d] = await Promise.all([page.waitForEvent('download'), click(id)]);
    return JSON.parse(await readFile(await d.path(), 'utf8'));
  };
  await page.addInitScript(() => localStorage.setItem('phonia:key-mode', 'phonia'));
  await page.goto('http://127.0.0.1:' + port + '/?app=1');
  await tid('folder-input').setInputFiles(here('../../tests/fixtures/audio/arctic_bdl_a0001.wav'));
  await tid('corpus-row').first().click();
  const pane = tid('tier-pane');
  await expect(pane).toHaveAttribute('data-undo-depth', '2', { timeout: 90000 });
  await click('toggle');
  await click('connect');
  await expect(btn('connect')).toHaveText('MCP 연결 해제');
  const { clip } = await call('review_status');
  const propose = (proposal) =>
    call('review_propose', {
      clip,
      proposal,
      reason: '음량이 급격히 올라갑니다. 자음 소리와 강세를 구분해 주세요.'
    });
  await assert.rejects(propose({ time_sec: 999, kind: 'scoop' }));
  await propose({ start_sec: 1, end_sec: 1.5, text: '가사', register: 'chest' });
  const point = { time_sec: 0.72, kind: 'stress_secondary', label: '첫 박', strength: 0.7 };
  const context = await call('label_context', { clip, start_sec: 0.2, end_sec: 1.8 });
  assert.deepEqual(context.range, { start_sec: 0.2, end_sec: 1.8 });
  assert.ok(context.measurements.rms > 0);
  assert.ok(context.measurements.f0MeanHz > 0);
  assert.ok(context.pitch.some((frame) => frame.f0_hz > 0));
  assert.ok(context.pitch.length <= 256);
  assert.ok(context.drafts.some((row) => row.status === 'pending'));
  await assert.rejects(call('label_context', { clip, start_sec: 0, end_sec: 29 }));
  const batch = (entries) => call('label_propose_batch', { clip, entries });
  const entry = (proposal) => ({ proposal, reason: '음정 변화와 강세 후보' });
  await assert.rejects(batch([entry(point), entry({ time_sec: 999, kind: 'drop' })]));
  assert.equal((await call('review_list', { clip })).total, 1);
  const entries = [entry(point), entry({ time_sec: 2, kind: 'drop' })];
  const proposed = await batch(entries);
  assert.equal(proposed.added, 2);
  assert.equal(proposed.ids.length, 2);
  assert.equal((await call('review_item', { clip, id: proposed.ids[0] })).status, 'pending');
  assert.deepEqual((await batch(entries)).ids, []);
  const pointId = proposed.ids[0];
  const revise = (id, expected_revision, proposal) => call('label_revise_draft', {
    clip, id, expected_revision, proposal, reason: 'MCP 초안 재분석'
  });
  const draftBefore = await call('review_item', { clip, id: pointId });
  assert.equal(draftBefore.revisable, true);
  await assert.rejects(revise(pointId, 0, { time_sec: 2, kind: 'drop' }), /duplicate/i);
  const revised = await revise(pointId, 0, { ...point, strength: 0.62 });
  assert.deepEqual([revised.id, revised.revision, revised.status], [pointId, 1, 'pending']);
  await assert.rejects(revise(pointId, 0, point), /revision/i);
  assert.equal((await call('review_list', { clip })).total, 3);
  await expect(btn('export')).toBeDisabled();
  console.log('PASS measured context, atomic agent batch, dedup, pending-only proposals');
  const list = await call('review_list', { clip });
  assert.equal(list.total, 3);
  const id = list.items[0].id;
  assert.equal((await call('review_status')).activeId, list.items[1].id);
  assert.equal(
    (await call('review_ask', { clip, id, question: '첫 박은 주강세로 들리나요?' })).queued,
    true
  );
  assert.equal((await call('review_status')).activeId, list.items[1].id);
  await assert.rejects(revise(pointId, 1, point), /protected/i);
  await expect(btn('request')).toContainText('첫 박은 주강세로 들리나요?');
  await expect(btn('request')).toContainText('0.720');
  await shot('request-preview', true);
  await click('request');
  const card = btn('task-card');
  await expect(card).toContainText('AI 검수 요청');
  await expect(card).toContainText('사람 검수 필요');
  await expect(card).toContainText('첫 박은 주강세로 들리나요?');
  await expect(card).toContainText('첫 박');
  await expect(btn('locator')).toBeVisible();
  await shot('request-active', true);
  await click('locator');
  await expect(tid('editor')).toHaveAttribute('data-cursor-time', '0.720000');
  await expect(btn('desk').locator('.vocal-inspector')).toHaveCount(0);
  await btn('locator').evaluate((button) => button.blur());
  await page.keyboard.press('0');
  await expect(tid('editor')).toHaveAttribute(
    'data-visible-end', (await call('review_status')).duration_sec.toFixed(6)
  );
  await expect(btn('export')).toBeDisabled();
  await expect(btn('flag')).toContainText('0.720');
  const draw = async (mode, x0, y0, x1, y1) => {
    const rect = await tid('selection-layer-' + mode).boundingBox();
    assert.ok(rect && rect.height > 20);
    await page.mouse.move(rect.x + rect.width * x0, rect.y + rect.height * y0);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width * x1, rect.y + rect.height * y1, { steps: 8 });
    await page.mouse.up();
  };
  const readChat = (after = 0, wait_seconds = 0) =>
    call('review_messages', { clip, after, wait_seconds });
  const first = await readChat();
  assert.equal(first.messages[0].author, 'ai');
  await assert.rejects(
    call('review_reply', { clip, reply_to: first.messages[0].id, text: 'test' })
  );
  const clipDuration = (await call('review_status')).duration_sec;
  await draw('box', 0.15, 0.25, 0.33, 0.7);
  const selectionStatus = await call('review_status');
  const selected = selectionStatus.selection;
  assert.equal(selected.type, 'box');
  assert.ok(Math.abs(selected.start_sec - clipDuration * 0.15) < 0.01);
  const measured = await call('label_context', {
    clip, start_sec: selected.start_sec, end_sec: selected.end_sec,
    band: { low_hz: selected.low_hz, high_hz: selected.high_hz }
  });
  assert.deepEqual(measured.band, { low_hz: selected.low_hz, high_hz: selected.high_hz });
  assert.ok(Number.isFinite(measured.measurements.bandEnergyDb));
  await assert.rejects(call('label_context', {
    clip, start_sec: selected.start_sec, end_sec: selected.end_sec,
    band: { low_hz: 0, high_hz: 100000 }
  }), /Nyquist/);

  await click('box');
  await expect(btn('attached')).toContainText('Hz');
  await btn('input').fill('이 사각형 안의 소리가 기식인가요?');
  assert.equal((await readChat(first.after)).messages.length, 0);
  const pendingChat = readChat(first.after, 10);
  await click('send');
  const incoming = await pendingChat;
  const human = incoming.messages[0];
  assert.equal(human.itemId, id);
  assert.equal(human.mark.type, 'box');
  assert.ok(Math.abs(human.mark.start_sec - clipDuration * 0.15) < 0.01);
  assert.ok(Math.abs(human.mark.end_sec - clipDuration * 0.33) < 0.01);
  assert.ok(Math.abs(human.mark.low_hz - 1500) < 35 && Math.abs(human.mark.high_hz - 3750) < 35);
  console.log('PASS exact signal location', human.mark);
  await call('review_reply', {
    clip,
    reply_to: human.id,
    text: '표시한 대역에서 자음 뒤의 숨소리가 이어지는지 확인해 주세요.'
  });
  await expect(btn('desk')).toContainText('자음 뒤의 숨소리');
  await shot('chat', true);
  await btn('spectrum').selectOption('small');
  await shot('small', true);
  await btn('spectrum').selectOption('hidden');
  await expect(tid('spectrogram-canvas')).not.toBeVisible();
  await draw('time', 0.68, 0.4, 0.68, 0.4);
  await click('pin');
  await btn('input').fill('제가 들은 강세는 여기예요.');
  await click('send');
  const boxEvidence = await call('review_evidence', { clip, message_id: human.id });
  assert.deepEqual(boxEvidence.mark, human.mark);
  assert.equal(boxEvidence.band.low_hz, human.mark.low_hz);
  assert.equal(boxEvidence.band.high_hz, human.mark.high_hz);
  assert.ok(boxEvidence.range.start_sec < human.mark.start_sec);
  assert.ok(boxEvidence.range.end_sec > human.mark.end_sec);
  assert.equal(boxEvidence.envelope.scope, 'full_band');
  const pointChat = (await readChat(incoming.after)).messages.at(-1);
  assert.equal(pointChat.mark.type, 'point');
  const pointEvidence = await call('review_evidence', { clip, message_id: pointChat.id });
  assert.ok(pointEvidence.range.start_sec < pointChat.mark.time_sec);
  assert.ok(pointEvidence.range.end_sec > pointChat.mark.time_sec);
  assert.ok(pointChat.mark.time_sec > 2);
  await btn('message').filter({ hasText: '기식인가요?' }).first().locator('button').click();
  await expect(btn('spectrum')).toHaveValue('full');
  await expect(tid('selection-layer-box').getByTestId('selection-box')).toBeVisible();
  await draw('time', 0.35, 0.4, 0.47, 0.4);
  await click('box');
  await click('send');
  assert.equal((await readChat()).messages.at(-1).mark.type, 'range');
  await click('tags');
  console.log('PASS chat long poll, box, point, range, recall, spectrum');
  await click('play');
  await expect
    .poll(async () => Number(await tid('editor').getAttribute('data-cursor-time')))
    .toBeGreaterThan(0.25);
  await shot('editor', true);
  await shot('point');
  await click('edit-toggle');
  await btn('desk').locator('.chip').filter({ hasText: '주강세' }).click();
  await btn('desk').getByPlaceholder('수정하거나 보류한 이유').fill('직접 듣고 수정');
  await click('approve');
  const reviewed = await call('review_item', { clip, id });
  assert.equal(reviewed.status, 'approved');
  assert.equal(reviewed.revisable, false);
  await assert.rejects(revise(pointId, 1, point), /protected/i);
  assert.match(reviewed.edited, /acc=stress_primary/);
  assert.equal(reviewed.note, '직접 듣고 수정');
  await assert.rejects(call('review_ask', { clip, id, question: '바꿀까요?' }));
  await expect(card).toContainText('AI 라벨 초안');
  await expect(btn('desk').locator('.vocal-inspector')).toHaveCount(0);
  await click('edit-toggle');
  await btn('desk').locator('.tag-nav button').filter({ hasText: '품질' }).click();
  await btn('desk').locator('.chip').filter({ hasText: 'F0 오류' }).click();
  await expect(btn('desk').locator('.tag-nav')).toContainText('F0 오류');
  const humanTarget = (await call('review_status')).activeId;
  await assert.rejects(revise(humanTarget, 0, { start_sec: 1, end_sec: 1.5, text: 'overwrite' }), /protected/i);
  await shot('interval', true);
  await click('defer');
  await click('reject');
  await expect(btn('export')).toBeDisabled();
  await click('deferred');
  await click('approve');
  await expect(btn('export')).toBeEnabled();
  const result = await download('export');
  assert.equal(result.audio_path, 'arctic_bdl_a0001.wav');
  assert.equal(result.points.length, 1);
  assert.equal(result.points[0].attrs.kind, 'stress_primary');
  assert.equal(result.intervals[0].attrs.register, 'chest');
  assert.equal(result.intervals.length, 1);
  assert.deepEqual(result.intervals[0].attrs.qc_flags, ['pitch_err']);
  const log = await download('log');
  assert.equal(log.items.length, 3);
  assert.deepEqual(log.counts, { pending: 0, approved: 2, rejected: 1, deferred: 0 });
  assert.equal((await call('review_status')).ready, true);
  await expect(pane).toHaveAttribute('data-tier-count', '0');
  await expect(pane).toHaveAttribute('data-undo-depth', '2');
  console.log(
    'PASS SDK session, validation, dedup, playback, correction, decision gate, export, unchanged tiers'
  );
  await click('connect');
  await expect.poll(async () => (await call('review_status')).connected).toBe(false);
  await click('connect');
  await expect(btn('connect')).toHaveText('MCP 연결 해제');
  await assert.rejects(call('review_scan', { clip }));
  const fresh = await call('review_status');
  const scanned = await call('review_scan', { clip: fresh.clip, scope: 'all' });
  assert.ok(scanned.added > 0);
  assert.equal((await call('review_scan', { clip: fresh.clip, scope: 'all' })).added, 0);
  await expect(btn('export')).toBeDisabled();
  await expect(pane).toHaveAttribute('data-tier-count', '0');
  console.log('PASS session isolation, review_scan, repeat scan, candidates', scanned.added);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);
  await shot('mobile', true);
  const approval = await btn('approve').boundingBox();
  assert.ok(approval && approval.y + approval.height < 780);
  const waveRect = await tid('selection-layer-time').boundingBox();
  assert.ok(waveRect && waveRect.height > 28);
  await click('list');
  await expect(btn('pending')).toBeVisible();
  await click('tags');
  await expect(btn('approve')).toBeInViewport();
  await expect(btn('task-card')).toBeInViewport();
  await expect(btn('play')).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await click('toggle');
  await tid('back-corpus').click();
  await tid('corpus-row').first().click();
  await expect(btn('toggle')).toContainText(String(scanned.added));
  await click('toggle');
  await expect(btn('connect')).toHaveText('MCP 연결');
  const restored = await download('log');
  assert.equal(restored.items.find((i) => i.id === id).note, '직접 듣고 수정');
  assert.equal(restored.counts.approved, 2);
  assert.deepEqual(restored.messages.find((m) => m.id === human.id).mark, human.mark);
  console.log('PASS selection preserved, explicit question switch, reopen and restore');
  await click('toggle');
  await tid('add-interval-tier').click();
  await expect(pane).toHaveAttribute('data-tier-count', '1');
  await expect(tid('tier-name-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await pane.focus();
  await page.keyboard.press('1');
  await page.keyboard.press('Enter');
  await tid('label-editor').fill('ka');
  await page.keyboard.press('Enter');
  await expect(tid('interval').first()).toHaveAttribute('data-label', 'ka');
  const sourceState = await pane.getAttribute('data-state-hash');
  await click('toggle');
  await click('connect');
  await expect(btn('connect')).toHaveText('MCP 연결 해제');
  const sourceSession = (await call('review_status')).clip;
  const read = await call('label_context', { clip: sourceSession, start_sec: 0.2, end_sec: 0.8 });
  assert.ok(read.labels.some((row) => row.label === 'ka' && row.start_sec <= 0.2 && row.end_sec >= 0.8));
  await expect(pane).toHaveAttribute('data-state-hash', sourceState);
  await expect(btn('active-label')).toContainText('ka');
  await click('active-label-attach');
  await expect(btn('input')).toHaveValue(/ka/);
  await expect(btn('attached')).toContainText('0.000');
  await click('send');
  const attachedLabel = (await call('review_messages', { clip: sourceSession })).messages
    .findLast((m) => m.author === 'human' && m.text.includes('이 라벨과 경계를 확인해 주세요.'));
  assert.ok(attachedLabel);
  assert.equal(attachedLabel.mark.type, 'range');
  assert.equal(attachedLabel.mark.start_sec, 0);
  assert.ok(attachedLabel.mark.end_sec > 0.8);
  const controls = await call('editor_controls', { clip: sourceSession });
  assert.equal(controls.key_mode, 'phonia');
  assert.ok(controls.controls.some(c => c.id === 'fitFile' && c.keys.includes('0')));
  assert.ok(controls.controls.some(c => c.id === 'removeTier' && c.ai === 'human_only'));
  assert.ok(controls.fixed_shortcuts.some(c => c.keys.includes('Alt+← / →')));
  const beforeView = await tid('editor').getAttribute('data-visible-end');
  const command = await call('editor_request_control', { clip: sourceSession, action: 'zoomIn' });
  assert.equal(command.status, 'pending');
  await expect(btn('control-request')).toBeVisible();
  await expect(tid('editor')).toHaveAttribute('data-visible-end', beforeView);
  await assert.rejects(call('editor_request_control', { clip: sourceSession, action: 'removeTier' }), /human/i);
  await click('control-run');
  await expect(tid('editor')).not.toHaveAttribute('data-visible-end', beforeView);
  const fit = await call('editor_request_control', { clip: sourceSession, shortcut: {scope:'editor',code:'Digit0'} });
  assert.equal(fit.status, 'pending');
  await click('control-decline');
  const declined = await call('editor_controls', { clip: sourceSession });
  assert.equal(declined.last_request.status, 'declined');
  const editing = await call('editor_request_control', { clip: sourceSession, action: 'addPointTier' });
  assert.equal(editing.status, 'pending');
  await expect(pane).toHaveAttribute('data-tier-count', '1');
  await click('control-decline');
  await expect(pane).toHaveAttribute('data-state-hash', sourceState);
  const note = await call('review_note', { clip: sourceSession, text: '경계 앞에 작은 에너지 변화가 보여요. 귀로 한 번 확인해 주세요.' });
  assert.equal(note.delivered, true);
  await click('chat');
  await expect(btn('message').filter({ hasText: '경계 앞에 작은 에너지 변화' })).toContainText('AI 의견');
  const got = (await call('review_messages', { clip: sourceSession })).messages.find(m => m.id === note.id);
  assert.equal(got.opinion, true);

  const fromLabel = await call('review_evidence', { clip: sourceSession, message_id: attachedLabel.id });
  assert.deepEqual(fromLabel.mark, attachedLabel.mark);
  assert.equal(fromLabel.range.start_sec, 0);
  assert.equal(fromLabel.range.end_sec, fromLabel.mark.end_sec);
  assert.ok(fromLabel.labels.some(row => row.label === 'ka'));
  assert.ok(fromLabel.envelope.bins.length > 16 && fromLabel.envelope.bins.length <= 80);
  assert.ok(fromLabel.envelope.bins.some(row => row.peak_dbfs > -24));
  assert.ok(fromLabel.envelope.bins.every((row, index, arr) =>
    Number.isFinite(row.peak_dbfs) && row.start_sec < row.end_sec &&
    (index === 0 || row.start_sec >= arr[index - 1].end_sec)));
  assert.equal(fromLabel.envelope.scope, 'full_band');
  assert.equal(fromLabel.interpretation.raw_audio_shared, false);
  assert.equal(fromLabel.interpretation.speech_recognition, false);
  await assert.rejects(call('review_evidence', { clip: sourceSession, message_id: crypto.randomUUID() }), /human message/i);
  await expect(pane).toHaveAttribute('data-state-hash', sourceState);
  console.log('PASS existing tier context is read-only, attached labels reach MCP without changing tiers');
  const preflight = await call('label_preflight', { clip: sourceSession });
  assert.equal(preflight.layers.phoneme.kind, 'interval');
  assert.equal(preflight.layers.accent.kind, 'point');
  assert.equal(preflight.ready_for_diffsinger, false);
  assert.ok(preflight.issues.some(i => i.code === 'missing_phones'));
  await click('preflight');
  await expect(btn('preflight-issues')).toContainText('승인된 음소 층');
  await expect(btn('training-export')).toBeDisabled();
  const layered = await call('label_propose_batch', { clip: sourceSession, entries: [
    {reason:'음소 확인', proposal:{layer:'phoneme',start_sec:0.2,end_sec:0.4,text:'a'}},
    {reason:'발성 확인', proposal:{layer:'phonation',start_sec:0.2,end_sec:0.4,text:'a',register:'chest'}}
  ]});
  assert.equal(layered.added,2);
  for (const id of layered.ids) {
    const asked = await call('review_ask', { clip:sourceSession, id, question:'이 층을 확인해 주세요.' });
    if (asked.queued) await click('request');
    if ((await call('review_item',{clip:sourceSession,id})).layer === 'phonation') {
      await click('timing');
      await btn('time-end').fill('0.405');
      await btn('time-end').press('Tab');
      await expect(btn('time-original-play')).toBeVisible();
      const updated = await call('review_item',{clip:sourceSession,id});
      assert.equal(updated.end,0.405);
      assert.equal(updated.draftOrigin.end,0.4);
      assert.equal(updated.revisable,false);
    }
    await click('approve');
    assert.equal((await call('review_item',{clip:sourceSession,id})).status,'approved');
  }
  assert.ok((await call('label_preflight',{clip:sourceSession})).approved_phone_count >=1);
  await expect(pane).toHaveAttribute('data-state-hash', sourceState);
  const duration = (await call('review_status')).duration_sec;
  await click('toggle');
  const wrong = {clip_id:'unrelated',audio_path:'wrong.wav',duration_sec:duration,
    intervals:[{layer:'phoneme',start_sec:0,end_sec:0.5,text:'WRONG',attrs:{}}],points:[],qc_flags:[]};
  const right = {clip_id:'arctic_bdl_a0001',audio_path:'arctic_bdl_a0001.wav',duration_sec:duration,
    intervals:[{layer:'phoneme',start_sec:0,end_sec:0.5,text:'p',attrs:{}},
      {layer:'phonation',start_sec:0,end_sec:0.5,text:'chest',attrs:{register:'chest'}}],points:[],qc_flags:[]};
  await tid('vocal-jsonl-input').setInputFiles({name:'dataset.jsonl',mimeType:'application/x-ndjson',
    buffer:Buffer.from([wrong,right].map(value=>JSON.stringify(value)).join('\n'))});
  await expect(pane).toHaveAttribute('data-tier-count','3');
  await expect(tid('tier-lane').filter({has:page.locator('[data-label="p"]')})).toHaveAttribute('data-tier-name','phoneme');
  await expect(tid('tier-lane').filter({has:page.locator('[data-label^="chest"]')})).toHaveAttribute('data-tier-name','phonation');
  await expect(page.locator('[data-label="WRONG"]')).toHaveCount(0);
  console.log('PASS shared preflight, cross-layer approval, and multi-row JSONL matching');

  assert.deepEqual(errors, []);
} catch (e) {
  if (page && process.env.PHONIA_SCREENSHOTS)
    await page.screenshot({ path: here('../../target/review-failure.png') });
  throw e;
} finally {
  await browser?.close();
  await client.close();
}
