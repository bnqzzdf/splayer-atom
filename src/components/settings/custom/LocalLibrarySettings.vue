<script setup lang="ts">
import { useLibraryStore } from "@/stores/library";
import { subscribeCoreControlEvent } from "@/core/controlEventClient";
import { toast } from "@/composables/useToast";
import FolderManager from "@/components/library/FolderManager.vue";

const { t } = useI18n();
const libraryStore = useLibraryStore();
const { scanDirs, scanning, scanProgress } = storeToRefs(libraryStore);

const lastPermissionErrors = ref(0);
const lastIoErrors = ref(0);
const lastIoErrorSamples = ref<string[]>([]);
const samplesExpanded = ref(false);
let unsubscribeScan: (() => void) | null = null;
let disposed = false;

const scanPercent = computed(() => {
  if (!scanProgress.value?.total) return 0;
  return Math.min(100, Math.round((scanProgress.value.scanned / scanProgress.value.total) * 100));
});

const livePermissionErrors = computed(() => scanProgress.value?.permissionErrorCount ?? 0);
const liveIoErrors = computed(() => scanProgress.value?.ioErrorCount ?? 0);

const syncLastIoErrors = async (): Promise<void> => {
  const res = await libraryStore.getMetadataStatus().catch(() => null);
  if (disposed || !res?.success || !res.data) return;
  lastPermissionErrors.value = res.data.lastScanPermissionErrors ?? 0;
  lastIoErrors.value = res.data.lastScanIoErrors ?? 0;
  lastIoErrorSamples.value = res.data.lastScanIoErrorSamples ?? [];
};

onMounted(() => {
  void libraryStore.syncScanProgress();
  void syncLastIoErrors();
  unsubscribeScan = subscribeCoreControlEvent("libraryScanProgress", (data) => {
    if (data.phase === "done") {
      const count = data.ioErrorCount ?? 0;
      lastPermissionErrors.value = data.permissionErrorCount ?? 0;
      lastIoErrors.value = count;
      lastIoErrorSamples.value = data.ioErrorSamples ?? [];
      if (lastPermissionErrors.value) {
        toast.warning(t("library.scanPermissionError", { count: lastPermissionErrors.value }));
      }
      if (count > 0) {
        toast.warning(t("library.scanIoErrorToast", { count }));
      }
      void syncLastIoErrors();
    }
  });
});

onBeforeUnmount(() => {
  disposed = true;
  unsubscribeScan?.();
  unsubscribeScan = null;
});
</script>

<template>
  <div class="flex flex-col gap-8">
    <section class="flex flex-col gap-3">
      <div>
        <h3 class="text-lg font-semibold text-on-surface">{{ t("library.musicDirectories") }}</h3>
        <p class="mt-1 text-sm text-on-surface-variant/60">
          {{ t("library.musicDirectoriesDescription") }}
        </p>
      </div>
      <FolderManager />
    </section>

    <section class="flex flex-col gap-3">
      <div>
        <h3 class="text-lg font-semibold text-on-surface">{{ t("library.scanLibrary") }}</h3>
        <p class="mt-1 text-sm text-on-surface-variant/60">
          {{ t("library.scanLibraryDescription") }}
        </p>
      </div>

      <div class="flex items-center gap-2">
        <SButton
          type="primary"
          variant="secondary"
          :disabled="scanDirs.length === 0 || scanning"
          @click="libraryStore.startScan(true)"
        >
          <template #icon><IconLucideRefreshCw /></template>
          {{ t("library.scanIncremental") }}
        </SButton>
        <SButton
          variant="secondary"
          :disabled="scanDirs.length === 0 || scanning"
          @click="libraryStore.startScan(false)"
        >
          {{ t("library.scanAll") }}
        </SButton>
        <SButton
          v-if="scanning"
          type="error"
          variant="secondary"
          @click="libraryStore.cancelScan()"
        >
          {{ t("library.cancelScan") }}
        </SButton>
      </div>

      <div
        v-if="scanning && scanProgress"
        class="flex flex-wrap items-center gap-2 rounded-lg bg-on-surface/4 px-3 py-2 text-sm text-on-surface-variant/70"
      >
        <SLoading class="size-3.5 shrink-0 text-primary" />
        <span v-if="scanProgress.stage === 'discovering'">{{ t("library.scanDiscovering") }}</span>
        <span v-else-if="scanProgress.stage === 'finalizing'">
          {{ t("library.scanFinalizing") }}
        </span>
        <span v-else class="tabular-nums">
          {{
            t("library.scanProgress", { scanned: scanProgress.scanned, total: scanProgress.total })
          }}
        </span>
        <span
          v-if="
            scanProgress.stage !== 'discovering' &&
            scanProgress.stage !== 'finalizing' &&
            scanProgress.total
          "
          class="font-mono text-on-surface-variant/45"
        >
          {{ scanPercent }}%
        </span>
        <span
          v-if="liveIoErrors || livePermissionErrors"
          class="ml-auto inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300"
        >
          <IconLucideAlertTriangle class="size-3.5 shrink-0" />
          <span v-if="livePermissionErrors">
            {{ t("library.scanPermissionError", { count: livePermissionErrors }) }}
          </span>
          <span v-if="liveIoErrors">{{ t("library.scanIoErrorLive", { count: liveIoErrors }) }}</span>
        </span>
      </div>
      <p v-else class="text-xs text-on-surface-variant/50">{{ t("library.scanIdleHint") }}</p>

      <div
        v-if="!scanning && (lastIoErrors || lastPermissionErrors)"
        role="alert"
        class="flex flex-col gap-2 rounded-xl border border-solid border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 font-medium">
            <IconLucideAlertTriangle class="size-4 shrink-0 text-amber-600 dark:text-amber-300" />
            <span v-if="lastPermissionErrors">
              {{ t("library.scanPermissionError", { count: lastPermissionErrors }) }}
            </span>
            <span v-if="lastIoErrors">{{ t("library.scanIoErrorSummary", { count: lastIoErrors }) }}</span>
          </div>
          <button
            v-if="lastIoErrorSamples.length > 0"
            type="button"
            class="text-xs font-medium underline underline-offset-2 opacity-80 hover:opacity-100"
            @click="samplesExpanded = !samplesExpanded"
          >
            {{
              samplesExpanded
                ? t("library.scanIoErrorHideSamples")
                : t("library.scanIoErrorShowSamples", { count: lastIoErrorSamples.length })
            }}
          </button>
        </div>
        <p v-if="lastPermissionErrors" class="m-0 leading-relaxed opacity-85">
          {{ t("library.scanPermissionHint") }}
        </p>
        <p v-if="lastIoErrors" class="m-0 leading-relaxed opacity-85">
          {{ t("library.scanIoErrorHint") }}
        </p>
        <ul
          v-if="samplesExpanded && lastIoErrorSamples.length > 0"
          class="m-0 flex flex-col gap-1 rounded-lg bg-black/5 px-3 py-2 font-mono text-[11px] dark:bg-white/5"
        >
          <li v-for="sample in lastIoErrorSamples" :key="sample" class="break-all">
            {{ sample }}
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>
