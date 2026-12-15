<script setup lang="ts">
import type { Artist } from "@shared/types/player";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import {
  canNavigateToResource,
  navigateToComposer,
  navigateToResource,
  navigateToWork,
  type ResourceNavigationTarget,
} from "@/utils/navigate";
import { getValidArtists } from "@shared/utils/track";
import SignalPathPopover from "../SignalPathPopover.vue";

const { t } = useI18n();

const props = withDefaults(
  defineProps<{
    align?: "center" | "left" | "right";
    simple?: boolean;
    trackInfoReady?: boolean;
  }>(),
  {
    align: "center",
    simple: false,
  },
);

const media = useMediaStore();
const status = useStatusStore();
const settings = useSettingsStore();
const emit = defineEmits<{ openTrackInfo: [] }>();

const displayTrack = computed(() => media.track ?? status.currentTrack);
const artists = computed(() => getValidArtists(displayTrack.value?.artists));
const isLocalTrack = computed(() => displayTrack.value?.source === "local");

const composerName = computed(
  () => media.workContext?.composer || displayTrack.value?.composer || "",
);
const composerId = computed(() =>
  isLocalTrack.value ? (media.workContext?.composerId?.trim() || "") : "",
);
const workId = computed(() =>
  isLocalTrack.value
    ? (media.workContext?.workId ?? displayTrack.value?.workId ?? "").trim()
    : "",
);
const workRecordingCount = computed(() => media.workContext?.workRecordingCount);
const canNavigateToWork = computed(
  () => Boolean(workId.value) && workRecordingCount.value !== 0,
);
const openWork = (): void => {
  if (canNavigateToWork.value && navigateToWork(workId.value)) {
    status.isPlayerExpanded = false;
  }
};
const openComposer = (): void => {
  if (composerId.value && navigateToComposer(composerId.value)) {
    status.isPlayerExpanded = false;
  }
};
const workTitle = computed(
  () => media.workContext?.workTitle || displayTrack.value?.workTitle || "",
);
const catalogNumber = computed(
  () => media.workContext?.catalogNumber || displayTrack.value?.catalogNumber || "",
);
const movementTitle = computed(() => displayTrack.value?.movementTitle || "");
const isClassicalTrack = computed(() =>
  Boolean(composerName.value || workTitle.value || movementTitle.value),
);

const workHeading = computed(() => {
  const base = workTitle.value || displayTrack.value?.title || "";
  if (catalogNumber.value && base && !base.includes(catalogNumber.value)) {
    return `${base} · ${catalogNumber.value}`;
  }
  return base;
});

const fullPrimaryTitle = computed(() => {
  if (!isClassicalTrack.value) return displayTrack.value?.title ?? "";
  if (composerName.value && workHeading.value && !workHeading.value.includes(composerName.value)) {
    return `${composerName.value} · ${workHeading.value}`;
  }
  return workHeading.value;
});

const movementCurrent = computed(() => {
  const ctx = media.workContext;
  const track = displayTrack.value;
  if (track?.movementNumber && track.movementNumber > 0) return track.movementNumber;
  if (ctx && ctx.movementTotal > 1 && ctx.movementIndex > 0) return ctx.movementIndex;
  return 0;
});

const movementTotal = computed(() => {
  const ctx = media.workContext;
  const track = displayTrack.value;
  return track?.movementTotal ?? ctx?.movementTotal ?? 0;
});

const hasMovementBadge = computed(() => movementTotal.value > 1 && movementCurrent.value > 0);

const movementHeading = computed(() => {
  if (movementTitle.value) return movementTitle.value;
  const title = displayTrack.value?.title ?? "";
  if (workTitle.value && title && title !== workTitle.value) return title;
  return "";
});

const classicalPerformers = computed<Artist[]>(() => {
  const ctx = media.workContext;
  const track = displayTrack.value;
  const names: string[] = [];
  const pushUnique = (value: string | undefined): void => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (names.some((item) => item.toLowerCase() === lower)) return;
    names.push(trimmed);
  };
  if (ctx) {
    ctx.conductors.forEach(pushUnique);
    ctx.ensembles.forEach(pushUnique);
    ctx.soloists.forEach(pushUnique);
  }
  pushUnique(track?.conductor);
  pushUnique(track?.ensemble);
  if (names.length === 0) {
    return artists.value;
  }
  return names.map((name) => {
    const matched = artists.value.find((artist) => artist.name.toLowerCase() === name.toLowerCase());
    return matched ?? { name };
  });
});

const lyricSourceOptions = computed<SSelectOption[]>(() => [
  { value: "auto", label: t("settings.lyricSourcePreference.auto") },
  { value: "qqmusic", label: t("settings.lyricSourcePreference.qqmusic") },
  { value: "kugou", label: t("settings.lyricSourcePreference.kugou") },
  { value: "netease", label: t("settings.lyricSourcePreference.netease") },
  { value: "self", label: t("settings.lyricSourcePreference.self") },
]);

