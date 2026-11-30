<script setup lang="ts">
export interface TabItem {
  key: string;
  label?: string;
  disabled?: boolean;
}

export interface STabsProps {
  modelValue: string;
  tabs: TabItem[];
  type?: "bar" | "line" | "segment";
  size?: "small" | "medium" | "large";
  justifyContent?:
    "space-between" | "space-around" | "space-evenly" | "flex-start" | "center" | "flex-end";
  animated?: boolean;
  round?: boolean;
}

const props = withDefaults(defineProps<STabsProps>(), {
  type: "bar",
  size: "medium",
  animated: false,
  round: false,
});

const emit = defineEmits<{
  "update:modelValue": [value: string];
}>();

const slots = useSlots();

const containerRef = shallowRef<HTMLElement | null>(null);
const tabsPaneWrapperRef = shallowRef<HTMLElement | null>(null);
const indicatorStyle = ref<Record<string, string>>({});
const panelHeight = ref<string>("auto");
const panelDirection = ref<"next" | "prev">("next");
const tabRefs = shallowRef<Record<string, HTMLElement | null>>({});
let fromHeight = 0;

const setTabRef = (key: string, el: unknown): void => {
  tabRefs.value[key] = el instanceof HTMLElement ? el : null;
};

const hasContent = computed(() => !!slots[props.modelValue]);

const updateIndicator = (): void => {
  if (!containerRef.value) return;
  const active = tabRefs.value[props.modelValue];
  if (!active) {
    indicatorStyle.value = {};
    return;
  }
  if (props.type === "bar") {
    const barWidth = 24;
    const center = active.offsetLeft + active.offsetWidth / 2;
    indicatorStyle.value = {
      left: `${center - barWidth / 2}px`,
      width: `${barWidth}px`,
    };
  } else if (props.type === "segment") {
    indicatorStyle.value = {
      left: `${active.offsetLeft}px`,
      top: `${active.offsetTop}px`,
      width: `${active.offsetWidth}px`,
      height: `${active.offsetHeight}px`,
    };
  } else {
    indicatorStyle.value = {
      left: `${active.offsetLeft}px`,
      width: `${active.offsetWidth}px`,
    };
  }
};

const onPanelBeforeLeave = (el: Element): void => {
  if (!props.animated) return;
  fromHeight = (el as HTMLElement).getBoundingClientRect().height;
  panelHeight.value = `${fromHeight}px`;
};

const onPanelEnter = (el: Element): void => {
  if (!props.animated) return;
  const to = (el as HTMLElement).getBoundingClientRect().height;
  if (Math.abs(fromHeight - to) < 1) {
    panelHeight.value = "auto";
    return;
  }
  void tabsPaneWrapperRef.value?.offsetHeight;
  panelHeight.value = `${to}px`;
};

const onPanelAfterEnter = (): void => {
  if (!props.animated) return;
  panelHeight.value = "auto";
};

const select = (tab: TabItem): void => {
  if (tab.disabled || tab.key === props.modelValue) return;
  emit("update:modelValue", tab.key);
};

watch(
  () => props.tabs,
  (value) => {
    if (!value.length) return;
    if (!value.some((tab) => tab.key === props.modelValue)) {
      const fallback = value.find((tab) => !tab.disabled) ?? value[0];
      if (fallback && fallback.key !== props.modelValue) {
        emit("update:modelValue", fallback.key);
      }
    }
    nextTick(updateIndicator);
  },
  { immediate: true },
);

watch(
  () => props.modelValue,
  (newValue, oldValue) => {
    const oldIndex = props.tabs.findIndex((tab) => tab.key === oldValue);
    const newIndex = props.tabs.findIndex((tab) => tab.key === newValue);
    if (oldIndex >= 0 && newIndex >= 0) {
      panelDirection.value = newIndex >= oldIndex ? "next" : "prev";
    }
    nextTick(updateIndicator);
  },
);

onMounted(() => {
  nextTick(updateIndicator);
  if (containerRef.value) {
    useResizeObserver(containerRef, () => nextTick(updateIndicator));
  }
});

const sizeClasses: Record<string, string> = {
  small: "text-xs h-7 px-2.5",
  medium: "text-sm h-8 px-3",
  large: "text-base h-10 px-3.5",
};

