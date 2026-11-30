import { useUserStore } from "@/stores/user";
import { useHeartMode } from "@/composables/useHeartMode";
import { useFmMode } from "@/composables/useFmMode";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";
import { libraryClient } from "@/core/libraryClient";
import IconDices from "~icons/lucide/dices";
import IconCalendarDays from "~icons/lucide/calendar-days";
import IconHeart from "~icons/sp/heart-mode";
import IconRadio from "~icons/lucide/radio";

export const useQuickActions = () => {
  const { t } = useI18n();
  const router = useRouter();
  const user = useUserStore();
  const { enterHeartMode } = useHeartMode();
  const { enterFmMode } = useFmMode();

  const playLucky = useThrottleFn(async (): Promise<void> => {
    const online = user.likedPlaylistTracks;
    const countRes = await libraryClient.getTrackCount();
    const hasLocal = (countRes.success ? (countRes.data ?? 0) : 0) > 0;
    const hasOnline = online.length > 0;
    if (!hasLocal && !hasOnline) {
      toast.warning(t("home.quickActions.luck.empty"));
      return;
    }
    const fromLocal = hasLocal && (!hasOnline || Math.random() < 0.5);
    if (fromLocal) {
      const trackRes = await libraryClient.getRandomTrack();
      const localTrack = trackRes.success ? trackRes.data : null;
      if (localTrack) await player.playNow(localTrack);
      return;
    }
    const onlineTrack = online[Math.floor(Math.random() * online.length)];
    if (onlineTrack) await player.playNow(onlineTrack);
  }, 800);

  const playHeartMode = useThrottleFn(() => enterHeartMode(), 800);

  const playFm = useThrottleFn(() => enterFmMode(), 800);

  const quickActions = computed(() => [
    {
      icon: IconDices,
      title: t("home.quickActions.luck.title"),
      desc: t("home.quickActions.luck.desc"),
      run: playLucky,
    },
    {
      icon: IconCalendarDays,
      title: t("home.quickActions.daily.title"),
      desc: t("home.quickActions.daily.desc"),
      run: () => router.push("/daily"),
    },
    {
      icon: IconHeart,
      title: t("home.quickActions.heartMode.title"),
      desc: t("home.quickActions.heartMode.desc"),
      run: playHeartMode,
    },
    {
      icon: IconRadio,
      title: t("home.quickActions.fm.title"),
      desc: t("home.quickActions.fm.desc"),
      run: playFm,
    },
  ]);

  return { quickActions };
};
