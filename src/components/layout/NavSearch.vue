<script setup lang="ts">
import { useDataStore } from "@/stores/data";
import { useStatusStore } from "@/stores/status";
import { useCoreCapabilitiesStore } from "@/stores/coreCapabilities";
import { getHotSearches, type HotSearchItem } from "@/apis/search/hot";
import { getSearchSuggest, type SuggestData, type SuggestSimpleItem } from "@/apis/search/suggest";
import { songsByIds as getNeteaseSongsByIds } from "@/apis/song/netease";
import { formatCompact } from "@/utils/format";
import { navigateToAlbum, navigateToArtist, navigateToPlaylist } from "@/utils/navigate";
import { parseMusicLink, type LinkType } from "@/utils/link";
import type { Platform } from "@shared/types/platform";
import type { Track, TrackSource } from "@shared/types/player";
import * as player from "@/core/player";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideUser from "~icons/lucide/user";
import IconLucideDisc from "~icons/lucide/disc";
import IconLucideListMusic from "~icons/lucide/list-music";

const { t, locale } = useI18n();
const router = useRouter();
const data = useDataStore();
const status = useStatusStore();
const coreCapabilities = useCoreCapabilitiesStore();

const dialogOpen = computed({
  get: () => status.searchOpen,
  set: (value: boolean) => (status.searchOpen = value),
});
const searchQuery = ref("");

const trimmedQuery = computed(() => searchQuery.value.trim());

const parsedLink = computed(() => parseMusicLink(trimmedQuery.value));

const activePlatform = computed<Platform>(() =>
  coreCapabilities.supportsPlatform(status.searchPlatform) ? status.searchPlatform : "netease",
);

const hotItems = ref<HotSearchItem[]>([]);

const loadHot = async (): Promise<void> => {
  try {
    hotItems.value = await getHotSearches(activePlatform.value);
  } catch (err) {
    console.warn("[NavSearch] hot search failed:", err);
    hotItems.value = [];
  }
};

const EMPTY_SUGGEST: SuggestData = {
  songs: [],
  albums: [],
  artists: [],
  playlists: [],
  platform: "netease",
};
const suggest = ref<SuggestData>({ ...EMPTY_SUGGEST });

const loadSuggest = useDebounceFn(async (keyword: string) => {
  try {
    suggest.value = await getSearchSuggest(keyword, activePlatform.value);
  } catch (err) {
    console.warn("[NavSearch] suggest failed:", err);
  }
}, 300);

type SuggestKind = "song" | "artist" | "album" | "playlist";

interface SuggestEntry extends SuggestSimpleItem {
  track?: Track;
}

const suggestSections = computed(
  (): Array<{
    kind: SuggestKind;
    icon: unknown;
    label: string;
    items: SuggestEntry[];
  }> => {
    const current = suggest.value;
    const fallbackSource = current.platform;
    return [
      {
        kind: "song" as SuggestKind,
        icon: IconLucideMusic,
        label: t("search.tabs.songs"),
        items: current.songs.map<SuggestEntry>((song) => ({
          id: song.id,
          name: song.name,
          subtitle: [song.artist, song.album].filter(Boolean).join(" · ") || undefined,
          source: song.source ?? fallbackSource,
          track: song.track,
        })),
      },
      {
        kind: "artist" as SuggestKind,
        icon: IconLucideUser,
        label: t("search.tabs.artists"),
        items: current.artists,
      },
      {
        kind: "album" as SuggestKind,
        icon: IconLucideDisc,
        label: t("search.tabs.albums"),
        items: current.albums,
      },
      {
        kind: "playlist" as SuggestKind,
        icon: IconLucideListMusic,
        label: t("search.tabs.playlists"),
        items: current.playlists,
      },
    ].filter((sec) => sec.items.length > 0);
  },
);

const submit = (raw: string): void => {
  const word = raw.trim();
  if (!word) return;
  data.addSearchHistory(word);
  router.push({ name: "search", query: { q: word } });
  dialogOpen.value = false;
};

