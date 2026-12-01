import type { ComputedRef, Ref } from "vue";
import type { Track } from "@shared/types/player";
import type { TrackInfoEntry } from "@shared/types/trackInfo";
import { trackInfoClient, type TrackInfoProvider } from "@/core/trackInfoClient";
import { usePluginsStore } from "@/stores/plugins";

export interface TrackInfoRequest {
  track: Track;
  providers: TrackInfoProvider[];
  provider: TrackInfoProvider;
  overview: TrackInfoEntry[];
}

export const useTrackInfoShortcut = (track: ComputedRef<Track | null>, open: Ref<boolean>) => {
  const plugins = usePluginsStore();
  const trackInfoOpen = ref(false);
  const trackInfoRequest = shallowRef<TrackInfoRequest>();
  const providerKey = computed(() =>
    JSON.stringify(
      plugins.trackInfoProviders.map(({ id, revision, editions }) => [id, revision, editions]),
    ),
  );
  const trackKey = computed(() => {
    const current = track.value;
    return (
      current &&
      JSON.stringify([
        current.source,
        current.id,
        current.extId,
        current.title,
        current.artists?.map((artist) => artist?.name),
        current.album?.name,
        current.duration,
      ])
    );
  });
  const loaded = shallowRef<{
    trackKey: string;
    providerKey: string;
    provider: TrackInfoProvider;
    overview: TrackInfoEntry[];
  }>();
  const trackInfoReady = computed(
    () =>
      !!loaded.value &&
      loaded.value.trackKey === trackKey.value &&
      loaded.value.providerKey === providerKey.value,
  );

  watch(
    [trackKey, providerKey, open],
    async ([key, providers, expanded], _, onCleanup) => {
      if (trackInfoReady.value) return;
      loaded.value = undefined;
      const currentTrack = track.value;
      if (!expanded || !key || !currentTrack) return;
      let current = true;
      onCleanup(() => {
        current = false;
      });
      for (const provider of plugins.trackInfoProviders) {
        const result = await trackInfoClient.get(provider, toRaw(currentTrack), "overview");
        if (!current) return;
        if (result.status === "ok" && result.entries.length) {
          loaded.value = {
            trackKey: key,
            providerKey: providers,
            provider,
            overview: result.entries,
          };
          return;
        }
      }
    },
    { immediate: true },
  );

  const openTrackInfo = (): void => {
    if (!trackInfoReady.value || !loaded.value || !track.value) return;
    trackInfoRequest.value = {
      track: toRaw(track.value),
      providers: plugins.trackInfoProviders,
      provider: loaded.value.provider,
      overview: loaded.value.overview,
    };
    trackInfoOpen.value = true;
  };

  return { trackInfoReady, openTrackInfo, trackInfoOpen, trackInfoRequest };
};
