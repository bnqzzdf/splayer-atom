
import { decodeName, fillCover } from "../core/config";
import { kgRequest } from "../core/request";
import type { KGModule } from "../core/types";

interface RawSpecial {
  specialid?: number | string;
  specialname?: string;
  imgurl?: string;
  intro?: string;
  playcount?: number;
  songcount?: number;
  username?: string;
  nickname?: string;
  publishtime?: string;
}

interface PlistIndexResp {
  plist?: {
    list?: {
      total?: number;
      has_next?: number;
      info?: RawSpecial[];
    };
  };
}

const plistSquare: KGModule = async (params) => {
  const page = Number(params.page ?? 1) || 1;
  const whole = typeof params.limit === "number" ? Number(params.limit) : undefined;

  const body = await kgRequest<PlistIndexResp>(
    `http://m.kugou.com/plist/index&json=true&page=${page}`,
  );
  const list = body.plist?.list ?? {};

  const all = (list.info ?? [])
    .map((item) => {
      const id = item.specialid != null ? String(item.specialid) : "";
      const name = decodeName(item.specialname ?? "");
      if (!id || !name) return null;
      return {
        id,
        name,
        cover: fillCover(item.imgurl, 300) ?? "",
        coverOriginal: fillCover(item.imgurl, 480) ?? "",
        creator: decodeName(item.username ?? item.nickname ?? ""),
        description: decodeName(item.intro ?? ""),
        playCount: item.playcount ?? 0,
        trackCount: item.songcount ?? 0,
        publishTime: item.publishtime ?? "",
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const total = list.total ?? all.length;
  const playlists = whole && whole > 0 ? all.slice(0, whole) : all;
  return { code: 200, page, total, hasNext: Boolean(list.has_next), playlists };
};

export default plistSquare;
