<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { usePluginsStore } from "@/stores/plugins";
import { usePlaybackTime } from "@/composables/usePlaybackTime";
import { getCurrentTime } from "@/services/playback";
import type { QualityLevel } from "@/utils/quality";
import { useFavorite } from "@/composables/useFavorite";
import { useDownload, buildDownloadQualityItems } from "@/composables/useDownload";
import { usePlaylistPicker } from "@/composables/usePlaylistPicker";
import { useImmersiveMode } from "@/composables/useImmersiveMode";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useMediaQuery } from "@vueuse/core";
import { useTrackMenu } from "@/composables/useTrackMenu";
import Lyrics from "@/components/player/Lyrics/index.vue";
import AMLLLyrics from "@/components/player/Lyrics/AMLLLyrics.vue";
import PlayerTransport from "./PlayerTransport.vue";
import ClassicalContextPanel from "./ClassicalContextPanel.vue";
import TrackInfoDialog from "./TrackInfoDialog.vue";
import { useTrackInfoShortcut } from "./useTrackInfoShortcut";
import PlaylistPickerDialog from "@/components/modals/PlaylistPickerDialog.vue";
import { useWindowControls } from "@/composables/useWindowControls";
import * as player from "@/core/player";
import { openExternal } from "@/utils/url";
import IconFavorite from "~icons/material-symbols/favorite-rounded";
import IconFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";
import IconLucideListPlus from "~icons/lucide/list-plus";
import IconLucideDownload from "~icons/lucide/download";
import IconLucidePuzzle from "~icons/lucide/puzzle";
import IconLucideBookOpenText from "~icons/lucide/book-open-text";

const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const plugins = usePluginsStore();
const fav = useFavorite();
const { enqueue: enqueueDownload } = useDownload();
const { t } = useI18n();
const { isPlaying, isPlayerExpanded, showLyric } = storeToRefs(status);

const { isMobile } = useResponsiveLayout();
const isPortrait = useMediaQuery("(orientation: portrait)");
const isPhoneLandscape = useMediaQuery("(max-width: 1023px) and (max-height: 560px)");
const compactPlayer = computed(() => isMobile.value || isPhoneLandscape.value);
const portraitPhone = computed(() => isMobile.value && isPortrait.value);

const lyricRef = ref<InstanceType<typeof Lyrics> | InstanceType<typeof AMLLLyrics>>();
const lyricMounted = ref(false);
const initialLyricTimeMs = ref(0);

const displayTrack = computed(() => media.track ?? status.currentTrack);
const isLocalTrack = computed(() => displayTrack.value?.source === "local");
const { trackInfoReady, openTrackInfo, trackInfoOpen, trackInfoRequest } = useTrackInfoShortcut(
  displayTrack,
  isPlayerExpanded,
);
const hasLyric = computed(() => media.parsedLyric.length > 0 || media.lyricLoading);
const hasTrack = computed(() => !!displayTrack.value);
const rightPanelPreference = ref<"auto" | "lyric" | "classical">("auto");
const mobileClassicalOpen = ref(false);

watch(
  () => displayTrack.value?.id,
  () => {
    rightPanelPreference.value = "auto";
  },
);

watch(
  [() => isPlayerExpanded.value, () => displayTrack.value?.id, () => status.playIndex],
  ([expanded, trackId]) => {
    if (!expanded || !trackId || !isLocalTrack.value) return;
    void media.refreshWorkContext();
  },
  { immediate: true },
);

const { start: startTick, stop: stopTick } = usePlaybackTime((currentMs) => {
  lyricRef.value?.setCurrentTime(currentMs + status.lyricOffsetMs, player.isSeeking());
});

const onAfterEnter = () => {
  initialLyricTimeMs.value = getCurrentTime() + status.lyricOffsetMs;
  lyricMounted.value = true;
};

const onBeforeLeave = () => {
  lyricRef.value?.freeze();
  stopTick();
};

const onAfterLeave = () => {
  lyricMounted.value = false;
};

watch(
  () => status.isPlayerExpanded,
  (open) => {
    if (open && compactPlayer.value) {
      showLyric.value = false;
      mobileClassicalOpen.value = false;
    }
  },
  { immediate: true },
);

watch(hasLyric, (value) => {
  if (value && lyricMounted.value) {
    initialLyricTimeMs.value = getCurrentTime() + (status.lyricOffsetMs || 0);
  }
});

