/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, vi, test } from 'vitest';
import CreateDraft from '@/server/api/endpoints/notes/drafts/create.js';
import UpdateDraft from '@/server/api/endpoints/notes/drafts/update.js';
import DeleteDraft from '@/server/api/endpoints/notes/drafts/delete.js';
import { INVALID_SCHEDULED_NOTE_ID, NoteDraftService } from '@/core/NoteDraftService.js';
import type { MiNoteDraft } from '@/models/NoteDraft.js';

function updateQueryBuilder(updated: MiNoteDraft): any {
	const builder: any = {};
	for (const method of ['update', 'delete', 'set', 'where', 'andWhere', 'returning']) {
		builder[method] = vi.fn(() => builder);
	}
	builder.execute = vi.fn(async () => ({ raw: [updated], affected: 1 }));
	return builder;
}

function serviceFor(current: MiNoteDraft, updated: MiNoteDraft, queueResult = 1) {
	const builder = updateQueryBuilder(updated);
	const notesRepository = { findOneBy: vi.fn(() => { throw new Error('参照を再検証してはいけません'); }) };
	const driveFilesRepository = { createQueryBuilder: vi.fn(() => { throw new Error('参照を再検証してはいけません'); }) };
	const channelsRepository = { findOneBy: vi.fn(() => { throw new Error('参照を再検証してはいけません'); }) };
	const queueService = { removePostScheduledNoteJob: vi.fn(async (_draftId: string, _scheduledAt: Date) => queueResult) };
	const service = new NoteDraftService(
		{} as never,
		{
			findOneBy: vi.fn(async () => current),
			createQueryBuilder: vi.fn(() => builder),
		} as never,
		notesRepository as never,
		{} as never,
		driveFilesRepository as never,
		channelsRepository as never,
		{ getUserPolicies: vi.fn(async () => ({ canScheduleNote: true, scheduleNoteLimit: 10, scheduleNoteMaxDays: 3650 })) } as never,
		{} as never,
		{} as never,
		queueService as never,
		{ getLogger: () => ({ error: vi.fn() }) } as never,
	);
	return { service, builder, notesRepository, driveFilesRepository, channelsRepository, queueService };
}

describe('NoteDraftService', () => {
	test('欠損参照を持つ移行済み予約でも解除できる', async () => {
		const scheduledAt = new Date(Date.now() + 60_000);
		const current = {
			id: 'draft-id',
			userId: 'user-id',
			isActuallyScheduled: true,
			scheduledAt,
			reservedNoteId: null,
			scheduledFailureReason: null,
			replyId: 'deleted-reply-id',
			fileIds: ['deleted-file-id'],
			channelId: 'deleted-channel-id',
			dimension: 0,
		} as MiNoteDraft;
		const updated = { ...current, isActuallyScheduled: false, scheduledAt: null } as MiNoteDraft;
		const dependencies = serviceFor(current, updated);

		await expect(dependencies.service.update({ id: 'user-id' } as never, current.id, {
			isActuallyScheduled: false,
			scheduledAt: null,
		})).resolves.toEqual(updated);
		expect(dependencies.notesRepository.findOneBy).not.toHaveBeenCalled();
		expect(dependencies.driveFilesRepository.createQueryBuilder).not.toHaveBeenCalled();
		expect(dependencies.channelsRepository.findOneBy).not.toHaveBeenCalled();
		expect(dependencies.queueService.removePostScheduledNoteJob).toHaveBeenCalledWith(current.id, scheduledAt);
	});

	test('実行IDを確保済みの予約は更新も削除もしない', async () => {
		const scheduledAt = new Date(Date.now() + 60_000);
		const current = {
			id: 'draft-id',
			userId: 'user-id',
			isActuallyScheduled: true,
			scheduledAt,
			reservedNoteId: 'reserved-id',
			scheduledFailureReason: null,
			dimension: 0,
		} as MiNoteDraft;
		const updated = { ...current, isActuallyScheduled: false, scheduledAt: null } as MiNoteDraft;
		const dependencies = serviceFor(current, updated);

		await expect(dependencies.service.update({ id: 'user-id' } as never, current.id, {
			isActuallyScheduled: false,
			scheduledAt: null,
		})).rejects.toMatchObject({ id: '49cd6b9d-848e-41ee-b0b9-adaca711a6b1' });
		await expect(dependencies.service.delete({ id: 'user-id' } as never, current.id))
			.rejects.toMatchObject({ id: '49cd6b9d-848e-41ee-b0b9-adaca711a6b1' });

		expect(dependencies.builder.set).not.toHaveBeenCalled();
		expect(dependencies.queueService.removePostScheduledNoteJob).not.toHaveBeenCalled();
	});

	test('private次元ではlocalOnlyを解除できない', async () => {
		const current = {
			id: 'draft-id',
			userId: 'user-id',
			isActuallyScheduled: false,
			scheduledAt: null,
			reservedNoteId: null,
			scheduledFailureReason: null,
			dimension: 1000,
			localOnly: true,
		} as MiNoteDraft;
		const updated = { ...current } as MiNoteDraft;
		const dependencies = serviceFor(current, updated);

		await dependencies.service.update({ id: 'user-id' } as never, current.id, { localOnly: false });

		expect(dependencies.builder.set).toHaveBeenCalledWith(expect.objectContaining({ localOnly: true }));
	});

	test('添付のある予約は本文だけ空に更新できる', async () => {
		const scheduledAt = new Date(Date.now() + 60_000);
		const current = {
			id: 'draft-id',
			userId: 'user-id',
			isActuallyScheduled: true,
			scheduledAt,
			reservedNoteId: null,
			scheduledFailureReason: null,
			text: 'test',
			fileIds: ['file-id'],
			hasPoll: false,
			renoteId: null,
			dimension: 0,
		} as MiNoteDraft;
		const updated = { ...current, text: null } as MiNoteDraft;
		const dependencies = serviceFor(current, updated);

		await expect(dependencies.service.update({ id: 'user-id' } as never, current.id, { text: null })).resolves.toEqual(updated);

		expect(dependencies.driveFilesRepository.createQueryBuilder).not.toHaveBeenCalled();
	});

	test('通常draftは空でも保存できるが空の予約は拒否する', async () => {
		const current = { id: 'draft-id', userId: 'user-id', dimension: 0 } as MiNoteDraft;
		const dependencies = serviceFor(current, current);
		const empty = {
			text: null,
			hashtag: null,
			fileIds: [],
			hasPoll: false,
			renoteId: null,
		};

		await expect(dependencies.service.validate({ id: 'user-id' } as never, empty)).resolves.toBeUndefined();
		await expect(dependencies.service.validate({ id: 'user-id' } as never, {
			...empty,
			isActuallyScheduled: true,
			scheduledAt: new Date(Date.now() + 60_000),
		})).rejects.toMatchObject({ id: INVALID_SCHEDULED_NOTE_ID });
	});

	test('予約時は不正なpollを拒否する', async () => {
		const current = { id: 'draft-id', userId: 'user-id', dimension: 0 } as MiNoteDraft;
		const dependencies = serviceFor(current, current);

		await expect(dependencies.service.validate({ id: 'user-id' } as never, {
			text: 'test',
			fileIds: [],
			hasPoll: true,
			pollChoices: ['same', ' same '],
			isActuallyScheduled: true,
			scheduledAt: new Date(Date.now() + 60_000),
		})).rejects.toMatchObject({ id: INVALID_SCHEDULED_NOTE_ID });
	});
});

