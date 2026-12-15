<script setup lang="ts">
import type { Artist } from "@shared/types/player";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { navigateToArtist, navigateToWork } from "@/utils/navigate";
import { getValidArtists } from "@shared/utils/track";
import { getLyricLineText } from "@shared/utils/lyric";
import IconLucideLayers from "~icons/lucide/layers";

const props = withDefaults(
  defineProps<{
    compact?: boolean;
  }>(),
  { compact: false },
);

const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const { isPlayerExpanded, isPlaying, trackLoading } = storeToRefs(status);
const hasTrack = computed(() => media.track !== null);
const displayTrack = computed(() =>
  trackLoading.value ? (status.currentTrack ?? media.track) : media.track,
);

const expandPlayer = (): void => {
  if (hasTrack.value) isPlayerExpanded.value = true;
};

const artists = computed(() => getValidArtists(displayTrack.value?.artists));

const composerName = computed(
  () => media.workContext?.composer || displayTrack.value?.composer || "",
);
const workId = computed(() =>
  displayTrack.value?.source === "local"
    ? (media.workContext?.workId ?? displayTrack.value?.workId ?? "").trim()
    : "",
);
const workRecordingCount = computed(() => media.workContext?.workRecordingCount);
const canNavigateToWork = computed(
  () => !trackLoading.value && Boolean(workId.value) && workRecordingCount.value !== 0,
);
const hasMultipleRecordings = computed(
  () => canNavigateToWork.value && (workRecordingCount.value ?? 0) > 1,
);
const openWork = (): void => {
  if (canNavigateToWork.value) navigateToWork(workId.value);
};
const workTitle = computed(
  () => media.workContext?.workTitle || displayTrack.value?.workTitle || "",
);
const movementTitle = computed(() => displayTrack.value?.movementTitle || "");
const isClassicalTrack = computed(() =>
  Boolean(composerName.value || workTitle.value || movementTitle.value),
);

const movementBadge = computed(() => {
  const ctx = media.workContext;
  const track = displayTrack.value;
  const total = track?.movementTotal ?? ctx?.movementTotal ?? 0;
  const current = track?.movementNumber ?? (total > 1 ? ctx?.movementIndex : 0) ?? 0;
  if (total > 1 && current > 0) return `${current}/${total}`;
  return "";
});

const primaryTitle = computed(() => {
  const track = displayTrack.value;
  if (!track) return "";
  if (!isClassicalTrack.value) return track.title;
  const heading = workTitle.value || track.title;
  if (!props.compact && composerName.value && !heading.includes(composerName.value)) {
    return `${composerName.value} · ${heading}`;
  }
  return heading;
});

const classicalSubtitle = computed(() => {
  const track = displayTrack.value;
  if (!track) return "";
  const parts: string[] = [];
  if (props.compact && composerName.value) parts.push(composerName.value);
  if (movementTitle.value) {
    parts.push(movementTitle.value);
  } else if (workTitle.value && track.title && track.title !== workTitle.value) {
    parts.push(track.title);
  }
  const performers = [track.conductor, track.ensemble].filter(Boolean) as string[];
  if (performers.length > 0) {
    parts.push(performers.join(" · "));
  } else if (artists.value.length > 0) {
    parts.push(artists.value.map((artist) => artist.name).join(" / "));
  }
  return parts.join(" · ");
});

const mainLines = computed(() => media.parsedLyric.filter((l) => !l.isBG));

const currentBarLyric = computed(() => {
  if (
    trackLoading.value ||
    !settings.player.showLyricInBar ||
    !isPlaying.value ||
    media.lyricIndex < 0 ||
    !mainLines.value.length
  )
    return null;
  const currentMs = media.parsedLyric[media.lyricIndex]?.startTime ?? 0;
  const line = mainLines.value.findLast((l) => l.startTime <= currentMs) ?? mainLines.value[0];
  const text = getLyricLineText(line);
  return {
    key: `${line.startTime}:${text}`,
    text: line.translatedLyric ? `${text}（${line.translatedLyric}）` : text,
  };
});

const isArtistLinkable = (artist: Artist): boolean => {
  if (trackLoading.value) return false;
  if (!artist.name) return false;
  const source = displayTrack.value?.source;
  if (source && source !== "local") return !!artist.id;
  return true;
};
</script>