const artistTarget = (artist: Artist): ResourceNavigationTarget => ({
  type: "artist",
  source: displayTrack.value?.source,
  id: artist.id,
  name: artist.name,
});

const isArtistLinkable = (artist: Artist): boolean => canNavigateToResource(artistTarget(artist));

const albumTarget = computed<ResourceNavigationTarget | null>(() => {
  const track = displayTrack.value;
  if (!track?.album?.name) return null;
  return {
    type: "album",
    source: track.source,
    id: track.album.id,
    name: track.album.name,
  };
});

const isAlbumLinkable = computed(() =>
  albumTarget.value ? canNavigateToResource(albumTarget.value) : false,
);

const goToResource = (target: ResourceNavigationTarget | null): void => {
  if (target && navigateToResource(target)) status.isPlayerExpanded = false;
};

const sourceLabel = computed(() => {
  if (displayTrack.value?.cloud) return "CLOUD";
  const source = displayTrack.value?.source;
  if (!source) return "LOCAL";
  if (source === "local") return "LOCAL";
  if (source === "streaming") return "STREAMING";
  return source.toUpperCase();
});

const lyricLabel = computed(() => media.activeLyric?.format.toUpperCase() ?? "NO-LRC");
const showLyricSelector = computed(
  () => !isLocalTrack.value || media.parsedLyric.length > 0 || media.lyricLoading,
);

const discSubtitle = computed(
  () => media.workContext?.discSubtitle || displayTrack.value?.discSubtitle || "",
);
const albumText = computed(() => displayTrack.value?.album?.name ?? "");

const playbackSource = computed(() => media.playbackContext);
const playbackSourceTarget = computed<ResourceNavigationTarget | null>(() => {
  const context = playbackSource.value;
  const name = context?.originName?.trim();
  if (!context || !name || context.originType === "track") return null;
  if (context.originType === "page") {
    return { type: "page", id: context.originId, name };
  }
  if (!context.provider) return null;
  return {
    type: context.originType,
    source: context.provider,
    id: context.originId,
    name,
  };
});
const playbackSourceText = computed(() => playbackSourceTarget.value?.name ?? "");
const isPlaybackSourceLinkable = computed(() =>
  playbackSourceTarget.value ? canNavigateToResource(playbackSourceTarget.value) : false,
);

const alignItems = computed(() => {
  if (props.align === "left") return "items-start";
  if (props.align === "right") return "items-end";
  return "items-center";
});

const justifyContent = computed(() => {
  if (props.align === "left") return "justify-start";
  if (props.align === "right") return "justify-end";
  return "justify-center";
});

const textAlignClass = computed(() => {
  if (props.align === "left") return "text-left";
  if (props.align === "right") return "text-right";
  return "text-center";
});
</script>

