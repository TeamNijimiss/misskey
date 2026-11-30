/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { defineComponent, h, nextTick, ref } from 'vue';
import { host } from '@@/js/config.js';
import MkPostForm from '@/components/MkPostForm.vue';
import { i18n } from '@/i18n.js';
import { globalEvents } from '@/events.js';
import { useUploader } from '@/composables/use-uploader.js';

const state = vi.hoisted(() => ({
	preferences: { rememberNoteVisibility: false, defaultNoteVisibility: 'home', defaultNoteLocalOnly: false, dimension: 0, uploadFolder: 'current-folder' },
	store: { visibility: 'followers', localOnly: false, showPreview: false, reactionAcceptance: null },
	user: { id: 'me', username: 'me', token: 'current', policies: { noteDraftLimit: 0, canScheduleNote: false, scheduleNoteLimit: 0, scheduleNoteMaxDays: 0, maxFileSizeMb: 0 } },
	apiWithDialog: vi.fn(),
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
vi.mock('@/i.js', () => ({ ensureSignin: () => state.user, $i: state.user }));
vi.mock('@/instance.js', () => ({ instance: { maxNoteTextLength: 3000 } }));
vi.mock('@/plugin.js', () => ({ getPluginHandlers: () => [] }));
vi.mock('@/os.js', () => ({
	apiWithDialog: state.apiWithDialog,
	alert: state.alert,
	chooseFileFromPc: state.chooseFileFromPc,
	popupMenu: vi.fn(),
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
vi.mock('@/utility/achievements.js', () => ({}));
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
	vi.restoreAllMocks();
	vi.stubGlobal('URL', nativeURL);
});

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
	const form = render(MkPostForm, {
		props: { autofocus: false, initialText: '予約する本文' },
		global: {
			stubs: { MkAvatar: true, MkEllipsis: true, Mfm: true, MkAcct: true, MkTime: true, I18n: true, MkTip: true, XPostFormAttaches: true },
			directives: { tooltip: {}, 'click-anime': {} },
		},
	});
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