const onSubmit = (): void => submit(trimmedQuery.value);
const onPickKeyword = (keyword: string): void => submit(keyword);
const onRemoveHistory = (keyword: string): void => data.removeSearchHistory(keyword);
const onClearHistory = (): void => data.clearSearchHistory();

const navigateToResource = async (
  kind: SuggestKind | LinkType,
  id: string,
  source: TrackSource,
  name?: string,
): Promise<void> => {
  dialogOpen.value = false;
  switch (kind) {
    case "song":
      await playNeteaseSong(id);
      break;
    case "artist":
      navigateToArtist(name, { source, artistId: id });
      break;
    case "album":
      navigateToAlbum(name, { source, albumId: id });
      break;
    case "playlist":
      navigateToPlaylist(id, { source, name });
      break;
  }
};

const playNeteaseSong = async (id: string): Promise<void> => {
  try {
    const [track] = await getNeteaseSongsByIds([Number(id)]);
    if (track) await player.playNow(track);
  } catch (err) {
    console.warn("[NavSearch] play song failed:", err);
  }
};

const playSuggestSong = async (entry: SuggestEntry): Promise<void> => {
  if (entry.track) {
    try {
      await player.playNow(entry.track);
    } catch (err) {
      console.warn("[NavSearch] play suggested song failed:", err);
    }
    return;
  }
  await playNeteaseSong(entry.id);
};

const onPickSuggest = (kind: SuggestKind, entry: SuggestEntry): void => {
  if (trimmedQuery.value) data.addSearchHistory(trimmedQuery.value);
  if (kind === "song") {
    dialogOpen.value = false;
    void playSuggestSong(entry);
    return;
  }
  navigateToResource(kind, entry.id, entry.source ?? suggest.value.platform, entry.name);
};

const onPickLink = (): void => {
  const link = parsedLink.value;
  if (!link) return;
  navigateToResource(link.type, link.id, link.source);
};

const bodyRef = ref<HTMLElement | null>(null);
const bodyHeight = ref<number | null>(null);

useResizeObserver(bodyRef, (entries) => {
  if (bodyHeight.value === null) return;
  const next = entries[0]?.borderBoxSize?.[0]?.blockSize;
  if (next != null) bodyHeight.value = next;
});

const bodyStyle = computed(() =>
  bodyHeight.value !== null ? { height: `${bodyHeight.value}px` } : undefined,
);

const activeIndex = ref(-1);

const keyboardItems = computed(() => {
  const items: Array<{ id: string; action: () => void }> = [];
  if (trimmedQuery.value) {
    if (parsedLink.value) {
      items.push({ id: "parsed-link", action: onPickLink });
    }
    items.push({ id: "quick", action: onSubmit });
    for (const sec of suggestSections.value) {
      for (const entry of sec.items) {
        items.push({
          id: `${sec.kind}-${entry.id}`,
          action: () => onPickSuggest(sec.kind, entry),
        });
      }
    }
  } else {
    for (const word of data.searchHistory) {
      items.push({ id: `history-${word}`, action: () => onPickKeyword(word) });
    }
    hotItems.value
      .slice(0, 20)
      .forEach((item, idx) =>
        items.push({ id: `hot-${item.keyword}-${idx}`, action: () => onPickKeyword(item.keyword) }),
      );
  }
  return items;
});

watch(keyboardItems, () => {
  activeIndex.value = -1;
});

const isActive = (id: string) => {
  return activeIndex.value >= 0 && keyboardItems.value[activeIndex.value]?.id === id;
};

