<script setup lang="ts">
export interface SPopoverProps {
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  trigger?: "click" | "hover" | "focus" | "manual";
  open?: boolean;
  openDelay?: number;
  closeDelay?: number;
  arrow?: boolean;
  cover?: boolean;
  block?: boolean;
  contentClass?: string;
}

const props = withDefaults(defineProps<SPopoverProps>(), {
  side: "bottom",
  align: "center",
  sideOffset: 6,
  trigger: "click",
  openDelay: 0,
  closeDelay: 100,
  arrow: false,
  cover: false,
  block: false,
  contentClass: "",
});

const emit = defineEmits<{
  "update:open": [value: boolean];
}>();

const isOpen = ref(props.open ?? false);

watch(
  () => props.open,
  (val) => {
    if (val !== undefined) isOpen.value = val;
  },
);

const setOpen = (val: boolean): void => {
  isOpen.value = val;
  emit("update:open", val);
};

let openTimer: ReturnType<typeof setTimeout> | null = null;
let closeTimer: ReturnType<typeof setTimeout> | null = null;

const clearTimers = (): void => {
  if (openTimer) {
    clearTimeout(openTimer);
    openTimer = null;
  }
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
};

const handlePointerEnter = (): void => {
  if (props.trigger !== "hover") return;
  clearTimers();
  openTimer = setTimeout(() => setOpen(true), props.openDelay);
};

const handlePointerLeave = (): void => {
  if (props.trigger !== "hover") return;
  clearTimers();
  closeTimer = setTimeout(() => setOpen(false), props.closeDelay);
};

const handleFocus = (): void => {
  if (props.trigger !== "focus") return;
  setOpen(true);
};

const handleBlur = (): void => {
  if (props.trigger !== "focus") return;
  setOpen(false);
};

onUnmounted(clearTimers);

const bridgeClasses = computed(() =>
  props.trigger === "hover"
    ? [
        `before:content-[''] before:absolute`,
        "data-[side=top]:before:inset-x-0 data-[side=top]:before:top-full data-[side=top]:before:h-3",
        "data-[side=bottom]:before:inset-x-0 data-[side=bottom]:before:bottom-full data-[side=bottom]:before:h-3",
        "data-[side=left]:before:inset-y-0 data-[side=left]:before:left-full data-[side=left]:before:w-3",
        "data-[side=right]:before:inset-y-0 data-[side=right]:before:right-full data-[side=right]:before:w-3",
      ]
    : null,
);
</script>

<template>
  <PopoverRoot :open="isOpen" @update:open="trigger === 'click' ? setOpen($event) : undefined">
    <PopoverTrigger as-child>
      <span
        :class="block ? 'flex w-full' : 'inline-flex'"
        @pointerenter="handlePointerEnter"
        @pointerleave="handlePointerLeave"
        @focusin="handleFocus"
        @focusout="handleBlur"
      >
        <slot name="trigger" />
      </span>
    </PopoverTrigger>

    <PopoverPortal>
      <PopoverContent
        :side="side"
        :align="align"
        :side-offset="sideOffset"
        :avoid-collisions="true"
        :collision-padding="12"
        :class="[
          'z-300 rounded-xl shadow-lg p-3 text-sm max-w-[calc(100vw-24px)] max-h-[calc(100dvh-24px)] data-[state=open]:animate-popover-in data-[state=closed]:animate-popover-out',
          cover
            ? 'bg-black/55 backdrop-blur-xl backdrop-saturate-160 border border-solid border-white/10 text-cover'
            : 'bg-surface-bright text-on-surface',
          bridgeClasses,
          contentClass,
        ]"
        @pointerenter="handlePointerEnter"
        @pointerleave="handlePointerLeave"
        @escape-key-down="setOpen(false)"
      >
        <slot />
        <PopoverArrow v-if="arrow" :class="cover ? 'fill-black/60' : 'fill-surface-bright'" />
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
