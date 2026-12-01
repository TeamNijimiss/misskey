/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { devices } from '@playwright/test';
import { test, expect } from './fixtures.js';

test.use({ ...devices['Pixel 7'], viewport: { width: 320, height: 800 }, locale: 'ja-JP' });

test('スマートフォン幅では長い絞り込み項目名を縮小し、スイッチ全体を表示する', async ({ page }) => {
	await page.goto('/timeline');
	await page.locator('._pageScrollable button:has(> .ti-dots)').first().tap();

	const label = page.getByText('AIによって生成されたファイルを含むノートを表示', { exact: true });
	const row = page.getByRole('menuitemcheckbox').filter({ has: label });
	const toggle = row.getByTestId('switch-toggle');
	await expect(toggle).toBeInViewport({ ratio: 1 });
	const shortLabel = page.getByRole('menuitemcheckbox').getByText('ファイル付きのみ', { exact: true });
	await expect.poll(async () => {
		const long = await label.boundingBox();
		const short = await shortLabel.boundingBox();
		const button = await toggle.boundingBox();
		return long && short && button && long.height < short.height && long.x + long.width <= button.x;
	}).toBe(true);
	await toggle.tap();
});
