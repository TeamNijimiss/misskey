/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { fileURLToPath } from 'node:url';
import { test, expect } from './fixtures.js';
import { api } from './shared.js';
import { BASE_URL, registerUser, resetState, signIn } from './utils.js';
import type { Page } from 'playwright';

async function attachImage(page: Page) {
	const chooser = page.waitForEvent('filechooser');
	await page.locator('button:has(> i.ti-photo-plus)').click();
	await (await chooser).setFiles(fileURLToPath(new URL('../../../backend/test/resources/192.png', import.meta.url)));
	await expect(page.getByTestId('post-form-submit')).toBeEnabled();
	await page.getByTestId('upload-item-menu').click();
}

test('手動アップロードと投稿時のアップロードで画像ごとのAI生成指定を保存する', async ({ page }) => {
	await resetState();
	const user = await registerUser('admin', 'pass', true);
	await api(BASE_URL, 'i/registry/set', { i: user.token, scope: ['client', 'base'], key: 'accountSetupWizard', value: -1 });
	await page.addInitScript(() => localStorage.setItem('lang', 'ja-JP'));
	await signIn(page, 'admin', 'pass');
	await page.getByTestId('open-post-form').click();

	const aiSwitch = page.getByRole('menuitemcheckbox').filter({ hasText: 'AI生成' });
	const marker = page.getByRole('img', { name: 'AI生成', exact: true });
	await attachImage(page);
	await aiSwitch.click();
	await expect(marker).toBeVisible();
	const manual = page.waitForResponse('**/api/drive/files/create');
	await page.getByRole('menuitem').filter({ hasText: /^アップロード$/ }).click();
	const marked = await (await manual).json();
	expect(marked).toMatchObject({ isAiGenerated: true, isSensitive: false });

	// 同じ画像を同じ名前で続けて選び、前回のアップロード結果が再利用されないことも確認する。
	await attachImage(page);
	await expect(marker).toHaveCount(0);
	await aiSwitch.click();
	await expect(marker).toBeVisible();
	await aiSwitch.click();
	await expect(marker).toHaveCount(0);
	await page.keyboard.press('Escape');
	const posted = page.waitForResponse(response =>
		response.url().endsWith('/api/notes/create') && response.request().method() === 'POST');
	await page.getByTestId('post-form-submit').click();
	expect((await posted).ok()).toBe(true);
	const [note] = await api(BASE_URL, 'users/notes', { i: user.token, userId: user.id, limit: 1 });
	expect(note.files).toMatchObject([
		{ id: marked.id, isAiGenerated: true, isSensitive: false },
		{ name: marked.name, isAiGenerated: false, isSensitive: false },
	]);
	expect(note.files[1].id).not.toBe(marked.id);
});
