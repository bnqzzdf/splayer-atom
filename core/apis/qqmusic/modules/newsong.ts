
import { formatSingerName } from "../core/config";
import { qmRequest } from "../core/request";
import type { QMModule } from "../core/types";

interface NewSongFile {
  media_mid?: string;
  size_128mp3?: number;
  size_320mp3?: number;
  size_ape?: number;
  size_flac?: number;
  size_192ogg?: number;
  size_new?: number[];
  hires_sample?: number;
  hires_bitdepth?: number;
}

interface RawNewSong {
  id?: number;
  mid?: string;
  name?: string;
  title?: string;
  interval?: number;
  singer?: Array<{ mid?: string; name?: string }>;
  album?: { mid?: string; name?: string };
  file?: NewSongFile;
  pay?: { pay_month?: number; pay_play?: number; price_album?: number };
}

const newSong: QMModule = async (params) => {
  const type = Number(params.type ?? 5) || 5;
  const limit = Number(params.limit ?? 50) || 50;

  const data = await qmRequest<{ songlist?: RawNewSong[] }>(
    "newsong.NewSongServer",
    "get_new_song_info",
    { type },
  );

  const songs = (data.songlist ?? [])
    .filter((song) => Boolean(song?.mid))
    .slice(0, limit)
    .map((song) => ({
      id: String(song.id ?? ""),
      mid: song.mid ?? "",
      mediaMid: song.file?.media_mid ?? "",
      name: song.name ?? song.title ?? "",
      artist: formatSingerName(song.singer),
      artists: song.singer ?? [],
      album: song.album?.name ?? "",
      albumMid: song.album?.mid ?? "",
      duration: (song.interval ?? 0) * 1000,
      pay: {
        payalbum: song.pay?.pay_month === 0 && (song.pay.price_album ?? 0) > 0 ? 1 : 0,
        payplay: song.pay?.pay_play ?? 0,
      },
      size128: song.file?.size_128mp3 ?? 0,
      size320: song.file?.size_320mp3 ?? 0,
      sizeApe: song.file?.size_ape ?? 0,
      sizeFlac: song.file?.size_flac ?? 0,
      sizeOgg: song.file?.size_192ogg ?? 0,
      sizeHiRes: song.file?.size_new?.[0] ?? 0,
      hiResSampleRate: song.file?.hires_sample ?? 0,
      hiResBitDepth: song.file?.hires_bitdepth ?? 0,
    }));

  return { code: 200, type, total: songs.length, songs };
};

export default newSong;
