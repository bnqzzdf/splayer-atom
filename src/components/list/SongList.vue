<script setup lang="ts">
import { createReusableTemplate } from "@vueuse/core";
import type { AlbumWorkGroup } from "@shared/types/library";
import type { Artist, PlaybackContext, Track, TrackSource } from "@shared/types/player";
import type { CollectionType } from "@/types/collection";
import type { SongSortScope, SortField } from "@/types/list";
import { useSongSortPreference } from "@/composables/useSongSortPreference";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useTrackMenu } from "@/composables/useTrackMenu";
import { useMultiSelect } from "@/composables/useMultiSelect";
import { useDownload } from "@/composables/useDownload";
import { useFavorite } from "@/composables/useFavorite";
import { usePlaylistPicker } from "@/composables/usePlaylistPicker";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { formatTime } from "@/utils/time";
import { formatFileSize } from "@/utils/format";
import { isLosslessQuality, getQualityLabel } from "@/utils/quality";
import { navigateToAlbum, navigateToArtist } from "@/utils/navigate";
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import ClassicalMetadataEditorDialog from "@/components/modals/ClassicalMetadataEditorDialog.vue";
import * as player from "@/core/player";
import IconArrowDown from "~icons/lucide/arrow-down";
import IconArrowUp from "~icons/lucide/arrow-up";
import IconArrowUpDown from "~icons/lucide/arrow-up-down";
import IconArrowUpAz from "~icons/lucide/arrow-up-az";
import IconLucideListEnd from "~icons/lucide/list-end";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideListPlus from "~icons/lucide/list-plus";
import IconLucideListMinus from "~icons/lucide/list-minus";
import IconLucideDownload from "~icons/lucide/download";
import IconLucideArrowLeftRight from "~icons/lucide/arrow-left-right";
import IconLucidePencil from "~icons/lucide/pencil";
import IconLucideX from "~icons/lucide/x";
import IconLucideCloud from "~icons/lucide/cloud";
import IconLucideCloudOff from "~icons/lucide/cloud-off";
import IconLucideMoreHorizontal from "~icons/lucide/more-horizontal";
import IconFavorite from "~icons/material-symbols/favorite-rounded";
import IconFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";

const props = withDefaults(
  defineProps<{
    items: Track[];
    searchQuery?: string;
    showIndex?: boolean;
    showAlbum?: boolean;
    showDuration?: boolean;
    showSize?: boolean;
    enableSort?: boolean;
    sortScope?: SongSortScope;
    groupByDisc?: boolean;
    groupByWork?: boolean;
    workGroups?: AlbumWorkGroup[];
    discSubtitles?: Record<number, string>;
    allowWorkReorder?: boolean;
    allowTrackReorder?: boolean;
    source?: TrackSource;
    collectionType?: CollectionType;
    collectionId?: string;
    playbackContext?: PlaybackContext;
    canRemove?: boolean;
    hasMore?: boolean;
    loadingMore?: boolean;
    scrollableHeader?: boolean;
  }>(),
  {
    searchQuery: "",
    showIndex: true,
    showAlbum: true,
    showDuration: true,
    showSize: false,
    enableSort: false,
    sortScope: undefined,
    groupByDisc: false,
    groupByWork: false,
    workGroups: undefined,
    discSubtitles: undefined,
    allowWorkReorder: false,
    allowTrackReorder: false,
    source: "local",
    collectionType: undefined,
    collectionId: undefined,
    playbackContext: undefined,
    canRemove: true,
    hasMore: false,
    loadingMore: false,
    scrollableHeader: false,
  },
);

const [DefineListHeader, ListHeader] = createReusableTemplate({ inheritAttrs: false });

const { t } = useI18n();
const media = useMediaStore();
const status = useStatusStore();
const settings = useSettingsStore();
const fav = useFavorite();

const { isDesktop, isMobile } = useResponsiveLayout();
const { isFloatingBar: isFloatingPlayerBar, PLAYER_BAR_GAP } = useFloatingPlayerBar();

const listPaddingBottom = computed(() =>
  isDesktop.value ? (isFloatingPlayerBar.value ? PLAYER_BAR_GAP : 80) : 16,
);

const textCollator = new Intl.Collator(undefined, {
  usage: "sort",
  sensitivity: "base",
  numeric: true,
});

const playingId = computed(() => media.track?.id);

const isAlbumLinkable = (item: Track): boolean => {
  if (!item.album?.name) return false;
  return item.source === "local" || !!item.album.id;
};

const isArtistLinkable = (item: Track, artist: Artist): boolean => {
  if (!artist.name) return false;
  return item.source === "local" || !!artist.id;
};

const goArtist = (item: Track, artist: Artist): void => {
  if (!isArtistLinkable(item, artist)) return;
  navigateToArtist(artist.name, { source: item.source, artistId: artist.id });
};

const goAlbum = (item: Track): void => {
  if (!isAlbumLinkable(item)) return;
  navigateToAlbum(item.album?.name, { source: item.source, albumId: item.album?.id });
};

const { sortField, sortOrder } = useSongSortPreference(toRef(props, "sortScope"));
const compact = computed(() => settings.appearance.songListDensity === "compact");
const itemHeight = computed(() => (compact.value ? 56 : 88));
const actionSize = computed(() => (compact.value ? (isMobile.value ? 44 : 32) : 28));

