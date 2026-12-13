<script setup lang="ts">
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import { useQueuePanel, type QueueDisplayRow } from "@/composables/useQueuePanel";
import { formatTime } from "@/utils/time";

const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();
const listRef = shallowRef<SVirtualListExposed | null>(null);
const {
  statusStore,
  queueLength,
  rows,
  hasWorkGroups,
  activeRowIndex,
  formatArtists,
  playAt,
  playWorkFromStart,
  removeAt,
  removeGroup,
  moveBlockByDelta,
  draggedBlockIndex,
  dragOverBlockIndex,
  onBlockDragStart,
  onBlockDragOver,
  onBlockDrop,
  onBlockDragEnd,
  openContainingFolder,
  clearConfirmOpen,
  clearAll,
  scrollToCurrent,
} = useQueuePanel({ listRef });

const onPlay = (index: number): void => {
  void playAt(index);
  emit("close");
};

const onPlayWork = (startIndex: number): void => {
  void playWorkFromStart(startIndex);
  emit("close");
};

const onClear = (): void => {
  clearAll();
  emit("close");
};

const onOpenContainingFolder = async (row: QueueDisplayRow): Promise<void> => {
  if (row.kind !== "track") return;
  const track = row.track;
  if (await openContainingFolder(track)) emit("close");
};

const formatMovementNo = (movementNumber: number | undefined): string =>
  movementNumber && movementNumber > 0 ? String(movementNumber).padStart(2, "0") : "•";
</script>

