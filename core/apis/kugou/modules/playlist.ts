/**
 * KG 歌单详情与歌曲列表
 *
 * 接口：
 * - 歌单信息：GET http://mobilecdn.kugou.com/api/v3/special/info
 * - 歌单歌曲：GET http://mobilecdn.kugou.com/api/v3/special/song
 */

import { decodeName, fillCover } from "../core/config";
import { kgRequest } from "../core/request";
import type { KGModule } from "../core/types";
import {
  artistFromFilename,
  formatMobileArtist,
  normalizeKgMobileSong,
  songNameFromFilename,
  type KgMobileSong,
} from "../core/song";

interface RawSpecialInfo {
  specialid?: number | string;
  specialname?: string;
  nickname?: string;
  suid?: number | string;
  imgurl?: string;
  intro?: string;
  playcount?: number;
  songcount?: number;
  collectcount?: number;
  publishtime?: string;
}

const playlist: KGModule = async (params) => {
  const id = String(params.id ?? params.specialid ?? params.special_id ?? "");
  if (!id) return { code: 400, message: "id required" };

  const [infoRes, songsRes] = await Promise.all([
    kgRequest<{ data?: RawSpecialInfo }>(
      `http://mobilecdn.kugou.com/api/v3/special/info?specialid=${encodeURIComponent(id)}&format=json`,
    ),
    kgRequest<{ data?: { info?: KgMobileSong[]; total?: number } }>(
      `http://mobilecdn.kugou.com/api/v3/special/song?specialid=${encodeURIComponent(id)}&page=1&pagesize=300&format=json`,
    ),
  ]);

  const info = infoRes.data ?? {};
  const rawSongs = songsRes.data?.info ?? [];

  const cover = fillCover(info.imgurl, 300);
  const coverOriginal = fillCover(info.imgurl, 480);
  const songs = rawSongs.map((song) => {
    const filename = song.filename || "";
    return normalizeKgMobileSong(song, {
      artist: song.singername ? formatMobileArtist(song.singername) : artistFromFilename(filename),
      name: song.songname ? decodeName(song.songname) : songNameFromFilename(filename),
      fallbackCover: info.imgurl,
    });
  });

  return {
    code: 200,
    id: String(info.specialid || id),
    name: decodeName(info.specialname || ""),
    description: info.intro,
    creator: decodeName(info.nickname || ""),
    cover,
    coverOriginal,
    playCount: info.playcount ?? 0,
    total: info.songcount ?? songsRes.data?.total ?? songs.length,
    songs,
  };
};

export default playlist;
