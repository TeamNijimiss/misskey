/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { test, expect } from './fixtures.js';
import { api } from './shared.js';
import { BASE_URL, registerUser, resetState, signIn } from './utils.js';
import type { Page } from 'playwright';

const name = 'Authorization test plugin';
const code = `/// @0.12.0
### {
	name: "${name}"
	version: "1.0"
	author: "test"
	permissions: ["read:account"]
}
Mk:save("started", true)`;

async function signInAtTokenLimit(page: Page) {
	await resetState();
	const account = await registerUser('admin', 'pass', true);
	await api(BASE_URL, 'i/registry/set', { i: account.token, scope: ['client', 'base'], key: 'accountSetupWizard', value: -1 });
	const { policies } = await api(BASE_URL, 'i', { i: account.token });
	let token: string;
	for (let i = 0; i < policies.accessTokenLimit; i++) {
		({ token } = await api(BASE_URL, 'miauth/gen-token', { i: account.token, session: null, name: 'test', permission: [] }));
	}
	await page.addInitScript(() => localStorage.setItem('lang', 'en-US'));
	await signIn(page, 'admin', 'pass');
	await expect(page.getByTestId('open-post-form')).toBeVisible();
	return () => api(BASE_URL, 'i/revoke-token', { i: account.token, token });
}

async function confirmAtLimit(page: Page) {
	const response = page.waitForResponse('**/api/miauth/gen-token');
	await page.getByRole('button', { name: /\bDone\b/ }).click();
	expect((await (await response).json()).error.code).toBe('TOO_MANY_ACCESS_TOKENS');
	await expect(page.getByText("You've hit the creation limit.", { exact: true })).toBeVisible();
	await page.getByTestId('modal-dialog-ok').click();
}

function savedActive(page: Page) {
	return page.evaluate(name => {
		const profile = JSON.parse(localStorage.getItem('preferences')!);
		const plugins = profile.preferences.plugins[0][1] as { name: string; active: boolean }[];
		return plugins.find(plugin => plugin.name === name)?.active ?? null;
	}, name);
}

test('新規インストールの認可を閉じた場合と上限到達時は有効化せず、同じ入力から再試行できる', async ({ page }) => {
	const freeToken = await signInAtTokenLimit(page);
	await page.goto('/settings/plugin/install');
	const install = page.getByRole('button', { name: /\bInstall$/ });
	await page.locator('textarea').fill(code);
	let requests = 0;
	page.on('request', req => {
		if (new URL(req.url()).pathname === '/api/miauth/gen-token') requests++;
	});
	await install.click();
	await page.getByTestId('modal-window-close').click();
	await expect(page.getByText('Grant access to account')).toHaveCount(0);
	expect(requests).toBe(0);

	await install.click();
	await confirmAtLimit(page);
	expect(await savedActive(page)).toBeNull();
	await expect(page.locator('textarea')).toHaveValue(code);
	await freeToken();
	await install.click();
	await page.getByRole('button', { name: /\bDone\b/ }).click();
	await expect(page.getByTestId('folder-header').filter({ hasText: name })).toBeVisible();
	await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('aiscript:plugins:') && key.endsWith(':started')))).toBe(true);
	expect(requests).toBe(2);
});

test('外部インストーラーでも上限エラーの後に認可を再試行できる', async ({ page }) => {
	const freeToken = await signInAtTokenLimit(page);
	await page.route('**/api/fetch-external-resources', route => route.fulfill({ json: { type: 'plugin', data: code } }));
	await page.goto('/install-extensions?url=https://example.com/plugin.is&hash=test');
	const install = page.getByRole('button', { name: /\bInstall$/ });
	await install.click();
	await confirmAtLimit(page);
	await freeToken();
	await install.click();
	await page.getByRole('button', { name: /\bDone\b/ }).click();
	await expect(page.getByTestId('open-post-form')).toBeVisible();
	await expect(page).not.toHaveURL(/\/install-extensions/);
});

for (const active of [true, false]) {
	test(`保存時に active=${active} でトークンがない場合も通常起動し、設定から再認可できる`, async ({ page }) => {
		const freeToken = await signInAtTokenLimit(page);
		await page.evaluate(({ name, code, active }) => {
			const profile = JSON.parse(localStorage.getItem('preferences')!);
			const legacy = { name, src: code, version: '1.0', installId: 'legacy', active, config: {}, configData: {}, permissions: ['read:account'] };
			const other = { ...legacy, name: 'No permissions', installId: 'other', active: true, permissions: [], src: 'Mk:save("started", true)' };
			profile.preferences.plugins = [[{}, [legacy, other], {}]];
			localStorage.setItem('preferences', JSON.stringify(profile));
		}, { name, code, active });
		await page.reload();
		await expect(page.getByTestId('open-post-form')).toBeVisible();
		await expect(page.getByText('Grant access to account')).toHaveCount(0);
		expect(await page.evaluate(() => localStorage.getItem('aiscript:plugins:other:started'))).toBe('true');
		const started = () => page.evaluate(() => localStorage.getItem('aiscript:plugins:legacy:started'));
		expect(await started()).toBeNull();

		await page.goto('/settings/plugin');
		await page.getByTestId('folder-header').filter({ hasText: name }).click();
		const activate = page.getByText('Activate', { exact: true });
		const reload = page.getByRole('button', { name: /\bRefresh$/ });
		await expect(reload).toBeDisabled();
		await activate.click();
		await confirmAtLimit(page);
		await expect(reload).toBeDisabled();
		expect(await savedActive(page)).toBe(active);
		expect(await started()).toBeNull();

		await freeToken();
		await activate.click();
		await page.getByRole('button', { name: /\bDone\b/ }).click();
		await expect(reload).toBeEnabled();
		await expect.poll(started).toBe('true');
		expect(await savedActive(page)).toBe(true);

		await page.evaluate(() => localStorage.removeItem('aiscript:plugins:legacy:started'));
		await page.goto('/');
		await expect(page.getByTestId('open-post-form')).toBeVisible();
		expect(await started()).toBe('true');
		await expect(page.getByText('Grant access to account')).toHaveCount(0);
	});
}