const segmentOuterHeight: Record<string, string> = {
  small: "h-8",
  medium: "h-9",
  large: "h-10",
};

const segmentTabClasses: Record<string, string> = {
  small: "text-xs px-2.5",
  medium: "text-sm px-3",
  large: "text-base px-3.5",
};

const panelTransitionClasses = computed(() => {
  const active = "transition-[transform,opacity] duration-240 ease-[cubic-bezier(0.4,0,0.2,1)]";
  if (panelDirection.value === "next") {
    return {
      enterActive: active,
      leaveActive: `${active} absolute top-0 left-0 right-0`,
      enterFrom: "translate-x-4 opacity-0",
      leaveTo: "-translate-x-4 opacity-0",
    };
  }
  return {
    enterActive: active,
    leaveActive: `${active} absolute top-0 left-0 right-0`,
    enterFrom: "-translate-x-4 opacity-0",
    leaveTo: "translate-x-4 opacity-0",
  };
});
</script>

<template>
  <div
    ref="containerRef"
    role="tablist"
    class="relative items-center select-none"
    :style="(type === 'line' || type === 'bar') && justifyContent ? { justifyContent } : undefined"
    :class="[
      type === 'segment' && [
        'flex w-full gap-1 p-0.5 bg-on-surface/3 border border-solid border-on-surface/15',
        segmentOuterHeight[size],
        round ? 'rounded-full' : 'rounded-lg',
      ],
      type === 'line' &&
        (justifyContent ? 'flex w-full pb-1' : 'flex w-full justify-start gap-3 pb-1'),
      type === 'bar' && (justifyContent ? 'flex w-full pb-1' : 'inline-flex shrink-0 gap-3 pb-1'),
    ]"
  >
    <div v-if="type === 'line'" class="absolute inset-x-0 bottom-0 h-0.5 bg-outline-variant/65" />

    <div
      v-if="indicatorStyle.width"
      :class="[
        'absolute pointer-events-none transition-[left,width] duration-320 ease-[cubic-bezier(0.4,0,0.2,1)]',
        type === 'segment'
          ? ['bg-primary/12', round ? 'rounded-full' : 'rounded-md']
          : 'bottom-0.5 h-[3px] bg-primary rounded-full',
      ]"
      :style="indicatorStyle"
    />

    <div
      v-for="tab in tabs"
      :key="tab.key"
      :ref="(el) => setTabRef(tab.key, el)"
      role="tab"
      :aria-selected="modelValue === tab.key"
      :aria-disabled="tab.disabled ? 'true' : 'false'"
      class="relative z-1 inline-flex items-center justify-center whitespace-nowrap outline-none transition-colors duration-200"
      :class="[
        type === 'segment' ? ['flex-1 h-full', segmentTabClasses[size]] : sizeClasses[size],
        tab.disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer',
        modelValue === tab.key
          ? {
              bar: 'text-primary font-medium',
              line: 'text-primary font-medium',
              segment: 'text-on-surface font-medium',
            }[type]
          : {
              bar: 'text-on-surface-variant',
              line: 'text-on-surface-variant',
              segment: 'text-on-surface',
            }[type],
      ]"
      @click="select(tab)"
    >
      <span>{{ tab.label ?? tab.key }}</span>
    </div>
  </div>

  <div
    v-if="hasContent"
    ref="tabsPaneWrapperRef"
    :style="
      animated
        ? {
            height: panelHeight,
            transition: 'height 240ms cubic-bezier(0.4, 0, 0.2, 1)',
          }
        : undefined
    "
    :class="animated ? 'relative overflow-hidden' : ''"
  >
    <Transition
      :css="animated"
      :enter-active-class="panelTransitionClasses.enterActive"
      :leave-active-class="panelTransitionClasses.leaveActive"
      :enter-from-class="panelTransitionClasses.enterFrom"
      :leave-to-class="panelTransitionClasses.leaveTo"
      @before-leave="onPanelBeforeLeave"
      @enter="onPanelEnter"
      @after-enter="onPanelAfterEnter"
    >
      <div :key="modelValue">
        <slot :name="modelValue" />
      </div>
    </Transition>
  </div>
</template>