describe('連携アプリの予約投稿権限', () => {
	const me = { id: 'userid' } as never;
	const accountOnly = { permission: ['write:account'] } as never;
	const withNotes = { permission: ['write:account', 'write:notes'] } as never;
	const packer = { pack: vi.fn(async (draft: MiNoteDraft) => draft) };

	test('公開予約の作成には投稿権限が必要で通常の下書き保存は従来どおり', async () => {
		const drafts = { create: vi.fn(async () => ({ id: 'draftid' })) };
		const endpoint = new CreateDraft(drafts as never, packer as never);
		await expect(endpoint.exec({ isActuallyScheduled: true }, me, accountOnly)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
		expect(drafts.create).not.toHaveBeenCalled();
		await endpoint.exec({ scheduledAt: Date.now() + 60_000 }, me, accountOnly);
		await endpoint.exec({ isActuallyScheduled: true }, me, withNotes);
		await endpoint.exec({ isActuallyScheduled: true }, me, null);
		expect(drafts.create).toHaveBeenCalledTimes(3);
	});

	test('予約済みの編集・解除・削除と通常下書きの予約化に投稿権限を要求する', async () => {
		const draft = { id: 'draftid', isActuallyScheduled: true, reservedNoteId: null } as MiNoteDraft;
		const { service, builder } = serviceFor(draft, draft);
		const update = new UpdateDraft(service, packer as never);
		const remove = new DeleteDraft(service);
		const params = { draftId: draft.id };
		const denied = { code: 'PERMISSION_DENIED', kind: 'permission' };

		await expect(update.exec({ ...params, text: '編集' }, me, accountOnly)).rejects.toMatchObject(denied);
		await expect(update.exec({ ...params, isActuallyScheduled: false }, me, accountOnly)).rejects.toMatchObject(denied);
		await expect(remove.exec(params, me, accountOnly)).rejects.toMatchObject(denied);
		draft.isActuallyScheduled = false;
		await expect(update.exec({ ...params, isActuallyScheduled: true }, me, accountOnly)).rejects.toMatchObject(denied);
		expect(builder.execute).not.toHaveBeenCalled();

		await update.exec({ ...params, text: '編集' }, me, accountOnly);
		await remove.exec(params, me, accountOnly);
		expect(builder.andWhere).toHaveBeenCalledWith('"isActuallyScheduled" = :wasScheduled', { wasScheduled: false });
		draft.isActuallyScheduled = true;
		await remove.exec(params, me, withNotes);
		expect(builder.andWhere).toHaveBeenCalledWith('"isActuallyScheduled" = :wasScheduled', { wasScheduled: true });
	});
});
