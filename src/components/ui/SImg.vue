<script setup lang="ts">
import defaultFallback from "@/assets/images/song.jpg";

export interface SImgProps {
  src?: string;
  fallback?: string;
  alt?: string;
}

const props = withDefaults(defineProps<SImgProps>(), {
  fallback: defaultFallback,
  alt: "",
});

const emit = defineEmits<{
  load: [el: HTMLImageElement];
}>();

const imgRef = ref<HTMLImageElement | null>(null);
const isLoaded = ref(false);
const retryCount = ref(0);
let retryTimer: ReturnType<typeof setTimeout> | null = null;

const clearRetryTimer = (): void => {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
};

const displaySrc = computed(() => {
  if (!props.src) return undefined;
  if (retryCount.value === 0) return props.src;
  const separator = props.src.includes("?") ? "&" : "?";
  return `${props.src}${separator}retry=${retryCount.value}`;
});

const markLoaded = (el: HTMLImageElement): void => {
  clearRetryTimer();
  if (!isLoaded.value) isLoaded.value = true;
  emit("load", el);
};

const syncComplete = (): void => {
  const el = imgRef.value;
  if (el?.complete && el.naturalWidth > 0) {
    markLoaded(el);
  }
};

const onLoad = (e: Event): void => {
  markLoaded(e.target as HTMLImageElement);
};

const onError = (): void => {
  isLoaded.value = false;
  if (!props.src?.includes("/cache/") || retryCount.value >= 2) return;
  clearRetryTimer();
  const delay = retryCount.value === 0 ? 500 : 1500;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    retryCount.value++;
  }, delay);
};

watch(
  () => props.src,
  () => {
    clearRetryTimer();
    isLoaded.value = false;
    retryCount.value = 0;
    void nextTick(syncComplete);
  },
);

watch(displaySrc, () => {
  void nextTick(syncComplete);
});

onMounted(() => {
  syncComplete();
});

onBeforeUnmount(() => {
  clearRetryTimer();
});
</script>

<template>
  <div class="relative isolate overflow-hidden">
    <img
      v-if="!isLoaded"
      :src="fallback"
      :alt="alt"
      class="absolute inset-0 size-full object-cover z-0"
    />
    <img
      v-if="displaySrc"
      :key="displaySrc"
      ref="imgRef"
      :src="displaySrc"
      :alt="alt"
      class="absolute inset-0 size-full object-cover z-1 transition-opacity duration-200"
      :class="isLoaded ? 'opacity-100' : 'opacity-0'"
      decoding="async"
      @load="onLoad"
      @error="onError"
    />
  </div>
</template>
