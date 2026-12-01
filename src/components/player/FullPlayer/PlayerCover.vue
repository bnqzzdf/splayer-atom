<script setup lang="ts">
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { playerClient } from "@/core/playerClient";
import type { PlaybackTheme } from "@shared/types/plugin";

withDefaults(defineProps<{ fullscreen?: boolean; fadeDown?: boolean; shape?: PlaybackTheme["coverShape"] }>(), { fullscreen: false });

const media = useMediaStore();
const status = useStatusStore();
const { isPlaying } = storeToRefs(status);

const displayTrack = computed(() => media.track ?? status.currentTrack);

const hdCache = shallowRef<{ id: string; data: string } | null>(null);

const coverSrc = computed(() =>
  hdCache.value && hdCache.value.id === displayTrack.value?.id
    ? hdCache.value.data
    : displayTrack.value?.coverOriginal || displayTrack.value?.cover,
);

watchEffect(async () => {
  const id = displayTrack.value?.id;
  if (!status.isPlayerExpanded || status.trackLoading || !id) return;
  if (displayTrack.value?.source !== "local" || hdCache.value?.id === id) return;
  const r = await playerClient.getCoverRaw();
  if (displayTrack.value?.id !== id || !r.success || !r.data) return;
  hdCache.value = { id, data: r.data };
});
</script>

<template>
  <div
    :class="
      fullscreen
        ? [
            'player-cover-fullscreen w-full h-full aspect-auto rounded-none bg-transparent overflow-hidden shrink-0',
            fadeDown && 'player-cover-fade-down',
          ]
        : [
            'w-full aspect-square overflow-hidden shrink-0',
            shape === 'square' ? 'rounded-none' : shape === 'circle' ? 'rounded-full' : 'rounded-[32px]',
            'shadow-[0_0_20px_10px_rgba(0,0,0,0.1)]',
            'transition-transform duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)]',
            isPlaying ? 'scale-100' : 'scale-90',
          ]
    "
  >
    <SImg :src="coverSrc" class="size-full" />
  </div>
</template>

<style scoped>
.player-cover-fullscreen {
  mask-image: linear-gradient(
    to right,
    rgba(0, 0, 0, 1) 0%,
    rgba(0, 0, 0, 0.98) 10%,
    rgba(0, 0, 0, 0.92) 22%,
    rgba(0, 0, 0, 0.82) 32%,
    rgba(0, 0, 0, 0.68) 42%,
    rgba(0, 0, 0, 0.52) 52%,
    rgba(0, 0, 0, 0.36) 62%,
    rgba(0, 0, 0, 0.22) 72%,
    rgba(0, 0, 0, 0.1) 82%,
    rgba(0, 0, 0, 0.03) 92%,
    rgba(0, 0, 0, 0) 100%
  );
}

.player-cover-fade-down {
  mask-image: linear-gradient(to bottom, #000 80%, transparent);
}
</style>
