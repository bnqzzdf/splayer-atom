<script setup lang="ts">
import type { MusicCommentResponse } from "@shared/types/comment";
import { commentsClient, LINER_NOTES_SOURCE_ID } from "@/core/commentsClient";
import type { TrackInfoRequest } from "./useTrackInfoShortcut";

const props = defineProps<{ request?: TrackInfoRequest }>();
const open = defineModel<boolean>("open", { default: false });
const { t } = useI18n();
const activeTab = ref("overview");
const editions = shallowRef<MusicCommentResponse>();
const loading = ref(false);
const scroll = shallowRef<HTMLElement>();
const tabs = computed(() => [
  { key: "overview", label: t("trackInfo.overview") },
  { key: "editions", label: t("trackInfo.editions") },
]);
const entries = computed(() =>
  activeTab.value === "overview"
    ? (props.request?.overview ?? [])
    : editions.value?.ok
      ? editions.value.data.list
      : [],
);

const sourceLink = (value: string): string | undefined => {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    return undefined;
  }
};

const loadEditions = async (): Promise<void> => {
  const request = props.request;
  if (!request || loading.value) return;
  loading.value = true;
  const result = await commentsClient.get({
    sourceId: LINER_NOTES_SOURCE_ID,
    track: request.track,
    type: "new",
    page: 1,
    limit: 50,
  });
  if (props.request !== request) return;
  editions.value = result;
  loading.value = false;
};

watch(
  () => props.request,
  () => {
    activeTab.value = "overview";
    editions.value = undefined;
    loading.value = false;
    scroll.value?.scrollTo({ top: 0 });
  },
);

watch(activeTab, (tab) => {
  scroll.value?.scrollTo({ top: 0 });
  if (tab === "editions" && !editions.value) void loadEditions();
});
</script>

<template>
  <SDialog
    v-model:open="open"
    :title="t('trackInfo.name')"
    :description="request?.track.title"
    width="min(720px, calc(100vw - 24px))"
    height="min(680px, calc(100dvh - 32px))"
    destroy-on-close
  >
    <div class="flex h-full min-h-0 flex-col">
      <div class="shrink-0 px-3 sm:px-5 border-b border-solid border-outline-variant/30">
        <STabs v-model="activeTab" :tabs="tabs" type="bar" size="medium" />
      </div>

      <div ref="scroll" class="min-h-0 flex-1 overflow-y-auto px-5 sm:px-7 pb-4">
        <div
          v-if="activeTab === 'editions' && loading"
          class="flex items-center gap-2 py-6 text-sm text-on-surface-variant"
          role="status"
        >
          <SLoading />
          {{ t("trackInfo.loadingEditions") }}
        </div>
        <div
          v-else-if="activeTab === 'editions' && editions?.ok === false"
          class="flex flex-wrap items-center gap-3 py-5 text-sm text-on-surface-variant"
        >
          {{ t("trackInfo.loadError") }}
          <SButton variant="outline" size="small" @click="loadEditions">
            {{ t("common.retry") }}
          </SButton>
        </div>
        <p
          v-else-if="activeTab === 'editions' && editions && !entries.length"
          class="py-6 text-sm text-on-surface-variant"
        >
          {{ t("trackInfo.emptyEditions") }}
        </p>
        <div v-else class="divide-y divide-outline-variant/30">
          <article
            v-for="entry in entries"
            :key="entry.id"
            class="min-w-0 py-4 [overflow-wrap:anywhere]"
          >
            <header class="flex min-w-0 items-center gap-3">
              <SImg
                v-if="entry.avatar"
                :src="entry.avatar"
                class="size-10 shrink-0 rounded-md"
                alt=""
              />
              <h3 class="text-base font-semibold">{{ entry.userName }}</h3>
            </header>
            <p class="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{{ entry.text }}</p>
            <div
              v-if="entry.images?.length"
              class="mt-3 grid max-w-sm grid-cols-2 gap-2 sm:grid-cols-3"
            >
              <SImg
                v-for="image in entry.images"
                :key="image"
                :src="image"
                :alt="entry.userName"
                class="aspect-square w-full rounded-lg"
              />
            </div>
            <div v-if="entry.reply?.length" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <template v-for="detail in entry.reply" :key="detail.id">
                <a
                  v-if="sourceLink(detail.text)"
                  :href="sourceLink(detail.text)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-primary underline underline-offset-3"
                >
                  {{ detail.userName }}
                </a>
                <p v-else class="text-on-surface-variant">
                  {{ detail.userName }} · {{ detail.text }}
                </p>
              </template>
            </div>
          </article>
        </div>
      </div>
    </div>
  </SDialog>
</template>
