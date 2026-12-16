<script setup lang="ts" generic="T">
export interface SVirtualListExposed {
  wrapperRef: HTMLElement | null;
  scrollRef: HTMLElement | null;
  contentRef: HTMLElement | null;
  actualStartIndex: number;
  scrollTo: (top: number, behavior?: ScrollBehavior) => void;
  scrollToIndex: (index: number, behavior?: ScrollBehavior) => void;
  getScrollTop: () => number;
  getItemTop: (index: number) => number;
  getDropInfoByOffset: (offsetY: number) => { index: number; position: "top" | "bottom" };
}

export interface SVirtualListProps<T> {
  items: T[];
  itemHeight: number;
  itemFixed?: boolean;
  height?: number | string;
  paddingTop?: number;
  paddingBottom?: number;
  bufferSize?: number;
  defaultScrollIndex?: number;
  getItemKey?: (item: T, index: number) => string | number;
  hideScrollbar?: boolean;
  cover?: boolean;
  keepHeaderOnEmpty?: boolean;
}

const props = withDefaults(defineProps<SVirtualListProps<T>>(), {
  itemFixed: false,
  height: "100%",
  paddingTop: 0,
  paddingBottom: 0,
  bufferSize: 5,
  getItemKey: (_item: T, index: number) => index,
  keepHeaderOnEmpty: false,
});

const emit = defineEmits<{
  scroll: [event: Event];
  reachBottom: [];
}>();

const wrapperRef = ref<HTMLElement | null>(null);
const scrollRef = ref<HTMLElement | null>(null);
const scrollHeaderRef = ref<HTMLElement | null>(null);
const stickyHeaderRef = ref<HTMLElement | null>(null);
const contentRef = ref<HTMLElement | null>(null);
const itemRefs = ref<HTMLElement[]>([]);

const scrollTop = ref(0);

const { height: scrollViewportHeight } = useElementSize(scrollRef);
const { height: scrollHeaderHeight } = useElementSize(scrollHeaderRef);
const { height: stickyHeaderHeight } = useElementSize(stickyHeaderRef);

const containerHeightStyle = computed(() =>
  typeof props.height === "number" ? `${props.height}px` : props.height,
);

const viewportHeight = computed(() => scrollViewportHeight.value || 0);
const topScrollOffset = computed(
  () => props.paddingTop + (scrollHeaderHeight.value || 0) + (stickyHeaderHeight.value || 0),
);

const itemHeights = shallowRef<number[]>([]);
const itemTops = shallowRef<number[]>([]);

const initializeHeights = (): void => {
  if (props.itemFixed) return;
  const length = props.items.length;
  if (itemHeights.value.length !== length) {
    const old = itemHeights.value;
    itemHeights.value = Array.from({ length }, (_, idx) => old[idx] || props.itemHeight);
  }
  updateTops();
};

const updateTops = (fromIndex = 0): void => {
  if (props.itemFixed) return;
  const heights = itemHeights.value;
  const tops =
    itemTops.value.length === heights.length ? itemTops.value : new Array<number>(heights.length);
  let top = fromIndex > 0 ? tops[fromIndex - 1] + heights[fromIndex - 1] : 0;
  for (let idx = fromIndex; idx < heights.length; idx++) {
    tops[idx] = top;
    top += heights[idx];
  }
  itemTops.value = tops;
};

const totalHeight = computed(() => {
  if (props.itemFixed) {
    return props.items.length * props.itemHeight + props.paddingTop;
  }
  if (itemTops.value.length === 0) return props.paddingTop;
  const last = itemTops.value.length - 1;
  return itemTops.value[last] + itemHeights.value[last] + props.paddingTop;
});

const actualStartIndex = ref(0);
const actualEndIndex = ref(0);

