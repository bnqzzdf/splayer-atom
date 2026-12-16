<script setup lang="ts">
import type {
  AlbumClassicalDetail,
  AlbumMaterialItem,
  AlbumWorkGroup,
  PlaylistWorkGroup,
} from "@shared/types/library";
import type {
  Artist,
  AudioQuality,
  PlaybackContext,
  Track,
  TrackSource,
} from "@shared/types/player";
import type { Collection, CollectionType } from "@/types/collection";
import { createControlAction, type ControlAction } from "@/actions/model";
import { controlActionsToMenuItems } from "@/actions/menu";
import { folderBrowserClient } from "@/core/folderBrowserClient";
import { useLibraryStore } from "@/stores/library";
import { usePlaylistStore } from "@/stores/playlist";
import { loadCollection as loadCollectionService } from "@/services/collection";
import { getCollectionShareUrl } from "@/utils/format/shareUrl";
import { htmlToText } from "@/utils/format/html";
import { canNavigateToResource, navigateToArtist } from "@/utils/navigate";
import { createReusableTemplate } from "@vueuse/core";
import { useCopyText } from "@/composables/useCopyText";
import { useCollectionSubscribe } from "@/composables/collection/useCollectionSubscribe";
import { usePlaylistManage } from "@/composables/collection/usePlaylistManage";
import { buildDownloadQualityItems, useDownload } from "@/composables/useDownload";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { toast } from "@/composables/useToast";
import { useSettingsStore } from "@/stores/settings";
import { getQualityLabel, type QualityLevel } from "@/utils/quality";
import SongList from "@/components/list/SongList.vue";
import MaterialViewerDialog from "@/components/library/MaterialViewerDialog.vue";
import ClassicalMetadataEditorDialog from "@/components/modals/ClassicalMetadataEditorDialog.vue";
import { formatTime } from "@/utils/time";
import * as player from "@/core/player";
import IconLucideBookOpen from "~icons/lucide/book-open";
import IconLucideChevronLeft from "~icons/lucide/chevron-left";
import IconLucideChevronRight from "~icons/lucide/chevron-right";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideLayers from "~icons/lucide/layers";
import IconLucideList from "~icons/lucide/list";
import IconLucidePackage from "~icons/lucide/package";
import IconLucidePencil from "~icons/lucide/pencil";
import IconLucideSparkles from "~icons/lucide/sparkles";
import IconLucideTrash2 from "~icons/lucide/trash-2";
import IconLucideListChecks from "~icons/lucide/list-checks";
import IconCopy from "~icons/lucide/copy";
import IconLucideDownload from "~icons/lucide/download";
import IconLucideFolderOpen from "~icons/lucide/folder-open";
import IconLucideListEnd from "~icons/lucide/list-end";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { copy } = useCopyText();
const { enqueueMany: enqueueDownloads } = useDownload();
const settings = useSettingsStore();
const libraryStore = useLibraryStore();
const playlistStore = usePlaylistStore();
const { isMobile } = useResponsiveLayout();
const [DefineBoxSetBadge, BoxSetBadge] = createReusableTemplate({ inheritAttrs: false });
const [DefineArtistsRow, ArtistsRow] = createReusableTemplate<{ compact?: boolean }>({
  inheritAttrs: false,
});
const [DefineFactsRow, FactsRow] = createReusableTemplate<{ compact?: boolean }>({
  inheritAttrs: false,
});
const [DefineDiscSelector, DiscSelector] = createReusableTemplate({ inheritAttrs: false });
const [DefineTrackControls, TrackControls] = createReusableTemplate({ inheritAttrs: false });

const source = route.params.source as TrackSource;
const type = route.params.type as CollectionType;
const id = route.params.id as string;
const decodedId = decodeURIComponent(id);

const collection = shallowRef<Collection | null>(null);
const classicalDetail = shallowRef<AlbumClassicalDetail | null>(null);
const playlistWorkGroups = shallowRef<PlaylistWorkGroup[]>([]);
const loading = ref(false);
const error = ref("");
let loadAbort: AbortController | null = null;

const collapsed = ref(false);
const descriptionOpen = ref(false);
const folderChoiceOpen = ref(false);
const folderOpening = ref(false);
const folderChoices = shallowRef<string[]>([]);
const selectedDisc = ref("all");
const groupByWorkEnabled = ref(true);
const discDrawerOpen = ref(false);
const discSearchQuery = ref("");
const materialViewerOpen = ref(false);
const performersPopoverOpen = ref(false);
const classicalEditorOpen = ref(false);
const classicalEditorTab = ref<"edit" | "musicbrainz">("edit");
const albumFavoriteBusy = ref(false);
const reorderingPlaylist = ref(false);

const descriptionText = computed(() => htmlToText(collection.value?.description));

const handleListScroll = (event: Event) => {
  if (isMobile.value) return;
  const scrollTop = (event.target as HTMLElement).scrollTop;
  if (!collapsed.value && scrollTop > 10) {
    collapsed.value = true;
  } else if (collapsed.value && scrollTop === 0) {
    collapsed.value = false;
  }
};

const loadCollection = async (): Promise<void> => {
  collapsed.value = false;
  loadAbort?.abort();
  const myAbort = new AbortController();
  loadAbort = myAbort;
  loading.value = true;
  error.value = "";
  classicalDetail.value = null;
  playlistWorkGroups.value = [];

  try {
    const fallbackName = typeof route.query.name === "string" ? route.query.name : undefined;
    const classicalPromise =
      source === "local" && type === "album"
        ? libraryStore.getAlbumClassical(decodedId, fallbackName)
        : null;
    const playlistDetailPromise =
      source === "local" && type === "playlist" ? playlistStore.getDetail(decodedId) : null;
    await loadCollectionService(source, type, id, {
      fallbackName,
      signal: myAbort.signal,
      onUpdate: (next) => {
        if (myAbort.signal.aborted) return;
        collection.value = next;
      },
    });
    if (classicalPromise) {
      const classicalRes = await classicalPromise;
      if (!myAbort.signal.aborted && classicalRes.success && classicalRes.data) {
        classicalDetail.value = classicalRes.data;
        groupByWorkEnabled.value = classicalRes.data.hasClassicalGrouping;
      }
    }
    if (playlistDetailPromise) {
      const detail = await playlistDetailPromise;
      if (!myAbort.signal.aborted && detail) {
        playlistWorkGroups.value = detail.workGroups ?? [];
        groupByWorkEnabled.value = playlistAlbumWorkGroups.value.length > 0;
      }
    }
  } catch (err) {
    if (myAbort.signal.aborted) return;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (!myAbort.signal.aborted) loading.value = false;
  }
};

const handleTracksRemoved = (removedIds: string[]): void => {
  if (!collection.value || removedIds.length === 0) return;
  const removed = new Set(removedIds);
  const tracks = collection.value.tracks.filter((track) => !removed.has(track.id));
  collection.value = {
    ...collection.value,
    tracks,
    trackCount: tracks.length,
  };
};

const typeLabel = computed(() => {
  const map: Record<CollectionType, string> = {
    album: t("collection.album"),
    playlist: t("collection.playlist"),
    radio: t("collection.radio"),
    cloud: t("cloud.title"),
    rank: t("collection.rank"),
  };
  return map[type] ?? "";
});

const totalDuration = computed(() => {
  if (!collection.value) return "";
  const total = collection.value.tracks.reduce((sum, t) => sum + t.duration, 0);
  return total > 0 ? formatTime(total) : "";
});

const artistText = computed(() => {
  if (!collection.value?.artists?.length) return "";
  return collection.value.artists.map((a) => a.name).join(" / ");
});

const creatorText = computed(() => {
  return artistText.value || collection.value?.creator || "";
});

const HEADER_ARTIST_LIMIT = 2;
const LARGE_BOX_DISC_THRESHOLD = 8;

const allArtists = computed<Artist[]>(() => collection.value?.artists ?? []);
const visibleArtistsFor = (compact = false): Artist[] =>
  allArtists.value.slice(0, compact ? 1 : HEADER_ARTIST_LIMIT);
const hiddenArtistCountFor = (compact = false): number =>
  Math.max(0, allArtists.value.length - (compact ? 1 : HEADER_ARTIST_LIMIT));

