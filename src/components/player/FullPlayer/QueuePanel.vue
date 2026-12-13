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
  remainingDuration,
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

const onOpenContainingFolder = async (row: QueueDisplayRow): Promise<void> => {
  if (row.kind !== "track") return;
  const track = row.track;
  if (!(await openContainingFolder(track))) return;
  emit("close");
  statusStore.isPlayerExpanded = false;
};

const formatMovementNo = (movementNumber: number | undefined): string =>
  movementNumber && movementNumber > 0 ? String(movementNumber).padStart(2, "0") : "•";
</script>

<template>
  <div class="flex flex-col h-full text-cover">
    <div class="shrink-0 flex items-start justify-between gap-4 pl-1 pr-4 md:pr-20 pb-4">
      <div class="flex flex-col min-w-0 pl-2.5">
        <h2 class="m-0 text-2xl font-semibold leading-tight truncate">
          {{ t("playlist.title") }}
        </h2>
        <span class="text-sm text-cover/55 mt-1">
          {{ t("common.totalSongs", { count: queueLength }) }}
          <template v-if="remainingDuration > 0">
            · {{ t("playlist.remaining", { time: formatTime(remainingDuration) }) }}
          </template>
        </span>
      </div>
      <div class="shrink-0 flex items-center gap-3">
        <SButton
          type="cover"
          variant="secondary"
          round
          :size="40"
          :disabled="queueLength === 0"
          @click="scrollToCurrent"
        >
          <template #icon><IconLucideLocate /></template>
        </SButton>
        <SButton
          type="cover"
          variant="secondary"
          round
          :size="40"
          :disabled="queueLength === 0"
          @click="clearConfirmOpen = true"
        >
          <template #icon><IconLucideTrash2 /></template>
        </SButton>
        <SButton type="cover" variant="secondary" round :size="40" @click="$emit('close')">
          <template #icon><IconLucideX /></template>
        </SButton>
      </div>
    </div>

    <div
      v-if="queueLength > 0"
      class="flex-1 min-h-0"
      :style="{
        maskImage:
          'linear-gradient(180deg, transparent 0px, #000 32px, #000 calc(100% - 32px), transparent 100%)',
      }"
    >
      <SVirtualList
        ref="listRef"
        :items="rows"
        :item-height="hasWorkGroups ? 64 : 72"
        :padding-top="32"
        :padding-bottom="32"
        :item-fixed="!hasWorkGroups"
        cover
        height="100%"
        :default-scroll-index="Math.max(0, activeRowIndex)"
        :get-item-key="(row: QueueDisplayRow) => row.key"
      >
        <template #default="{ item }: { item: QueueDisplayRow }">
          <div
            v-if="item.kind === 'work-header'"
            class="pl-1 pr-4 md:pr-20 pt-3 pb-1"
            draggable="true"
            @dragstart="onBlockDragStart(item.blockIndex, $event)"
            @dragover="onBlockDragOver(item.blockIndex, $event)"
            @drop="onBlockDrop(item.blockIndex, $event)"
            @dragend="onBlockDragEnd"
          >
            <div
              class="group relative flex items-start gap-3 rounded-xl border border-solid px-3 py-2.5 transition-colors"
              :class="[
                item.active
                  ? 'border-cover/30 bg-cover/14 text-cover'
                  : 'border-cover/12 bg-cover/6 hover:bg-cover/10',
                dragOverBlockIndex === item.blockIndex ? 'ring-2 ring-cover/60' : '',
                draggedBlockIndex === item.blockIndex ? 'opacity-50' : '',
              ]"
            >
              <span
                class="mt-1 shrink-0 cursor-grab text-cover/45 active:cursor-grabbing"
                :title="t('classical.queue.dragWork')"
              >
                <IconLucideGripVertical class="size-4" />
              </span>
              <SImg v-if="item.cover" :src="item.cover" class="size-11 rounded-lg shrink-0" />
              <div class="min-w-0 flex-1">
                <div v-if="item.composer" class="truncate text-xs text-cover/60">
                  {{ item.composer }}
                </div>
                <div
                  class="line-clamp-2 break-words text-sm font-semibold leading-snug text-cover"
                  :title="item.title"
                >
                  {{ item.title }}
                </div>
                <div class="mt-0.5 flex items-center gap-2 text-xs text-cover/55 tabular-nums">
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
              <div class="flex shrink-0 items-center gap-1">
                <SButton
                  type="cover"
                  variant="ghost"
                  circle
                  size="tiny"
                  :title="t('classical.queue.playWorkFromStart')"
                  @click.stop="playWorkFromStart(item.startIndex)"
                >
                  <template #icon><IconLucidePlay class="size-3.5" /></template>
                </SButton>
                <SButton
                  v-if="item.blockIndex > 0"
                  type="cover"
                  variant="ghost"
                  circle
                  size="tiny"
                  :title="t('classical.queue.moveUp')"
                  class="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                  @click.stop="moveBlockByDelta(item.blockIndex, -1)"
                >
                  <template #icon><IconLucideArrowUp class="size-3.5" /></template>
                </SButton>
                <SButton
                  v-if="item.blockIndex < item.blockCount - 1"
                  type="cover"
                  variant="ghost"
                  circle
                  size="tiny"
                  :title="t('classical.queue.moveDown')"
                  class="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                  @click.stop="moveBlockByDelta(item.blockIndex, 1)"
                >
                  <template #icon><IconLucideArrowDown class="size-3.5" /></template>
                </SButton>
                <SButton
                  type="cover"
                  variant="ghost"
                  circle
                  size="tiny"
                  :title="t('classical.queue.removeWork')"
                  @click.stop="removeGroup(item.actionGroupId)"
                >
                  <template #icon><IconLucideX class="size-3.5" /></template>
                </SButton>
              </div>
            </div>
          </div>

          <div
            v-else-if="item.inWorkGroup"
            class="pl-1 pr-4 md:pr-20 py-0.5"
            @dragover="onBlockDragOver(item.blockIndex, $event)"
            @drop="onBlockDrop(item.blockIndex, $event)"
          >
            <div
              class="group relative ml-5 flex items-center gap-3 border-0 border-l-2 border-solid pl-3 pr-2.5 py-2 rounded-r-xl cursor-pointer transition-[background-color] duration-150"
              :class="
                item.queueIndex === statusStore.playIndex
                  ? 'border-l-cover bg-cover/14 text-cover'
                  : 'border-l-cover/20 text-cover/75 hover:bg-cover/8 hover:text-cover'
              "
              @click="playAt(item.queueIndex)"
            >
              <span
                class="w-6 shrink-0 text-center text-xs font-medium tabular-nums"
                :class="item.queueIndex === statusStore.playIndex ? 'text-cover' : 'text-cover/50'"
              >
                {{ formatMovementNo(item.movementNumber) }}
              </span>
              <div class="min-w-0 flex-1">
                <div
                  class="line-clamp-2 break-words text-sm font-medium leading-snug"
                  :title="item.movementTitle || item.track.title"
                >
                  {{ item.movementTitle || item.track.title }}
                </div>
              </div>
              <span
                v-if="item.track.duration > 0"
                class="shrink-0 text-xs tabular-nums"
                :class="
                  item.queueIndex === statusStore.playIndex ? 'text-cover/75' : 'text-cover/50'
                "
              >
                {{ formatTime(item.track.duration) }}
              </span>
              <SButton
                type="cover"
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
            class="relative pl-1 pr-4 md:pr-20 py-1"
            draggable="true"
            @dragstart="onBlockDragStart(item.blockIndex, $event)"
            @dragover="onBlockDragOver(item.blockIndex, $event)"
            @drop="onBlockDrop(item.blockIndex, $event)"
            @dragend="onBlockDragEnd"
          >
            <div
              class="group relative flex items-center gap-3 px-2.5 h-16 rounded-xl cursor-pointer transition-[background-color] duration-150"
              :class="[
                item.queueIndex === statusStore.playIndex
                  ? 'bg-cover/14 text-cover'
                  : 'hover:bg-cover/8 active:bg-cover/12',
                dragOverBlockIndex === item.blockIndex ? 'ring-2 ring-cover/60' : '',
                draggedBlockIndex === item.blockIndex ? 'opacity-50' : '',
              ]"
              @click="playAt(item.queueIndex)"
            >
              <span
                v-if="item.queueIndex === statusStore.playIndex"
                class="absolute left-0 top-3 bottom-3 w-0.5 rounded-full bg-cover"
              />
              <span
                class="shrink-0 cursor-grab text-cover/35 opacity-0 group-hover:opacity-100 transition-opacity active:cursor-grabbing"
                :title="t('classical.queue.dragTrack')"
              >
                <IconLucideGripVertical class="size-4" />
              </span>
              <SImg :src="item.track.cover" class="size-12 rounded-lg shrink-0" />
              <div class="flex-1 min-w-0">
                <div class="text-base truncate font-medium leading-snug">
                  {{ item.track.title }}
                </div>
                <div
                  class="text-sm truncate leading-snug mt-0.5"
                  :class="
                    item.queueIndex === statusStore.playIndex ? 'text-cover/70' : 'text-cover/55'
                  "
                >
                  {{ formatArtists(item.track.artists) }}
                </div>
              </div>
              <span
                v-if="item.track.duration > 0"
                class="shrink-0 text-sm tabular-nums"
                :class="
                  item.queueIndex === statusStore.playIndex ? 'text-cover/70' : 'text-cover/55'
                "
              >
                {{ formatTime(item.track.duration) }}
              </span>
              <SButton
                v-if="item.track.source === 'local' && (item.track.path || item.track.cuePath)"
                type="cover"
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
                type="cover"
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

    <div v-else class="flex-1 flex items-center justify-center text-cover/35">
      <div class="text-center">
        <IconLucideListMusic class="size-10 mx-auto mb-2 opacity-40" />
        <div class="text-sm">{{ t("playlist.empty") }}</div>
      </div>
    </div>

    <SDialog v-model:open="clearConfirmOpen" :title="t('playlist.clearConfirmTitle')">
      {{ t("playlist.clearConfirmContent") }}
      <template #footer="{ close }">
        <SButton variant="secondary" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="error" variant="secondary" @click="clearAll">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
  </div>
</template>