const calculateVisibleRange = (currentScrollTop: number): void => {
  if (props.items.length === 0) {
    actualStartIndex.value = 0;
    actualEndIndex.value = -1;
    return;
  }
  const vHeight = viewportHeight.value;
  if (!vHeight) return;

  const effectiveScroll = Math.max(0, currentScrollTop - topScrollOffset.value);

  let startIndex = 0;
  let endIndex = 0;

  if (props.itemFixed) {
    startIndex = Math.floor(effectiveScroll / props.itemHeight);
    endIndex = startIndex + Math.ceil(vHeight / props.itemHeight);
  } else {
    const tops = itemTops.value;
    const heights = itemHeights.value;
    const len = tops.length;

    let lo = 0;
    let hi = len - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (tops[mid] + heights[mid] > effectiveScroll) {
        startIndex = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    const viewportBottom = effectiveScroll + vHeight;
    lo = startIndex;
    hi = len - 1;
    endIndex = startIndex;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (tops[mid] <= viewportBottom) {
        endIndex = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
  }

  const newStart = Math.max(0, startIndex - props.bufferSize);
  const newEnd = Math.min(props.items.length - 1, endIndex + props.bufferSize);
  if (newStart !== actualStartIndex.value || newEnd !== actualEndIndex.value) {
    actualStartIndex.value = newStart;
    actualEndIndex.value = newEnd;
  }
};

const visibleItems = computed(() => {
  if (actualStartIndex.value > actualEndIndex.value) return [];
  return props.items.slice(actualStartIndex.value, actualEndIndex.value + 1);
});

const measureItemHeights = (): void => {
  if (props.itemFixed || !itemRefs.value.length || props.items.length === 0) return;
  let hasChanges = false;
  itemRefs.value.forEach((element) => {
    if (!element) return;
    const actualIndex = Number(element.dataset.index);
    if (!Number.isInteger(actualIndex) || actualIndex < 0 || actualIndex >= props.items.length)
      return;
    const height = element.getBoundingClientRect().height;
    if (height > 0 && Math.abs(height - itemHeights.value[actualIndex]) > 0.5) {
      itemHeights.value[actualIndex] = height;
      hasChanges = true;
    }
  });
  if (hasChanges) {
    triggerRef(itemHeights);
    updateTops();
  }
};

const debouncedMeasure = useDebounceFn(measureItemHeights, 50);

let rafId: number | null = null;
let pendingScrollTarget: HTMLElement | null = null;

const processScroll = (): void => {
  rafId = null;
  const target = pendingScrollTarget;
  if (!target) return;
  const { scrollTop: st, scrollHeight, clientHeight } = target;
  scrollTop.value = st;
  calculateVisibleRange(st);
  if (scrollHeight - st - clientHeight < 50) {
    emit("reachBottom");
  }
};

const handleScroll = (event: Event): void => {
  const target = event.target as HTMLElement;
  if (!target) return;
  emit("scroll", event);
  pendingScrollTarget = target;
  if (rafId === null) {
    rafId = requestAnimationFrame(processScroll);
  }
};

const getItemTop = (index: number): number => {
  if (props.itemFixed) return index * props.itemHeight + props.paddingTop;
  return (itemTops.value[index] || 0) + props.paddingTop;
};

const getDropInfoByOffset = (offsetY: number): { index: number; position: "top" | "bottom" } => {
  const len = props.items.length;
  if (len === 0) return { index: 0, position: "top" };
  const adjusted = offsetY - props.paddingTop;
  if (props.itemFixed) {
    const index = Math.floor(adjusted / props.itemHeight);
    const remainder = ((adjusted % props.itemHeight) + props.itemHeight) % props.itemHeight;
    const position = remainder < props.itemHeight / 2 ? "top" : "bottom";
    return { index: Math.max(0, Math.min(index, len - 1)), position };
  }
  const tops = itemTops.value;
  const heights = itemHeights.value;
  if (adjusted <= 0) return { index: 0, position: "top" };
  if (adjusted >= tops[len - 1] + heights[len - 1]) return { index: len - 1, position: "bottom" };

  let low = 0;
  let high = len - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const top = tops[mid];
    const bottom = top + heights[mid];
    if (adjusted >= top && adjusted < bottom) {
      const position = adjusted - top < heights[mid] / 2 ? "top" : "bottom";
      return { index: mid, position };
    } else if (adjusted < top) {
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return { index: len - 1, position: "bottom" };
};

const scrollToPosition = (top: number, behavior: ScrollBehavior = "auto"): void => {
  scrollRef.value?.scrollTo({ top, behavior });
};

const scrollToIndex = (index: number, behavior: ScrollBehavior = "auto"): void => {
  if (props.items.length === 0) return;
  const targetIndex = Math.max(0, Math.min(index, props.items.length - 1));
  let top = 0;
  if (props.itemFixed) {
    top = targetIndex * props.itemHeight;
  } else {
    if (itemTops.value.length <= targetIndex) initializeHeights();
    top = itemTops.value[targetIndex] || 0;
  }
  scrollToPosition(top + (scrollHeaderHeight.value || 0) + props.paddingTop, behavior);
};

const getScrollTop = (): number => scrollTop.value;

watch(
  () => props.items,
  () => {
    initializeHeights();
    calculateVisibleRange(scrollTop.value);
    nextTick(debouncedMeasure);
  },
  { deep: false },
);

watch(
  () => props.items.length,
  () => {
    initializeHeights();
    calculateVisibleRange(scrollTop.value);
  },
);

watch(
  () => [props.itemHeight, props.itemFixed],
  () => {
    const firstVisible = actualStartIndex.value;
    if (!props.itemFixed) {
      itemHeights.value = Array.from({ length: props.items.length }, () => props.itemHeight);
      updateTops();
    }
    nextTick(() => {
      scrollToIndex(firstVisible);
      calculateVisibleRange(scrollRef.value?.scrollTop ?? 0);
      if (!props.itemFixed) measureItemHeights();
    });
  },
);

watch([viewportHeight, scrollHeaderHeight, stickyHeaderHeight], () => {
  calculateVisibleRange(scrollTop.value);
});

watch(
  () => [actualStartIndex.value, actualEndIndex.value],
  () => {
    if (!props.itemFixed) nextTick(debouncedMeasure);
  },
  { flush: "post" },
);

onMounted(() => {
  initializeHeights();
  calculateVisibleRange(0);
  if (props.defaultScrollIndex) scrollToIndex(props.defaultScrollIndex);
  nextTick(() => {
    if (!props.itemFixed) measureItemHeights();
    if (viewportHeight.value > 0) calculateVisibleRange(scrollTop.value);
  });
});

let savedScrollTop = 0;

onDeactivated(() => {
  const domTop = scrollRef.value?.scrollTop;
  savedScrollTop = domTop && domTop > 0 ? domTop : scrollTop.value;
});

onActivated(() => {
  const targetTop = savedScrollTop > 0 ? savedScrollTop : scrollTop.value;
  if (targetTop > 0) {
    scrollTop.value = targetTop;
    calculateVisibleRange(targetTop);
    nextTick(() => {
      scrollRef.value?.scrollTo({ top: targetTop });
      calculateVisibleRange(targetTop);
    });
  }
});

onUnmounted(() => {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
});

defineExpose({
  wrapperRef,
  scrollRef,
  contentRef,
  actualStartIndex,
  scrollTo: scrollToPosition,
  scrollToIndex,
  getScrollTop,
  getItemTop,
  getDropInfoByOffset,
});
</script>

<template>
  <div
    ref="wrapperRef"
    class="w-full flex flex-col [overflow-anchor:none] contain-[layout_paint]"
    :style="{ height: containerHeightStyle }"
  >
    <template v-if="items.length === 0 && $slots.empty">
      <div v-if="keepHeaderOnEmpty && $slots.header" class="shrink-0">
        <slot name="header" />
      </div>
      <div
        v-if="keepHeaderOnEmpty && ($slots.scrollHeader || $slots.stickyHeader)"
        class="flex-1 min-h-0 overflow-y-auto flex flex-col"
      >
        <div v-if="$slots.scrollHeader" ref="scrollHeaderRef" class="shrink-0">
          <slot name="scrollHeader" />
        </div>
        <div v-if="$slots.stickyHeader" ref="stickyHeaderRef" class="sticky top-0 z-10 shrink-0">
          <slot name="stickyHeader" />
        </div>
        <div class="flex-1 flex items-center justify-center py-8">
          <slot name="empty" />
        </div>
      </div>
      <div v-else class="flex-1 flex items-center justify-center">
        <slot name="empty" />
      </div>
    </template>
    <template v-else>
      <div v-if="$slots.header" class="shrink-0">
        <slot name="header" />
      </div>
      <div
        ref="scrollRef"
        class="flex-1 min-h-0 overflow-y-auto"
        :class="[
          hideScrollbar ? '[&::-webkit-scrollbar]:hidden' : '',
          cover
            ? '[&::-webkit-scrollbar-thumb]:bg-cover/25 [&::-webkit-scrollbar-thumb:hover]:bg-cover/45'
            : '',
        ]"
        @scroll="handleScroll"
      >
        <div v-if="$slots.scrollHeader" ref="scrollHeaderRef" class="shrink-0">
          <slot name="scrollHeader" />
        </div>
        <div v-if="$slots.stickyHeader" ref="stickyHeaderRef" class="sticky top-0 z-10 shrink-0">
          <slot name="stickyHeader" />
        </div>
        <div
          v-show="items.length > 0"
          :style="{
            height: `${totalHeight}px`,
            position: 'relative',
            transition: 'height 0.3s ease',
          }"
        >
          <div ref="contentRef" class="absolute inset-x-0 top-0">
            <div
              v-for="(item, visibleIdx) in visibleItems"
              :key="getItemKey(item, actualStartIndex + visibleIdx)"
              ref="itemRefs"
              :data-index="actualStartIndex + visibleIdx"
              class="absolute inset-x-0 top-0 contain-[layout_paint]"
              :style="{ transform: `translateY(${getItemTop(actualStartIndex + visibleIdx)}px)` }"
            >
              <slot :item="item" :index="actualStartIndex + visibleIdx" />
            </div>
          </div>
        </div>
        <div v-if="$slots.footer && items.length > 0" class="shrink-0">
          <slot name="footer" />
        </div>

        <div v-if="paddingBottom > 0" class="shrink-0" :style="{ height: `${paddingBottom}px` }" />
      </div>
    </template>
  </div>
</template>
