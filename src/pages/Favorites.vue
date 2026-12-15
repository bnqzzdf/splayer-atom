<script setup lang="ts">
defineOptions({ name: "Favorites" });

import type {
  AlbumSummary,
  ComposerSummary,
  LibraryFavoriteEntityType,
  PerformerSummary,
  WorkRecordingItem,
  WorkSummary,
} from "@shared/types/library";
import type { CoverItem } from "@/types/artist";
import { createControlAction, type ControlAction } from "@/actions/model";
import { useUserStore } from "@/stores/user";
import { useLibraryStore } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { toast } from "@/composables/useToast";
import { navigateToAlbum } from "@/utils/navigate";
import { formatTime } from "@/utils/time";
import * as player from "@/core/player";
import {
  albumsToCoverItems,
  artistsToCoverItems,
  playlistToCoverItem,
} from "@/utils/format/coverItem";
import CoverList from "@/components/list/CoverList.vue";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideUser from "~icons/lucide/user";
import IconLucideFeather from "~icons/lucide/feather";
import IconLucideLayers from "~icons/lucide/layers";
import IconLucidePlay from "~icons/lucide/play";
import IconLucideUsers from "~icons/lucide/users";
import IconMaterialSymbolsFavorite from "~icons/material-symbols/favorite-rounded";
import IconMaterialSymbolsFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const user = useUserStore();
const libraryStore = useLibraryStore();
const { isFloatingBar } = useFloatingPlayerBar();

type FavScope = "local" | "online";
type LocalSubTab = "works" | "recordings" | "composers" | "albums" | "performers";
type FavTab = "playlist" | "album" | "artist";

const LOCAL_SUB_TABS: readonly LocalSubTab[] = [
  "works",
  "recordings",
  "composers",
  "albums",
  "performers",
];
const TAB_KEYS: readonly FavTab[] = ["playlist", "album", "artist"];

const activeScope = computed<FavScope>(() => (route.query.scope === "online" ? "online" : "local"));

const onScopeSwitch = (key: string): void => {
  const nextScope: FavScope = key === "online" ? "online" : "local";
  router.replace({ query: { ...route.query, scope: nextScope } });
};

const scopeTabs = computed(() => [
  { key: "local" satisfies FavScope, label: t("classical.favorites.tabLocal") },
  { key: "online" satisfies FavScope, label: t("classical.favorites.tabOnline") },
]);

const localSubTab = computed<LocalSubTab>(() => {
  const sub = route.query.sub;
  return typeof sub === "string" && (LOCAL_SUB_TABS as readonly string[]).includes(sub)
    ? (sub as LocalSubTab)
    : "works";
});

const onLocalSubTabSwitch = (key: string): void => {
  router.replace({ query: { ...route.query, scope: "local", sub: key } });
};

const localLoading = ref(false);
const playingWorkId = ref<string | null>(null);
const localSnapshot = computed(() => libraryStore.favoritesSnapshot);

const refreshLocalFavorites = async (force = false): Promise<void> => {
  localLoading.value = true;
  try {
    await libraryStore.loadFavorites(force);
  } finally {
    localLoading.value = false;
  }
};

const localSubTabs = computed(() => {
  const s = localSnapshot.value;
  return [
    {
      key: "works" satisfies LocalSubTab,
      label: `${t("classical.favorites.subWorks")} (${s?.works.length ?? 0})`,
    },
    {
      key: "recordings" satisfies LocalSubTab,
      label: `${t("classical.favorites.subRecordings")} (${s?.recordings.length ?? 0})`,
    },
    {
      key: "composers" satisfies LocalSubTab,
      label: `${t("classical.favorites.subComposers")} (${s?.composers.length ?? 0})`,
    },
    {
      key: "albums" satisfies LocalSubTab,
      label: `${t("classical.favorites.subAlbums")} (${s?.albums.length ?? 0})`,
    },
    {
      key: "performers" satisfies LocalSubTab,
      label: `${t("classical.favorites.subPerformers")} (${s?.performers.length ?? 0})`,
    },
  ];
});

const localTotalCount = computed(() => {
  const s = localSnapshot.value;
  if (!s) return 0;
  return (
    s.works.length +
    s.recordings.length +
    s.composers.length +
    s.albums.length +
    s.performers.length
  );
});

const removeLocalFavorite = async (
  entityType: LibraryFavoriteEntityType,
  entityId: string,
): Promise<void> => {
  try {
    await libraryStore.toggleFavorite(entityType, entityId);
    await libraryStore.loadFavorites(true);
    toast.success(t("classical.favorites.removed"));
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : t("liked.toast.failed"));
  }
};

