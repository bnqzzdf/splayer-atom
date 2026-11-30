<script setup lang="ts">
import { toast } from "@/composables/useToast";
import { dialog } from "@/composables/useDialog";
import { formatFileSize } from "@/utils/format";
import type { Component } from "vue";
import IconLucideTrash2 from "~icons/lucide/trash-2";
import IconLucideRotateCcw from "~icons/lucide/rotate-ccw";
import IconLucideRefreshCw from "~icons/lucide/refresh-cw";
import IconLucideImage from "~icons/lucide/image";
import IconLucideUserRound from "~icons/lucide/user-round";
import IconLucideImagePlus from "~icons/lucide/image-plus";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideMic2 from "~icons/lucide/mic-2";
import IconLucideFileText from "~icons/lucide/file-text";
import IconLucideSearch from "~icons/lucide/search";
import IconLucideDatabase from "~icons/lucide/database";
import { useCacheStats } from "@/composables/useCacheStats";
import { cacheClient } from "@/core/cacheClient";
import type { CacheCategory, CacheKind } from "@shared/types/cache";
import CoreDirectoryPicker from "@/web/CoreDirectoryPicker.vue";

defineOptions({ inheritAttrs: false });

const props = defineProps<{ kind: CacheKind }>();
const { t } = useI18n();
const { stats, cacheDir, loading, clearingId, clearingKind, load, refresh, setCacheDir } =
  useCacheStats();
const corePickerOpen = ref(false);

const iconMap: Record<string, Component> = {
  covers: IconLucideImage,
  artists: IconLucideUserRound,
  backgrounds: IconLucideImagePlus,
  songs: IconLucideMusic,
  lyric: IconLucideMic2,
  lyricTTML: IconLucideFileText,
  lyricMatch: IconLucideSearch,
};

const categoryStats = computed(() => stats.value.filter((stat) => stat.kind === props.kind));
const totalSize = computed(() => categoryStats.value.reduce((sum, stat) => sum + stat.size, 0));
const clearAllKey = computed(() =>
  props.kind === "file" ? "settings.fileClearAll" : "settings.dbClearAll",
);

onMounted(load);

const handlePickDir = async (): Promise<void> => {
  const confirmed = await dialog.confirm({
    title: t("settings.cacheDir.switchConfirmTitle"),
    content: t("settings.cacheDir.switchConfirmDesc"),
    type: "warning",
    confirmText: t("settings.cacheDir.switchConfirmOk"),
  });
  if (!confirmed) return;
  corePickerOpen.value = true;
};

const setCoreDir = async (dir: string): Promise<void> => {
  const switched = await cacheClient.setDir(dir);
  if (!switched.ok) {
    if (switched.reason === "notEmpty") toast.error(t("settings.cacheDir.notEmpty"));
    return;
  }
  setCacheDir(switched.dir);
  await refresh();
  toast.success(t("settings.cacheDir.changedHint"));
};

const handleResetDir = async (): Promise<void> => {
  const confirmed = await dialog.confirm({
    title: t("settings.cacheDir.resetConfirmTitle"),
    content: t("settings.cacheDir.resetConfirmDesc"),
    type: "warning",
  });
  if (!confirmed) return;
  setCacheDir(await cacheClient.resetDir());
  await refresh();
};

const requestClear = async (id: CacheCategory): Promise<void> => {
  const confirmed = await dialog.confirm({
    title: t("settings.cacheCategoryClear.confirmTitle", {
      name: t(`settings.cacheCategory.${id}`),
    }),
    content: t("settings.cacheCategoryClear.confirmDesc"),
    type: "warning",
  });
  if (!confirmed) return;
  clearingId.value = id;
  try {
    await cacheClient.clear(id);
    await refresh();
  } finally {
    clearingId.value = null;
  }
};

const requestClearAll = async (): Promise<void> => {
  const kind = props.kind;
  const confirmed = await dialog.confirm({
    title: t(`${clearAllKey.value}.confirmTitle`),
    content: t(`${clearAllKey.value}.confirmDesc`),
    type: "error",
  });
  if (!confirmed) return;
  clearingKind.value = kind;
  try {
    await cacheClient.clearAllByKind(kind);
    await refresh();
  } finally {
    clearingKind.value = null;
  }
};
</script>

