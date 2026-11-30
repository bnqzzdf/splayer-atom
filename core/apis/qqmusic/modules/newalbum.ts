
import { formatSingerName } from "../core/config";
import { qmRequest } from "../core/request";
import type { QMModule } from "../core/types";

interface RawNewAlbum {
  mid?: string;
  name?: string;
  singers?: Array<{ mid?: string; name?: string }>;
  singer?: Array<{ mid?: string; name?: string }>;
  release_time?: string;
  publish_date?: string;
}

const newAlbum: QMModule = async (params) => {
  const area = Number(params.area ?? 1) || 1;
  const num = Number(params.num ?? params.limit ?? 20) || 20;
  const page = Number(params.page ?? 1) || 1;

  const data = await qmRequest<{ albums?: RawNewAlbum[]; total?: number }>(
    "newalbum.NewAlbumServer",
    "get_new_album_info",
    { area, num, page },
  );

  const albums = (data.albums ?? [])
    .filter((album) => Boolean(album?.mid))
    .map((album) => {
      const singers = album.singers ?? album.singer ?? [];
      return {
        id: album.mid ?? "",
        name: album.name ?? "",
        artist: formatSingerName(singers),
        publishTime: album.release_time ?? album.publish_date ?? "",
      };
    });

  return { code: 200, area, page, total: data.total ?? albums.length, albums };
};

export default newAlbum;