const scrollToActive = async () => {
  await nextTick();
  const id = keyboardItems.value[activeIndex.value]?.id;
  if (!id || !bodyRef.value) return;
  const safeId = id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const el = bodyRef.value.querySelector(`[data-search-id="${safeId}"]`) as HTMLElement;
  if (el) {
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
};

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    if (keyboardItems.value.length === 0) return;
    activeIndex.value = (activeIndex.value + 1) % keyboardItems.value.length;
    scrollToActive();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    if (keyboardItems.value.length === 0) return;
    activeIndex.value =
      (activeIndex.value - 1 + keyboardItems.value.length) % keyboardItems.value.length;
    scrollToActive();
  } else if (e.key === "Enter") {
    if (e.isComposing) return;
    e.preventDefault();
    if (activeIndex.value >= 0 && activeIndex.value < keyboardItems.value.length) {
      keyboardItems.value[activeIndex.value].action();
    } else {
      onSubmit();
    }
  }
};

const onMouseMove = () => {
  if (activeIndex.value !== -1) {
    activeIndex.value = -1;
  }
};

watch(trimmedQuery, (kw, prev) => {
  suggest.value = { ...EMPTY_SUGGEST };
  if (kw) {
    if (!prev) bodyHeight.value = 0;
    loadSuggest(kw);
  }
});

watch(activePlatform, () => {
  if (trimmedQuery.value) {
    suggest.value = { ...EMPTY_SUGGEST };
    loadSuggest(trimmedQuery.value);
  } else {
    hotItems.value = [];
    if (dialogOpen.value) void loadHot();
  }
});

watch(dialogOpen, (open) => {
  if (open) {
    searchQuery.value = "";
    loadHot();
  } else {
    bodyHeight.value = null;
    activeIndex.value = -1;
  }
});
</script>

