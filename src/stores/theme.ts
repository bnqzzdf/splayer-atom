import type { ThemeMode, ThemeSource, AppearanceStyle, ImageBackgroundConfig } from "@/types/theme";
import {
  generatePalette,
  applyThemeToDOM,
  extractColorFromImageUrl,
  DEFAULT_PRIMARY,
  SOLID_PALETTE_LIGHT,
  SOLID_PALETTE_DARK,
} from "@/utils/color";

const MODE_CYCLE: ThemeMode[] = ["light", "dark", "system"];

export const useThemeStore = defineStore(
  "theme",
  () => {
    const mode = ref<ThemeMode>("system");
    const source = ref<ThemeSource>("default");
    const customColor = ref(DEFAULT_PRIMARY);
    const globalTint = ref(false);
    const coverColor = ref<string | null>(null);
    const appearanceStyle = ref<AppearanceStyle>("solid");
    const imageBackground = reactive<ImageBackgroundConfig>({
      src: "",
      blur: 0,
      dim: 0.4,
      scale: 1.2,
    });
    const imageBackgroundColor = ref<string | null>(null);

    const effectiveStyle = computed<AppearanceStyle>(() =>
      appearanceStyle.value === "image" && !imageBackground.src ? "solid" : appearanceStyle.value,
    );

    const systemDark = usePreferredDark();

    const isDark = computed(() => {
      if (effectiveStyle.value === "image") return true;
      if (mode.value === "dark") return true;
      if (mode.value === "light") return false;
      return systemDark.value;
    });

    const activeColor = computed(() => {
      if (source.value === "cover" && coverColor.value) return coverColor.value;
      if (source.value === "custom") return customColor.value;
      return DEFAULT_PRIMARY;
    });

    const effectiveGlobalTint = computed(() =>
      effectiveStyle.value === "image" ? true : globalTint.value,
    );
    const trackedColorForCover = computed(() =>
      effectiveStyle.value === "image" ? imageBackgroundColor.value : coverColor.value,
    );
    const effectiveColor = computed(() => {
      if (source.value === "cover" && trackedColorForCover.value) return trackedColorForCover.value;
      if (source.value === "custom") return customColor.value;
      return DEFAULT_PRIMARY;
    });

    const apply = (): void => {
      const useSolid =
        source.value === "solid" || (source.value === "cover" && !trackedColorForCover.value);
      const palette = useSolid
        ? isDark.value
          ? SOLID_PALETTE_DARK
          : SOLID_PALETTE_LIGHT
        : generatePalette(effectiveColor.value, isDark.value, effectiveGlobalTint.value);
      applyThemeToDOM(palette, coverColor.value, isDark.value);
      document.documentElement.dataset.appearanceStyle = effectiveStyle.value;
    };

    const cycleMode = (): void => {
      const idx = MODE_CYCLE.indexOf(mode.value);
      mode.value = MODE_CYCLE[(idx + 1) % MODE_CYCLE.length];
    };

    const setCustomColor = (hex: string): void => {
      customColor.value = hex;
      source.value = "custom";
    };

    const setSource = (newSource: ThemeSource): void => {
      source.value = newSource;
    };

    let imageColorSeq = 0;
    let initialized = false;

    const refreshImageColor = async (src: string): Promise<void> => {
      const seq = ++imageColorSeq;
      if (!src) {
        imageBackgroundColor.value = null;
        return;
      }
      try {
        const color = await extractColorFromImageUrl(src);
        if (seq === imageColorSeq && imageBackground.src === src) {
          imageBackgroundColor.value = color;
        }
      } catch {
        if (seq === imageColorSeq) imageBackgroundColor.value = null;
      }
    };

    const init = (): void => {
      if (initialized) return;
      initialized = true;
      if (typeof customColor.value !== "string" || !customColor.value.startsWith("#")) {
        customColor.value = DEFAULT_PRIMARY;
      }
      if (imageBackground.src) void refreshImageColor(imageBackground.src);
      apply();
      watch(
        () => imageBackground.src,
        (src) => {
          void refreshImageColor(src);
        },
      );
      watch([isDark, effectiveColor, source, effectiveGlobalTint, coverColor, effectiveStyle], () =>
        apply(),
      );
    };

    return {
      mode,
      source,
      customColor,
      globalTint,
      coverColor,
      appearanceStyle,
      imageBackground,
      imageBackgroundColor,
      isDark,
      activeColor,
      effectiveStyle,
      cycleMode,
      setCustomColor,
      setSource,
      init,
    };
  },
  {
    persist: {
      storage: localStorage,
      pick: [
        "mode",
        "source",
        "customColor",
        "globalTint",
        "appearanceStyle",
        "imageBackground",
        "imageBackgroundColor",
      ],
    },
  },
);
