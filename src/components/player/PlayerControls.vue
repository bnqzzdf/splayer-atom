<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { queueEntries } from "@/stores/queue";
import { partitionQueueBlocks } from "@/composables/useQueuePanel";
import * as player from "@/core/player";

withDefaults(
  defineProps<{
    compact?: boolean;
  }>(),
  { compact: false },
);

const { t } = useI18n();
const status = useStatusStore();
const media = useMediaStore();
const { isPlaying, isLoading, repeatMode, shuffleMode, heartMode, fmMode } = storeToRefs(status);

const hasTrack = computed(() => !!media.track);
const hasWorkNavigation = computed(() => {
  if (!hasTrack.value || fmMode.value) return false;
  if ((media.workContext?.movementTotal ?? 0) > 1) return true;
  if ((media.track?.movementTotal ?? 0) > 1) return true;
  return partitionQueueBlocks(queueEntries.value).some((block) => block.isWorkGroup);
});

const repeatTooltip = computed(() =>
  fmMode.value ? undefined : t(`player.repeatMode.${repeatMode.value}`),
);
</script>

<template>
  <div class="flex items-center" :class="compact ? 'gap-0' : 'gap-2.5'">
    <SButton
      class="will-change-transform"
      type="primary"
      variant="ghost"
      circle
      ripple
      :size="compact ? 32 : 38"
      @click="
        fmMode
          ? player.dislikeFmTrack()
          : heartMode
            ? player.exitHeartMode()
            : player.toggleShuffleMode()
      "
    >
      <template #icon>
        <IconLucideHeartOff v-if="fmMode" />
        <IconSpHeartMode v-else-if="heartMode" />
        <IconLucideShuffle v-else-if="shuffleMode === 'on'" />
        <IconSpPlayOrder v-else />
      </template>
    </SButton>
    <SButton
      v-if="!compact && hasWorkNavigation"
      class="will-change-transform"
      type="primary"
      variant="ghost"
      circle
      ripple
      :size="34"
      :title="t('classical.player.prevWork')"
      :aria-label="t('classical.player.prevWork')"
      @click="player.prevWork()"
    >
      <template #icon><IconLucideChevronsLeft /></template>
    </SButton>
    <SButton
      class="will-change-transform"
      type="primary"
      variant="ghost"
      circle
      ripple
      :size="compact ? 34 : 38"
      :disabled="!hasTrack || fmMode"
      @click="player.prevTrack()"
    >
      <template #icon><IconLucideSkipBack /></template>
    </SButton>
    <SButton
      type="primary"
      variant="secondary"
      circle
      ripple
      :class="[compact ? 'mx-0.5' : 'mx-1', 'will-change-transform']"
      :size="compact ? 40 : 44"
      :loading="isLoading"
      :disabled="!hasTrack && !isLoading"
      @click="player.togglePlay()"
    >
      <template #icon>
        <SIconSwap :active="isPlaying">
          <template #on><IconLucidePause /></template>
          <template #off><IconLucidePlay /></template>
        </SIconSwap>
      </template>
    </SButton>
    <SButton
      class="will-change-transform"
      type="primary"
      variant="ghost"
      circle
      ripple
      :size="compact ? 34 : 38"
      :disabled="!hasTrack"
      @click="player.nextTrack()"
    >
      <template #icon><IconLucideSkipForward /></template>
    </SButton>
    <SButton
      v-if="!compact && hasWorkNavigation"
      class="will-change-transform"
      type="primary"
      variant="ghost"
      circle
      ripple
      :size="34"
      :title="t('classical.player.nextWork')"
      :aria-label="t('classical.player.nextWork')"
      @click="player.nextWork()"
    >
      <template #icon><IconLucideChevronsRight /></template>
    </SButton>
    <SButton
      class="will-change-transform"
      :type="fmMode ? 'default' : 'primary'"
      variant="ghost"
      circle
      ripple
      :size="compact ? 32 : 38"
      :disabled="fmMode"
      :title="repeatTooltip"
      :aria-label="repeatTooltip"
      @click="player.cycleRepeatMode()"
    >
      <template #icon>
        <IconLucideInfinity v-if="fmMode" />
        <IconLucideRepeat1 v-else-if="repeatMode === 'one'" />
        <span
          v-else-if="repeatMode === 'work'"
          class="relative inline-flex items-center justify-center"
        >
          <IconLucideRepeat />
          <span
            class="absolute -right-1.5 -bottom-1 rounded-full bg-primary px-1 text-[8px] font-bold leading-tight text-on-primary"
          >
            W
          </span>
        </span>
        <IconLucideRepeat v-else :class="repeatMode === 'off' ? 'opacity-40' : undefined" />
      </template>
    </SButton>
  </div>
</template>
