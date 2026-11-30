<script setup lang="ts">
import { createReusableTemplate } from "@vueuse/core";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useMediaStore } from "@/stores/media";
import { useFavorite } from "@/composables/useFavorite";
import { usePlaylistPicker } from "@/composables/usePlaylistPicker";
import { useTrackMenu } from "@/composables/useTrackMenu";
import { useDownload } from "@/composables/useDownload";
import { useProgressLyric } from "@/composables/useProgressLyric";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import * as player from "@/core/player";
import IconFavorite from "~icons/material-symbols/favorite-rounded";
import IconFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";
import IconLucideMoreHorizontal from "~icons/lucide/more-horizontal";

const [DefineProgressSlider, ProgressSlider] = createReusableTemplate<{
  trackHeight: number;
  thumbSize: number;
  sliderClass?: string;
}>({ inheritAttrs: false });
const [DefineTrackActions, TrackActions] = createReusableTemplate<{
  size: number;
  iconSize: number;
}>({ inheritAttrs: false });

const status = useStatusStore();
const settings = useSettingsStore();
const media = useMediaStore();
const fav = useFavorite();
const { position, duration } = storeToRefs(status);
const { formatTooltip, snapToNearestLyric } = useProgressLyric();
const { isMobile, isDesktop } = useResponsiveLayout();

const isFloating = computed(() => isDesktop.value && settings.appearance.layoutMode === "floating");
const showTooltip = computed(() => settings.player.showProgressTooltip);

const onSeekDragEnd = (value: number): void => {
  const snappedValue = snapToNearestLyric(value);
  player.seek(snappedValue);
};

const {
  open: pickerOpen,
  tracks: pickerTracks,
  mode: pickerMode,
  openPicker,
} = usePlaylistPicker();

const { enqueue: enqueueDownload } = useDownload();
const { items: menuItems, handleSelect: onMenuSelect } = useTrackMenu(toRef(media, "track"), {
  hidePlayActions: true,
  onAddToPlaylist: (track) => openPicker([track]),
  onDownload: (track, quality) => void enqueueDownload(track, { quality }),
});
</script>

<template>
  <DefineProgressSlider v-slot="{ trackHeight, thumbSize, sliderClass }">
    <SSlider
      :model-value="position"
      :min="0"
      :max="duration"
      :step="100"
      :track-height="trackHeight"
      :thumb-size="thumbSize"
      :always-show-thumb="false"
      :show-popover="showTooltip"
      :disabled="!media.track"
      :class="sliderClass"
      @drag-end="onSeekDragEnd"
    >
      <template #popover="{ value }">{{ formatTooltip(value) }}</template>
    </SSlider>
  </DefineProgressSlider>

  <DefineTrackActions v-slot="{ size, iconSize }">
    <div class="flex items-center shrink-0">
      <SButton
        class="-my-1"
        type="primary"
        variant="text"
        circle
        :size="size"
        :icon-size="iconSize"
        @click="fav.toggle(media.track)"
      >
        <template #icon>
          <SIconSwap :active="fav.isLiked(media.track)">
            <template #on><IconFavorite /></template>
            <template #off><IconFavoriteOutline /></template>
          </SIconSwap>
        </template>
      </SButton>
      <SDropdownMenu
        v-if="media.track"
        :items="menuItems"
        side="top"
        align="start"
        @select="onMenuSelect"
      >
        <template #trigger>
          <SButton
            class="-my-1"
            type="primary"
            variant="text"
            circle
            :size="size"
            :icon-size="iconSize"
          >
            <template #icon><IconLucideMoreHorizontal /></template>
          </SButton>
        </template>
      </SDropdownMenu>
    </div>
  </DefineTrackActions>


  <div v-if="isMobile" class="relative h-14 flex items-center justify-between px-3 gap-2 min-w-0">

    <div class="absolute left-0 right-0 top-0 -translate-y-1/2 z-10">
      <ProgressSlider :track-height="2" :thumb-size="8" slider-class="w-full" />
    </div>


    <TrackInfo compact class="flex-1 min-w-0" />


    <Toolbar compact />
  </div>


  <div v-else-if="isFloating" class="relative flex items-center px-4 gap-4 min-w-0">
    <PlayerControls compact />
    <div class="flex flex-col flex-1 min-w-0 gap-1 pt-2 pb-1">
      <div class="flex items-center gap-2 min-w-0">
        <TrackInfo compact class="flex-1">
          <template #title-trailing>
            <TrackActions :size="24" :icon-size="16" />
          </template>
        </TrackInfo>
        <PlayerTimeInfo compact />
      </div>
      <ProgressSlider :track-height="3" :thumb-size="10" />
    </div>
    <div class="shrink-0">
      <Toolbar />
    </div>
  </div>


  <div v-else class="relative h-full">
    <div class="absolute left-0 right-0 top-0 -translate-y-1/2 z-10">
      <ProgressSlider :track-height="3" :thumb-size="12" />
    </div>
    <div class="grid grid-cols-[1fr_auto_1fr] items-center h-full px-3 gap-3">
      <TrackInfo>
        <template #title-trailing>
          <TrackActions :size="28" :icon-size="18" />
        </template>
      </TrackInfo>
      <PlayerControls class="mx-4 md:mx-15" />
      <div class="flex items-center justify-end gap-2 min-w-0">
        <PlayerTimeInfo />
        <Toolbar />
      </div>
    </div>
  </div>
  <PlaylistPickerDialog v-model:open="pickerOpen" :mode="pickerMode" :tracks="pickerTracks" />
</template>
