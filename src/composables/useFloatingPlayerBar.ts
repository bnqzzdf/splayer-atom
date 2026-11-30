import { useSettingsStore } from "@/stores/settings";
import { useMediaStore } from "@/stores/media";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";

const PLAYER_BAR_GAP = 112;

export const useFloatingPlayerBar = () => {
  const settings = useSettingsStore();
  const media = useMediaStore();
  const { isDesktop } = useResponsiveLayout();

  const isFloatingBar = computed(
    () => isDesktop.value && settings.appearance.layoutMode === "floating" && !!media.track,
  );

  return { isFloatingBar, PLAYER_BAR_GAP };
};
