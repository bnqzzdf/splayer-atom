import type { TopTrack } from "@shared/types/stats";
import { statsClient } from "@/core/statsClient";

const MAX_ITEMS = 6;
const REPEAT_TITLE_THRESHOLD = 2;

export const useContinueListening = () => {
  const { t } = useI18n();

  const items = shallowRef<TopTrack[]>([]);
  const isRepeat = ref(false);

  const title = computed(() =>
    isRepeat.value ? t("home.continue.repeatTitle") : t("home.continue.continueTitle"),
  );

  const subtitle = computed(() => {
    const count = items.value.length;
    if (count === 0) return "";
    return isRepeat.value
      ? t("home.continue.repeatSubtitle", { count })
      : t("home.continue.continueSubtitle", { count });
  });

  const load = async (): Promise<void> => {
    try {
      const top = await statsClient.getTopTracks(MAX_ITEMS);
      items.value = top;
      isRepeat.value = (top[0]?.playCount ?? 0) >= REPEAT_TITLE_THRESHOLD;
    } catch (error) {
      console.warn("[home] getTopTracks failed:", error);
    }
  };

  return { items, title, subtitle, load };
};
