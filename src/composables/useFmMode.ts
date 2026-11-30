import type { PersonalFmOptions } from "@/types/netease";
import { useUserStore } from "@/stores/user";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";

export const useFmMode = () => {
  const { t } = useI18n();
  const user = useUserStore();
  const status = useStatusStore();

  const enterFmMode = async (options?: PersonalFmOptions): Promise<void> => {
    if (status.fmMode && !options) {
      toast.info(t("player.fm.already"));
      return;
    }
    if (!user.isLoggedIn) {
      toast.warning(t("player.fm.needLogin"));
      return;
    }
    const loading = toast.loading(t("player.fm.loading"), { duration: 0 });
    try {
      const ok = await player.playPersonalFm(options);
      if (ok) toast.success(t("player.fm.entered"));
      else toast.warning(t("player.fm.failed"));
    } catch (error) {
      console.error("[fm] 进入失败:", error);
      toast.warning(t("player.fm.failed"));
    } finally {
      loading.close();
    }
  };

  return { enterFmMode };
};
