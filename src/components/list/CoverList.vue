<script setup lang="ts">
import type { CoverItem } from "@/types/artist";
import type { ControlAction } from "@/actions/model";
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";

export interface CoverListProps {
  items: CoverItem[];
  type?: "default" | "artist";
  virtual?: boolean;
  minSize?: number;
  gap?: number;
  rounded?: string;
  fallback?: string;
  paddingX?: number;
  paddingTop?: number;
  paddingBottom?: number;
  hasMore?: boolean;
  loadingMore?: boolean;
  getActions?: (item: CoverItem) => ControlAction[];
}

const props = withDefaults(defineProps<CoverListProps>(), {
  type: "default",
  virtual: true,
  minSize: 140,
  gap: 20,
  rounded: "rounded-xl",
  paddingX: 0,
  paddingTop: 0,
  paddingBottom: 0,
  hasMore: false,
  loadingMore: false,
});

const { t } = useI18n();

const { isDesktop, isMobile } = useResponsiveLayout();
const { isFloatingBar, PLAYER_BAR_GAP } = useFloatingPlayerBar();

const effectiveMinSize = computed(() => {
  if (props.minSize !== 140) return props.minSize;
  return isMobile.value ? 128 : 140;
});
const effectiveGap = computed(() => {
  if (props.gap !== 20) return props.gap;
  return isMobile.value ? 12 : 20;
});

const virtualPaddingBottom = computed(() =>
  isDesktop.value && isFloatingBar.value ? PLAYER_BAR_GAP : props.paddingBottom,
);

const emit = defineEmits<{
  click: [item: CoverItem];
  action: [actionId: string, item: CoverItem];
  reachBottom: [];
}>();

const actionsFor = (item: CoverItem): ControlAction[] => props.getActions?.(item) ?? [];

const virtualListRef = ref<SVirtualListExposed | null>(null);
const scrollEl = computed(() => virtualListRef.value?.scrollRef ?? null);
const { width: scrollWidth } = useElementSize(scrollEl);
let lastValidWidth = 0;

const innerWidth = computed(() => {
  if (scrollWidth.value > 0) {
    lastValidWidth = scrollWidth.value;
  }
  const w = scrollWidth.value > 0 ? scrollWidth.value : lastValidWidth;
  return Math.max(0, w - props.paddingX * 2);
});

const INFO_HEIGHT = 76;

const columnCount = computed(() => {
  if (!innerWidth.value) return 1;
  return Math.max(
    1,
    Math.floor(
      (innerWidth.value + effectiveGap.value) / (effectiveMinSize.value + effectiveGap.value),
    ),
  );
});

const colWidth = computed(() => {
  if (!innerWidth.value) return effectiveMinSize.value;
  return (innerWidth.value - (columnCount.value - 1) * effectiveGap.value) / columnCount.value;
});

const rowHeight = computed(() => colWidth.value + INFO_HEIGHT + effectiveGap.value);

interface Row {
  id: string;
  items: CoverItem[];
}

const rows = computed<Row[]>(() => {
  const cols = columnCount.value;
  if (cols <= 0 || props.items.length === 0) return [];
  const out: Row[] = [];
  for (let i = 0; i < props.items.length; i += cols) {
    const slice = props.items.slice(i, i + cols);
    out.push({ id: slice[0]?.id ?? `__pad_${i}`, items: slice });
  }
  return out;
});

const getRowKey = (row: Row): string => row.id;
</script>

<template>

  <SVirtualList
    v-if="virtual"
    ref="virtualListRef"
    :items="rows"
    :item-height="rowHeight"
    item-fixed
    :get-item-key="getRowKey"
    :padding-top="paddingTop"
    :padding-bottom="virtualPaddingBottom"
    height="100%"
    @reach-bottom="emit('reachBottom')"
  >
    <template #footer>
      <div
        v-if="rows.length > 0 && loadingMore"
        class="py-3 flex items-center justify-center gap-2 text-sm text-on-surface-variant/50"
      >
        <SLoading class="size-3.5 text-primary/70 shrink-0" />
        <span>{{ t("common.loading") }}</span>
      </div>
      <div
        v-else-if="rows.length > 0 && !hasMore"
        class="py-3 text-center text-sm text-on-surface-variant/40"
      >
        {{ t("common.noMore") }}
      </div>
    </template>
    <template #default="{ item: row }: { item: Row }">
      <div
        class="grid"
        :style="{
          paddingLeft: `${paddingX}px`,
          paddingRight: `${paddingX}px`,
          gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
          gap: `${effectiveGap}px`,
        }"
      >
        <CoverCard
          v-for="item in row.items"
          :key="item.id"
          :item="item"
          :type="type"
          :rounded="rounded"
          :fallback="fallback"
          :actions="actionsFor(item)"
          @click="emit('click', item)"
          @action="emit('action', $event, item)"
        />
      </div>
    </template>
  </SVirtualList>

  <div
    v-else
    class="grid"
    :style="{
      padding: `${paddingTop}px ${paddingX}px ${paddingBottom}px`,
      gridTemplateColumns: `repeat(auto-fill, minmax(${effectiveMinSize}px, 1fr))`,
      gap: `${effectiveGap}px`,
    }"
  >
    <CoverCard
      v-for="item in items"
      :key="item.id"
      :item="item"
      :type="type"
      :rounded="rounded"
      :fallback="fallback"
      :actions="actionsFor(item)"
      @click="emit('click', item)"
      @action="emit('action', $event, item)"
    />
  </div>
</template>
