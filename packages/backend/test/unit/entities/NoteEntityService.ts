/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Test, TestingModule } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { DI } from '@/di-symbols.js';
import type { MiMeta, NotesRepository, UsersRepository } from '@/models/_.js';
import { IdService } from '@/core/IdService.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUserLanguage } from '@/models/UserLanguage.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';

process.env.NODE_ENV = 'test';

describe('NoteEntityService', () => {
	let app: TestingModule;
	let service: NoteEntityService;
	let cacheService: CacheService;
	const userIds: string[] = [];
	const noteIds: string[] = [];

	function makeNote(data: Partial<MiNote>): MiNote {
		return {
			id: 'note',
			userId: 'user',
			userHost: null,
			user: null,
			...data,
		} as MiNote;
	}

	async function setUserLang(
		userId: string,
		postingLang: string | null,
		viewingLangs: string[],
		options: {
			showMediaInAllLanguages?: boolean;
			showHashtagsInAllLanguages?: boolean;
		} = {},
	) {
		userIds.push(userId);
		const entry: MiUserLanguage = {
			userId,
			user: null,
			postingLang,
			viewingLangs,
			showMediaInAllLanguages: options.showMediaInAllLanguages ?? false,
			showHashtagsInAllLanguages: options.showHashtagsInAllLanguages ?? false,
			updatedAt: new Date(),
		};
		await cacheService.userLanguageCache.set(userId, entry);
	}

	async function setNoteLang(noteId: string, lang: string) {
		noteIds.push(noteId);
		await cacheService.noteLanguageCache.set(noteId, lang);
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
		}).compile();
		await app.init();
		service = app.get(NoteEntityService);
		cacheService = app.get(CacheService);
	});

	afterAll(async () => {
		await app.close();
	});

	afterEach(async () => {
		await Promise.all([
			...noteIds.map(id => cacheService.noteLanguageCache.delete(id)),
			...userIds.map(id => cacheService.userLanguageCache.delete(id)),
		]);
		noteIds.length = 0;
		userIds.length = 0;
	});

	test('isLanguageVisibleToMe allows null viewer and owner visibility', async () => {
		const note = makeNote({ id: 'note-null', userId: 'user-null' });
		await setNoteLang(note.id, 'other');
		await setUserLang('viewer-empty', null, []);

		await expect(service.isLanguageVisibleToMe(note, null)).resolves.toBe(true);
		await expect(service.isLanguageVisibleToMe(note, 'user-null')).resolves.toBe(true);
		await expect(service.isLanguageVisibleToMe(note, 'viewer-empty')).resolves.toBe(true);
	});

	test('fetchDiffs uses the author and visitor visibility settings before packing reactions', async () => {
		const users = app.get<UsersRepository>(DI.usersRepository);
		const notes = app.get<NotesRepository>(DI.notesRepository);
		const meta = app.get<MiMeta>(DI.meta);
		const ids = app.get(IdService);
		const authorId = ids.gen();
		const viewerId = ids.gen();
		const publicId = ids.gen();
		const addressedId = ids.gen();
		const oldId = ids.gen(Date.now() - 86_400_000);
		const allIds = [publicId, addressedId, oldId];
		const originalSettings = { ugcVisibilityForVisitor: meta.ugcVisibilityForVisitor, enableReactionsBuffering: meta.enableReactionsBuffering };
		const buffer = vi.spyOn(app.get(ReactionsBufferingService), 'getMany').mockResolvedValue(new Map());
		const visibleIds = async (viewer: string | null) => (await service.fetchDiffs(allIds, viewer)).map(n => n.id).sort();
		try {
			await users.insert({ id: authorId, username: authorId, usernameLower: authorId, makeNotesFollowersOnlyBefore: -3600 });
			await notes.insert([
				{ id: publicId, userId: authorId, visibility: 'public' },
				{ id: addressedId, userId: authorId, visibility: 'specified', visibleUserIds: [viewerId] },
				{ id: oldId, userId: authorId, visibility: 'home' },
			]);
			meta.ugcVisibilityForVisitor = 'all';
			meta.enableReactionsBuffering = true;
			expect(await visibleIds(null)).toEqual([publicId]);
			expect(buffer).toHaveBeenLastCalledWith([publicId]);
			expect(await visibleIds(viewerId)).toEqual([publicId, addressedId].sort());
			expect(await visibleIds(authorId)).toEqual([...allIds].sort());

			await users.update(authorId, { makeNotesFollowersOnlyBefore: null, makeNotesHiddenBefore: -3600, requireSigninToViewContents: true });
			expect(await visibleIds(null)).toEqual([]);
			expect(await visibleIds(viewerId)).toEqual([publicId, addressedId].sort());
			expect(await visibleIds(authorId)).toEqual([...allIds].sort());
			await users.update(authorId, { requireSigninToViewContents: false, host: 'remote.example' });
			await notes.update({ userId: authorId }, { userHost: 'remote.example' });
			meta.ugcVisibilityForVisitor = 'local';
			expect(await visibleIds(null)).toEqual([]);
			expect(await visibleIds(viewerId)).toEqual([publicId, addressedId].sort());
			meta.ugcVisibilityForVisitor = 'none';
			expect(await visibleIds(null)).toEqual([]);
		} finally {
			buffer.mockRestore();
			Object.assign(meta, originalSettings);
			await users.delete(authorId);
			await cacheService.userFollowingsCache.delete(viewerId);
		}
	});

	test('fetchDiffs keeps the reply exception tied to the existing parent note', async () => {
		const users = app.get<UsersRepository>(DI.usersRepository);
		const notes = app.get<NotesRepository>(DI.notesRepository);
		const ids = app.get(IdService);
		const authorId = ids.gen();
		const viewerId = ids.gen();
		const parentId = ids.gen();
		const replyId = ids.gen();
		try {
			await users.insert([authorId, viewerId].map(id => ({ id, username: id, usernameLower: id })));
			await notes.insert({ id: parentId, userId: viewerId, visibility: 'public' });
			await notes.insert({ id: replyId, userId: authorId, visibility: 'followers', replyId: parentId, replyUserId: viewerId });
			expect((await service.fetchDiffs([replyId], viewerId)).map(n => n.id)).toEqual([replyId]);
			await notes.delete(parentId);
			expect(await service.fetchDiffs([replyId], viewerId)).toEqual([]);
		} finally {
			await users.delete([authorId, viewerId]);
			await cacheService.userFollowingsCache.delete(viewerId);
		}
	});

	test('isLanguageVisibleToMe respects remote language', async () => {
		const note = makeNote({ id: 'note-remote', userId: 'user-remote', userHost: 'remote.example' });
		await setUserLang('viewer-remote', null, ['remote']);
		await setUserLang('viewer-ja', null, ['ja']);

		await expect(service.isLanguageVisibleToMe(note, 'viewer-remote')).resolves.toBe(true);
		await expect(service.isLanguageVisibleToMe(note, 'viewer-ja')).resolves.toBe(false);
	});

	test('isLanguageVisibleToMe respects note override language', async () => {
		const note = makeNote({ id: 'note-override', userId: 'user-override' });
		await setNoteLang(note.id, 'ja');
		await setUserLang('viewer-ja', null, ['ja']);
		await setUserLang('viewer-en', null, ['other']);

		await expect(service.isLanguageVisibleToMe(note, 'viewer-ja')).resolves.toBe(true);
		await expect(service.isLanguageVisibleToMe(note, 'viewer-en')).resolves.toBe(false);
	});

	test('isLanguageVisibleToMe falls back to posting language', async () => {
		const note = makeNote({ id: 'note-posting', userId: 'user-posting' });
		await setUserLang('user-posting', 'other', ['other']);
		await setUserLang('viewer-en', null, ['other']);

		await expect(service.isLanguageVisibleToMe(note, 'viewer-en')).resolves.toBe(true);
	});

	test('isLanguageVisibleToMe falls back to unknown', async () => {
		const note = makeNote({ id: 'note-unknown', userId: 'user-unknown' });
		await setUserLang('viewer-unknown', null, ['unknown']);
		await setUserLang('viewer-ja', null, ['ja']);

		await expect(service.isLanguageVisibleToMe(note, 'viewer-unknown')).resolves.toBe(true);
		await expect(service.isLanguageVisibleToMe(note, 'viewer-ja')).resolves.toBe(false);
	});

	test('isLanguageVisibleToMe allows mentions and specified notes regardless of viewing languages', async () => {
		const mentionNote = makeNote({ id: 'note-mention', userId: 'user-mention', mentions: ['viewer-mention'] });
		const dmNote = makeNote({ id: 'note-dm', userId: 'user-dm', visibleUserIds: ['viewer-dm'] });
		await setNoteLang(mentionNote.id, 'ja');
		await setNoteLang(dmNote.id, 'ja');
		await setUserLang('viewer-mention', null, ['other']);
		await setUserLang('viewer-dm', null, ['other']);

		await expect(service.isLanguageVisibleToMe(mentionNote, 'viewer-mention')).resolves.toBe(true);
		await expect(service.isLanguageVisibleToMe(dmNote, 'viewer-dm')).resolves.toBe(true);
	});

	test('isLanguageVisibleToMe allows hashtags when configured', async () => {
		const hashtagNote = makeNote({ id: 'note-hashtag', userId: 'user-hashtag', tags: ['misskey'] });
		await setNoteLang(hashtagNote.id, 'ja');
		await setUserLang('viewer-hashtag', null, ['other'], { showHashtagsInAllLanguages: true });
		await expect(service.isLanguageVisibleToMe(hashtagNote, 'viewer-hashtag')).resolves.toBe(true);
	});
});
