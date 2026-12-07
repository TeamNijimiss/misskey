/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { test, expect } from './fixtures.js';
import { locateMkInput, signInAtTokenLimit } from './utils.js';

test('手動発行の上限を知らせ、名前と権限を保持したまま再試行できる', async ({ page }) => {
	const freeToken = await signInAtTokenLimit(page, 'ja-JP');
	await page.goto('/settings/connect');
	await page.getByRole('button', { name: 'アクセストークンの発行', exact: true }).click();
	const name = locateMkInput(page, 'token-generate-name');
	await name.fill('manual token');
	await page.getByText('アカウントの情報を見る', { exact: true }).click();
	const submit = page.getByRole('button', { name: /完了/ });
	const denied = page.waitForResponse('**/api/miauth/gen-token');
	await submit.click();
	expect((await (await denied).json()).error.code).toBe('TOO_MANY_ACCESS_TOKENS');
	await expect(page.getByText(/アクセストークンの発行上限に達しました。/)).toBeVisible();
	await page.getByTestId('modal-dialog-ok').click();
	await expect(name).toHaveValue('manual token');

	await freeToken();
	const issued = page.waitForResponse('**/api/miauth/gen-token');
	await submit.click();
	const response = await issued;
	expect(response.status()).toBe(200);
	expect(response.request().postDataJSON()).toMatchObject({ name: 'manual token', permission: ['read:account'], session: null });
	await expect(name).toHaveCount(0);
	await expect(page.getByText((await response.json()).token, { exact: true })).toBeVisible();
});
