<script setup lang="ts">
import type { LyricLine } from "@shared/types/lyrics";
import { LyricRenderer } from "./engine";
import type { SpringParams } from "./engine/spring";
import { DEFAULTS } from "./engine/constants";
import { applyScrollPreroll } from "./utils/scroll-preroll";
import "./renderer.css";

const props = withDefaults(
  defineProps<{
    lyricLines: LyricLine[];
    playing?: boolean;
    alignPosition?: number;
    wordFadeWidth?: number;
    springConfig?: Partial<SpringParams>;
    scrollResetDelay?: number;
    minInterludeGap?: number;
    breatheCycleTarget?: number;
    alphaAttackSpeed?: number;
    alphaReleaseSpeed?: number;
    inactiveAlpha?: number;
    hidePassedLines?: boolean;
    enableBlur?: boolean;
    enableWordHighlight?: boolean;
    enableFloatAnimation?: boolean;
    enableEmphasizeEffect?: boolean;
    showTranslation?: boolean;
    showRomanization?: boolean;
    initialTime?: number;
  }>(),
  {
    playing: false,
    alignPosition: DEFAULTS.alignPosition,
    wordFadeWidth: DEFAULTS.wordFadeWidth,
    scrollResetDelay: DEFAULTS.scrollResetDelay,
    minInterludeGap: DEFAULTS.minInterludeGap,
    breatheCycleTarget: DEFAULTS.breatheCycleTarget,
    alphaAttackSpeed: DEFAULTS.alphaAttackSpeed,
    alphaReleaseSpeed: DEFAULTS.alphaReleaseSpeed,
    inactiveAlpha: DEFAULTS.inactiveAlpha,
    hidePassedLines: DEFAULTS.hidePassedLines,
    enableBlur: DEFAULTS.enableBlur,
    enableWordHighlight: DEFAULTS.enableWordHighlight,
    enableFloatAnimation: DEFAULTS.enableFloatAnimation,
    enableEmphasizeEffect: DEFAULTS.enableEmphasizeEffect,
    showTranslation: true,
    showRomanization: true,
    initialTime: 0,
  },
);

interface Emits {
  (e: "seek", timeMs: number): void;
}

const emit = defineEmits<Emits>();

const containerRef = ref<HTMLElement>();
const bottomLineEl = ref<HTMLElement>();
let renderer: LyricRenderer | null = null;
let isFrozen = false;
let pendingLyrics: LyricLine[] | null = null;

const setCurrentTime = (time: number) => {
  renderer?.setCurrentTime(time);
};

const freeze = () => {
  isFrozen = true;
  renderer?.freeze();
};
const resume = () => {
  isFrozen = false;
  if (pendingLyrics) {
    renderer?.setLyrics(pendingLyrics);
    pendingLyrics = null;
  }
  renderer?.resume();
};

defineExpose({ setCurrentTime, freeze, resume });

const handleLineClick = (timeMs: number) => {
  emit("seek", timeMs);
};

onMounted(() => {
  if (!containerRef.value) return;
  const { lyricLines: _lyricLines, initialTime: _initialTime, ...config } = props;
  renderer = new LyricRenderer(containerRef.value, {
    ...config,
    springConfig: props.springConfig ?? {},
    onLineClick: handleLineClick,
  });
  if (props.initialTime > 0) {
    renderer.setCurrentTime(props.initialTime);
  }
  if (props.lyricLines.length > 0) {
    renderer.setLyrics(applyScrollPreroll(props.lyricLines));
  }
  bottomLineEl.value = renderer.getBottomLineElement();
});

onUnmounted(() => {
  renderer?.dispose();
  renderer = null;
});

const rebuildLyrics = (): void => {
  const prepared = applyScrollPreroll(props.lyricLines);
  if (isFrozen) {
    pendingLyrics = prepared;
  } else {
    renderer?.setLyrics(prepared);
  }
};

watch(() => props.lyricLines, rebuildLyrics);

watch(
  () => props.playing,
  (v) => renderer?.setPlaying(v),
);

watch(
  () => props.alignPosition,
  (v) => renderer?.setConfig({ alignPosition: v }),
);

watch(
  () => props.wordFadeWidth,
  (v) => renderer?.setConfig({ wordFadeWidth: v }),
);

watch(
  () => props.springConfig,
  (v) => {
    if (v) renderer?.setConfig({ springConfig: v });
  },
  { deep: true },
);

watch(
  () => props.scrollResetDelay,
  (v) => renderer?.setConfig({ scrollResetDelay: v }),
);

watch(
  () => props.minInterludeGap,
  (v) => renderer?.setConfig({ minInterludeGap: v }),
);

watch(
  () => props.breatheCycleTarget,
  (v) => renderer?.setConfig({ breatheCycleTarget: v }),
);

watch(
  () => props.alphaAttackSpeed,
  (v) => renderer?.setConfig({ alphaAttackSpeed: v }),
);

watch(
  () => props.alphaReleaseSpeed,
  (v) => renderer?.setConfig({ alphaReleaseSpeed: v }),
);

watch(
  () => props.inactiveAlpha,
  (v) => renderer?.setConfig({ inactiveAlpha: v }),
);

watch(
  () => props.hidePassedLines,
  (v) => renderer?.setConfig({ hidePassedLines: v }),
);

watch(
  () => props.enableBlur,
  (v) => renderer?.setConfig({ enableBlur: v }),
);

watch(
  () => props.enableWordHighlight,
  (v) => renderer?.setConfig({ enableWordHighlight: v }),
);

watch(
  () => props.enableFloatAnimation,
  (v) => {
    renderer?.setConfig({ enableFloatAnimation: v });
    rebuildLyrics();
  },
);

watch(
  () => props.enableEmphasizeEffect,
  (v) => {
    renderer?.setConfig({ enableEmphasizeEffect: v });
    rebuildLyrics();
  },
);

watch(
  () => props.showTranslation,
  (v) => {
    renderer?.setConfig({ showTranslation: v });
    rebuildLyrics();
  },
);

watch(
  () => props.showRomanization,
  (v) => {
    renderer?.setConfig({ showRomanization: v });
    rebuildLyrics();
  },
);
</script>

<template>
  <div ref="containerRef">
    <Teleport v-if="bottomLineEl" :to="bottomLineEl">
      <slot name="bottom" />
    </Teleport>
  </div>
</template>
