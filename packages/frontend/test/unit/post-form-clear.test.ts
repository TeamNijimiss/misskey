/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { defineComponent, h, nextTick, ref } from 'vue';
import type { Endpoints } from 'misskey-js';
import { host } from '@@/js/config.js';
import MkPostForm from '@/components/MkPostForm.vue';
import { i18n } from '@/i18n.js';
import { globalEvents } from '@/events.js';
import type { MenuButton } from '@/types/menu.js';
import { useUploader } from '@/composables/use-uploader.js';

type PostData = Endpoints['notes/create']['req'];

const state = vi.hoisted(() => ({
	preferences: { rememberNoteVisibility: false, defaultNoteVisibility: 'home', defaultNoteLocalOnly: false, dimension: 0, uploadFolder: 'current-folder' },
	store: { visibility: 'followers', localOnly: false, showPreview: false, reactionAcceptance: null },
	user: { id: 'me', username: 'me', token: 'current', policies: { noteDraftLimit: 0, canScheduleNote: false, scheduleNoteLimit: 0, scheduleNoteMaxDays: 0, maxFileSizeMb: 0 } },
	apiWithDialog: vi.fn(),
	misskeyApi: vi.fn(),
	actions: vi.fn(),
	popupMenu: vi.fn(),
	interruptors: [] as { handler: (note: PostData) => PostData }[],
	alert: vi.fn(),
	chooseFileFromPc: vi.fn(),
	getAccounts: vi.fn(),
}));

vi.mock('@/preferences.js', () => ({ prefer: { s: state.preferences } }));
vi.mock('@/store.js', async () => {
	const { ref } = await import('vue');
	return { store: {
		s: state.store,
		r: { tl: ref(null), tips: ref({ postForm: true }) },
		model: (key: string) => ref(key === 'postFormWithHashtags' ? false : ''),
	} };
});
vi.mock('@/i.js', () => ({ ensureSignin: () => state.user, $i: state.user, incNotesCount: vi.fn(), notesCount: 0 }));
vi.mock('@/utility/misskey-api.js', async (importOriginal) => ({
	...await importOriginal<typeof import('@/utility/misskey-api.js')>(),
	misskeyApi: state.misskeyApi,
}));
vi.mock('@/instance.js', () => ({ instance: { maxNoteTextLength: 3000 } }));
vi.mock('@/plugin.js', () => ({ getPluginHandlers: (type: string) => type === 'note_post_interruptor' ? state.interruptors : [] }));
vi.mock('@/os.js', () => ({
	apiWithDialog: state.apiWithDialog,
	alert: state.alert,
	chooseFileFromPc: state.chooseFileFromPc,
	popupMenu: state.popupMenu,
	actions: state.actions,
	selectUser: async () => ({ id: 'recipient', username: 'recipient', host: 'example.invalid' }),
	inputDatetime: async () => ({ canceled: false, result: new Date(Date.now() + 60_000) }),
}));
vi.mock('@/accounts.js', () => ({
	getAccounts: state.getAccounts,
	getAccountMenu: async ({ onChoose }: { onChoose: (user: { id: string; username: string }) => void }) => {
		const other = { id: 'other', username: 'other', policies: { canScheduleNote: true, scheduleNoteLimit: 10, scheduleNoteMaxDays: 7, maxFileSizeMb: 1 } };
		onChoose(other);
		return [];
	},
}));
vi.mock('@/utility/achievements.js', () => ({ claimAchievement: vi.fn() }));
vi.mock('@/utility/mfm-function-picker.js', () => ({}));
vi.mock('@/utility/tour.js', () => ({}));
vi.mock('@/tips.js', () => ({}));
vi.mock('@/utility/autocomplete.js', () => ({ Autocomplete: class { detach() {} } }));
vi.mock('@/components/MkUploaderItems.vue', () => ({ default: {} }));
vi.mock('@/components/MkNotePreview.vue', () => ({ default: {} }));
vi.mock('@/components/MkPostFormAttaches.vue', () => ({ default: {} }));
vi.mock('@/components/MkPollEditor.vue', () => ({ default: {} }));
vi.mock('@/components/MkNoteSimple.vue', () => ({ default: {} }));
vi.mock('@/components/MkRippleEffect.vue', () => ({ default: {} }));