watch(
  () => media.parsedLyric,
  () => lyricRef.value?.setCurrentTime(getCurrentTime() + (status.lyricOffsetMs || 0)),
);

watch(
  () => settings.lyric.engine,
  () => {
    initialLyricTimeMs.value = getCurrentTime() + (status.lyricOffsetMs || 0);
    nextTick(() => {
      lyricRef.value?.setCurrentTime(getCurrentTime() + (status.lyricOffsetMs || 0));
      if (isPlaying.value) lyricRef.value?.resume();
    });
  },
);

const fullscreenCover = computed(() => settings.player.layout === "fullCover");
const portraitFullscreenCover = computed(() => fullscreenCover.value && portraitPhone.value);
const coverWidth = computed(() => `${settings.player.coverLyricRatio * 100}%`);

const classicalPanelActive = computed(() => {
  if (status.fullQueueOpen || !isLocalTrack.value) return false;
  if (compactPlayer.value) return mobileClassicalOpen.value;
  if (rightPanelPreference.value === "classical") return true;
  if (rightPanelPreference.value === "lyric") return false;
  return !hasLyric.value;
});

const coverCentered = computed(() => {
  if (fullscreenCover.value || status.fullQueueOpen || classicalPanelActive.value) return false;
  return !showLyric.value || (settings.player.autoCenterCover && !hasLyric.value);
});

const mobileLyricActive = computed(
  () =>
    compactPlayer.value &&
    !status.fullQueueOpen &&
    !mobileClassicalOpen.value &&
    showLyric.value &&
    hasLyric.value,
);
const portraitCoverVisible = computed(
  () =>
    portraitFullscreenCover.value &&
    !status.fullQueueOpen &&
    !mobileLyricActive.value &&
    !mobileClassicalOpen.value,
);

const pageVisible = ref(!document.hidden);
const onVisibilityChange = (): void => {
  pageVisible.value = !document.hidden;
};
onMounted(() => document.addEventListener("visibilitychange", onVisibilityChange));
onBeforeUnmount(() => document.removeEventListener("visibilitychange", onVisibilityChange));

const lyricAreaVisible = computed(
  () =>
    !status.fullQueueOpen &&
    !classicalPanelActive.value &&
    (compactPlayer.value ? mobileLyricActive.value : !coverCentered.value),
);
const lyricActive = computed(
  () =>
    lyricMounted.value &&
    isPlayerExpanded.value &&
    pageVisible.value &&
    lyricAreaVisible.value &&
    hasLyric.value,
);
watch(
  lyricActive,
  (active) => {
    if (!active) {
      lyricRef.value?.freeze();
      stopTick();
      return;
    }
    initialLyricTimeMs.value = getCurrentTime() + status.lyricOffsetMs;
    nextTick(() => {
      if (!lyricActive.value) return;
      lyricRef.value?.resume();
      startTick();
    });
  },
  { flush: "post" },
);

const handleLyricSeek = async (timeMs: number): Promise<void> => {
  await player.seek(timeMs);
  if (!isPlaying.value) await player.play();
};

const springConfig = computed(() => ({
  mass: settings.lyric.springMass,
  damping: settings.lyric.springDamping,
  stiffness: settings.lyric.springStiffness,
}));

const lyricFontSize = computed(() =>
  settings.lyric.adaptiveFontSize
    ? `calc(${settings.lyric.fontSize} / 1080 * 100vh)`
    : `${settings.lyric.fontSize}px`,
);

const {
  immersive,
  wake,
  onPlayerMouseEnter,
  onPlayerMouseLeave,
  onMainMove,
  onBarEnter,
  onBarLeave,
} = useImmersiveMode(isPlayerExpanded);

const { isFullscreen, toggleFullscreen } = useWindowControls();

const canDownload = computed(
  () =>
    !!displayTrack.value &&
    displayTrack.value.source !== "local" &&
    settings.system.download.enabled,
);

const downloadQualityItems = computed(() =>
  buildDownloadQualityItems(t("download.qualityDefault")),
);

const onDownloadSelect = (key: string): void => {
  if (!displayTrack.value) return;
  void enqueueDownload(displayTrack.value, key ? { quality: key as QualityLevel } : {});
};

const collapse = (): void => {
  isPlayerExpanded.value = false;
};

const {
  open: pickerOpen,
  tracks: pickerTracks,
  mode: pickerMode,
  openPicker,
} = usePlaylistPicker();

const { openContainingFolder: openDisplayTrackContainingFolderAction, nowPlayingItems, handleSelect } = useTrackMenu(
  displayTrack,
  {
    hidePlayActions: true,
  },
);