<template>
  <div class="flex flex-col gap-3">
    <template v-if="kind === 'file'">
      <!-- 缓存目录 -->
      <div
        class="rounded-xl bg-surface-panel border border-solid border-outline-variant/15 px-4 py-3.5 flex items-center justify-between gap-4"
      >
        <div class="min-w-0 flex-1">
          <div class="text-base">{{ t("settings.cacheDir.label") }}</div>
          <div
            class="text-sm text-on-surface-variant/70 mt-0.5 truncate font-mono"
            :title="cacheDir"
          >
            {{ cacheDir || "—" }}
          </div>
        </div>
        <div class="shrink-0 flex items-center gap-2">
          <SButton
            variant="ghost"
            circle
            :title="t('settings.cacheDir.reset')"
            @click="handleResetDir"
          >
            <template #icon><IconLucideRotateCcw /></template>
          </SButton>
          <SButton variant="secondary" @click="handlePickDir">
            {{ t("settings.cacheDir.change") }}
          </SButton>
        </div>
      </div>
      <CoreDirectoryPicker
        v-model:open="corePickerOpen"
        :title="t('settings.cacheDir.change')"
        :initial-path="cacheDir"
        @select="setCoreDir"
      />
    </template>

    <!-- 占用情况 -->
    <div
      class="rounded-xl bg-surface-panel border border-solid border-outline-variant/15 overflow-hidden"
    >
      <div class="px-4 py-2.5 flex items-center gap-3 text-sm">
        <span class="flex-1 text-on-surface-variant/80">
          {{ t("settings.cacheUsage.label") }}
        </span>
        <span class="text-on-surface-variant/60">
          {{ t("settings.cacheUsage.total") }}：
          <span class="text-on-surface tabular-nums">{{ formatFileSize(totalSize) }}</span>
        </span>
        <SButton
          variant="ghost"
          circle
          :loading="loading"
          :title="t('settings.cacheUsage.refresh')"
          @click="refresh"
        >
          <template #icon><IconLucideRefreshCw /></template>
        </SButton>
      </div>
      <SDivider />
      <div class="flex flex-col">
        <template v-for="(stat, idx) in categoryStats" :key="stat.id">
          <div class="px-4 py-2.5 flex items-center gap-3">
            <component
              :is="iconMap[stat.id] ?? IconLucideDatabase"
              class="size-4 shrink-0 text-on-surface-variant"
            />
            <div class="flex-1 min-w-0">
              <div class="text-sm">{{ t(`settings.cacheCategory.${stat.id}`) }}</div>
              <div class="text-xs text-on-surface-variant/60 truncate font-mono" :title="stat.path">
                {{ stat.path || "—" }}
              </div>
            </div>
            <div class="shrink-0 w-24 text-right text-sm text-on-surface-variant tabular-nums">
              {{ formatFileSize(stat.size) }}
            </div>
            <SButton
              variant="ghost"
              circle
              :loading="clearingId === stat.id"
              :disabled="stat.size === 0"
              :title="t('settings.cacheCategoryClear.label')"
              @click="requestClear(stat.id)"
            >
              <template #icon><IconLucideTrash2 /></template>
            </SButton>
          </div>
          <SDivider v-if="idx < categoryStats.length - 1" />
        </template>
      </div>
    </div>

    <!-- 一键清空 -->
    <div
      class="rounded-xl bg-surface-panel border border-solid border-outline-variant/15 px-4 py-3.5 flex items-center justify-between gap-4"
    >
      <div class="min-w-0 flex-1">
        <div class="text-base">{{ t(`${clearAllKey}.label`) }}</div>
        <div class="text-sm text-on-surface-variant/70 mt-0.5">
          {{ t(`${clearAllKey}.description`) }}
        </div>
      </div>
      <SButton
        type="error"
        variant="secondary"
        :loading="clearingKind === kind"
        :disabled="totalSize === 0"
        @click="requestClearAll"
      >
        {{ t(`${clearAllKey}.button`) }}
      </SButton>
    </div>
  </div>
</template>
