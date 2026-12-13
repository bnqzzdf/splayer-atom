import type { MediaInfo, PlaybackContext, Track, TrackDetail } from "@shared/types/player";
import type { NowPlayingWorkContext } from "@shared/types/nowPlaying";
import type { LyricData, LyricFormat, LyricInput, LyricLine } from "@shared/types/lyrics";
import { isSameLyricOffsetSource } from "@shared/types/lyrics";
import { findLyricIndex } from "@shared/utils/lyric";
import { useSettingsStore } from "@/stores/settings";
import { watchLyricPreference } from "@/services/lyric/loader";
import { parseLyric } from "@/utils/lyric/parse";
import { applyLyricLanguages } from "@/utils/lyric/language";
import { extractLyricAuthors } from "@/utils/lyric/author";
import { applyLyricExclude } from "@/utils/lyric/lyricStripper";
import { normalizeLyricLines } from "@/utils/lyric/normalize";
import { applyProfanityUncensor } from "@/utils/preset/profanity";
import { nowPlayingClient } from "@/core/nowPlayingClient";
import { useStatusStore } from "@/stores/status";

export const useMediaStore = defineStore("media", () => {
  watchLyricPreference();

  const track = shallowRef<Track | null>(null);

  const playbackContext = shallowRef<PlaybackContext>();

  const detail = shallowRef<TrackDetail | null>(null);

  const workContext = shallowRef<NowPlayingWorkContext | null>(null);

  const workContextLoading = ref(false);

  const activeLyric = ref<LyricData>(null);

  const lyricContent = ref<LyricInput | null>(null);

  const lyricLoading = ref(false);

  const lyricIndex = ref(-1);

  const lyricFormat = computed((): LyricFormat | null => activeLyric.value?.format ?? null);

  const parsedLyric = shallowRef<LyricLine[]>([]);

  const lyricAuthors = ref<string[]>([]);

  let lyricOffsetGeneration = 0;
  const syncLyricOffset = (source: LyricData): void => {
    const generation = ++lyricOffsetGeneration;
    const currentTrackId = track.value?.id;
    const status = useStatusStore();
    if (!currentTrackId || !source) {
      status.lyricOffsetMs = 0;
      return;
    }
    void nowPlayingClient
      .getLyricOffset(currentTrackId, source)
      .then((offsetMs) => {
        if (generation !== lyricOffsetGeneration) return;
        if (track.value?.id !== currentTrackId) return;
        if (!isSameLyricOffsetSource(activeLyric.value, source)) return;
        status.lyricOffsetMs = offsetMs;
        lyricIndex.value = findLyricIndex(parsedLyric.value, status.position + offsetMs, -1);
      })
      .catch((error) => console.error("[media] lyric offset load failed", error));
  };

  let workContextGeneration = 0;

  const setWorkContext = (next: NowPlayingWorkContext | null): void => {
    workContextGeneration++;
    workContext.value = next;
    workContextLoading.value = false;
  };

  const refreshWorkContext = async (): Promise<void> => {
    const currentTrackId = track.value?.id;
    const generation = ++workContextGeneration;
    if (!currentTrackId || typeof nowPlayingClient.getWorkContext !== "function") {
      workContext.value = null;
      workContextLoading.value = false;
      return;
    }
    workContextLoading.value = true;
    try {
      const next = await nowPlayingClient.getWorkContext();
      if (generation !== workContextGeneration) return;
      if (track.value?.id !== currentTrackId) return;
      workContext.value = next;
    } catch (error) {
      if (generation === workContextGeneration) {
        console.warn("[media] work context load failed", error);
      }
    } finally {
      if (generation === workContextGeneration) {
        workContextLoading.value = false;
      }
    }
  };

  const setTrack = (newTrack: Track, newDetail?: TrackDetail): void => {
    const changed = track.value?.id !== newTrack.id;
    track.value = newTrack;
    if (newDetail) detail.value = newDetail;
    if (changed) {
      workContextGeneration++;
      workContext.value = null;
      workContextLoading.value = false;
    }
  };

  const setPlaybackContext = (context?: PlaybackContext): void => {
    playbackContext.value = context;
  };

  const enrichTrack = (info: MediaInfo, newDetail?: TrackDetail): void => {
    if (!track.value) return;
    const isStreaming = track.value.source === "streaming";
    const fileName = track.value.path?.split(/[\\/]/).pop() ?? "";
    const stem = fileName.replace(/\.[^.]+$/, "");
    const hasExplicitTitle = !!track.value.title && track.value.title !== stem;
    const hasExplicitArtists = track.value.artists && track.value.artists.length > 0;
    track.value = {
      ...track.value,
      title: hasExplicitTitle ? track.value.title : info.title || track.value.title,
      artists: hasExplicitArtists
        ? track.value.artists
        : info.artists && info.artists.length > 0
          ? info.artists
          : track.value.artists,
      album: track.value.album ?? info.album,
      duration: track.value.duration > 0 ? track.value.duration : info.duration,
      cover: isStreaming ? track.value.cover : (track.value.cover ?? info.cover),
      quality: track.value.quality ?? info.quality,
    };
    if (newDetail) detail.value = newDetail;
  };

  const patchCover = (url: string): void => {
    if (!track.value) return;
    if (track.value.cover && track.value.coverOriginal) return;
    track.value = {
      ...track.value,
      cover: track.value.cover || url,
      coverOriginal: track.value.coverOriginal || url,
    };
  };

  const resetLyricState = (): void => {
    activeLyric.value = null;
    lyricContent.value = null;
    parsedLyric.value = [];
    lyricAuthors.value = [];
    lyricIndex.value = -1;
    lyricLoading.value = true;
    lyricOffsetGeneration++;
    useStatusStore().lyricOffsetMs = 0;
  };

  watch(
    () => useSettingsStore().preset.uncensorProfanity,
    () => {
      if (activeLyric.value && lyricContent.value) {
        setLyric(activeLyric.value, lyricContent.value);
      }
    },
  );

  const setLyric = (source: LyricData, input: LyricInput | null): boolean => {
    let nextLines: LyricLine[] = [];
    const settings = useSettingsStore();
    if (source && input) {
      try {
        const lines = parseLyric(input, source.format, settings.locale, {
          detectBackground: settings.lyric.detectBackgroundLyrics,
        });
        nextLines = applyLyricExclude(lines, track.value);
        normalizeLyricLines(nextLines);
        if (settings.preset.uncensorProfanity) {
          applyProfanityUncensor(nextLines);
        }
        applyLyricLanguages(nextLines);
      } catch (e) {
        console.error("[media] parse lyric failed:", e);
        nextLines = [];
      }
    }
    const hasContent = nextLines.length > 0;
    if (source && input && !hasContent) return false;
    activeLyric.value = hasContent ? source : null;
    lyricContent.value = hasContent ? input : null;
    parsedLyric.value = nextLines;
    lyricAuthors.value =
      hasContent && source && input ? extractLyricAuthors(input.content, source.format) : [];
    lyricIndex.value = -1;
    lyricLoading.value = false;
    syncLyricOffset(activeLyric.value);
    return hasContent;
  };

  const updateLyricIndex = (time: number): void => {
    lyricIndex.value = findLyricIndex(parsedLyric.value, time, lyricIndex.value);
  };

  const clear = (): void => {
    track.value = null;
    playbackContext.value = undefined;
    detail.value = null;
    workContextGeneration++;
    workContext.value = null;
    workContextLoading.value = false;
    activeLyric.value = null;
    lyricContent.value = null;
    parsedLyric.value = [];
    lyricAuthors.value = [];
    lyricLoading.value = false;
    lyricIndex.value = -1;
    lyricOffsetGeneration++;
    useStatusStore().lyricOffsetMs = 0;
  };

  return {
    track,
    playbackContext,
    detail,
    workContext,
    workContextLoading,
    activeLyric,
    lyricContent,
    lyricFormat,
    parsedLyric,
    lyricAuthors,
    lyricLoading,
    lyricIndex,
    setTrack,
    setWorkContext,
    refreshWorkContext,
    setPlaybackContext,
    enrichTrack,
    patchCover,
    resetLyricState,
    setLyric,
    updateLyricIndex,
    clear,
  };
});