const selectPluginAction = (key: string): void => {
  void handleSelect(key, "nowPlaying");
};

const openDisplayTrackContainingFolder = async (): Promise<void> => {
  if (await openDisplayTrackContainingFolderAction()) collapse();
};

const lyricToggleDisabled = computed(
  () => !hasLyric.value || (fullscreenCover.value && !compactPlayer.value),
);
const lyricToggleActive = computed(
  () =>
    showLyric.value &&
    hasLyric.value &&
    !status.fullQueueOpen &&
    !classicalPanelActive.value &&
    (!fullscreenCover.value || compactPlayer.value),
);

const themeKey = useStorage("atom-full-player-theme", "");
const playbackTheme = computed(() => plugins.playbackThemes.find(({ key }) => key === themeKey.value));
const playbackThemeItems = computed(() => [
  { key: "theme:default", label: `${playbackTheme.value ? "" : "✓ "}${t("playerTheme.default")}` },
  ...plugins.playbackThemes.map((theme) => ({
    key: `theme:${theme.key}`,
    label: `${theme.key === themeKey.value ? "✓ " : ""}${theme.label} · ${theme.pluginName}`,
  })),
]);
const playerLayoutItems = computed(() => [
  {
    key: "classic",
    label: `${settings.player.layout === "classic" ? "✓ " : ""}${t("settings.playerLayout.classic")}`,
  },
  {
    key: "fullCover",
    label: `${settings.player.layout === "fullCover" ? "✓ " : ""}${t("settings.playerLayout.fullCover")}`,
  },
  ...(plugins.playbackThemes.length ? [{
    key: "themes", label: t("playerTheme.name"), separator: true, children: playbackThemeItems.value,
  }] : []),
]);

const selectPlayerLayout = (key: string): void => {
  if (key === "classic" || key === "fullCover") {
    settings.player.layout = key;
  }
  if (key === "theme:default") themeKey.value = "";
  else if (key.startsWith("theme:") && plugins.playbackThemes.some((theme) => theme.key === key.slice(6))) {
    themeKey.value = key.slice(6);
  }
};

const toggleLyric = (): void => {
  if (status.fullQueueOpen) {
    status.fullQueueOpen = false;
    mobileClassicalOpen.value = false;
    rightPanelPreference.value = "lyric";
    showLyric.value = true;
  } else if (classicalPanelActive.value) {
    mobileClassicalOpen.value = false;
    rightPanelPreference.value = "lyric";
    showLyric.value = true;
  } else {
    showLyric.value = !showLyric.value;
  }
};

const toggleClassicalPanel = (): void => {
  if (!isLocalTrack.value) return;
  status.fullQueueOpen = false;
  if (compactPlayer.value) {
    mobileClassicalOpen.value = !mobileClassicalOpen.value;
    if (mobileClassicalOpen.value) showLyric.value = false;
    return;
  }
  rightPanelPreference.value = classicalPanelActive.value ? "lyric" : "classical";
};

const selectRightPanel = (mode: "lyric" | "classical"): void => {
  status.fullQueueOpen = false;
  if (mode === "classical") {
    rightPanelPreference.value = "classical";
    mobileClassicalOpen.value = true;
  } else {
    rightPanelPreference.value = "lyric";
    mobileClassicalOpen.value = false;
    showLyric.value = true;
  }
};

const onCoverContainerClick = (): void => {
  if (!compactPlayer.value || !hasLyric.value) return;
  showLyric.value = true;
};

