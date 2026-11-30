
import type { Track } from "@shared/types/player";
import { useMediaStore } from "@/stores/media";
import { usePluginsStore } from "@/stores/plugins";
import { extractColorFromUrl } from "@/utils/color";
import { pluginClient } from "@/core/pluginClient";

let currentToken = 0;

export const loadCoverForTrack = async (track: Track): Promise<void> => {
  const token = ++currentToken;
  if (track.cover || track.coverOriginal) return;
  const plugins = usePluginsStore();
  for (const info of plugins.list) {
    if (!info.enabled || info.status.state !== "ready") continue;
    for (const [source, cap] of Object.entries(info.status.sources)) {
      if (!cap.actions.includes("musicPic")) continue;
      const resp = await pluginClient.matchCover({
        pluginId: info.manifest.id,
        source,
        track,
      });
      if (token !== currentToken) return;
      if (!resp.ok || !resp.data?.url) continue;
      const media = useMediaStore();
      if (media.track?.id !== track.id) return;
      media.patchCover(resp.data.url);
      extractColorFromUrl(resp.data.url);
      return;
    }
  }
};
