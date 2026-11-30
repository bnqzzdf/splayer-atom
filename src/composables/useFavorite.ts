import type { Track } from "@shared/types/player";
import { useLibraryStore } from "@/stores/library";
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";
import { statsClient } from "@/core/statsClient";

const recordFavoriteChange = (track: Track, liked: boolean): void => {
  statsClient.recordFavorite({ track, action: liked ? "add" : "remove" });
};

export const useFavorite = () => {
  const library = useLibraryStore();
  const user = useUserStore();
  const t = (key: string): string => i18n.global.t(key);

  const isLiked = (track: Track | null | undefined): boolean => {
    if (!track) return false;
    if (track.source === "local") return library.isLiked(track.id);
    if (track.source === "netease") return user.isLiked(track.id);
    return false;
  };

  const isSupported = (track: Track | null | undefined): boolean => {
    if (!track) return false;
    if (track.source === "local") return true;
    if (track.source === "netease") return user.isLoggedIn;
    return false;
  };

  const toggle = async (track: Track | null | undefined): Promise<void> => {
    if (!track) return;
    if (track.source === "local") {
      try {
        const next = await library.toggleLike(track.id);
        recordFavoriteChange(track, next);
        toast.success(t(next ? "liked.toast.added" : "liked.toast.removed"));
      } catch {
        toast.error(t("liked.toast.failed"));
      }
      return;
    }
    if (track.source === "netease") {
      if (!user.isLoggedIn) {
        toast.warning(t("liked.toast.needLogin"));
        return;
      }
      const wasLiked = user.isLiked(track.id);
      const ok = await user.toggleLike(track.id);
      if (!ok) {
        toast.error(t("liked.toast.failed"));
        return;
      }
      recordFavoriteChange(track, !wasLiked);
      toast.success(t(wasLiked ? "liked.toast.removed" : "liked.toast.added"));
      return;
    }
    toast.warning(t("liked.toast.unsupported"));
  };

  return { isLiked, isSupported, toggle };
};
