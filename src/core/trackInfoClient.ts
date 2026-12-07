import type { MusicCommentItem } from "@shared/types/comment";
import type { Track } from "@shared/types/player";
import type { PluginInfo } from "@shared/types/plugin";
import type {
  PluginTrackInfoQuery,
  TrackInfoEntry,
  TrackInfoResult,
  TrackInfoSection,
} from "@shared/types/trackInfo";
import {
  commentsClient,
  LINER_NOTES_PLUGIN_ID,
  LINER_NOTES_SOURCE,
  LINER_NOTES_SOURCE_ID,
} from "./commentsClient";
import { request } from "./controlClient";

export interface TrackInfoProvider {
  id: string;
  pluginId: string;
  source: string;
  name: string;
  revision: string;
  editions: boolean;
  legacy: boolean;
}

export const getTrackInfoProviders = (plugins: readonly PluginInfo[]): TrackInfoProvider[] =>
  plugins.flatMap(({ enabled, manifest, status }) => {
    if (!enabled || status.state !== "ready") return [];
    return Object.entries(status.sources).flatMap(([source, cap]) => {
      if (!Array.isArray(cap?.actions)) return [];
      const native = manifest.apiLevel >= 4 && cap.actions.includes("trackInfo");
      const legacy =
        manifest.id === LINER_NOTES_PLUGIN_ID &&
        source === LINER_NOTES_SOURCE &&
        cap.actions.includes("musicSearch") &&
        cap.actions.includes("musicComment");
      if (!native && !legacy) return [];
      return [
        {
          id: JSON.stringify([manifest.id, source]),
          pluginId: manifest.id,
          source,
          name: typeof cap.name === "string" && cap.name.trim() ? cap.name.trim() : manifest.name,
          revision: manifest.hash,
          editions: native
            ? Array.isArray(cap.trackInfoSections) && cap.trackInfoSections.includes("editions")
            : legacy,
          legacy: !native,
        },
      ];
    });
  });

const https = (value?: string): string | undefined => {
  try {
    const url = new URL(value ?? "");
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    return undefined;
  }
};

const legacyEntry = (item: MusicCommentItem): TrackInfoEntry | undefined => {
  if (![item?.id, item?.userName, item?.text].every((value) => typeof value === "string" && value.trim())) {
    return;
  }
  const links: NonNullable<TrackInfoEntry["links"]> = [];
  const facts: NonNullable<TrackInfoEntry["facts"]> = [];
  for (const detail of item.reply ?? []) {
    const url = https(detail.text);
    if (url) links.push({ label: detail.userName, url });
    else facts.push({ label: detail.userName, value: detail.text });
  }
  return {
    id: item.id,
    title: item.userName,
    text: item.text,
    thumbnail: https(item.avatar),
    images: item.images?.map(https).filter((value) => value !== undefined),
    facts,
    links,
  };
};

export const trackInfoClient = {
  get: async (
    provider: TrackInfoProvider,
    track: Track,
    section: TrackInfoSection,
  ): Promise<TrackInfoResult> => {
    if (provider.legacy) {
      const result = await commentsClient.get({
        sourceId: LINER_NOTES_SOURCE_ID,
        track,
        type: section === "overview" ? "hot" : "new",
        page: 1,
        limit: 50,
      });
      if (!result.ok) return { status: "unavailable" };
      const entries = result.data.list.map(legacyEntry).filter((entry) => entry !== undefined);
      return entries.length ? { status: "ok", entries } : { status: "empty" };
    }
    const query: PluginTrackInfoQuery = {
      pluginId: provider.pluginId,
      source: provider.source,
      section,
      track: {
        title: track.title,
        artists: track.artists?.map((artist) => artist?.name).filter(Boolean) ?? [],
        album: track.album?.name,
        durationMs: track.duration,
        source: track.source,
        platformId:
          track.source !== "local" && track.source !== "streaming"
            ? (track.extId ?? track.id)
            : undefined,
      },
    };
    return request<TrackInfoResult>("/plugins/track-info", {
      method: "POST",
      body: JSON.stringify(query),
    }).catch(() => ({ status: "unavailable" }));
  },
};
