<script setup lang="ts">
export interface SDrawerProps {
  open?: boolean;
  modal?: boolean;
  side?: "left" | "right";
  width?: string;
  title?: string;
  description?: string;
  closable?: boolean;
  cover?: boolean;
}

const props = withDefaults(defineProps<SDrawerProps>(), {
  modal: true,
  side: "right",
  width: "320px",
  closable: true,
  cover: false,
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

const contentClass = computed(() => {
  const base = [
    "fixed top-0 bottom-0 z-300 flex flex-col focus:outline-none",
    props.cover
      ? "bg-transparent text-cover shadow-none"
      : "bg-surface-bright text-on-surface shadow-xl",
  ];

  if (props.side === "left") {
    base.push(
      "left-0 rounded-r-3",
      "data-[state=open]:animate-drawer-in-left data-[state=closed]:animate-drawer-out-left",
    );
  } else {
    base.push(
      "right-0 rounded-l-3",
      "data-[state=open]:animate-drawer-in-right data-[state=closed]:animate-drawer-out-right",
    );
  }

  return base;
});
</script>

<template>
  <DialogRoot :open="isOpen" :modal="modal" @update:open="setOpen">

    <DialogTrigger v-if="$slots.trigger" as-child>
      <slot name="trigger" />
    </DialogTrigger>

    <DialogPortal>

      <DialogOverlay
        v-if="modal"
        :class="[
          'fixed inset-0 z-300',
          'data-[state=open]:animate-overlay-in data-[state=closed]:animate-overlay-out',
          cover ? 'bg-black/30 backdrop-blur-xl' : 'bg-black/40',
        ]"
      />


      <DialogContent :class="contentClass" :style="{ width }">

        <DialogTitle class="sr-only">{{ title ?? "抽屉" }}</DialogTitle>
        <DialogDescription class="sr-only">{{ description ?? "" }}</DialogDescription>


        <div v-if="$slots.header || title || closable" class="flex items-center shrink-0 px-4 py-3">
          <div class="flex-1 min-w-0">
            <slot name="header">
              <span v-if="title" class="text-sm font-semibold truncate">{{ title }}</span>
            </slot>
          </div>
          <DialogClose v-if="closable" as-child>
            <SButton
              :type="cover ? 'cover' : 'default'"
              variant="ghost"
              size="small"
              circle
              class="ml-auto shrink-0"
            >
              <template #icon>
                <IconLucideX />
              </template>
            </SButton>
          </DialogClose>
        </div>


        <div class="flex-1 overflow-y-auto">
          <slot />
        </div>


        <div v-if="$slots.footer" class="shrink-0 px-4 py-3 flex items-center justify-end gap-2">
          <slot name="footer" :close="() => setOpen(false)" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