const nativeURL = URL;

afterEach(() => {
	cleanup();
	state.interruptors.length = 0;
	vi.restoreAllMocks();
	vi.stubGlobal('URL', nativeURL);
});

function renderPostForm(initialText: string, initialVisibility?: PostData['visibility'], initialLocalOnly?: boolean) {
	return render(MkPostForm, {
		props: { autofocus: false, initialText, initialVisibility, initialLocalOnly },
		global: {
			stubs: { MkAvatar: true, MkEllipsis: true, Mfm: true, MkAcct: true, MkTime: true, I18n: true, MkTip: true, XPostFormAttaches: true },
			directives: { tooltip: {}, 'click-anime': {} },
		},
	});
}

function mockDriveUpload() {
	vi.stubGlobal('URL', class extends nativeURL {
		static createObjectURL() { return 'blob:test-file'; }
		static revokeObjectURL() {}
	});
	const header = vi.spyOn(XMLHttpRequest.prototype, 'setRequestHeader');
	const send = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(function (this: XMLHttpRequest) {
		Object.defineProperties(this, { status: { value: 200 }, response: { value: JSON.stringify({ id: 'uploaded' }) } });
		this.dispatchEvent(new Event('load'));
	});
	return { header, send, driveEvent: vi.spyOn(globalEvents, 'emit') };
}

test('共通アップローダーではログイン中のドライブ設定を使い、投稿者の認証情報が失われたら送信を止める', async () => {
	const { header, send, driveEvent } = mockDriveUpload();
	let drive!: ReturnType<typeof useUploader>;
	let composer!: ReturnType<typeof useUploader>;
	render(defineComponent({
		setup() {
			drive = useUploader();
			composer = useUploader({ getUploadAccount: async () => null });
			return () => null;
		},
	}));
	const file = new File([], 'note.txt', { type: 'text/plain' });
	drive.addFiles([file]);
	await drive.upload();
	expect(header).toHaveBeenCalledWith('Authorization', 'Bearer current');
	expect((send.mock.calls[0][0] as FormData).get('folderId')).toBe('current-folder');
	expect(driveEvent).toHaveBeenCalledWith('driveFileCreated', { id: 'uploaded' });
	composer.addFiles([file]);
	await composer.upload();
	expect(send).toHaveBeenCalledTimes(1);
	expect(composer.items.value[0]).toMatchObject({ uploadFailed: true, uploading: false, uploaded: null });
});

test.each([
	{ hasToken: true, withFile: false }, { hasToken: false, withFile: false },
	{ hasToken: true, withFile: true }, { hasToken: false, withFile: true },
])('予約はフォームで選んだアカウントに保存し、認証情報がなければ入力を保持する (token: $hasToken, file: $withFile)', async ({ hasToken, withFile }) => {
	vi.clearAllMocks();
	state.getAccounts.mockResolvedValue([
		{ host: 'elsewhere.invalid', id: 'other', token: 'wrong-host' },
		{ host, id: 'other', token: hasToken ? 'selected' : null },
	]);
	state.apiWithDialog.mockResolvedValue({ createdDraft: { id: 'draft' } });
	state.chooseFileFromPc.mockResolvedValue([new File(['attachment'], 'note.txt', { type: 'text/plain' })]);
	const { header, send, driveEvent } = mockDriveUpload();
	const form = renderPostForm('予約する本文');
	await fireEvent.click(form.container.querySelector('button:has(mk-avatar-stub)')!);
	if (withFile) await fireEvent.click(form.container.querySelector('button:has(.ti-photo-plus)')!);
	await fireEvent.click(form.container.querySelector('button:has(.ti-calendar-clock)')!);
	await fireEvent.click(form.getByTestId('post-form-submit'));
	if (hasToken) {
		await waitFor(() => expect(state.apiWithDialog).toHaveBeenCalledWith('notes/drafts/create', expect.objectContaining({
			text: '予約する本文', isActuallyScheduled: true, fileIds: withFile ? ['uploaded'] : [],
		}), 'selected'));
	} else {
		await waitFor(() => expect(state.alert).toHaveBeenCalledOnce());
		expect(state.apiWithDialog).not.toHaveBeenCalled();
		expect((form.getByTestId('post-form-text') as HTMLTextAreaElement).value).toBe('予約する本文');
	}
	if (hasToken && withFile) {
		expect(header).toHaveBeenCalledWith('Authorization', 'Bearer selected');
		expect((send.mock.calls[0][0] as FormData).get('folderId')).toBeNull();
		expect(driveEvent).not.toHaveBeenCalledWith('driveFileCreated', expect.anything());
	} else {
		expect(send).not.toHaveBeenCalled();
	}
});

