
import { decodeName, fillCover } from "../core/config";
import { kgRequest } from "../core/request";
import type { KGModule } from "../core/types";

interface RawSinger {
  singerid?: number | string;
  singername?: string;
  imgurl?: string;
  fanscount?: number;
  songcount?: number;
  albumcount?: number;
  heat?: number;
}

interface SingerListResp {
  data?: {
    total?: number;
    info?: RawSinger[];
  };
}

const hotArtist: KGModule = async (params) => {
  const page = Number(params.page ?? 1) || 1;
  const limit = Number(params.limit ?? 30) || 30;
  const type = Number(params.type ?? 1) || 1;

  const body = await kgRequest<SingerListResp>(
    `http://mobilecdnbj.kugou.com/api/v5/singer/list?sort=1&page=${page}&pagesize=${limit}&plat=0&type=${type}`,
  );
  const data = body.data ?? {};

  const artists = (data.info ?? [])
    .map((item) => {
      const id = item.singerid != null ? String(item.singerid) : "";
      const name = decodeName(item.singername ?? "");
      if (!id || !name) return null;
      return {
        id,
        name,
        cover: fillCover(item.imgurl, 300) ?? "",
        coverOriginal: fillCover(item.imgurl, 480) ?? "",
        fansCount: item.fanscount ?? 0,
        songCount: item.songcount ?? 0,
        albumCount: item.albumcount ?? 0,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return { code: 200, page, type, total: data.total ?? artists.length, artists };
};

export default hotArtist;
