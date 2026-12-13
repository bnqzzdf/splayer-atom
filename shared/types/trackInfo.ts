export const TRACK_INFO_SECTIONS = ["overview", "editions"] as const;
export type TrackInfoSection = (typeof TRACK_INFO_SECTIONS)[number];

export interface TrackInfoContext {
  title: string;
  artists: string[];
  album?: string;
  durationMs: number;
  source: string;
  platformId?: string;
  composer?: string;
  work?: string;
  movement?: string;
  catalogNumber?: string;
  conductor?: string;
  ensemble?: string;
  disc?: number;
  track?: number;
  mbWorkId?: string;
  mbRecordingId?: string;
  mbReleaseId?: string;
}

export interface TrackInfoEntry {
  id: string;
  title: string;
  text?: string;
  thumbnail?: string;
  images?: string[];
  facts?: { label: string; value: string }[];
  links?: { label: string; url: string }[];
}

export type TrackInfoResult =
  { status: "ok"; entries: TrackInfoEntry[] } | { status: "empty" } | { status: "unavailable" };

export interface TrackInfoRequest {
  source: string;
  section: TrackInfoSection;
  track: TrackInfoContext;
}

export interface PluginTrackInfoQuery extends TrackInfoRequest {
  pluginId: string;
}
