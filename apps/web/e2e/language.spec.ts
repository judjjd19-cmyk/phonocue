import { expect, test } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditorWithFixture } from './helpers';

const wav = fileURLToPath(new URL('../../../tests/fixtures/audio/synth_vowel_a.wav', import.meta.url));

test('Korean and English switch without resetting the editing session', async ({ page }) => {
  await page.goto('/?app=1');
  const language = page.getByTestId('language-select');
  await expect(language).toHaveValue('en');
  await language.selectOption('ko');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page.getByTestId('home')).toContainText('파일 선택');
  await page.reload();
  await expect(language).toHaveValue('ko');
  await openEditorWithFixture(page, path.resolve(wav));
  await expect(page.getByTestId('tier-pane')).toHaveAttribute('aria-label', '라벨 트랙');
  await expect(page.getByTestId('add-interval-tier')).toContainText('구간 트랙');
  await expect(page.getByTestId('transport').getByRole('button', { name: '재생', exact: true })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByTestId('command-palette-input').fill('음원 내보내기');
  await expect(page.getByTestId('command-palette').getByRole('option').first()).toContainText('음원 내보내기');
  await page.keyboard.press('Escape');
  const tiers = page.getByTestId('tier-pane');
  await page.getByTestId('add-interval-tier').click();
  await expect(tiers).toHaveAttribute('data-tier-count', '1');
  await page.keyboard.press('Escape');
  const before = await tiers.getAttribute('data-state-hash');
  await language.selectOption('en');
  await expect(tiers).toHaveAttribute('data-state-hash', before!);
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('add-interval-tier')).toContainText('Interval tier');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test.describe('Korean browser default', () => {
  test.use({ locale: 'ko-KR', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('first visit uses Korean, an explicit English preference wins', async ({ page }) => {
    await page.goto('/?app=1');
    const language = page.getByTestId('language-select');
    await expect(language).toHaveValue('ko');
    await expect(language).toBeInViewport();
    await expect(page.getByTestId('home')).toContainText('파일 선택');
    await language.selectOption('en');
    await page.reload();
    await expect(language).toHaveValue('en');
    await expect(page.getByTestId('home')).toContainText('Choose files');
  });
});
