import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dismissTierName, openEditorWithFixture } from './helpers';


const fixture = fileURLToPath(new URL('../../../tests/fixtures/audio/arctic_bdl_a0001.wav', import.meta.url));
const cursor = (page: Page) => page.getByTestId('cursor-readout').evaluate((el) => Number(el.getAttribute('data-cursor-time')));

async function makeBoundary(page: Page) {
  await openEditorWithFixture(page, fixture);
  await page.getByTestId('add-interval-tier').click();
  await dismissTierName(page);
  const plot = (await page.getByTestId('spectrogram-canvas').boundingBox())!;
  await page.mouse.click(plot.x + plot.width * 0.4, plot.y + plot.height * 0.5);
  await page.getByTestId('split-at-cursor').click();
  await expect(page.getByTestId('boundary-handle')).toHaveCount(1);
}

test('a classic scrollbar never compresses only the annotation time axis', async ({ page }) => {
  await makeBoundary(page);
  // Emulate the non-overlay scrollbar used on Windows in a Linux browser.
  await page.addStyleTag({content: '.tier-rows { overflow-y: scroll !important; scrollbar-gutter: stable !important } .tier-rows::-webkit-scrollbar { width: 18px }'});
  const gutter = await page.locator('.tier-rows').evaluate((node) => node.offsetWidth - node.clientWidth);
  expect(gutter).toBeGreaterThan(0);
  const interval = page.getByTestId('interval').first();
  const spectrum = page.getByTestId('selection-layer-box');
  for (let i = 0; i < 4; i++) {
    const box = (await interval.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height - 3);
    await page.getByRole('button', {name: /Skip to start|처음으로/}).click();
  }
  await expect.poll(async () => {
    const rect = await page.locator('.tier-row').first().boundingBox();
    const plot = await spectrum.boundingBox();
    return Math.abs(rect!.width - plot!.width);
  }).toBeLessThan(1);
});

test('Shift dragging pans without changing a label boundary or creating a box', async ({ page }) => {
  await makeBoundary(page);
  const timeline = page.getByTestId('timeline');
  const plot = (await page.getByTestId('spectrogram-canvas').boundingBox())!;
  await page.mouse.move(plot.x + plot.width * 0.45, plot.y + plot.height * 0.5);
  await page.mouse.wheel(0, -100);
  const editor = page.getByTestId('editor');
  const before = Number(await editor.getAttribute('data-visible-start'));
  const hash = await page.getByTestId('tier-pane').getAttribute('data-state-hash');
  const label = (await page.getByTestId('interval').first().boundingBox())!;
  await page.mouse.move(label.x + label.width * 0.85, label.y + label.height - 3);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(label.x + label.width * 0.85 - 70, label.y + label.height - 3, {steps: 4});
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect.poll(async () => Number(await editor.getAttribute('data-visible-start'))).toBeGreaterThan(before);
  await expect(page.getByTestId('tier-pane')).toHaveAttribute('data-state-hash', hash!);
  await expect(timeline.getByTestId('selection-box')).toHaveCount(0);
});

test('boundary controls nudge the selected boundary and undo restores it', async ({ page }) => {
  await makeBoundary(page);
  const pane = page.getByTestId('tier-pane');
  const leftInterval = page.getByTestId('interval').first();
  const boundaryTime = async () => Number(await leftInterval.getAttribute('data-xmax'));
  const before = await boundaryTime();
  const hash = await pane.getAttribute('data-state-hash');
  await page.getByTestId('nudge-boundary-right').click();
  await expect.poll(boundaryTime).toBeCloseTo(before + 0.005, 6);
  await expect(pane).not.toHaveAttribute('data-state-hash', hash!);
  await page.getByTestId('tier-undo').click();
  await expect(pane).toHaveAttribute('data-state-hash', hash!);
});

test('half-speed playback advances the source-time cursor at half speed', async ({ page }) => {
  await openEditorWithFixture(page, fixture);
  await page.getByTestId('playback-rate').selectOption('0.5');
  await page.getByTestId('transport').getByRole('button', {name: 'Play', exact: true}).click();
  await expect.poll(() => cursor(page)).toBeGreaterThan(0.05);
  const before = await cursor(page);
  const start = Date.now();
  await page.waitForTimeout(500);
  const speed = ((await cursor(page)) - before) / ((Date.now() - start) / 1000);
  expect(speed).toBeGreaterThan(0.35);
  expect(speed).toBeLessThan(0.65);
});

test('quarter-speed is selectable and follows the source timeline', async ({ page }) => {
  await openEditorWithFixture(page, fixture);
  await page.getByTestId('playback-rate').selectOption('0.25');
  await page.getByTestId('transport').getByRole('button', {name: 'Play', exact: true}).click();
  await expect.poll(() => cursor(page)).toBeGreaterThan(0.02);
  const before = await cursor(page);
  const start = Date.now();
  await page.waitForTimeout(600);
  const speed = ((await cursor(page)) - before) / ((Date.now() - start) / 1000);
  expect(speed).toBeGreaterThan(0.16);
  expect(speed).toBeLessThan(0.34);
});

test('a source label can be heard and attached from the review desk without changing it', async ({ page }) => {
  await makeBoundary(page);
  const pane = page.getByTestId('tier-pane');
  const hash = await pane.getAttribute('data-state-hash');
  await page.getByTestId('review-toggle').click();
  const card = page.getByTestId('review-active-label');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('tier-lane').first()).toBeVisible();
  await page.getByTestId('review-active-label-play').click();
  await expect(page.getByTestId('transport').getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
  await page.getByTestId('review-input').fill('받침 확인해 줘');
  await page.getByTestId('review-active-label-attach').click();
  await expect(page.getByTestId('review-attached')).toContainText('초');
  await expect(page.getByTestId('review-input')).toHaveValue('받침 확인해 줘');
  await expect(pane).toHaveAttribute('data-state-hash', hash!);
});
