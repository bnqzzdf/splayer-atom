import type { Album, Artist, Playlist } from "@shared/types/player";
import type { UserSubcount } from "@/types/user";
import { netease as neteaseApi } from "@/apis/netease";
import { ensureOk, toAlbum, toArtist, toPlaylist, toSubcount } from "@/utils/format/netease";

const PAGE_SIZE = 50;

const fetchAllPages = async <Item>(
  fetcher: (offset: number, limit: number) => Promise<{ data?: any[]; hasMore?: boolean }>,
  extract: (raw: any) => Item,
): Promise<Item[]> => {
  const all: Item[] = [];
  let offset = 0;
  while (true) {
    const resp = await fetcher(offset, PAGE_SIZE);
    const list = resp.data ?? [];
    all.push(...list.map(extract));
    if (!resp.hasMore || list.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return all;
};

export const fetchUserPlaylists = async (uid: number, total?: number): Promise<Playlist[]> => {
  const body = await neteaseApi.user_playlist({
    uid,
    limit: total && total > 0 ? total : 1000,
    offset: 0,
  });
  return (body?.playlist ?? []).map(toPlaylist);
};

export const fetchSubcount = async (): Promise<UserSubcount> => {
  const body = await neteaseApi.user_subcount();
  return toSubcount(body ?? {});
};

export const fetchLikelist = async (uid: number): Promise<string[]> => {
  const body = await neteaseApi.likelist({ uid });
  return ((body?.ids as number[]) ?? []).map(String);
};

export const fetchUserAlbums = (): Promise<Album[]> =>
  fetchAllPages(async (offset, limit) => {
    const body = await neteaseApi.album_sublist({ limit, offset });
    return { data: body?.data, hasMore: body?.hasMore };
  }, toAlbum);

export const fetchUserArtists = (): Promise<Artist[]> =>
  fetchAllPages(async (offset, limit) => {
    const body = await neteaseApi.artist_sublist({ limit, offset });
    return { data: body?.data, hasMore: body?.hasMore };
  }, toArtist);

export const toggleLikeSong = async (trackId: string, like: boolean): Promise<void> => {
  try {
    const res = await neteaseApi.like_v1<{ code?: number }>({ id: trackId, like });
    if (res && (res.code === 200 || Number(res.code) === 200)) return;
  } catch {}
  ensureOk(await neteaseApi.like({ id: trackId, like }));
};

export const fetchUserLevel = async (): Promise<number | undefined> => {
  const body = await neteaseApi.user_level();
  const level = body?.data?.level;
  return typeof level === "number" ? level : undefined;
};