const showComments = (): void => {
  if (displayTrack.value) status.showComments(displayTrack.value);
};
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition-transform duration-500 ease-[cubic-bezier(0.7,0,0.3,1)]"
      leave-active-class="transition-transform duration-500 ease-[cubic-bezier(0.7,0,0.3,1)]"
      enter-from-class="translate-y-full"
      leave-to-class="translate-y-full"
      @after-enter="onAfterEnter"
      @before-leave="onBeforeLeave"
      @after-leave="onAfterLeave"
    >
      <div
        v-if="isPlayerExpanded"
        class="fixed inset-0 z-200 overflow-hidden text-cover pointer-events-auto"
        :class="immersive ? 'cursor-none [&_*]:!cursor-none' : ''"
        :style="{
          '--lp-color': 'rgb(var(--s-cover))',
          '--s-cover': playbackTheme && !fullscreenCover
            ? playbackTheme.foreground === 'dark' ? '18 21 25' : '250 250 251'
            : undefined,
        }"
        @mouseenter="onPlayerMouseEnter"
        @mouseleave="onPlayerMouseLeave"
        @pointerdown.passive="wake"
      >

        <PlayerBackground :theme="playbackTheme" />

        <div
          v-if="fullscreenCover"
          class="absolute"
          :class="
            portraitFullscreenCover
              ? [
                  'inset-x-0 top-0 h-1/2 pointer-events-none transition-opacity duration-300',
                  portraitCoverVisible ? 'opacity-100' : 'opacity-0',
                ]
              : 'inset-y-0 left-0 w-[60%]'
          "
        >
          <PlayerCover fullscreen :fade-down="portraitFullscreenCover" />
        </div>

        <div
          v-if="fullscreenCover"
          class="cover-mask-top absolute top-0 inset-x-0 h-20 z-5 pointer-events-none transition-opacity duration-400"
          :class="immersive ? 'opacity-0' : 'opacity-100'"
        />
        <div
          v-if="fullscreenCover"
          class="cover-mask-bottom absolute bottom-0 inset-x-0 h-48 z-5 pointer-events-none transition-opacity duration-400"
          :class="immersive ? 'opacity-0' : 'opacity-100'"
        />

        <div
          class="absolute top-0 inset-x-0 h-14 z-10 app-drag-region transition-opacity duration-400 flex items-center justify-between px-3 pt-[env(safe-area-inset-top,0px)]"
          :class="immersive ? 'opacity-0 pointer-events-none' : 'opacity-100'"
          @mouseenter="onBarEnter"
          @mouseleave="onBarLeave"
        >
          <div class="app-no-drag flex items-center gap-2">

            <SButton
              type="cover"
              variant="ghost"
              circle
              :size="40"
              class="md:hidden"
              @click="collapse"
            >
              <template #icon><IconLucideChevronDown /></template>
            </SButton>
            <SButton
              type="cover"
              variant="ghost"
              circle
              :size="40"
              :disabled="lyricToggleDisabled"
              :class="lyricToggleActive ? 'opacity-100' : 'opacity-40'"
              @click="toggleLyric"
            >
              <template #icon><IconLucideTextQuote /></template>
            </SButton>
            <SButton
              v-if="isLocalTrack"
              type="cover"
              variant="ghost"
              circle
              :size="40"
              :class="classicalPanelActive ? 'opacity-100' : 'opacity-45'"
              :title="t('classical.context.panelTitle')"
              :aria-label="t('classical.context.panelTitle')"
              @click="toggleClassicalPanel"
            >
              <template #icon><IconLucideBookOpenText /></template>
            </SButton>
            <SDropdownMenu
              :items="playerLayoutItems"
              cover
              side="bottom"
              align="start"
              @select="selectPlayerLayout"
            >
              <template #trigger>
                <SButton
                  type="cover"
                  variant="ghost"
                  circle
                  :size="40"
                  :title="t('settings.playerLayout.label')"
                >
                  <template #icon><IconLucideLayoutTemplate /></template>
                </SButton>
              </template>
            </SDropdownMenu>
          </div>
          <div class="app-no-drag flex items-center gap-2">
            <SDropdownMenu v-if="nowPlayingItems.length" :items="nowPlayingItems" cover side="bottom" align="end" @select="selectPluginAction">
              <template #trigger>
                <SButton type="cover" variant="ghost" circle :size="40" :aria-label="t('playerTheme.actions')" :title="t('playerTheme.actions')">
                  <template #icon><IconLucidePuzzle /></template>
                </SButton>
              </template>
            </SDropdownMenu>
            <SButton type="cover" variant="ghost" circle :size="40" @click="toggleFullscreen">
              <template #icon>
                <IconLucideMinimize v-if="isFullscreen" />
                <IconLucideMaximize v-else />
              </template>
            </SButton>
            <WindowControls cover />
          </div>
        </div>

        <div
          class="absolute top-14 inset-x-0 overflow-hidden"
          :class="
            portraitPhone && (fullscreenCover || mobileLyricActive)
              ? 'bottom-44'
              : compactPlayer
                ? 'bottom-36'
                : 'bottom-36 md:bottom-20'
          "
          @mousemove="onMainMove"
        >

          <div
            v-if="!fullscreenCover"
            class="absolute inset-y-0 left-0 flex items-center justify-center transition-all duration-600 ease-[cubic-bezier(0.4,0,0.2,1)] [-webkit-tap-highlight-color:transparent]"
            :class="[
              compactPlayer && (status.fullQueueOpen || mobileLyricActive || mobileClassicalOpen)
                ? 'opacity-0 pointer-events-none invisible z-0 scale-95'
                : 'opacity-100 pointer-events-auto visible z-10 scale-100',
              compactPlayer ? 'px-4' : 'px-12',
              compactPlayer && hasLyric ? 'cursor-pointer' : '',
            ]"
            :style="{
              width: compactPlayer ? '100%' : coverWidth,
              transform:
                !compactPlayer && coverCentered ? 'translateX(calc(50vw - 50%))' : undefined,
            }"
            @click="onCoverContainerClick"
          >

            <div
              v-if="compactPlayer"
              class="relative flex flex-col items-center text-center w-full max-w-[85vw] max-h-full overflow-y-auto min-w-0 transition-transform duration-300"
            >
              <Transition name="scale-switch" mode="out-in">
                <div
                  :key="displayTrack?.id"
                  class="flex flex-col items-center w-full min-w-0 max-w-full"
                >
                  <PlayerCover
                    :shape="playbackTheme?.coverShape"
                    class="max-w-[min(260px,55vw)] max-h-[35vh] aspect-square"
                    :class="hasLyric ? 'cursor-pointer' : ''"
                    @click="hasLyric && (showLyric = true)"
                  />
                  <div class="w-full min-w-0 pt-4">
                    <PlayerData
                      align="center"
                      :track-info-ready="trackInfoReady"
                      @open-track-info="openTrackInfo"
                    />
                  </div>
                </div>
              </Transition>
            </div>


            <div v-else class="relative w-[clamp(200px,85%,50vh)] -translate-y-[11vh]">
              <Transition name="scale-switch" mode="out-in">
                <div :key="displayTrack?.id">
                  <PlayerCover :shape="playbackTheme?.coverShape" />
                  <div class="absolute top-full left-0 w-full pt-6">
                    <PlayerData
                      align="left"
                      :track-info-ready="trackInfoReady"
                      @open-track-info="openTrackInfo"
                    />
                  </div>
                </div>
              </Transition>
            </div>
          </div>

          <div
            class="group absolute inset-y-0 right-0 px-4 md:pr-20 flex flex-col transition-all duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
            :class="[
              !lyricAreaVisible
                ? 'opacity-0 pointer-events-none invisible z-0'
                : 'opacity-100 pointer-events-auto visible z-10',
            ]"
            :style="{
              width: compactPlayer ? '100%' : `calc(100% - ${coverWidth})`,
            }"
          >

            <div
              v-if="!compactPlayer && isLocalTrack && hasLyric && lyricAreaVisible"
              class="shrink-0 flex justify-end pb-2"
            >
              <div class="inline-flex items-center gap-1 rounded-full bg-cover/8 p-0.5 text-xs">
                <button
                  type="button"
                  class="rounded-full bg-cover/18 px-3 py-1 font-medium text-cover"
                  @click="selectRightPanel('lyric')"
                >
                  {{ t("classical.context.modeLyric") }}
                </button>
                <button
                  type="button"
                  class="rounded-full px-3 py-1 text-cover/65 transition-colors hover:text-cover"
                  @click="selectRightPanel('classical')"
                >
                  {{ t("classical.context.modeClassical") }}
                </button>
              </div>
            </div>

            <div
              v-if="lyricAreaVisible && (fullscreenCover || hasLyric)"
              class="shrink-0 pt-2 pb-6 pl-[calc(1em-0.5rem)]"
              :class="{ invisible: !fullscreenCover }"
              :style="{ fontSize: lyricFontSize }"
            >
              <PlayerData
                align="left"
                simple
                :track-info-ready="trackInfoReady"
                @open-track-info="openTrackInfo"
              />
            </div>

            <div
              class="lyric-area relative flex-1 min-h-0"
              :style="{
                fontSize: lyricFontSize,
                fontWeight: String(settings.lyric.fontWeight),
                fontFamily: settings.lyric.fontFamily || undefined,
                '--lyric-font-zh': settings.lyric.fontFamilyChinese || undefined,
                '--lyric-font-ja': settings.lyric.fontFamilyJapanese || undefined,
                '--lyric-font-ko': settings.lyric.fontFamilyKorean || undefined,
                '--lyric-font-latin': settings.lyric.fontFamilyLatin || undefined,
                mixBlendMode: settings.lyric.lyricBlendMode,
              }"
              @click="compactPlayer && (showLyric = false)"
            >
              <AMLLLyrics
                v-if="lyricActive && settings.lyric.engine === 'amll'"
                ref="lyricRef"
                :lyric-lines="media.parsedLyric"
                :initial-time="initialLyricTimeMs"
                :playing="isPlaying"
                :align-position="settings.lyric.alignPosition"
                :word-fade-width="settings.lyric.wordFadeWidth"
                :hide-passed-lines="settings.lyric.hidePassedLines"
                :enable-blur="settings.lyric.enableBlur"
                :show-translation="settings.lyric.showTranslation"
                :show-line-romanization="settings.lyric.amllShowLineRomanization"
                :show-word-romanization="settings.lyric.amllShowWordRomanization"
                @seek="handleLyricSeek"
              >
                <template #bottom>
                  <div v-if="media.lyricAuthors.length > 0" class="lyric-credit-line">
                    <span class="lyric-credit-prefix">{{ $t("player.lyricCredit") }}</span>
                    <template v-for="(author, idx) in media.lyricAuthors" :key="author">
                      <span v-if="idx > 0" class="mx-1">,</span>
                      <span
                        class="lp-content lyric-credit"
                        @click.stop="openExternal(`https://github.com/${author}`)"
                      >
                        {{ "@" + author }}
                      </span>
                    </template>
                  </div>
                </template>
              </AMLLLyrics>
              <Lyrics
                v-else-if="lyricActive"
                ref="lyricRef"
                :lyric-lines="media.parsedLyric"
                :initial-time="initialLyricTimeMs"
                :playing="isPlaying"
                :align-position="settings.lyric.alignPosition"
                :word-fade-width="settings.lyric.wordFadeWidth"
                :spring-config="springConfig"
                :inactive-alpha="settings.lyric.inactiveAlpha"
                :hide-passed-lines="settings.lyric.hidePassedLines"
                :enable-blur="settings.lyric.enableBlur"
                :enable-word-highlight="settings.lyric.enableWordHighlight"
                :enable-float-animation="settings.lyric.enableFloatAnimation"
                :enable-emphasize-effect="settings.lyric.enableEmphasizeEffect"
                :show-translation="settings.lyric.showTranslation"
                :show-romanization="settings.lyric.showRomanization"
                @seek="handleLyricSeek"
              >
                <template #bottom>
                  <div v-if="media.lyricAuthors.length > 0" class="lyric-credit-line">
                    <span class="lyric-credit-prefix">{{ $t("player.lyricCredit") }}</span>
                    <template v-for="(author, idx) in media.lyricAuthors" :key="author">
                      <span v-if="idx > 0" class="mx-1">,</span>
                      <span
                        class="lp-content lyric-credit"
                        @click.stop="openExternal(`https://github.com/${author}`)"
                      >
                        {{ "@" + author }}
                      </span>
                    </template>
                  </div>
                </template>
              </Lyrics>
              <div
                v-else-if="lyricMounted && lyricAreaVisible && !hasLyric"
                class="w-full h-full flex items-center justify-center text-cover/30"
              >
                暂无歌词
              </div>
            </div>

            <LyricActions :immersive="immersive" />
          </div>

          <div
            v-if="isLocalTrack"
            class="absolute inset-y-0 right-0 flex flex-col px-4 py-2 md:pl-4 md:pr-20 md:py-6 transition-all duration-500 ease-[cubic-bezier(0.4,0,0.2,1)]"
            :class="[
              classicalPanelActive
                ? 'opacity-100 pointer-events-auto visible z-15'
                : 'opacity-0 pointer-events-none invisible z-0',
            ]"
            :style="{
              width: compactPlayer
                ? '100%'
                : fullscreenCover
                  ? '50%'
                  : `calc(100% - ${coverWidth})`,
            }"
          >
            <div
              v-if="!compactPlayer && hasLyric && classicalPanelActive"
              class="shrink-0 flex justify-end pb-2"
            >
              <div class="inline-flex items-center gap-1 rounded-full bg-cover/8 p-0.5 text-xs">
                <button
                  type="button"
                  class="rounded-full px-3 py-1 text-cover/65 transition-colors hover:text-cover"
                  @click="selectRightPanel('lyric')"
                >
                  {{ t("classical.context.modeLyric") }}
                </button>
                <button
                  type="button"
                  class="rounded-full bg-cover/18 px-3 py-1 font-medium text-cover"
                  @click="selectRightPanel('classical')"
                >
                  {{ t("classical.context.modeClassical") }}
                </button>
              </div>
            </div>
            <div v-if="classicalPanelActive" class="min-h-0 flex-1">
              <ClassicalContextPanel
                :track="displayTrack"
                :work-context="media.workContext"
                :loading="media.workContextLoading"
                :track-info-ready="trackInfoReady"
                @open-track-info="openTrackInfo"
              />
            </div>
          </div>

          <div
            class="absolute inset-y-0 right-0 px-2 md:pl-4 md:py-6 flex items-center"
            :class="[
              status.fullQueueOpen
                ? 'opacity-100 pointer-events-auto visible z-20'
                : 'opacity-0 pointer-events-none invisible z-0',
            ]"
            :style="{
              width: compactPlayer
                ? '100%'
                : fullscreenCover
                  ? '50%'
                  : `calc(100% - ${coverWidth})`,
            }"
          >
            <Transition
              enter-active-class="transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
              enter-from-class="opacity-0"
              leave-active-class="transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
              leave-to-class="opacity-0"
            >
              <div v-if="status.fullQueueOpen" class="w-full h-full">
                <QueuePanel @close="status.fullQueueOpen = false" />
              </div>
            </Transition>
          </div>
        </div>

        <div
          class="absolute bottom-0 inset-x-0 z-10 flex items-center justify-between px-3 py-2 transition-opacity duration-400 pb-[env(safe-area-inset-bottom,8px)]"
          :class="[
            compactPlayer
              ? 'flex-col gap-2'
              : 'flex-col md:flex-row gap-2 md:gap-4 md:px-4 md:py-0 md:h-20',
            portraitCoverVisible ? 'top-1/2' : '',
            immersive ? 'opacity-0 pointer-events-none' : 'opacity-100',
          ]"
          @mouseenter="onBarEnter"
          @mouseleave="onBarLeave"
        >
          <div
            v-if="portraitCoverVisible"
            class="flex min-h-0 w-full flex-1 flex-col overflow-y-auto"
          >
            <div class="my-auto w-full py-2">
              <PlayerData
                simple
                :track-info-ready="trackInfoReady"
                @open-track-info="openTrackInfo"
              />
            </div>
          </div>


          <div
            class="flex-1 min-w-0 items-center justify-start gap-2"
            :class="compactPlayer ? 'hidden' : 'hidden md:flex'"
          >
            <SButton type="cover" variant="ghost" size="large" circle @click="collapse">
              <template #icon><IconLucideChevronDown /></template>
            </SButton>
            <SButton
              type="cover"
              variant="ghost"
              size="large"
              circle
              :disabled="!hasTrack"
              @click="fav.toggle(displayTrack)"
            >
              <template #icon>
                <SIconSwap :active="fav.isLiked(displayTrack)">
                  <template #on><IconFavorite /></template>
                  <template #off><IconFavoriteOutline /></template>
                </SIconSwap>
              </template>
            </SButton>
            <SButton
              v-if="!isLocalTrack"
              type="cover"
              variant="ghost"
              size="large"
              circle
              :disabled="!hasTrack"
              :aria-label="t('comments.name')"
              @click="showComments"
            >
              <template #icon><IconLucideMessageCircle /></template>
            </SButton>
            <SButton
              v-if="displayTrack?.source === 'local' || displayTrack?.source === 'netease'"
              type="cover"
              variant="ghost"
              size="large"
              circle
              @click="displayTrack && openPicker([displayTrack])"
            >
              <template #icon><IconLucideListPlus /></template>
            </SButton>
            <SButton
              v-if="displayTrack?.source === 'local' && (displayTrack.path || displayTrack.cuePath)"
              type="cover"
              variant="ghost"
              size="large"
              circle
              :title="t('folder.openContaining')"
              @click="openDisplayTrackContainingFolder"
            >
              <template #icon><IconLucideFolderOpen /></template>
            </SButton>
            <SDropdownMenu
              v-if="canDownload"
              :items="downloadQualityItems"
              cover
              side="top"
              align="start"
              @select="onDownloadSelect"
            >
              <template #trigger>
                <SButton type="cover" variant="ghost" size="large" circle>
                  <template #icon><IconLucideDownload /></template>
                </SButton>
              </template>
            </SDropdownMenu>
          </div>

          <PlayerTransport class="w-full md:w-[clamp(320px,35%,480px)]" />


          <div
            class="items-center w-full pt-1 border-t border-t-solid border-t-cover/10"
            :class="[
              compactPlayer ? 'flex' : 'flex md:hidden',
              portraitPhone
                ? 'flex-wrap justify-center gap-x-3 gap-y-1'
                : 'justify-between',
            ]"
          >
            <div class="flex items-center gap-1">
              <SButton
                type="cover"
                variant="ghost"
                size="small"
                circle
                :disabled="!hasTrack"
                @click="fav.toggle(displayTrack)"
              >
                <template #icon>
                  <SIconSwap :active="fav.isLiked(displayTrack)">
                    <template #on><IconFavorite class="size-4" /></template>
                    <template #off><IconFavoriteOutline class="size-4" /></template>
                  </SIconSwap>
                </template>
              </SButton>
              <SButton
                v-if="!isLocalTrack"
                type="cover"
                variant="ghost"
                size="small"
                circle
                :disabled="!hasTrack"
                :aria-label="t('comments.name')"
                @click="showComments"
              >
                <template #icon><IconLucideMessageCircle class="size-4" /></template>
              </SButton>
              <SButton
                v-if="displayTrack?.source === 'local' || displayTrack?.source === 'netease'"
                type="cover"
                variant="ghost"
                size="small"
                circle
                @click="displayTrack && openPicker([displayTrack])"
              >
                <template #icon><IconLucideListPlus class="size-4" /></template>
              </SButton>
              <SButton
                v-if="
                  displayTrack?.source === 'local' && (displayTrack.path || displayTrack.cuePath)
                "
                type="cover"
                variant="ghost"
                size="small"
                circle
                :title="t('folder.openContaining')"
                @click="openDisplayTrackContainingFolder"
              >
                <template #icon><IconLucideFolderOpen class="size-4" /></template>
              </SButton>
              <SDropdownMenu
                v-if="canDownload"
                :items="downloadQualityItems"
                cover
                side="top"
                align="start"
                @select="onDownloadSelect"
              >
                <template #trigger>
                  <SButton type="cover" variant="ghost" size="small" circle>
                    <template #icon><IconLucideDownload class="size-4" /></template>
                  </SButton>
                </template>
              </SDropdownMenu>
            </div>
            <Toolbar cover />
          </div>


          <div
            class="flex-1 min-w-0 items-center justify-end"
            :class="compactPlayer ? 'hidden' : 'hidden md:flex'"
          >
            <Toolbar cover />
          </div>
        </div>
      </div>
    </Transition>
    <PlaylistPickerDialog v-model:open="pickerOpen" :mode="pickerMode" :tracks="pickerTracks" />
    <TrackInfoDialog v-model:open="trackInfoOpen" :request="trackInfoRequest" />
  </Teleport>
