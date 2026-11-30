import type { CoverItem } from "@/types/artist";
import { useUserStore } from "@/stores/user";
import {
  fetchRecommendPlaylists,
  fetchRadarPlaylists,
  fetchArtists,
  fetchNewAlbums,
} from "@/apis/recommend/netease";

const CACHE_TTL = 30 * 60 * 1000;

interface DiscoverCache {
  at: number;
  loggedIn: boolean;
  recommend: CoverItem[];
  radar: CoverItem[];
  artists: CoverItem[];
  albums: CoverItem[];
}

let cache: DiscoverCache | null = null;

const safe = (label: string, task: Promise<CoverItem[]>): Promise<CoverItem[]> =>
  task.catch((error) => {
    console.warn(`[home] ${label} failed:`, error);
    return [];
  });

export const useHomeDiscover = () => {
  const { t } = useI18n();
  const user = useUserStore();

  const recommendPlaylists = shallowRef<CoverItem[]>([]);
  const radarPlaylists = shallowRef<CoverItem[]>([]);
  const artists = shallowRef<CoverItem[]>([]);
  const newAlbums = shallowRef<CoverItem[]>([]);

  const recommendTitle = computed(() =>
    user.isLoggedIn ? t("home.recommend.title") : t("home.recommend.titleGuest"),
  );
  const recommendSubtitle = computed(() =>
    user.isLoggedIn ? t("home.recommend.subtitle") : t("home.recommend.subtitleGuest"),
  );

  const apply = (data: DiscoverCache): void => {
    recommendPlaylists.value = data.recommend;
    radarPlaylists.value = data.radar;
    artists.value = data.artists;
    newAlbums.value = data.albums;
  };

  const load = async (): Promise<void> => {
    const loggedIn = user.isLoggedIn;
    if (cache && cache.loggedIn === loggedIn && Date.now() - cache.at < CACHE_TTL) {
      apply(cache);
      return;
    }
    const [recommend, radar, artistList, albums] = await Promise.all([
      safe("recommend playlists", fetchRecommendPlaylists(loggedIn)),
      loggedIn ? safe("radar playlists", fetchRadarPlaylists()) : Promise.resolve<CoverItem[]>([]),
      safe("artists", fetchArtists()),
      safe("new albums", fetchNewAlbums()),
    ]);
    cache = { at: Date.now(), loggedIn, recommend, radar, artists: artistList, albums };
    apply(cache);
  };

  watch(
    () => user.isLoggedIn,
    () => {
      void load();
    },
  );

  return {
    recommendPlaylists,
    recommendTitle,
    recommendSubtitle,
    radarPlaylists,
    artists,
    newAlbums,
    load,
  };
};