<template>
  <div
    v-if="displayTrack"
    class="w-full min-w-0 flex flex-col gap-[0.5em] overflow-hidden px-2"
    style="font-size: clamp(12px, calc(14 / 1080 * 100vh), 16px)"
    :class="alignItems"
  >
    <div v-if="isClassicalTrack" class="w-full min-w-0" :class="textAlignClass">
      <div
        class="line-clamp-2 break-words text-[1.65em] font-semibold leading-snug text-cover"
        :title="fullPrimaryTitle"
      >
        <span
          v-if="composerName && !workHeading.includes(composerName)"
          class="font-medium text-cover/75"
          :class="composerId ? 'cursor-pointer transition-colors hover:text-cover' : ''"
          @click="composerId ? ($event.stopPropagation(), openComposer()) : undefined"
        >
          {{ composerName }}<span class="mx-1.5 text-cover/40">·</span>
        </span>
        <span
          data-testid="full-player-work-heading"
          :class="
            canNavigateToWork
              ? 'cursor-pointer underline-offset-4 transition-opacity hover:opacity-85 hover:underline'
              : ''
          "
          :title="canNavigateToWork ? t('classical.player.openWorkTooltip') : undefined"
          @click="canNavigateToWork ? ($event.stopPropagation(), openWork()) : undefined"
        >
          {{ workHeading }}
        </span>
      </div>
    </div>
    <div v-else class="flex w-full min-w-0" :class="justifyContent">
      <SMarquee
        :key="displayTrack.title"
        fit
        class="max-w-full min-w-0 text-[2em] font-semibold leading-tight"
      >
        {{ displayTrack.title }}
      </SMarquee>
    </div>

    <div
      v-if="isClassicalTrack && (movementHeading || hasMovementBadge)"
      class="flex w-full min-w-0 items-baseline gap-2 text-[1.2em] leading-snug text-cover/75"
      :class="justifyContent"
      :title="movementHeading || undefined"
    >
      <span
        v-if="hasMovementBadge"
        class="shrink-0 rounded border border-solid border-cover/30 bg-cover/10 px-1.5 py-0.5 text-[0.72em] font-medium leading-none tabular-nums text-cover/85"
      >
        {{ t("classical.player.movementBadge", { current: movementCurrent, total: movementTotal }) }}
      </span>
      <span
        v-if="movementHeading"
        class="min-w-0 break-words"
        :class="simple ? 'truncate' : 'line-clamp-2'"
      >
        {{ movementHeading }}
      </span>
    </div>

    <div
      v-if="!simple && !isClassicalTrack && displayTrack.comment"
      class="max-w-full text-[1.4em] text-cover/40 truncate"
    >
      {{ displayTrack.comment }}
    </div>

    <div class="flex flex-wrap items-center gap-1.5 text-[1em] my-1 text-cover/60" :class="justifyContent">
      <span
        class="inline-flex items-center justify-center leading-none px-1.5 py-1.2 rounded-md border border-solid border-cover/30"
      >
        {{ sourceLabel }}
      </span>
      <SignalPathPopover cover />
      <SPopselect
        v-if="showLyricSelector"
        v-model="settings.lyric.lyricSourcePreference"
        :options="lyricSourceOptions"
        side="top"
        :side-offset="8"
        cover
      >
        <template #trigger>
          <span
            class="inline-flex items-center justify-center leading-none px-1.5 py-1.2 rounded-md border border-solid border-cover/30 cursor-pointer transition-colors hover:border-cover/60"
            @click.stop
          >
            {{ lyricLabel }}
          </span>
        </template>
      </SPopselect>
    </div>

    <div class="max-w-full flex items-start gap-1.5 text-[1.2em] text-cover/65">
      <IconLucideMusic2
        v-if="isClassicalTrack"
        class="shrink-0 translate-y-[0.2em] text-cover/45"
      />
      <IconLucideMic v-else class="shrink-0 translate-y-[0.2em] text-cover/40" />
      <span :class="isClassicalTrack && !simple ? 'line-clamp-2 break-words' : 'truncate'">
        <template v-if="(isClassicalTrack ? classicalPerformers : artists).length">
          <template
            v-for="(artist, index) in isClassicalTrack ? classicalPerformers : artists"
            :key="artist.id ?? `${artist.name}-${index}`"
          >
            <span
              :class="
                isArtistLinkable(artist) ? 'cursor-pointer transition-colors hover:text-cover' : ''
              "
              @click="
                isArtistLinkable(artist)
                  ? ($event.stopPropagation(), goToResource(artistTarget(artist)))
                  : undefined
              "
            >
              {{ artist.name }}
            </span>
            <span
              v-if="index < (isClassicalTrack ? classicalPerformers : artists).length - 1"
              class="mx-1 opacity-50"
            >
              {{ isClassicalTrack ? "·" : "/" }}
            </span>
          </template>
        </template>
        <span v-else class="opacity-50">{{ t("playlist.unknownArtist") }}</span>
      </span>
    </div>

    <div
      v-if="albumText || trackInfoReady"
      class="max-w-full flex items-center gap-1.5 text-[1.2em] text-cover/60"
    >
      <template v-if="albumText">
        <IconLucideDisc3 class="shrink-0 translate-y-px text-cover/40" />
        <span
          class="truncate"
          :class="isAlbumLinkable ? 'cursor-pointer transition-colors hover:text-cover' : ''"
          :title="discSubtitle ? `${albumText} · ${discSubtitle}` : albumText"
          @click="
            isAlbumLinkable ? ($event.stopPropagation(), goToResource(albumTarget)) : undefined
          "
        >
          {{ albumText }}
          <span v-if="discSubtitle" class="text-cover/45"> · {{ discSubtitle }}</span>
        </span>
      </template>
      <SButton
        v-if="trackInfoReady"
        type="cover"
        variant="ghost"
        size="small"
        circle
        class="shrink-0"
        :aria-label="t('trackInfo.name')"
        :title="t('trackInfo.name')"
        @click.stop="emit('openTrackInfo')"
      >
        <template #icon><IconLucideBookOpen /></template>
      </SButton>
    </div>

    <div
      v-if="!simple && settings.player.showPlaybackSource && playbackSourceText"
      class="max-w-full flex items-center gap-1.5 text-[1.2em] text-cover/60"
    >
      <IconLucideLink2 class="shrink-0 translate-y-px text-cover/40" />
      <span
        class="truncate"
        :class="isPlaybackSourceLinkable ? 'cursor-pointer transition-colors hover:text-cover' : ''"
        @click="
          isPlaybackSourceLinkable
            ? ($event.stopPropagation(), goToResource(playbackSourceTarget))
            : undefined
        "
      >
        {{ playbackSourceText }}
      </span>
    </div>
  </div>
</template>
