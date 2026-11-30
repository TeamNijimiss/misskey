/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeAll, describe, expect, test } from 'vitest';
import { api, role, signup, successfulApiCall } from '../utils.js';
import type { entities } from 'misskey-js';

describe('API のロールポリシー', () => {
	let root: entities.SignupResponse;
	let target: entities.SignupResponse;

	beforeAll(async () => {
		root = await signup();
		target = await signup();
	});

	async function assignRole(userId: string, policies: entities.Role['policies'], isAdministrator = false) {
		const assigned = await role(root, { policies, isAdministrator });
		await successfulApiCall({ endpoint: 'admin/roles/assign', parameters: { userId, roleId: assigned.id }, user: root });
	}

	test.each([
		{ actor: '一般ユーザー', allowReport: true, status: 204 },
		{ actor: '一般ユーザー', allowReport: false, status: 403 },
		{ actor: '管理者ロール', allowReport: false, status: 204 },
		{ actor: '初期管理者', allowReport: false, status: 204 },
	])('通報: $actor / allowReport=$allowReport → $status', async ({ actor, allowReport, status }) => {
		const reporter = actor === '初期管理者' ? root : await signup();
		await assignRole(reporter.id, { allowReport: { useDefault: false, priority: 1, value: allowReport } }, actor === '管理者ロール');
		const me = await successfulApiCall({ endpoint: 'i', parameters: {}, user: reporter });
		expect(me.policies.allowReport).toBe(allowReport);

		const res = await api('users/report-abuse', { userId: target.id, comment: '通報のテスト' }, reporter);
		expect(res.status).toBe(status);
		if (status === 403) expect(res.body).toMatchObject({ error: { code: 'ROLE_PERMISSION_DENIED' } });
		const reports = await successfulApiCall({ endpoint: 'admin/abuse-user-reports', parameters: {}, user: root });
		expect(reports.some(report => report.reporterId === reporter.id && report.targetUserId === target.id)).toBe(status === 204);
	});

	test.each([
		{ canCreateContent: true, canCreateChannel: true, status: 200 },
		{ canCreateContent: false, canCreateChannel: true, status: 403 },
		{ canCreateContent: true, canCreateChannel: false, status: 403 },
		{ canCreateContent: false, canCreateChannel: false, status: 403 },
	])('チャンネル作成: canCreateContent=$canCreateContent / canCreateChannel=$canCreateChannel → $status', async ({ canCreateContent, canCreateChannel, status }) => {
		const user = await signup();
		await assignRole(user.id, {
			canCreateContent: { useDefault: false, priority: 1, value: canCreateContent },
			canCreateChannel: { useDefault: false, priority: 1, value: canCreateChannel },
		});

		const res = await api('channels/create', { name: 'テスト' }, user);
		expect(res.status).toBe(status);
		if (status === 403) expect(res.body).toMatchObject({ error: { code: 'ROLE_PERMISSION_DENIED' } });
	});
});