<template>
  <div class="flex flex-col h-full">
    <div
      class="shrink-0 flex items-start justify-between gap-2 px-3 pt-3.5 pb-2.5 border-b border-b-solid border-b-on-surface/8"
    >
      <div class="flex flex-col min-w-0">
        <span class="text-sm font-semibold leading-tight truncate">{{ t("playlist.title") }}</span>
        <span class="text-xs text-on-surface-variant leading-tight mt-0.5">
          {{ t("common.totalSongs", { count: queueLength }) }}
        </span>
      </div>
      <div class="shrink-0 flex items-center gap-0.5">
        <SButton
          variant="ghost"
          circle
          size="small"
          :disabled="queueLength === 0"
          @click="scrollToCurrent"
        >
          <template #icon><IconLucideLocate /></template>
        </SButton>
        <SButton
          variant="ghost"
          circle
          size="small"
          :disabled="queueLength === 0"
          @click="clearConfirmOpen = true"
        >
          <template #icon><IconLucideTrash2 /></template>
        </SButton>
        <SButton variant="ghost" circle size="small" @click="$emit('close')">
          <template #icon><IconLucideX /></template>
        </SButton>
      </div>
    </div>

    <div v-if="queueLength > 0" class="flex-1 min-h-0 py-1">
      <SVirtualList
        ref="listRef"
        :items="rows"
        :item-height="hasWorkGroups ? 54 : 56"
        :item-fixed="!hasWorkGroups"
        height="100%"
        :default-scroll-index="Math.max(0, activeRowIndex)"
        :get-item-key="(row: QueueDisplayRow) => row.key"
      >
        <template #default="{ item }: { item: QueueDisplayRow }">
          <div
            v-if="item.kind === 'work-header'"
            class="px-2 pt-2 pb-1"
            draggable="true"
            @dragstart="onBlockDragStart(item.blockIndex, $event)"
            @dragover="onBlockDragOver(item.blockIndex, $event)"
            @drop="onBlockDrop(item.blockIndex, $event)"
            @dragend="onBlockDragEnd"
          >
            <div
              class="group flex items-start gap-2 rounded-lg border border-solid px-2 py-2 transition-colors"
              :class="[
                item.active
                  ? 'border-primary/35 bg-primary/10 text-primary'
                  : 'border-on-surface/8 bg-on-surface/4 hover:bg-on-surface/7',
                dragOverBlockIndex === item.blockIndex ? 'ring-2 ring-primary/60' : '',
                draggedBlockIndex === item.blockIndex ? 'opacity-50' : '',
              ]"
            >
              <span
                class="mt-0.5 shrink-0 cursor-grab text-on-surface-variant/45 active:cursor-grabbing"
                :title="t('classical.queue.dragWork')"
              >
                <IconLucideGripVertical class="size-3.5" />
              </span>
              <SImg v-if="item.cover" :src="item.cover" class="size-9 rounded shrink-0" />
              <div class="min-w-0 flex-1">
                <div
                  v-if="item.composer"
                  class="truncate text-[11px] leading-tight"
                  :class="item.active ? 'text-primary/80' : 'text-on-surface-variant'"
                >
                  {{ item.composer }}
                </div>
                <div
                  class="line-clamp-2 break-words text-xs font-semibold leading-snug"
                  :title="item.title"
                >
                  {{ item.title }}
                </div>
                <div
                  class="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums"
                  :class="item.active ? 'text-primary/70' : 'text-on-surface-variant/65'"
                >
                  <span>{{ t("classical.movementsCount", { count: item.movementCount }) }}</span>
                  <span v-if="item.totalDuration > 0" class="opacity-40">·</span>
                  <span v-if="item.totalDuration > 0">
                    {{
                      item.active && item.remainingDuration > 0
                        ? t("playlist.remaining", { time: formatTime(item.remainingDuration) })
                        : formatTime(item.totalDuration)
                    }}
                  </span>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-0.5">
                <SButton
                  variant="ghost"
                  circle
                  size="tiny"
                  :title="t('classical.queue.playWorkFromStart')"
                  @click.stop="onPlayWork(item.startIndex)"
                >
                  <template #icon><IconLucidePlay class="size-3" /></template>
                </SButton>
                <SButton
                  v-if="item.blockIndex > 0"
                  variant="ghost"
                  circle
                  size="tiny"
                  :title="t('classical.queue.moveUp')"
                  class="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                  @click.stop="moveBlockByDelta(item.blockIndex, -1)"
                >
                  <template #icon><IconLucideArrowUp class="size-3" /></template>
                </SButton>
                <SButton
                  v-if="item.blockIndex < item.blockCount - 1"
                  variant="ghost"
                  circle
                  size="tiny"
                  :title="t('classical.queue.moveDown')"
                  class="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                  @click.stop="moveBlockByDelta(item.blockIndex, 1)"
                >
                  <template #icon><IconLucideArrowDown class="size-3" /></template>
                </SButton>
                <SButton
                  variant="ghost"
                  circle
                  size="tiny"
                  :title="t('classical.queue.removeWork')"
                  @click.stop="removeGroup(item.actionGroupId)"
                >
                  <template #icon><IconLucideX class="size-3" /></template>
                </SButton>
              </div>
            </div>
          </div>

          <div
            v-else-if="item.inWorkGroup"
            class="px-2 py-0.5"
            @dragover="onBlockDragOver(item.blockIndex, $event)"
            @drop="onBlockDrop(item.blockIndex, $event)"
          >
            <div
              class="group ml-3 flex items-center gap-2 border-0 border-l-2 border-solid pl-2.5 pr-1.5 py-1.5 rounded-r-md cursor-pointer transition-[background-color] duration-150"
              :class="
                item.queueIndex === statusStore.playIndex
                  ? 'border-l-primary bg-primary/14 text-primary'
                  : 'border-l-on-surface/15 hover:bg-on-surface/7 active:bg-on-surface/12'
              "
              @click="onPlay(item.queueIndex)"
            >
              <span
                class="w-5 shrink-0 text-center text-[11px] font-medium tabular-nums"
                :class="
                  item.queueIndex === statusStore.playIndex
                    ? 'text-primary'
                    : 'text-on-surface-variant/55'
                "
              >
                {{ formatMovementNo(item.movementNumber) }}
              </span>
              <div class="min-w-0 flex-1">
                <div
                  class="line-clamp-2 break-words text-xs font-medium leading-snug"
                  :title="item.movementTitle || item.track.title"
                >
                  {{ item.movementTitle || item.track.title }}
                </div>
              </div>
              <span
                v-if="item.track.duration > 0"
                class="shrink-0 text-[11px] tabular-nums"
                :class="
                  item.queueIndex === statusStore.playIndex
                    ? 'text-primary/70'
                    : 'text-on-surface-variant/60'
                "
              >
                {{ formatTime(item.track.duration) }}
              </span>
              <SButton
                variant="ghost"
                circle
                size="tiny"
                class="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                @click.stop="removeAt(item.queueIndex)"
              >
                <template #icon><IconLucideX /></template>
              </SButton>
            </div>
          </div>

          <div
            v-else
            class="relative px-2 py-0.5"
            draggable="true"
            @dragstart="onBlockDragStart(item.blockIndex, $event)"
            @dragover="onBlockDragOver(item.blockIndex, $event)"
            @drop="onBlockDrop(item.blockIndex, $event)"
            @dragend="onBlockDragEnd"
          >
            <div
              class="group flex items-center gap-2 px-2 h-13 rounded-md cursor-pointer transition-[background-color] duration-150"
              :class="[
                item.queueIndex === statusStore.playIndex
                  ? 'bg-primary/15 text-primary'
                  : 'hover:bg-on-surface/8 active:bg-on-surface/14',
                dragOverBlockIndex === item.blockIndex ? 'ring-2 ring-primary/60' : '',
                draggedBlockIndex === item.blockIndex ? 'opacity-50' : '',
              ]"
              @click="onPlay(item.queueIndex)"
            >
              <span
                class="shrink-0 cursor-grab text-on-surface-variant/35 opacity-0 group-hover:opacity-100 transition-opacity active:cursor-grabbing"
                :title="t('classical.queue.dragTrack')"
              >
                <IconLucideGripVertical class="size-3.5" />
              </span>
              <SImg :src="item.track.cover" class="size-9 rounded shrink-0" />
              <div class="flex-1 min-w-0">
                <div class="text-xs truncate font-medium leading-tight">{{ item.track.title }}</div>
                <div
                  class="text-[11px] truncate leading-tight mt-0.5"
                  :class="
                    item.queueIndex === statusStore.playIndex
                      ? 'text-primary/70'
                      : 'text-on-surface-variant'
                  "
                >
                  {{ formatArtists(item.track.artists) }}
                </div>
              </div>
              <SButton
                v-if="item.track.source === 'local' && (item.track.path || item.track.cuePath)"
                variant="ghost"
                circle
                size="tiny"
                :title="t('folder.openContaining')"
                class="opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100"
                @click.stop="onOpenContainingFolder(item)"
              >
                <template #icon><IconLucideFolderOpen /></template>
              </SButton>
              <SButton
                variant="ghost"
                circle
                size="tiny"
                class="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                @click.stop="removeAt(item.queueIndex)"
              >
                <template #icon><IconLucideX /></template>
              </SButton>
            </div>
          </div>
        </template>
      </SVirtualList>
    </div>

    <div v-else class="flex-1 flex items-center justify-center text-on-surface-variant/50">
      <div class="text-center">
        <IconLucideListMusic class="size-8 mx-auto mb-1.5 opacity-40" />
        <div class="text-xs">{{ t("playlist.empty") }}</div>
      </div>
    </div>

    <SDialog v-model:open="clearConfirmOpen" :title="t('playlist.clearConfirmTitle')">
      {{ t("playlist.clearConfirmContent") }}
      <template #footer="{ close }">
        <SButton variant="secondary" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="error" variant="secondary" @click="onClear">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
  </div>
</template>
