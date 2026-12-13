<script setup lang="ts">
import type { LocalMetadataStatus } from "@shared/types/library";
import { useLibraryStore } from "@/stores/library";
import IconRefreshCw from "~icons/lucide/refresh-cw";
import IconSparkles from "~icons/lucide/sparkles";
import IconX from "~icons/lucide/x";

const { t } = useI18n();
const libraryStore = useLibraryStore();
const { scanning, metadataRefreshDismissed } = storeToRefs(libraryStore);

const metadataStatus = shallowRef<LocalMetadataStatus | null>(null);
let fetchSeq = 0;

const refreshStatus = async (): Promise<void> => {
  const seq = ++fetchSeq;
  const result = await libraryStore.getMetadataStatus();
  if (seq !== fetchSeq) return;
  metadataStatus.value = result.success && result.data ? result.data : null;
};

const visible = computed(
  () =>
    !metadataRefreshDismissed.value &&
    !!metadataStatus.value?.needsRefresh &&
    metadataStatus.value.staleTracks > 0,
);

const triggerRefreshScan = (): void => {
  if (scanning.value) return;
  void libraryStore.startScan(false);
};

watch(
  () => [libraryStore.revision, scanning.value] as const,
  ([, isScanning], prev) => {
    if (!isScanning && (!prev || prev[1] || prev[0] !== libraryStore.revision)) {
      void refreshStatus();
    }
  },
);

onMounted(() => {
  void refreshStatus();
});
</script>

<template>
  <div
    v-if="visible && metadataStatus"
    class="mx-5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-solid border-primary/20 bg-primary/8 px-3.5 py-2 text-sm text-on-surface"
  >
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <IconSparkles class="size-4 shrink-0 text-primary" />
      <span class="min-w-0 text-xs sm:text-sm leading-snug">
        {{ t("classical.refreshBanner.message", { count: metadataStatus.staleTracks }) }}
      </span>
    </div>
    <div class="flex shrink-0 items-center gap-1.5">
      <SButton
        type="primary"
        size="small"
        round
        :loading="scanning"
        :disabled="scanning"
        @click="triggerRefreshScan"
      >
        <template #icon><IconRefreshCw /></template>
        {{ scanning ? t("classical.refreshBanner.scanning") : t("classical.refreshBanner.action") }}
      </SButton>
      <SButton
        variant="ghost"
        size="small"
        circle
        :title="t('classical.refreshBanner.dismiss')"
        @click="libraryStore.dismissMetadataRefresh()"
      >
        <template #icon><IconX class="size-3.5" /></template>
      </SButton>
    </div>
  </div>
</template>