</template>

<style scoped>
.lyric-area {
  filter: drop-shadow(0px 4px 6px rgba(0, 0, 0, 0.2));
  mask: linear-gradient(
    180deg,
    hsla(0, 0%, 100%, 0) 0,
    hsla(0, 0%, 100%, 0.6) 5%,
    #fff 10%,
    #fff 75%,
    hsla(0, 0%, 100%, 0.6) 85%,
    hsla(0, 0%, 100%, 0)
  );
}

.cover-mask-top {
  background-image: linear-gradient(
    to bottom,
    rgba(0, 0, 0, 0.5) 0%,
    rgba(0, 0, 0, 0.44) 12%,
    rgba(0, 0, 0, 0.36) 25%,
    rgba(0, 0, 0, 0.27) 40%,
    rgba(0, 0, 0, 0.18) 55%,
    rgba(0, 0, 0, 0.1) 70%,
    rgba(0, 0, 0, 0.04) 85%,
    rgba(0, 0, 0, 0) 100%
  );
}

.cover-mask-bottom {
  background-image: linear-gradient(
    to top,
    rgba(0, 0, 0, 0.5) 0%,
    rgba(0, 0, 0, 0.44) 12%,
    rgba(0, 0, 0, 0.36) 25%,
    rgba(0, 0, 0, 0.27) 40%,
    rgba(0, 0, 0, 0.18) 55%,
    rgba(0, 0, 0, 0.1) 70%,
    rgba(0, 0, 0, 0.04) 85%,
    rgba(0, 0, 0, 0) 100%
  );
}

.lyric-credit-line {
  font-size: max(0.5em, 10px);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-start;
  text-align: left;
  width: 100%;
}

.lyric-credit {
  margin-left: 0.5em;
}
</style>
