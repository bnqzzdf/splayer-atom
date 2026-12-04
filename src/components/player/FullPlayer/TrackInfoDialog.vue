<script setup lang="ts">
import type { TrackInfoResult, TrackInfoSection } from "@shared/types/trackInfo";
import { trackInfoClient } from "@/core/trackInfoClient";
import type { TrackInfoRequest } from "./useTrackInfoShortcut";

const props = defineProps<{ request?: TrackInfoRequest }>();
const open = defineModel<boolean>("open", { default: false });
const { t } = useI18n();
const activeTab = ref<TrackInfoSection>("overview");
const providerId = ref("");
const scroll = shallowRef<HTMLElement>();
const results = reactive(new Map<string, TrackInfoResult>());
const pending = reactive(new Set<string>());
const provider = computed(() => props.request?.providers.find(({ id }) => id === providerId.value));
const options = computed(
  () => props.request?.providers.map(({ id, name }) => ({ value: id, label: name })) ?? [],
);
const tabs = computed(() => [
  { key: "overview", label: t("trackInfo.overview") },
  ...(provider.value?.editions ? [{ key: "editions", label: t("trackInfo.editions") }] : []),
]);
const key = computed(() => JSON.stringify([providerId.value, activeTab.value]));
const result = computed(() => results.get(key.value));
const loading = computed(() => pending.has(key.value));

const loadSection = async (): Promise<void> => {
  const request = props.request;
  const selected = provider.value;
  const section = activeTab.value;
  const queryKey = key.value;
  if (!request || !selected || pending.has(queryKey)) return;
  pending.add(queryKey);
  const data = await trackInfoClient.get(selected, request.track, section);
  if (props.request !== request) return;
  pending.delete(queryKey);
  results.set(queryKey, data);
};

watch(
  () => props.request,
  (request) => {
    activeTab.value = "overview";
    providerId.value = request?.provider.id ?? "";
    results.clear();
    pending.clear();
    if (request) results.set(key.value, { status: "ok", entries: request.overview });
    scroll.value?.scrollTo({ top: 0 });
  },
  { immediate: true },
);

watch(key, () => {
  scroll.value?.scrollTo({ top: 0 });
  if (!result.value) void loadSection();
});

const selectTab = (tab: string): void => {
  activeTab.value = tab === "editions" && provider.value?.editions ? "editions" : "overview";
};

const selectProvider = (id: string | number | boolean): void => {
  if (typeof id === "string" && id !== providerId.value) {
    activeTab.value = "overview";
    providerId.value = id;
  }
};
</script>

<template>
  <SDialog
    v-model:open="open"
    :title="t('trackInfo.name')"
    :description="request?.track.title"
    width="min(720px, calc(100vw - 24px))"
    height="min(680px, calc(100dvh - 32px))"
    cover
    destroy-on-close
  >
    <div class="flex h-full min-h-0 flex-col">
      <div
        class="flex shrink-0 items-center justify-between gap-2 px-3 sm:px-5 border-x-0 border-t-0 border-b border-solid border-outline-variant/30"
      >
        <div class="min-w-0 overflow-x-auto">
          <STabs
            :model-value="activeTab"
            :tabs="tabs"
            type="bar"
            size="medium"
            @update:model-value="selectTab"
          />
        </div>
        <div v-if="options.length > 1" class="w-28 shrink-0">
          <SSelect
            :model-value="providerId"
            :options="options"
            :aria-label="t('trackInfo.provider')"
              cover
            @update:model-value="selectProvider"
          />
        </div>
      </div>

      <div ref="scroll" class="min-h-0 flex-1 overflow-y-auto px-5 sm:px-7 pb-4">
        <div
          v-if="loading"
          class="flex items-center gap-2 py-6 text-sm text-on-surface-variant"
          role="status"
        >
          <SLoading />
          {{ t("trackInfo.loading") }}
        </div>
        <div
          v-else-if="result?.status === 'unavailable'"
          class="flex flex-wrap items-center gap-3 py-5 text-sm text-on-surface-variant"
        >
          {{ t("trackInfo.loadError") }}
          <SButton variant="outline" size="small" @click="loadSection">
            {{ t("common.retry") }}
          </SButton>
        </div>
        <p v-else-if="result?.status === 'empty'" class="py-6 text-sm text-on-surface-variant">
          {{ t(activeTab === "editions" ? "trackInfo.emptyEditions" : "trackInfo.emptyOverview") }}
        </p>
        <div v-else-if="result?.status === 'ok'" class="divide-y divide-outline-variant/30">
          <article
            v-for="entry in result.entries"
            :key="entry.id"
            class="min-w-0 py-4 [overflow-wrap:anywhere]"
          >
            <header class="flex min-w-0 items-center gap-3">
              <SImg
                v-if="entry.thumbnail"
                :src="entry.thumbnail"
                class="size-10 shrink-0 rounded-md"
                alt=""
              />
              <h3 class="text-base font-semibold">{{ entry.title }}</h3>
            </header>
            <p v-if="entry.text" class="mt-2 whitespace-pre-wrap text-sm leading-relaxed">
              {{ entry.text }}
            </p>
            <dl
              v-if="entry.facts?.length"
              class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm"
            >
              <div v-for="(fact, index) in entry.facts" :key="index" class="contents">
                <dt class="text-on-surface-variant">{{ fact.label }}</dt>
                <dd class="m-0">{{ fact.value }}</dd>
              </div>
            </dl>
            <div
              v-if="entry.images?.length"
              class="mt-3 grid max-w-sm grid-cols-2 gap-2 sm:grid-cols-3"
            >
              <SImg
                v-for="image in entry.images"
                :key="image"
                :src="image"
                :alt="entry.title"
                class="aspect-square w-full rounded-lg"
              />
            </div>
            <div v-if="entry.links?.length" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <a
                v-for="(link, index) in entry.links"
                :key="index"
                :href="link.url"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary underline underline-offset-3"
              >
                {{ link.label }}
              </a>
            </div>
          </article>
        </div>
      </div>
    </div>
  </SDialog>
</template>