<template>
  <div class="flex items-center min-w-0" :class="compact ? 'gap-2' : 'gap-3'">

    <div
      class="relative shrink-0 rounded-lg overflow-hidden"
      :class="[
        compact ? 'size-10 shadow-sm' : 'size-14',
        hasTrack ? 'cursor-pointer group' : 'opacity-55',
      ]"
      @click="expandPlayer"
    >
      <SImg :src="displayTrack?.cover" class="size-full" />
      <div
        v-if="hasTrack"
        class="absolute inset-0 z-10 flex items-center justify-center bg-black/0 group-hover:bg-black/40 transition-colors duration-200"
      >
        <IconLucideChevronUp
          class="text-white opacity-0 group-hover:opacity-100 transition-opacity duration-200"
          :class="compact ? 'size-4.5' : 'size-6'"
        />
      </div>
    </div>

    <Transition name="slide-left" mode="out-in">
      <div v-if="displayTrack" :key="displayTrack.id" class="min-w-0 flex-1">
        <div class="flex items-center gap-1 min-w-0">
          <SMarquee
            fit
            data-testid="player-bar-work-title"
            class="min-w-0"
            :title="
              canNavigateToWork
                ? `${primaryTitle} — ${$t('classical.player.openWorkTooltip')}`
                : primaryTitle
            "
            :class="[
              compact ? 'font-medium text-sm leading-tight' : 'font-bold text-base leading-snug',
              canNavigateToWork ? 'cursor-pointer transition-colors hover:text-primary' : '',
            ]"
            @click="canNavigateToWork ? ($event.stopPropagation(), openWork()) : undefined"
          >
            {{ primaryTitle }}
          </SMarquee>
          <button
            v-if="hasMultipleRecordings"
            type="button"
            data-testid="player-bar-work-versions"
            class="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums text-primary transition-colors hover:bg-primary/18 cursor-pointer border-none"
            :title="$t('classical.player.compareVersionsCount', { count: workRecordingCount })"
            @click.stop="openWork"
          >
            <IconLucideLayers class="size-3 shrink-0" />
            <span>
              {{
                compact
                  ? workRecordingCount
                  : $t("classical.player.versionsPill", { count: workRecordingCount })
              }}
            </span>
          </button>
          <slot v-if="!trackLoading" name="title-trailing" />
        </div>
        <Transition name="slide-up" mode="out-in">
          <div
            v-if="trackLoading"
            key="preparing-audio"
            class="text-on-surface-variant truncate"
            :class="compact ? 'text-xs leading-tight mt-0.5' : 'text-sm mt-1'"
          >
            {{ $t("player.preparingAudio") }}
          </div>
          <div v-else-if="currentBarLyric" :key="currentBarLyric.key" class="min-w-0">
            <SMarquee
              class="text-on-surface-variant"
              :class="compact ? 'text-xs leading-tight mt-0.5' : 'text-sm mt-1'"
            >
              {{ currentBarLyric.text }}
            </SMarquee>
          </div>
          <div
            v-else-if="isClassicalTrack && classicalSubtitle"
            key="classical"
            class="flex items-center gap-1.5 min-w-0 text-on-surface-variant"
            :class="compact ? 'text-xs leading-tight mt-0.5' : 'text-sm mt-1'"
            :title="classicalSubtitle"
          >
            <span
              v-if="movementBadge"
              class="shrink-0 rounded bg-on-surface/8 px-1 py-0.2 text-[10px] font-medium tabular-nums text-on-surface-variant"
            >
              {{ movementBadge }}
            </span>
            <span class="min-w-0 truncate">{{ classicalSubtitle }}</span>
          </div>
          <div
            v-else
            key="artist"
            class="text-on-surface-variant truncate"
            :class="compact ? 'text-xs leading-tight mt-0.5' : 'text-sm mt-1'"
          >
            <template v-if="artists.length">
              <template v-for="(artist, i) in artists" :key="artist.id ?? i">
                <span
                  :class="
                    isArtistLinkable(artist)
                      ? 'cursor-pointer transition-opacity hover:opacity-70'
                      : ''
                  "
                  @click.stop="
                    isArtistLinkable(artist) &&
                    navigateToArtist(artist.name, {
                      source: displayTrack?.source,
                      artistId: artist.id,
                    })
                  "
                >
                  {{ artist.name }}
                </span>
                <span v-if="i < artists.length - 1" class="mx-0.5 opacity-50">/</span>
              </template>
            </template>
            <span v-else class="opacity-50">{{ $t("playlist.unknownArtist") }}</span>
          </div>
        </Transition>
      </div>
      <div
        v-else
        key="not-playing"
        class="min-w-0 flex-1 text-on-surface-variant"
        :class="compact ? 'text-sm' : 'text-base font-medium'"
      >
        {{ $t("player.notPlaying") }}
      </div>
    </Transition>
  </div>
</template>
