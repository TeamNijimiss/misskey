/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { test, expect } from './fixtures.js';
import { api } from './shared.js';
import { BASE_URL, registerUser, resetState, signIn } from './utils.js';
import type { Page, WebSocketRoute } from 'playwright';

const announcement = 'Announcement after the registration prompt';

async function signInWithPolicy(page: Page, required2fa: boolean, twoFactorEnabled = false) {
	await page.route('**/api/i', async route => {
		const response = await route.fetch();
		const account = await response.json();
		await route.fulfill({ response, json: { ...account, twoFactorEnabled, policies: { ...account.policies, required2fa } } });
	});
	await signIn(page, 'admin', 'pass');
	await expect(page.getByTestId('open-post-form')).toBeVisible();
}

test.beforeEach(async () => {
	await resetState();
	const admin = await registerUser('admin', 'pass', true);
	await api(BASE_URL, 'i/registry/set', { i: admin.token, scope: ['client', 'base'], key: 'accountSetupWizard', value: -1 });
	await api(BASE_URL, 'admin/announcements/create', { i: admin.token, title: announcement, text: 'Hello', imageUrl: null, display: 'dialog' });
});

for (const action of ['閉じる', 'パスワードを誤る'] as const) {
	test(`二要素認証の案内で${action}と、お知らせが表示され、切断時に再読み込みを確認できる`, async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('lang', 'en-US');
			localStorage.setItem('preferences', JSON.stringify({
				id: 'test', type: 'main', version: '1', modifiedAt: Date.now(), name: '',
				preferences: { serverDisconnectedBehavior: [[{}, 'dialog', {}]] },
			}));
		});
		const stream = Promise.withResolvers<WebSocketRoute>();
		await page.routeWebSocket(url => url.pathname === '/streaming' && url.searchParams.has('i'), socket => {
			socket.connectToServer();
			stream.resolve(socket);
		});
		let registerRequests = 0;
		page.on('request', req => {
			if (new URL(req.url()).pathname === '/api/i/2fa/register') registerRequests++;
		});

		await signInWithPolicy(page, true);
		const password = page.locator('input[autocomplete="current-password webauthn"]');
		await expect(password).toBeVisible();
		if (action === '閉じる') {
			await page.getByTestId('modal-window-close').click();
		} else {
			await password.fill('wrong-password');
			await password.press('Enter');
			await expect(page.getByText('Incorrect password.', { exact: false })).toBeVisible();
		}
		await expect(page.getByText(announcement, { exact: true })).toBeVisible();
		expect(registerRequests).toBe(action === '閉じる' ? 0 : 1);
		await expect(page.locator('a[href^="otpauth:"] img')).toHaveCount(0);

		await (await stream.promise).close();
		await expect(page.getByText('Connection to server has been lost', { exact: true })).toBeVisible();
	});
}

test('正しいパスワードで二要素認証の登録用 QR コードが表示される', async ({ page }) => {
	await signInWithPolicy(page, true);
	const password = page.locator('input[autocomplete="current-password webauthn"]');
	await password.fill('pass');
	await password.press('Enter');
	await expect(page.locator('a[href^="otpauth:"] img')).toBeVisible();
});

for (const [required, enabled] of [[false, false], [true, true]]) {
	test(`required2fa=${required}, twoFactorEnabled=${enabled} では登録案内を出さずお知らせを表示する`, async ({ page }) => {
		await signInWithPolicy(page, required, enabled);
		await expect(page.getByText(announcement, { exact: true })).toBeVisible();
		await expect(page.locator('input[autocomplete="current-password webauthn"]')).toHaveCount(0);
	});
}
