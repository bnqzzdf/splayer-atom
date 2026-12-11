<script setup lang="ts">
defineOptions({ name: "Home" });

import type { AlbumSummary } from "@shared/types/library";
import type { Track } from "@shared/types/player";
import type { PlaylistSummary } from "@shared/types/playlist";
import { useHomeHeader } from "@/composables/home/useHomeHeader";
import { useContinueListening, type HistoryTab } from "@/composables/home/useContinueListening";
import { useLocalLibraryHome } from "@/composables/home/useLocalLibraryHome";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import { PLATFORM_LABELS, type Platform } from "@/services/platformHome";
import { navigateToAlbum, navigateToPlaylist } from "@/utils/navigate";
import { getQualityLabel, isLosslessQuality } from "@/utils/quality";
import { formatTime } from "@/utils/time";
import * as player from "@/core/player";

const { t } = useI18n();
const router = useRouter();
const settingsDialog = useSettingsDialog();
const { isFloatingBar } = useFloatingPlayerBar();

const { statusSummary, headerStats, load: loadHeader } = useHomeHeader();
const {
  activeTab: historyTab,
  recentAlbums,
  recentItems,
  topItems,
  loading: historyLoading,
  load: loadHistory,
} = useContinueListening();
const {
  hero,
  heroLoading,
  libraryEmpty,
  recentlyAddedAlbums,
  rediscoverAlbums,
  localPlaylists,
  load: loadLocal,
  playHero,
  addHeroToQueue,
  shuffleHero,
  refreshRediscover,
  playLocalAlbum,
} = useLocalLibraryHome();

const recentHistoryTracks = computed(() => [
  ...recentAlbums.value.map((item) => item.track),
  ...recentItems.value.map((item) => item.track),
]);

onMounted(() => {
  void loadHeader();
  void loadHistory().then(() => loadLocal(recentHistoryTracks.value));
});

const artistName = (track: Track): string =>
  track.artists.map((artist) => artist.name).join(" / ") || t("playlist.unknownArtist");

const trackNo = (index: number): string => String(index + 1).padStart(2, "0");

const heroSubtitle = computed(() => {
  const current = hero.value;
  if (!current) return "";
  if (current.kind === "random") {
    return t("home.hero.randomSubtitle", { count: current.trackCount });
  }
  const parts = [current.artist];
  if (current.year) parts.push(String(current.year));
  parts.push(t("common.totalSongs", { count: current.trackCount }));
  return parts.join(" · ");
});

const trackBadge = (track: Track): string => {
  if (track.source === "local") {
    if (track.quality && isLosslessQuality(track.quality)) {
      return getQualityLabel(track.quality);
    }
    return t("home.history.sourceLocal");
  }
  return PLATFORM_LABELS[track.source as Platform] ?? track.source;
};

const formatRelativeTime = (timestamp: number): string => {
  const diffMin = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (diffMin < 1) return t("home.history.justNow");
  if (diffMin < 60) return t("home.history.minutesAgo", { count: diffMin });
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return t("home.history.hoursAgo", { count: diffHours });
  return t("home.history.daysAgo", { count: Math.floor(diffHours / 24) });
};

const albumMeta = (album: AlbumSummary): string => {
  const artist = album.artist || t("playlist.unknownArtist");
  return album.year ? `${artist} · ${album.year}` : artist;
};

const openLocalAlbum = (album: AlbumSummary): void => {
  navigateToAlbum(album.name, { source: "local", albumId: album.id });
};

const openHeroAlbum = (): void => {
  if (hero.value?.album) openLocalAlbum(hero.value.album);
};

const openHistoryAlbum = (track: Track): void => {
  if (!track.album?.name) return;
  navigateToAlbum(track.album.name, { source: track.source, albumId: track.album.id });
};

const openLocalPlaylist = (playlist: PlaylistSummary): void => {
  navigateToPlaylist(playlist.id, { source: "local", name: playlist.title });
};

const openHistoryViewAll = (): void => {
  void router.push(historyTab.value === "top" ? "/stats" : "/history");
};