test('通常投稿は警告とプラグインを1回ずつ通してその場で送信する', async () => {
	vi.clearAllMocks();
	const text = '$[x2 本文]';
	const handler = vi.fn((note: PostData): PostData => ({ ...note, visibility: 'followers' }));
	state.interruptors.push({ handler });
	state.actions.mockResolvedValue({ canceled: false, result: 'home' });
	state.misskeyApi.mockResolvedValue(undefined);

	const form = renderPostForm(text, 'public');
	await fireEvent.click(form.getByTestId('post-form-submit'));
	await waitFor(() => expect(state.misskeyApi).toHaveBeenCalledWith('notes/create', expect.objectContaining({
		text, visibility: 'followers',
	}), 'current'));
	expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ visibility: 'home' }));
	expect(handler.mock.calls[0][0]).not.toHaveProperty('scheduledAt');
	expect(state.actions).toHaveBeenCalledOnce();
	expect(state.apiWithDialog).not.toHaveBeenCalled();
});

test.each(['create', 'update'] as const)('予約の%sに警告とプラグインの結果を適用する', async (operation) => {
	vi.clearAllMocks();
	const text = '$[x2 本文]';
	const handler = vi.fn((note: PostData): PostData => ({
		...note, text: '加工した本文', cw: '注釈', visibility: 'specified', visibleUserIds: ['recipient'], mediaIds: ['attached'],
	}));
	state.interruptors.push({ handler });
	state.actions.mockResolvedValue({ canceled: false, result: 'home' });
	state.getAccounts.mockResolvedValue([{ host, id: 'other', token: 'selected' }]);
	state.apiWithDialog.mockResolvedValue({ createdDraft: { id: 'draft' }, updatedDraft: { id: 'draft' } });

	const form = renderPostForm(text, 'public');
	await fireEvent.click(form.container.querySelector('button:has(mk-avatar-stub)')!);
	await fireEvent.click(form.container.querySelector('button:has(.ti-calendar-clock)')!);
	await fireEvent.click(form.container.querySelector('button:has(.ti-hash)')!);
	await fireEvent.update(form.container.querySelector('input[list="hashtags"]')!, 'tag1  tag2');

	if (operation === 'update') {
		await fireEvent.click(form.container.querySelector('button:has(.ti-dots)')!);
		const menu: MenuButton[] = state.popupMenu.mock.lastCall![0];
		await menu.find(item => item.text === i18n.ts._drafts.saveToDraft)!.action(new MouseEvent('click'));
		await waitFor(() => expect(state.apiWithDialog).toHaveBeenCalledWith('notes/drafts/create', expect.objectContaining({
			text, hashtag: 'tag1  tag2', visibility: 'public', isActuallyScheduled: false,
		}), 'selected'));
		expect(state.actions).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	}

	await fireEvent.click(form.getByTestId('post-form-submit'));
	await waitFor(() => expect(state.apiWithDialog).toHaveBeenCalledWith(`notes/drafts/${operation}`, expect.objectContaining({
		text: '加工した本文', hashtag: null, cw: '注釈', visibility: 'specified', visibleUserIds: ['recipient'], fileIds: ['attached'],
		isActuallyScheduled: true, scheduledAt: expect.any(Number), ...(operation === 'update' ? { draftId: 'draft' } : {}),
	}), 'selected'));
	expect(state.actions).toHaveBeenCalledOnce();
	expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
		text: text + ' #tag1 #tag2', visibility: 'home', scheduledAt: expect.any(Number),
	}));
});