const playFavoriteWork = async (work: WorkSummary): Promise<void> => {
  if (playingWorkId.value) return;
  playingWorkId.value = work.id;
  try {
    const res = await libraryStore.getWorkDetail(work.id);
    const firstRecording = res.success ? res.data?.recordings[0] : undefined;
    if (!firstRecording?.tracks.length) {
      void router.push({ name: "work-detail", params: { id: work.id } });
      return;
    }
    await player.playWork(firstRecording.tracks, {
      workId: work.id,
      workTitle: work.title,
      startIndex: 0,
      action: "replace",
      autoPlay: true,
      context: {
        provider: "local",
        originId: work.id,
        originType: "work",
        originName: work.composerName ? `${work.composerName} · ${work.title}` : work.title,
      },
    });
  } finally {
    playingWorkId.value = null;
  }
};

const playFavoriteRecording = async (rec: WorkRecordingItem): Promise<void> => {
  if (!rec.tracks.length) return;
  const title = rec.tracks[0]?.workTitle || rec.albumName;
  const composer = rec.tracks[0]?.composer;
  await player.playWork(rec.tracks, {
    workId: rec.workId || rec.id,
    workTitle: title,
    startIndex: 0,
    action: "replace",
    autoPlay: true,
    context: {
      provider: "local",
      originId: rec.id,
      originType: "recording",
      originName: composer ? `${composer} · ${title}` : title,
    },
  });
};

const openWork = (work: WorkSummary): void => {
  void router.push({ name: "work-detail", params: { id: work.id } });
};

const openComposer = (composer: ComposerSummary): void => {
  void router.push({ name: "composer-detail", params: { id: composer.id } });
};

const openPerformer = (performer: PerformerSummary): void => {
  void router.push({ name: "performer-detail", params: { id: performer.id } });
};

const openLocalAlbum = (album: AlbumSummary): void => {
  navigateToAlbum(album.name, { source: "local", albumId: album.id });
};

watch(
  () => libraryStore.revision,
  () => {
    if (activeScope.value === "local") void refreshLocalFavorites(true);
  },
);

onMounted(() => {
  void refreshLocalFavorites(false);
});

onActivated(() => {
  void refreshLocalFavorites(false);
});

const activeTab = computed<FavTab>(() => {
  const tab = route.query.tab;
  return typeof tab === "string" && (TAB_KEYS as readonly string[]).includes(tab)
    ? (tab as FavTab)
    : "playlist";
});

const onTabSwitch = (key: string): void => {
  router.replace({ query: { ...route.query, scope: "online", tab: key } });
};

const tabs = computed(() => [
  { key: "playlist" satisfies FavTab, label: t("favorites.tabs.playlist") },
  { key: "album" satisfies FavTab, label: t("favorites.tabs.album") },
  { key: "artist" satisfies FavTab, label: t("favorites.tabs.artist") },
]);

const playlistItems = computed<CoverItem[]>(() =>
  user.subscribedPlaylists.map((pl) => ({
    ...playlistToCoverItem(pl),
    subtitle: pl.trackCount ? t("common.totalSongs", { count: pl.trackCount }) : "",
  })),
);

const albumItems = computed<CoverItem[]>(() => albumsToCoverItems(user.albums));

const artistItems = computed<CoverItem[]>(() => artistsToCoverItems(user.artists));

const currentItems = computed<CoverItem[]>(() => {
  if (activeTab.value === "playlist") return playlistItems.value;
  if (activeTab.value === "album") return albumItems.value;
  return artistItems.value;
});

const countMeta = computed(() => {
  switch (activeTab.value) {
    case "album":
      return {
        icon: IconLucideDisc3,
        text: t("common.totalAlbums", { count: albumItems.value.length }),
      };
    case "artist":
      return {
        icon: IconLucideUser,
        text: t("common.totalArtists", { count: artistItems.value.length }),
      };
    case "playlist":
    default:
      return {
        icon: IconLucideListMusic,
        text: t("common.totalPlaylists", { count: playlistItems.value.length }),
      };
  }
});

const handleClick = (item: CoverItem): void => {
  if (activeTab.value === "artist") {
    router.push(`/artist/netease/${encodeURIComponent(item.id)}`);
  } else {
    router.push(`/collection/netease/${activeTab.value}/${encodeURIComponent(item.id)}`);
  }
};

const favoriteActions = (_item: CoverItem): ControlAction[] => [
  createControlAction({
    id: "unsubscribe",
    label: t("collection.unsubscribe"),
    icon: markRaw(IconMaterialSymbolsFavoriteOutline),
    coreCommand: `provider.${activeTab.value}.subscribe`,
  }),
];

