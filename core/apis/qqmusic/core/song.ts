import { formatSingerName } from "./config";

export interface QmRawSong {
  id?: number;
  mid?: string;
  title?: string;
  name?: string;
  interval?: number;
  singer?: Array<{ id?: number; mid?: string; name?: string }>;
  album?: { mid?: string; name?: string; title?: string; pmid?: string };
  file?: {
    media_mid?: string;
    size_128mp3?: number;
    size_320mp3?: number;
    size_ape?: number;
    size_flac?: number;
    size_192ogg?: number;
    size_new?: number[];
    hires_sample?: number;
    hires_bitdepth?: number;
  };
  pay?: {
    pay_month?: number;
    pay_play?: number;
    price_album?: number;
  };
}

export const normalizeQmSong = (
  song: QmRawSong,
  names: { name?: string; album?: string; albumMid?: string } = {},
) => ({
  id: String(song.id ?? ""),
  mid: song.mid ?? "",
  name: names.name ?? song.title ?? "",
  artist: formatSingerName(song.singer),
  artists: song.singer ?? [],
  album: names.album ?? song.album?.name ?? "",
  albumMid: song.album?.mid ?? names.albumMid ?? "",
  duration: (song.interval ?? 0) * 1000,
  mediaMid: song.file?.media_mid ?? "",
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
});

export interface QmWebSong {
  songid?: number;
  songmid?: string;
  songname?: string;
  interval?: number;
  singer?: Array<{ name?: string; mid?: string }>;
  albumname?: string;
  albummid?: string;
  strMediaMid?: string;
  pay?: {
    payalbum?: number;
    payplay?: number;
  };
  size128?: number;
  size320?: number;
  sizeape?: number;
  sizeflac?: number;
  sizeogg?: number;
}

export const normalizeQmWebSong = (item: QmWebSong) => ({
  id: String(item.songid ?? ""),
  mid: item.songmid ?? "",
  name: item.songname ?? "",
  artist: formatSingerName(item.singer),
  artists: item.singer ?? [],
  album: item.albumname ?? "",
  albumMid: item.albummid ?? "",
  duration: (item.interval ?? 0) * 1000,
  mediaMid: item.strMediaMid ?? "",
  pay: item.pay,
  size128: item.size128 ?? 0,
  size320: item.size320 ?? 0,
  sizeApe: item.sizeape ?? 0,
  sizeFlac: item.sizeflac ?? 0,
  sizeOgg: item.sizeogg ?? 0,
});