const albumYear = computed(() => {
  if (type !== "album" || !collection.value) return "";
  if (classicalDetail.value?.yearRange) return classicalDetail.value.yearRange;
  const years = new Set(
    collection.value.tracks
      .map((track) => track.album?.year)
      .filter(
        (year): year is number => typeof year === "number" && Number.isInteger(year) && year > 0,
      ),
  );
  if (years.size === 0) return "";
  if (years.size === 1) return String([...years][0]);
  const sorted = [...years].sort((a, b) => a - b);
  return `${sorted[0]}–${sorted[sorted.length - 1]}`;
});

const trackDiscNumber = (track: Track): number =>
  Number.isInteger(track.disc) && (track.disc ?? 0) > 0 ? track.disc! : 1;

interface DiscNavItem {
  disc: number;
  count: number;
  durationMs: number;
  subtitle?: string;
  composers: string[];
  works: string[];
}

const discItems = computed<DiscNavItem[]>(() => {
  if (type !== "album" || !collection.value?.tracks.length) return [];
  const counts = new Map<number, { count: number; durationMs: number; subtitle?: string }>();
  for (const track of collection.value.tracks) {
    const disc = trackDiscNumber(track);
    const current = counts.get(disc) ?? {
      count: 0,
      durationMs: 0,
      subtitle: classicalDetail.value?.discSubtitles?.[disc] || track.discSubtitle,
    };
    current.count += 1;
    current.durationMs += Math.max(0, track.duration || 0);
    if (!current.subtitle && track.discSubtitle) current.subtitle = track.discSubtitle;
    counts.set(disc, current);
  }
  if (classicalDetail.value?.discs.length) {
    for (const info of classicalDetail.value.discs) {
      const existing = counts.get(info.disc);
      if (existing) {
        if (!existing.subtitle && info.subtitle) existing.subtitle = info.subtitle;
        if (existing.durationMs === 0 && info.durationMs > 0) existing.durationMs = info.durationMs;
      }
    }
  }
  if (counts.size <= 1) return [];
  const worksByDisc = new Map<number, { composers: Set<string>; works: string[] }>();
  for (const work of classicalDetail.value?.works ?? []) {
    const entry = worksByDisc.get(work.disc) ?? { composers: new Set<string>(), works: [] };
    if (work.composer) entry.composers.add(work.composer);
    entry.works.push(work.title);
    worksByDisc.set(work.disc, entry);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([disc, info]) => {
      const workMeta = worksByDisc.get(disc);
      return {
        disc,
        count: info.count,
        durationMs: info.durationMs,
        subtitle: info.subtitle,
        composers: workMeta ? [...workMeta.composers] : [],
        works: workMeta ? workMeta.works : [],
      };
    });
});

const discCount = computed(() => {
  if (type !== "album" || !collection.value?.tracks.length) return 0;
  return discItems.value.length || new Set(collection.value.tracks.map(trackDiscNumber)).size;
});

const discOptions = discItems;

const isLargeBoxSet = computed(() => discItems.value.length > LARGE_BOX_DISC_THRESHOLD);

const selectedDiscItem = computed<DiscNavItem | null>(() => {
  if (selectedDisc.value === "all") return null;
  const num = Number(selectedDisc.value);
  return discItems.value.find((item) => item.disc === num) ?? null;
});

const selectedDiscPosition = computed(() => {
  if (!selectedDiscItem.value) return -1;
  return discItems.value.findIndex((item) => item.disc === selectedDiscItem.value!.disc);
});

