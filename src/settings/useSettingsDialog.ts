import { settingsSchema } from "@/settings/schema";
import { useStatusStore } from "@/stores/status";

const open = ref(false);
const initialCategory = ref(settingsSchema[0].id);
const initialHighlight = ref<string>();

export const useSettingsDialog = () => ({
  open,
  initialCategory,
  initialHighlight,

  show: (category?: string, highlight?: string) => {
    const requested = category ?? useStatusStore().settingsCategory;
    initialCategory.value = settingsSchema.some((item) => item.id === requested)
      ? requested
      : settingsSchema[0].id;
    initialHighlight.value = highlight;
    open.value = true;
  },

  hide: () => {
    open.value = false;
  },

  rememberCategory: (category: string) => {
    useStatusStore().settingsCategory = category;
  },
});
