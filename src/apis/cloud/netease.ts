import type { Track } from "@shared/types/player";
import type { NeteaseSong } from "@/types/netease";
import { netease as neteaseApi } from "@/apis/netease";
import { ensureOk, songsToTracks } from "@/utils/format/netease";

interface CloudItem {
  songId?: number;
  fileName?: string;
  fileSize?: number;
  simpleSong?: NeteaseSong;
}

interface UserCloudBody {
  code?: number;
  data?: CloudItem[];
  count?: number;
  size?: number;
  maxSize?: number;
  hasMore?: boolean;
}

export interface CloudPage {
  tracks: Track[];
  count: number;
  size: number;
  maxSize: number;
  hasMore: boolean;
}

export const fetchUserCloud = async (offset: number, limit = 200): Promise<CloudPage> => {
  const body = (await neteaseApi.user_cloud({ offset, limit })) as UserCloudBody;
  ensureOk(body);
  const songs = (body.data ?? [])
    .map((item) => item.simpleSong)
    .filter((song): song is NeteaseSong => !!song);
  const tracks = songsToTracks(songs).map((track) => ({ ...track, cloud: true }));
  return {
    tracks,
    count: body.count ?? 0,
    size: body.size ?? 0,
    maxSize: body.maxSize ?? 0,
    hasMore: body.hasMore ?? offset + songs.length < (body.count ?? 0),
  };
};

export const deleteCloudSongs = async (ids: string[]): Promise<void> => {
  if (ids.length === 0) return;
  ensureOk(await neteaseApi.user_cloud_del({ id: ids.map(Number) }));
};
