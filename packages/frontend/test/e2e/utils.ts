/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Page } from 'playwright';
import {
	api,
	registerUser as registerUserWithBaseUrl,
	resetState as resetStateWithBaseUrl,
	signIn as signInWithBaseUrl,
	visitHome as visitHomeWithBaseUrl,
} from './shared.js';
export type { RegisteredUser } from './shared.js';
export {
	ADMIN_SETUP_PASSWORD,
	DEFAULT_INVITATION_CODE,
	acceptSignupRules,
	assertOk,
	closeUserSetupDialog,
	closeUserSetupDialogIfVisible,
	locateMkInput,
	locateMkSwitch,
	locateMkTextarea,
	postNote,
	waitApiResponse,
} from './shared.js';

export const BASE_URL = 'http://localhost:61812';

//#region Misc
export async function resetState(): Promise<void> {
	await resetStateWithBaseUrl(BASE_URL);
}

export async function registerUser(
	username: string,
	password: string,
	isAdmin = false,
): ReturnType<typeof registerUserWithBaseUrl> {
	return registerUserWithBaseUrl(BASE_URL, username, password, isAdmin);
}
//#endregion

//#region Page Helpers
export async function visitHome(page: Page): Promise<void> {
	await visitHomeWithBaseUrl(page, BASE_URL);
}

export async function signIn(page: Page, username: string, password: string): Promise<void> {
	await signInWithBaseUrl(page, BASE_URL, username, password);
}

export async function signInAtTokenLimit(page: Page, lang = 'en-US') {
	await resetState();
	const account = await registerUser('admin', 'pass', true);
	await api(BASE_URL, 'i/registry/set', { i: account.token, scope: ['client', 'base'], key: 'accountSetupWizard', value: -1 });
	const { policies } = await api(BASE_URL, 'i', { i: account.token });
	let token: string;
	for (let i = 0; i < policies.accessTokenLimit; i++) {
		({ token } = await api(BASE_URL, 'miauth/gen-token', { i: account.token, session: null, name: 'test', permission: [] }));
	}
	await page.addInitScript(lang => localStorage.setItem('lang', lang), lang);
	await signIn(page, 'admin', 'pass');
	await page.getByTestId('open-post-form').waitFor({ state: 'visible' });
	return () => api(BASE_URL, 'i/revoke-token', { i: account.token, token });
}
//#endregion