const handleFavoriteAction = async (actionId: string, item: CoverItem): Promise<void> => {
  if (actionId !== "unsubscribe") return;
  const type = activeTab.value;
  try {
    if (type === "playlist") await user.togglePlaylistSubscribe(item.id, false);
    else if (type === "album") await user.toggleAlbumSubscribe(item.id, false);
    else await user.toggleArtistSubscribe(item.id, false);
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : t("liked.toast.failed"));
  }
};
</script>

<template>
  <div class="flex flex-col h-full">
    <div class="shrink-0 px-5 pb-2">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 mt-2 mb-3 min-w-0">
        <div class="flex items-baseline gap-3 min-w-0">
          <h1 class="text-3xl font-bold text-on-surface shrink-0 text-balance">
            {{ t("favorites.title") }}
          </h1>
          <Transition name="fade" mode="out-in">
            <span
              v-if="activeScope === 'online' && user.isLoggedIn"
              :key="activeTab"
              class="flex items-center gap-1.5 text-sm text-on-surface-variant/50 truncate"
            >
              <component :is="countMeta.icon" class="size-3.5 shrink-0" />
              {{ countMeta.text }}
            </span>
          </Transition>
        </div>
        <div class="w-48 shrink-0">
          <STabs
            :model-value="activeScope"
            :tabs="scopeTabs"
            type="segment"
            size="small"
            round
            @update:model-value="onScopeSwitch"
          />
        </div>
      </div>
      <STabs
        v-if="activeScope === 'local'"
        :model-value="localSubTab"
        :tabs="localSubTabs"
        @update:model-value="onLocalSubTabSwitch"
      />
      <STabs v-else :model-value="activeTab" :tabs="tabs" @update:model-value="onTabSwitch" />
    </div>

    <template v-if="activeScope === 'local'">
      <div
        v-if="localLoading && !localSnapshot"
        class="flex flex-1 items-center justify-center gap-2 text-sm text-on-surface-variant/55"
      >
        <SLoading class="size-5" />
        {{ t("common.loading") }}
      </div>

      <div
        v-else-if="localTotalCount === 0"
        class="flex flex-1 items-center justify-center px-6"
      >
        <div class="text-center text-on-surface-variant/55">
          <IconMaterialSymbolsFavoriteOutline class="mx-auto mb-3 size-12 opacity-30" />
          <div class="text-sm">{{ t("classical.favorites.emptyLocal") }}</div>
        </div>
      </div>

      <div
        v-else
        class="flex-1 min-h-0 overflow-y-auto px-5 pt-2"
        :class="isFloatingBar ? 'pb-28' : 'pb-8'"
      >
        <template v-if="localSubTab === 'works'">
          <div v-if="localSnapshot?.works.length" class="flex flex-col gap-2.5">
            <div
              v-for="work in localSnapshot.works"
              :key="work.id"
              role="button"
              tabindex="0"
              class="group flex cursor-pointer items-center gap-3.5 rounded-2xl border border-solid border-primary/12 bg-surface-panel px-4 py-3 transition-all hover:border-primary/35 hover:bg-primary/6"
              @click="openWork(work)"
              @keydown.enter="openWork(work)"
            >
              <SImg
                v-if="work.cover"
                :src="work.cover"
                :alt="work.title"
                class="size-13 shrink-0 rounded-xl"
              />
              <div
                v-else
                class="flex size-13 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
              >
                <IconLucideLayers class="size-6 opacity-75" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span v-if="work.composerName" class="text-xs font-semibold text-primary">
                    {{ work.composerName }}
                  </span>
                  <STag v-if="work.catalogNumber" type="primary" size="small" round>
                    {{ work.catalogNumber }}
                  </STag>
                  <STag type="default" size="small" round>
                    {{ t("classical.works.recordingsBadge", { count: work.recordingCount }) }}
                  </STag>
                </div>
                <div class="mt-1 line-clamp-2 break-words text-sm sm:text-base font-semibold text-on-surface">
                  {{ work.title }}
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-1" @click.stop>
                <SButton
                  type="primary"
                  variant="secondary"
                  size="small"
                  circle
                  :loading="playingWorkId === work.id"
                  :title="t('classical.playWork')"
                  @click="playFavoriteWork(work)"
                >
                  <template #icon><IconLucidePlay class="size-3.5" /></template>
                </SButton>
                <SButton
                  variant="ghost"
                  size="small"
                  circle
                  :title="t('classical.favorites.unfavorite')"
                  @click="removeLocalFavorite('work', work.id)"
                >
                  <template #icon><IconMaterialSymbolsFavorite class="size-4 text-primary" /></template>
                </SButton>
              </div>
            </div>
          </div>
          <div v-else class="flex h-48 items-center justify-center text-sm text-on-surface-variant/50">
            {{ t("favorites.empty") }}
          </div>
        </template>

        <template v-else-if="localSubTab === 'recordings'">
          <div v-if="localSnapshot?.recordings.length" class="flex flex-col gap-2.5">
            <article
              v-for="rec in localSnapshot.recordings"
              :key="rec.id"
              class="flex flex-col gap-3 rounded-2xl border border-solid border-primary/12 bg-surface-panel p-3.5 transition-colors hover:border-primary/30 sm:flex-row sm:items-center"
            >
              <button
                type="button"
                class="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-on-surface/6"
                @click="navigateToAlbum(rec.albumName, { source: 'local', albumId: rec.albumId })"
              >
                <SImg v-if="rec.cover" :src="rec.cover" :alt="rec.albumName" class="size-full" />
                <IconLucideDisc3 v-else class="size-7 text-on-surface-variant/35" />
              </button>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <STag v-if="rec.formatBadge" type="primary" size="small" round>
                    {{ rec.formatBadge }}
                  </STag>
                  <span v-if="rec.recordingDate || rec.year" class="text-xs tabular-nums text-on-surface-variant/70">
                    {{ rec.recordingDate || rec.year }}
                  </span>
                  <span v-if="rec.durationMs > 0" class="text-xs tabular-nums text-on-surface-variant/70">
                    · {{ formatTime(rec.durationMs) }}
                  </span>
                </div>
                <button
                  type="button"
                  class="mt-1 max-w-full text-left text-sm sm:text-base font-semibold text-on-surface transition-colors hover:text-primary line-clamp-2 break-words"
                  @click="
                    rec.workId
                      ? router.push({ name: 'work-detail', params: { id: rec.workId } })
                      : navigateToAlbum(rec.albumName, { source: 'local', albumId: rec.albumId })
                  "
                >
                  {{ rec.tracks[0]?.workTitle || rec.albumName }}
                </button>
                <div class="mt-0.5 truncate text-xs text-on-surface-variant/70">
                  {{ [...rec.conductors, ...rec.ensembles, ...rec.soloists].join(" · ") || rec.albumName }}
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                <SButton
                  type="primary"
                  variant="secondary"
                  size="small"
                  round
                  :disabled="!rec.tracks.length"
                  @click="playFavoriteRecording(rec)"
                >
                  <template #icon><IconLucidePlay class="size-3.5" /></template>
                  {{ t("classical.works.playVersion") }}
                </SButton>
                <SButton
                  variant="ghost"
                  size="small"
                  circle
                  :title="t('classical.favorites.unfavorite')"
                  @click="removeLocalFavorite('recording', rec.id)"
                >
                  <template #icon><IconMaterialSymbolsFavorite class="size-4 text-primary" /></template>
                </SButton>
              </div>
            </article>
          </div>
          <div v-else class="flex h-48 items-center justify-center text-sm text-on-surface-variant/50">
            {{ t("favorites.empty") }}
          </div>
        </template>

        <template v-else-if="localSubTab === 'composers'">
          <div
            v-if="localSnapshot?.composers.length"
            class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <div
              v-for="composer in localSnapshot.composers"
              :key="composer.id"
              role="button"
              tabindex="0"
              class="flex cursor-pointer items-center gap-3 rounded-2xl border border-solid border-primary/12 bg-surface-panel p-3.5 transition-all hover:border-primary/35 hover:bg-primary/6"
              @click="openComposer(composer)"
              @keydown.enter="openComposer(composer)"
            >
              <div class="flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary/10 text-primary">
                <SImg v-if="composer.cover" :src="composer.cover" :alt="composer.name" class="size-full" />
                <IconLucideFeather v-else class="size-6 opacity-75" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-semibold text-on-surface">{{ composer.name }}</div>
                <div class="mt-0.5 text-xs text-on-surface-variant/65">
                  {{ t("classical.composers.worksCount", { count: composer.workCount }) }}
                  · {{ t("classical.composers.albumsCount", { count: composer.albumCount }) }}
                </div>
              </div>
              <SButton
                variant="ghost"
                size="small"
                circle
                :title="t('classical.favorites.unfavorite')"
                @click.stop="removeLocalFavorite('composer', composer.id)"
              >
                <template #icon><IconMaterialSymbolsFavorite class="size-4 text-primary" /></template>
              </SButton>
            </div>
          </div>
          <div v-else class="flex h-48 items-center justify-center text-sm text-on-surface-variant/50">
            {{ t("favorites.empty") }}
          </div>
        </template>

        <template v-else-if="localSubTab === 'albums'">
          <div
            v-if="localSnapshot?.albums.length"
            class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <div
              v-for="album in localSnapshot.albums"
              :key="album.id"
              role="button"
              tabindex="0"
              class="flex cursor-pointer items-center gap-3 rounded-2xl border border-solid border-primary/12 bg-surface-panel p-3.5 transition-all hover:border-primary/35 hover:bg-primary/6"
              @click="openLocalAlbum(album)"
              @keydown.enter="openLocalAlbum(album)"
            >
              <div class="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-on-surface/6">
                <SImg v-if="album.cover" :src="album.cover" :alt="album.name" class="size-full" />
                <IconLucideDisc3 v-else class="size-6 text-on-surface-variant/35" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="line-clamp-2 break-words text-sm font-semibold text-on-surface">
                  {{ album.name }}
                </div>
                <div class="mt-0.5 truncate text-xs text-on-surface-variant/65">
                  {{ [album.artist, album.yearRange ?? (album.year ? String(album.year) : '')].filter(Boolean).join(' · ') }}
                </div>
              </div>
              <SButton
                variant="ghost"
                size="small"
                circle
                :title="t('classical.favorites.unfavorite')"
                @click.stop="removeLocalFavorite('album', album.id)"
              >
                <template #icon><IconMaterialSymbolsFavorite class="size-4 text-primary" /></template>
              </SButton>
            </div>
          </div>
          <div v-else class="flex h-48 items-center justify-center text-sm text-on-surface-variant/50">
            {{ t("favorites.empty") }}
          </div>
        </template>

        <template v-else>
          <div
            v-if="localSnapshot?.performers.length"
            class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <div
              v-for="performer in localSnapshot.performers"
              :key="performer.id"
              role="button"
              tabindex="0"
              class="flex cursor-pointer items-center gap-3 rounded-2xl border border-solid border-primary/12 bg-surface-panel p-3.5 transition-all hover:border-primary/35 hover:bg-primary/6"
              @click="openPerformer(performer)"
              @keydown.enter="openPerformer(performer)"
            >
              <div class="flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-primary">
                <SImg v-if="performer.cover" :src="performer.cover" :alt="performer.name" class="size-full" />
                <IconLucideUsers v-else class="size-5" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-semibold text-on-surface">{{ performer.name }}</div>
                <div class="mt-0.5 flex flex-wrap gap-1">
                  <STag v-for="role in performer.roles.slice(0, 2)" :key="role" size="small" round>
                    {{ t(`classical.roles.${role}`) }}
                  </STag>
                </div>
              </div>
              <SButton
                variant="ghost"
                size="small"
                circle
                :title="t('classical.favorites.unfavorite')"
                @click.stop="removeLocalFavorite('performer', performer.id)"
              >
                <template #icon><IconMaterialSymbolsFavorite class="size-4 text-primary" /></template>
              </SButton>
            </div>
          </div>
          <div v-else class="flex h-48 items-center justify-center text-sm text-on-surface-variant/50">
            {{ t("favorites.empty") }}
          </div>
        </template>
      </div>
    </template>

    <template v-else>
      <div v-if="!user.isLoggedIn" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/60">
          <IconMaterialSymbolsFavoriteOutline class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("favorites.notLogin") }}</div>
        </div>
      </div>

      <Transition v-else name="fade" mode="out-in" :duration="150">
        <div v-if="currentItems.length > 0" :key="activeTab" class="flex-1 min-h-0">
          <CoverList
            :items="currentItems"
            :type="activeTab === 'artist' ? 'artist' : 'default'"
            :min-size="activeTab === 'artist' ? 120 : 140"
            :padding-x="20"
            :padding-top="8"
            :padding-bottom="20"
            :get-actions="favoriteActions"
            @click="handleClick"
            @action="handleFavoriteAction"
          />
        </div>
        <div v-else key="empty" class="flex-1 flex items-center justify-center">
          <div class="text-center text-on-surface-variant/50">
            <IconMaterialSymbolsFavoriteOutline class="size-12 mx-auto mb-3 opacity-30" />
            <div class="text-sm">{{ t("favorites.empty") }}</div>
          </div>
        </div>
      </Transition>
    </template>
  </div>
</template>
