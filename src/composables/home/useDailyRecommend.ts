import type { Track } from "@shared/types/player";
import { useUserStore } from "@/stores/user";
import { useDataStore } from "@/stores/data";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";
import { libraryClient } from "@/core/libraryClient";

type HeroKind = "daily" | "liked" | "local";

export interface HeroContent {
  kind: HeroKind;
  tag: string;
  title: string;
  subtitle: string;
  cover?: string;
}

interface HeroSource {
  kind: HeroKind;
  featuredIndex: number;
  tracks: Track[];
}

const LOCAL_RANDOM_LIMIT = 50;

const HERO_PREVIEW_COUNT = 4;

const randomIndex = (length: number): number => Math.floor(Math.random() * length);

const toSource = (kind: HeroKind, tracks: Track[]): HeroSource | null =>
  tracks.length > 0 ? { kind, featuredIndex: randomIndex(tracks.length), tracks } : null;

export const useDailyRecommend = () => {
  const { t } = useI18n();
  const user = useUserStore();
  const data = useDataStore();

  const slide = shallowRef<HeroSource | null>(null);
  const loading = ref(true);

  const hero = computed<HeroContent | null>(() => {
    const current = slide.value;
    if (!current) return null;
    const featured = current.tracks[current.featuredIndex];
    return {
      kind: current.kind,
      tag: t(`home.hero.${current.kind}.tag`),
      title: t(`home.hero.${current.kind}.title`, { song: featured?.title ?? "" }),
      subtitle: t(`home.hero.${current.kind}.subtitle`, { count: current.tracks.length }),
      cover: featured?.cover,
    };
  });

  const previewTracks = computed<Track[]>(() => {
    const current = slide.value;
    if (!current) return [];
    return [
      ...current.tracks.slice(current.featuredIndex),
      ...current.tracks.slice(0, current.featuredIndex),
    ].slice(0, HERO_PREVIEW_COUNT);
  });

  const tryBuild = async (kind: HeroKind): Promise<HeroSource | null> => {
    try {
      if (kind === "daily") return toSource("daily", await data.ensureDailyRecommend());
      if (kind === "liked") return toSource("liked", [...user.likedPlaylistTracks]);
      const res = await libraryClient.getRandomTracks(LOCAL_RANDOM_LIMIT);
      return toSource("local", res.success ? (res.data ?? []) : []);
    } catch (error) {
      console.warn(`[home] hero source ${kind} failed:`, error);
      return null;
    }
  };

  const load = async (): Promise<void> => {
    loading.value = true;
    const kinds: HeroKind[] = ["local"];
    if (user.isLoggedIn) kinds.push("daily");
    if (user.likedPlaylistTracks.length > 0) kinds.push("liked");
    const start = randomIndex(kinds.length);
    for (let offset = 0; offset < kinds.length; offset++) {
      const built = await tryBuild(kinds[(start + offset) % kinds.length]);
      if (built) {
        slide.value = built;
        break;
      }
    }
    loading.value = false;
  };

  const playAll = async (): Promise<void> => {
    const current = slide.value;
    if (!current || current.tracks.length === 0) {
      toast.warning(t("home.hero.empty"));
      return;
    }
    await player.playFrom(current.tracks, current.featuredIndex);
  };

  const addToQueue = (): void => {
    const current = slide.value;
    if (!current || current.tracks.length === 0) {
      toast.warning(t("home.hero.empty"));
      return;
    }
    const added = player.insertManyToQueue(current.tracks);
    if (added > 0) toast.success(t("home.hero.added", { count: added }));
  };

  return { hero, loading, previewTracks, playAll, addToQueue, load };
};
