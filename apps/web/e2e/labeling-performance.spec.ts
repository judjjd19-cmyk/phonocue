import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dismissTierName, openEditorWithFixture } from './helpers';

const wav = fileURLToPath(new URL('../../../tests/fixtures/audio/arctic_bdl_a0001.wav', import.meta.url));

test('a dense tier renders just the viewed labels and still selects the correct original index', async ({ page }) => {
  await openEditorWithFixture(page, wav);
  const editor = page.getByTestId('editor');
  const duration = Number(await editor.getAttribute('data-visible-end'));
  const count = 4000;
  const grid = [
    'File type = "ooTextFile"', 'Object class = "TextGrid"', '',
    'xmin = 0', 'xmax = ' + duration, 'tiers? <exists>', 'size = 1', 'item []:',
    'item [1]:', 'class = "IntervalTier"', 'name = "phones"', 'xmin = 0', 'xmax = '+duration,
    'intervals: size = '+count
  ];
  for (let i=0; i<count; i++) grid.push(
    'intervals ['+(i+1)+']:', 'xmin = '+((i/count)*duration),
    'xmax = '+(((i+1)/count)*duration), 'text = "'+i+'"');
  await page.getByTestId('textgrid-input').setInputFiles({
    name:'dense.TextGrid', mimeType:'text/plain', buffer:Buffer.from(grid.join('\n'))
  });
  const lane = page.locator('[data-testid="tier-lane"][data-tier-name="phones"]');
  await expect(lane).toHaveAttribute('data-total-labels','4000');
  await expect.poll(() => lane.getByTestId('interval').count()).toBeLessThan(10);
  const timeline=page.getByTestId('timeline');
  await timeline.evaluate((el) => {
    const r=el.getBoundingClientRect();
    for(let i=0;i<20;i++) el.dispatchEvent(new WheelEvent('wheel',{
      bubbles:true,cancelable:true,deltaY:-100,clientX:r.left+r.width*0.5
    }));
  });
  await expect.poll(async () => page.getByTestId('interval').count()).toBeLessThan(150);
  console.log('Rendered labels after zoom:', await page.getByTestId('interval').count());
  const center = page.locator('[data-label="2000"]');
  const box = (await center.boundingBox())!;
  await center.click({position:{x:box.width/2,y:box.height - 4}});
  await expect(page.getByTestId('tier-pane')).toHaveAttribute('data-active-index','2000');
  await expect(lane).toHaveCount(1);
});

test('a fresh labeling session does not start background pitch/formant/intensity tracks', async ({ page }) => {
  const calls: string[] = [];
  await page.exposeFunction('recordAudioWorkerCall', (name: string) => { calls.push(name); });
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      const m = message as {type?:string;kind?:string;method?:string};
      const record = (window as unknown as { recordAudioWorkerCall(name: string): void }).recordAudioWorkerCall;
      record(m.type ?? m.kind ?? m.method ?? '');
      return Reflect.apply(post,this,[message,...rest]);
    };
  });
  await openEditorWithFixture(page, wav);
  await expect(page.getByTestId('waveform-canvas')).toHaveAttribute('data-render-token', /[1-9]/);
  await expect.poll(() => calls.some(n => /waveformSlice/i.test(n))).toBe(true);
  await page.waitForTimeout(500); // Existing whole-signal analysis is delayed by 300ms.
  const analysis = () => calls.filter(n => /^(pitchTrack|pitchTrackSpan|formantTrack|intensityTrack)$/.test(n));
  expect(analysis()).toEqual([]);
  await page.getByTestId('add-interval-tier').click();
  await dismissTierName(page);
  await page.getByTestId('selection-auto-analysis').click();
  const label = await page.getByTestId('interval').first().boundingBox();
  await page.mouse.click(label!.x + label!.width * 0.5, label!.y + label!.height - 6);
  await expect(page.getByTestId('transport').getByRole('button',{name:'Pause',exact:true})).toBeVisible();
  expect(calls.filter(n=>n==='selectionReadout')).toHaveLength(0);
  const catalogReads = calls.filter(n=>n==='annotationTiers').length;
  await page.keyboard.press('Enter');
  await page.getByTestId('label-editor').fill('a');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('interval').first()).toHaveAttribute('data-label','a');
  expect(calls.filter(n=>n==='annotationTiers').length).toBe(catalogReads);
  await page.getByTestId('label-analysis-tracks').click();
  await expect.poll(() => analysis().length).toBeGreaterThan(0);
});