test('指定公開の予約では連合無効の設定と編集用ハッシュタグを保持する', async () => {
	vi.clearAllMocks();
	const handler = vi.fn((note: PostData) => note);
	state.interruptors.push({ handler });
	state.getAccounts.mockResolvedValue([{ host, id: 'other', token: 'selected' }]);
	state.apiWithDialog.mockResolvedValue({ createdDraft: { id: 'draft' } });
	const text = '@recipient@example.invalid 本文';
	const form = renderPostForm(text, 'specified', true);
	await fireEvent.click(form.container.querySelector('button:has(mk-avatar-stub)')!);
	await fireEvent.click(form.container.querySelector('button:has(.ti-plus)')!);
	await fireEvent.click(form.container.querySelector('button:has(.ti-calendar-clock)')!);
	await fireEvent.click(form.container.querySelector('button:has(.ti-hash)')!);
	await fireEvent.update(form.container.querySelector('input[list="hashtags"]')!, 'tag');
	await fireEvent.click(form.getByTestId('post-form-submit'));
	await waitFor(() => expect(state.apiWithDialog).toHaveBeenCalledWith('notes/drafts/create', expect.objectContaining({
		text, hashtag: 'tag', localOnly: true, visibility: 'specified', visibleUserIds: ['recipient'],
	}), 'selected'));
	expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: text + ' #tag', localOnly: true }));
});

test('予約の公開前警告でキャンセルすると本文が残る', async () => {
	vi.clearAllMocks();
	const text = '$[x2 本文]';
	const handler = vi.fn((note: PostData) => note);
	state.interruptors.push({ handler });
	state.actions.mockResolvedValue({ canceled: false, result: 'cancel' });
	const form = renderPostForm(text, 'public');
	await fireEvent.click(form.container.querySelector('button:has(mk-avatar-stub)')!);
	await fireEvent.click(form.container.querySelector('button:has(.ti-calendar-clock)')!);
	await fireEvent.click(form.getByTestId('post-form-submit'));
	await waitFor(() => expect((form.getByTestId('post-form-submit') as HTMLButtonElement).disabled).toBe(false));
	expect(state.actions).toHaveBeenCalledOnce();
	expect(handler).not.toHaveBeenCalled();
	expect(state.apiWithDialog).not.toHaveBeenCalled();
	expect((form.getByTestId('post-form-text') as HTMLTextAreaElement).value).toBe(text);
});

test.each([
	[false, false], [false, true], [true, false], [true, true],
])('消去後も公開範囲と連合設定を維持する（記憶: %s、既定の連合無効: %s）', async (remember, defaultLocalOnly) => {
	state.preferences.rememberNoteVisibility = remember;
	state.preferences.defaultNoteLocalOnly = defaultLocalOnly;
	state.store.localOnly = !defaultLocalOnly;
	const form = ref<InstanceType<typeof MkPostForm>>();
	const result = render(defineComponent({
		setup: () => () => h(MkPostForm, { ref: form, mock: true, autofocus: false, initialText: '消去する本文' }),
	}), {
		global: {
			stubs: { MkAvatar: true, MkEllipsis: true, Mfm: true, MkAcct: true, MkTime: true, I18n: true, MkTip: true, XPostFormAttaches: true },
			directives: { tooltip: {}, 'click-anime': {} },
		},
	});
	const expectedVisibility = remember ? 'followers' : 'home';
	const expectedLocalOnly = remember ? !defaultLocalOnly : defaultLocalOnly;
	expect(result.getByText(i18n.ts._visibility[expectedVisibility])).toBeTruthy();
	expect(result.container.querySelector('.ti-rocket-off') != null).toBe(expectedLocalOnly);
	form.value?.clear();
	await nextTick();
	expect((result.getByTestId('post-form-text') as HTMLTextAreaElement).value).toBe('');
	expect(result.getByText(i18n.ts._visibility[expectedVisibility])).toBeTruthy();
	expect(result.container.querySelector('.ti-rocket-off') != null).toBe(expectedLocalOnly);
});
