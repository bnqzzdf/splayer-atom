<script setup lang="ts">
import type { LocalMetadataStatus } from "@shared/types/library";
import { useLibraryStore } from "@/stores/library";
import IconChevronDown from "~icons/lucide/chevron-down";
import IconRefreshCw from "~icons/lucide/refresh-cw";
import IconSparkles from "~icons/lucide/sparkles";
import IconTriangleAlert from "~icons/lucide/triangle-alert";
import IconX from "~icons/lucide/x";

const { t } = useI18n();
const libraryStore = useLibraryStore();
const { scanning, scanProgress, metadataRefreshDismissed } = storeToRefs(libraryStore);

const metadataStatus = shallowRef<LocalMetadataStatus | null>(null);
const ioWarningDismissed = ref(false);
const ioSamplesExpanded = ref(false);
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

const ioErrorCount = computed(() =>
  scanning.value ? scanProgress.value?.ioErrorCount ?? 0 : metadataStatus.value?.lastScanIoErrors ?? 0,
);
const permissionErrorCount = computed(() =>
  scanning.value
    ? scanProgress.value?.permissionErrorCount ?? 0
    : metadataStatus.value?.lastScanPermissionErrors ?? 0,
);
const ioErrorSamples = computed(() =>
  (scanning.value
    ? scanProgress.value?.ioErrorSamples
    : metadataStatus.value?.lastScanIoErrorSamples
  )?.slice(0, 10) ?? [],
);

const ioWarningVisible = computed(
  () => !ioWarningDismissed.value && (ioErrorCount.value > 0 || permissionErrorCount.value > 0),
);

const triggerRefreshScan = (): void => {
  if (scanning.value) return;
  void libraryStore.startScan(false);
};

watch(
  () => [libraryStore.revision, scanning.value] as const,
  ([, isScanning], prev) => {
    if (isScanning && !prev?.[1]) {
      ioWarningDismissed.value = false;
      ioSamplesExpanded.value = false;
    }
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
  <div v-if="(visible && metadataStatus) || ioWarningVisible" class="flex flex-col gap-2 mx-5 mb-2">
    <div
      v-if="visible && metadataStatus"
      class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-solid border-primary/20 bg-primary/8 px-3.5 py-2 text-sm text-on-surface"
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

    <div
      v-if="ioWarningVisible"
      role="alert"
      class="flex flex-col gap-2 rounded-xl border border-solid border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-sm text-on-surface"
    >
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="flex min-w-0 flex-1 items-start gap-2">
          <IconTriangleAlert class="mt-0.5 size-4 shrink-0 text-amber-500" />
          <div class="min-w-0 flex-1">
            <template v-if="permissionErrorCount">
              <div class="text-xs sm:text-sm font-medium leading-snug">
                {{ t("library.scanPermissionError", { count: permissionErrorCount }) }}
              </div>
              <div class="mt-0.5 text-[11px] sm:text-xs text-on-surface-variant/80">
                {{ t("library.scanPermissionHint") }}
              </div>
            </template>
            <div v-if="ioErrorCount" class="text-xs sm:text-sm font-medium leading-snug">
              {{ t("classical.ioError.scanBannerTitle", { count: ioErrorCount }) }}
            </div>
            <div v-if="ioErrorCount" class="mt-0.5 text-[11px] sm:text-xs text-on-surface-variant/80">
              {{ t("classical.ioError.scanBannerHint") }}
            </div>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <SButton
            v-if="ioErrorSamples.length > 0"
            variant="ghost"
            size="small"
            round
            @click="ioSamplesExpanded = !ioSamplesExpanded"
          >
            <span>
              {{
                ioSamplesExpanded
                  ? t("classical.ioError.hideSamples")
                  : t("classical.ioError.showSamples", { count: ioErrorSamples.length })
              }}
            </span>
            <IconChevronDown
              class="ml-1 size-3.5 transition-transform duration-200"
              :class="ioSamplesExpanded ? 'rotate-180' : ''"
            />
          </SButton>
          <SButton
            variant="ghost"
            size="small"
            circle
            :title="t('classical.refreshBanner.dismiss')"
            @click="ioWarningDismissed = true"
          >
            <template #icon><IconX class="size-3.5" /></template>
          </SButton>
        </div>
      </div>

      <ul
        v-if="ioSamplesExpanded && ioErrorSamples.length > 0"
        class="m-0 flex max-h-40 list-none flex-col gap-1 overflow-y-auto rounded-lg bg-on-surface/6 px-3 py-2 font-mono text-[11px] text-on-surface-variant"
      >
        <li v-for="sample in ioErrorSamples" :key="sample" class="break-all">
          {{ sample }}
        </li>
      </ul>
    </div>
  </div>
</template>
