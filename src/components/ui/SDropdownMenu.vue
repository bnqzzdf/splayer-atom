<script setup lang="ts">
import type { Component } from "vue";

export interface DropdownMenuItem {
  key: string;
  label: string;
  icon?: Component;
  disabled?: boolean;
  show?: boolean;
  separator?: boolean;
  children?: DropdownMenuItem[];
}

const props = withDefaults(
  defineProps<{
    items: DropdownMenuItem[];
    side?: "top" | "right" | "bottom" | "left";
    align?: "start" | "center" | "end";
    sideOffset?: number;
    cover?: boolean;
  }>(),
  {
    side: "bottom",
    align: "center",
    sideOffset: 4,
    cover: false,
  },
);

const emit = defineEmits<{
  select: [key: string];
}>();

const visibleItems = computed(() =>
  props.items
    .map((item) => {
      if (item.children) {
        return { ...item, children: item.children.filter((child) => child.show !== false) };
      }
      return item;
    })
    .filter((item) => item.show !== false && (item.children?.length ?? 1) > 0),
);

const handleSelect = (item: DropdownMenuItem): void => {
  if (item.disabled) return;
  emit("select", item.key);
};

const contentClass = computed(() =>
  [
    "z-300 min-w-32 rounded-lg shadow-lg p-1 text-sm data-[state=open]:animate-popover-in data-[state=closed]:animate-popover-out",
    props.cover
      ? "bg-black/55 backdrop-blur-xl backdrop-saturate-160 border border-solid border-white/10"
      : "bg-surface-bright",
  ].join(" "),
);

const menuItemClass = computed(() =>
  [
    "flex items-center gap-2 px-2 py-1.5 rounded-md outline-none select-none cursor-pointer data-[disabled]:opacity-40 data-[disabled]:pointer-events-none",
    props.cover
      ? "text-cover data-[highlighted]:bg-cover/15"
      : "text-on-surface data-[highlighted]:bg-on-surface/12",
  ].join(" "),
);
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as="div" class="inline-flex">
      <slot name="trigger" />
    </DropdownMenuTrigger>

    <DropdownMenuPortal>
      <DropdownMenuContent
        :side="side"
        :align="align"
        :side-offset="sideOffset"
        :avoid-collisions="true"
        :collision-padding="12"
        :class="contentClass"
      >
        <template v-for="(item, index) in visibleItems" :key="item.key">
          <SDivider v-if="item.separator && index > 0" class="mx-1.5 my-0.5" />

          <DropdownMenuSub v-if="item.children">
            <DropdownMenuSubTrigger :disabled="item.disabled" :class="menuItemClass">
              <component :is="item.icon" v-if="item.icon" class="size-3.5 opacity-60 shrink-0" />
              <span class="flex-1">{{ item.label }}</span>
              <IconLucideChevronRight class="size-3 opacity-40 shrink-0" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent
                :side-offset="4"
                :avoid-collisions="true"
                :collision-padding="12"
                :class="[contentClass, 'max-h-60 overflow-y-auto']"
              >
                <template v-for="(child, childIndex) in item.children" :key="child.key">
                  <SDivider v-if="child.separator && childIndex > 0" class="mx-1.5 my-0.5" />
                  <DropdownMenuItem
                    :disabled="child.disabled"
                    :class="menuItemClass"
                    @select="handleSelect(child)"
                  >
                    <component
                      :is="child.icon"
                      v-if="child.icon"
                      class="size-3.5 opacity-60 shrink-0"
                    />
                    <span>{{ child.label }}</span>
                  </DropdownMenuItem>
                </template>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>

          <DropdownMenuItem
            v-else
            :disabled="item.disabled"
            :class="menuItemClass"
            @select="handleSelect(item)"
          >
            <component :is="item.icon" v-if="item.icon" class="size-3.5 opacity-60 shrink-0" />
            <span>{{ item.label }}</span>
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