<template>

  <div class="flex items-center gap-2 shrink-0">
    <div
      role="button"
      :aria-label="t('nav.searchPlaceholder')"
      class="w-10 sm:w-60 h-10 px-2.5 sm:px-4 cursor-pointer flex items-center justify-center sm:justify-start gap-2 rounded-full border border-solid bg-on-surface/3 border-on-surface/15 hover:bg-on-surface/10 hover:border-on-surface/25 transition-colors duration-250 select-none"
      @click="dialogOpen = true"
      @contextmenu.prevent="dialogOpen = true"
      @mousedown.prevent
    >
      <IconLucideSearch class="size-4 text-on-surface-variant/50 shrink-0" />
      <span class="hidden sm:inline flex-1 min-w-0 truncate text-base text-on-surface-variant/40">
        {{ t("nav.searchPlaceholder") }}
      </span>
    </div>
  </div>

  <SDialog
    v-model:open="dialogOpen"
    :closable="false"
    :content-style="{ padding: 0 }"
    width="min(560px, calc(100vw - 24px))"
    top="10vh"
  >
    <div class="flex flex-col">

      <div class="px-4 pt-4 pb-3">
        <NavSearchInput
          v-model="searchQuery"
          :placeholder="t('nav.searchPlaceholder')"
          @keydown="onKeydown"
        />
      </div>
      <div class="overflow-hidden transition-[height] duration-300 ease-out" :style="bodyStyle">
        <div
          ref="bodyRef"
          class="max-h-[65vh] overflow-y-auto px-4 pb-4 flex flex-col gap-4"
          @mousemove="onMouseMove"
        >
          <template v-if="trimmedQuery">

            <div class="flex flex-col gap-1.5">
              <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                <IconLucideZap class="size-4" />
                <span>{{ t("nav.searchSection.quick") }}</span>
              </div>

              <div
                v-if="parsedLink"
                class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                :class="{ 'bg-on-surface/5': isActive('parsed-link') }"
                data-search-id="parsed-link"
                @click="onPickLink"
              >
                <span class="flex-1 truncate text-sm text-on-surface">
                  {{ t(`nav.link.${parsedLink.type}`, { id: parsedLink.id }) }}
                </span>
                <IconLucideArrowRight class="size-4 shrink-0 text-on-surface-variant" />
              </div>

              <div
                class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                :class="{ 'bg-on-surface/5': isActive('quick') }"
                data-search-id="quick"
                @click="onSubmit"
              >
                <span class="flex-1 truncate text-sm text-on-surface">
                  {{ t("nav.searchGoto", { keyword: trimmedQuery }) }}
                </span>
                <IconLucideArrowRight class="size-4 shrink-0 text-on-surface-variant" />
              </div>
            </div>

            <div v-for="sec in suggestSections" :key="sec.kind" class="flex flex-col gap-1.5">
              <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                <component :is="sec.icon" class="size-4" />
                <span>{{ sec.label }}</span>
              </div>
              <div
                v-for="entry in sec.items"
                :key="entry.id"
                class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                :class="{ 'bg-on-surface/5': isActive(`${sec.kind}-${entry.id}`) }"
                :data-search-id="`${sec.kind}-${entry.id}`"
                @click="onPickSuggest(sec.kind, entry)"
              >
                <div class="flex-1 min-w-0 flex flex-col leading-tight">
                  <span class="truncate text-sm text-on-surface">{{ entry.name }}</span>
                  <span v-if="entry.subtitle" class="truncate text-xs text-on-surface-variant">
                    {{ entry.subtitle }}
                  </span>
                </div>
              </div>
            </div>
          </template>
          <template v-else>

            <div v-if="data.searchHistory.length > 0" class="flex flex-col gap-2">
              <div class="px-2 flex items-center justify-between">
                <div class="flex items-center gap-1.5 text-sm font-medium text-primary">
                  <IconLucideHistory class="size-4" />
                  <span>{{ t("nav.searchSection.history") }}</span>
                </div>
                <SButton variant="ghost" size="tiny" circle @click="onClearHistory">
                  <template #icon><IconLucideTrash2 /></template>
                </SButton>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <STag
                  v-for="word in data.searchHistory"
                  :key="word"
                  type="default"
                  round
                  closable
                  class="max-w-50 cursor-pointer hover:bg-on-surface/20 transition-colors duration-200"
                  :class="{ 'bg-on-surface/20': isActive(`history-${word}`) }"
                  :data-search-id="`history-${word}`"
                  @click="onPickKeyword(word)"
                  @close="onRemoveHistory(word)"
                >
                  <span class="truncate">{{ word }}</span>
                </STag>
              </div>
            </div>

            <div
              v-if="data.searchHistory.length === 0 && hotItems.length === 0"
              class="py-10 flex flex-col items-center justify-center gap-2 text-on-surface-variant/40"
            >
              <IconLucideSearch class="size-8" />
              <span class="text-xs">{{ t("nav.searchEmpty") }}</span>
            </div>

            <div v-if="hotItems.length > 0" class="flex flex-col gap-2">
              <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                <IconLucideFlame class="size-4" />
                <span>{{ t("nav.searchSection.hot") }}</span>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-2 gap-y-0.5">
                <div
                  v-for="(item, idx) in hotItems.slice(0, 20)"
                  :key="`${item.keyword}-${idx}`"
                  class="min-h-11 min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                  :class="{ 'bg-on-surface/5': isActive(`hot-${item.keyword}-${idx}`) }"
                  :data-search-id="`hot-${item.keyword}-${idx}`"
                  @click="onPickKeyword(item.keyword)"
                >
                  <span
                    class="shrink-0 w-5 text-center text-sm font-semibold tabular-nums text-on-surface-variant/50"
                  >
                    {{ idx + 1 }}
                  </span>
                  <div class="flex-1 min-w-0 flex flex-col leading-tight">
                    <span class="truncate text-sm text-on-surface">{{ item.keyword }}</span>
                    <span v-if="item.content" class="truncate text-xs text-on-surface-variant">
                      {{ item.content }}
                    </span>
                  </div>
                  <span
                    v-if="item.score"
                    class="shrink-0 text-xs tabular-nums text-on-surface-variant/50"
                  >
                    {{ formatCompact(item.score, locale) }}
                  </span>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>
  </SDialog>
</template>
