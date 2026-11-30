
import { kgRequest } from "../core/request";
import { normalizeKgAuthorSong, type KGRawAuthorSong } from "../core/song";
import type { KGModule } from "../core/types";

interface NewSongResp {
  type?: number;
  newSongList?: KGRawAuthorSong[];
}

const newSong: KGModule = async (params) => {
  const whole = typeof params.limit === "number" ? Number(params.limit) : undefined;
  const type = Number(params.type ?? 1) || 1;

  const body = await kgRequest<NewSongResp>(
    `http://m.kugou.com/newsong/index&json=true&type=${type}`,
  );
  const all = (body.newSongList ?? []).map((song) => normalizeKgAuthorSong(song));
  const songs = whole && whole > 0 ? all.slice(0, whole) : all;

  return { code: 200, type, total: all.length, songs };
};

export default newSong;
