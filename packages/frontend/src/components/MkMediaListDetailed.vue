<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkMediaList ref="gallery" detailed :mediaList="mediaList" :user="user" :raw="raw"/>
</template>

<script lang="ts" setup>
import { useTemplateRef } from 'vue';
import type * as Misskey from 'misskey-js';
import MkMediaList from '@/components/MkMediaList.vue';

defineProps<{
	mediaList: Misskey.entities.DriveFile[];
	user?: Misskey.entities.UserLite;
	raw?: boolean;
}>();

const gallery = useTemplateRef('gallery');
defineExpose({
	openGallery: () => gallery.value?.openGallery(),
});
</script>
