<script setup lang="ts">
import type { CSSProperties } from "vue";

export interface SDialogProps {
  open?: boolean;
  modal?: boolean;
  title?: string;
  description?: string;
  closable?: boolean;
  cover?: boolean;
  width?: string;
  height?: string;
  top?: string;
  contentStyle?: string | CSSProperties;
  lazy?: boolean;
  destroyOnClose?: boolean;
}

const props = withDefaults(defineProps<SDialogProps>(), {
  modal: true,
  closable: true,
  cover: false,
  width: "460px",
  height: "auto",
  lazy: true,
  destroyOnClose: false,
});

const DESTROY_DELAY_MS = 180;

const containerStyle = computed(() => ({
  width: props.width,
  maxWidth: "calc(100vw - 24px)",
  height: props.height === "auto" ? undefined : props.height,
  maxHeight: props.height === "auto" ? "min(85vh, calc(100dvh - 24px))" : "calc(100dvh - 24px)",
  top: props.top,
}));

const emit = defineEmits<{
  "update:open": [value: boolean];
}>();

const isOpen = ref(props.open ?? false);
const mounted = ref((!props.lazy && !props.destroyOnClose) || isOpen.value);
let destroyTimer: ReturnType<typeof setTimeout> | undefined;

const syncMounted = (open: boolean): void => {
  if (destroyTimer) {
    clearTimeout(destroyTimer);
    destroyTimer = undefined;
  }

  if (open) {
    mounted.value = true;
    return;
  }

  if (!props.destroyOnClose) return;

  destroyTimer = setTimeout(() => {
    mounted.value = false;
    destroyTimer = undefined;
  }, DESTROY_DELAY_MS);
};

watch(
  () => props.open,
  (val) => {
    if (val !== undefined) isOpen.value = val;
  },
);

watch(isOpen, syncMounted, { immediate: true });

onBeforeUnmount(() => {
  if (destroyTimer) clearTimeout(destroyTimer);
});

const setOpen = (val: boolean): void => {
  isOpen.value = val;
  emit("update:open", val);
};
</script>

<template>
  <DialogRoot :open="isOpen" :modal="modal" @update:open="setOpen">

    <DialogTrigger v-if="$slots.trigger" as-child>
      <slot name="trigger" />
    </DialogTrigger>

    <DialogPortal v-if="mounted">

      <DialogOverlay
        :class="[
          'fixed inset-0 z-300 data-[state=open]:animate-overlay-in data-[state=closed]:animate-overlay-out',
          cover ? 'bg-black/50' : 'bg-black/40',
        ]"
      />
      <DialogContent
        :style="containerStyle"
        :class="[
          'fixed left-1/2 z-300 -translate-x-1/2',
          top ? '' : 'top-1/2 -translate-y-1/2',
          'rounded-xl shadow-xl overflow-hidden',
          'flex flex-col',
          top
            ? 'data-[state=open]:animate-dialog-in-top data-[state=closed]:animate-dialog-out-top'
            : 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
          'focus:outline-none',
          cover
            ? 's-dialog-cover backdrop-blur-xl backdrop-saturate-150 border border-solid border-white/15 text-on-surface'
            : 'bg-surface-alt border border-solid border-outline-variant/30 text-on-surface',
        ]"
      >

        <div v-if="title" class="shrink-0 px-5 pt-4 pb-3 pr-12">
          <DialogTitle class="text-lg font-semibold">{{ title }}</DialogTitle>
          <DialogDescription
            v-if="description"
            :class="['text-xs mt-1', cover ? 'text-on-surface-variant' : 'text-on-surface/50']"
          >
            {{ description }}
          </DialogDescription>
          <DialogDescription v-else class="sr-only">{{ title }}</DialogDescription>
        </div>

        <template v-else>
          <DialogTitle class="sr-only">Dialog</DialogTitle>
          <DialogDescription class="sr-only" />
        </template>

        <div
          class="flex-1 min-h-0 overflow-y-auto text-sm"
          :class="[
            height === 'auto' && 'px-5',
            height === 'auto' && !title && 'pt-4',
            height === 'auto' && !$slots.footer && 'pb-4',
          ]"
          :style="contentStyle"
        >
          <slot />
        </div>

        <div
          v-if="$slots.footer"
          class="shrink-0 px-5 pt-3 pb-4 flex items-center justify-end gap-2"
        >
          <slot name="footer" :close="() => setOpen(false)" />
        </div>

        <DialogClose v-if="closable" as-child>
          <SButton
            :type="cover ? 'cover' : 'default'"
            variant="ghost"
            size="small"
            circle
            class="absolute top-3 right-3"
          >
            <template #icon>
              <IconLucideX />
            </template>
          </SButton>
        </DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.s-dialog-cover {
  --s-primary: var(--s-cover, 239 239 239);
  --s-on-surface: 246 246 248;
  --s-on-surface-variant: 211 212 218;
  --s-outline-variant: 164 168 179;
  background-color: rgb(18 20 25 / 76%);
  background-color: color-mix(
    in srgb,
    rgb(var(--s-cover-base, 20 20 28) / 76%) 38%,
    rgb(18 20 25 / 76%)
  );
}
</style>