const filteredDiscItems = computed(() => {
  const query = discSearchQuery.value.trim().toLowerCase();
  if (!query) return discItems.value;
  return discItems.value.filter((item) => {
    const haystack = [
      String(item.disc),
      `disc ${item.disc}`,
      `cd ${item.disc}`,
      `碟 ${item.disc}`,
      item.subtitle ?? "",
      ...item.composers,
      ...item.works,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
});

const stepSelectedDisc = (delta: number): void => {
  if (discItems.value.length === 0) return;
  const currentIdx = selectedDiscPosition.value;
  if (currentIdx < 0) {
    selectedDisc.value = String(discItems.value[0]!.disc);
    return;
  }
  const nextIdx = currentIdx + delta;
  if (nextIdx >= 0 && nextIdx < discItems.value.length) {
    selectedDisc.value = String(discItems.value[nextIdx]!.disc);
  }
};

const pickDiscFromDrawer = (value: string): void => {
  selectedDisc.value = value;
  discDrawerOpen.value = false;
};

const visibleTracks = computed(() => {
  const tracks = collection.value?.tracks ?? [];
  if (selectedDisc.value === "all") return tracks;
  const disc = Number(selectedDisc.value);
  return tracks.filter((track) => trackDiscNumber(track) === disc);
});

const playlistAlbumWorkGroups = computed<AlbumWorkGroup[]>(() => {
  if (source !== "local" || type !== "playlist") return [];
  return playlistWorkGroups.value
    .filter((group) => group.trackIds.length > 1 || !!group.workId || !!group.groupId)
    .map((group) => ({
      id: group.id,
      workId: group.workId ?? group.id,
      composer: group.composer,
      title: group.title,
      disc: 1,
      trackIds: group.trackIds,
      durationMs: group.durationMs,
      source: "tag",
    }));
});

const hasClassicalGrouping = computed(
  () =>
    (type === "album" && !!classicalDetail.value?.hasClassicalGrouping) ||
    (source === "local" && type === "playlist" && playlistAlbumWorkGroups.value.length > 0),
);

const groupByWorkActive = computed(
  () => hasClassicalGrouping.value && groupByWorkEnabled.value,
);

const visibleWorkGroups = computed<AlbumWorkGroup[]>(() => {
  if (source === "local" && type === "playlist") {
    return groupByWorkActive.value ? playlistAlbumWorkGroups.value : [];
  }
  const works = classicalDetail.value?.works ?? [];
  if (!groupByWorkActive.value || works.length === 0) return [];
  if (selectedDisc.value === "all") return works;
  const disc = Number(selectedDisc.value);
  return works.filter((work) => work.disc === disc);
});

const isLocalAlbum = computed(() => source === "local" && type === "album");
const isLocalPlaylist = computed(() => source === "local" && type === "playlist");
const isLocalAlbumFavorite = computed(
  () => isLocalAlbum.value && libraryStore.isFavorite("album", decodedId),
);

const toggleLocalAlbumFavorite = async (): Promise<void> => {
  if (!isLocalAlbum.value || albumFavoriteBusy.value) return;
  albumFavoriteBusy.value = true;
  try {
    const liked = await libraryStore.toggleFavorite("album", decodedId);
    toast.success(t(liked ? "classical.favorites.added" : "classical.favorites.removed"));
  } catch (err) {
    toast.error(err instanceof Error && err.message ? err.message : t("liked.toast.failed"));
  } finally {
    albumFavoriteBusy.value = false;
  }
};

const openClassicalEditor = (tab: "edit" | "musicbrainz"): void => {
  if (!collection.value?.tracks.length) return;
  classicalEditorTab.value = tab;
  classicalEditorOpen.value = true;
};

const openParentBoxSet = (): void => {
  const boxSetId = classicalDetail.value?.boxSetId;
  if (!boxSetId) return;
  void router.push({ name: "box-set-detail", params: { id: boxSetId } });
};

const applyReorderedPlaylistDetail = async (
  fromIndex: number,
  toIndex: number,
  count: number,
): Promise<void> => {
  if (!isLocalPlaylist.value || reorderingPlaylist.value) return;
  reorderingPlaylist.value = true;
  try {
    const updated = await playlistStore.reorderPlaylist(decodedId, fromIndex, toIndex, count);
    if (!updated) {
      toast.error(t("classical.playlist.reorderFailed"));
      return;
    }
    if (collection.value) {
      collection.value = {
        ...collection.value,
        tracks: updated.tracks,
        trackCount: updated.tracks.length,
        updateTime: updated.updateTime,
      };
    }
    playlistWorkGroups.value = updated.workGroups ?? [];
  } catch {
    toast.error(t("classical.playlist.reorderFailed"));
  } finally {
    reorderingPlaylist.value = false;
  }
};

const buildPlaylistBlocks = (): Array<{ start: number; count: number; id?: string }> => {
  const tracks = collection.value?.tracks ?? [];
  const groupsByStart = new Map<number, PlaylistWorkGroup>();
  for (const g of playlistWorkGroups.value) {
    if (g.trackIds.length > 1 || g.workId || g.groupId) {
      groupsByStart.set(g.startIndex, g);
    }
  }
  const blocks: Array<{ start: number; count: number; id?: string }> = [];
  let i = 0;
  while (i < tracks.length) {
    const g = groupsByStart.get(i);
    if (g && g.trackIds.length > 0) {
      blocks.push({ start: i, count: g.trackIds.length, id: g.id });
      i += g.trackIds.length;
    } else {
      blocks.push({ start: i, count: 1 });
      i += 1;
    }
  }
  return blocks;
};

const handleMovePlaylistWork = async (
  group: AlbumWorkGroup,
  direction: "up" | "down",
): Promise<void> => {
  const blocks = buildPlaylistBlocks();
  const blockIndex = blocks.findIndex((b) => b.id === group.id);
  if (blockIndex < 0) return;
  const block = blocks[blockIndex]!;
  if (direction === "up") {
    if (blockIndex === 0) return;
    const prev = blocks[blockIndex - 1]!;
    await applyReorderedPlaylistDetail(block.start, prev.start, block.count);
  } else {
    if (blockIndex >= blocks.length - 1) return;
    const next = blocks[blockIndex + 1]!;
    // Core 的 reorderPlaylistTracks 在 count > 1 时按移除前边界索引计算插入点，count === 1 时按移除后索引计算
    const targetIndex = block.count > 1 ? next.start + next.count : block.start + next.count;
    await applyReorderedPlaylistDetail(block.start, targetIndex, block.count);
  }
};

const handleMovePlaylistTrack = async (
  index: number,
  direction: "up" | "down",
): Promise<void> => {
  const blocks = buildPlaylistBlocks();
  const blockIndex = blocks.findIndex((b) => b.start === index && b.count === 1);
  if (blockIndex < 0) return;
  if (direction === "up") {
    if (blockIndex === 0) return;
    const prev = blocks[blockIndex - 1]!;
    await applyReorderedPlaylistDetail(index, prev.start, 1);
  } else {
    if (blockIndex >= blocks.length - 1) return;
    const next = blocks[blockIndex + 1]!;
    await applyReorderedPlaylistDetail(index, index + next.count, 1);
  }
};

const albumMaterials = computed<AlbumMaterialItem[]>(
  () => classicalDetail.value?.materials ?? [],
);

const primaryMaterialCount = computed(
  () => albumMaterials.value.filter((item) => item.tier === "primary").length,
);

const materialBadgeCount = computed(
  () => primaryMaterialCount.value || albumMaterials.value.length,
);

const formatChips = computed<string[]>(() => {
  if (type !== "album") return [];
  if (classicalDetail.value?.formats?.length) return classicalDetail.value.formats;
  return qualitySummary.value ? [qualitySummary.value] : [];
});

watch(discOptions, (options) => {
  if (
    selectedDisc.value !== "all" &&
    !options.some((option) => String(option.disc) === selectedDisc.value)
  ) {
    selectedDisc.value = "all";
  }
});

const formatSampleRate = (sampleRate: number): string => {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return "";
  if (sampleRate >= 1_000_000) {
    return `${(sampleRate / 1_000_000).toFixed(2).replace(/\.0+$/, "")} MHz`;
  }
  const khz = sampleRate / 1000;
  return `${Number.isInteger(khz) ? khz.toFixed(0) : khz.toFixed(1)} kHz`;
};

const formatAudioQuality = (quality: AudioQuality | undefined): string => {
  if (!quality) return "";
  const display = getQualityLabel(quality);
  if (display.startsWith("DSD") || ["SACD", "MQA", "HDCD", "DTS", "MIDI"].includes(display)) {
    return display;
  }
  const codec = quality.codec?.trim();
  const details = [
    quality.bitsPerSample > 0 ? `${quality.bitsPerSample} bit` : "",
    formatSampleRate(quality.sampleRate),
  ].filter(Boolean);
  return [codec && codec !== "unknown" ? codec.toUpperCase() : "", details.join(" / ")]
    .filter(Boolean)
    .join(" · ");
};

const qualitySummary = computed(() => {
  if (type !== "album" || !collection.value?.tracks.length) return "";
  const values = new Set(
    collection.value.tracks.map((track) => formatAudioQuality(track.quality)).filter(Boolean),
  );
  if (values.size === 0) return "";
  if (values.size === 1) return [...values][0] ?? "";
  return t("collection.multipleAudioFormats");
});

const sourceText = computed(() => {
  switch (source) {
    case "local":
      return t("collection.scope.local");
    case "streaming":
      return "Streaming";
    case "qobuz":
      return "Qobuz";
    case "tidal":
      return "TIDAL";
    case "qqmusic":
      return "QQ";
    case "kugou":
      return "酷狗";
    case "netease":
      return "网易";
    default:
      return String(source).toUpperCase();
  }
});

const updateTimeText = computed(() => {
  if (!collection.value?.updateTime) return "";
  return new Date(collection.value.updateTime).toLocaleDateString();
});

const primaryFacts = computed(() => {
  if (!collection.value) return [];
  const facts: string[] = [];
  if (type === "album") {
    if (albumYear.value) facts.push(albumYear.value);
    if (discCount.value > 0) facts.push(t("collection.totalDiscs", { count: discCount.value }));
  }
  facts.push(t("common.totalSongs", { count: collection.value.tracks.length }));
  if (totalDuration.value) facts.push(t("collection.totalDuration", { time: totalDuration.value }));
  if (type !== "album" && updateTimeText.value) facts.push(updateTimeText.value);
  return facts;
});

const secondaryFacts = computed(() =>
  [
    type === "album" ? classicalDetail.value?.label : "",
    type === "album" ? classicalDetail.value?.catalogNumber : "",
    sourceText.value,
  ].filter(Boolean),
);

const canOpenArtist = (artist: Artist): boolean =>
  canNavigateToResource({
    type: "artist",
    source,
    id: artist.id,
    name: artist.name,
  });

const openArtist = (artist: Artist): void => {
  navigateToArtist(artist.name, { source, artistId: artist.id });
};

const playbackContext = computed<PlaybackContext | undefined>(() => {
  const current = collection.value;
  if (!current || current.type === "cloud") return undefined;
  return {
    provider: current.source,
    originId: current.id,
    originType: current.type,
    originName: current.title,
  };
});

const handlePlayAll = () => {
  if (!collection.value?.tracks.length) return;
  player.playFrom(collection.value.tracks, 0, playbackContext.value);
};

const handleAddToQueue = (): void => {
  if (!collection.value?.tracks.length) return;
  const count = player.insertManyToQueue(collection.value.tracks, "end", playbackContext.value);
  if (count > 0) toast.success(t("collection.queueAdded", { count }));
  else toast.warning(t("collection.queueAllPresent"));
};

const handlePlayWork = async (
  group: AlbumWorkGroup,
  action: "replace" | "play-next" | "append",
): Promise<void> => {
  const tracks = collection.value?.tracks ?? [];
  if (!tracks.length) return;
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const workTracks = group.trackIds
    .map((trackId) => byId.get(trackId))
    .filter((track): track is Track => track !== undefined);
  if (!workTracks.length) return;
  await player.playWork(workTracks, {
    workId: group.workId,
    workTitle: group.title,
    startIndex: 0,
    action,
    autoPlay: action === "replace",
    context: {
      provider: source,
      originId: group.workId,
      originType: "work",
      originName: group.composer ? `${group.composer} · ${group.title}` : group.title,
    },
  });
  if (action === "play-next") toast.success(t("classical.workAddedToNext"));
  else if (action === "append") toast.success(t("classical.workAddedToQueue"));
};

const handlePlayDisc = (disc: number): void => {
  const tracks = (collection.value?.tracks ?? []).filter((track) => trackDiscNumber(track) === disc);
  if (!tracks.length) return;
  void player.playFrom(tracks, 0, playbackContext.value);
};

const folderHint = (track: Track): string => {
  const candidate = track.cuePath ?? track.path ?? track.cueAudioPath ?? track.id;
  const slash = Math.max(candidate.lastIndexOf("/"), candidate.lastIndexOf("\\"));
  return slash >= 0 ? candidate.slice(0, slash) : candidate;
};

const folderName = (path: string): string => {
  const normalized = path.replace(/[\\/]+$/, "");
  const slash = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return normalized.slice(slash + 1) || normalized || path;
};

const openFolderPath = (path: string): void => {
  folderChoiceOpen.value = false;
  void router.push({ name: "folders", query: { path } });
};

const handleOpenAlbumFolder = async (): Promise<void> => {
  const current = collection.value;
  if (!current || source !== "local" || type !== "album" || folderOpening.value) return;

  const representatives = new Map<string, Track>();
  for (const track of current.tracks) {
    const hint = folderHint(track);
    if (!representatives.has(hint)) representatives.set(hint, track);
  }
  if (representatives.size === 0) return;

  folderOpening.value = true;
  try {
    const resolved = await Promise.all(
      [...representatives.values()].map(async (track) => {
        try {
          return await folderBrowserClient.location(track);
        } catch {
          return null;
        }
      }),
    );
    const paths = [...new Set(resolved.flatMap((target) => (target?.path ? [target.path] : [])))];
    if (paths.length === 0) {
      toast.error(t("folder.openContainingFailed"));
      return;
    }
    if (paths.length === 1) {
      openFolderPath(paths[0]!);
      return;
    }
    folderChoices.value = paths;
    folderChoiceOpen.value = true;
  } finally {
    folderOpening.value = false;
  }
};

const downloadQualityItems = computed(() =>
  buildDownloadQualityItems(t("download.qualityDefault"), "download-album:"),
);

const handleDownloadAlbum = (key: string): void => {
  if (!collection.value || source === "local") return;
  const quality = key.slice("download-album:".length);
  void enqueueDownloads(collection.value.tracks, {
    quality: quality ? (quality as QualityLevel) : undefined,
  });
};

const downloadAlbumAction = computed(() =>
  createControlAction({
    id: "downloadAlbum",
    label: t("collection.downloadAlbum"),
    icon: markRaw(IconLucideDownload),
    visible: type === "album" && source !== "local" && settings.system.download.enabled,
    enabled: !!collection.value?.tracks.length,
    coreCommand: "download.start-many",
    children: downloadQualityItems.value.map((item) =>
      createControlAction({ id: item.key, label: item.label, coreCommand: "download.start-many" }),
    ),
  }),
);

const searchQuery = ref("");

const songListRef = shallowRef<InstanceType<typeof SongList> | null>(null);

const subscribe = useCollectionSubscribe(collection);

const manage = usePlaylistManage(collection, {
  onEdited: () => loadCollection(),
  onDeleted: () => {
    if (window.history.length > 1) router.back();
    else router.replace("/");
  },
});

const editLabel = computed(() => t("collection.edit", { type: typeLabel.value }));

const collectionActions = computed<ControlAction[]>(() => {
  const isOnline = source !== "local" && source !== "streaming";
  const isLocal = source === "local";
  const manageCommandPrefix = isLocal ? "playlist" : "provider.playlist";
  return [
    createControlAction({
      id: "playAll",
      label: t("common.playAll"),
      enabled: !!collection.value?.tracks.length,
      coreCommand: "player.playFrom",
    }),
    createControlAction({
      id: "addToQueue",
      label: t("collection.addToQueue"),
      icon: markRaw(IconLucideListEnd),
      enabled: !!collection.value?.tracks.length,
      coreCommand: "player.insertQueueEnd",
    }),
    createControlAction({
      id: "toggleSubscribe",
      label: t(subscribe.isSubscribed.value ? "collection.unsubscribe" : "collection.subscribe"),
      visible: subscribe.available.value,
      enabled: !subscribe.busy.value,
      coreCommand: "provider.collection.subscribe",
    }),
    createControlAction({
      id: "batchManage",
      label: t("songList.batch.manage"),
      icon: markRaw(IconLucideListChecks),
      enabled: !!collection.value?.tracks.length,
    }),
    createControlAction({
      id: "editClassicalMetadata",
      label: t("classical.editor.openAction"),
      icon: markRaw(IconLucidePencil),
      separator: true,
      visible: isLocalAlbum.value,
      enabled: !!collection.value?.tracks.length,
    }),
    createControlAction({
      id: "musicbrainzIdentify",
      label: t("classical.editor.musicbrainzAction"),
      icon: markRaw(IconLucideSparkles),
      visible: isLocalAlbum.value,
      enabled: !!collection.value?.tracks.length,
    }),
    downloadAlbumAction.value,
    createControlAction({
      id: "openContainingFolder",
      label: t("folder.openContaining"),
      icon: markRaw(IconLucideFolderOpen),
      separator: true,
      visible: source === "local" && type === "album",
      enabled: !!collection.value?.tracks.length && !folderOpening.value,
    }),
    createControlAction({
      id: "edit",
      label: editLabel.value,
      icon: markRaw(IconLucidePencil),
      separator: true,
      visible: manage.canManage.value,
      coreCommand: `${manageCommandPrefix}.update`,
    }),
    createControlAction({
      id: "delete",
      label: t("collection.delete", { type: typeLabel.value }),
      icon: markRaw(IconLucideTrash2),
      visible: manage.canManage.value,
      danger: true,
      coreCommand: `${manageCommandPrefix}.delete`,
    }),
    createControlAction({
      id: "copyTitle",
      label: t(`collection.context.${type}.copyTitle`),
      icon: markRaw(IconCopy),
      separator: true,
    }),
    createControlAction({
      id: "copyId",
      label: t(`collection.context.${type}.copyId`),
      icon: markRaw(IconCopy),
      visible: !isLocal,
    }),
    createControlAction({
      id: "copyUrl",
      label: t(`collection.context.${type}.copyUrl`),
      icon: markRaw(IconCopy),
      visible: isOnline && type !== "cloud",
    }),
  ];
});

const playAllAction = computed(() =>
  collectionActions.value.find((action) => action.id === "playAll"),
);
const addToQueueAction = computed(() =>
  collectionActions.value.find((action) => action.id === "addToQueue"),
);
const subscribeAction = computed(() =>
  collectionActions.value.find((action) => action.id === "toggleSubscribe"),
);
const batchManageAction = computed(() =>
  collectionActions.value.find((action) => action.id === "batchManage"),
);
const openFolderAction = computed(() =>
  collectionActions.value.find((action) => action.id === "openContainingFolder"),
);
const copyTitleAction = computed(() =>
  collectionActions.value.find((action) => action.id === "copyTitle"),
);

const DESKTOP_PRIMARY_ACTION_IDS = new Set([
  "playAll",
  "addToQueue",
  "toggleSubscribe",
  "downloadAlbum",
  "batchManage",
  "openContainingFolder",
  "copyTitle",
]);
const MOBILE_PRIMARY_ACTION_IDS = new Set([
  "playAll",
  "addToQueue",
  "toggleSubscribe",
  "downloadAlbum",
]);

const desktopMoreMenuItems = computed(() =>
  controlActionsToMenuItems(
    collectionActions.value.filter((action) => !DESKTOP_PRIMARY_ACTION_IDS.has(action.id)),
  ),
);
const mobileMoreMenuItems = computed(() =>
  controlActionsToMenuItems(
    collectionActions.value.filter((action) => !MOBILE_PRIMARY_ACTION_IDS.has(action.id)),
  ),
);

const handleCollectionAction = (key: string): void => {
  switch (key) {
    case "playAll":
      handlePlayAll();
      break;
    case "addToQueue":
      handleAddToQueue();
      break;
    case "toggleSubscribe":
      void subscribe.toggle();
      break;
    case "downloadAlbum":
      break;
    case "batchManage":
      songListRef.value?.enterBatch();
      break;
    case "editClassicalMetadata":
      openClassicalEditor("edit");
      break;
    case "musicbrainzIdentify":
      openClassicalEditor("musicbrainz");
      break;
    case "openContainingFolder":
      void handleOpenAlbumFolder();
      break;
    case "edit":
      manage.openEdit();
      break;
    case "delete":
      manage.openDelete();
      break;
    case "copyTitle":
      copy(collection.value?.title);
      break;
    case "copyId":
      copy(collection.value?.id);
      break;
    case "copyUrl":
      copy(getCollectionShareUrl(collection.value));
      break;
    default:
      if (key.startsWith("download-album:")) handleDownloadAlbum(key);
      break;
  }
};

watch(
  () => libraryStore.revision,
  () => {
    if (source === "local" && type === "album" && collection.value) {
      void loadCollection();
    }
  },
);

onMounted(() => {
  loadCollection();
  if (isLocalAlbum.value) void libraryStore.loadFavorites();
});

onBeforeUnmount(() => {
  loadAbort?.abort();
});
</script>

<template>
  <div class="flex flex-col h-full">
    <DefineBoxSetBadge>
      <div v-if="isLocalAlbum && classicalDetail?.boxSetId" class="inline-flex max-w-full items-center">
        <button
          type="button"
          class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-solid border-primary/30 bg-primary/10 px-2.5 sm:px-3 py-0.5 sm:py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/18"
          @click="openParentBoxSet"
        >
          <IconLucidePackage class="size-3.5 shrink-0" />
          <span class="truncate">
            {{
              t("classical.boxSets.belongsTo", {
                title: classicalDetail.boxSetTitle || classicalDetail.boxSetId,
              })
            }}
          </span>
          <span
            v-if="classicalDetail.boxSetDiscOrder"
            class="shrink-0 opacity-80"
          >
            · {{ t("classical.boxSets.discOrder", { order: classicalDetail.boxSetDiscOrder }) }}
          </span>
          <IconLucideChevronRight class="size-3.5 shrink-0" />
        </button>
      </div>
    </DefineBoxSetBadge>

    <DefineArtistsRow v-slot="{ compact }">
      <div
        v-if="type === 'album' && visibleArtistsFor(compact).length"
        class="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden text-on-surface-variant/80"
        :class="compact ? 'text-xs leading-snug' : 'text-sm sm:text-base'"
      >
        <template
          v-for="(artist, index) in visibleArtistsFor(compact)"
          :key="`${artist.id ?? ''}:${artist.name}`"
        >
          <button
            type="button"
            class="min-w-0 truncate transition-colors"
            :class="[
              compact ? 'flex-1 text-left' : 'max-w-[min(22rem,45vw)]',
              canOpenArtist(artist)
                ? 'cursor-pointer hover:text-primary focus-visible:text-primary'
                : 'cursor-default',
            ]"
            :disabled="!canOpenArtist(artist)"
            @click="openArtist(artist)"
          >
            {{ artist.name }}
          </button>
          <span
            v-if="index < visibleArtistsFor(compact).length - 1"
            class="shrink-0 text-on-surface-variant/35"
          >
            /
          </span>
        </template>
        <SPopover
          v-if="hiddenArtistCountFor(compact) > 0"
          v-model:open="performersPopoverOpen"
          trigger="click"
          side="bottom"
          align="start"
          content-class="w-72 max-h-72 overflow-y-auto p-3"
        >
          <template #trigger>
            <button
              type="button"
              class="shrink-0 inline-flex items-center rounded-full border border-solid border-on-surface/15 bg-on-surface/5 px-2 py-0.5 text-xs font-medium text-on-surface-variant transition-colors hover:border-primary/30 hover:text-primary"
            >
              {{ t("classical.morePerformers", { count: hiddenArtistCountFor(compact) }) }}
            </button>
          </template>
          <div class="mb-2 text-xs font-semibold text-on-surface-variant/70">
            {{ t("classical.allPerformers") }} ({{ allArtists.length }})
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="artist in allArtists"
              :key="`all:${artist.id ?? ''}:${artist.name}`"
              type="button"
              class="rounded-full bg-on-surface/6 px-2.5 py-1 text-xs text-on-surface transition-colors"
              :class="
                canOpenArtist(artist)
                  ? 'cursor-pointer hover:bg-primary/14 hover:text-primary'
                  : 'cursor-default opacity-70'
              "
              :disabled="!canOpenArtist(artist)"
              @click="
                performersPopoverOpen = false;
                openArtist(artist);
              "
            >
              {{ artist.name }}
            </button>
          </div>
        </SPopover>
      </div>
      <p
        v-else-if="creatorText"
        class="truncate text-on-surface-variant/80"
        :class="compact ? 'text-xs' : 'text-sm sm:text-base'"
      >
        {{ creatorText }}
      </p>
    </DefineArtistsRow>

    <DefineFactsRow>
      <div
        v-if="primaryFacts.length || formatChips.length || secondaryFacts.length"
        class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-on-surface-variant/60"
      >
        <template v-for="(fact, index) in primaryFacts" :key="`${fact}:${index}`">
          <span class="shrink-0">{{ fact }}</span>
          <span v-if="index < primaryFacts.length - 1" class="text-on-surface-variant/25">
            ·
          </span>
        </template>
        <span
          v-if="primaryFacts.length && (formatChips.length || secondaryFacts.length)"
          class="text-on-surface-variant/25"
        >
          ·
        </span>
        <STag
          v-for="fmt in formatChips"
          :key="fmt"
          type="primary"
          size="small"
          round
        >
          {{ fmt }}
        </STag>
        <template v-for="(fact, index) in secondaryFacts" :key="`${fact}:${index}`">
          <span v-if="index > 0 || formatChips.length > 0" class="text-on-surface-variant/25">
            ·
          </span>
          <span class="truncate">{{ fact }}</span>
        </template>
      </div>
    </DefineFactsRow>

    <DefineDiscSelector>
      <div
        v-if="discOptions.length > 1 && isLargeBoxSet"
        class="flex max-w-full flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          class="h-8 shrink-0 rounded-full border border-solid px-3 text-sm transition-colors"
          :class="
            selectedDisc === 'all'
              ? 'border-primary/30 bg-primary/12 text-on-surface font-medium'
              : 'border-on-surface/15 bg-on-surface/3 text-on-surface-variant hover:bg-on-surface/6'
          "
          @click="selectedDisc = 'all'"
        >
          {{ t("collection.allDiscs") }} · {{ collection?.tracks.length ?? 0 }}
        </button>
        <div
          class="inline-flex min-w-0 max-w-full items-center gap-0.5 rounded-full border border-solid border-on-surface/15 bg-on-surface/3 p-0.5"
        >
          <SButton
            v-if="selectedDiscItem"
            variant="ghost"
            circle
            size="tiny"
            :disabled="selectedDiscPosition <= 0"
            @click="stepSelectedDisc(-1)"
          >
            <template #icon><IconLucideChevronLeft class="size-3.5" /></template>
          </SButton>
          <button
            type="button"
            class="flex h-7 min-w-0 max-w-[min(360px,62vw)] items-center gap-1.5 rounded-full px-3 text-sm transition-colors hover:bg-on-surface/6"
            :class="selectedDiscItem ? 'text-on-surface font-medium' : 'text-on-surface-variant'"
            @click="discDrawerOpen = true"
          >
            <IconLucideDisc3 class="size-3.5 shrink-0 text-primary" />
            <span class="truncate">
              <template v-if="selectedDiscItem">
                {{
                  t("classical.discCountOf", {
                    current: selectedDiscItem.disc,
                    total: discOptions.length,
                  })
                }}
                <template v-if="selectedDiscItem.subtitle">
                  · {{ selectedDiscItem.subtitle }}
                </template>
              </template>
              <template v-else>
                {{ t("classical.selectDisc") }} ({{ discOptions.length }})
              </template>
            </span>
          </button>
          <SButton
            v-if="selectedDiscItem"
            variant="ghost"
            circle
            size="tiny"
            :disabled="selectedDiscPosition >= discOptions.length - 1"
            @click="stepSelectedDisc(1)"
          >
            <template #icon><IconLucideChevronRight class="size-3.5" /></template>
          </SButton>
        </div>
      </div>

      <div
        v-else-if="discOptions.length > 1"
        class="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-solid border-on-surface/15 bg-on-surface/3 p-0.5"
      >
        <button
          type="button"
          class="h-8 shrink-0 rounded-full px-3 text-sm transition-colors"
          :class="
            selectedDisc === 'all'
              ? 'bg-primary/12 text-on-surface font-medium'
              : 'text-on-surface-variant hover:bg-on-surface/6'
          "
          @click="selectedDisc = 'all'"
        >
          {{ t("collection.allDiscs") }} · {{ collection?.tracks.length ?? 0 }}
        </button>
        <button
          v-for="option in discOptions"
          :key="option.disc"
          type="button"
          class="inline-flex h-8 max-w-52 shrink-0 items-center gap-1 rounded-full px-3 text-sm transition-colors"
          :class="
            selectedDisc === String(option.disc)
              ? 'bg-primary/12 text-on-surface font-medium'
              : 'text-on-surface-variant hover:bg-on-surface/6'
          "
          :title="
            option.subtitle
              ? `${t('songList.disc', { number: option.disc })} · ${option.subtitle}`
              : t('songList.disc', { number: option.disc })
          "
          @click="selectedDisc = String(option.disc)"
        >
          <span class="shrink-0">{{ t("songList.disc", { number: option.disc }) }}</span>
          <span v-if="option.subtitle" class="min-w-0 truncate text-xs opacity-75">
            · {{ option.subtitle }}
          </span>
          <span v-else class="shrink-0 text-xs opacity-65">· {{ option.count }}</span>
        </button>
      </div>
    </DefineDiscSelector>

    <DefineTrackControls>
      <SInput
        v-model="searchQuery"
        :placeholder="t('collection.filterTracks')"
        clearable
        round
        size="small"
        class="flex-1 min-w-[130px] sm:flex-none sm:w-44 lg:w-52"
        data-search-input
      >
        <template #prefix>
          <IconLucideSearch class="size-3.5 text-on-surface-variant/45 shrink-0" />
        </template>
      </SInput>
      <div
        v-if="hasClassicalGrouping"
        data-testid="collection-view-mode"
        class="inline-flex shrink-0 items-center rounded-full border border-solid border-on-surface/15 bg-on-surface/3 p-0.5 text-xs"
      >
        <button
          type="button"
          data-testid="view-mode-work"
          class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors cursor-pointer border-none"
          :class="
            groupByWorkActive
              ? 'bg-primary/14 text-primary font-medium'
              : 'bg-transparent text-on-surface-variant hover:text-on-surface'
          "
          @click="groupByWorkEnabled = true"
        >
          <IconLucideLayers class="size-3.5 shrink-0" />
          <span>{{ t("classical.viewByWork") }}</span>
        </button>
        <button
          type="button"
          data-testid="view-mode-track"
          class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors cursor-pointer border-none"
          :class="
            !groupByWorkActive
              ? 'bg-primary/14 text-primary font-medium'
              : 'bg-transparent text-on-surface-variant hover:text-on-surface'
          "
          @click="groupByWorkEnabled = false"
        >
          <IconLucideList class="size-3.5 shrink-0" />
          <span>{{ t("classical.viewByTrack") }}</span>
        </button>
      </div>
    </DefineTrackControls>

    <div v-if="collection && (!isMobile || collection.tracks.length === 0)" class="shrink-0 px-5 pb-2">
      <div
        class="flex flex-col sm:flex-row mt-2 transition-[gap,margin] duration-300"
        :class="collapsed ? 'gap-3' : 'gap-5'"
      >

        <SImg
          :src="collection.cover"
          :alt="collection.title"
          class="rounded-xl shrink-0 transition-[width,height] duration-300"
          :class="collapsed ? 'size-16 sm:size-20' : 'size-32 sm:size-44 lg:size-48'"
        />

        <div class="flex-1 flex flex-col sm:justify-center min-w-0 py-0.5">
          <div
            class="flex flex-col transition-[gap] duration-300"
            :class="collapsed ? 'gap-0.5' : 'gap-2'"
          >
            <h1
              class="min-w-0 font-bold text-on-surface lh-snug transition-[font-size,line-height] duration-300"
              :class="collapsed ? 'text-xl truncate' : 'text-2xl lg:text-3xl line-clamp-2 break-words'"
              :title="collection.title"
            >
              {{ collection.title }}
            </h1>
            <div
              class="grid transition-[grid-template-rows,opacity] duration-300"
              :class="collapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'"
            >
              <div class="overflow-hidden flex flex-col gap-1.5">
                <BoxSetBadge />
                <ArtistsRow />
                <FactsRow />
                <SButton
                  v-if="descriptionText"
                  variant="text"
                  size="auto"
                  block
                  static
                  class="group max-w-3xl overflow-hidden text-left text-sm"
                  :aria-label="t('collection.viewIntroduction')"
                  @click="descriptionOpen = true"
                >
                  <span
                    class="line-clamp-2 min-w-0 whitespace-normal leading-5 text-on-surface-variant/65 transition-colors duration-200 group-hover:text-on-surface-variant group-focus-visible:text-on-surface-variant"
                  >
                    {{ descriptionText }}
                  </span>
                </SButton>
              </div>
            </div>
          </div>

          <div
            data-testid="collection-desktop-actions"
            class="flex flex-col items-start gap-3"
            :class="collapsed ? 'mt-2' : 'mt-3 sm:mt-4'"
          >
            <div class="flex flex-wrap items-center gap-2">
              <SButton
                type="primary"
                variant="secondary"
                round
                :disabled="!playAllAction?.enabled"
                @click="handleCollectionAction('playAll')"
              >
                <template #icon>
                  <IconLucidePlay />
                </template>
                {{ t("common.playAll") }}
              </SButton>
              <STooltip :content="t('collection.addToQueue')">
                <SButton
                  variant="secondary"
                  circle
                  data-testid="collection-queue-btn"
                  :aria-label="t('collection.addToQueue')"
                  :disabled="!addToQueueAction?.enabled"
                  @click="handleCollectionAction('addToQueue')"
                >
                  <template #icon>
                    <IconLucideListEnd />
                  </template>
                </SButton>
              </STooltip>
              <SDropdownMenu
                v-if="downloadAlbumAction.visible"
                :items="controlActionsToMenuItems(downloadAlbumAction.children ?? [])"
                align="start"
                @select="handleCollectionAction"
              >
                <template #trigger>
                  <STooltip :content="t('collection.downloadAlbum')">
                    <SButton
                      variant="secondary"
                      circle
                      :aria-label="t('collection.downloadAlbum')"
                      :disabled="!downloadAlbumAction.enabled"
                    >
                      <template #icon><IconLucideDownload /></template>
                    </SButton>
                  </STooltip>
                </template>
              </SDropdownMenu>
              <STooltip
                v-if="batchManageAction?.visible !== false"
                :content="t('songList.batch.manage')"
              >
                <SButton
                  variant="secondary"
                  circle
                  data-testid="collection-batch-btn"
                  :aria-label="t('songList.batch.manage')"
                  :disabled="!batchManageAction?.enabled"
                  @click="handleCollectionAction('batchManage')"
                >
                  <template #icon>
                    <IconLucideListChecks />
                  </template>
                </SButton>
              </STooltip>
              <STooltip
                v-if="openFolderAction?.visible"
                :content="t('folder.openContaining')"
              >
                <SButton
                  variant="secondary"
                  circle
                  data-testid="collection-folder-btn"
                  :aria-label="t('folder.openContaining')"
                  :disabled="!openFolderAction?.enabled"
                  :loading="folderOpening"
                  @click="handleCollectionAction('openContainingFolder')"
                >
                  <template #icon>
                    <IconLucideFolderOpen />
                  </template>
                </SButton>
              </STooltip>
              <STooltip
                v-if="copyTitleAction?.visible !== false"
                :content="copyTitleAction?.label ?? ''"
              >
                <SButton
                  variant="secondary"
                  circle
                  data-testid="collection-copy-title-btn"
                  :aria-label="copyTitleAction?.label ?? ''"
                  @click="handleCollectionAction('copyTitle')"
                >
                  <template #icon>
                    <IconCopy />
                  </template>
                </SButton>
              </STooltip>
              <STooltip
                v-if="subscribeAction?.visible"
                :content="
                  t(
                    subscribe.isSubscribed.value
                      ? 'collection.unsubscribe'
                      : 'collection.subscribe',
                  )
                "
              >
                <SButton
                  :type="subscribe.isSubscribed.value ? 'primary' : 'default'"
                  variant="secondary"
                  circle
                  data-testid="collection-subscribe-btn"
                  :aria-label="
                    t(
                      subscribe.isSubscribed.value
                        ? 'collection.unsubscribe'
                        : 'collection.subscribe',
                    )
                  "
                  :disabled="!subscribeAction?.enabled"
                  @click="handleCollectionAction('toggleSubscribe')"
                >
                  <template #icon>
                    <IconMaterialSymbolsFavoriteRounded v-if="subscribe.isSubscribed.value" />
                    <IconMaterialSymbolsFavoriteOutlineRounded v-else />
                  </template>
                </SButton>
              </STooltip>
              <STooltip
                v-if="isLocalAlbum"
                :content="
                  t(
                    isLocalAlbumFavorite
                      ? 'classical.favorites.unfavorite'
                      : 'classical.favorites.favorite',
                  )
                "
              >
                <SButton
                  :type="isLocalAlbumFavorite ? 'primary' : 'default'"
                  variant="secondary"
                  circle
                  data-testid="collection-favorite-btn"
                  :aria-label="
                    t(
                      isLocalAlbumFavorite
                        ? 'classical.favorites.unfavorite'
                        : 'classical.favorites.favorite',
                    )
                  "
                  :loading="albumFavoriteBusy"
                  @click="toggleLocalAlbumFavorite"
                >
                  <template #icon>
                    <IconMaterialSymbolsFavoriteRounded v-if="isLocalAlbumFavorite" />
                    <IconMaterialSymbolsFavoriteOutlineRounded v-else />
                  </template>
                </SButton>
              </STooltip>
              <STooltip
                v-if="albumMaterials.length > 0"
                :content="t('classical.bookletsAndMaterials')"
              >
                <SButton
                  variant="secondary"
                  round
                  data-testid="collection-booklet-btn"
                  :aria-label="t('classical.bookletsAndMaterials')"
                  @click="materialViewerOpen = true"
                >
                  <template #icon>
                    <IconLucideBookOpen />
                  </template>
                  <span class="text-xs font-semibold tabular-nums">{{ materialBadgeCount }}</span>
                </SButton>
              </STooltip>
              <SDropdownMenu
                v-if="desktopMoreMenuItems.length > 0"
                :items="desktopMoreMenuItems"
                align="start"
                @select="handleCollectionAction"
              >
                <template #trigger>
                  <STooltip :content="t('common.more')">
                    <SButton
                      variant="secondary"
                      circle
                      data-testid="collection-more-trigger"
                      :aria-label="t('common.more')"
                    >
                      <template #icon>
                        <IconLucideEllipsis />
                      </template>
                    </SButton>
                  </STooltip>
                </template>
              </SDropdownMenu>
            </div>
          </div>
        </div>
      </div>
    </div>
    <Transition name="fade" mode="out-in" :duration="150">
      <div
        v-if="collection && collection.tracks.length > 0"
        :key="collection.id"
        class="flex-1 min-h-0"
      >
        <SongList
          ref="songListRef"
          :items="visibleTracks"
          :search-query="searchQuery"
          :show-album="type !== 'album'"
          :show-size="source === 'local'"
          :source="source"
          :collection-type="type"
          :collection-id="id"
          :playback-context="playbackContext"
          :can-remove="manage.canManage.value"
          :group-by-disc="type === 'album' && selectedDisc === 'all'"
          :group-by-work="groupByWorkActive"
          :work-groups="visibleWorkGroups"
          :disc-subtitles="classicalDetail?.discSubtitles"
          :allow-work-reorder="isLocalPlaylist"
          :allow-track-reorder="isLocalPlaylist"
          :scrollable-header="isMobile"
          enable-sort
          :sort-scope="type === 'album' ? 'album' : 'playlist'"
          @scroll="handleListScroll"
          @change="handleTracksRemoved"
          @play-work="handlePlayWork"
          @play-disc="handlePlayDisc"
          @move-work="handleMovePlaylistWork"
          @move-track="handleMovePlaylistTrack"
          @metadata-saved="loadCollection"
        >
          <template v-if="isMobile" #scrollHeader>
            <div data-testid="collection-mobile-header" class="px-4 pt-2 pb-2">
              <div class="flex items-center gap-3.5">
                <SImg
                  :src="collection.cover"
                  :alt="collection.title"
                  class="size-24 rounded-xl shrink-0"
                />
                <div class="min-w-0 flex-1 flex flex-col justify-center gap-1">
                  <h1
                    class="min-w-0 text-base font-bold leading-snug text-on-surface line-clamp-2 break-words"
                    :title="collection.title"
                  >
                    {{ collection.title }}
                  </h1>
                  <ArtistsRow :compact="true" />
                  <div
                    v-if="primaryFacts.length"
                    class="truncate text-xs text-on-surface-variant/60"
                  >
                    {{ primaryFacts.join(" · ") }}
                  </div>
                </div>
              </div>
              <div
                v-if="formatChips.length || secondaryFacts.length || (isLocalAlbum && classicalDetail?.boxSetId)"
                data-testid="collection-mobile-meta"
                class="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-on-surface-variant/60"
              >
                <STag
                  v-for="fmt in formatChips"
                  :key="fmt"
                  type="primary"
                  size="small"
                  round
                >
                  {{ fmt }}
                </STag>
                <template v-for="(fact, index) in secondaryFacts" :key="`${fact}:${index}`">
                  <span class="truncate">{{ fact }}</span>
                </template>
                <BoxSetBadge />
              </div>
              <SButton
                v-if="descriptionText"
                variant="text"
                size="auto"
                block
                static
                class="mt-1.5 overflow-hidden text-left text-xs"
                :aria-label="t('collection.viewIntroduction')"
                @click="descriptionOpen = true"
              >
                <span class="line-clamp-2 min-w-0 whitespace-normal leading-4 text-on-surface-variant/65">
                  {{ descriptionText }}
                </span>
              </SButton>
              <div class="mt-3 flex items-center gap-2">
                <SButton
                  type="primary"
                  variant="secondary"
                  round
                  class="flex-1 min-w-0"
                  :disabled="!playAllAction?.enabled"
                  @click="handleCollectionAction('playAll')"
                >
                  <template #icon>
                    <IconLucidePlay />
                  </template>
                  {{ t("common.playAll") }}
                </SButton>
                <SButton
                  variant="secondary"
                  circle
                  :title="t('collection.addToQueue')"
                  :aria-label="t('collection.addToQueue')"
                  :disabled="!addToQueueAction?.enabled"
                  @click="handleCollectionAction('addToQueue')"
                >
                  <template #icon>
                    <IconLucideListEnd />
                  </template>
                </SButton>
                <SDropdownMenu
                  v-if="downloadAlbumAction.visible"
                  :items="controlActionsToMenuItems(downloadAlbumAction.children ?? [])"
                  align="end"
                  @select="handleCollectionAction"
                >
                  <template #trigger>
                    <SButton
                      variant="secondary"
                      circle
                      :title="t('collection.downloadAlbum')"
                      :aria-label="t('collection.downloadAlbum')"
                      :disabled="!downloadAlbumAction.enabled"
                    >
                      <template #icon><IconLucideDownload /></template>
                    </SButton>
                  </template>
                </SDropdownMenu>
                <SButton
                  v-if="subscribeAction?.visible"
                  variant="secondary"
                  circle
                  :title="
                    t(
                      subscribe.isSubscribed.value
                        ? 'collection.unsubscribe'
                        : 'collection.subscribe',
                    )
                  "
                  :disabled="!subscribeAction?.enabled"
                  @click="handleCollectionAction('toggleSubscribe')"
                >
                  <template #icon>
                    <IconMaterialSymbolsFavoriteRounded v-if="subscribe.isSubscribed.value" />
                    <IconMaterialSymbolsFavoriteOutlineRounded v-else />
                  </template>
                </SButton>
                <SButton
                  v-if="isLocalAlbum"
                  :type="isLocalAlbumFavorite ? 'primary' : 'default'"
                  variant="secondary"
                  circle
                  :title="
                    t(
                      isLocalAlbumFavorite
                        ? 'classical.favorites.unfavorite'
                        : 'classical.favorites.favorite',
                    )
                  "
                  :loading="albumFavoriteBusy"
                  @click="toggleLocalAlbumFavorite"
                >
                  <template #icon>
                    <IconMaterialSymbolsFavoriteRounded v-if="isLocalAlbumFavorite" />
                    <IconMaterialSymbolsFavoriteOutlineRounded v-else />
                  </template>
                </SButton>
                <SButton
                  v-if="albumMaterials.length > 0"
                  variant="secondary"
                  round
                  :title="t('classical.bookletsAndMaterials')"
                  @click="materialViewerOpen = true"
                >
                  <template #icon>
                    <IconLucideBookOpen />
                  </template>
                  <span class="text-xs font-semibold tabular-nums">{{ materialBadgeCount }}</span>
                </SButton>
                <SDropdownMenu
                  v-if="mobileMoreMenuItems.length > 0"
                  :items="mobileMoreMenuItems"
                  align="end"
                  @select="handleCollectionAction"
                >
                  <template #trigger>
                    <SButton variant="secondary" circle data-testid="collection-more-trigger">
                      <template #icon>
                        <IconLucideEllipsis />
                      </template>
                    </SButton>
                  </template>
                </SDropdownMenu>
              </div>
            </div>
          </template>

          <template v-if="!isMobile" #headerActions>
            <div class="flex items-center gap-2 min-w-0 shrink-0">
              <TrackControls />
            </div>
          </template>

          <template v-if="isMobile || discOptions.length > 1" #topInfo>
            <div class="flex flex-col gap-2 px-4 sm:px-5 pt-2 pb-1.5">
              <div v-if="isMobile" class="flex items-center justify-between gap-2">
                <TrackControls />
              </div>
              <DiscSelector v-if="discOptions.length > 1" />
            </div>
          </template>
        </SongList>
      </div>

      <div v-else-if="loading" key="loading" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/60">
          <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
          <div class="text-sm">{{ t("common.loading") }}</div>
        </div>
      </div>

      <div v-else-if="error" key="error" class="flex-1 flex items-center justify-center px-6">
        <div class="text-center text-red-500/85">
          <IconLucideTriangleAlert class="size-14 mx-auto mb-4 opacity-50" />
          <div class="text-sm font-medium mb-1">{{ t("search.errorTitle") }}</div>
          <div class="text-xs opacity-80 break-all max-w-xs mb-4">{{ error }}</div>
          <SButton type="primary" variant="secondary" @click="loadCollection">
            <template #icon><IconLucideRefreshCw /></template>
            {{ t("common.retry") }}
          </SButton>
        </div>
      </div>

      <div v-else key="empty" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconLucideMusic class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("collection.empty") }}</div>
        </div>
      </div>
    </Transition>

    <SDialog
      v-model:open="descriptionOpen"
      :title="t('collection.introduction', { type: typeLabel })"
      width="min(520px, calc(100vw - 40px))"
    >
      <p class="whitespace-pre-wrap break-words leading-6 text-on-surface-variant">
        {{ descriptionText }}
      </p>
    </SDialog>

    <SDialog
      v-model:open="folderChoiceOpen"
      :title="t('collection.chooseFolder')"
      width="min(560px, calc(100vw - 40px))"
    >
      <div class="flex flex-col gap-2">
        <button
          v-for="path in folderChoices"
          :key="path"
          type="button"
          class="flex min-w-0 items-center gap-3 rounded-xl border border-solid border-outline-variant/25 px-3 py-2.5 text-left transition-colors hover:bg-on-surface/6"
          @click="openFolderPath(path)"
        >
          <IconLucideFolderOpen class="size-5 shrink-0 text-primary/70" />
          <span class="min-w-0">
            <span class="block truncate text-sm font-medium text-on-surface">
              {{ folderName(path) }}
            </span>
            <span class="block truncate text-xs text-on-surface-variant/55">
              {{ path }}
            </span>
          </span>
        </button>
      </div>
    </SDialog>

    <SDialog v-model:open="manage.editOpen.value" :title="editLabel" width="400px">
      <div class="flex flex-col gap-4">
        <SFormItem :label="t('collection.name', { type: typeLabel })">
          <SInput v-model="manage.editTitle.value" :disabled="manage.submitting.value" />
        </SFormItem>
        <SFormItem :label="t('collection.description', { type: typeLabel })">
          <SInput v-model="manage.editDescription.value" :disabled="manage.submitting.value" />
        </SFormItem>
      </div>
      <template #footer="{ close }">
        <SButton variant="secondary" :disabled="manage.submitting.value" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton
          type="primary"
          :disabled="!manage.editTitle.value.trim()"
          :loading="manage.submitting.value"
          @click="manage.saveEdit"
        >
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>

    <SDialog
      v-model:open="manage.deleteOpen.value"
      :title="t('collection.delete', { type: typeLabel })"
    >
      <p class="text-sm text-on-surface-variant">
        {{ t("collection.deleteConfirm", { type: typeLabel, title: collection?.title ?? "" }) }}
      </p>
      <template #footer="{ close }">
        <SButton variant="secondary" :disabled="manage.deleting.value" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="error" :loading="manage.deleting.value" @click="manage.confirmDelete">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>

    <SDrawer
      v-model:open="discDrawerOpen"
      side="right"
      width="min(420px, calc(100vw - 24px))"
      :title="`${t('classical.selectDisc')} (${discOptions.length})`"
    >
      <div class="flex h-full flex-col gap-3 px-4 pb-4">
        <SInput
          v-model="discSearchQuery"
          :placeholder="t('classical.searchDiscPlaceholder')"
          clearable
          round
        >
          <template #prefix>
            <IconLucideSearch class="size-4 text-on-surface-variant/45 shrink-0" />
          </template>
        </SInput>

        <button
          type="button"
          class="flex items-center justify-between gap-2 rounded-xl border border-solid px-3 py-2.5 text-left text-sm transition-colors"
          :class="
            selectedDisc === 'all'
              ? 'border-primary/35 bg-primary/12 font-medium text-primary'
              : 'border-outline-variant/25 text-on-surface hover:bg-on-surface/5'
          "
          @click="pickDiscFromDrawer('all')"
        >
          <span>{{ t("collection.allDiscs") }}</span>
          <span class="text-xs tabular-nums opacity-70">
            {{ t("common.totalSongs", { count: collection?.tracks.length ?? 0 }) }}
          </span>
        </button>

        <div class="flex flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
          <div
            v-for="item in filteredDiscItems"
            :key="item.disc"
            class="flex items-start gap-2 rounded-xl border border-solid p-2.5 transition-colors"
            :class="
              selectedDisc === String(item.disc)
                ? 'border-primary/35 bg-primary/10'
                : 'border-outline-variant/20 hover:bg-on-surface/5'
            "
          >
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              @click="pickDiscFromDrawer(String(item.disc))"
            >
              <div class="flex items-baseline justify-between gap-2">
                <span class="text-sm font-semibold text-on-surface">
                  {{ t("songList.disc", { number: item.disc }) }}
                </span>
                <span class="shrink-0 text-xs tabular-nums text-on-surface-variant/60">
                  {{ t("common.totalSongs", { count: item.count }) }}
                  <template v-if="item.durationMs > 0">
                    · {{ formatTime(item.durationMs) }}
                  </template>
                </span>
              </div>
              <div
                v-if="item.subtitle"
                class="mt-0.5 text-xs font-medium text-on-surface-variant line-clamp-2 break-words"
              >
                {{ item.subtitle }}
              </div>
              <div
                v-if="item.composers.length || item.works.length"
                class="mt-1 text-[11px] text-on-surface-variant/60 line-clamp-2 break-words"
              >
                {{
                  item.works.length
                    ? item.works.slice(0, 3).join(" · ")
                    : item.composers.join(" / ")
                }}
              </div>
            </button>
            <SButton
              variant="ghost"
              circle
              size="small"
              :title="t('classical.playDisc')"
              @click.stop="handlePlayDisc(item.disc)"
            >
              <template #icon><IconLucidePlay class="size-3.5" /></template>
            </SButton>
          </div>
          <div
            v-if="filteredDiscItems.length === 0"
            class="py-10 text-center text-sm text-on-surface-variant/50"
          >
            {{ t("classical.noMatchingDiscs") }}
          </div>
        </div>
      </div>
    </SDrawer>

    <MaterialViewerDialog
      v-model:open="materialViewerOpen"
      :materials="albumMaterials"
      :title="collection?.title"
    />

    <ClassicalMetadataEditorDialog
      v-if="isLocalAlbum && collection"
      v-model:open="classicalEditorOpen"
      :tracks="classicalEditorTab === 'musicbrainz' ? collection.tracks : visibleTracks"
      :album-id="decodedId"
      :album-name="collection.title"
      :initial-tab="classicalEditorTab"
      @saved="loadCollection"
    />
  </div>
</template>