const historyTabs = computed<{ key: HistoryTab; label: string }[]>(() => [
  { key: "albums", label: t("home.history.tabAlbums") },
  { key: "recent", label: t("home.history.tabRecent") },
  { key: "top", label: t("home.history.tabTop") },
]);

const historyTrackCards = computed(() => {
  if (historyTab.value === "recent") {
    return recentItems.value.map((item) => ({
      key: `recent:${item.track.source}:${item.track.id}`,
      track: item.track,
      rank: undefined as string | undefined,
      meta: formatRelativeTime(item.playedAt),
    }));
  }
  if (historyTab.value === "top") {
    return topItems.value.map((item, index) => ({
      key: `top:${item.track.source}:${item.track.id}`,
      track: item.track,
      rank: trackNo(index),
      meta: t("home.history.playCount", { count: item.playCount }),
    }));
  }
  return [];
});

const visibleHistoryEmpty = computed(() => {
  if (historyTab.value === "albums") return recentAlbums.value.length === 0;
  if (historyTab.value === "recent") return recentItems.value.length === 0;
  return topItems.value.length === 0;
});

const albumShelves = computed(() =>
  [
    {
      key: "recentlyAdded",
      title: t("home.recentlyAdded.title"),
      subtitle: t("home.recentlyAdded.subtitle"),
      actionLabel: t("home.recentlyAdded.viewAll"),
      actionType: "navigate" as const,
      albums: recentlyAddedAlbums.value,
      onAction: () => void router.push("/albums/local"),
    },
    {
      key: "rediscover",
      title: t("home.rediscover.title"),
      subtitle: t("home.rediscover.subtitle"),
      actionLabel: t("home.rediscover.refresh"),
      actionType: "refresh" as const,
      albums: rediscoverAlbums.value,
      onAction: () => refreshRediscover(recentHistoryTracks.value),
    },
  ].filter((shelf) => shelf.albums.length > 0),
);
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div
      class="mx-auto flex max-w-[1400px] flex-col gap-6 px-4 pt-4 sm:px-6 sm:pt-5"
      :class="isFloatingBar ? 'pb-28' : 'pb-6 sm:pb-10'"
    >
      <header
        class="flex flex-wrap items-center justify-between gap-3 border-b border-on-surface/8 pb-3"
      >
        <div class="flex min-w-0 items-center gap-2 text-sm text-on-surface-variant/80">
          <IconLucideHeadphones class="size-4 shrink-0 text-primary" />
          <span class="truncate">{{ statusSummary }}</span>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-4 sm:gap-5">
          <button
            v-for="stat in headerStats"
            :key="stat.label"
            type="button"
            class="group flex items-baseline gap-1.5 text-xs text-on-surface-variant/65 transition-colors hover:text-primary"
            @click="router.push(stat.to)"
          >
            <span>{{ stat.label }}</span>
            <span class="font-semibold text-on-surface tabular-nums group-hover:text-primary">
              {{ stat.value }}
            </span>
            <span class="text-on-surface-variant/50">{{ stat.unit }}</span>
          </button>
        </div>
      </header>

      <SCard v-if="heroLoading || hero" radius="xl" flush class="min-h-48">
        <div class="flex flex-col items-stretch gap-5 p-5 sm:flex-row">
          <div
            class="relative size-36 shrink-0 self-center overflow-hidden rounded-xl bg-surface-variant/12 shadow-md ring-1 ring-on-surface/8 sm:size-48"
            :class="hero?.album ? 'group cursor-pointer' : ''"
            :title="hero?.album ? t('home.hero.viewAlbum') : undefined"
            @click="openHeroAlbum"
          >
            <SImg
              v-if="hero?.cover"
              :src="hero.cover"
              :alt="hero.title"
              class="size-full transition-[transform,filter] duration-300 ease-out"
              :class="hero?.album ? 'group-hover:scale-105 group-hover:brightness-90' : ''"
            />
            <div
              v-else
              class="flex size-full items-center justify-center text-on-surface-variant/30 transition-colors"
              :class="hero?.album ? 'group-hover:text-primary/60' : ''"
            >
              <IconLucideDisc3 class="size-14" />
            </div>
          </div>

          <div class="flex min-w-0 flex-1 flex-col justify-center gap-2">
            <div v-if="hero" class="flex flex-wrap items-center gap-1.5">
              <STag type="default" round size="small">
                {{ hero.kind === "album" ? t("home.hero.albumTag") : t("home.hero.localTag") }}
              </STag>
              <STag v-if="hero.qualityLabel" type="primary" round size="small">
                {{ hero.qualityLabel }}
              </STag>
            </div>
            <button
              v-if="hero?.album"
              type="button"
              class="group/title flex min-w-0 items-center gap-1.5 text-left"
              :title="t('home.hero.viewAlbum')"
              @click="openHeroAlbum"
            >
              <h2
                class="truncate text-2xl font-bold text-on-surface transition-colors group-hover/title:text-primary"
              >
                {{ hero.title }}
              </h2>
              <IconLucideChevronRight
                class="size-5 shrink-0 text-on-surface-variant/40 transition-all group-hover/title:translate-x-0.5 group-hover/title:text-primary"
              />
            </button>
            <h2 v-else class="truncate text-2xl font-bold text-on-surface">
              {{ hero?.title ?? t("common.loading") }}
            </h2>
            <p class="truncate text-sm text-on-surface-variant/70">{{ heroSubtitle }}</p>
            <div class="mt-1 flex flex-wrap items-center gap-2">
              <SButton type="primary" round :disabled="heroLoading || !hero" @click="playHero(0)">
                <template #icon><IconLucidePlay /></template>
                {{ t("home.hero.play") }}
              </SButton>
              <SButton
                variant="secondary"
                round
                :disabled="heroLoading || !hero"
                @click="addHeroToQueue"
              >
                <template #icon><IconLucidePlus /></template>
                {{ t("home.hero.addQueue") }}
              </SButton>
              <SButton variant="secondary" round :disabled="heroLoading" @click="shuffleHero">
                <template #icon><IconLucideRefreshCw /></template>
                {{ t("home.hero.shuffle") }}
              </SButton>
            </div>
          </div>

          <ul
            v-if="hero && hero.previewTracks.length > 0"
            class="m-0 hidden w-96 shrink-0 list-none flex-col justify-center gap-0.5 border-l border-on-surface/8 p-0 pl-4 lg:flex"
          >
            <li v-for="(track, index) in hero.previewTracks" :key="`${track.source}:${track.id}`">
              <button
                type="button"
                class="group flex w-full items-center gap-2.5 rounded-md px-2 py-1 text-left transition-colors hover:bg-on-surface/5"
                @click="playHero(index)"
              >
                <span
                  class="w-5 shrink-0 text-xs tabular-nums text-on-surface-variant/35 group-hover:hidden"
                >
                  {{ trackNo(index) }}
                </span>
                <IconLucidePlay class="hidden size-3.5 w-5 shrink-0 text-primary group-hover:block" />
                <span class="flex-1 truncate text-sm text-on-surface group-hover:text-primary">
                  {{ track.title }}
                </span>
                <span class="shrink-0 text-xs tabular-nums text-on-surface-variant/45">
                  {{ formatTime(track.duration) }}
                </span>
              </button>
            </li>
          </ul>
        </div>
      </SCard>

      <SCard
        v-else-if="libraryEmpty"
        radius="xl"
        class="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center"
      >
        <div class="flex items-center gap-3.5">
          <div
            class="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
          >
            <IconLucideFolderPlus class="size-6" />
          </div>
          <div>
            <h2 class="text-base font-semibold text-on-surface">{{ t("home.hero.emptyTitle") }}</h2>
            <p class="mt-0.5 text-xs text-on-surface-variant/65">{{ t("home.hero.emptyDesc") }}</p>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <SButton type="primary" round @click="settingsDialog.show('localLibrary')">
            <template #icon><IconLucideSettings2 /></template>
            {{ t("home.hero.addFolder") }}
          </SButton>
          <SButton variant="secondary" round @click="router.push('/platforms')">
            {{ t("home.hero.browsePlatforms") }}
          </SButton>
        </div>
      </SCard>

      <section class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-3">
            <h3 class="text-lg font-semibold text-on-surface">{{ t("home.history.title") }}</h3>
            <div class="flex items-center gap-1 rounded-full bg-surface-variant/15 p-0.5">
              <button
                v-for="tab in historyTabs"
                :key="tab.key"
                type="button"
                class="rounded-full px-3 py-1 text-xs font-medium transition-colors"
                :class="
                  historyTab === tab.key
                    ? 'bg-primary text-on-primary'
                    : 'text-on-surface-variant hover:text-on-surface'
                "
                @click="historyTab = tab.key"
              >
                {{ tab.label }}
              </button>
            </div>
          </div>
          <button
            type="button"
            class="flex shrink-0 items-center gap-0.5 text-xs text-on-surface-variant transition-colors hover:text-primary"
            @click="openHistoryViewAll"
          >
            {{ t("home.history.viewAll") }}
            <IconLucideChevronRight class="size-3.5" />
          </button>
        </div>

        <div
          v-if="historyTab === 'albums' && recentAlbums.length > 0"
          class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
        >
          <div
            v-for="item in recentAlbums"
            :key="`album:${item.track.source}:${item.track.album?.id ?? item.track.album?.name ?? item.track.id}`"
            class="group min-w-0 cursor-pointer"
            @click="openHistoryAlbum(item.track)"
          >
            <div
              class="relative aspect-square w-full overflow-hidden rounded-xl bg-surface-variant/12"
            >
              <SImg
                v-if="item.track.album?.cover ?? item.track.cover"
                :src="item.track.album?.cover ?? item.track.cover"
                :alt="item.track.album?.name"
                class="size-full transition-[transform,filter] duration-300 ease-out group-hover:scale-105 group-hover:brightness-85"
              />
              <div
                v-else
                class="flex size-full items-center justify-center border border-on-surface/8 text-on-surface-variant/30 transition-colors group-hover:border-primary/30"
              >
                <IconLucideDisc3 class="size-10" />
              </div>
              <button
                type="button"
                class="absolute right-2 bottom-2 flex size-9 translate-y-1.5 items-center justify-center rounded-full bg-primary text-on-primary opacity-0 shadow-md transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100"
                :aria-label="t('home.hero.play')"
                @click.stop="player.playNow(item.track)"
              >
                <IconLucidePlay class="size-4" />
              </button>
            </div>
            <div class="mt-2 truncate text-sm font-medium text-on-surface group-hover:text-primary">
              {{ item.track.album?.name }}
            </div>
            <div class="flex items-center justify-between gap-2 text-xs text-on-surface-variant/55">
              <span class="min-w-0 truncate">{{ artistName(item.track) }}</span>
              <span class="shrink-0 tabular-nums text-[11px] text-on-surface-variant/45">
                {{ formatRelativeTime(item.playedAt) }}
              </span>
            </div>
          </div>
        </div>

        <div
          v-else-if="historyTrackCards.length > 0"
          class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          <SCard
            v-for="item in historyTrackCards"
            :key="item.key"
            radius="xl"
            size="small"
            hoverable
            class="group flex items-center gap-3"
            @click="player.playNow(item.track)"
          >
            <span
              v-if="item.rank"
              class="w-5 shrink-0 text-center text-sm font-semibold tabular-nums text-on-surface-variant/30"
            >
              {{ item.rank }}
            </span>
            <div class="relative size-11 shrink-0 overflow-hidden rounded-lg bg-surface-variant/12">
              <SImg
                v-if="item.track.cover"
                :src="item.track.cover"
                :alt="item.track.title"
                class="size-11"
              />
              <div
                v-else
                class="flex size-full items-center justify-center border border-on-surface/6 text-on-surface-variant/35"
              >
                <IconLucideMusic class="size-4" />
              </div>
              <div
                class="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
              >
                <IconLucidePlay class="size-4 text-white" />
              </div>
            </div>
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-medium text-on-surface">{{ item.track.title }}</div>
              <div class="truncate text-xs text-on-surface-variant/55">
                {{ artistName(item.track) }}
              </div>
            </div>
            <div class="flex shrink-0 flex-col items-end gap-0.5">
              <span class="rounded bg-on-surface/6 px-1.5 py-0.5 text-[10px] text-on-surface-variant/70">
                {{ trackBadge(item.track) }}
              </span>
              <span class="text-[11px] tabular-nums text-on-surface-variant/45">
                {{ item.meta }}
              </span>
            </div>
          </SCard>
        </div>

        <div
          v-else-if="!historyLoading && visibleHistoryEmpty"
          class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-on-surface/12 py-10 text-on-surface-variant/40"
        >
          <IconLucideHeadphones class="size-7" />
          <span class="text-sm">{{ t("home.history.empty") }}</span>
        </div>
      </section>

      <section v-for="shelf in albumShelves" :key="shelf.key" class="flex flex-col gap-3">
        <div class="flex items-end justify-between gap-3">
          <div>
            <h3 class="text-lg font-semibold text-on-surface">{{ shelf.title }}</h3>
            <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ shelf.subtitle }}</p>
          </div>
          <button
            type="button"
            class="flex shrink-0 items-center gap-1 text-xs text-on-surface-variant transition-colors hover:text-primary"
            @click="shelf.onAction()"
          >
            <IconLucideRefreshCw v-if="shelf.actionType === 'refresh'" class="size-3.5" />
            {{ shelf.actionLabel }}
            <IconLucideChevronRight v-if="shelf.actionType === 'navigate'" class="size-3.5" />
          </button>
        </div>

        <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          <div
            v-for="album in shelf.albums"
            :key="album.id"
            class="group min-w-0 cursor-pointer"
            @click="openLocalAlbum(album)"
          >
            <div
              class="relative aspect-square w-full overflow-hidden rounded-xl bg-surface-variant/12"
            >
              <SImg
                v-if="album.cover"
                :src="album.cover"
                :alt="album.name"
                class="size-full transition-[transform,filter] duration-300 ease-out group-hover:scale-105 group-hover:brightness-85"
              />
              <div
                v-else
                class="flex size-full items-center justify-center border border-on-surface/8 text-on-surface-variant/30 transition-colors group-hover:border-primary/30"
              >
                <IconLucideDisc3 class="size-10" />
              </div>
              <button
                type="button"
                class="absolute right-2 bottom-2 flex size-9 translate-y-1.5 items-center justify-center rounded-full bg-primary text-on-primary opacity-0 shadow-md transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100"
                :aria-label="t('home.hero.play')"
                @click.stop="playLocalAlbum(album)"
              >
                <IconLucidePlay class="size-4" />
              </button>
            </div>
            <div class="mt-2 truncate text-sm font-medium text-on-surface group-hover:text-primary">
              {{ album.name }}
            </div>
            <div class="truncate text-xs text-on-surface-variant/55">
              {{ albumMeta(album) }}
            </div>
          </div>
        </div>
      </section>

      <section v-if="localPlaylists.length > 0" class="flex flex-col gap-3">
        <div>
          <h3 class="text-lg font-semibold text-on-surface">{{ t("home.playlists.title") }}</h3>
          <p class="mt-0.5 text-xs text-on-surface-variant/50">
            {{ t("home.playlists.subtitle") }}
          </p>
        </div>

        <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          <div
            v-for="playlist in localPlaylists"
            :key="playlist.id"
            class="group min-w-0 cursor-pointer"
            @click="openLocalPlaylist(playlist)"
          >
            <div
              class="relative aspect-square w-full overflow-hidden rounded-xl bg-surface-variant/12"
            >
              <SImg
                v-if="playlist.cover"
                :src="playlist.cover"
                :alt="playlist.title"
                class="size-full transition-[transform,filter] duration-300 ease-out group-hover:scale-105 group-hover:brightness-85"
              />
              <div
                v-else
                class="flex size-full items-center justify-center border border-on-surface/8 text-on-surface-variant/30 transition-colors group-hover:border-primary/30"
              >
                <IconLucideListMusic class="size-10" />
              </div>
            </div>
            <div class="mt-2 truncate text-sm font-medium text-on-surface group-hover:text-primary">
              {{ playlist.title }}
            </div>
            <div class="truncate text-xs text-on-surface-variant/55">
              {{ t("common.totalSongs", { count: playlist.trackCount }) }}
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