const sortFieldLabelKeyMap: Record<SortField, string> = {
  none: "songList.sort.default",
  title: "songList.sort.byTitle",
  artist: "songList.sort.byArtist",
  album: "songList.sort.byAlbum",
  path: "songList.sort.byPath",
  duration: "songList.sort.byDuration",
  size: "songList.sort.bySize",
  mtime: "songList.sort.byMtime",
  ctime: "songList.sort.byCtime",
  track: "songList.sort.byTrack",
};

const sortTitleText = computed(() => {
  if (!props.enableSort) return t("songList.title");
  if (sortField.value === "none") return t("songList.title");
  const arrow = sortOrder.value === "asc" ? "↑" : "↓";
  return `${t("songList.title")}（ ${t(sortFieldLabelKeyMap[sortField.value])} ${arrow} ）`;
});

const filteredItems = computed(() => {
  const query = props.searchQuery.trim().toLowerCase();
  if (!query) return props.items;
  return props.items.filter((track) => {
    const title = (track.title ?? "").toLowerCase();
    const artists = (track.artists ?? [])
      .map((artist) => (artist.name ?? "").toLowerCase())
      .join(" ");
    const album = track.album?.name?.toLowerCase() ?? "";
    const classical = [
      track.composer,
      track.workTitle,
      track.movementTitle,
      track.conductor,
      track.ensemble,
      track.discSubtitle,
      track.catalogNumber,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return (
      title.includes(query) ||
      artists.includes(query) ||
      album.includes(query) ||
      classical.includes(query)
    );
  });
});

const sortedItems = computed(() => {
  if (!props.enableSort || sortField.value === "none") return filteredItems.value;
  const result = [...filteredItems.value];
  const field = sortField.value;
  const direction = sortOrder.value === "asc" ? 1 : -1;

  const toArtistText = (track: Track): string => track.artists.map((a) => a.name).join(" / ");
  const toAlbumText = (track: Track): string => track.album?.name ?? "";
  const toPathText = (track: Track): string => track.path ?? "";

  const compare = (a: Track, b: Track): number => {
    let value = 0;
    if (field === "title") value = textCollator.compare(a.title, b.title);
    else if (field === "artist") value = textCollator.compare(toArtistText(a), toArtistText(b));
    else if (field === "album") value = textCollator.compare(toAlbumText(a), toAlbumText(b));
    else if (field === "path") value = textCollator.compare(toPathText(a), toPathText(b));
    else if (field === "duration") value = a.duration - b.duration;
    else if (field === "size") value = (a.fileSize ?? 0) - (b.fileSize ?? 0);
    else if (field === "mtime") value = (a.mtime ?? 0) - (b.mtime ?? 0);
    else if (field === "ctime") value = (a.ctime ?? 0) - (b.ctime ?? 0);
    else {
      const discDiff = discNumber(a) - discNumber(b);
      value = discDiff !== 0 ? discDiff : (a.track ?? 0) - (b.track ?? 0);
    }
    if (value !== 0) return value * direction;
    const fallback = textCollator.compare(a.title, b.title);
    if (fallback !== 0) return fallback;
    return textCollator.compare(a.id, b.id);
  };

  result.sort(compare);
  return result;
});

const discNumber = (track: Track): number =>
  Number.isInteger(track.disc) && (track.disc ?? 0) > 0 ? track.disc! : 1;

const showDiscGroups = computed(() => {
  if (!props.groupByDisc || (props.enableSort && sortField.value !== "none")) return false;
  return new Set(props.items.map(discNumber)).size > 1;
});

const showWorkGroups = computed(
  () =>
    props.groupByWork &&
    !!props.workGroups?.length &&
    (!props.enableSort || sortField.value === "none"),
);

const useVariableRowHeight = computed(() => showDiscGroups.value || showWorkGroups.value);

const trackWorkMap = computed(() => {
  const map = new Map<string, AlbumWorkGroup>();
  if (!showWorkGroups.value || !props.workGroups) return map;
  for (const group of props.workGroups) {
    for (const trackId of group.trackIds) {
      map.set(trackId, group);
    }
  }
  return map;
});

const discStatsMap = computed(() => {
  const map = new Map<number, { count: number; durationMs: number; subtitle?: string }>();
  if (!showDiscGroups.value) return map;
  for (const track of sortedItems.value) {
    const disc = discNumber(track);
    const current = map.get(disc) ?? {
      count: 0,
      durationMs: 0,
      subtitle: props.discSubtitles?.[disc] || track.discSubtitle,
    };
    current.count += 1;
    current.durationMs += Math.max(0, track.duration || 0);
    if (!current.subtitle && track.discSubtitle) current.subtitle = track.discSubtitle;
    map.set(disc, current);
  }
  return map;
});

const isDiscStart = (index: number): boolean => {
  if (!showDiscGroups.value) return false;
  const current = sortedItems.value[index];
  if (!current) return false;
  const previous = sortedItems.value[index - 1];
  return !previous || discNumber(previous) !== discNumber(current);
};

const discHeaderInfo = (track: Track) => {
  const disc = discNumber(track);
  const stats = discStatsMap.value.get(disc);
  return {
    disc,
    subtitle: stats?.subtitle ?? props.discSubtitles?.[disc] ?? track.discSubtitle,
    count: stats?.count ?? 0,
    durationMs: stats?.durationMs ?? 0,
  };
};

const workForTrack = (track: Track): AlbumWorkGroup | undefined => trackWorkMap.value.get(track.id);

const workStartAt = (index: number): AlbumWorkGroup | null => {
  if (!showWorkGroups.value) return null;
  const current = sortedItems.value[index];
  if (!current) return null;
  const group = trackWorkMap.value.get(current.id);
  if (!group) return null;
  const previous = sortedItems.value[index - 1];
  if (!previous) return group;
  if (showDiscGroups.value && discNumber(previous) !== discNumber(current)) return group;
  return trackWorkMap.value.get(previous.id)?.id === group.id ? null : group;
};

const canReorderNow = computed(
  () =>
    !batch.active.value &&
    !props.searchQuery.trim() &&
    (!props.enableSort || sortField.value === "none"),
);

const canMoveWork = (group: AlbumWorkGroup, direction: "up" | "down"): boolean => {
  if (!props.allowWorkReorder || !canReorderNow.value) return false;
  const firstIdx = sortedItems.value.findIndex((t) => t.id === group.trackIds[0]);
  if (firstIdx < 0) return false;
  if (direction === "up") return firstIdx > 0;
  return firstIdx + group.trackIds.length < sortedItems.value.length;
};

const canMoveTrack = (index: number, direction: "up" | "down"): boolean => {
  if (!props.allowTrackReorder || !canReorderNow.value) return false;
  return direction === "up" ? index > 0 : index < sortedItems.value.length - 1;
};

const formatMovementDisplayTitle = (track: Track, inWork: boolean): string => {
  if (!inWork) return track.title;
  const movement = track.movementTitle?.trim();
  if (movement) return movement;
  return track.title;
};

const suppressRowCover = (inWork: boolean): boolean => inWork && !props.showAlbum;

const displayIndex = (track: Track, index: number): number => {
  if (showWorkGroups.value && trackWorkMap.value.has(track.id)) {
    if (Number.isInteger(track.movementNumber) && (track.movementNumber ?? 0) > 0) {
      return track.movementNumber!;
    }
  }
  return (showDiscGroups.value || showWorkGroups.value) &&
    Number.isInteger(track.track) &&
    (track.track ?? 0) > 0
    ? track.track!
    : index + 1;
};

const playingIndex = computed(() => {
  if (!playingId.value) return -1;
  return sortedItems.value.findIndex((track) => track.id === playingId.value);
});

const virtualListRef = shallowRef<SVirtualListExposed | null>(null);

const scrollToPlaying = (): void => {
  if (playingIndex.value >= 0) virtualListRef.value?.scrollToIndex(playingIndex.value);
};

const scrollTop = ref(0);

const canScrollTop = computed(() => scrollTop.value > 100);

const onScroll = (event: Event): void => {
  scrollTop.value = (event.target as HTMLElement).scrollTop;
  emit("scroll", event);
};

const batch = useMultiSelect(sortedItems, {
  source: computed(() => props.source),
  collectionType: computed(() => props.collectionType),
  collectionId: computed(() => props.collectionId),
  canRemove: computed(() => props.canRemove),
  playbackContext: computed(() => props.playbackContext),
  onChanged: (removedIds) => emit("change", removedIds),
});
const { deleteConfirmOpen, deleteDialogTitle, deleteDialogContent } = batch;

const {
  open: pickerOpen,
  tracks: pickerTracks,
  mode: pickerMode,
  openPicker,
} = usePlaylistPicker();

const tagEditorOpen = ref(false);
const tagEditorTrack = shallowRef<Track | null>(null);
const classicalEditorOpen = ref(false);
const classicalEditorTracks = shallowRef<Track[]>([]);

const openBatchClassicalEditor = (): void => {
  if (batch.selectedItems.value.length === 0) return;
  classicalEditorTracks.value = [...batch.selectedItems.value];
  classicalEditorOpen.value = true;
};

const handleBatchMetadataSaved = (): void => {
  batch.exit();
  emit("metadataSaved");
};

const { enqueue: enqueueDownload } = useDownload();

const contextTrack = shallowRef<Track | undefined>();
const { items: contextMenuItems, handleSelect: onContextMenu } = useTrackMenu(contextTrack, {
  collectionType: props.collectionType,
  canRemove: props.canRemove,
  playbackContext: computed(() => props.playbackContext),
  onAddToPlaylist: (track) => openPicker([track]),
  onRemove: (track) => batch.requestDelete([track], "remove"),
  onRemoveFromCloud: (track) => batch.requestDelete([track], "cloud"),
  onEditTags: (track) => {
    tagEditorTrack.value = track;
    tagEditorOpen.value = true;
  },
  onDownload: (track, quality) => void enqueueDownload(track, { quality }),
});

const onListContextMenu = (event: MouseEvent): void => {
  const target = event.target as HTMLElement | null;
  if (!target?.closest("[data-song-item]")) {
    event.preventDefault();
    event.stopPropagation();
  }
};

const emit = defineEmits<{
  scroll: [event: Event];
  reachBottom: [];
  change: [removedIds: string[]];
  playWork: [group: AlbumWorkGroup, action: "replace" | "play-next" | "append"];
  playDisc: [disc: number];
  moveWork: [group: AlbumWorkGroup, direction: "up" | "down"];
  moveTrack: [index: number, direction: "up" | "down"];
  metadataSaved: [];
}>();

onActivated(batch.exit);

defineExpose({
  enterBatch: batch.enter,
});
</script>

<template>
  <div class="relative h-full" @contextmenu.capture="onListContextMenu">
    <SContextMenu :items="contextMenuItems" @select="onContextMenu">
      <template #header>
        <div v-if="contextTrack">
          <div class="flex items-center gap-1.5 px-1 py-1">
            <SImg :src="contextTrack.cover" class="size-9 rounded-md shrink-0" />
            <div class="flex-1 min-w-0">
              <div class="text-xs font-medium truncate">
                {{ contextTrack.title }}
              </div>
              <div class="text-[11px] text-on-surface-variant/60 truncate">
                {{ contextTrack.artists.map((a) => a.name).join(" / ") }}
              </div>
            </div>
          </div>
        </div>
      </template>
      <DefineListHeader>
        <slot name="topInfo" />

        <div class="pr-1.5">

          <div
            v-if="batch.active.value"
            class="flex items-center flex-wrap gap-1.5 sm:gap-2 pl-3 pr-3 mx-3 min-h-10 py-1 text-sm"
          >
            <div v-if="showIndex" class="w-8 shrink-0 flex items-center justify-center">
              <SCheckbox
                :checked="batch.isAllSelected.value"
                :indeterminate="batch.isPartial.value"
                size="small"
                @update:checked="batch.toggleSelectAll"
                @click.stop
              />
            </div>
            <span class="text-on-surface-variant tabular-nums shrink-0">
              {{ t("songList.batch.selected", { count: batch.selectedCount.value }) }}
            </span>
            <SDivider vertical />
            <SButton
              variant="ghost"
              size="small"
              :disabled="batch.selectedCount.value === 0"
              @click="batch.invertSelection"
            >
              <template #icon><IconLucideArrowLeftRight class="size-3.5" /></template>
              <span>{{ t("songList.batch.invert") }}</span>
            </SButton>
            <SButton
              variant="ghost"
              size="small"
              :disabled="batch.selectedCount.value === 0"
              @click="batch.addToQueue"
            >
              <template #icon><IconLucideListEnd class="size-3.5" /></template>
              <span>{{ t("songList.batch.addToQueue") }}</span>
            </SButton>
            <SButton
              v-if="source !== 'local' && settings.system.download.enabled"
              variant="ghost"
              size="small"
              :disabled="batch.selectedCount.value === 0"
              @click="batch.batchDownload"
            >
              <template #icon><IconLucideDownload class="size-3.5" /></template>
              <span>{{ t("songList.batch.download") }}</span>
            </SButton>
            <SButton
              v-if="source === 'local'"
              variant="ghost"
              size="small"
              :disabled="batch.selectedCount.value === 0"
              @click="openBatchClassicalEditor"
            >
              <template #icon><IconLucidePencil class="size-3.5" /></template>
              <span>{{ t("classical.editor.batchAction") }}</span>
            </SButton>
            <SButton
              v-if="source === 'local' || source === 'netease'"
              variant="ghost"
              size="small"
              :disabled="batch.selectedCount.value === 0"
              @click="openPicker(batch.selectedItems.value)"
            >
              <template #icon><IconLucideListPlus class="size-3.5" /></template>
              <span>{{ t("collection.addTo", { type: t("collection.playlist") }) }}</span>
            </SButton>
            <SButton
              v-if="batch.canRemove.value"
              variant="ghost"
              size="small"
              :disabled="batch.selectedCount.value === 0"
              @click="batch.batchRemove"
            >
              <template #icon><IconLucideListMinus class="size-3.5" /></template>
              <span>
                {{ t("collection.removeFrom", { type: batch.collectionTypeLabel.value }) }}
              </span>
            </SButton>
            <SButton
              v-if="batch.canRemoveFromCloud.value"
              type="error"
              variant="ghost"
              size="small"
              :disabled="batch.selectedCount.value === 0"
              @click="batch.batchRemoveFromCloud"
            >
              <template #icon><IconLucideCloudOff class="size-3.5" /></template>
              <span>{{ t("cloud.removeAction") }}</span>
            </SButton>
            <SDivider vertical />
            <SButton variant="ghost" size="small" @click="batch.exit">
              <template #icon><IconLucideX class="size-3.5" /></template>
              <span>{{ t("songList.batch.exit") }}</span>
            </SButton>
          </div>

          <div
            v-else
            class="flex items-center gap-3 pl-2 pr-3 mx-2 sm:pl-3 sm:pr-6 sm:mx-3 h-8 sm:h-10 text-sm text-on-surface-variant/60"
          >
            <div v-if="showIndex" class="w-8 shrink-0 flex items-center justify-center">
              <span>#</span>
            </div>
            <div class="flex-1 min-w-0 flex items-center gap-3">
              <div
                class="min-w-0"
                :class="$slots.headerActions ? 'shrink-0 max-w-[min(50%,28rem)]' : 'flex-1'"
              >
                <SPopover
                  v-if="enableSort"
                  :side-offset="6"
                  trigger="click"
                  side="bottom"
                  align="start"
                  block
                >
                  <template #trigger>
                    <div
                      class="w-full h-full px-1.5 py-1 rounded-md cursor-pointer transition-colors hover:bg-on-surface/8"
                    >
                      {{ sortTitleText }}
                    </div>
                  </template>
                  <div class="w-60 flex flex-col gap-3 text-sm">
                    <div class="flex items-center gap-2 text-xs">
                      <IconArrowUpDown class="size-3.5" />
                      <span>{{ t("songList.sort.mode") }}</span>
                    </div>
                    <SRadioGroup v-model:value="sortField" size="small">
                      <SRadio value="none" :label="t('songList.sort.default')" />
                      <SRadio value="title" :label="t('songList.sort.byTitle')" />
                      <SRadio value="artist" :label="t('songList.sort.byArtist')" />
                      <SRadio value="album" :label="t('songList.sort.byAlbum')" />
                      <SRadio value="path" :label="t('songList.sort.byPath')" />
                      <SRadio value="duration" :label="t('songList.sort.byDuration')" />
                      <SRadio value="size" :label="t('songList.sort.bySize')" />
                      <SRadio value="mtime" :label="t('songList.sort.byMtime')" />
                      <SRadio value="ctime" :label="t('songList.sort.byCtime')" />
                      <SRadio value="track" :label="t('songList.sort.byTrack')" />
                    </SRadioGroup>

                    <div class="h-px bg-outline-variant/25" />

                    <div class="flex items-center gap-2 text-xs">
                      <IconArrowUpAz class="size-3.5" />
                      <span>{{ t("songList.sort.order") }}</span>
                    </div>
                    <SRadioGroup
                      v-model:value="sortOrder"
                      size="small"
                      :disabled="sortField === 'none'"
                    >
                      <SRadio value="asc" :label="t('songList.sort.asc')" />
                      <SRadio value="desc" :label="t('songList.sort.desc')" />
                    </SRadioGroup>
                  </div>
                </SPopover>
                <div v-else class="w-full h-full px-1.5 py-1">
                  {{ t("songList.title") }}
                </div>
              </div>
              <slot name="headerActions" />
              <div v-if="$slots.headerActions" class="min-w-4 flex-1" />
            </div>
            <div v-if="showAlbum" class="hidden md:block flex-1 min-w-0">
              {{ t("songList.album") }}
            </div>
            <div class="w-7 shrink-0 text-center whitespace-nowrap">
              {{ t("songList.actions") }}
            </div>
            <div class="w-7 shrink-0" />
            <div v-if="showDuration" class="hidden sm:block w-16 shrink-0 text-center">
              {{ t("songList.duration") }}
            </div>
            <div v-if="showSize" class="hidden md:block w-16 shrink-0 text-center">
              {{ t("songList.size") }}
            </div>
          </div>
        </div>
      </DefineListHeader>
      <SVirtualList
        ref="virtualListRef"
        :items="sortedItems"
        :item-height="itemHeight"
        :padding-bottom="listPaddingBottom"
        :get-item-key="(item: Track) => item.id"
        :item-fixed="!useVariableRowHeight"
        :keep-header-on-empty="!!searchQuery || scrollableHeader"
        height="100%"
        @scroll="onScroll"
        @reach-bottom="emit('reachBottom')"
      >

        <template #empty>
          <div
            v-if="searchQuery"
            class="flex flex-col items-center gap-2 text-on-surface-variant/40"
          >
            <IconLucideSearchX class="size-8" />
            <span class="text-sm">{{ t("songList.noResults") }}</span>
          </div>
        </template>

        <template v-if="!scrollableHeader" #header>
          <ListHeader />
        </template>

        <template v-if="scrollableHeader" #scrollHeader>
          <slot name="scrollHeader" />
        </template>

        <template v-if="scrollableHeader" #stickyHeader>
          <div class="bg-surface/95 backdrop-blur-sm">
            <ListHeader />
          </div>
        </template>

        <template #default="{ item, index }: { item: Track; index: number }">
          <div class="px-3" :class="compact ? 'pb-2' : 'pb-3'">
            <div
              v-if="isDiscStart(index)"
              class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2 pb-1.5"
              :class="index > 0 ? 'mt-2 border-0 border-t border-solid border-on-surface/10 pt-3' : ''"
            >
              <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span class="shrink-0 text-sm font-semibold text-on-surface">
                  {{ t("songList.disc", { number: discHeaderInfo(item).disc }) }}
                </span>
                <span
                  v-if="discHeaderInfo(item).subtitle"
                  class="min-w-0 text-sm text-on-surface-variant line-clamp-1"
                  :title="discHeaderInfo(item).subtitle"
                >
                  {{ discHeaderInfo(item).subtitle }}
                </span>
                <span class="shrink-0 text-xs tabular-nums text-on-surface-variant/55">
                  {{ t("common.totalSongs", { count: discHeaderInfo(item).count }) }}
                  <template v-if="discHeaderInfo(item).durationMs > 0">
                    · {{ formatTime(discHeaderInfo(item).durationMs) }}
                  </template>
                </span>
              </div>
              <SButton
                v-if="!batch.active.value"
                variant="ghost"
                size="tiny"
                round
                class="shrink-0"
                @click.stop="emit('playDisc', discHeaderInfo(item).disc)"
              >
                <template #icon><IconLucidePlay class="size-3.5" /></template>
                {{ t("classical.playDisc") }}
              </SButton>
            </div>

            <div
              v-if="workStartAt(index)"
              class="mt-1.5 mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-solid border-primary/18 bg-primary/6 px-3.5 py-2.5"
            >
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span
                    v-if="workStartAt(index)?.composer"
                    class="text-xs font-semibold text-primary"
                  >
                    {{ workStartAt(index)?.composer }}
                  </span>
                  <STag
                    v-if="workStartAt(index)?.catalogNumber"
                    type="primary"
                    size="small"
                    round
                  >
                    {{ workStartAt(index)?.catalogNumber }}
                  </STag>
                  <span class="text-xs tabular-nums text-on-surface-variant/60">
                    {{
                      t("classical.movementsCount", {
                        count: workStartAt(index)?.trackIds.length ?? 0,
                      })
                    }}
                    <template v-if="(workStartAt(index)?.durationMs ?? 0) > 0">
                      · {{ formatTime(workStartAt(index)!.durationMs) }}
                    </template>
                  </span>
                </div>
                <div class="mt-0.5 text-sm sm:text-base font-semibold leading-snug text-on-surface line-clamp-2 break-words">
                  {{ workStartAt(index)?.title }}
                </div>
              </div>
              <div v-if="!batch.active.value" class="flex shrink-0 items-center gap-1">
                <SButton
                  type="primary"
                  variant="secondary"
                  size="small"
                  round
                  @click.stop="emit('playWork', workStartAt(index)!, 'replace')"
                >
                  <template #icon><IconLucidePlay class="size-3.5" /></template>
                  {{ t("classical.playWork") }}
                </SButton>
                <SButton
                  variant="ghost"
                  size="small"
                  circle
                  :title="t('classical.playWorkNext')"
                  @click.stop="emit('playWork', workStartAt(index)!, 'play-next')"
                >
                  <template #icon><IconLucideListEnd class="size-4" /></template>
                </SButton>
                <SButton
                  variant="ghost"
                  size="small"
                  circle
                  :title="t('classical.queueWork')"
                  @click.stop="emit('playWork', workStartAt(index)!, 'append')"
                >
                  <template #icon><IconLucideListMusic class="size-4" /></template>
                </SButton>
                <template v-if="allowWorkReorder && canReorderNow">
                  <SButton
                    variant="ghost"
                    size="small"
                    circle
                    :disabled="!canMoveWork(workStartAt(index)!, 'up')"
                    :title="t('classical.playlist.moveUp')"
                    @click.stop="emit('moveWork', workStartAt(index)!, 'up')"
                  >
                    <template #icon><IconArrowUp class="size-3.5" /></template>
                  </SButton>
                  <SButton
                    variant="ghost"
                    size="small"
                    circle
                    :disabled="!canMoveWork(workStartAt(index)!, 'down')"
                    :title="t('classical.playlist.moveDown')"
                    @click.stop="emit('moveWork', workStartAt(index)!, 'down')"
                  >
                    <template #icon><IconArrowDown class="size-3.5" /></template>
                  </SButton>
                </template>
              </div>
            </div>

            <div
              data-song-item
              class="group flex items-center rounded-xl cursor-pointer border-2 border-solid transition-[background-color,border-color] duration-200"
              :class="[
                workForTrack(item)
                  ? [
                      'ml-3 sm:ml-6 border-l-primary/35',
                      compact ? 'gap-2 pl-2 pr-3 min-h-11 py-1.5' : 'gap-3 pl-3 pr-5 min-h-14 py-2',
                    ]
                  : compact
                    ? 'gap-2 pl-2 pr-3 h-12'
                    : 'gap-3 pl-3 pr-6 h-19',
                batch.active.value
                  ? batch.selectedIds.value.has(item.id)
                    ? 'bg-primary/10 border-primary/30'
                    : 'bg-surface-panel border-primary/12 hover:border-primary/20 hover:bg-on-surface/5'
                  : playingId === item.id
                    ? 'bg-primary/16 border-primary/40'
                    : 'bg-surface-panel border-primary/12 hover:border-primary/30 hover:bg-on-surface/8 active:bg-on-surface/12',
              ]"
              @click="
                batch.active.value
                  ? batch.toggle(item.id)
                  : player.playFrom(sortedItems, index, props.playbackContext)
              "
              @contextmenu="contextTrack = item"
            >

              <div
                v-if="showIndex"
                class="w-8 shrink-0 flex items-center justify-center relative"
                :class="
                  batch.active.value
                    ? ''
                    : playingId === item.id
                      ? 'text-primary'
                      : 'text-on-surface-variant'
                "
                @click.stop="
                  batch.active.value
                    ? batch.toggle(item.id)
                    : playingId === item.id
                      ? player.togglePlay()
                      : player.playNow(item, props.playbackContext)
                "
              >

                <SCheckbox
                  v-if="batch.active.value"
                  :checked="batch.selectedIds.value.has(item.id)"
                  size="small"
                  @update:checked="batch.toggle(item.id)"
                  @click.stop
                />

                <template v-else>
                  <span
                    v-if="playingId !== item.id"
                    class="text-sm font-bold tabular-nums group-hover:opacity-0 transition-opacity duration-300"
                  >
                    {{ displayIndex(item, index) }}
                  </span>
                  <IconLucideMusic
                    v-else
                    class="size-5 group-hover:opacity-0 transition-opacity duration-300"
                  />
                  <div
                    class="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-[opacity,transform] duration-300 group-hover:scale-100 scale-80 cursor-pointer"
                  >
                    <IconLucidePause
                      v-if="playingId === item.id && status.isPlaying"
                      class="size-5"
                    />
                    <IconLucidePlay v-else class="size-5" />
                  </div>
                </template>
              </div>

              <div class="flex-1 min-w-0 flex items-center" :class="compact ? 'gap-2' : 'gap-3'">
                <SImg
                  v-if="!suppressRowCover(!!workForTrack(item))"
                  :src="item.cover"
                  class="rounded-lg shrink-0"
                  :class="compact ? 'size-9' : 'size-12'"
                />
                <div class="flex-1 min-w-0">
                  <div class="flex items-baseline gap-1.5 min-w-0">
                    <span
                      class="font-medium"
                      :class="[
                        workForTrack(item) ? 'line-clamp-2 break-words leading-snug' : 'truncate',
                        compact ? 'text-sm' : 'text-base',
                        playingId === item.id ? 'text-primary' : '',
                      ]"
                    >
                      {{ formatMovementDisplayTitle(item, !!workForTrack(item)) }}
                    </span>
                    <IconLucideCloud
                      v-if="item.cloud"
                      class="size-3.5 shrink-0 self-center"
                      :class="
                        playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant/60'
                      "
                    />
                    <span
                      v-if="item.comment && settings.preset.showSubtitle"
                      class="flex-1 min-w-0 truncate"
                      :class="[
                        compact ? 'text-sm' : 'text-base',
                        playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant/60',
                      ]"
                    >
                      ({{ item.comment }})
                    </span>
                  </div>
                  <div
                    class="truncate flex items-center gap-1"
                    :class="[
                      compact ? 'text-xs mt-0.5' : 'text-sm mt-1',
                      playingId === item.id ? 'text-primary/70' : 'text-on-surface-variant',
                    ]"
                  >
                    <span
                      v-if="item.quality && !settings.preset.hideQualityTag"
                      class="shrink-0 px-1 rounded text-[10px] leading-[18px] font-bold border border-solid"
                      :class="
                        isLosslessQuality(item.quality)
                          ? 'text-amber-500 border-amber-500/40'
                          : 'text-on-surface-variant border-on-surface-variant/40'
                      "
                    >
                      {{ getQualityLabel(item.quality) }}
                    </span>
                    <span
                      v-if="item.fee === 1 && !settings.preset.hideVipTag"
                      class="shrink-0 px-1 rounded text-[10px] leading-[18px] font-bold border border-solid text-red-400 border-red-400/40"
                    >
                      VIP
                    </span>
                    <span
                      v-else-if="item.fee === 4 && !settings.preset.hideVipTag"
                      class="shrink-0 px-1 rounded text-[10px] leading-[18px] font-bold border border-solid text-red-400 border-red-400/40"
                    >
                      EP
                    </span>
                    <span class="truncate">
                      <template v-for="(artist, i) in item.artists" :key="artist.id ?? i">
                        <span
                          class="transition-opacity"
                          :class="
                            isArtistLinkable(item, artist)
                              ? 'cursor-pointer hover:opacity-70'
                              : 'opacity-50'
                          "
                          @click.stop="goArtist(item, artist)"
                        >
                          {{ artist.name }}
                        </span>
                        <span v-if="i < item.artists.length - 1" class="mx-0.5 opacity-50">/</span>
                      </template>
                      <span v-if="!item.artists?.length" class="opacity-50">
                        {{ t("playlist.unknownArtist") }}
                      </span>

                      <template v-if="showAlbum && item.album?.name">
                        <span class="md:hidden mx-1 opacity-40">·</span>
                        <span
                          class="md:hidden transition-opacity opacity-70"
                          :class="
                            isAlbumLinkable(item) ? 'cursor-pointer hover:opacity-90' : 'opacity-50'
                          "
                          @click="
                            isAlbumLinkable(item)
                              ? ($event.stopPropagation(), goAlbum(item))
                              : undefined
                          "
                        >
                          {{ item.album.name }}
                        </span>
                      </template>

                      <span
                        v-if="showDuration && item.duration"
                        class="sm:hidden ml-1 opacity-50 text-xs tabular-nums"
                      >
                        · {{ formatTime(item.duration) }}
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              <div
                v-if="showAlbum"
                class="hidden md:block flex-1 min-w-0 truncate text-sm"
                :class="playingId === item.id ? 'text-primary/70' : 'text-on-surface'"
              >
                <span
                  class="transition-opacity"
                  :class="isAlbumLinkable(item) ? 'cursor-pointer hover:opacity-70' : 'opacity-50'"
                  @click.stop="goAlbum(item)"
                >
                  {{ item.album?.name || t("collection.unknownAlbum") }}
                </span>
              </div>

              <div
                v-if="allowTrackReorder && canReorderNow && !workForTrack(item)"
                class="hidden sm:flex shrink-0 items-center gap-0.5"
                @click.stop
              >
                <SButton
                  variant="text"
                  circle
                  size="tiny"
                  :disabled="!canMoveTrack(index, 'up')"
                  :title="t('classical.playlist.moveUp')"
                  @click="emit('moveTrack', index, 'up')"
                >
                  <template #icon><IconArrowUp class="size-3.5" /></template>
                </SButton>
                <SButton
                  variant="text"
                  circle
                  size="tiny"
                  :disabled="!canMoveTrack(index, 'down')"
                  :title="t('classical.playlist.moveDown')"
                  @click="emit('moveTrack', index, 'down')"
                >
                  <template #icon><IconArrowDown class="size-3.5" /></template>
                </SButton>
              </div>

              <div
                v-if="!batch.active.value"
                class="shrink-0 flex items-center justify-center"
                :class="compact ? 'w-11 sm:w-8' : 'w-7'"
                @click.stop
              >
                <SButton
                  type="primary"
                  variant="text"
                  circle
                  :size="actionSize"
                  :icon-size="20"
                  @click="fav.toggle(item)"
                >
                  <template #icon>
                    <SIconSwap :active="fav.isLiked(item)">
                      <template #on><IconFavorite /></template>
                      <template #off><IconFavoriteOutline /></template>
                    </SIconSwap>
                  </template>
                </SButton>
              </div>
              <div v-else class="shrink-0" :class="compact ? 'w-11 sm:w-8' : 'w-7'" />

              <div
                v-if="!batch.active.value"
                class="shrink-0 flex items-center justify-center"
                :class="compact ? 'w-11 sm:w-8' : 'w-7'"
                @click.stop
              >
                <SDropdownMenu :items="contextMenuItems" align="end" @select="onContextMenu">
                  <SButton
                    variant="text"
                    circle
                    :size="actionSize"
                    :icon-size="18"
                    :title="t('songList.context.more')"
                    @pointerdown.stop="contextTrack = item"
                    @click.stop
                  >
                    <template #icon><IconLucideMoreHorizontal /></template>
                  </SButton>
                </SDropdownMenu>
              </div>
              <div v-else class="shrink-0" :class="compact ? 'w-11 sm:w-8' : 'w-7'" />

              <div
                v-if="showDuration"
                class="hidden sm:block w-16 shrink-0 text-center text-sm tabular-nums"
                :class="playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant'"
              >
                {{ formatTime(item.duration) }}
              </div>

              <div
                v-if="showSize"
                class="hidden md:block w-16 shrink-0 text-center text-sm tabular-nums"
                :class="playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant'"
              >
                {{ item.fileSize ? formatFileSize(item.fileSize) : "" }}
              </div>
            </div>
          </div>
        </template>
        <template #footer>
          <slot name="footer">
            <div
              v-if="sortedItems.length > 0 && loadingMore"
              class="py-3 flex items-center justify-center gap-2 text-sm text-on-surface-variant/50"
            >
              <SLoading class="size-3.5 text-primary/70 shrink-0" />
              <span>{{ t("common.loading") }}</span>
            </div>
            <div
              v-else-if="sortedItems.length > 0 && !hasMore"
              class="py-3 text-center text-sm text-on-surface-variant/40"
            >
              {{ t("common.noMore") }}
            </div>
          </slot>
        </template>
      </SVirtualList>
    </SContextMenu>

    <div
      class="absolute right-6 z-20 flex flex-col gap-3 transition-[bottom] duration-300"
      :class="isFloatingPlayerBar ? 'bottom-26' : 'bottom-5'"
    >

      <Transition name="fade">
        <div
          v-if="canScrollTop && !batch.active.value"
          class="rounded-full bg-surface-panel backdrop-blur-2xl backdrop-saturate-150 shadow-lg border border-solid border-primary/10"
        >
          <SButton
            type="primary"
            variant="bordered"
            circle
            :size="40"
            @click="virtualListRef?.scrollTo(0)"
          >
            <template #icon>
              <IconLucideArrowUp class="size-4.5" />
            </template>
          </SButton>
        </div>
      </Transition>

      <Transition name="fade">
        <div
          v-if="playingIndex >= 0 && !batch.active.value"
          class="rounded-full bg-surface-panel backdrop-blur-2xl backdrop-saturate-150 shadow-lg border border-solid border-primary/10"
        >
          <SButton type="primary" variant="bordered" circle :size="40" @click="scrollToPlaying">
            <template #icon>
              <IconLucideLocate class="size-4.5" />
            </template>
          </SButton>
        </div>
      </Transition>
    </div>

    <SDialog v-model:open="deleteConfirmOpen" :title="deleteDialogTitle">
      <p class="text-sm text-on-surface-variant">{{ deleteDialogContent }}</p>
      <template #footer>
        <SButton variant="secondary" @click="batch.cancelDelete">{{ t("common.cancel") }}</SButton>
        <SButton type="error" @click="batch.confirmDelete">{{ t("common.confirm") }}</SButton>
      </template>
    </SDialog>

    <PlaylistPickerDialog v-model:open="pickerOpen" :mode="pickerMode" :tracks="pickerTracks" />

    <TagEditorDialog v-model:open="tagEditorOpen" :track="tagEditorTrack" />

    <ClassicalMetadataEditorDialog
      v-model:open="classicalEditorOpen"
      :tracks="classicalEditorTracks"
      :album-id="collectionType === 'album' && collectionId ? decodeURIComponent(collectionId) : undefined"
      @saved="handleBatchMetadataSaved"
    />
  </div>
</template>
