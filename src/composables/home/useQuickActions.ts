import { toast } from "@/composables/useToast";
import * as player from "@/core/player";
import { libraryClient } from "@/core/libraryClient";
import IconLucideShuffle from "~icons/lucide/shuffle";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideFolder from "~icons/lucide/folder";
import IconMaterialSymbolsFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";

const SHUFFLE_BATCH_SIZE = 50;

export const useQuickActions = () => {
  const { t } = useI18n();
  const router = useRouter();

  const playShuffleLocal = useThrottleFn(async (): Promise<void> => {
    const res = await libraryClient.getRandomTracks(SHUFFLE_BATCH_SIZE);
    const tracks = res.success ? (res.data ?? []) : [];
    if (tracks.length === 0) {
      toast.warning(t("home.quickActions.shuffleLocal.empty"));
      return;
    }
    await player.playFrom(tracks, 0, {
      originId: "home-shuffle",
      originType: "page",
      originName: t("home.quickActions.shuffleLocal.title"),
    });
  }, 800);

  const quickActions = computed(() => [
    {
      key: "shuffleLocal",
      icon: IconLucideShuffle,
      title: t("home.quickActions.shuffleLocal.title"),
      desc: t("home.quickActions.shuffleLocal.desc"),
      run: playShuffleLocal,
    },
    {
      key: "localAlbums",
      icon: IconLucideDisc3,
      title: t("home.quickActions.localAlbums.title"),
      desc: t("home.quickActions.localAlbums.desc"),
      run: () => void router.push("/albums/local"),
    },
    {
      key: "folders",
      icon: IconLucideFolder,
      title: t("home.quickActions.folders.title"),
      desc: t("home.quickActions.folders.desc"),
      run: () => void router.push("/folders"),
    },
    {
      key: "liked",
      icon: IconMaterialSymbolsFavoriteOutline,
      title: t("home.quickActions.liked.title"),
      desc: t("home.quickActions.liked.desc"),
      run: () => void router.push("/liked"),
    },
  ]);

  return { quickActions };
};
