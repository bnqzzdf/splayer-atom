<script setup lang="ts">
import type { PlaybackAutoCloseWaitMode } from "@shared/types/player";
import { useStatusStore } from "@/stores/status";
import * as autoClose from "@/services/autoClose";
import { formatCountdown } from "@/utils/time";

defineProps<{ open: boolean }>();

const emit = defineEmits<{ "update:open": [value: boolean] }>();

const { t } = useI18n();
const status = useStatusStore();

const PRESETS = [10, 20, 30, 45, 60, 90, 120];
const DURATION_MIN = 1;
const DURATION_MAX = 180;

const localDuration = ref(status.autoClose.duration);
const localWaitMode = ref<PlaybackAutoCloseWaitMode>(
  autoClose.resolveWaitMode(status.autoClose),
);

const waitModeOptions = computed<
  Array<{ value: PlaybackAutoCloseWaitMode; label: string; tip: string }>
>(() => [
  {
    value: "none",
    label: t("autoClose.waitModeNone"),
    tip: t("autoClose.waitModeNoneTip"),
  },
  {
    value: "track",
    label: t("autoClose.waitModeTrack"),
    tip: t("autoClose.waitModeTrackTip"),
  },
  {
    value: "work",
    label: t("autoClose.waitModeWork"),
    tip: t("autoClose.waitModeWorkTip"),
  },
]);

watchEffect(() => {
  if (!status.autoClose.enable) {
    localDuration.value = status.autoClose.duration;
    localWaitMode.value = autoClose.resolveWaitMode(status.autoClose);
  }
});

const isPresetActive = (v: number): boolean => localDuration.value === v;

const onPresetClick = (v: number): void => {
  localDuration.value = v;
};

const onApply = (): void => {
  autoClose.start(localDuration.value, localWaitMode.value);
};

const onCancel = (): void => {
  autoClose.cancel();
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('autoClose.title')"
    width="440px"
    @update:open="emit('update:open', $event)"
  >
    <div class="flex flex-col gap-5">
      <div
        v-if="status.autoClose.enable"
        class="flex items-center justify-between gap-3 p-3 rounded-lg bg-primary/8 border border-solid border-primary/15"
      >
        <div class="flex flex-col min-w-0">
          <span class="text-sm text-on-surface">{{ t("autoClose.remaining") }}</span>
          <span
            v-if="status.autoClose.pendingStopOnEnd"
            class="text-xs text-primary/85 mt-0.5"
          >
            {{
              status.autoClose.waitMode === "work"
                ? t("autoClose.pendingWorkEnd")
                : t("autoClose.pendingTrackEnd")
            }}
          </span>
        </div>
        <span class="text-base text-primary tabular-nums font-semibold shrink-0">
          {{ formatCountdown(status.autoClose.remainTime) }}
        </span>
      </div>

      <div class="flex flex-col gap-2">
        <div class="flex items-baseline justify-between">
          <span class="text-sm text-on-surface">{{ t("autoClose.duration") }}</span>
          <span class="text-xs text-on-surface-variant/70">{{ t("autoClose.unitHint") }}</span>
        </div>

        <div class="grid grid-cols-7 gap-1.5">
          <SButton
            v-for="preset in PRESETS"
            :key="preset"
            :type="isPresetActive(preset) ? 'primary' : 'default'"
            :variant="isPresetActive(preset) ? 'secondary' : 'tertiary'"
            size="small"
            class="tabular-nums"
            @click="onPresetClick(preset)"
          >
            {{ preset }}
          </SButton>
        </div>
      </div>

      <div class="flex flex-col gap-2">
        <div class="flex items-baseline justify-between">
          <span class="text-sm text-on-surface">{{ t("autoClose.custom") }}</span>
          <span class="text-sm text-primary tabular-nums">
            {{ t("autoClose.minute", { n: localDuration }) }}
          </span>
        </div>
        <SSlider
          :model-value="localDuration"
          :min="DURATION_MIN"
          :max="DURATION_MAX"
          :step="1"
          @change="(v: number) => (localDuration = v)"
        >
          <template #popover="{ value }">{{ t("autoClose.minute", { n: value }) }}</template>
        </SSlider>
      </div>

      <div class="flex flex-col gap-2">
        <span class="text-sm text-on-surface">{{ t("autoClose.stopBehavior") }}</span>
        <div class="flex flex-col gap-1.5">
          <button
            v-for="option in waitModeOptions"
            :key="option.value"
            type="button"
            class="flex items-start gap-2.5 rounded-xl border border-solid px-3 py-2 text-left transition-colors"
            :class="
              localWaitMode === option.value
                ? 'border-primary/45 bg-primary/10 text-on-surface'
                : 'border-on-surface/10 bg-on-surface/3 text-on-surface-variant hover:bg-on-surface/6'
            "
            :aria-pressed="localWaitMode === option.value"
            @click="localWaitMode = option.value"
          >
            <span
              class="mt-1 size-3.5 shrink-0 rounded-full border-2 border-solid transition-colors"
              :class="
                localWaitMode === option.value
                  ? 'border-primary bg-primary shadow-[inset_0_0_0_2px_rgb(var(--s-surface-panel))]'
                  : 'border-on-surface-variant/40'
              "
            />
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium text-on-surface">{{ option.label }}</span>
              <span class="block text-xs text-on-surface-variant/70 mt-0.5">{{ option.tip }}</span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <template #footer="{ close }">
      <SButton v-if="status.autoClose.enable" type="error" variant="tertiary" @click="onCancel">
        {{ t("autoClose.stop") }}
      </SButton>
      <SButton
        type="primary"
        @click="
          onApply();
          close();
        "
      >
        {{ status.autoClose.enable ? t("autoClose.update") : t("autoClose.start") }}
      </SButton>
    </template>
  </SDialog>
</template>
