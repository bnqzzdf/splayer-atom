import type {
  PlayerState,
  AudioDevice,
  RepeatMode,
  ShuffleMode,
  Track,
  PlayerOutputStatus,
  PlaybackAutoCloseWaitMode,
} from "@shared/types/player";
import type { Platform } from "@shared/types/platform";
import type { SearchSource } from "@/composables/useSearchSources";
import type { ContentScope } from "@/types/collection";
export type { RepeatMode, ShuffleMode } from "@shared/types/player";
import * as queue from "./queue";

export const useStatusStore = defineStore(
  "status",
  () => {
    const state = ref<PlayerState>("idle");
    const position = ref(0);
    const duration = ref(0);
    const volume = ref(1);
    const output = ref<PlayerOutputStatus>({
      deviceId: null,
      path: null,
      sampleProcessingAvailable: false,
    });
    const currentSource = ref<string | null>(null);
    const outputDevices = ref<AudioDevice[]>([]);
    const selectedOutputDevice = ref<string | null>(null);
    const outputDevicesReady = ref(false);
    const outputSelectionRequest = ref(0);
    const trackLoading = ref(false);
    const isPlayerExpanded = ref(false);
    const outerQueueOpen = ref(false);
    const fullQueueOpen = ref(false);
    const searchOpen = ref(false);
    const commentsOpen = ref(false);
    const commentsTrack = shallowRef<Track | null>(null);
    const showLyric = ref(true);
    const playIndex = ref(-1);
    const repeatMode = ref<RepeatMode>("off");
    const shuffleMode = ref<ShuffleMode>("off");
    const heartMode = ref(false);
    const fmMode = ref(false);
    const speed = ref(1.0);
    const pitch = ref(0);
    const pitchSync = ref(true);
    const autoClose = reactive({
      enable: false,
      duration: 30,
      endTime: 0,
      waitSongEnd: false,
      waitMode: "none" as PlaybackAutoCloseWaitMode,
      remainTime: 0,
      pendingStopOnEnd: false,
    });
    const abLoop = reactive({
      enable: false,
      pointA: null as number | null,
      pointB: null as number | null,
    });
    const lyricOffsetMs = ref(0);
    const searchPlatform = ref<Platform>("netease");
    const searchSource = ref<SearchSource>("local");
    const myPlaylistSource = ref<ContentScope>("local");
    const likedPageTab = ref<ContentScope>("local");
    const settingsCategory = ref("");
    const isPlaying = computed(() => state.value === "playing");
    const isPaused = computed(() => state.value === "paused");
    const isLoading = computed(() => trackLoading.value);
    const progress = computed(() => (duration.value > 0 ? position.value / duration.value : 0));
    const currentTrack = computed(() => queue.getTrack(playIndex.value));
    const currentPlaybackContext = computed(() => queue.getQueueItem(playIndex.value)?.context);

    const showComments = (track: Track): void => {
      commentsTrack.value = track;
      commentsOpen.value = true;
    };

    return {
      state,
      position,
      duration,
      volume,
      output,
      currentSource,
      isPlaying,
      isPaused,
      isLoading,
      progress,
      trackLoading,
      isPlayerExpanded,
      outerQueueOpen,
      fullQueueOpen,
      searchOpen,
      commentsOpen,
      commentsTrack,
      showLyric,
      outputDevices,
      selectedOutputDevice,
      outputDevicesReady,
      outputSelectionRequest,
      playIndex,
      repeatMode,
      shuffleMode,
      heartMode,
      fmMode,
      speed,
      pitch,
      pitchSync,
      autoClose,
      abLoop,
      lyricOffsetMs,
      searchPlatform,
      searchSource,
      myPlaylistSource,
      likedPageTab,
      settingsCategory,
      currentTrack,
      currentPlaybackContext,
      showComments,
    };
  },
  {
    persist: {
      storage: localStorage,
      pick: [
        "heartMode",
        "searchPlatform",
        "searchSource",
        "myPlaylistSource",
        "likedPageTab",
        "settingsCategory",
      ],
      afterHydrate: ({ store }) => {
        const state = store as unknown as { settingsCategory: string };
        if (state.settingsCategory === "musicSpectrum") state.settingsCategory = "appearance";
        const stored = JSON.parse(localStorage.getItem("status") || "{}") as Record<
          string,
          unknown
        >;
        if ("sortField" in stored || "sortOrder" in stored) store.$persist();
      },
    },
  },
);
