import type { AlbumSummary } from "@shared/types/library";
import type { Track } from "@shared/types/player";
import { libraryClient } from "@/core/libraryClient";
import * as player from "@/core/player";
import { toast } from "@/composables/useToast";
import { useLibraryStore } from "@/stores/library";
import { usePlaylistStore } from "@/stores/playlist";
import { getQualityLabel, isLosslessQuality } from "@/utils/quality";
import {
  collectRecentAlbumKeys,
  pickRediscoverAlbums,
  pickSpotlightAlbum,
  sortRecentlyAddedAlbums,
} from "./localSelection";

const SECTION_LIMIT = 6;
const HERO_PREVIEW_COUNT = 6;
const RANDOM_FALLBACK_LIMIT = 50;

export interface HomeHero {
  kind: "album" | "random";
  album?: AlbumSummary;
  title: string;
  artist: string;
  year?: number;
  trackCount: number;
  cover?: string;
  qualityLabel?: string;
  tracks: Track[];
  previewTracks: Track[];
}

export const useLocalLibraryHome = () => {
  const { t } = useI18n();
  const libraryStore = useLibraryStore();
  const playlistStore = usePlaylistStore();

  const allAlbums = shallowRef<AlbumSummary[]>([]);
  const hero = shallowRef<HomeHero | null>(null);
  const heroLoading = ref(true);
  const libraryEmpty = ref(false);
  const recentlyAddedAlbums = shallowRef<AlbumSummary[]>([]);
  const rediscoverAlbums = shallowRef<AlbumSummary[]>([]);
  const spotlightStep = ref(0);
  let cachedRecentAlbumKeys = new Set<string>();
  let loadSeq = 0;

  const localPlaylists = computed(() => playlistStore.localPlaylists.slice(0, SECTION_LIMIT));

  const buildAlbumHero = async (album: AlbumSummary): Promise<HomeHero | null> => {
    const res = await libraryClient.getAlbumTracks(album.id, album.name);
    const tracks = res.success ? (res.data ?? []) : [];
    if (tracks.length === 0) return null;
    const sampleQuality = tracks.find((track) => track.quality)?.quality;
    const qualityLabel =
      sampleQuality && isLosslessQuality(sampleQuality)
        ? getQualityLabel(sampleQuality)
        : undefined;
    return {
      kind: "album",
      album,
      title: album.name,
      artist: album.artist || t("playlist.unknownArtist"),
      year: album.year,
      trackCount: tracks.length,
      cover: album.cover ?? tracks.find((track) => track.cover)?.cover,
      qualityLabel,
      tracks,
      previewTracks: tracks.slice(0, HERO_PREVIEW_COUNT),
    };
  };

  const buildRandomHero = async (): Promise<HomeHero | null> => {
    const res = await libraryClient.getRandomTracks(RANDOM_FALLBACK_LIMIT);
    const tracks = res.success ? (res.data ?? []) : [];
    if (tracks.length === 0) return null;
    const featured = tracks[0]!;
    return {
      kind: "random",
      title: featured.title,
      artist:
        featured.artists.map((artist) => artist.name).join(" / ") || t("playlist.unknownArtist"),
      trackCount: tracks.length,
      cover: tracks.find((track) => track.cover)?.cover,
      tracks,
      previewTracks: tracks.slice(0, HERO_PREVIEW_COUNT),
    };
  };

  const loadSpotlight = async (): Promise<void> => {
    const seq = ++loadSeq;
    heroLoading.value = true;
    try {
      const album = pickSpotlightAlbum(allAlbums.value, { step: spotlightStep.value });
      const nextHero = album ? await buildAlbumHero(album) : await buildRandomHero();
      if (seq !== loadSeq) return;
      hero.value = nextHero;
      libraryEmpty.value = nextHero === null && allAlbums.value.length === 0;
    } catch (error) {
      if (seq !== loadSeq) return;
      console.warn("[home] loadSpotlight failed:", error);
      hero.value = null;
    } finally {
      if (seq === loadSeq) heroLoading.value = false;
    }
  };

  const computeRediscover = (previousIds?: ReadonlySet<string>): AlbumSummary[] => {
    const recentAddedIds = new Set(recentlyAddedAlbums.value.map((album) => album.id));
    if (previousIds && previousIds.size > 0) {
      const combined = new Set([...recentAddedIds, ...previousIds]);
      const fresh = pickRediscoverAlbums(
        allAlbums.value,
        combined,
        cachedRecentAlbumKeys,
        SECTION_LIMIT,
      );
      if (fresh.length > 0) return fresh;
    }
    return pickRediscoverAlbums(
      allAlbums.value,
      recentAddedIds,
      cachedRecentAlbumKeys,
      SECTION_LIMIT,
    );
  };

  const refreshRediscover = (recentTracks?: readonly Track[]): void => {
    if (recentTracks) cachedRecentAlbumKeys = collectRecentAlbumKeys(recentTracks);
    const previousIds = new Set(rediscoverAlbums.value.map((album) => album.id));
    rediscoverAlbums.value = computeRediscover(previousIds);
  };

  const load = async (recentTracks: readonly Track[] = []): Promise<void> => {
    cachedRecentAlbumKeys = collectRecentAlbumKeys(recentTracks);
    spotlightStep.value = 0;
    heroLoading.value = true;
    const [albumsRes] = await Promise.all([
      libraryClient.getAlbums().catch(() => ({ success: false as const, data: undefined })),
      playlistStore.load().catch(() => {}),
    ]);
    const albums = albumsRes.success ? (albumsRes.data ?? []) : [];
    allAlbums.value = albums;
    recentlyAddedAlbums.value = sortRecentlyAddedAlbums(albums, SECTION_LIMIT);
    rediscoverAlbums.value = computeRediscover();
    await loadSpotlight();
  };

  const playHero = async (startIndex = 0): Promise<void> => {
    const current = hero.value;
    if (!current || current.tracks.length === 0) {
      toast.warning(t("home.hero.empty"));
      return;
    }
    const context = current.album
      ? {
          originId: current.album.id,
          originType: "album" as const,
          originName: current.album.name,
        }
      : undefined;
    await player.playFrom(current.tracks, startIndex, context);
  };

  const addHeroToQueue = (): void => {
    const current = hero.value;
    if (!current || current.tracks.length === 0) {
      toast.warning(t("home.hero.empty"));
      return;
    }
    const context = current.album
      ? {
          originId: current.album.id,
          originType: "album" as const,
          originName: current.album.name,
        }
      : undefined;
    const added = player.insertManyToQueue(current.tracks, "next", context);
    if (added > 0) toast.success(t("home.hero.added", { count: added }));
  };

  const shuffleHero = async (): Promise<void> => {
    spotlightStep.value += 1;
    await loadSpotlight();
  };

  const playLocalAlbum = async (album: AlbumSummary): Promise<void> => {
    const res = await libraryClient.getAlbumTracks(album.id, album.name);
    const tracks = res.success ? (res.data ?? []) : [];
    if (tracks.length === 0) return;
    await player.playFrom(tracks, 0, {
      originId: album.id,
      originType: "album",
      originName: album.name,
    });
  };

  watch(
    () => libraryStore.revision,
    () => {
      void load();
    },
  );

  return {
    hero,
    heroLoading,
    libraryEmpty,
    recentlyAddedAlbums,
    rediscoverAlbums,
    localPlaylists,
    load,
    playHero,
    addHeroToQueue,
    shuffleHero,
    refreshRediscover,
    playLocalAlbum,
  };
};
