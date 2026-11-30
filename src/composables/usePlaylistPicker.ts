import type { Track } from "@shared/types/player";
import type { ContentScope } from "@/types/collection";
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";

export const usePlaylistPicker = () => {
  const user = useUserStore();
  const { t } = useI18n();

  const open = ref(false);
  const tracks = shallowRef<Track[]>([]);
  const mode = ref<ContentScope>("local");

  const openPicker = (items: Track[]): void => {
    if (items.length === 0) return;
    const scope: ContentScope = items[0].source === "netease" ? "online" : "local";
    if (scope === "online" && !user.isLoggedIn) {
      toast.warning(t("liked.toast.needLogin"));
      return;
    }
    tracks.value = items;
    mode.value = scope;
    open.value = true;
  };

  return { open, tracks, mode, openPicker };
};
