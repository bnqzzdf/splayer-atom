import type { ComputedRef, Ref } from "vue";
import type { Track } from "@shared/types/player";
import type { MusicCommentItem } from "@shared/types/comment";
import {
  commentsClient,
  LINER_NOTES_PLUGIN_ID,
  LINER_NOTES_SOURCE,
  LINER_NOTES_SOURCE_ID,
} from "@/core/commentsClient";
import { usePluginsStore } from "@/stores/plugins";

export interface TrackInfoRequest {
  track: Track;
  overview: MusicCommentItem[];
}

export const useTrackInfoShortcut = (track: ComputedRef<Track | null>, open: Ref<boolean>) => {
  const plugins = usePluginsStore();
  const trackInfoOpen = ref(false);
  const trackInfoRequest = shallowRef<TrackInfoRequest>();
  const pluginHash = computed(
    () =>
      plugins.list.find(({ manifest, enabled, status }) => {
        if (manifest.id !== LINER_NOTES_PLUGIN_ID || !enabled || status.state !== "ready")
          return false;
        const actions = status.sources[LINER_NOTES_SOURCE]?.actions;
        return actions?.includes("musicSearch") && actions.includes("musicComment");
      })?.manifest.hash,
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
    pluginHash: string;
    overview: MusicCommentItem[];
  }>();
  const trackInfoReady = computed(
    () =>
      !!loaded.value &&
      loaded.value.trackKey === trackKey.value &&
      loaded.value.pluginHash === pluginHash.value,
  );

  watch(
    [trackKey, pluginHash, open],
    async ([key, hash, expanded], _, onCleanup) => {
      if (trackInfoReady.value) return;
      loaded.value = undefined;
      const currentTrack = track.value;
      if (!expanded || !key || hash === undefined || !currentTrack) return;
      let current = true;
      onCleanup(() => {
        current = false;
      });
      const result = await commentsClient.get({
        sourceId: LINER_NOTES_SOURCE_ID,
        track: toRaw(currentTrack),
        type: "hot",
        page: 1,
        limit: 20,
      });
      if (current && result.ok && result.data.list.length > 0) {
        loaded.value = { trackKey: key, pluginHash: hash, overview: result.data.list };
      }
    },
    { immediate: true },
  );

  const openTrackInfo = (): void => {
    if (!trackInfoReady.value || !loaded.value || !track.value) return;
    trackInfoRequest.value = { track: toRaw(track.value), overview: loaded.value.overview };
    trackInfoOpen.value = true;
  };

  return { trackInfoReady, openTrackInfo, trackInfoOpen, trackInfoRequest };
};
