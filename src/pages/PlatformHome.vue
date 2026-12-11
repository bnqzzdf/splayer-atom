<script setup lang="ts">
defineOptions({ name: "PlatformHome" });

import { useProviderSessionsStore } from "@/stores/providerSessions";
import { useCoreCapabilitiesStore } from "@/stores/coreCapabilities";
import type { Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import StreamingLoginDialog from "@/components/modals/StreamingLoginDialog.vue";
import * as qobuzApi from "@/apis/qobuz";
import * as tidalApi from "@/apis/tidal";
import {
  fetchQQMusicHotPlaylists,
  fetchQQMusicNewAlbums,
  fetchQQMusicNewSongs,
  fetchQQMusicToplist,
  type QMHotPlaylist,
  type QMNewAlbum,
  type QMToplistGroup,
} from "@/apis/playlist/qqmusic";
import {
  fetchKugouHotArtists,
  fetchKugouHotPlaylists,
  fetchKugouNewSongs,
  fetchKugouRankList,
  type KGHotArtist,
  type KGHotPlaylist,
  type KGRankGroup,
} from "@/apis/playlist/kugou";
import {
  fetchNeteaseHotArtists,
  fetchNeteaseNewAlbums,
  fetchNeteaseToplist,
  type NcmToplist,
  type NcmToplistEntry,
} from "@/apis/playlist/netease";
import { fetchRecommendPlaylists } from "@/apis/recommend/netease";
import { useHeartMode } from "@/composables/useHeartMode";
import { useFmMode } from "@/composables/useFmMode";
import { formatCompact } from "@/utils/format";
import {
  ALL_PLATFORMS,
  PLATFORM_LABELS,
  SHELF_TABS,
  asArray,
  asRecord,
  coverToNeteaseItem,
  openPlatformHomeItem,
  qobuzSectionEndpoint,
  qobuzSectionTitle,
  kgHotArtistToItem,
  ncmToplistToItem,
  qmNewAlbumToItem,
  shelfDefaultTab,
  str,
  tidalModulePath,
  toQobuzItem,
  toTidalItem,
  trackToAlbumItem,
  type HomeItem,
  type HomeSection,
  type Platform,
} from "@/services/platformHome";
import IconLucideRefreshCw from "~icons/lucide/refresh-cw";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideChevronRight from "~icons/lucide/chevron-right";
import IconLucideCalendarDays from "~icons/lucide/calendar-days";
import IconLucideRadio from "~icons/lucide/radio";
import IconSpHeartMode from "~icons/sp/heart-mode";

const { t, locale } = useI18n();
const providerSessions = useProviderSessionsStore();
const coreCapabilities = useCoreCapabilitiesStore();
const router = useRouter();
const { enterHeartMode } = useHeartMode();
const { enterFmMode } = useFmMode();

const playHeartMode = useThrottleFn(() => enterHeartMode(), 800);
const playFm = useThrottleFn(() => enterFmMode(), 800);

const neteaseQuickActions = computed(() => [
  {
    key: "daily",
    icon: IconLucideCalendarDays,
    title: t("platformHome.ncmQuick.daily.title"),
    desc: t("platformHome.ncmQuick.daily.desc"),
    run: () => void router.push("/daily"),
  },
  {
    key: "heartMode",
    icon: IconSpHeartMode,
    title: t("platformHome.ncmQuick.heartMode.title"),
    desc: t("platformHome.ncmQuick.heartMode.desc"),
    run: playHeartMode,
  },
  {
    key: "fm",
    icon: IconLucideRadio,
    title: t("platformHome.ncmQuick.fm.title"),
    desc: t("platformHome.ncmQuick.fm.desc"),
    run: playFm,
  },
]);

interface GenreItem {
  id: string;
  name: string;
}

const platform = ref<Platform>(ALL_PLATFORMS[0]);
const loading = ref(false);
const error = ref<string>("");
const sections = ref<HomeSection[]>([]);
const genres = ref<GenreItem[]>([]);
const activeGenre = ref<string>("");
const activeTabs = ref<Record<string, string>>({});
const loginDialogOpen = ref(false);

const openLogin = (): void => {
  loginDialogOpen.value = true;
};

const isAuthError = (message: string): boolean =>
  /(?:\b401\b|not logged in|authentication is required|token .*expired|已过期|重新登录)/i.test(
    message,
  );

const errorNeedsLogin = computed(() => error.value !== "" && isAuthError(error.value));

const loggedInPlatforms = computed<Platform[]>(() =>
  ALL_PLATFORMS.filter(
    (p) => coreCapabilities.supportsPlatform(p) && providerSessions.sessions[p]?.authenticated,
  ),
);

const platformTabs = computed(() =>
  loggedInPlatforms.value.map((p) => ({ key: p, label: PLATFORM_LABELS[p] })),
);

const currentAuthed = computed(() =>
  Boolean(providerSessions.sessions[platform.value]?.authenticated),
);

const isRankGroupPlatform = computed(
  () => platform.value === "qqmusic" || platform.value === "kugou" || platform.value === "netease",
);

const showGenreRow = computed(() => genres.value.length > 0 && !isRankGroupPlatform.value);

const rankGroupTabs = computed<GenreItem[]>(() =>
  isRankGroupPlatform.value ? [{ id: "", name: t("platformHome.allRanks") }, ...genres.value] : [],
);

const isGroupStart = (index: number): boolean => {
  const current = visibleSections.value[index];
  return Boolean(current?.group) && current.group !== visibleSections.value[index - 1]?.group;
};

const rankSectionKey = (id: string): string =>
  platform.value === "qqmusic" ? `qm-${id}` : platform.value === "kugou" ? `kg-${id}` : id;

const visibleSections = computed<HomeSection[]>(() => {
  if (!isRankGroupPlatform.value || !activeGenre.value) return sections.value;
  const key = rankSectionKey(activeGenre.value);
  return sections.value.filter((section) => !section.group || section.key === key);
});

const shelfLoading = ref<Record<string, boolean>>({});


const normalizeQobuz = (data: unknown): HomeSection[] => {
  const containers = asRecord(asRecord(data).containers);
  return Object.entries(containers)
    .map(([key, value]) => {
      const container = asRecord(value);
      const itemsData = asRecord(container.data);
      const items = asArray(itemsData.items)
        .map(toQobuzItem)
        .filter((x): x is HomeItem => x !== null);
      const variant: HomeSection["variant"] =
        items.length > 0 && items.every((item) => item.kind === "tag") ? "tags" : "cards";
      const endpoint = qobuzSectionEndpoint(key);
      const more =
        itemsData.has_more === true && endpoint
          ? {
              platform: "qobuz" as const,
              section: key,
              ...(activeGenre.value ? { genre: activeGenre.value } : {}),
            }
          : undefined;
      return { key, title: qobuzSectionTitle(key), variant, items, ...(more ? { more } : {}) };
    })
    .filter((section) => section.items.length > 0);
};

const tidalModuleTitle = (type: string): string => {
  const map: Record<string, string> = {
    ALBUM_LIST: "专辑推荐",
    PLAYLIST_LIST: "歌单推荐",
    TRACK_LIST: "曲目推荐",
    ARTIST_LIST: "艺人推荐",
    VIDEO_LIST: "视频推荐",
    MIX_LIST: "混音推荐",
  };
  return map[type] ?? "推荐";
};

const tidalSectionTitle = (rawTitle: string | undefined, type: string): string => {
  const known: Record<string, string> = {
    "The Hits": t("platformHome.tidalSection.hits"),
    "New Tracks": t("platformHome.tidalSection.newTracks"),
    "New Albums": t("platformHome.tidalSection.newAlbums"),
    "Spotlighted Uploads": t("platformHome.tidalSection.spotlightedUploads"),
    "From our editors": t("platformHome.tidalSection.fromOurEditors"),
  };
  if (rawTitle && known[rawTitle]) return known[rawTitle];
  return rawTitle ?? tidalModuleTitle(type);
};

const normalizeTidal = (data: unknown): HomeSection[] => {
  const rows = asArray(asRecord(data).rows);
  const out: HomeSection[] = [];
  rows.forEach((row, rowIndex) => {
    const rowRecord = asRecord(row);
    asArray(rowRecord.modules).forEach((module, moduleIndex) => {
      const moduleRecord = asRecord(module);
      const type = str(moduleRecord.type) ?? "";
      const paged = asRecord(moduleRecord.pagedList);
      const rawItems = asArray(paged.items).length
        ? asArray(paged.items)
        : asArray(moduleRecord.items);
      const items = rawItems
        .map((entry) => toTidalItem(entry, type))
        .filter((x): x is HomeItem => x !== null);
      if (!items.length) return;
      const path = tidalModulePath(paged);
      const total =
        typeof paged.totalNumberOfItems === "number" ? paged.totalNumberOfItems : undefined;
      const hasMore = Boolean(path) && (total === undefined || total > items.length);
      const more =
        hasMore && path
          ? { platform: "tidal" as const, section: path, path, moduleType: type }
          : undefined;
      out.push({
        key: `row-${rowIndex}-${moduleIndex}`,
        title: tidalSectionTitle(str(moduleRecord.title) ?? str(rowRecord.title), type),
        variant: "cards",
        items,
        ...(more ? { more } : {}),
      });
    });
  });
  return out;
};

const normalizeQQMusic = (groups: QMToplistGroup[]): HomeSection[] =>
  groups.map((group) => ({
    key: `qm-${group.id}`,
    title: group.name,
    group: t("platformHome.ranks"),
    variant: "cards",
    items: group.items.map((item) => ({
      id: item.id,
      title: item.name,
      subtitle:
        [item.total ? `${item.total} 首` : "", item.updateTime].filter(Boolean).join(" · ") ||
        undefined,
      image: item.cover || undefined,
      kind: "rank",
    })),
  }));

const normalizeKugou = (groups: KGRankGroup[]): HomeSection[] =>
  groups.map((group) => ({
    key: `kg-${group.id}`,
    title: group.name,
    group: t("platformHome.ranks"),
    variant: "cards",
    items: group.items.map((item) => ({
      id: item.id,
      title: item.name,
      subtitle: item.updateFrequency || undefined,
      image: item.cover || undefined,
      kind: "rank",
    })),
  }));

const groupsToGenres = (groups: Array<{ id: string; name: string }>): GenreItem[] =>
  groups
    .filter((group) => group.id && group.name)
    .map((group) => ({ id: group.id, name: group.name }));

const SHELF_LIMIT = 12;

const qmHotPlaylistSection = (playlists: QMHotPlaylist[]): HomeSection => ({
  key: "qm-hot-playlists",
  title: t("platformHome.hotPlaylists"),
  variant: "cards",
  items: playlists.slice(0, SHELF_LIMIT).map((item) => ({
    id: item.id,
    title: item.name,
    subtitle:
      item.creator || (item.playCount ? formatCompact(item.playCount, locale.value) : undefined),
    image: item.cover || undefined,
    kind: "playlist",
  })),
});

const kgHotPlaylistSection = (playlists: KGHotPlaylist[]): HomeSection => ({
  key: "kg-hot-playlists",
  title: t("platformHome.hotPlaylists"),
  variant: "cards",
  items: playlists.slice(0, SHELF_LIMIT).map((item) => ({
    id: item.id,
    title: item.name,
    subtitle:
      item.trackCount > 0
        ? `${item.trackCount} 首`
        : item.playCount
          ? formatCompact(item.playCount, locale.value)
          : undefined,
    image: item.cover || undefined,
    kind: "playlist",
  })),
});

const withShelf = (section: HomeSection): HomeSection => {
  const tabs = SHELF_TABS[section.key];
  if (!tabs) return section;
  const activeTab = shelfTab(section.key);
  return {
    ...section,
    tabs,
    activeTab,
    more: { platform: platform.value, section: section.key, tab: activeTab },
  };
};

const newSongSection = (key: string, title: string, tracks: Track[]): HomeSection =>
  withShelf({
    key,
    title,
    variant: "cards",
    items: tracks.slice(0, SHELF_LIMIT).map(trackToAlbumItem),
  });

const qmNewAlbumSection = (albums: QMNewAlbum[]): HomeSection =>
  withShelf({
    key: "qm-new-albums",
    title: t("platformHome.newAlbums"),
    variant: "cards",
    items: albums.slice(0, SHELF_LIMIT).map(qmNewAlbumToItem),
  });

const kgHotArtistSection = (artists: KGHotArtist[]): HomeSection =>
  withShelf({
    key: "kg-hot-artists",
    title: t("platformHome.hotArtists"),
    variant: "cards",
    items: artists.slice(0, SHELF_LIMIT).map((artist) => ({
      ...kgHotArtistToItem(artist),
      subtitle: artist.fansCount
        ? t("platformHome.fansCount", { count: formatCompact(artist.fansCount, locale.value) })
        : undefined,
    })),
  });

const ncmNewAlbumSection = (albums: CoverItem[]): HomeSection =>
  withShelf({
    key: "ncm-new-albums",
    title: t("platformHome.ncmNewAlbums"),
    variant: "cards",
    items: albums.slice(0, SHELF_LIMIT).map((album) => coverToNeteaseItem(album, "album")),
  });

const ncmHotArtistSection = (artists: CoverItem[]): HomeSection =>
  withShelf({
    key: "ncm-hot-artists",
    title: t("platformHome.hotArtists"),
    variant: "cards",
    items: artists.slice(0, SHELF_LIMIT).map((artist) => coverToNeteaseItem(artist, "artist")),
  });

const ncmRecommendPlaylistSection = (playlists: CoverItem[]): HomeSection => ({
  key: "ncm-recommend-playlists",
  title: t("platformHome.ncmRecommendPlaylists"),
  variant: "cards",
  items: playlists.slice(0, SHELF_LIMIT).map((item) => coverToNeteaseItem(item, "playlist")),
});

const SHELF_LOADERS: Record<string, (tab: string) => Promise<HomeSection | null>> = {
  "qm-new-songs": async (tab) => {
    const tracks = await fetchQQMusicNewSongs(30, Number(tab));
    return tracks.length
      ? newSongSection("qm-new-songs", t("platformHome.newSongs"), tracks)
      : null;
  },
  "qm-new-albums": async (tab) => {
    const albums = await fetchQQMusicNewAlbums(30, Number(tab));
    return albums.length ? qmNewAlbumSection(albums) : null;
  },
  "kg-new-songs": async (tab) => {
    const tracks = await fetchKugouNewSongs(30, Number(tab));
    return tracks.length
      ? newSongSection("kg-new-songs", t("platformHome.newSongs"), tracks)
      : null;
  },
  "kg-hot-artists": async (tab) => {
    const artists = await fetchKugouHotArtists(30, Number(tab));
    return artists.length ? kgHotArtistSection(artists) : null;
  },
  "ncm-new-albums": async (tab) => {
    const albums = await fetchNeteaseNewAlbums(30, tab);
    return albums.length ? ncmNewAlbumSection(albums) : null;
  },
  "ncm-hot-artists": async (tab) => {
    const artists = await fetchNeteaseHotArtists(30, Number(tab));
    return artists.length ? ncmHotArtistSection(artists) : null;
  },
};

const loadShelf = (key: string): Promise<HomeSection | null> =>
  SHELF_LOADERS[key](shelfTab(key)).catch(() => null);

const presentShelves = (shelves: Array<HomeSection | null>): HomeSection[] =>
  shelves.filter((shelf): shelf is HomeSection => shelf !== null);

interface NcmRankGroup {
  id: string;
  name: string;
  items: NcmToplistEntry[];
}

const ncmRankGroups = (toplist: NcmToplist): NcmRankGroup[] => [
  { id: "ncm-special", name: t("platformHome.ncmSpecialRanks"), items: toplist.special },
  { id: "ncm-global", name: t("platformHome.ncmGlobalRanks"), items: toplist.global },
];

const normalizeNeteaseRanks = (groups: NcmRankGroup[]): HomeSection[] =>
  groups
    .filter((group) => group.items.length > 0)
    .map((group) => ({
      key: group.id,
      title: group.name,
      group: t("platformHome.ranks"),
      variant: "cards",
      items: group.items.map(ncmToplistToItem),
    }));

const normalizeGenres = (p: Platform, data: unknown): GenreItem[] => {
  if (p === "qobuz") {
    const items = asArray(asRecord(asRecord(data).genres).items);
    return items
      .map((g) => {
        const record = asRecord(g);
        const id = str(record.id);
        const name = str(record.name);
        return id && name ? { id, name } : null;
      })
      .filter((x): x is GenreItem => x !== null);
  }
  return asArray(data)
    .map((g) => {
      const record = asRecord(g);
      const id = str(record.id);
      const name = str(record.name);
      return id && name ? { id, name } : null;
    })
    .filter((x): x is GenreItem => x !== null);
};


const openItem = (item: HomeItem): void => openPlatformHomeItem(item, platform.value);

const openSection = (section: HomeSection): void => {
  const more = section.more;
  if (!more) return;
  void router.push({
    name: "platform-section",
    params: { platform: more.platform, section: more.section },
    query: {
      title: section.title,
      ...(more.genre ? { genre: more.genre } : {}),
      ...(more.path ? { path: more.path } : {}),
      ...(more.moduleType ? { type: more.moduleType } : {}),
      ...(more.tab ? { tab: more.tab } : {}),
    },
  });
};


let loadSeq = 0;
let homeReady = false;
let unmounted = false;

onBeforeUnmount(() => {
  unmounted = true;
  homeReady = false;
  loadSeq++;
});

const load = async (): Promise<void> => {
  const seq = ++loadSeq;
  const targetPlatform = platform.value;
  if (!currentAuthed.value) {
    sections.value = [];
    genres.value = [];
    error.value = "";
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = "";
  try {
    const genreParam = activeGenre.value || undefined;
    let nextSections: HomeSection[];
    let nextGenres: GenreItem[];
    if (targetPlatform === "qobuz") {
      const [home, genreData] = await Promise.all([
        qobuzApi.discoverIndex(genreParam ? { genre_id: genreParam } : undefined),
        qobuzApi.genreList().catch(() => null),
      ]);
      nextSections = normalizeQobuz(home);
      nextGenres = genreData ? normalizeGenres("qobuz", genreData) : [];
    } else if (targetPlatform === "tidal") {
      const [home, genreData] = await Promise.all([
        tidalApi.pagesHome(),
        tidalApi.genres().catch(() => []),
      ]);
      nextSections = normalizeTidal(home);
      nextGenres = normalizeGenres("tidal", genreData);
    } else if (targetPlatform === "qqmusic") {
      const [groups, hotPlaylists, newSongs, newAlbums] = await Promise.all([
        fetchQQMusicToplist(),
        fetchQQMusicHotPlaylists(30).catch(() => [] as QMHotPlaylist[]),
        loadShelf("qm-new-songs"),
        loadShelf("qm-new-albums"),
      ]);
      nextSections = [
        ...presentShelves([newSongs, newAlbums]),
        ...(hotPlaylists.length ? [qmHotPlaylistSection(hotPlaylists)] : []),
        ...normalizeQQMusic(groups),
      ];
      nextGenres = groupsToGenres(groups);
    } else if (targetPlatform === "kugou") {
      const [groups, hotPlaylists, newSongs, hotArtists] = await Promise.all([
        fetchKugouRankList(),
        fetchKugouHotPlaylists(1, 30).catch(() => [] as KGHotPlaylist[]),
        loadShelf("kg-new-songs"),
        loadShelf("kg-hot-artists"),
      ]);
      nextSections = [
        ...presentShelves([newSongs, hotArtists]),
        ...(hotPlaylists.length ? [kgHotPlaylistSection(hotPlaylists)] : []),
        ...normalizeKugou(groups),
      ];
      nextGenres = groupsToGenres(groups);
    } else {
      const [recommendPlaylists, newAlbums, hotArtists, toplist] = await Promise.all([
        fetchRecommendPlaylists(true).catch(() => [] as CoverItem[]),
        loadShelf("ncm-new-albums"),
        loadShelf("ncm-hot-artists"),
        fetchNeteaseToplist().catch(() => null),
      ]);
      const rankGroups = toplist ? ncmRankGroups(toplist) : [];
      nextSections = [
        ...(recommendPlaylists.length ? [ncmRecommendPlaylistSection(recommendPlaylists)] : []),
        ...presentShelves([newAlbums, hotArtists]),
        ...normalizeNeteaseRanks(rankGroups),
      ];
      nextGenres = groupsToGenres(rankGroups);
    }
    if (seq !== loadSeq || platform.value !== targetPlatform) return;
    sections.value = nextSections;
    genres.value = nextGenres;
    if (!nextSections.length) error.value = t("platformHome.empty");
  } catch (err) {
    if (seq !== loadSeq || platform.value !== targetPlatform) return;
    sections.value = [];
    genres.value = [];
    error.value = err instanceof Error ? err.message : t("platformHome.loadFailed");
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
};

const switchPlatform = async (next: Platform): Promise<void> => {
  platform.value = next;
  activeGenre.value = "";
  shelfLoading.value = {};
  sections.value = [];
  genres.value = [];
  await load();
};

const onLoginDialogClose = async (open: boolean): Promise<void> => {
  if (open) return;
  await providerSessions.refresh().catch(() => {});
  if (unmounted) return;
  if (providerSessions.sessions[platform.value]?.authenticated) await load();
};

const selectGenre = async (id: string): Promise<void> => {
  activeGenre.value = activeGenre.value === id ? "" : id;
  if (!isRankGroupPlatform.value) await load();
};

const shelfTab = (key: string): string => activeTabs.value[key] ?? shelfDefaultTab(key) ?? "";

const selectShelfTab = async (section: HomeSection, value: string): Promise<void> => {
  const targetPlatform = platform.value;
  activeTabs.value = { ...activeTabs.value, [section.key]: value };
  shelfLoading.value = { ...shelfLoading.value, [section.key]: true };
  try {
    const next = await loadShelf(section.key);
    if (platform.value !== targetPlatform || shelfTab(section.key) !== value) return;
    const index = sections.value.findIndex((item) => item.key === section.key);
    if (index < 0) return;
    sections.value.splice(index, 1, next ?? withShelf({ ...sections.value[index], items: [] }));
  } finally {
    if (platform.value === targetPlatform && shelfTab(section.key) === value) {
      shelfLoading.value = { ...shelfLoading.value, [section.key]: false };
    }
  }
};

watch(
  () => loggedInPlatforms.value.join(","),
  (joined) => {
    const list = joined ? (joined.split(",") as Platform[]) : [];
    if (list.length && !list.includes(platform.value)) {
      if (homeReady) void switchPlatform(list[0]);
      else platform.value = list[0];
    } else if (!list.length && homeReady) {
      loadSeq++;
      loading.value = false;
      sections.value = [];
      genres.value = [];
      error.value = "";
    }
  },
  { immediate: true },
);

onMounted(async () => {
  await providerSessions.refresh().catch(() => {});
  await nextTick();
  if (unmounted) return;
  homeReady = true;
  await load();
});
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto flex max-w-[1400px] flex-col gap-5 px-4 pb-10 pt-4 sm:px-6 sm:pt-6">

      <div v-if="!loggedInPlatforms.length" class="py-16 text-center">
        <IconLucideMusic class="mx-auto size-10 text-on-surface-variant/40" />
        <p class="mt-3 text-sm text-on-surface-variant">{{ t("platformHome.noPlatform") }}</p>
        <SButton class="mt-3" variant="filled" size="small" @click="openLogin">
          {{ t("platformHome.signIn") }}
        </SButton>
      </div>

      <template v-else>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <button
              v-for="tab in platformTabs"
              :key="tab.key"
              type="button"
              class="rounded-full px-4 py-1.5 text-sm font-medium transition-colors"
              :class="
                platform === tab.key
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-variant/15 text-on-surface-variant hover:bg-surface-variant/25'
              "
              @click="switchPlatform(tab.key)"
            >
              {{ tab.label }}
            </button>
          </div>
          <SButton variant="secondary" size="small" :loading="loading" @click="load">
            <IconLucideRefreshCw class="size-3.5" />
          </SButton>
        </div>






        <div v-if="showGenreRow" class="flex flex-wrap gap-1.5">
          <button
            v-for="genre in genres"
            :key="genre.id"
            type="button"
            class="rounded-md px-2.5 py-1 text-xs transition-colors"
            :class="
              activeGenre === genre.id
                ? 'bg-primary/15 text-primary'
                : 'text-on-surface-variant hover:bg-surface-variant/15'
            "
            @click="selectGenre(genre.id)"
          >
            {{ genre.name }}
          </button>
        </div>


        <div
          v-if="platform === 'netease' && currentAuthed && !error"
          class="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          <SCard
            v-for="action in neteaseQuickActions"
            :key="action.key"
            radius="xl"
            hoverable
            class="flex items-center gap-3"
            @click="action.run()"
          >
            <div
              class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
            >
              <component :is="action.icon" class="size-5" />
            </div>
            <div class="min-w-0">
              <div class="truncate text-sm font-medium text-on-surface">{{ action.title }}</div>
              <div class="truncate text-xs text-on-surface-variant/50">{{ action.desc }}</div>
            </div>
          </SCard>
        </div>

        <div
          v-if="loading && !sections.length"
          class="py-16 text-center text-sm text-on-surface-variant"
        >
          {{ t("common.loading") }}
        </div>



        <div v-else-if="error" class="py-16 text-center text-sm text-on-surface-variant">
          <template v-if="errorNeedsLogin">
            <p>{{ t("platformHome.authRequired", { platform: PLATFORM_LABELS[platform] }) }}</p>
            <SButton class="mt-3" variant="filled" size="small" @click="openLogin">
              {{ t("platformHome.signIn") }}
            </SButton>
            <p class="mt-3 text-xs text-on-surface-variant/60">{{ error }}</p>
          </template>
          <template v-else>{{ error }}</template>
        </div>


        <template v-for="(section, index) in visibleSections" :key="section.key">





          <div v-if="isGroupStart(index)" class="mt-1 flex flex-col gap-2">
            <h3 class="text-lg font-semibold text-on-surface">{{ section.group }}</h3>
            <div v-if="rankGroupTabs.length" class="flex flex-wrap gap-1.5">
              <button
                v-for="tab in rankGroupTabs"
                :key="tab.id"
                type="button"
                class="rounded-md px-2.5 py-1 text-xs transition-colors"
                :class="
                  activeGenre === tab.id
                    ? 'bg-primary/15 text-primary'
                    : 'text-on-surface-variant hover:bg-surface-variant/15'
                "
                @click="selectGenre(tab.id)"
              >
                {{ tab.name }}
              </button>
            </div>
          </div>
          <section class="flex flex-col gap-2.5">

            <div class="flex items-center justify-between gap-3">
              <h2 class="text-base font-semibold text-on-surface">{{ section.title }}</h2>
              <button
                v-if="section.more"
                type="button"
                class="flex shrink-0 items-center gap-0.5 text-xs text-on-surface-variant transition-colors hover:text-primary"
                @click="openSection(section)"
              >
                {{ t("platformHome.viewAll") }}
                <IconLucideChevronRight class="size-3.5" />
              </button>
            </div>


            <div v-if="section.tabs?.length" class="flex flex-wrap gap-1.5">
              <button
                v-for="tab in section.tabs"
                :key="tab.value"
                type="button"
                class="rounded-md px-2.5 py-1 text-xs transition-colors"
                :class="
                  section.activeTab === tab.value
                    ? 'bg-primary/15 text-primary'
                    : 'text-on-surface-variant hover:bg-surface-variant/15'
                "
                @click="selectShelfTab(section, tab.value)"
              >
                {{ t(tab.labelKey) }}
              </button>
            </div>


            <div v-if="section.variant === 'tags'" class="flex flex-wrap gap-1.5">
              <span
                v-for="item in section.items"
                :key="`${section.key}-${item.id}`"
                class="rounded-md bg-surface-variant/15 px-2.5 py-1 text-xs text-on-surface-variant"
              >
                {{ item.title }}
              </span>
            </div>


            <div
              v-else
              class="grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
              :class="{ 'opacity-50': shelfLoading[section.key] }"
            >
              <button
                v-for="item in section.items"
                :key="`${section.key}-${item.id}`"
                type="button"
                class="group min-w-0 text-left"
                :title="item.title"
                @click="openItem(item)"
              >
                <div
                  class="relative aspect-square w-full overflow-hidden rounded-lg bg-surface-variant/10 transition-transform duration-200 group-hover:scale-[1.03]"
                >
                  <SImg v-if="item.image" :src="item.image" :alt="item.title" class="size-full" />
                  <div v-else class="flex size-full items-center justify-center">
                    <IconLucideDisc3 class="size-7 text-on-surface-variant/30" />
                  </div>

                  <span
                    v-if="item.badge"
                    class="absolute top-1.5 left-1.5 rounded border border-solid border-amber-500/40 bg-black/45 px-1 text-[10px] leading-[16px] font-bold text-amber-500 backdrop-blur-sm"
                  >
                    {{ item.badge }}
                  </span>
                </div>
                <p
                  class="mt-1.5 truncate text-xs font-medium text-on-surface group-hover:text-primary"
                >
                  {{ item.title }}
                </p>
                <p
                  v-if="item.subtitle"
                  class="truncate text-[11px] text-on-surface-variant/60"
                  :title="item.subtitle"
                >
                  {{ item.subtitle }}
                </p>
              </button>
            </div>
          </section>
        </template>
      </template>
    </div>


    <StreamingLoginDialog
      v-model:open="loginDialogOpen"
      :tab="platform"
      @update:open="onLoginDialogClose"
    />
  </div>
</template>
